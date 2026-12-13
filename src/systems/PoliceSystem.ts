import { clamp, type Vec2 } from '../core/math';
import type { Player } from '../entities/Player';
import type { Vehicle } from '../entities/Vehicle';
import type { GunId } from '../entities/Weapons';
import { FIXED_STEP } from '../physics/PhysicsWorld';
import type { City } from '../world/City';
import type { FighterSystem, Squad } from './FighterSystem';
import type { Fleet } from './Fleet';
import { LaneDriver } from './LaneDriver';
import { CrewedCar, type Quarry } from './Pursuit';
import type { TrafficSystem, Viewer } from './TrafficSystem';
import type { WantedSystem } from './WantedSystem';

/** Nombre de patrouilles lancées selon le nombre d'étoiles. */
const UNITS = [0, 1, 2, 4, 5, 6] as const;
const SIGHT = 78;
const ARREST_TIME = 2.6;
/** Durée pendant laquelle un coup de feu du joueur autorise la riposte. */
const THREAT_TIME = 22;
const MAX_OFFICERS = 9;

/** Patrouilles : apparition, itinéraire par les rues, interception, interpellation et riposte. */
export class PoliceSystem {
  readonly units: CrewedCar[] = [];
  /** Le joueur est en vue d'au moins une patrouille. */
  seen = false;
  /** Progression de l'interpellation, de 0 à 1. */
  arrest = 0;
  nearestDistance = Infinity;
  /** Tire depuis une voiture en marche. */
  onCarFire: (v: Vehicle, weapon: GunId) => void = () => undefined;
  private spawnTimer = 0;
  private threat = 0;
  private gunTimer = 0;
  /** Dernière position connue : sans contact visuel, les patrouilles fouillent autour. */
  private lastKnown: Vec2 | null = null;

  constructor(
    private readonly city: City,
    private readonly fleet: Fleet,
    private readonly traffic: TrafficSystem,
    private readonly wanted: WantedSystem,
    private readonly fighters: FighterSystem,
  ) {}

  /** Retire une voiture réquisitionnée par le joueur. */
  release(v: Vehicle): void {
    const k = this.units.findIndex((u) => u.vehicle === v);
    if (k >= 0) this.drop(k);
  }

  private drop(k: number): void {
    const [u] = this.units.splice(k, 1);
    // Les équipiers restés à pied continuent seuls.
    if (u) u.squad.purpose = 'evenement';
  }

  /** Fin d'alerte : les patrouilles reprennent la circulation normale. */
  standDown(): void {
    for (const u of this.units) {
      const { vehicle } = u;
      vehicle.siren = false;
      this.fighters.dissolve(u.squad);
      if (vehicle.wreck) continue;
      vehicle.driver = 'civil';
      const start = LaneDriver.nearestLane(this.city, vehicle.x, vehicle.z, vehicle.yaw);
      this.traffic.assign(vehicle, new LaneDriver(vehicle, this.city, start, { cruise: 10, turnSpeed: 4.8, reckless: false }));
    }
    this.units.length = 0;
    for (const f of [...this.fighters.all]) if (f.squad.faction === 'police' && f.squad.purpose === 'evenement' && f.squad.leash === Infinity) this.fighters.remove(f);
    this.arrest = 0;
    this.seen = false;
    this.lastKnown = null;
    this.threat = 0;
  }

  /** Une nouvelle infraction trahit la position du joueur. */
  alert(position: Vec2): void {
    this.lastKnown = { ...position };
  }

  /** Le joueur a fait usage d'une arme : la police peut riposter. */
  provoke(): void {
    this.threat = THREAT_TIME;
  }

  get engaged(): boolean {
    const { level } = this.wanted;
    return level >= 3 || (level >= 1 && this.threat > 0);
  }

  fixedUpdate(player: Player, viewer: Viewer, active: boolean): void {
    const h = FIXED_STEP;
    const target = player.position;
    const { level } = this.wanted;
    this.seen = false;
    this.nearestDistance = Infinity;
    this.threat = Math.max(0, this.threat - h);
    const fight = active && this.engaged;
    this.fighters.policeEngages = fight;
    this.fighters.policeSeeks = active && level > 0;
    if (level === 0) {
      if (this.units.length) this.standDown();
      this.arrest = 0;
      this.lastKnown = null;
      return;
    }

    this.lastKnown ??= { ...target };
    this.spawnTimer -= h;
    const officers = this.fighters.all.filter((f) => !f.dead && f.squad.faction === 'police').length;
    if (this.spawnTimer <= 0 && this.units.length < (UNITS[level] as number) && officers + this.units.length * 0.5 < MAX_OFFICERS && this.fleet.vehicles.length < 76) {
      this.spawnTimer = 3;
      this.spawn(viewer, this.lastKnown);
    }

    const { x: vx, z: vz } = player.velocity;
    const prey: Quarry = { ...target, vx, vz, speed: player.speed, onFoot: player.mode === 'pied', vehicle: player.vehicle };
    const top = 17 + level * 3.2;
    let closeEnough = false;
    for (let k = this.units.length - 1; k >= 0; k--) {
      const u = this.units[k] as CrewedCar;
      const v = u.vehicle;
      const d = Math.hypot(target.x - v.x, target.z - v.z);
      if (d > 210 || u.lost) {
        // Hors course : une autre patrouille prendra le relais, après un délai.
        this.drop(k);
        this.spawnTimer = Math.max(this.spawnTimer, 5);
        v.siren = false;
        v.driver = 'aucun';
        continue;
      }
      this.nearestDistance = Math.min(this.nearestDistance, d);
      // À faible indice, la patrouille serre le joueur ; à partir de trois étoiles, elle percute.
      u.update(prey, this.lastKnown ?? target, top, level >= 3, fight);
      if (!u.deployed && d < SIGHT && u.driver.direct) {
        this.seen = true;
        this.lastKnown = { ...target };
      }
      if (d < 7.5) closeEnough = true;
    }
    for (const f of this.fighters.all) {
      if (f.dead || f.squad.faction !== 'police') continue;
      const d = Math.hypot(target.x - f.x, target.z - f.z);
      if (f.seesPlayer) {
        this.seen = true;
        this.lastKnown = { ...target };
      }
      if (d < 3.4) closeEnough = true;
    }

    // Tirs par la vitre pendant la poursuite.
    this.gunTimer -= h;
    if (fight && level >= 3 && this.gunTimer <= 0) {
      const shooter = this.units.find((u) => !u.deployed && u.crew > 1 && u.driver.direct && Math.hypot(u.vehicle.x - target.x, u.vehicle.z - target.z) < 34);
      this.gunTimer = 0.42 + Math.random() * 0.5;
      if (shooter) this.onCarFire(shooter.vehicle, level >= 4 ? 'mitraillette' : 'pistolet');
    }

    const cornered = active && !fight && closeEnough && player.speed < (player.mode === 'pied' ? 3 : 1.6);
    this.arrest = clamp(this.arrest + (cornered ? h / ARREST_TIME : -h / 1.2), 0, 1);
  }

  private spawn(viewer: Viewer, target: Vec2): void {
    const spot = this.traffic.findLane(viewer, 75, 165, target);
    if (!spot) return;
    const v = this.fleet.spawn('police', '#eef0f2', spot.p.x, spot.p.z, spot.yaw);
    v.driver = 'police';
    v.siren = true;
    v.setSpeed(9);
    this.units.push(new CrewedCar(v, this.fighters, this.city, this.fleet, 'police', 2, (squad: Squad, at: Vec2) => this.recruit(squad, at)));
  }

  /** Équipement renforcé quand l'indice monte. */
  private recruit(squad: Squad, at: Vec2): ReturnType<FighterSystem['spawn']> {
    const { level } = this.wanted;
    const weapon: GunId = level >= 5 ? (Math.random() < 0.6 ? 'carabine' : 'pompe') : level === 4 ? (Math.random() < 0.6 ? 'mitraillette' : 'pompe') : 'pistolet';
    return this.fighters.spawn(squad, at, weapon, { health: 90, armor: level >= 4 ? 70 : 0 });
  }
}
