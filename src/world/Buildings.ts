import { Color, DoubleSide, Group, Mesh, MeshStandardMaterial, type Material } from 'three';
import { Rng, lerp, type Vec2 } from '../core/math';
import { makeObb, type StaticColliders } from '../physics/Colliders';
import { PERIMETER_DEPTH, SIDEWALK_HEIGHT, SIDEWALK_WIDTH, type CityLayout } from './CityLayout';
import { MeshBuilder, type UvRect, type V3 } from './MeshBuilder';
import {
  DOOR_CELLS,
  FACADE_BAYS,
  SHOPS,
  SHOP_GRID,
  dormerTexture,
  facadeTexture,
  railTexture,
  shopAtlas,
  zincTexture,
} from './textures';

const GROUND_FLOOR = 4.6;
const FLOOR = 3.2;
const FLOORS = 5;
const CHUNK = 170;

type Layer = 'facadeA' | 'facadeB' | 'shops' | 'zinc' | 'stone' | 'rail' | 'dormer';
const LAYERS: readonly Layer[] = ['facadeA', 'facadeB', 'shops', 'zinc', 'stone', 'rail', 'dormer'];
/** Les détails fins ne projettent pas d'ombre : gain net pour un résultat visuellement identique. */
const SHADOW_LAYERS = new Set<Layer>(['facadeA', 'facadeB', 'zinc', 'stone']);

const STONE_TINTS = ['#fff6e2', '#f6e6c8', '#fbeed6', '#efe0c4', '#fff9ec', '#f2dcbc', '#e9dcc6'].map((c) => new Color(c));
const CORNICE = new Color('#e9dcc0');
const SLAB = new Color('#d9cbb0');
const BRICK = new Color('#b58a68');
const POT = new Color('#b9603a');
const WHITE = new Color('#f5efe2');

export interface TerraceSpot extends Vec2 {
  yaw: number; // direction de la rue vue depuis la façade
  width: number;
  color: string;
}

/** Générateur d'îlots haussmanniens : façades, balcons filants, combles en zinc, cheminées, devantures. */
export class BuildingGenerator {
  readonly terraces: TerraceSpot[] = [];
  private readonly chunks = new Map<string, Record<Layer, MeshBuilder>>();
  private readonly awningColors = new Map<string, Color>();

  constructor(
    layout: CityLayout,
    private readonly colliders: StaticColliders,
  ) {
    const rng = new Rng(1853);
    for (const b of layout.blocks) {
      if (b.kind !== 'immeubles') continue;
      const s = SIDEWALK_WIDTH;
      this.block(b.x0 + s, b.x1 - s, b.z0 + s, b.z1 - s, 6, rng);
    }
    // Rangées périphériques : la ville est fermée par des façades au nord, à l'est et au sud.
    const { x0, x1, z0, z1 } = layout.bounds;
    const d = PERIMETER_DEPTH;
    this.block(x0 - 6, x1 + d, z0 - d, z0, 0, rng);
    this.block(x0 - 6, x1 + d, z1, z1 + d, 0, rng);
    this.block(x1, x1 + d, z0, z1, 0, rng);
  }

  private at(x: number, z: number): Record<Layer, MeshBuilder> {
    const key = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    let c = this.chunks.get(key);
    if (!c) {
      c = Object.fromEntries(LAYERS.map((l) => [l, new MeshBuilder()])) as Record<Layer, MeshBuilder>;
      this.chunks.set(key, c);
    }
    return c;
  }

  private awning(hex: string): Color {
    let c = this.awningColors.get(hex);
    if (!c) this.awningColors.set(hex, (c = new Color(hex)));
    return c;
  }

  /** Îlot rectangulaire aux angles coupés (pan coupé parisien) de `cut` mètres. */
  private block(x0: number, x1: number, z0: number, z1: number, cut: number, rng: Rng): void {
    // Sens antihoraire vu du dessus : façade sud d'ouest en est, puis est, nord, ouest.
    const poly: Vec2[] = cut
      ? [
          { x: x0 + cut, z: z1 },
          { x: x1 - cut, z: z1 },
          { x: x1, z: z1 - cut },
          { x: x1, z: z0 + cut },
          { x: x1 - cut, z: z0 },
          { x: x0 + cut, z: z0 },
          { x: x0, z: z0 + cut },
          { x: x0, z: z1 - cut },
        ]
      : [
          { x: x0, z: z1 },
          { x: x1, z: z1 },
          { x: x1, z: z0 },
          { x: x0, z: z0 },
        ];
    const floorScale = rng.range(0.94, 1.08);
    const base = SIDEWALK_HEIGHT;
    const cornice = base + GROUND_FLOOR + FLOORS * FLOOR * floorScale;
    this.collide(x0, x1, z0, z1, cut, cornice + 4);

    const inner = this.inset(poly, 1.5);
    const top = this.inset(poly, 6);
    const n = poly.length;
    for (let k = 0; k < n; k++) {
      const next = (k + 1) % n;
      this.side(
        [poly[k] as Vec2, poly[next] as Vec2],
        [inner[k] as Vec2, inner[next] as Vec2],
        [top[k] as Vec2, top[next] as Vec2],
        base,
        cornice,
        FLOOR * floorScale,
        rng,
      );
    }
    // Faîtage plat.
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    const roof = this.at(cx, cz).zinc;
    const y = cornice + 4.9;
    for (let k = 0; k < n; k++) {
      const a = top[k] as Vec2;
      const b = top[(k + 1) % n] as Vec2;
      const c: V3 = [cx, y + 0.3, cz];
      roof.quad([a.x, y, a.z], [b.x, y, b.z], c, c, [0, 0, 4, 4]);
    }
  }

  private collide(x0: number, x1: number, z0: number, z1: number, cut: number, height: number): void {
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    const hx = (x1 - x0) / 2;
    const hz = (z1 - z0) / 2;
    if (!cut) {
      this.colliders.add(makeObb(cx, cz, hx, hz, 0, height, true));
      return;
    }
    this.colliders.add(makeObb(cx, cz, hx, hz - cut, 0, height, true));
    this.colliders.add(makeObb(cx, cz, hx - cut, hz, 0, height, true));
    // Une boîte tournée à 45° par angle épouse le pan coupé.
    const h = (cut * Math.SQRT2) / 2;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const mx = cx + sx * (hx - cut / 2) - sx * h * Math.SQRT1_2;
        const mz = cz + sz * (hz - cut / 2) - sz * h * Math.SQRT1_2;
        this.colliders.add(makeObb(mx, mz, h, h, Math.PI / 4, height, true));
      }
    }
  }

  /** Décale un polygone convexe vers l'intérieur (onglets exacts). */
  private inset(poly: Vec2[], d: number): Vec2[] {
    const n = poly.length;
    const normal = (a: Vec2, b: Vec2): Vec2 => {
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      return { x: -(b.z - a.z) / len, z: (b.x - a.x) / len };
    };
    return poly.map((p, k) => {
      const n0 = normal(poly[(k + n - 1) % n] as Vec2, p);
      const n1 = normal(p, poly[(k + 1) % n] as Vec2);
      const f = d / (1 + n0.x * n1.x + n0.z * n1.z);
      return { x: p.x - (n0.x + n1.x) * f, z: p.z - (n0.z + n1.z) * f };
    });
  }

  private side(
    line: [Vec2, Vec2],
    inner: [Vec2, Vec2],
    top: [Vec2, Vec2],
    base: number,
    cornice: number,
    floor: number,
    rng: Rng,
  ): void {
    const [a, b] = line;
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const t = { x: (b.x - a.x) / length, z: (b.z - a.z) / length };
    const nrm = { x: -t.z, z: t.x };
    const yaw = Math.atan2(-t.z, t.x);
    const count = Math.max(1, Math.round(length / 15));
    const on = (l: [Vec2, Vec2], f: number, y: number, out = 0): V3 => [
      lerp(l[0].x, l[1].x, f) + nrm.x * out,
      y,
      lerp(l[0].z, l[1].z, f) + nrm.z * out,
    ];

    for (let s = 0; s < count; s++) {
      const f0 = s / count;
      const f1 = (s + 1) / count;
      const w = length / count;
      const mid = on(line, (f0 + f1) / 2, 0);
      const layers = this.at(mid[0], mid[2]);
      const tint = rng.pick(STONE_TINTS).clone().multiplyScalar(rng.range(0.86, 1));
      const bays = Math.max(2, Math.round(w / 2.9));
      const y0 = base + GROUND_FLOOR;

      // Étages courants.
      const offset = rng.int(0, FACADE_BAYS - 1);
      layers[rng.chance(0.55) ? 'facadeA' : 'facadeB'].quad(
        on(line, f0, y0),
        on(line, f1, y0),
        on(line, f1, cornice),
        on(line, f0, cornice),
        [offset / FACADE_BAYS, 0, (offset + bays) / FACADE_BAYS, 1],
        tint,
      );

      this.groundFloor(line, f0, f1, w, base, yaw, nrm, layers, tint, rng);

      // Bandeau, corniche et pilastre mitoyen.
      const box = (f: number, y: number, out: number, sx: number, sy: number, sz: number, color: Color): void => {
        const p = on(line, f, y, out);
        layers.stone.box(p[0], p[1], p[2], sx, sy, sz, yaw, color);
      };
      const fm = (f0 + f1) / 2;
      box(fm, y0 + 0.05, 0.08, w, 0.3, 0.36, CORNICE);
      box(fm, cornice, 0.12, w + 0.05, 0.4, 0.75, CORNICE);
      box(fm, cornice - 0.35, 0.05, w, 0.25, 0.4, SLAB);

      // Balcons filants aux 2e et 5e étages.
      for (const level of [2, 5]) {
        const y = y0 + (level - 1) * floor;
        const depth = level === 2 ? 0.85 : 0.65;
        const bw = w - 0.5;
        box(fm, y + 0.02, depth / 2, bw, 0.16, depth, SLAB);
        const half = bw / 2 / length;
        const l = fm - half;
        const r = fm + half;
        const ry0 = y + 0.1;
        const ry1 = y + 1.08;
        layers.rail.quad(on(line, l, ry0, depth - 0.04), on(line, r, ry0, depth - 0.04), on(line, r, ry1, depth - 0.04), on(line, l, ry1, depth - 0.04), [0, 0, Math.round(bw), 1]);
        for (const e of [l, r]) layers.rail.quad(on(line, e, ry0, 0), on(line, e, ry0, depth - 0.04), on(line, e, ry1, depth - 0.04), on(line, e, ry1, 0), [0, 0, depth, 1]);
        // Consoles sous la dalle.
        for (let c = 0; c <= bays; c++) box(lerp(l, r, c / bays), y - 0.2, 0.18, 0.18, 0.34, 0.34, CORNICE);
      }

      // Comble mansardé : brisis raide puis terrasson.
      const yb = cornice + 0.2;
      const ym = cornice + 3.9;
      const yt = cornice + 4.9;
      const uv: UvRect = [0, 0, Math.round(w / 2), 2];
      layers.zinc.quad(on(line, f0, yb, -0.1), on(line, f1, yb, -0.1), on(inner, f1, ym), on(inner, f0, ym), uv);
      layers.zinc.quad(on(inner, f0, ym), on(inner, f1, ym), on(top, f1, yt), on(top, f0, yt), uv);

      // Lucarnes, une travée sur deux ou toutes selon l'immeuble.
      const step = rng.chance(0.5) ? 1 : 2;
      for (let d = 0; d < bays; d += step) {
        const f = f0 + ((d + 0.5) / bays) * (f1 - f0);
        const p = on(line, f, cornice + 1.55, -1.15);
        layers.zinc.box(p[0], p[1], p[2], 1.25, 2.1, 1.7, yaw);
        const hood = on(line, f, cornice + 2.68, -0.95);
        layers.zinc.box(hood[0], hood[1], hood[2], 1.5, 0.16, 1.6, yaw);
        const c = on(line, f, 0, -0.28);
        const q = (sx: number, y: number): V3 => [c[0] + t.x * sx * 0.58, y, c[2] + t.z * sx * 0.58];
        layers.dormer.quad(q(-1, cornice + 0.55), q(1, cornice + 0.55), q(1, cornice + 2.55), q(-1, cornice + 2.55));
      }

      // Souche de cheminée sur le mur mitoyen, avec ses mitrons.
      if (s > 0 || count === 1) {
        const p = on(line, f0 + 0.02, 0, -3.4);
        const h = rng.range(1.9, 2.8);
        layers.stone.box(p[0], ym + h / 2, p[2], 0.75, h, 3, yaw, rng.chance(0.6) ? BRICK : CORNICE);
        for (let k = 0; k < 5; k++) {
          const o = -1.1 + k * 0.55;
          layers.stone.box(p[0] + nrm.x * o, ym + h + 0.35, p[2] + nrm.z * o, 0.27, 0.7, 0.27, yaw, POT);
        }
      }
    }
  }

  private groundFloor(
    line: [Vec2, Vec2],
    f0: number,
    f1: number,
    w: number,
    base: number,
    yaw: number,
    nrm: Vec2,
    layers: Record<Layer, MeshBuilder>,
    tint: Color,
    rng: Rng,
  ): void {
    const [a, b] = line;
    const n = Math.max(1, Math.round(w / 5.1));
    const doorAt = n > 1 ? rng.int(0, n - 1) : -1;
    const point = (f: number, y: number, out = 0): V3 => [lerp(a.x, b.x, f) + nrm.x * out, y, lerp(a.z, b.z, f) + nrm.z * out];
    const cellWidth = w / n;
    for (let k = 0; k < n; k++) {
      const g0 = lerp(f0, f1, k / n);
      const g1 = lerp(f0, f1, (k + 1) / n);
      const gm = (g0 + g1) / 2;
      const cell = k === doorAt ? rng.pick(DOOR_CELLS) : rng.int(0, SHOPS.length - 1);
      const eps = 0.002;
      const u = (cell % SHOP_GRID) / SHOP_GRID;
      const v = 1 - (Math.floor(cell / SHOP_GRID) + 1) / SHOP_GRID;
      layers.shops.quad(
        point(g0, base),
        point(g1, base),
        point(g1, base + GROUND_FLOOR),
        point(g0, base + GROUND_FLOOR),
        [u + eps, v + eps, u + 1 / SHOP_GRID - eps, v + 1 / SHOP_GRID - eps],
        tint,
      );
      const shop = SHOPS[cell];
      if (!shop?.awning) continue;
      // Store banne rayé.
      const color = this.awning(shop.awning);
      const stripes = 9;
      const half = (cellWidth * 0.46) / Math.hypot(b.x - a.x, b.z - a.z);
      const depth = shop.cafe ? 1.9 : 1.2;
      for (let s = 0; s < stripes; s++) {
        const h0 = lerp(gm - half, gm + half, s / stripes);
        const h1 = lerp(gm - half, gm + half, (s + 1) / stripes);
        const c = s % 2 ? WHITE : color;
        const y1 = base + 3.15;
        const y2 = base + 2.65;
        layers.stone.quad(point(h0, y2, depth), point(h1, y2, depth), point(h1, y1, 0.04), point(h0, y1, 0.04), undefined, c);
        layers.stone.quad(point(h0, y1, 0.03), point(h1, y1, 0.03), point(h1, y2, depth), point(h0, y2, depth), undefined, c);
        layers.stone.quad(point(h0, y2 - 0.22, depth), point(h1, y2 - 0.22, depth), point(h1, y2, depth), point(h0, y2, depth), undefined, c);
      }
      if (shop.cafe && cellWidth > 4) {
        const p = point(gm, 0, 0);
        this.terraces.push({ x: p[0], z: p[2], yaw, width: cellWidth, color: shop.awning });
      }
    }
  }

  build(): Group {
    const group = new Group();
    group.name = 'immeubles';
    const facade = (seed: number, shutters: boolean): MeshStandardMaterial => {
      const maps = facadeTexture(seed, shutters);
      return new MeshStandardMaterial({
        map: maps.map,
        emissiveMap: maps.emissive,
        emissive: 0xffffff,
        emissiveIntensity: 0.55,
        roughnessMap: maps.roughness,
        bumpMap: maps.bump,
        bumpScale: 2.2,
        vertexColors: true,
      });
    };
    const shop = shopAtlas();
    const materials: Record<Layer, Material> = {
      facadeA: facade(101, false),
      facadeB: facade(202, true),
      shops: new MeshStandardMaterial({
        map: shop.map,
        emissiveMap: shop.emissive,
        emissive: 0xffffff,
        emissiveIntensity: 0.9,
        roughnessMap: shop.roughness,
        vertexColors: true,
      }),
      zinc: new MeshStandardMaterial({ map: zincTexture(), roughness: 0.72, metalness: 0.12 }),
      stone: new MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }),
      rail: new MeshStandardMaterial({ map: railTexture(), alphaTest: 0.35, side: DoubleSide, roughness: 0.6, metalness: 0.4 }),
      dormer: new MeshStandardMaterial({ map: dormerTexture(), roughness: 0.6 }),
    };
    for (const layers of this.chunks.values()) {
      for (const layer of LAYERS) {
        if (layers[layer].empty) continue;
        const mesh = new Mesh(layers[layer].build(), materials[layer]);
        mesh.castShadow = SHADOW_LAYERS.has(layer);
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        group.add(mesh);
      }
    }
    return group;
  }
}
