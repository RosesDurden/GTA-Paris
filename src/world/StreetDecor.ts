import {
  BoxGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  SphereGeometry,
  TorusGeometry,
  type BufferGeometry,
  type Group,
  type Material,
} from 'three';
import { Rng, type Vec2 } from '../core/math';
import type { Gesture } from '../entities/Crowd';
import { makeObb, type StaticColliders } from '../physics/Colliders';
import type { TerraceSpot } from './Buildings';
import { SIDEWALK_HEIGHT, type Block, type CityLayout } from './CityLayout';
import { merge, tint, type Seat } from './Furniture';
import type { PropField } from './Props';
import { labelTexture } from './textures';

/** Place tenue par un figurant : chaise, étal, groupe de discussion, musicien… */
export interface Anchor extends Vec2 {
  yaw: number;
  pose: 'assis' | 'debout';
  gesture: Gesture | null;
  /** Autre bout d'un aller-retour, pour les serveurs. */
  patrol?: Vec2;
}

type Place = { x: number; z: number; yaw: number };

const WOOD = '#8a6239';

/** Étal couvert : comptoir, cagettes garnies et bâche rayée. */
function stallGeometry(stripe: string, goods: string[], seed: number): BufferGeometry {
  const rng = new Rng(seed);
  const parts: BufferGeometry[] = [
    tint(new BoxGeometry(2.3, 0.08, 0.95).translate(0, 0.86, 0), WOOD),
    tint(new BoxGeometry(2.26, 0.8, 0.05).translate(0, 0.43, 0.42), '#b98d55'),
    tint(new BoxGeometry(0.05, 0.8, 0.85).translate(-1.1, 0.43, 0), '#b98d55'),
    tint(new BoxGeometry(0.05, 0.8, 0.85).translate(1.1, 0.43, 0), '#b98d55'),
  ];
  for (const x of [-1.12, 1.12]) for (const z of [-0.45, 0.45]) parts.push(tint(new BoxGeometry(0.05, 2.3, 0.05).translate(x, 1.15, z), '#5a4330'));
  for (let k = 0; k < 8; k++)
    parts.push(tint(new BoxGeometry(0.3, 0.03, 1.5).rotateX(0.2).translate(-1.05 + k * 0.3, 2.35, 0.1), k % 2 ? '#f5f1e6' : stripe));
  for (let k = 0; k < 4; k++) {
    const x = -0.83 + k * 0.55;
    const color = goods[k % goods.length] as string;
    parts.push(tint(new BoxGeometry(0.5, 0.14, 0.72).rotateX(0.22).translate(x, 0.99, 0.05), '#c49a62'));
    for (let n = 0; n < 12; n++) {
      const z = (Math.floor(n / 3) - 1.5) * 0.17;
      parts.push(tint(new SphereGeometry(0.075, 6, 5).translate(x - 0.16 + (n % 3) * 0.16, 1.1 - z * 0.22 + rng.range(0, 0.03), z + 0.05), color));
    }
  }
  return merge(parts);
}

/** Kiosque à journaux octogonal, à dôme et auvent. */
function kioskGeometry(): BufferGeometry {
  const green = '#24523d';
  const parts: BufferGeometry[] = [
    tint(new CylinderGeometry(0.82, 0.82, 0.5, 8).translate(0, 0.25, 0), green),
    tint(new CylinderGeometry(0.76, 0.76, 1.8, 8).translate(0, 1.4, 0), '#2d5f49'),
    tint(new CylinderGeometry(1.15, 0.95, 0.16, 8).translate(0, 2.4, 0), green),
    tint(new SphereGeometry(0.85, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.75, 1).translate(0, 2.46, 0), '#3b7259'),
    tint(new ConeGeometry(0.08, 0.5, 8).translate(0, 3.3, 0), '#c9a64a'),
  ];
  const covers = ['#c8402f', '#e8c34a', '#3f78a8', '#f0ece0', '#7a4c8f', '#e07b39'];
  for (let side = 0; side < 3; side++)
    for (let k = 0; k < 9; k++)
      parts.push(
        tint(new BoxGeometry(0.15, 0.21, 0.02).translate(-0.18 + (k % 3) * 0.18, 0.95 + Math.floor(k / 3) * 0.28, 0.73), covers[(k * 5 + side * 2) % covers.length] as string).rotateY((side - 1) * 0.785),
      );
  return merge(parts);
}

/** Bouche de métro : garde-corps en fonte, volée de marches et deux hampes à globes. */
function metroGeometry(): BufferGeometry {
  const iron = '#2f6a4d';
  const parts: BufferGeometry[] = [];
  // Marches peintes en dégradé d'ombre : la trémie reste de plain-pied pour la physique.
  for (let k = 0; k < 9; k++) parts.push(tint(new BoxGeometry(1.16, 0.02, 0.36).translate(0, 0.012 - k * 0.0005, 1.45 - k * 0.36), k % 2 ? '#1a1816' : `#${(0x5a - k * 8).toString(16).padStart(2, '0').repeat(3)}`));
  const rail = (x: number, z: number, w: number, l: number): void => {
    parts.push(tint(new BoxGeometry(w, 0.07, l).translate(x, 1.02, z), iron), tint(new BoxGeometry(w, 0.2, l).translate(x, 0.1, z), '#b9b0a0'));
    const n = Math.round(Math.max(w, l) / 0.22);
    for (let k = 0; k <= n; k++) {
      const t = (k / n - 0.5) * (Math.max(w, l) - 0.06);
      parts.push(tint(new BoxGeometry(0.03, 0.85, 0.03).translate(x + (w > l ? t : 0), 0.6, z + (l > w ? t : 0)), iron));
    }
    const shields = Math.max(1, Math.round(Math.max(w, l) / 0.9));
    for (let k = 0; k < shields; k++) {
      const t = ((k + 0.5) / shields - 0.5) * Math.max(w, l);
      parts.push(tint(new SphereGeometry(0.17, 8, 6).scale(w > l ? 1 : 0.25, 1.3, w > l ? 0.25 : 1).translate(x + (w > l ? t : 0), 0.62, z + (l > w ? t : 0)), '#3d8060'));
    }
  };
  rail(-0.66, 0, 0.07, 3.5);
  rail(0.66, 0, 0.07, 3.5);
  rail(0, -1.72, 1.38, 0.07);
  for (const s of [-1, 1]) {
    parts.push(
      tint(new CylinderGeometry(0.04, 0.09, 2.5, 8).translate(s * 0.66, 1.25, 1.72), iron),
      tint(new TorusGeometry(0.28, 0.035, 6, 12, Math.PI * 0.75).rotateZ(s > 0 ? 0.4 : Math.PI * 0.12).translate(s * 0.46, 2.45, 1.72), iron),
    );
  }
  return merge(parts);
}

function easelGeometry(): BufferGeometry {
  return merge([
    tint(new BoxGeometry(0.03, 1.5, 0.03).rotateX(-0.14).rotateZ(0.14).translate(-0.18, 0.74, 0), WOOD),
    tint(new BoxGeometry(0.03, 1.5, 0.03).rotateX(-0.14).rotateZ(-0.14).translate(0.18, 0.74, 0), WOOD),
    tint(new BoxGeometry(0.03, 1.45, 0.03).rotateX(0.3).translate(0, 0.72, -0.25), WOOD),
    tint(new BoxGeometry(0.62, 0.48, 0.025).rotateX(-0.14).translate(0, 1.22, 0.03), '#f3eee0'),
    tint(new BoxGeometry(0.5, 0.16, 0.03).rotateX(-0.14).translate(0, 1.11, 0.035), '#8f9b6a'),
    tint(new BoxGeometry(0.5, 0.2, 0.03).rotateX(-0.14).translate(0, 1.31, 0.035), '#e0a868'),
    tint(new BoxGeometry(0.035, 0.28, 0.035).rotateX(-0.14).translate(0.06, 1.25, 0.04), '#6a4e3b'),
  ]);
}

/** Marchés, kiosques, bouches de métro et emplacements des scènes de rue. */
export class StreetDecor {
  readonly anchors: Anchor[] = [];
  /** Accordéonistes : sources de musique. */
  readonly musicians: Vec2[] = [];
  /** Lieux où se posent les pigeons. */
  readonly roosts: Vec2[] = [];
  readonly fountains: Vec2[] = [];
  private readonly rng = new Rng(1789);
  private readonly painted = new MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: DoubleSide });

  constructor(
    private readonly layout: CityLayout,
    terraces: readonly TerraceSpot[],
    seats: readonly Seat[],
    private readonly colliders: StaticColliders,
    private readonly props: PropField,
    private readonly parent: Group,
  ) {
    for (const s of seats) this.anchors.push({ ...s, pose: 'assis', gesture: null });
    this.markets();
    this.kiosks();
    this.metro();
    this.quay();
    this.gardens();
    this.groups();
    this.waiters(terraces);
  }

  private instanced(geometry: BufferGeometry, material: Material, places: Place[], shadow = true): void {
    if (!places.length) return;
    const mesh = new InstancedMesh(geometry, material, places.length);
    const m = new Matrix4();
    places.forEach((p, k) => mesh.setMatrixAt(k, m.makeRotationY(p.yaw).setPosition(p.x, SIDEWALK_HEIGHT, p.z)));
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    this.parent.add(mesh);
  }

  private free(x: number, z: number, r: number): boolean {
    if (this.colliders.overlaps(x, z, r)) return false;
    let clear = true;
    this.props.near(x, z, (p) => {
      if (Math.hypot(p.x - x, p.z - z) < r + p.radius) clear = false;
    });
    return clear;
  }

  /**
   * Point d'un trottoir : `side` 0 nord, 1 est, 2 sud, 3 ouest ; `t` le long du côté, `inset` depuis la bordure.
   * Le cap renvoyé regarde vers l'immeuble.
   */
  private sidewalk(b: Block, side: number, t: number, inset: number): Place {
    if (side === 0) return { x: b.x0 + t * (b.x1 - b.x0), z: b.z0 + inset, yaw: 0 };
    if (side === 1) return { x: b.x1 - inset, z: b.z0 + t * (b.z1 - b.z0), yaw: -Math.PI / 2 };
    if (side === 2) return { x: b.x0 + t * (b.x1 - b.x0), z: b.z1 - inset, yaw: Math.PI };
    return { x: b.x0 + inset, z: b.z0 + t * (b.z1 - b.z0), yaw: Math.PI / 2 };
  }

  /** Étals le long des jardins et d'une rue commerçante : couverts bas pendant les fusillades. */
  private markets(): void {
    const variants: Place[][] = [[], [], []];
    const line = (b: Block, side: number): void => {
      const length = side % 2 ? b.z1 - b.z0 : b.x1 - b.x0;
      const n = Math.floor((length - 22) / 3.6);
      for (let k = 0; k < n; k++) {
        const t = (11 + k * 3.6 + 1.8) / length;
        const p = this.sidewalk(b, side, t, 1.2);
        if (!this.free(p.x, p.z, 1.15)) continue;
        const list = variants[this.rng.int(0, 2)] as Place[];
        list.push(p);
        this.colliders.add(makeObb(p.x, p.z, 1.15, 0.46, p.yaw, 1.05, false));
        const vendor = this.sidewalk(b, side, t, 0.42);
        this.anchors.push({ ...vendor, pose: 'debout', gesture: 'salue' });
        if (this.rng.chance(0.7)) {
          const c = this.sidewalk(b, side, t + this.rng.range(-0.8, 0.8) / length, 2.1);
          this.anchors.push({ x: c.x, z: c.z, yaw: c.yaw + Math.PI, pose: 'debout', gesture: this.rng.pick(['sac', 'parle', 'baguette']) });
        }
      }
    };
    for (const b of this.layout.blocks) {
      if (b.kind === 'jardin') {
        line(b, 0);
        line(b, 2);
      } else if (b.j === 1 && (b.i === 3 || b.i === 4)) line(b, 0);
      else if (b.j === 3 && b.i === 4) line(b, 2);
    }
    this.instanced(stallGeometry('#3f8a55', ['#d8482f', '#e8932e', '#6fa03b', '#f0cf4a'], 3), this.painted, variants[0] as Place[]);
    this.instanced(stallGeometry('#c8473a', ['#e66fa0', '#f6e27a', '#f4f0ea', '#a864c0'], 5), this.painted, variants[1] as Place[]);
    this.instanced(stallGeometry('#2f67a0', ['#c99b5b', '#e7d8a8', '#a5642e', '#f2ead2'], 9), this.painted, variants[2] as Place[]);
  }

  private kiosks(): void {
    const places: Place[] = [];
    for (const b of this.layout.blocks) {
      if ((b.i * 2 + b.j * 3) % 5 !== 1) continue;
      const side = (b.i + b.j) % 4;
      const p = this.sidewalk(b, side, 0.24, 0.95);
      if (!this.free(p.x, p.z, 0.85)) continue;
      places.push(p);
      this.colliders.add(makeObb(p.x, p.z, 0.72, 0.72, p.yaw, 2.5, false));
      const c = this.sidewalk(b, side, 0.24, 2.5);
      this.anchors.push({ x: c.x, z: c.z, yaw: c.yaw + Math.PI, pose: 'debout', gesture: 'parle' });
      this.roosts.push(this.sidewalk(b, side, 0.36, 3.2));
    }
    this.instanced(kioskGeometry(), this.painted, places);
  }

  private metro(): void {
    const places: Place[] = [];
    const signs = new MeshStandardMaterial({ map: labelTexture('MÉTRO', '#1d5a41', '#f2e6b8', 256, 64), roughness: 0.5, side: DoubleSide });
    for (const [i, j, side, t] of [
      [3, 2, 2, 0.2],
      [4, 3, 0, 0.72],
      [1, 3, 0, 0.3],
      [5, 4, 3, 0.3],
      [2, 0, 1, 0.7],
      [5, 1, 2, 0.35],
    ] as const) {
      const b = this.layout.block(i, j);
      if (!b) continue;
      const p = this.sidewalk(b, side, t, 0.95);
      // La trémie est allongée dans le sens du trottoir.
      const place = { x: p.x, z: p.z, yaw: p.yaw + Math.PI / 2 };
      if (!this.free(p.x, p.z, 1.5)) continue;
      places.push(place);
      const dir = { x: Math.sin(place.yaw), z: Math.cos(place.yaw) };
      this.colliders.add(makeObb(p.x, p.z, 0.72, 1.76, place.yaw, 1.05, false));
      const sign = new Mesh(new PlaneGeometry(1.1, 0.28), signs);
      sign.position.set(p.x + dir.x * 1.72, 2.62, p.z + dir.z * 1.72);
      sign.rotation.y = place.yaw;
      this.parent.add(sign);
      for (const s of [-1, 1]) {
        const globe = new Mesh(new SphereGeometry(0.12, 10, 8), new MeshBasicMaterial({ color: new Color(3, 1.5, 0.45) }));
        globe.position.set(p.x + dir.x * 1.72 + dir.z * 0.42 * s, 2.5, p.z + dir.z * 1.72 - dir.x * 0.42 * s);
        this.parent.add(globe);
      }
      this.roosts.push(this.sidewalk(b, side, t + 0.08, 3));
    }
    this.instanced(metroGeometry(), this.painted, places);
  }

  /** Quai : touristes face à la tour, peintres et leurs chevalets. */
  private quay(): void {
    const x = this.layout.bounds.x0 + 1.9;
    const easels: Place[] = [];
    for (const z of [-150, -96, -58, -34, -22, 19, 30, 47, 88, 140]) {
      const n = this.rng.int(1, 3);
      for (let k = 0; k < n; k++)
        this.anchors.push({ x: x + this.rng.range(0, 1.2), z: z + k * 0.95, yaw: -Math.PI / 2 + this.rng.range(-0.3, 0.3), pose: 'debout', gesture: k ? this.rng.pick(['parle', 'photo', null]) : 'photo' });
      if (this.rng.chance(0.6)) {
        const e = { x: x - 0.2, z: z - 4, yaw: Math.PI / 2 };
        easels.push(e);
        this.anchors.push({ x: e.x + 0.85, z: e.z, yaw: -Math.PI / 2, pose: 'debout', gesture: 'peint' });
      }
      this.roosts.push({ x: x + 2.2, z: z + 7 });
    }
    this.instanced(easelGeometry(), this.painted, easels);
    this.music({ x: x + 1, z: -42 }, Math.PI / 2);
  }

  /** Musicien et son public en arc de cercle. */
  private music(at: Vec2, yaw: number): void {
    this.musicians.push({ x: at.x, z: at.z });
    this.anchors.push({ ...at, yaw, pose: 'debout', gesture: 'accordeon' });
    const n = this.rng.int(4, 6);
    for (let k = 0; k < n; k++) {
      const a = yaw + ((k + 0.5) / n - 0.5) * 2.1;
      const r = this.rng.range(2.3, 3.2);
      const p = { x: at.x + Math.sin(a) * r, z: at.z + Math.cos(a) * r };
      if (this.colliders.overlaps(p.x, p.z, 0.3)) continue;
      this.anchors.push({ ...p, yaw: a + Math.PI, pose: 'debout', gesture: this.rng.pick(['photo', null, 'danse', 'danse', 'sac']) });
    }
  }

  private gardens(): void {
    for (const b of this.layout.blocks) {
      if (b.kind !== 'jardin') continue;
      const cx = (b.x0 + b.x1) / 2;
      const cz = (b.z0 + b.z1) / 2;
      this.fountains.push({ x: cx, z: cz });
      this.roosts.push({ x: cx + 6, z: cz + 5 }, { x: cx - 7, z: cz - 4 }, { x: cx, z: cz + 17 });
      this.music({ x: cx - 5.5, z: cz + 5.5 }, -Math.PI / 4);
      // Promeneurs autour du bassin.
      for (let k = 0; k < 3; k++) this.group({ x: cx + Math.cos(k * 2.1 + 0.5) * 11, z: cz + Math.sin(k * 2.1 + 0.5) * 11 });
    }
  }

  /** Cercle de discussion de deux à quatre personnes. */
  private group(at: Vec2): void {
    const n = this.rng.int(2, 4);
    const turn = this.rng.range(0, 6);
    for (let k = 0; k < n; k++) {
      const a = turn + (k / n) * Math.PI * 2;
      const p = { x: at.x + Math.sin(a) * 0.62, z: at.z + Math.cos(a) * 0.62 };
      if (!this.free(p.x, p.z, 0.3)) continue;
      this.anchors.push({ ...p, yaw: a + Math.PI, pose: 'debout', gesture: this.rng.pick(['parle', 'parle', 'parle', 'sac', null]) });
    }
  }

  private groups(): void {
    for (const b of this.layout.blocks) {
      for (let side = 0; side < 4; side++) {
        if (!this.rng.chance(0.62)) continue;
        this.group(this.sidewalk(b, side, this.rng.range(0.15, 0.85), 3.9));
      }
      if ((b.i + b.j * 2) % 6 === 3 && b.kind !== 'jardin') {
        const p = this.sidewalk(b, 0, 0.12, 4.6);
        if (this.free(p.x, p.z, 0.6)) this.music(p, Math.PI);
      }
    }
  }

  private waiters(terraces: readonly TerraceSpot[]): void {
    terraces.forEach((t, k) => {
      if (k % 2) return;
      const out = { x: Math.sin(t.yaw), z: Math.cos(t.yaw) };
      const side = { x: out.z, z: -out.x };
      const w = Math.min(4, t.width * 0.42);
      this.anchors.push({
        x: t.x + out.x * 2.45 - side.x * w,
        z: t.z + out.z * 2.45 - side.z * w,
        yaw: t.yaw + Math.PI,
        pose: 'debout',
        gesture: 'plateau',
        patrol: { x: t.x + out.x * 2.45 + side.x * w, z: t.z + out.z * 2.45 + side.z * w },
      });
    });
  }
}
