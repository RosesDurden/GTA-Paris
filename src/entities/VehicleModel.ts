import {
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  type Material,
} from 'three';
import { mergeGeometries, mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshBuilder, type V3 } from '../world/MeshBuilder';
import { labelTexture, plateTexture } from '../world/textures';

/** Modèles originaux : les noms et les dessins sont inventés pour le jeu. */
export type VehicleKind = 'berline' | 'citadine' | 'sportive' | 'taxi' | 'police' | 'fourgon';

export interface VehicleSpec {
  label: string;
  length: number;
  width: number;
  wheelBase: number;
  wheelRadius: number;
  /** Profil latéral : [z, hauteur] de l'avant vers l'arrière. */
  body: [number, number][];
  cabin: { cowl: number; front: number; rear: number; tail: number; belt: number; roof: number };
  mass: number;
  power: number; // accélération maximale, m/s²
  topSpeed: number; // m/s
  grip: number;
}

const SEDAN: Omit<VehicleSpec, 'label' | 'power' | 'topSpeed' | 'grip'> = {
  length: 4.6,
  width: 1.84,
  wheelBase: 2.75,
  wheelRadius: 0.34,
  mass: 1350,
  body: [
    [2.3, 0.6],
    [2.2, 0.72],
    [1.7, 0.83],
    [0.95, 0.94],
    [-0.4, 0.98],
    [-1.6, 1.0],
    [-2.2, 0.97],
    [-2.3, 0.72],
  ],
  cabin: { cowl: 1.0, front: 0.2, rear: -0.95, tail: -1.8, belt: 0.93, roof: 1.45 },
};

export const VEHICLE_SPECS: Record<VehicleKind, VehicleSpec> = {
  berline: { ...SEDAN, label: 'Berline Vauban', power: 7.5, topSpeed: 46, grip: 11 },
  taxi: { ...SEDAN, label: 'Taxi parisien', power: 7.2, topSpeed: 44, grip: 11 },
  police: { ...SEDAN, label: 'Voiture de police', power: 9.5, topSpeed: 52, grip: 13 },
  citadine: {
    label: 'Citadine Pépite',
    length: 3.75,
    width: 1.7,
    wheelBase: 2.4,
    wheelRadius: 0.31,
    mass: 1050,
    power: 6.6,
    topSpeed: 39,
    grip: 11.5,
    body: [
      [1.87, 0.62],
      [1.8, 0.76],
      [1.45, 0.88],
      [0.95, 0.96],
      [-0.4, 1.0],
      [-1.4, 1.02],
      [-1.82, 1.0],
      [-1.87, 0.7],
    ],
    cabin: { cowl: 1.1, front: 0.4, rear: -1.35, tail: -1.8, belt: 0.95, roof: 1.5 },
  },
  sportive: {
    label: 'Coupé Mistral',
    length: 4.2,
    width: 1.86,
    wheelBase: 2.5,
    wheelRadius: 0.35,
    mass: 1180,
    power: 11.5,
    topSpeed: 62,
    grip: 14,
    body: [
      [2.1, 0.48],
      [2.0, 0.6],
      [1.4, 0.72],
      [0.75, 0.82],
      [-0.5, 0.86],
      [-1.5, 0.95],
      [-2.02, 0.93],
      [-2.1, 0.68],
    ],
    cabin: { cowl: 0.8, front: -0.1, rear: -0.75, tail: -1.8, belt: 0.82, roof: 1.2 },
  },
  fourgon: {
    label: 'Fourgon Hirondelle',
    length: 4.9,
    width: 1.95,
    wheelBase: 3.0,
    wheelRadius: 0.34,
    mass: 1800,
    power: 5.4,
    topSpeed: 35,
    grip: 9.5,
    body: [
      [2.45, 0.7],
      [2.36, 0.9],
      [2.0, 1.08],
      [1.6, 1.14],
      [-0.4, 1.16],
      [-1.8, 1.16],
      [-2.4, 1.16],
      [-2.45, 0.8],
    ],
    cabin: { cowl: 1.75, front: 0.95, rear: -2.3, tail: -2.42, belt: 1.1, roof: 2.05 },
  },
};

const PAINTS: Record<VehicleKind, string[]> = {
  berline: ['#1d2d44', '#5c6166', '#8e1f24', '#d8d4ca', '#17181b', '#3b5344', '#7a6a55'],
  citadine: ['#d9b13b', '#4f8a8b', '#c9d3cf', '#b4472f', '#7fa3bf', '#e9e2d0'],
  sportive: ['#14539a', '#b3202a', '#e3a61f', '#20302a'],
  taxi: ['#15161a', '#2a2d33', '#d6d6d2'],
  police: ['#eef0f2'],
  fourgon: ['#e6e1d4', '#36566b', '#8a9a5b'],
};

export const randomPaint = (kind: VehicleKind): string => {
  const list = PAINTS[kind];
  return list[Math.floor(Math.random() * list.length)] as string;
};

type Section = [number, number][];

/** Peau tendue entre des sections transversales successives, fermée aux deux bouts. */
function loft(stations: { z: number; points: Section }[], crease = 0.55): BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const n = (stations[0] as { points: Section }).points.length;
  for (const s of stations) for (const [x, y] of s.points) pos.push(x, y, s.z);
  for (let s = 0; s < stations.length - 1; s++) {
    for (let k = 0; k < n; k++) {
      const a = s * n + k;
      const b = s * n + ((k + 1) % n);
      idx.push(a, a + n, b, b, a + n, b + n);
    }
  }
  const last = (stations.length - 1) * n;
  for (let k = 1; k < n - 1; k++) {
    idx.push(0, k, k + 1);
    idx.push(last, last + k + 1, last + k);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return toCreasedNormals(mergeVertices(g), crease);
}

/** Demi-section symétrisée ; l'ordre tourne dans le sens antihoraire vu de l'avant. */
const mirror = (half: Section): Section => [...half, ...half.map(([x, y]): [number, number] => [-x, y]).reverse()];

function bodyGeometry(spec: VehicleSpec): BufferGeometry {
  const L = spec.length / 2;
  const W = spec.width / 2;
  return loft(
    spec.body.map(([z, top]) => {
      const nose = Math.abs(z) / L;
      const hw = W * (nose > 0.99 ? 0.84 : nose > 0.93 ? 0.94 : nose > 0.72 ? 0.985 : 1);
      const bottom = nose > 0.99 ? 0.32 : 0.22;
      return {
        z,
        points: mirror([
          [hw * 0.9, bottom],
          [hw, bottom + 0.12],
          [hw, top * 0.72],
          [hw * 0.965, top - 0.06],
          [hw * 0.86, top],
          [hw * 0.4, top + 0.02],
        ]),
      };
    }),
  );
}

function cabinParts(spec: VehicleSpec): { glass: BufferGeometry; paint: BufferGeometry } {
  const { cowl, front, rear, tail, belt, roof } = spec.cabin;
  const W = spec.width / 2;
  const base = W * 0.89;
  const top = W * 0.68;
  const section = (b: number, t: number, y: number): Section =>
    mirror([
      [b, belt - 0.04],
      [(b + t) / 2 + 0.015, (belt + y) / 2],
      [t, y - 0.05],
      [t * 0.8, y],
    ]);
  const glass = loft([
    { z: cowl, points: section(base, base * 0.96, belt + 0.01) },
    { z: front, points: section(base, top, roof) },
    { z: rear, points: section(base, top, roof) },
    { z: tail, points: section(base * 0.96, base * 0.9, belt + 0.06) },
  ]);
  // Pavillon et montants, légèrement en saillie des vitres.
  const lid = (x: number, y: number): Section => mirror([
    [x, y - 0.06],
    [x * 0.97, y - 0.01],
    [x * 0.75, y + 0.022],
  ]);
  const roofSkin = loft([
    { z: front + 0.05, points: lid(top * 1.0, roof - 0.01) },
    { z: front - 0.1, points: lid(top * 1.03, roof + 0.005) },
    { z: rear + 0.1, points: lid(top * 1.03, roof + 0.005) },
    { z: rear - 0.06, points: lid(top * 1.0, roof - 0.01) },
  ]);
  const posts = new MeshBuilder();
  const B = (s: number, z: number): V3 => [s * (base + 0.005), belt, z];
  const T = (s: number, z: number): V3 => [s * (top + 0.005), roof - 0.04, z];
  for (const s of [-1, 1]) {
    posts.beam(B(s, cowl - 0.04), T(s, front), 0.06);
    posts.beam(B(s, tail + 0.08), T(s, rear), 0.13);
    const mid = (front + rear) / 2;
    posts.beam(B(s, mid - 0.05), T(s, mid), 0.07);
    if (front - rear > 2.2) posts.beam(B(s, rear + 0.75), T(s, rear + 0.75), 0.07);
  }
  const postGeometry = posts.build();
  postGeometry.deleteAttribute('uv');
  postGeometry.deleteAttribute('color');
  const paint = mergeGeometries([roofSkin, postGeometry.toNonIndexed()]);
  return { glass, paint };
}

function vertexTint(g: BufferGeometry, hex: string): BufferGeometry {
  const src = g.index ? g.toNonIndexed() : g;
  const c = new Color(hex);
  const n = src.getAttribute('position').count;
  const data = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) data.set([c.r, c.g, c.b], k * 3);
  src.setAttribute('color', new Float32BufferAttribute(data, 3));
  src.deleteAttribute('uv');
  return src;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number): BufferGeometry => new BoxGeometry(w, h, d).translate(x, y, z);

function trimGeometry(spec: VehicleSpec, kind: VehicleKind): BufferGeometry {
  const L = spec.length / 2;
  const W = spec.width / 2;
  const black = '#101113';
  const chrome = '#b9bcc0';
  const r = spec.wheelRadius;
  const noseTop = (spec.body[0] as [number, number])[1];
  const parts: BufferGeometry[] = [
    // Boucliers, calandre, bas de caisse.
    vertexTint(box(W * 1.72, 0.16, 0.12, 0, 0.33, L - 0.02), black),
    vertexTint(box(W * 1.72, 0.18, 0.12, 0, 0.36, -L + 0.02), black),
    vertexTint(box(W * 0.86, 0.15, 0.05, 0, noseTop - 0.07, L + 0.005), black),
    vertexTint(box(W * 0.8, 0.018, 0.06, 0, noseTop - 0.04, L + 0.012), chrome),
    vertexTint(box(W * 0.8, 0.018, 0.06, 0, noseTop - 0.1, L + 0.012), chrome),
    vertexTint(box(W * 2 + 0.02, 0.1, spec.wheelBase - r * 2.4, 0, 0.27, 0), black),
    vertexTint(box(W * 1.6, 0.06, spec.length * 0.86, 0, 0.2, 0), black),
  ];
  for (const s of [-1, 1]) {
    // Passages de roue, rétroviseurs, poignées, lignes de portes.
    for (const z of [spec.wheelBase / 2, -spec.wheelBase / 2])
      parts.push(vertexTint(new CylinderGeometry(r * 1.16, r * 1.16, 0.06, 20).rotateZ(Math.PI / 2).translate(s * (W - 0.022), r + 0.02, z), black));
    parts.push(vertexTint(box(0.18, 0.12, 0.1, s * (W + 0.05), spec.cabin.belt + 0.08, spec.cabin.cowl - 0.28), black));
    const mid = (spec.cabin.front + spec.cabin.rear) / 2;
    parts.push(vertexTint(box(0.02, 0.025, 0.16, s * (W + 0.004), spec.cabin.belt - 0.12, mid + 0.15), chrome));
    for (const z of [spec.cabin.cowl - 0.3, mid]) parts.push(vertexTint(box(0.012, spec.cabin.belt - 0.42, 0.014, s * (W + 0.001), (spec.cabin.belt + 0.36) / 2, z), black));
  }
  if (kind === 'police') {
    for (const s of [-1, 1]) {
      parts.push(vertexTint(box(0.014, 0.13, spec.length * 0.8, s * (W + 0.004), 0.64, 0), '#1c46a3'));
      parts.push(vertexTint(box(0.014, 0.05, spec.length * 0.8, s * (W + 0.004), 0.535, 0), '#c4262c'));
    }
    parts.push(vertexTint(box(W * 1.1, 0.06, 0.26, 0, spec.cabin.roof + 0.04, -0.35), black));
  }
  return mergeGeometries(parts);
}

function wheelGeometry(r: number): BufferGeometry {
  const parts = [
    vertexTint(new CylinderGeometry(r, r, 0.22, 22).rotateZ(Math.PI / 2), '#18181a'),
    vertexTint(new CylinderGeometry(r * 0.66, r * 0.66, 0.23, 18).rotateZ(Math.PI / 2), '#8e9298'),
    vertexTint(new CylinderGeometry(r * 0.16, r * 0.16, 0.25, 8).rotateZ(Math.PI / 2), '#2a2c30'),
  ];
  for (let k = 0; k < 5; k++) parts.push(vertexTint(box(0.236, r * 0.2, r * 0.36, 0, r * 0.44, 0).rotateX((k * Math.PI * 2) / 5), '#26282b'));
  return mergeGeometries(parts);
}

interface Kit {
  body: BufferGeometry;
  glass: BufferGeometry;
  trim: BufferGeometry;
  wheel: BufferGeometry;
  head: BufferGeometry;
  tail: BufferGeometry;
  plates: BufferGeometry;
}

const kits = new Map<VehicleKind, Kit>();

function kitFor(kind: VehicleKind): Kit {
  const cached = kits.get(kind);
  if (cached) return cached;
  const spec = VEHICLE_SPECS[kind];
  const L = spec.length / 2;
  const W = spec.width / 2;
  const cabin = cabinParts(spec);
  const noseTop = (spec.body[0] as [number, number])[1];
  const tailTop = (spec.body.at(-2) as [number, number])[1];
  const pair = (w: number, h: number, d: number, x: number, y: number, z: number): BufferGeometry =>
    mergeGeometries([box(w, h, d, x, y, z), box(w, h, d, -x, y, z)]);
  const kit: Kit = {
    body: mergeGeometries([bodyGeometry(spec), cabin.paint]),
    glass: cabin.glass,
    trim: trimGeometry(spec, kind),
    wheel: wheelGeometry(spec.wheelRadius),
    head: pair(0.3, 0.1, 0.1, W * 0.64, noseTop - 0.03, L - 0.035),
    tail: pair(0.32, 0.12, 0.08, W * 0.66, tailTop - 0.2, -L + 0.02),
    plates: mergeGeometries([
      new PlaneGeometry(0.5, 0.11).translate(0, 0.43, L + 0.045),
      new PlaneGeometry(0.5, 0.11).rotateY(Math.PI).translate(0, 0.52, -L - 0.045),
    ]),
  };
  kits.set(kind, kit);
  return kit;
}

let shared: {
  glass: Material;
  trim: Material;
  head: Material;
  tail: Material;
  brake: Material;
  plate: Material;
  taxi: Material;
  policeSide: Material;
  red: MeshBasicMaterial;
  blue: MeshBasicMaterial;
  redOff: Material;
  blueOff: Material;
} | null = null;

function materials(): NonNullable<typeof shared> {
  shared ??= {
    glass: new MeshStandardMaterial({ color: '#141a20', roughness: 0.06, metalness: 0.55, envMapIntensity: 2 }),
    trim: new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.35 }),
    head: new MeshBasicMaterial({ color: new Color(2.6, 2.3, 1.7) }),
    tail: new MeshBasicMaterial({ color: new Color(0.55, 0.03, 0.02) }),
    brake: new MeshBasicMaterial({ color: new Color(4.5, 0.2, 0.1) }),
    plate: new MeshStandardMaterial({ map: plateTexture(), roughness: 0.6 }),
    taxi: new MeshBasicMaterial({ map: labelTexture('TAXI PARISIEN', '#f7f3dd', '#17181b'), color: new Color(1.5, 1.45, 1.2) }),
    policeSide: new MeshStandardMaterial({ map: labelTexture('POLICE', '#eef0f2', '#14357f'), roughness: 0.5 }),
    red: new MeshBasicMaterial({ color: new Color(6, 0.2, 0.2) }),
    blue: new MeshBasicMaterial({ color: new Color(0.3, 0.8, 8) }),
    redOff: new MeshStandardMaterial({ color: '#5a1416', roughness: 0.2 }),
    blueOff: new MeshStandardMaterial({ color: '#132a66', roughness: 0.2 }),
  };
  return shared;
}

const paintCache = new Map<string, Material>();
function paintMaterial(hex: string): Material {
  let m = paintCache.get(hex);
  if (!m) {
    m = new MeshPhysicalMaterial({ color: hex, roughness: 0.38, metalness: 0.35, clearcoat: 0.9, clearcoatRoughness: 0.08 });
    paintCache.set(hex, m);
  }
  return m;
}

/** Représentation visuelle d'un véhicule ; géométries et matériaux sont partagés entre exemplaires. */
const CHARRED = new MeshStandardMaterial({ color: '#1b1817', roughness: 0.95, metalness: 0.2 });

export class VehicleModel {
  private burnt = false;
  readonly root = new Group();
  private readonly chassis = new Group();
  private readonly wheels: { pivot: Group; mesh: Mesh; front: boolean }[] = [];
  private readonly tail: Mesh;
  private readonly beacons: [Mesh, Mesh] | null = null;
  private spin = 0;

  constructor(
    readonly kind: VehicleKind,
    paint: string,
  ) {
    const spec = VEHICLE_SPECS[kind];
    const kit = kitFor(kind);
    const mat = materials();
    const add = (g: BufferGeometry, m: Material, shadow = false): Mesh => {
      const mesh = new Mesh(g, m);
      mesh.castShadow = shadow;
      mesh.receiveShadow = shadow;
      this.chassis.add(mesh);
      return mesh;
    };
    add(kit.body, paintMaterial(paint), true);
    add(kit.glass, mat.glass, true);
    add(kit.trim, mat.trim);
    add(kit.head, mat.head);
    this.tail = add(kit.tail, mat.tail);
    add(kit.plates, mat.plate);

    if (kind === 'taxi') {
      const sign = add(new BoxGeometry(0.62, 0.17, 0.2), mat.taxi);
      sign.position.set(0, spec.cabin.roof + 0.11, -0.3);
      const lamp = add(new BoxGeometry(0.2, 0.06, 0.12), new MeshBasicMaterial({ color: new Color(0.2, 3, 0.7) }));
      lamp.position.set(0, spec.cabin.roof + 0.23, -0.3);
    }
    if (kind === 'police') {
      const bar = new BoxGeometry(0.44, 0.13, 0.24);
      const left = add(bar, mat.blueOff);
      const right = add(bar, mat.redOff);
      left.position.set(0.28, spec.cabin.roof + 0.12, -0.35);
      right.position.set(-0.28, spec.cabin.roof + 0.12, -0.35);
      this.beacons = [left, right];
      for (const s of [-1, 1]) {
        const label = add(new PlaneGeometry(1.05, 0.2), mat.policeSide);
        label.rotation.y = (s * Math.PI) / 2;
        label.position.set(s * (spec.width / 2 + 0.014), 0.82, -0.15);
      }
    }
    for (const front of [true, false]) {
      for (const s of [-1, 1]) {
        const pivot = new Group();
        pivot.position.set(s * (spec.width / 2 - 0.1), spec.wheelRadius, (front ? 1 : -1) * (spec.wheelBase / 2));
        const mesh = new Mesh(kit.wheel, mat.trim);
        pivot.add(mesh);
        this.root.add(pivot);
        this.wheels.push({ pivot, mesh, front });
      }
    }
    this.root.add(this.chassis);
  }

  /** Remplace toutes les matières par de la tôle brûlée. */
  char(): void {
    this.burnt = true;
    this.root.traverse((o) => {
      if (o instanceof Mesh) o.material = CHARRED;
    });
  }

  update(state: { speed: number; steer: number; roll: number; pitch: number; braking: boolean; siren: boolean; time: number; dt: number }): void {
    const mat = materials();
    this.spin = (this.spin + (state.speed * state.dt) / VEHICLE_SPECS[this.kind].wheelRadius) % (Math.PI * 2);
    for (const w of this.wheels) {
      w.mesh.rotation.x = this.spin;
      if (w.front) w.pivot.rotation.y = -state.steer * 0.5;
    }
    this.chassis.rotation.z = state.roll;
    this.chassis.rotation.x = state.pitch;
    if (this.burnt) return;
    this.tail.material = state.braking ? mat.brake : mat.tail;
    if (this.beacons) {
      // Double éclat alterné bleu / rouge.
      const t = (state.time * 2.4) % 1;
      const flash = (p: number): boolean => state.siren && ((t > p && t < p + 0.12) || (t > p + 0.2 && t < p + 0.32));
      this.beacons[0].material = flash(0) ? mat.blue : mat.blueOff;
      this.beacons[1].material = flash(0.5) ? mat.red : mat.redOff;
    }
  }
}
