import { Rng, type Vec2 } from '../core/math';
import { randomPaint, type VehicleKind } from '../entities/VehicleModel';
import type { Vehicle } from '../entities/Vehicle';
import { FIXED_STEP } from '../physics/PhysicsWorld';
import type { City } from '../world/City';
import { DIRS } from '../world/CityLayout';
import type { Fleet, HumanObstacle } from './Fleet';
import { LaneDriver } from './LaneDriver';

export interface Viewer extends Vec2 {
  /** Direction du regard de la caméra. */
  dirX: number;
  dirZ: number;
}

interface ParkedSpot extends Vec2 {
  yaw: number;
  kind: VehicleKind;
  paint: string;
}

const MAX_TRAFFIC = 26;
const MAX_PARKED = 20;
const SPAWN_MIN = 65;
const SPAWN_MAX = 185;
const DESPAWN = 215;

/** Circulation civile diffusée autour du joueur, et voitures garées le long des trottoirs. */
export class TrafficSystem {
  private readonly drivers = new Map<Vehicle, LaneDriver>();
  private readonly spots: ParkedSpot[] = [];
  private streamTimer = 0;

  constructor(
    private readonly city: City,
    private readonly fleet: Fleet,
    reserved: Vec2[],
  ) {
    const rng = new Rng(404);
    const { layout } = city;
    for (const road of [...layout.vertical, ...layout.horizontal]) {
      const cross = road.axis === 'x' ? layout.vertical : layout.horizontal;
      for (let k = 0; k < cross.length - 1; k++) {
        const a = cross[k];
        const b = cross[k + 1];
        if (!a || !b) continue;
        for (let s = a.pos + a.half + 12; s < b.pos - b.half - 11; s += 6.4) {
          for (const side of [-1, 1]) {
            if (!rng.chance(0.42)) continue;
            const l = road.pos + side * road.parking;
            const p = road.axis === 'x' ? { x: s, z: l } : { x: l, z: s };
            if (reserved.some((r) => Math.hypot(r.x - p.x, r.z - p.z) < 9)) continue;
            // Garées dans le sens de la circulation de leur côté de rue.
            const yaw = road.axis === 'x' ? (side > 0 ? Math.PI / 2 : -Math.PI / 2) : side > 0 ? Math.PI : 0;
            const kind = rng.pick<VehicleKind>(['berline', 'citadine', 'citadine', 'berline', 'fourgon', 'sportive']);
            this.spots.push({ ...p, yaw, kind, paint: randomPaint(kind) });
          }
        }
      }
    }
  }

  driverOf = (v: Vehicle): LaneDriver | undefined => this.drivers.get(v);

  /** Le conducteur quitte la voiture (vol par le joueur, réquisition). */
  release(v: Vehicle): void {
    this.drivers.delete(v);
    v.driver = 'aucun';
    v.horn = false;
    v.parkedSpot = -1;
  }

  assign(v: Vehicle, driver: LaneDriver): void {
    this.drivers.set(v, driver);
  }

  private visible(p: Vec2, viewer: Viewer): boolean {
    const dx = p.x - viewer.x;
    const dz = p.z - viewer.z;
    const d = Math.hypot(dx, dz) || 1;
    return (dx * viewer.dirX + dz * viewer.dirZ) / d > 0.45 && this.city.colliders.clearView(viewer, p);
  }

  /** Position libre sur une voie à distance voulue du joueur, hors champ si possible. */
  findLane(viewer: Viewer, min: number, max: number, center: Vec2 = viewer): { start: ConstructorParameters<typeof LaneDriver>[2]; p: Vec2; yaw: number } | null {
    const { layout } = this.city;
    for (let attempt = 0; attempt < 24; attempt++) {
      const i = Math.floor(Math.random() * layout.cols);
      const j = Math.floor(Math.random() * layout.rows);
      const d = DIRS[Math.floor(Math.random() * 4)];
      if (!d || !layout.hasNode(i + d.di, j + d.dj)) continue;
      const a = layout.node(i, j);
      const b = layout.node(i + d.di, j + d.dj);
      const length = Math.abs(b.x - a.x) + Math.abs(b.z - a.z);
      const road = layout.roadFor(i, j, d);
      const lane = Math.floor(Math.random() * road.lanes.length);
      const along = layout.crossHalf(i, j, d) + 8 + Math.random() * (length * 0.45);
      const p = layout.lanePoint(i, j, d, along, road.lanes[lane] as number);
      const distance = Math.hypot(p.x - viewer.x, p.z - viewer.z);
      const reach = Math.hypot(p.x - center.x, p.z - center.z);
      if (distance < min || reach > max) continue;
      if (distance < 130 && this.visible(p, viewer)) continue;
      if (!this.fleet.isFree(p.x, p.z, 11)) continue;
      return { start: { i, j, d, lane, along }, p, yaw: Math.atan2(d.di, d.dj) };
    }
    return null;
  }

  private spawnCivil(viewer: Viewer, min: number): boolean {
    const spot = this.findLane(viewer, min, SPAWN_MAX);
    if (!spot) return false;
    const r = Math.random();
    const kind: VehicleKind = r < 0.24 ? 'taxi' : r < 0.52 ? 'berline' : r < 0.82 ? 'citadine' : r < 0.92 ? 'fourgon' : 'sportive';
    const v = this.fleet.spawn(kind, randomPaint(kind), spot.p.x, spot.p.z, spot.yaw);
    v.driver = 'civil';
    const cruise = 8.5 + Math.random() * 3.5;
    v.setSpeed(cruise * 0.8);
    this.drivers.set(v, new LaneDriver(v, this.city, spot.start, { cruise, turnSpeed: 4.6, reckless: false }));
    return true;
  }

  populate(viewer: Viewer): void {
    for (let k = 0; k < MAX_TRAFFIC; k++) this.spawnCivil(viewer, 22);
    this.streamParked(viewer);
  }

  private streamParked(viewer: Viewer): void {
    const active = new Set<number>();
    for (const v of this.fleet.vehicles) if (v.parkedSpot >= 0) active.add(v.parkedSpot);
    if (active.size >= MAX_PARKED) return;
    const candidates = this.spots
      .map((s, k) => ({ s, k, d: Math.hypot(s.x - viewer.x, s.z - viewer.z) }))
      .filter((c) => c.d < 95 && !active.has(c.k))
      .sort((a, b) => a.d - b.d);
    for (const { s, k } of candidates) {
      if (active.size >= MAX_PARKED) break;
      if (!this.fleet.isFree(s.x, s.z, 5.2)) continue;
      const v = this.fleet.spawn(s.kind, s.paint, s.x, s.z, s.yaw);
      v.parkedSpot = k;
      active.add(k);
    }
  }

  fixedUpdate(humans: readonly HumanObstacle[]): void {
    const around = { vehicles: this.fleet.vehicles, humans, driverOf: this.driverOf };
    for (const driver of this.drivers.values()) driver.fixedUpdate(around);
  }

  /** Coups de feu : les conducteurs proches accélèrent ou abandonnent leur voiture. */
  panic(x: number, z: number, radius: number, abandon: (v: Vehicle) => void): void {
    for (const [v, driver] of [...this.drivers]) {
      if (v.driver !== 'civil') continue;
      const d = Math.hypot(v.x - x, v.z - z);
      if (d > radius) continue;
      if (driver.panic <= 0 && d < radius * 0.6 && Math.abs(v.speed) < 3 && Math.random() < 0.3) {
        this.release(v);
        abandon(v);
        continue;
      }
      driver.panic = 7;
    }
  }

  /** Fait entrer et sortir les véhicules de la zone active. `keep` protège la voiture du joueur. */
  stream(viewer: Viewer, keep: Vehicle | null): void {
    this.streamTimer += FIXED_STEP;
    if (this.streamTimer < 0.5) return;
    this.streamTimer = 0;
    let civil = 0;
    for (const v of [...this.fleet.vehicles]) {
      if (v === keep || v.driver === 'joueur' || v.driver === 'police' || v.driver === 'fuyard' || v.driver === 'bande') continue;
      const d = Math.hypot(v.x - viewer.x, v.z - viewer.z);
      const driver = this.drivers.get(v);
      const limit = driver ? DESPAWN : v.wreck ? 90 : 125;
      const jammed = driver !== undefined && driver.blockedTime > 14 && d > 40 && !this.visible(v, viewer);
      if (d > limit || jammed) {
        this.drivers.delete(v);
        this.fleet.remove(v);
      } else if (driver) {
        civil++;
      }
    }
    for (let k = 0; k < 2 && civil < MAX_TRAFFIC; k++) if (this.spawnCivil(viewer, SPAWN_MIN)) civil++;
    this.streamParked(viewer);
  }

  remove(v: Vehicle): void {
    this.drivers.delete(v);
    this.fleet.remove(v);
  }
}
