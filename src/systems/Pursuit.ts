import { clamp, type Vec2 } from '../core/math';
import type { Vehicle } from '../entities/Vehicle';
import { FIXED_STEP } from '../physics/PhysicsWorld';
import type { City } from '../world/City';
import type { Faction, Fighter, FighterSystem, Squad } from './FighterSystem';
import type { Fleet } from './Fleet';

/** Proie d'une poursuite : le joueur, à pied ou au volant. */
export interface Quarry extends Vec2 {
  vx: number;
  vz: number;
  speed: number;
  onFoot: boolean;
  vehicle: Vehicle | null;
}

/** Prochain carrefour visible qui rapproche le plus du but. */
export function nextWaypoint(city: City, from: Vec2, target: Vec2, near = 10): Vec2 {
  const { layout, colliders } = city;
  let best: Vec2 = target;
  let bestCost = Infinity;
  for (let i = 0; i < layout.cols; i++) {
    for (let j = 0; j < layout.rows; j++) {
      const n = layout.node(i, j);
      const d = Math.hypot(n.x - from.x, n.z - from.z);
      if (d < near || d > 150) continue;
      const cost = d + Math.abs(n.x - target.x) + Math.abs(n.z - target.z);
      if (cost >= bestCost - 0.5 || !colliders.clearView(from, n)) continue;
      bestCost = cost;
      best = n;
    }
  }
  return best;
}

/** Conduite de poursuite : itinéraire par les carrefours, interception, dégagement. */
export class PursuitDriver {
  /** La proie est en vue directe. */
  direct = false;
  private goal: Vec2;
  private think = Math.random() * 0.25;
  private stuck = 0;
  private reverse = 0;
  private side = Math.random() < 0.5 ? -1 : 1;
  private search: Vec2 | null = null;

  constructor(
    readonly vehicle: Vehicle,
    private readonly city: City,
    private readonly fleet: Fleet,
  ) {
    this.goal = { x: vehicle.x, z: vehicle.z };
  }

  /** Dernière position connue, puis carrefours tirés au hasard alentour. */
  private searchTarget(known: Vec2): Vec2 {
    const v = this.vehicle;
    const at = this.search ?? known;
    if (Math.hypot(at.x - v.x, at.z - v.z) < 24) {
      const { layout } = this.city;
      const n = layout.nearestNode(known.x, known.z);
      const jitter = (): number => Math.floor(Math.random() * 5) - 2;
      this.search = layout.node(clamp(n.i + jitter(), 0, layout.cols - 1), clamp(n.j + jitter(), 0, layout.rows - 1));
    }
    return this.search ?? known;
  }

  /** `known` : position supposée quand la proie est hors de vue. `ram` : percute au lieu de serrer. */
  update(prey: Quarry, known: Vec2, top: number, ram: boolean): void {
    const h = FIXED_STEP;
    const v = this.vehicle;
    const { controls } = v;
    const distance = Math.hypot(prey.x - v.x, prey.z - v.z);
    this.think -= h;
    if (this.think <= 0) {
      this.think = 0.25;
      this.direct = distance < 85 && this.city.colliders.clearView(v, prey);
      if (this.direct) this.search = null;
      else this.goal = nextWaypoint(this.city, v, this.searchTarget(known));
    }
    if (this.direct) {
      const lead = clamp(distance / 26, 0, 1.1);
      this.goal = { x: prey.x + prey.vx * lead, z: prey.z + prey.vz * lead };
    }

    const f = v.forward;
    const dx = this.goal.x - v.x;
    const dz = this.goal.z - v.z;
    let angle = Math.atan2(-dx * f.z + dz * f.x, dx * f.x + dz * f.z);

    // Contournement des autres véhicules.
    const speed = Math.abs(v.speed);
    for (const o of this.fleet.vehicles) {
      if (o === v || o === prey.vehicle) continue;
      const ox = o.x - v.x;
      const oz = o.z - v.z;
      const along = ox * f.x + oz * f.z;
      if (along < 0 || along > 7 + speed * 0.7) continue;
      const across = -ox * f.z + oz * f.x;
      if (Math.abs(across) > 2.5) continue;
      const side = Math.abs(across) < 0.4 ? this.side : -Math.sign(across);
      angle += side * (2.8 - Math.abs(across)) * (0.75 / Math.max(3, along)) * 2.2;
    }

    let wanted = this.direct ? top : top * 0.86;
    wanted *= 1 - 0.72 * clamp(Math.abs(angle) / 1.3, 0, 1);
    if (!this.direct) wanted = Math.min(wanted, 8 + Math.hypot(dx, dz) * 0.42);
    else if (prey.onFoot) wanted = Math.min(wanted, Math.max(0, (distance - 5) * 0.9));
    else if (!ram) wanted = Math.min(wanted, prey.speed + Math.max(0, (distance - 6.5) * 0.9));

    this.stuck = speed < 0.7 && wanted > 3 ? this.stuck + h : 0;
    if (this.stuck > 1.3) {
      this.stuck = 0;
      this.reverse = 1.2;
      this.side *= -1;
    }
    if (this.reverse > 0) {
      this.reverse -= h;
      controls.throttle = -1;
      controls.steer = clamp(-angle * 1.5, -1, 1);
      controls.handbrake = false;
      return;
    }
    controls.steer = clamp(angle * 1.9, -1, 1);
    controls.handbrake = (Math.abs(angle) > 1.1 && speed > 11) || (wanted < 0.5 && speed < 1);
    controls.throttle = clamp((wanted - v.speed) * 0.5, -1, 1);
    if (controls.throttle < 0 && v.speed < 0.5) controls.throttle = 0;
  }
}

/** Voiture et son équipage, qui met pied à terre pour engager le combat. */
export class CrewedCar {
  readonly driver: PursuitDriver;
  readonly squad: Squad;
  deployed = false;
  private away = 0;
  /** Temps passé à tourner autour d'une proie immobile et inaccessible en voiture. */
  private circling = 0;

  constructor(
    readonly vehicle: Vehicle,
    private readonly fighters: FighterSystem,
    city: City,
    fleet: Fleet,
    faction: Faction,
    /** Équipiers encore à bord. */
    public crew: number,
    private readonly recruit: (squad: Squad, at: Vec2) => Fighter,
  ) {
    this.driver = new PursuitDriver(vehicle, city, fleet);
    this.squad = fighters.squad(faction, vehicle, Infinity, 'equipage');
  }

  /** Voiture détruite ou équipage hors de combat. */
  get lost(): boolean {
    return this.vehicle.wreck || this.vehicle.damage >= 100 || (this.deployed && this.squad.members.every((m) => m.dead));
  }

  /** `fight` : l'équipage est prêt à tirer, il descend dès que la proie ralentit. */
  update(prey: Quarry, known: Vec2, top: number, ram: boolean, fight: boolean): void {
    const v = this.vehicle;
    const d = Math.hypot(prey.x - v.x, prey.z - v.z);
    const { controls } = v;
    if (this.deployed) {
      controls.throttle = controls.steer = 0;
      controls.handbrake = true;
      this.away = d > 50 && prey.speed > 6 ? this.away + FIXED_STEP : 0;
      if (this.away > 1.2) this.recall();
      return;
    }
    const still = prey.onFoot || prey.speed < 4;
    this.circling = still && d < 52 ? this.circling + FIXED_STEP : 0;
    const stop = fight && this.crew > 0 && still && ((this.driver.direct && d < 27) || this.circling > 6);
    if (!stop) {
      this.driver.update(prey, known, top, ram);
      return;
    }
    controls.steer = 0;
    controls.throttle = v.speed > 1 ? -1 : 0;
    controls.handbrake = v.speed < 6;
    if (Math.abs(v.speed) < 1.5) this.deploy();
  }

  /** Les équipiers proches remontent, les autres sont distancés. */
  private recall(): void {
    const v = this.vehicle;
    this.away = 0;
    for (const m of [...this.squad.members]) {
      if (m.dead || Math.hypot(m.x - v.x, m.z - v.z) > 22) continue;
      this.fighters.remove(m);
      this.crew++;
    }
    if (this.crew > 0) this.deployed = false;
  }

  private deploy(): void {
    const v = this.vehicle;
    const f = v.forward;
    for (let k = 0; k < this.crew; k++) {
      const s = k % 2 ? -1 : 1;
      const d = v.spec.width / 2 + 0.6;
      const back = Math.floor(k / 2);
      this.recruit(this.squad, { x: v.x + f.z * d * s - f.x * back, z: v.z - f.x * d * s - f.z * back });
    }
    this.crew = 0;
    this.circling = 0;
    this.deployed = true;
  }
}
