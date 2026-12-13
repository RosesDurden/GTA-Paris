import {
  BoxGeometry,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
  type Group,
  type Material,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Rng, type Vec2 } from '../core/math';
import { makeObb, type StaticColliders } from '../physics/Colliders';
import type { TerraceSpot } from './Buildings';
import { SIDEWALK_HEIGHT, SIDEWALK_WIDTH, type CityLayout, type Road } from './CityLayout';
import type { PropField } from './Props';
import { leavesTexture, posterTexture } from './textures';

export interface Seat extends Vec2 {
  yaw: number;
}

export const merge = (parts: BufferGeometry[]): BufferGeometry => {
  const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  if (!g) throw new Error('Fusion de géométrie impossible');
  return g;
};

export function tint(g: BufferGeometry, hex: string): BufferGeometry {
  const c = new Color(hex);
  const n = g.getAttribute('position').count;
  const data = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) data.set([c.r, c.g, c.b], k * 3);
  g.setAttribute('color', new Float32BufferAttribute(data, 3));
  return g;
}

/** Lampadaire parisien : fût cannelé en fonte, barre d'échelle et lanterne à quatre pans. */
function lampGeometry(): { iron: BufferGeometry; glass: BufferGeometry } {
  const profile: [number, number][] = [
    [0.3, 0],
    [0.3, 0.14],
    [0.22, 0.2],
    [0.24, 0.5],
    [0.15, 0.62],
    [0.17, 0.95],
    [0.09, 1.08],
    [0.065, 3.1],
    [0.1, 3.16],
    [0.06, 3.24],
    [0.05, 3.55],
    [0.17, 3.68],
  ];
  const shaft = new LatheGeometry(
    profile.map(([r, y]) => new Vector2(r, y)),
    10,
  );
  const bar = new CylinderGeometry(0.02, 0.02, 0.75, 6).rotateZ(Math.PI / 2).translate(0, 3.3, 0);
  const cage: BufferGeometry[] = [];
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2 + Math.PI / 4;
    cage.push(
      new CylinderGeometry(0.014, 0.014, 0.62, 4)
        .rotateZ(-0.16)
        .translate(0.23, 3.98, 0)
        .rotateY(a),
    );
  }
  const cap = new ConeGeometry(0.36, 0.26, 4).translate(0, 4.4, 0);
  const finial = new SphereGeometry(0.05, 6, 5).translate(0, 4.57, 0);
  const glass = new CylinderGeometry(0.255, 0.15, 0.56, 4).translate(0, 3.98, 0);
  return { iron: merge([shaft, bar, cap, finial, ...cage]), glass: merge([glass]) };
}

/** Platane : tronc fourchu et cartes de feuilles dont les normales rayonnent depuis le houppier. */
function treeGeometry(): { trunk: BufferGeometry; leaves: BufferGeometry } {
  const rng = new Rng(42);
  const trunk = merge([
    new CylinderGeometry(0.15, 0.24, 3.6, 8).translate(0, 1.8, 0),
    new CylinderGeometry(0.06, 0.13, 2.4, 6).rotateZ(0.5).translate(-0.5, 4.4, 0),
    new CylinderGeometry(0.06, 0.13, 2.4, 6).rotateZ(-0.45).rotateY(0.6).translate(0.4, 4.4, -0.25),
    new CylinderGeometry(0.05, 0.12, 2.6, 6).rotateX(0.4).translate(0, 4.6, 0.45),
  ]);
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const center = [0, 5.9, 0] as const;
  for (let k = 0; k < 84; k++) {
    const a = rng.range(0, Math.PI * 2);
    const u = rng.range(-1, 1);
    const r = Math.cbrt(rng.range(0.12, 1));
    const s = Math.sqrt(1 - u * u);
    const px = center[0] + Math.cos(a) * s * r * 2.35;
    const py = center[1] + u * r * 2.2;
    const pz = center[2] + Math.sin(a) * s * r * 2.35;
    const size = rng.range(0.75, 1.15);
    // Orientation quelconque de la carte.
    const yaw = rng.range(0, Math.PI * 2);
    const pitch = rng.range(-0.9, 0.9);
    const ux = Math.cos(yaw);
    const uz = -Math.sin(yaw);
    const vx = Math.sin(yaw) * Math.sin(pitch);
    const vy = Math.cos(pitch);
    const vz = Math.cos(yaw) * Math.sin(pitch);
    const corner = (cu: number, cv: number): void => {
      const x = px + (ux * cu + vx * cv) * size;
      const y = py + vy * cv * size;
      const z = pz + (uz * cu + vz * cv) * size;
      pos.push(x, y, z);
      const nx = x - center[0];
      const ny = y - center[1] + 0.8;
      const nz = z - center[2];
      const l = Math.hypot(nx, ny, nz) || 1;
      nor.push(nx / l, ny / l, nz / l);
      uv.push(cu * 0.5 + 0.5, cv * 0.5 + 0.5);
    };
    corner(-1, -1);
    corner(1, -1);
    corner(1, 1);
    corner(-1, -1);
    corner(1, 1);
    corner(-1, 1);
  }
  const leaves = new BufferGeometry();
  leaves.setAttribute('position', new Float32BufferAttribute(pos, 3));
  leaves.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  leaves.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  return { trunk, leaves };
}

function chairGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [
    tint(new CylinderGeometry(0.21, 0.2, 0.035, 10).translate(0, 0.46, 0), '#e9dcb8'),
    tint(new TorusGeometry(0.19, 0.016, 5, 12, Math.PI).translate(0, 0.66, -0.19), '#9c5a2c'),
    tint(new BoxGeometry(0.33, 0.2, 0.014).translate(0, 0.7, -0.19), '#e9dcb8'),
  ];
  for (const [x, z] of [
    [-0.16, -0.17],
    [0.16, -0.17],
    [-0.16, 0.16],
    [0.16, 0.16],
  ] as const) {
    const back = z < 0;
    parts.push(tint(new CylinderGeometry(0.014, 0.014, back ? 0.68 : 0.46, 5).translate(x, back ? 0.34 : 0.23, z), '#9c5a2c'));
  }
  return merge(parts);
}

function tableGeometry(): BufferGeometry {
  return merge([
    tint(new CylinderGeometry(0.33, 0.33, 0.03, 16).translate(0, 0.74, 0), '#efe9dc'),
    tint(new CylinderGeometry(0.34, 0.34, 0.02, 16).translate(0, 0.725, 0), '#b58a3c'),
    tint(new CylinderGeometry(0.03, 0.03, 0.7, 6).translate(0, 0.37, 0), '#1c1c1e'),
    tint(new CylinderGeometry(0.05, 0.22, 0.05, 8).translate(0, 0.03, 0), '#1c1c1e'),
    tint(new CylinderGeometry(0.035, 0.028, 0.06, 8).translate(0.12, 0.785, 0.05), '#ffffff'),
    tint(new CylinderGeometry(0.03, 0.022, 0.13, 8).translate(-0.1, 0.82, -0.06), '#c98a2c'),
  ]);
}

function benchGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let k = 0; k < 4; k++) parts.push(tint(new BoxGeometry(1.8, 0.035, 0.09).translate(0, 0.45, -0.16 + k * 0.11), '#3d5a3a'));
  for (let k = 0; k < 3; k++) parts.push(tint(new BoxGeometry(1.8, 0.09, 0.03).translate(0, 0.6 + k * 0.13, -0.25 - k * 0.02), '#3d5a3a'));
  for (const x of [-0.75, 0.75]) {
    parts.push(tint(new BoxGeometry(0.05, 0.45, 0.42).translate(x, 0.22, 0), '#1b231c'));
    parts.push(tint(new BoxGeometry(0.05, 0.5, 0.05).translate(x, 0.68, -0.28), '#1b231c'));
  }
  return merge(parts);
}

type InstanceRef = [InstancedMesh, number];
const SECTOR = 90;

type Placement = { x: number; z: number; yaw: number; scale?: number };

export class Furniture {
  /** Places assises en terrasse, occupées par des piétons attablés. */
  readonly seats: Seat[] = [];
  readonly trees: Vec2[] = [];
  private readonly details: { mesh: InstancedMesh; range: number }[] = [];

  constructor(
    private readonly layout: CityLayout,
    terraces: TerraceSpot[],
    private readonly colliders: StaticColliders,
    private readonly props: PropField,
    private readonly parent: Group,
  ) {
    this.lampsAndTrees();
    this.terraces(terraces);
    this.gardens();
    this.columns();
  }

  /**
   * Instancie des objets par secteurs, pour que le moteur écarte ceux qui sont hors champ.
   * `range` masque en plus les petits objets au-delà de cette distance.
   */
  private instanced(geometry: BufferGeometry, material: Material, items: Placement[], shadow = true, range = Infinity): InstanceRef[] {
    const sectors = new Map<string, number[]>();
    items.forEach((p, k) => {
      const key = `${Math.floor(p.x / SECTOR)},${Math.floor(p.z / SECTOR)}`;
      const list = sectors.get(key);
      if (list) list.push(k);
      else sectors.set(key, [k]);
    });
    const refs = new Array<InstanceRef>(items.length);
    const m = new Matrix4();
    const scale = new Vector3();
    for (const members of sectors.values()) {
      const mesh = new InstancedMesh(geometry, material, members.length);
      members.forEach((k, n) => {
        const p = items[k] as Placement;
        m.makeRotationY(p.yaw).scale(scale.setScalar(p.scale ?? 1)).setPosition(p.x, SIDEWALK_HEIGHT, p.z);
        mesh.setMatrixAt(n, m);
        refs[k] = [mesh, n];
      });
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      this.parent.add(mesh);
      if (range < Infinity) this.details.push({ mesh, range });
    }
    return refs;
  }

  update(x: number, z: number): void {
    for (const { mesh, range } of this.details) {
      const s = mesh.boundingSphere;
      if (s) mesh.visible = Math.hypot(s.center.x - x, s.center.z - z) - s.radius < range;
    }
  }

  /** Parcourt les deux trottoirs d'une rue, tronçon par tronçon. */
  private alongSidewalks(road: Road, margin: number, step: number, visit: (p: Placement, index: number) => void): void {
    const cross = road.axis === 'x' ? this.layout.vertical : this.layout.horizontal;
    for (let k = 0; k < cross.length - 1; k++) {
      const a = (cross[k] as Road).pos + (cross[k] as Road).half + margin;
      const b = (cross[k + 1] as Road).pos - (cross[k + 1] as Road).half - margin;
      const n = Math.max(1, Math.floor((b - a) / step));
      for (let s = 0; s <= n; s++) {
        const along = a + ((b - a) * s) / n;
        for (const side of [-1, 1]) {
          const l = road.pos + side * (road.half + 1);
          const yaw = road.axis === 'x' ? (side > 0 ? Math.PI : 0) : side > 0 ? -Math.PI / 2 : Math.PI / 2;
          visit(road.axis === 'x' ? { x: along, z: l, yaw } : { x: l, z: along, yaw }, s);
        }
      }
    }
  }

  private lampsAndTrees(): void {
    const rng = new Rng(7);
    const lamps: Placement[] = [];
    const tree = treeGeometry();
    const bark = new MeshStandardMaterial({ color: '#8d8069', roughness: 0.95 });
    const foliage = new MeshStandardMaterial({ map: leavesTexture(), alphaTest: 0.5, side: DoubleSide, roughness: 0.9 });
    const plant = (items: Placement[]): void => {
      if (!items.length) return;
      this.instanced(tree.trunk, bark, items);
      this.instanced(tree.leaves, foliage, items);
      for (const t of items) {
        this.trees.push({ x: t.x, z: t.z });
        this.colliders.add(makeObb(t.x, t.z, 0.25, 0.25, 0, 3, false));
      }
    };
    for (const road of [...this.layout.vertical, ...this.layout.horizontal]) {
      if (!road.boulevard) {
        this.alongSidewalks(road, 8, 24, (p) => lamps.push(p));
        continue;
      }
      const row: Placement[] = [];
      this.alongSidewalks(road, 8, 8.5, (p, k) => {
        if (k % 3 === 0) lamps.push(p);
        else row.push({ ...p, yaw: rng.range(0, 6.28), scale: rng.range(0.85, 1.18) });
      });
      plant(row);
    }
    for (const b of this.layout.blocks) {
      if (b.kind !== 'jardin') continue;
      const s = SIDEWALK_WIDTH;
      const items: Placement[] = [];
      for (let k = 0; k < 22; k++) {
        const x = rng.range(b.x0 + s + 4, b.x1 - s - 4);
        const z = rng.range(b.z0 + s + 4, b.z1 - s - 4);
        const clearX = Math.abs(x - (b.x0 + b.x1) / 2) > 7;
        const clearZ = Math.abs(z - (b.z0 + b.z1) / 2) > 7;
        if (clearX && clearZ && items.every((o) => Math.hypot(o.x - x, o.z - z) > 5))
          items.push({ x, z, yaw: rng.range(0, 6.28), scale: rng.range(0.95, 1.35) });
      }
      plant(items);
    }
    const { iron, glass } = lampGeometry();
    const body = this.instanced(iron, new MeshStandardMaterial({ color: '#1d2b25', roughness: 0.5, metalness: 0.45 }), lamps);
    const light = this.instanced(glass, new MeshBasicMaterial({ color: new Color(3.2, 2.1, 1.05) }), lamps, false);
    lamps.forEach((l, k) => this.props.add({ x: l.x, z: l.z, radius: 0.22, tall: true, parts: [body[k] as InstanceRef, light[k] as InstanceRef] }));
  }

  private terraces(spots: TerraceSpot[]): void {
    const rng = new Rng(88);
    const chairs: Placement[] = [];
    const tables: Placement[] = [];
    const shades: (Placement & { color: string })[] = [];
    for (const t of spots) {
      const out = { x: Math.sin(t.yaw), z: Math.cos(t.yaw) };
      const side = { x: Math.cos(t.yaw), z: -Math.sin(t.yaw) };
      const n = Math.max(1, Math.floor(t.width / 2.2));
      for (let k = 0; k < n; k++) {
        const s = (k - (n - 1) / 2) * 2.15;
        const x = t.x + out.x * 1.5 + side.x * s;
        const z = t.z + out.z * 1.5 + side.z * s;
        tables.push({ x, z, yaw: rng.range(0, 6) });
        for (const e of [-1, 1]) {
          const yaw = Math.atan2(-side.x * e, -side.z * e) + rng.range(-0.25, 0.25);
          const c = { x: x + side.x * e * 0.68, z: z + side.z * e * 0.68, yaw };
          chairs.push(c);
          if (rng.chance(0.42)) this.seats.push(c);
        }
      }
      if (rng.chance(0.35)) shades.push({ x: t.x + out.x * 2.3, z: t.z + out.z * 2.3, yaw: t.yaw, color: t.color });
    }
    const painted = new MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
    const add = (g: BufferGeometry, items: Placement[], radius: number): void => {
      const refs = this.instanced(g, painted, items, true, 110);
      items.forEach((p, k) => this.props.add({ x: p.x, z: p.z, radius, tall: false, parts: [refs[k] as InstanceRef] }));
    };
    add(chairGeometry(), chairs, 0.2);
    add(tableGeometry(), tables, 0.32);
    const shade = merge([
      tint(new ConeGeometry(1.35, 0.5, 8, 1, true).translate(0, 2.55, 0), '#ffffff'),
      tint(new CylinderGeometry(0.03, 0.03, 2.7, 6).translate(0, 1.35, 0), '#6b5238'),
      tint(new CylinderGeometry(0.25, 0.28, 0.1, 10).translate(0, 0.05, 0), '#555555'),
    ]);
    const refs = this.instanced(shade, new MeshStandardMaterial({ vertexColors: true, side: DoubleSide, roughness: 0.85 }), shades);
    shades.forEach((s, k) => {
      const ref = refs[k] as InstanceRef;
      ref[0].setColorAt(ref[1], new Color(s.color).lerp(new Color('#ffffff'), 0.25));
      this.props.add({ x: s.x, z: s.z, radius: 0.15, tall: true, parts: [ref] });
    });
  }

  private gardens(): void {
    const benches: Placement[] = [];
    const basins: Placement[] = [];
    for (const b of this.layout.blocks) {
      if (b.kind !== 'jardin') continue;
      const cx = (b.x0 + b.x1) / 2;
      const cz = (b.z0 + b.z1) / 2;
      basins.push({ x: cx, z: cz, yaw: 0 });
      this.colliders.add(makeObb(cx, cz, 3, 3, Math.PI / 4, 1, false));
      this.colliders.add(makeObb(cx, cz, 3, 3, 0, 1, false));
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2;
        for (const r of [-3.2, 3.2]) {
          const d = 15;
          benches.push({ x: cx + Math.sin(a) * d + Math.cos(a) * r, z: cz + Math.cos(a) * d - Math.sin(a) * r, yaw: a + (r > 0 ? -Math.PI / 2 : Math.PI / 2) });
        }
      }
    }
    const refs = this.instanced(benchGeometry(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }), benches);
    benches.forEach((b, k) => this.props.add({ x: b.x, z: b.z, radius: 0.5, tall: false, parts: [refs[k] as InstanceRef] }));
    // Promeneurs assis sur les bancs.
    const rng = new Rng(51);
    for (const b of benches)
      for (const s of [-0.5, 0.45]) if (rng.chance(0.5)) this.seats.push({ x: b.x + Math.cos(b.yaw) * s, z: b.z - Math.sin(b.yaw) * s, yaw: b.yaw });
    const profile = [
      [0, 0.25],
      [2.9, 0.25],
      [2.95, 0.6],
      [3.25, 0.6],
      [3.3, 0],
    ].map(([r, y]) => new Vector2(r, y));
    const stone = merge([
      new LatheGeometry(profile.reverse(), 28),
      new CylinderGeometry(0.3, 0.5, 1.9, 10).translate(0, 0.95, 0),
      new CylinderGeometry(1.2, 0.35, 0.4, 16).translate(0, 2, 0),
      new CylinderGeometry(0.12, 0.22, 0.9, 8).translate(0, 2.6, 0),
      new SphereGeometry(0.24, 10, 8).translate(0, 3.15, 0),
    ]);
    this.instanced(stone, new MeshStandardMaterial({ color: '#cfc5b2', roughness: 0.8 }), basins);
    const water = merge([new CylinderGeometry(2.93, 2.93, 0.02, 28).translate(0, 0.46, 0), new CylinderGeometry(1.1, 1.1, 0.02, 16).translate(0, 2.2, 0)]);
    this.instanced(water, new MeshStandardMaterial({ color: '#4c6b70', roughness: 0.08, metalness: 0.1 }), basins, false);
  }

  /** Colonnes d'affichage aux angles des boulevards. */
  private columns(): void {
    const items: Placement[] = [];
    for (const b of this.layout.blocks) {
      if ((b.i * 3 + b.j * 5) % 4 !== 0) continue;
      const x = b.x1 - 8.6;
      const z = b.z1 - 1.1;
      if (this.colliders.overlaps(x, z, 0.8)) continue;
      items.push({ x, z, yaw: b.i });
      this.colliders.add(makeObb(x, z, 0.55, 0.55, 0.4, 4, false));
    }
    const green = merge([
      new CylinderGeometry(0.72, 0.78, 0.45, 16).translate(0, 0.22, 0),
      new CylinderGeometry(0.82, 0.7, 0.28, 16).translate(0, 3.2, 0),
      new SphereGeometry(0.7, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.9, 1).translate(0, 3.34, 0),
      new ConeGeometry(0.09, 0.5, 8).translate(0, 4.15, 0),
    ]);
    this.instanced(green, new MeshStandardMaterial({ color: '#1f3a2c', roughness: 0.5, metalness: 0.2 }), items);
    this.instanced(
      new CylinderGeometry(0.64, 0.64, 2.65, 20, 1, true).translate(0, 1.76, 0),
      new MeshStandardMaterial({ map: posterTexture(), roughness: 0.7 }),
      items,
    );
  }
}
