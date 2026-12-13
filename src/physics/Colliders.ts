import type { Vec2 } from '../core/math';

/** Boîte orientée vue de dessus, utilisée par le joueur, la caméra, les lignes de vue et cannon-es. */
export interface Obb {
  x: number;
  z: number;
  hx: number;
  hz: number;
  cos: number;
  sin: number;
  yaw: number;
  height: number;
  /** Masque la vue (immeubles) par opposition aux troncs et parapets. */
  opaque: boolean;
}

export function makeObb(x: number, z: number, hx: number, hz: number, yaw: number, height: number, opaque: boolean): Obb {
  return { x, z, hx, hz, yaw, cos: Math.cos(yaw), sin: Math.sin(yaw), height, opaque };
}

type Box2 = Pick<Obb, 'x' | 'z' | 'hx' | 'hz' | 'cos' | 'sin'>;

/** Repousse un cercle hors d'une boîte. Renvoie la normale et la profondeur, ou null sans contact. */
export function circleVsObb(px: number, pz: number, r: number, b: Box2): { nx: number; nz: number; depth: number } | null {
  const dx = px - b.x;
  const dz = pz - b.z;
  const lx = dx * b.cos - dz * b.sin;
  const lz = dx * b.sin + dz * b.cos;
  const cx = Math.max(-b.hx, Math.min(b.hx, lx));
  const cz = Math.max(-b.hz, Math.min(b.hz, lz));
  let nx = lx - cx;
  let nz = lz - cz;
  const d = Math.hypot(nx, nz);
  if (d >= r) return null;
  let depth: number;
  if (d > 1e-6) {
    nx /= d;
    nz /= d;
    depth = r - d;
  } else {
    // Centre à l'intérieur : sortie par la face la plus proche.
    const ox = b.hx - Math.abs(lx);
    const oz = b.hz - Math.abs(lz);
    if (ox < oz) {
      nx = Math.sign(lx) || 1;
      nz = 0;
      depth = ox + r;
    } else {
      nx = 0;
      nz = Math.sign(lz) || 1;
      depth = oz + r;
    }
  }
  return { nx: nx * b.cos + nz * b.sin, nz: -nx * b.sin + nz * b.cos, depth };
}

/** Intersection segment / boîte : fraction [0, 1] du premier contact, ou Infinity. */
function segmentVsObb(ax: number, az: number, bx: number, bz: number, o: Obb, pad: number): number {
  const local = (x: number, z: number): [number, number] => {
    const dx = x - o.x;
    const dz = z - o.z;
    return [dx * o.cos - dz * o.sin, dx * o.sin + dz * o.cos];
  };
  const [x0, z0] = local(ax, az);
  const [x1, z1] = local(bx, bz);
  let tMin = 0;
  let tMax = 1;
  for (const [p, d, h] of [
    [x0, x1 - x0, o.hx + pad],
    [z0, z1 - z0, o.hz + pad],
  ] as const) {
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(p) > h) return Infinity;
      continue;
    }
    const t0 = (-h - p) / d;
    const t1 = (h - p) / d;
    tMin = Math.max(tMin, Math.min(t0, t1));
    tMax = Math.min(tMax, Math.max(t0, t1));
    if (tMin > tMax) return Infinity;
  }
  return tMin;
}

const CELL = 24;

/** Index spatial des obstacles fixes. */
export class StaticColliders {
  readonly all: Obb[] = [];
  private readonly cells = new Map<number, Obb[]>();
  private readonly seen = new Set<Obb>();

  private key(cx: number, cz: number): number {
    return (cx + 512) * 1024 + (cz + 512);
  }

  add(o: Obb): void {
    this.all.push(o);
    const ex = Math.abs(o.hx * o.cos) + Math.abs(o.hz * o.sin);
    const ez = Math.abs(o.hx * o.sin) + Math.abs(o.hz * o.cos);
    for (let cx = Math.floor((o.x - ex) / CELL); cx <= Math.floor((o.x + ex) / CELL); cx++) {
      for (let cz = Math.floor((o.z - ez) / CELL); cz <= Math.floor((o.z + ez) / CELL); cz++) {
        const k = this.key(cx, cz);
        const list = this.cells.get(k);
        if (list) list.push(o);
        else this.cells.set(k, [o]);
      }
    }
  }

  query(x0: number, z0: number, x1: number, z1: number, visit: (o: Obb) => void): void {
    this.seen.clear();
    for (let cx = Math.floor(Math.min(x0, x1) / CELL); cx <= Math.floor(Math.max(x0, x1) / CELL); cx++) {
      for (let cz = Math.floor(Math.min(z0, z1) / CELL); cz <= Math.floor(Math.max(z0, z1) / CELL); cz++) {
        for (const o of this.cells.get(this.key(cx, cz)) ?? []) {
          if (this.seen.has(o)) continue;
          this.seen.add(o);
          visit(o);
        }
      }
    }
  }

  /** Résout un cercle contre le décor ; renvoie la position corrigée. */
  resolveCircle(p: Vec2, r: number, y = 0): Vec2 {
    let { x, z } = p;
    for (let pass = 0; pass < 2; pass++) {
      this.query(x - r, z - r, x + r, z + r, (o) => {
        if (y > o.height) return;
        const hit = circleVsObb(x, z, r, o);
        if (hit) {
          x += hit.nx * hit.depth;
          z += hit.nz * hit.depth;
        }
      });
    }
    return { x, z };
  }

  overlaps(x: number, z: number, r: number): boolean {
    let hit = false;
    this.query(x - r, z - r, x + r, z + r, (o) => {
      hit ||= circleVsObb(x, z, r, o) !== null;
    });
    return hit;
  }

  /** Fraction libre d'un segment avant le premier immeuble. */
  raycast(a: Vec2, b: Vec2, pad = 0): number {
    let best = Infinity;
    this.query(Math.min(a.x, b.x) - pad, Math.min(a.z, b.z) - pad, Math.max(a.x, b.x) + pad, Math.max(a.z, b.z) + pad, (o) => {
      if (o.opaque) best = Math.min(best, segmentVsObb(a.x, a.z, b.x, b.z, o, pad));
    });
    return best;
  }

  clearView(a: Vec2, b: Vec2): boolean {
    return this.raycast(a, b) === Infinity;
  }
}
