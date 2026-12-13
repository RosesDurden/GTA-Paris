import { BufferGeometry, Color, Float32BufferAttribute } from 'three';

export type V3 = [number, number, number];
export type UvRect = [u0: number, v0: number, u1: number, v1: number];

const WHITE = new Color(1, 1, 1);

/** Accumule des faces dans un seul BufferGeometry pour limiter le nombre d'appels de rendu. */
export class MeshBuilder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uv: number[] = [];
  private readonly col: number[] = [];
  private readonly idx: number[] = [];

  get empty(): boolean {
    return this.idx.length === 0;
  }

  /** Quadrilatère a-b-c-d en sens antihoraire vu de face (a = bas gauche). */
  quad(a: V3, b: V3, c: V3, d: V3, uv: UvRect = [0, 0, 1, 1], color: Color = WHITE): void {
    const base = this.pos.length / 3;
    const ux = c[0] - a[0];
    const uy = c[1] - a[1];
    const uz = c[2] - a[2];
    const vx = d[0] - b[0];
    const vy = d[1] - b[1];
    const vz = d[2] - b[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    for (const p of [a, b, c, d]) {
      this.pos.push(p[0], p[1], p[2]);
      this.nor.push(nx, ny, nz);
      this.col.push(color.r, color.g, color.b);
    }
    this.uv.push(uv[0], uv[1], uv[2], uv[1], uv[2], uv[3], uv[0], uv[3]);
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Boîte centrée en (cx, cy, cz), tournée autour de Y. */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, yaw = 0, color: Color = WHITE, uvScale = 0): void {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const p = (x: number, y: number, z: number): V3 => [
      cx + x * sx * 0.5 * c + z * sz * 0.5 * s,
      cy + y * sy * 0.5,
      cz - x * sx * 0.5 * s + z * sz * 0.5 * c,
    ];
    const uv = (w: number, h: number): UvRect => (uvScale ? [0, 0, w * uvScale, h * uvScale] : [0, 0, 1, 1]);
    this.quad(p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1), uv(sx, sy), color);
    this.quad(p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1), uv(sx, sy), color);
    this.quad(p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), uv(sz, sy), color);
    this.quad(p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1), uv(sz, sy), color);
    this.quad(p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1), uv(sx, sz), color);
    this.quad(p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1), uv(sx, sz), color);
  }

  /** Poutre de section carrée entre deux points quelconques. */
  beam(a: V3, b: V3, w: number, color: Color = WHITE): void {
    const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(...d) || 1;
    const n: V3 = [d[0] / len, d[1] / len, d[2] / len];
    const ref: V3 = Math.abs(n[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
    const cross = (p: V3, q: V3): V3 => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    let u = cross(ref, n);
    const ul = Math.hypot(...u);
    u = [(u[0] / ul) * w * 0.5, (u[1] / ul) * w * 0.5, (u[2] / ul) * w * 0.5];
    const v = cross(n, u);
    const at = (p: V3, su: number, sv: number): V3 => [
      p[0] + u[0] * su + v[0] * sv,
      p[1] + u[1] * su + v[1] * sv,
      p[2] + u[2] * su + v[2] * sv,
    ];
    const ring: [number, number][] = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    for (let k = 0; k < 4; k++) {
      const [u0, v0] = ring[k] as [number, number];
      const [u1, v1] = ring[(k + 1) % 4] as [number, number];
      this.quad(at(a, u0, v0), at(a, u1, v1), at(b, u1, v1), at(b, u0, v0), undefined, color);
    }
    this.quad(at(b, -1, -1), at(b, 1, -1), at(b, 1, 1), at(b, -1, 1), undefined, color);
    this.quad(at(a, 1, -1), at(a, -1, -1), at(a, -1, 1), at(a, 1, 1), undefined, color);
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}
