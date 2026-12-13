import { clamp, damp, type Vec2 } from '../core/math';
import type { Vehicle } from '../entities/Vehicle';
import { FIXED_STEP } from '../physics/PhysicsWorld';
import type { City } from '../world/City';
import { DIRS, type Axis, type Dir } from '../world/CityLayout';
import { STOP_LINE } from '../world/Streets';
import type { HumanObstacle } from './Fleet';

interface PathPoint extends Vec2 {
  dx: number;
  dz: number;
  turn: boolean;
  stop: { i: number; j: number; axis: Axis; d: Dir; left: boolean } | null;
}

export interface LaneStart {
  i: number;
  j: number;
  d: Dir;
  lane: number;
  along: number;
}

export interface DrivingStyle {
  cruise: number;
  turnSpeed: number;
  /** Ignore les feux et double les obstacles (fuyard). */
  reckless: boolean;
}

export interface Surroundings {
  vehicles: readonly Vehicle[];
  humans: readonly HumanObstacle[];
  driverOf: (v: Vehicle) => LaneDriver | undefined;
}

const DENSITY = 7;

/** Conducteur IA : suit les voies, respecte les feux et s'arrête derrière les obstacles. */
export class LaneDriver {
  private readonly path: PathPoint[] = [];
  private i: number;
  private j: number;
  private d: Dir;
  private lane: number;
  private along: number;
  private offset = 0;
  private yieldTime = 0;
  private stuckTime = 0;
  private reverseTime = 0;
  blocker: Vehicle | null = null;
  /** Temps passé arrêté derrière un obstacle (hors feu rouge). */
  blockedTime = 0;
  blockedByPlayer = 0;
  /** Secondes de panique restantes : le conducteur grille les feux pour s'enfuir. */
  panic = 0;

  constructor(
    readonly vehicle: Vehicle,
    private readonly city: City,
    start: LaneStart,
    readonly style: DrivingStyle,
  ) {
    this.i = start.i;
    this.j = start.j;
    this.d = start.d;
    this.lane = start.lane;
    this.along = start.along;
    this.extend();
  }

  /** Cherche la voie la plus proche d'une position quelconque, dans le sens du cap. */
  static nearestLane(city: City, x: number, z: number, yaw: number): LaneStart {
    const { layout } = city;
    const n = layout.nearestNode(x, z);
    const onVertical = Math.abs(x - layout.v(n.i).pos) < Math.abs(z - layout.h(n.j).pos);
    const heading = onVertical ? Math.sign(Math.cos(yaw)) || 1 : Math.sign(Math.sin(yaw)) || 1;
    let d: Dir = onVertical ? { di: 0, dj: heading } : { di: heading, dj: 0 };
    let i = n.i;
    let j = n.j;
    const node = layout.node(i, j);
    let along = (x - node.x) * d.di + (z - node.z) * d.dj;
    if (along < 0 && layout.hasNode(i - d.di, j - d.dj)) {
      i -= d.di;
      j -= d.dj;
      const back = layout.node(i, j);
      along = (x - back.x) * d.di + (z - back.z) * d.dj;
    }
    if (!layout.hasNode(i + d.di, j + d.dj)) {
      d = { di: -d.di || 0, dj: -d.dj || 0 };
      along = 0;
    }
    return { i, j, d, lane: 0, along: Math.max(0, along) };
  }

  private push(p: Vec2, dx: number, dz: number, turn = false, stop: PathPoint['stop'] = null): void {
    this.path.push({ x: p.x, z: p.z, dx, dz, turn, stop });
  }

  /** Ajoute au trajet la fin du tronçon courant, le carrefour suivant et le choix de direction. */
  private extend(): void {
    const { layout } = this.city;
    const { i, j, d } = this;
    const road = layout.roadFor(i, j, d);
    const offset = road.lanes[Math.min(this.lane, road.lanes.length - 1)] as number;
    const a = layout.node(i, j);
    const ni = i + d.di;
    const nj = j + d.dj;
    const b = layout.node(ni, nj);
    const length = Math.abs(b.x - a.x) + Math.abs(b.z - a.z);
    const cross = layout.crossHalf(ni, nj, d);
    const stopAt = length - cross - STOP_LINE - this.vehicle.spec.length / 2 - 0.7;
    const exitAt = length - cross - 0.5;

    // Choix de la direction suivante selon la voie occupée.
    const inner = road.lanes.length > 1 && this.lane === 0;
    const outer = road.lanes.length > 1 && this.lane === road.lanes.length - 1;
    const options = DIRS.filter((o) => !(o.di === -d.di && o.dj === -d.dj) && layout.hasNode(ni + o.di, nj + o.dj)).map((o) => {
      const cr = d.di * o.dj - d.dj * o.di; // > 0 : à droite
      const kind = cr > 0 ? 'droite' : cr < 0 ? 'gauche' : 'tout droit';
      let weight = kind === 'tout droit' ? 6 : kind === 'droite' ? 2.4 : 1.3;
      if ((kind === 'droite' && inner) || (kind === 'gauche' && outer)) weight = 0.001;
      return { o, kind, weight };
    });
    let roll = Math.random() * options.reduce((s, o) => s + o.weight, 0);
    const next = options.find((o) => (roll -= o.weight) <= 0) ?? options[options.length - 1];
    if (!next) return;

    const from = Math.max(this.along, layout.crossHalf(i, j, d) + 0.5);
    for (let s = from + DENSITY; s < stopAt - 2; s += DENSITY) this.push(layout.lanePoint(i, j, d, s, offset), d.di, d.dj);
    if (stopAt > this.along) {
      this.push(layout.lanePoint(i, j, d, stopAt, offset), d.di, d.dj, false, {
        i: ni,
        j: nj,
        axis: d.di ? 'x' : 'z',
        d,
        left: next.kind === 'gauche',
      });
    }
    const exit = layout.lanePoint(i, j, d, exitAt, offset);
    this.push(exit, d.di, d.dj);

    const newRoad = layout.roadFor(ni, nj, next.o);
    const last = newRoad.lanes.length - 1;
    const lane = next.kind === 'tout droit' ? Math.min(this.lane, last) : next.kind === 'droite' ? last : 0;
    const entryAt = layout.crossHalf(ni, nj, next.o) + 0.5;
    const entry = layout.lanePoint(ni, nj, next.o, entryAt, newRoad.lanes[lane] as number);
    if (next.kind === 'tout droit') {
      const mid = { x: (exit.x + entry.x) / 2, z: (exit.z + entry.z) / 2 };
      this.push(mid, d.di, d.dj);
      this.push(entry, d.di, d.dj);
    } else {
      const corner = d.di ? { x: entry.x, z: exit.z } : { x: exit.x, z: entry.z };
      for (let k = 1; k <= 6; k++) {
        const t = k / 6;
        const u = 1 - t;
        const x = u * u * exit.x + 2 * u * t * corner.x + t * t * entry.x;
        const z = u * u * exit.z + 2 * u * t * corner.z + t * t * entry.z;
        const dx = u * (corner.x - exit.x) + t * (entry.x - corner.x);
        const dz = u * (corner.z - exit.z) + t * (entry.z - corner.z);
        const l = Math.hypot(dx, dz) || 1;
        this.push({ x, z }, dx / l, dz / l, true);
      }
    }
    this.i = ni;
    this.j = nj;
    this.d = next.o;
    this.lane = lane;
    this.along = entryAt;
  }

  private lookahead(distance: number): Vec2 {
    let { x, z } = this.vehicle;
    let left = distance;
    for (const p of this.path) {
      const l = Math.hypot(p.x - x, p.z - z);
      if (l >= left && l > 1e-3) return { x: x + ((p.x - x) / l) * left, z: z + ((p.z - z) / l) * left };
      left -= l;
      x = p.x;
      z = p.z;
    }
    return { x, z };
  }

  fixedUpdate(around: Surroundings): void {
    const h = FIXED_STEP;
    const v = this.vehicle;
    const { controls, spec } = v;
    while (this.path.length > 1) {
      const p = this.path[0] as PathPoint;
      const passed = (v.x - p.x) * p.dx + (v.z - p.z) * p.dz;
      if (passed < (p.stop ? 0.2 : -1.2)) break;
      this.path.shift();
    }
    while (this.path.length < 16) {
      const before = this.path.length;
      this.extend();
      if (this.path.length === before) break;
    }

    const speed = Math.max(0, v.speed);
    const ahead = this.lookahead(4.2 + speed * 0.42);
    let tx = ahead.x - v.x;
    let tz = ahead.z - v.z;
    const tl = Math.hypot(tx, tz) || 1;
    const dir = { x: tx / tl, z: tz / tl };
    if (Math.abs(this.offset) > 0.05) {
      tx += dir.z * this.offset;
      tz -= dir.x * this.offset;
    }
    const f = v.forward;
    const lateral = -tx * f.z + tz * f.x; // > 0 : à droite
    const frontal = tx * f.x + tz * f.z;
    const alpha = Math.atan2(lateral, frontal);
    const steer = Math.atan((2 * spec.wheelBase * Math.sin(alpha)) / tl) / 0.5;

    this.panic = Math.max(0, this.panic - h);
    const reckless = this.style.reckless || this.panic > 0;
    let wanted = this.style.cruise * (this.panic > 0 ? 1.6 : 1);
    let held = false;
    // Ralentissement avant virage et arrêt aux feux.
    let travelled = 0;
    let cx = v.x;
    let cz = v.z;
    for (const p of this.path) {
      travelled += Math.hypot(p.x - cx, p.z - cz);
      cx = p.x;
      cz = p.z;
      if (travelled > 45) break;
      if (p.turn) wanted = Math.min(wanted, Math.sqrt(this.style.turnSpeed ** 2 + 2 * 3.5 * Math.max(0, travelled - 1)));
      if (p.stop && !reckless) {
        const state = this.city.signals.state(p.stop.i, p.stop.j, p.stop.axis);
        const canStop = travelled > (speed * speed) / 14;
        let mustStop = state === 'rouge' || (state === 'orange' && canStop);
        if (!mustStop && p.stop.left && travelled < 6 && this.oncoming(p.stop, around)) {
          this.yieldTime += h;
          mustStop = this.yieldTime < 7;
        }
        if (mustStop) {
          wanted = Math.min(wanted, Math.sqrt(2 * 4.5 * Math.max(0, travelled - 0.4)));
          held ||= travelled < 3;
          break;
        }
      }
      if (p.turn) this.yieldTime = 0;
    }

    // Obstacles dans le couloir de circulation.
    const hw = spec.width / 2;
    const hl = spec.length / 2;
    this.blocker = null;
    let playerAhead = false;
    let overtake = false;
    for (const o of around.vehicles) {
      if (o === v) continue;
      const dx = o.x - v.x;
      const dz = o.z - v.z;
      const along = dx * dir.x + dz * dir.z;
      if (along < 0 || along > 34) continue;
      const of = o.forward;
      const c = Math.abs(of.x * dir.x + of.z * dir.z);
      const s = Math.abs(of.x * dir.z - of.z * dir.x);
      const across = Math.abs(-dx * dir.z + dz * dir.x);
      const oh = o.spec.length / 2;
      const ow = o.spec.width / 2;
      if (across > oh * s + ow * c + hw + 0.2) continue;
      const gap = along - (oh * c + ow * s) - hl;
      const other = around.driverOf(o);
      // Deux voitures qui s'attendent mutuellement : la plus ancienne passe.
      if (other?.blocker === v && v.id < o.id && speed < 1) continue;
      const ov = Math.max(0, o.velocity.x * dir.x + o.velocity.z * dir.z);
      const limit = ov + Math.sqrt(2 * 4.5 * Math.max(0, gap - 1.7));
      if (this.style.reckless && gap < 16) overtake = true;
      if (limit < wanted) {
        wanted = limit;
        if (gap < 5) this.blocker = o;
        if (gap < 6 && o.driver === 'joueur') playerAhead = true;
      }
    }
    for (const p of around.humans) {
      const dx = p.x - v.x;
      const dz = p.z - v.z;
      const along = dx * dir.x + dz * dir.z;
      if (along < 0 || along > 22) continue;
      if (Math.abs(-dx * dir.z + dz * dir.x) > hw + 0.55) continue;
      const gap = along - hl - 0.4;
      const limit = Math.sqrt(2 * 6 * Math.max(0, gap - 1.3));
      if (limit < wanted) {
        wanted = limit;
        if (p.isPlayer && gap < 5) playerAhead = true;
      }
    }
    if (this.style.reckless) wanted = Math.max(wanted, 5);
    this.offset = damp(this.offset, overtake ? 3.3 : 0, 2.5, h);

    const stopped = speed < 0.4;
    this.blockedTime = stopped && !held && wanted < 1 ? this.blockedTime + h : 0;
    this.blockedByPlayer = playerAhead && speed < 1.5 ? this.blockedByPlayer + h : 0;
    v.horn = this.blockedByPlayer > 1.6 && this.blockedByPlayer % 3.2 < 0.7;

    // Coincé contre le décor : courte marche arrière.
    this.stuckTime = wanted > 2 && stopped ? this.stuckTime + h : 0;
    if (this.stuckTime > 2) {
      this.reverseTime = 1.3;
      this.stuckTime = 0;
    }
    if (this.reverseTime > 0) {
      this.reverseTime -= h;
      controls.throttle = -0.7;
      controls.steer = -clamp(steer, -1, 1);
      controls.handbrake = false;
      return;
    }
    controls.steer = clamp(steer, -1, 1);
    const halt = wanted < 0.35 && Math.abs(v.speed) < 0.8;
    controls.handbrake = halt;
    controls.throttle = halt ? 0 : clamp((wanted - v.speed) * 0.55, -1, 1);
    if (controls.throttle < 0 && v.speed < 0.5) controls.throttle = 0;
  }

  /** Véhicule arrivant en face pendant une tourne-à-gauche. */
  private oncoming(stop: NonNullable<PathPoint['stop']>, around: Surroundings): boolean {
    const n = this.city.layout.node(stop.i, stop.j);
    return around.vehicles.some((o) => {
      if (o === this.vehicle || o.speed < 1.5) return false;
      const f = o.forward;
      if (f.x * stop.d.di + f.z * stop.d.dj > -0.8) return false;
      const ahead = (o.x - n.x) * stop.d.di + (o.z - n.z) * stop.d.dj;
      const across = Math.abs((o.x - n.x) * stop.d.dj + (o.z - n.z) * stop.d.di);
      return ahead > -6 && ahead < 32 && across < 11;
    });
  }
}
