import type { Vehicle } from '../entities/Vehicle';
import type { Obb, StaticColliders } from './Colliders';

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

/** Humain exposé aux tirs : cylindre vertical, la tête occupe le haut. */
export interface Target extends Point3 {
  height: number;
  owner: object;
}

export interface Hit extends Point3 {
  distance: number;
  nx: number;
  ny: number;
  nz: number;
  kind: 'decor' | 'sol' | 'voiture' | 'humain';
  vehicle: Vehicle | null;
  target: Target | null;
  head: boolean;
}

const BODY_RADIUS = 0.3;
const HEAD_RADIUS = 0.17;

/** Lancer de rayon contre une boîte alignée sur ses axes locaux. Écrit la normale locale dans `normal`. */
const normal: [number, number, number] = [0, 0, 0];
function slab(o: readonly number[], d: readonly number[], lo: readonly number[], hi: readonly number[], max: number): number {
  let t0 = 0;
  let t1 = max;
  let axis = -1;
  let sign = 0;
  for (let k = 0; k < 3; k++) {
    const ok = o[k] as number;
    const dk = d[k] as number;
    if (Math.abs(dk) < 1e-9) {
      if (ok < (lo[k] as number) || ok > (hi[k] as number)) return Infinity;
      continue;
    }
    const a = ((lo[k] as number) - ok) / dk;
    const b = ((hi[k] as number) - ok) / dk;
    const near = Math.min(a, b);
    if (near > t0) {
      t0 = near;
      axis = k;
      sign = dk > 0 ? -1 : 1;
    }
    t1 = Math.min(t1, Math.max(a, b));
    if (t0 > t1) return Infinity;
  }
  if (axis < 0) return Infinity; // départ à l'intérieur : on ne s'arrête pas
  normal[0] = normal[1] = normal[2] = 0;
  normal[axis] = sign;
  return t0;
}

/** Trajectoires des balles et lignes de vue en 3D : décor, voitures et humains. */
export class Ballistics {
  constructor(
    private readonly colliders: StaticColliders,
    private readonly vehicles: readonly Vehicle[],
  ) {}

  /** `d` doit être unitaire. `skip` : tireur ou voiture à ignorer. */
  trace(o: Point3, d: Point3, max: number, targets: readonly Target[], skip: object | null = null, skipVehicle: Vehicle | null = null): Hit | null {
    const best: Hit = { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, distance: max, kind: 'sol', vehicle: null, target: null, head: false };
    let found = false;
    if (d.y < -1e-5) {
      const t = (0.08 - o.y) / d.y;
      if (t > 0 && t < best.distance) {
        best.distance = t;
        found = true;
      }
    }
    const visit = (b: Obb): void => {
      const dx = o.x - b.x;
      const dz = o.z - b.z;
      const t = slab(
        [dx * b.cos - dz * b.sin, o.y, dx * b.sin + dz * b.cos],
        [d.x * b.cos - d.z * b.sin, d.y, d.x * b.sin + d.z * b.cos],
        [-b.hx, -1, -b.hz],
        [b.hx, b.height, b.hz],
        best.distance,
      );
      if (t >= best.distance) return;
      best.distance = t;
      best.kind = 'decor';
      best.nx = normal[0] * b.cos + normal[2] * b.sin;
      best.ny = normal[1];
      best.nz = -normal[0] * b.sin + normal[2] * b.cos;
      found = true;
    };
    // Avance par tronçons : l'index spatial n'est lu que le long du tir.
    const CHUNK = 24;
    for (let s = 0; s < best.distance; s += CHUNK) {
      const e = Math.min(best.distance, s + CHUNK);
      this.colliders.query(o.x + d.x * s, o.z + d.z * s, o.x + d.x * e, o.z + d.z * e, visit);
    }
    for (const v of this.vehicles) {
      if (v === skipVehicle) continue;
      const dx = o.x - v.x;
      const dz = o.z - v.z;
      const along = -(dx * d.x + dz * d.z);
      if (along < -3 || along > best.distance + 3) continue;
      if (Math.abs(dx * d.z - dz * d.x) > 3) continue;
      const cos = Math.cos(v.yaw);
      const sin = Math.sin(v.yaw);
      const lo = [dx * cos - dz * sin, o.y, dx * sin + dz * cos];
      const ld = [d.x * cos - d.z * sin, d.y, d.x * sin + d.z * cos];
      const { width, length, cabin } = v.spec;
      for (const [a, b] of [
        [[-width / 2, 0.22, -length / 2], [width / 2, cabin.belt, length / 2]],
        [[-width * 0.4, cabin.belt, cabin.rear - 0.25], [width * 0.4, cabin.roof, cabin.front + 0.3]],
      ] as const) {
        const t = slab(lo, ld, a, b, best.distance);
        if (t >= best.distance) continue;
        best.distance = t;
        best.kind = 'voiture';
        best.vehicle = v;
        best.nx = normal[0] * cos + normal[2] * sin;
        best.ny = normal[1];
        best.nz = -normal[0] * sin + normal[2] * cos;
        found = true;
      }
    }
    const flat = d.x * d.x + d.z * d.z;
    for (const h of targets) {
      if (h.owner === skip) continue;
      const dx = h.x - o.x;
      const dz = h.z - o.z;
      const along = (dx * d.x + dz * d.z) / (flat || 1e-9);
      if (along < 0 || along > best.distance + 1) continue;
      const off = Math.hypot(o.x + d.x * along - h.x, o.z + d.z * along - h.z);
      if (off > BODY_RADIUS) continue;
      const y = o.y + d.y * along - h.y;
      const headFrom = h.height - 0.3;
      if (y < -0.05 || y > h.height + 0.02) continue;
      const head = y > headFrom;
      if (head && off > HEAD_RADIUS) continue;
      const t = Math.max(0, along - Math.sqrt(BODY_RADIUS ** 2 - off ** 2));
      if (t >= best.distance) continue;
      best.distance = t;
      best.kind = 'humain';
      best.target = h;
      best.vehicle = null;
      best.head = head;
      best.nx = -d.x;
      best.ny = 0;
      best.nz = -d.z;
      found = true;
    }
    if (!found) return null;
    if (best.kind !== 'humain') best.target = null;
    if (best.kind !== 'voiture') best.vehicle = null;
    best.x = o.x + d.x * best.distance;
    best.y = o.y + d.y * best.distance;
    best.z = o.z + d.z * best.distance;
    return best;
  }

  /** Vrai si rien ne coupe la ligne entre deux points. */
  clear(a: Point3, b: Point3, skipVehicle: Vehicle | null = null): boolean {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const l = Math.hypot(dx, dy, dz);
    if (l < 0.05) return true;
    const hit = this.trace(a, { x: dx / l, y: dy / l, z: dz / l }, l - 0.05, [], null, skipVehicle);
    return hit === null;
  }
}
