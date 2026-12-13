import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PointLight,
  RepeatWrapping,
  SRGBColorSpace,
  type Scene,
  type Texture,
} from 'three';
import { Rng } from '../core/math';
import type { City } from '../world/City';
import { SIDEWALK_HEIGHT } from '../world/CityLayout';
import { canvas, labelTexture, toTexture } from '../world/textures';
import { Stage } from './Stage';

/**
 * Décors d'intérieur du récit : deux pièces closes, posées loin à l'ouest de la ville, où seules
 * les cinématiques ont lieu. Repère local du plateau (lacet nul) : `a` va vers la droite de la caméra
 * (donc vers −x), `b` vers le mur du fond (+z).
 */

const ROOM = { a0: -9, a1: 9, b0: -9, b1: 3.4, height: 3.2 };
// Un peu au-dessus du terrain de la ville, qui affleure à la hauteur des trottoirs.
const FLOOR = SIDEWALK_HEIGHT + 0.03;
const unit = new BoxGeometry(1, 1, 1);

class Room {
  readonly group = new Group();
  private readonly materials = new Map<string, MeshStandardMaterial>();

  constructor(
    readonly stage: Stage,
    scene: Scene,
  ) {
    scene.add(this.group);
  }

  material(color: string, o: { emissive?: number; rough?: number; map?: Texture } = {}): MeshStandardMaterial {
    const key = `${color}|${o.emissive ?? 0}|${o.rough ?? 0.85}|${o.map?.uuid ?? ''}`;
    let m = this.materials.get(key);
    if (!m) {
      m = new MeshStandardMaterial({ color: new Color(color), roughness: o.rough ?? 0.85, metalness: 0.02 });
      if (o.map) m.map = o.map;
      if (o.emissive) {
        m.emissive = new Color(o.map ? '#ffffff' : color);
        if (o.map) m.emissiveMap = o.map;
        m.emissiveIntensity = o.emissive;
      }
      this.materials.set(key, m);
    }
    return m;
  }

  /** Boîte en repère local : centre (a, y, b), tailles (largeur, hauteur, profondeur). */
  box(a: number, y: number, b: number, w: number, h: number, d: number, material: MeshStandardMaterial, shadow = false): Mesh {
    const p = this.stage.at(a, b);
    const mesh = new Mesh(unit, material);
    mesh.scale.set(w, h, d);
    mesh.position.set(p.x, y, p.z);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    return mesh;
  }

  /** Murs, sol et plafond. */
  shell(wall: string, floor: string, ceiling: string, floorMap?: Texture): void {
    const { a0, a1, b0, b1, height } = ROOM;
    const w = a1 - a0;
    const d = b1 - b0;
    const am = (a0 + a1) / 2;
    const bm = (b0 + b1) / 2;
    const top = FLOOR + height;
    const walls = this.material(wall);
    this.box(am, FLOOR - 0.25, bm, w + 1, 0.5, d + 1, this.material(floor, floorMap ? { map: floorMap, rough: 0.6 } : { rough: 0.7 }));
    this.box(am, top + 0.25, bm, w + 1, 0.5, d + 1, this.material(ceiling), true);
    this.box(am, FLOOR + height / 2, b1 + 0.25, w + 1, height, 0.5, walls, true);
    this.box(am, FLOOR + height / 2, b0 - 0.25, w + 1, height, 0.5, walls, true);
    this.box(a0 - 0.25, FLOOR + height / 2, bm, 0.5, height, d + 1, walls, true);
    this.box(a1 + 0.25, FLOOR + height / 2, bm, 0.5, height, d + 1, walls, true);
    this.box(am, FLOOR + 0.06, b1 - 0.04, w, 0.12, 0.08, this.material('#8a867e'));
  }

  light(a: number, y: number, b: number, color: number, power: number): void {
    const l = new PointLight(color, power, 30, 1.2);
    const p = this.stage.at(a, b);
    l.position.set(p.x, y, p.z);
    this.group.add(l);
  }

  /** Nombreux petits objets (produits, bouteilles) en un seul appel de rendu. */
  scatter(count: number, geometry: BoxGeometry | CylinderGeometry, place: (k: number, m: Matrix4, c: Color) => void): void {
    const mesh = new InstancedMesh(geometry, new MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 }), count);
    const m = new Matrix4();
    const c = new Color();
    for (let k = 0; k < count; k++) {
      place(k, m, c);
      mesh.setMatrixAt(k, m);
      mesh.setColorAt(k, c);
    }
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }
}

function checker(a: string, b: string, cells = 24): Texture {
  const ctx = canvas(256, 256);
  const s = 256 / 8;
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
    ctx.fillStyle = (i + j) % 2 ? a : b;
    ctx.fillRect(i * s, j * s, s, s);
  }
  const t = toTexture(ctx);
  t.repeat.set(cells / 8, cells / 8);
  t.wrapS = t.wrapT = RepeatWrapping;
  return t;
}

function carpet(): Texture {
  const rng = new Rng(7);
  const ctx = canvas(128, 128);
  ctx.fillStyle = '#2c313d';
  ctx.fillRect(0, 0, 128, 128);
  for (let k = 0; k < 900; k++) {
    ctx.fillStyle = rng.chance(0.5) ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.05)';
    ctx.fillRect(rng.next() * 128, rng.next() * 128, 2, 2);
  }
  const t = toTexture(ctx);
  t.repeat.set(9, 6);
  return t;
}

function sign(text: string, bg: string, fg: string, w = 512, h = 96): Texture {
  const t = labelTexture(text, bg, fg, w, h);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** Bureau open space de « Rivière Assurances », 8 h du matin. */
function office(stage: Stage, scene: Scene): Room {
  const r = new Room(stage, scene);
  r.shell('#c4c1b8', '#ffffff', '#b8b6b0', carpet());
  const top = FLOOR + ROOM.height;
  // Verrière sur le mur du fond, ciel blafard.
  r.box(0, FLOOR + 1.75, ROOM.b1 - 0.02, 16, 1.5, 0.05, r.material('#b9cad6', { emissive: 0.4 }));
  for (let a = -8; a <= 8; a += 4) r.box(a, FLOOR + 1.75, ROOM.b1 - 0.05, 0.12, 1.5, 0.1, r.material('#3b3d42'));
  r.box(0, FLOOR + 2.85, ROOM.b1 - 0.04, 4, 0.5, 0.05, r.material('#1d3b5a', { map: sign('RIVIÈRE ASSURANCES', '#1d3b5a', '#ffffff'), emissive: 0.15 }));
  // Dalles lumineuses.
  for (const a of [-6, 0, 6]) for (const b of [-5, -1, 2.4]) r.box(a, top - 0.03, b, 2.4, 0.06, 0.7, r.material('#fffdf2', { emissive: 0.9 }));
  r.light(-5, top - 0.4, -2, 0xf4f1e6, 9);
  r.light(5, top - 0.4, -2, 0xf4f1e6, 9);
  r.light(0, top - 0.4, 2, 0xe9efff, 7);
  const wood = r.material('#9b9285');
  const dark = r.material('#2c2f36');
  const screen = r.material('#7fb4e6', { emissive: 0.8 });
  const chair = r.material('#2a2c31');
  const rows: [number, number][] = [
    [-7.4, -0.5], [-3.7, -0.5], [0, -0.5], [3.7, -0.5], [7.4, -0.5],
    [-5.5, 2.3], [-1.8, 2.3], [1.9, 2.3], [5.6, 2.3],
  ];
  for (const [a, b] of rows) {
    r.box(a, FLOOR + 0.74, b, 1.7, 0.05, 0.8, wood, true);
    r.box(a - 0.78, FLOOR + 0.37, b, 0.05, 0.74, 0.76, wood);
    r.box(a + 0.78, FLOOR + 0.37, b, 0.05, 0.74, 0.76, wood);
    // Ordinateur portable bas : le visage reste visible depuis la caméra.
    r.box(a + 0.45, FLOOR + 0.9, b + 0.15, 0.5, 0.2, 0.03, screen);
    r.box(a + 0.45, FLOOR + 0.78, b - 0.05, 0.5, 0.03, 0.32, dark);
    // Siège derrière le bureau, côté mur du fond.
    r.box(a, FLOOR + 0.45, b + 0.75, 0.5, 0.08, 0.5, chair, true);
    r.box(a, FLOOR + 0.8, b + 1.0, 0.5, 0.7, 0.07, chair, true);
  }
  // Machine à café, plante et classeurs.
  r.box(-8.2, FLOOR + 0.55, 2.8, 0.7, 1.1, 0.6, r.material('#7a1f24'), true);
  r.box(-8.2, FLOOR + 0.95, 2.49, 0.4, 0.2, 0.02, r.material('#ffcf5a', { emissive: 0.7 }));
  r.box(8.3, FLOOR + 0.9, 2.9, 0.8, 1.8, 0.5, r.material('#8f9298'), true);
  r.box(7.4, FLOOR + 0.9, 2.9, 0.8, 1.8, 0.5, r.material('#8f9298'), true);
  r.box(-8.4, FLOOR + 0.25, -3, 0.5, 0.5, 0.5, r.material('#5a3a22'));
  r.box(-8.4, FLOOR + 0.75, -3, 0.9, 0.8, 0.9, r.material('#4a7a3a'));
  return r;
}

/** Épicerie de quartier « Au Petit Marché » : rayons au fond, comptoir à droite, porte sur le côté. */
function grocery(stage: Stage, scene: Scene): Room {
  const r = new Room(stage, scene);
  r.shell('#c9bfa8', '#ffffff', '#aaa497', checker('#8f8a7c', '#5f5b50'));
  const top = FLOOR + ROOM.height;
  for (const a of [-5.5, -0.5, 4.5]) r.box(a, top - 0.03, -0.5, 3, 0.06, 0.18, r.material('#f4f8ff', { emissive: 0.9 }));
  r.light(-5, top - 0.4, -1, 0xe6efe6, 9);
  r.light(4, top - 0.4, -1, 0xe6efe6, 9);
  r.light(-6, top - 0.5, 2, 0xffe6c8, 5);
  // Enseigne rouge sur le mur du fond.
  r.box(-2, FLOOR + 2.8, ROOM.b1 - 0.04, 6, 0.55, 0.05, r.material('#a3201f', { map: sign('AU PETIT MARCHÉ', '#a3201f', '#ffe9c4'), emissive: 0.3 }));
  const frame = r.material('#5a4630');
  const rng = new Rng(11);
  // Rayons de produits (mur du fond, à gauche) et rayon des alcools (au fond, tout à gauche).
  for (const y of [0.45, 0.95, 1.45, 1.95]) r.box(-4.6, FLOOR + y, ROOM.b1 - 0.35, 8.6, 0.05, 0.6, frame, true);
  r.box(-8.9, FLOOR + 1.1, ROOM.b1 - 0.35, 0.08, 2.2, 0.6, frame);
  r.box(-0.3, FLOOR + 1.1, ROOM.b1 - 0.35, 0.08, 2.2, 0.6, frame);
  const palette = ['#d94a38', '#e8b83a', '#3f8e5a', '#3a6fb0', '#f1ede2', '#8a4a9a'];
  r.scatter(180, new BoxGeometry(0.2, 0.28, 0.16), (k, m, c) => {
    const shelf = [0.45, 0.95, 1.45, 1.95][k % 4] as number;
    const a = -0.6 - rng.next() * 6.2;
    const p = stage.at(a, ROOM.b1 - 0.35);
    m.makeTranslation(p.x, FLOOR + shelf + 0.17, p.z);
    c.set(palette[Math.floor(rng.next() * palette.length)] as string);
  });
  r.scatter(40, new CylinderGeometry(0.045, 0.05, 0.3, 8), (k, m, c) => {
    const row = k % 4;
    const a = -7.4 - ((k * 0.19) % 1.4) - 0.0;
    const p = stage.at(Math.max(ROOM.a0 + 0.3, a + 0.5 * (k % 2)), ROOM.b1 - 0.4 - (k % 2) * 0.12);
    m.makeTranslation(p.x, FLOOR + [0.45, 0.95, 1.45, 1.95][row]! + 0.2, p.z);
    c.set(['#2d4a2a', '#5a2f18', '#1d2a45', '#6b1f2a'][k % 4] as string);
  });
  // Frigo vitré sur le mur du fond, à droite.
  r.box(4.2, FLOOR + 1.0, ROOM.b1 - 0.4, 3.4, 2.0, 0.7, r.material('#e9ecef'), true);
  r.box(4.2, FLOOR + 1.0, ROOM.b1 - 0.76, 3.2, 1.8, 0.03, r.material('#a9dff0', { emissive: 0.45 }));
  // Comptoir et caisse.
  r.box(4.6, FLOOR + 0.5, 0.5, 3.4, 1.0, 0.8, r.material('#6e5a3e'), true);
  r.box(4.6, FLOOR + 1.02, 0.5, 3.5, 0.05, 0.9, r.material('#cfc8b8'), true);
  r.box(5.6, FLOOR + 1.2, 0.7, 0.5, 0.3, 0.4, r.material('#26282d'), true);
  r.box(5.6, FLOOR + 1.28, 0.49, 0.3, 0.12, 0.02, r.material('#7fe0b0', { emissive: 0.8 }));
  // Allée centrale : présentoir de fruits et paniers.
  r.box(-4, FLOOR + 0.4, -2.6, 2.6, 0.8, 0.9, frame, true);
  r.scatter(24, new BoxGeometry(0.2, 0.2, 0.2), (k, m, c) => {
    const p = stage.at(-5 + (k % 8) * 0.28, -2.6 + Math.floor(k / 8) * 0.28 - 0.28);
    m.makeTranslation(p.x, FLOOR + 0.9, p.z);
    c.set(['#e8a13a', '#c0392b', '#7aa83a'][k % 3] as string);
  });
  // Porte vitrée sur le mur de droite, sur la rue.
  r.box(ROOM.a1 - 0.02, FLOOR + 1.1, -1.8, 0.05, 2.2, 1.6, r.material('#b7d6e8', { emissive: 0.35 }));
  r.box(ROOM.a1 - 0.06, FLOOR + 1.1, -1.8, 0.06, 2.3, 0.1, frame);
  r.box(ROOM.a1 - 0.06, FLOOR + 1.1, -3.0, 0.06, 2.3, 0.1, frame);
  r.box(ROOM.a1 - 0.06, FLOOR + 1.1, -0.6, 0.06, 2.3, 0.1, frame);
  return r;
}

/** Plateaux d'intérieur, rangés par nom comme les autres plateaux du récit. */
export function buildInteriors(city: City, scene: Scene): Map<string, Stage> {
  // Bien au-delà de la pelouse et du sol lointain qui bordent la Seine à l'ouest.
  const x = city.layout.bounds.x0 - 1500;
  const out = new Map<string, Stage>();
  const set = (id: string, z: number, make: (s: Stage, sc: Scene) => Room): void => {
    const stage = new Stage(x, z, 0);
    make(stage, scene);
    out.set(id, stage);
  };
  set('bureau', -60, office);
  set('epicerie', 60, grocery);
  return out;
}

