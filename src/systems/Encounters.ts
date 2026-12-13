import type { Vec2 } from '../core/math';
import type { Player } from '../entities/Player';
import type { Vehicle } from '../entities/Vehicle';
import type { GunId } from '../entities/Weapons';
import { FIXED_STEP } from '../physics/PhysicsWorld';
import type { City } from '../world/City';
import type { Faction, FighterSystem, Squad } from './FighterSystem';
import type { Fleet } from './Fleet';
import { LaneDriver } from './LaneDriver';
import { CrewedCar, type Quarry } from './Pursuit';
import type { TrafficSystem, Viewer } from './TrafficSystem';

/** Briques de combat et de poursuite communes aux missions libres et à l'histoire. */
export interface EncounterWorld {
  city: City;
  fleet: Fleet;
  traffic: TrafficSystem;
  fighters: FighterSystem;
}

export const HITS_NEEDED = 3;

const ARMOURY: readonly (readonly GunId[])[] = [
  ['pistolet', 'pistolet', 'mitraillette'],
  ['pistolet', 'mitraillette', 'pompe'],
  ['mitraillette', 'pompe', 'carabine'],
];
const CAR_PAINT: Record<Faction, string> = { corbeaux: '#17141c', canal: '#5a2f14', milice: '#23272c', police: '#eef0f2' };

/** Arme d'un adversaire selon le niveau de la vague. */
export function weaponFor(level: number): GunId {
  const pool = ARMOURY[Math.min(level, 2)] as readonly GunId[];
  return pool[Math.floor(Math.random() * pool.length)] as GunId;
}

/** Dispose des gardes en cercle autour d'un point. */
export function ringGuards(fighters: FighterSystem, squad: Squad, zone: Vec2, count: number, level: number): void {
  for (let k = 0; k < count; k++) {
    const a = (k / count) * 6.28 + Math.random() * 0.6;
    const r = 6 + Math.random() * 7;
    fighters.spawn(squad, { x: zone.x + Math.cos(a) * r, z: zone.z + Math.sin(a) * r }, weaponFor(level));
  }
}

/** Voiture en fuite, placée sur la première portion de voie libre devant le joueur. */
export function spawnRunaway(world: EncounterWorld, player: Player, paint: string, lead = 22, cruise = 17.5): Vehicle {
  const { city, fleet, traffic } = world;
  const { layout } = city;
  const p = player.position;
  const lane = LaneDriver.nearestLane(city, p.x, p.z, player.yaw);
  const a = layout.node(lane.i, lane.j);
  const b = layout.node(lane.i + lane.d.di, lane.j + lane.d.dj);
  const length = Math.abs(b.x - a.x) + Math.abs(b.z - a.z);
  const road = layout.roadFor(lane.i, lane.j, lane.d);
  let along = Math.min(lane.along + lead, length - 14);
  let spot = layout.lanePoint(lane.i, lane.j, lane.d, along, road.lanes[0] as number);
  for (let k = 0; k < 5 && !fleet.isFree(spot.x, spot.z, 6); k++) {
    along -= 7;
    spot = layout.lanePoint(lane.i, lane.j, lane.d, along, road.lanes[0] as number);
  }
  for (const v of [...fleet.vehicles]) {
    if (v !== player.vehicle && v.driver !== 'police' && Math.hypot(v.x - spot.x, v.z - spot.z) < 6) traffic.remove(v);
  }
  const v = fleet.spawn('berline', paint, spot.x, spot.z, Math.atan2(lane.d.di, lane.d.dj));
  v.driver = 'fuyard';
  v.setSpeed(cruise * 0.6);
  traffic.assign(v, new LaneDriver(v, city, { ...lane, lane: 0, along }, { cruise, turnSpeed: 8, reckless: true }));
  return v;
}

/** Voitures d'une bande lancées l'une après l'autre aux trousses du joueur. */
export class RaiderPack {
  private readonly cars: CrewedCar[] = [];
  private sent = 0;
  private timer = 5;
  private gun = 0;

  constructor(
    private readonly world: EncounterWorld,
    private readonly faction: Faction,
    private readonly total: number,
    private readonly fire: (v: Vehicle, weapon: GunId) => void,
  ) {}

  update(dt: number, player: Player, viewer: Viewer): void {
    this.timer -= dt;
    if (this.timer > 0 || this.sent >= this.total || this.cars.length >= 2) return;
    this.timer = 7;
    const { traffic, fleet, fighters, city } = this.world;
    const spot = traffic.findLane(viewer, 55, 130, player.position);
    if (!spot) return;
    const v = fleet.spawn('berline', CAR_PAINT[this.faction], spot.p.x, spot.p.z, spot.yaw);
    v.driver = 'bande';
    v.setSpeed(10);
    const car = new CrewedCar(v, fighters, city, fleet, this.faction, 2, (squad, at) => fighters.spawn(squad, at, weaponFor(1)));
    car.squad.hostile = true;
    this.cars.push(car);
    this.sent++;
  }

  /** Conduite, au pas fixe de la physique. */
  fixedUpdate(player: Player): void {
    const p = player.position;
    const { x: vx, z: vz } = player.velocity;
    const prey: Quarry = { ...p, vx, vz, speed: player.speed, onFoot: player.mode === 'pied', vehicle: player.vehicle };
    for (const car of [...this.cars]) {
      if (car.lost || Math.hypot(car.vehicle.x - p.x, car.vehicle.z - p.z) > 200) {
        this.abandon(car);
        this.cars.splice(this.cars.indexOf(car), 1);
        continue;
      }
      car.update(prey, p, 25, true, true);
    }
    this.gun -= FIXED_STEP;
    if (this.gun > 0) return;
    this.gun = 0.22 + Math.random() * 0.5;
    const shooter = this.cars.find((c) => !c.deployed && c.crew > 0 && c.driver.direct && Math.hypot(c.vehicle.x - p.x, c.vehicle.z - p.z) < 36);
    if (shooter) this.fire(shooter.vehicle, 'mitraillette');
  }

  private abandon(car: CrewedCar): void {
    car.vehicle.driver = 'aucun';
    car.squad.purpose = 'evenement';
    car.squad.leash = 40;
  }

  stop(): void {
    for (const car of this.cars) {
      this.abandon(car);
      this.world.fighters.disperse(car.squad);
    }
    this.cars.length = 0;
  }

  /** Retire aussitôt voitures et équipages (reprise, cinématique). */
  clear(): void {
    for (const car of this.cars) {
      this.world.fighters.dissolve(car.squad);
      this.world.traffic.remove(car.vehicle);
    }
    this.cars.length = 0;
  }
}
