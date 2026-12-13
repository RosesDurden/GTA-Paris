import {
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  Euler,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
  type Scene,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, lerp } from '../core/math';
import { GUNS, WEAPONS, gunGeometry, type GunId, type WeaponId } from './Weapons';

export interface Look {
  skin: Color;
  hair: Color;
  top: Color;
  bottom: Color;
  shoes: Color;
  hat: Color | null;
  scarf: Color | null;
  coat: boolean; // pan de manteau ou jupe
  scale: number;
  /** Gilet de protection ou gilet sans manches. */
  vest?: Color;
  /** Cheveux aux épaules. */
  long?: boolean;
  /** Moustache, de la couleur des cheveux. */
  moustache?: boolean;
  /** Chien tenu en laisse, qui trotte à côté. */
  dog?: Color;
}

export type Pose = 'debout' | 'assis' | 'air' | 'chute' | 'roulade' | 'velo';
/** Geste des bras, quand le personnage n'est pas armé. */
export type Gesture = 'parle' | 'telephone' | 'photo' | 'plateau' | 'accordeon' | 'peur' | 'peint' | 'salue' | 'baguette' | 'sac' | 'danse';

/** Arme tenue : `aim` va de 0 (portée basse) à 1 (à l'épaule). */
export interface Armed {
  weapon: WeaponId;
  aim: number;
  /** Inclinaison du tir, positive vers le bas. */
  pitch: number;
  recoil: number;
  /** Progression du rechargement, de 0 à 1 (0 : aucun). */
  reload: number;
}

/** État d'animation d'un humain, lu par le moteur de rendu de foule. */
export interface Figure {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Phase du cycle de marche, en radians. */
  phase: number;
  /** 0 immobile, 1 marche, 2 course. */
  gait: number;
  pose: Pose;
  /** Bascule du corps pour les chutes, en radians. */
  tilt: number;
  look: Look;
  armed?: Armed | null;
  gesture?: Gesture | null;
  /** 0 debout, 1 accroupi. */
  crouch?: number;
  /** Tête rentrée derrière un abri bas, de 0 à 1. */
  tuck?: number;
  /** Écart entre la marche et le regard, pour les pas de côté. */
  stride?: number;
  /** Ouverture de la bouche quand le personnage parle, de 0 à 1. */
  talk?: number;
  /** Yeux clos. */
  blink?: boolean;
}

const pick = <T>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)] as T;
const SKIN = ['#f1cdb0', '#e2b48f', '#c68d62', '#8e5a3a', '#5d3a26', '#eac2a0'];
const HAIR = ['#2a1b14', '#51331f', '#8a5d33', '#c9a25e', '#1a1817', '#8d8a86', '#7c3420'];
const TOPS = ['#23324a', '#7b2d2f', '#d9cfb8', '#4d5b45', '#8a6c4a', '#2c2c30', '#b9893c', '#5b7c91', '#dcdcd8', '#6d4a63'];
const BOTTOMS = ['#22283a', '#38322c', '#5a5a5e', '#8b7a5d', '#1d1d20', '#3e4f66'];

export function randomLook(): Look {
  return {
    skin: new Color(pick(SKIN)),
    hair: new Color(pick(HAIR)),
    top: new Color(pick(TOPS)),
    bottom: new Color(pick(BOTTOMS)),
    shoes: new Color(pick(['#1b1a1a', '#5b3a24', '#e8e4dc'])),
    hat: Math.random() < 0.16 ? new Color(pick(['#1d1f26', '#7c2226', '#8d8571'])) : null,
    scarf: Math.random() < 0.25 ? new Color(pick(['#b33a32', '#d8b657', '#41698a', '#e6ddcb'])) : null,
    coat: Math.random() < 0.4,
    scale: 0.93 + Math.random() * 0.13,
    long: Math.random() < 0.38,
    moustache: Math.random() < 0.08,
  };
}

const FACE = new Color('#2a1a14');
const MOUTH = new Color('#5c2620');
const PARTS = [
  'torso', 'hips', 'head', 'face', 'mouth', 'hair', 'longHair', 'moustache', 'hat', 'scarf', 'coat', 'upperArm', 'foreArm', 'hand', 'thigh', 'shin', 'shoe',
  'vest', 'dog', 'bike', 'phone', 'camera', 'tray', 'accordion', 'loaf', 'bag', 'brush',
  'pistolet', 'mitraillette', 'pompe', 'carabine',
] as const;
const PAIRED = new Set<string>(['upperArm', 'foreArm', 'hand', 'thigh', 'shin', 'shoe']);
const SHADOWLESS = new Set<string>(['hand', 'scarf', 'shoe', 'face', 'mouth', 'moustache', 'phone', 'camera', 'brush', 'loaf', 'vest']);
/** Détails omis au loin. */
const FINE_RANGE = 48;
type Part = (typeof PARTS)[number];

/** Profil du buste : taille, poitrine, épaules, encolure. */
const TORSO: [number, number][] = [
  [0, -0.02],
  [0.13, 0],
  [0.138, 0.12],
  [0.165, 0.3],
  [0.17, 0.41],
  [0.135, 0.49],
  [0.055, 0.535],
  [0, 0.54],
];

const limb = (radius: number, length: number): BufferGeometry => new CapsuleGeometry(radius, length - radius, 3, 8).translate(0, -length / 2, 0);

const solid = (parts: BufferGeometry[]): BufferGeometry => {
  const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  if (!g) throw new Error('Fusion de géométrie impossible');
  return g;
};

/** Barre entre deux points du plan (y, z), décalée en x. */
const bar = (x: number, y0: number, z0: number, y1: number, z1: number, r: number): BufferGeometry =>
  new CylinderGeometry(r, r, Math.hypot(y1 - y0, z1 - z0), 6)
    .rotateX(Math.atan2(z1 - z0, y1 - y0))
    .translate(x, (y0 + y1) / 2, (z0 + z1) / 2);

function bikeGeometry(): BufferGeometry {
  const wheel = (z: number): BufferGeometry[] => [
    new TorusGeometry(0.33, 0.018, 6, 22).rotateY(Math.PI / 2).translate(0, 0.35, z),
    ...[0, 1, 2].map((k) => new CylinderGeometry(0.004, 0.004, 0.64, 4).rotateX((k * Math.PI) / 3).translate(0, 0.35, z)),
  ];
  return solid([
    ...wheel(0.54), ...wheel(-0.5),
    bar(0, 0.3, 0.02, 0.86, -0.2, 0.016), bar(0, 0.3, 0.02, 0.84, 0.38, 0.018), bar(0, 0.8, -0.18, 0.84, 0.38, 0.016),
    bar(0, 0.3, 0.02, 0.35, -0.5, 0.012), bar(0, 0.8, -0.18, 0.35, -0.5, 0.011), bar(0, 1.0, 0.33, 0.35, 0.54, 0.015),
    new CylinderGeometry(0.013, 0.013, 0.5, 6).rotateZ(Math.PI / 2).translate(0, 1.02, 0.36),
    new BoxGeometry(0.15, 0.05, 0.24).translate(0, 0.89, -0.22),
    new BoxGeometry(0.34, 0.22, 0.24).translate(0, 0.9, 0.56),
  ]);
}

function dogGeometry(): BufferGeometry {
  return solid([
    new CapsuleGeometry(0.1, 0.34, 3, 8).rotateX(Math.PI / 2).translate(0, 0.33, 0),
    new SphereGeometry(0.095, 8, 6).translate(0, 0.49, 0.28),
    new CapsuleGeometry(0.042, 0.08, 3, 6).rotateX(Math.PI / 2).translate(0, 0.46, 0.38),
    ...[-1, 1].map((s) => new BoxGeometry(0.03, 0.1, 0.06).rotateZ(s * 0.3).translate(s * 0.08, 0.53, 0.25)),
    ...[-1, 1].flatMap((s) => [-0.17, 0.17].map((z) => new CylinderGeometry(0.026, 0.02, 0.28, 6).translate(s * 0.06, 0.14, z))),
    new CylinderGeometry(0.012, 0.022, 0.24, 5).rotateX(-0.7).translate(0, 0.47, -0.3),
  ]);
}

const geometries = (): Record<Part, BufferGeometry> => ({
  vest: new LatheGeometry(TORSO.slice(1, 6).map(([r, y]) => new Vector2(r * 1.1, y * 0.98)), 14).scale(1.14, 1, 0.8),
  dog: dogGeometry(),
  bike: bikeGeometry(),
  phone: new BoxGeometry(0.06, 0.13, 0.014),
  camera: solid([new BoxGeometry(0.14, 0.085, 0.06), new CylinderGeometry(0.032, 0.036, 0.08, 10).rotateX(Math.PI / 2).translate(0, 0, 0.06)]),
  tray: solid([
    new CylinderGeometry(0.19, 0.17, 0.018, 14),
    ...[[0.06, 0.05], [-0.07, 0.03], [0, -0.08]].map(([x, z]) => new CylinderGeometry(0.026, 0.02, 0.11, 8).translate(x as number, 0.06, z as number)),
  ]),
  accordion: solid([
    new BoxGeometry(0.1, 0.3, 0.17).translate(-0.19, 0, 0), new BoxGeometry(0.1, 0.3, 0.17).translate(0.19, 0, 0),
    ...[-2, -1, 0, 1, 2].map((k) => new BoxGeometry(0.036, 0.27, 0.15).translate(k * 0.055, 0, 0)),
  ]),
  loaf: new CapsuleGeometry(0.033, 0.5, 3, 7).translate(0, 0.1, 0),
  bag: solid([new BoxGeometry(0.1, 0.28, 0.26).translate(0, -0.28, 0), new TorusGeometry(0.07, 0.008, 4, 10, Math.PI).rotateY(Math.PI / 2).translate(0, -0.14, 0)]),
  brush: new CylinderGeometry(0.008, 0.005, 0.24, 5).rotateX(Math.PI / 2).translate(0, 0, 0.08),
  pistolet: gunGeometry('pistolet'),
  mitraillette: gunGeometry('mitraillette'),
  pompe: gunGeometry('pompe'),
  carabine: gunGeometry('carabine'),
  torso: new LatheGeometry(TORSO.map(([r, y]) => new Vector2(r, y)), 16).scale(1.16, 1, 0.74),
  hips: new CapsuleGeometry(0.135, 0.07, 3, 10).rotateZ(Math.PI / 2).scale(1, 0.95, 0.88),
  // Tête, cou, nez et oreilles.
  head: solid([
    new SphereGeometry(0.112, 18, 14).scale(0.9, 1.16, 1).translate(0, 0.17, 0.01),
    new CylinderGeometry(0.05, 0.06, 0.17, 10).translate(0, 0.01, -0.008),
    new SphereGeometry(0.019, 8, 6).scale(0.8, 1.35, 1).rotateX(-0.25).translate(0, 0.158, 0.122),
    ...[-1, 1].map((s) => new SphereGeometry(0.025, 8, 6).scale(0.45, 1.15, 0.8).translate(s * 0.101, 0.17, 0.006)),
  ]),
  mouth: new SphereGeometry(0.02, 8, 6).scale(1, 0.2, 0.35),
  longHair: solid([
    new SphereGeometry(0.12, 14, 10).scale(1, 1.3, 0.62).translate(0, 0.1, -0.066),
    ...[-1, 1].map((s) => new CapsuleGeometry(0.03, 0.15, 3, 8).scale(0.8, 1, 1.2).translate(s * 0.098, 0.1, -0.01)),
  ]),
  moustache: solid([-1, 1].map((s) => new SphereGeometry(0.02, 8, 6).scale(1.45, 0.5, 0.6).rotateZ(s * -0.28).translate(s * 0.022, 0.13, 0.112))),
  // Yeux et sourcils d'un seul tenant.
  face: mergeGeometries([
    ...[-1, 1].flatMap((s) => [
      new SphereGeometry(0.0135, 8, 6).scale(1, 1.25, 0.6).translate(s * 0.037, 0.188, 0.113),
      new BoxGeometry(0.036, 0.008, 0.01).rotateZ(s * -0.1).translate(s * 0.038, 0.217, 0.112),
    ]),
  ]),
  hair: new SphereGeometry(0.122, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.56).scale(0.94, 1.12, 1.06).rotateX(-0.42).translate(0, 0.185, -0.004),
  hat: new SphereGeometry(0.155, 14, 8).scale(1, 0.36, 1.04).rotateZ(0.16).translate(0.018, 0.3, -0.012),
  scarf: new TorusGeometry(0.085, 0.036, 6, 14).rotateX(Math.PI / 2).translate(0, 0.03, 0.005),
  coat: new CylinderGeometry(0.165, 0.235, 0.46, 12, 1, true).scale(1, 1, 0.78).translate(0, -0.2, 0),
  upperArm: limb(0.052, 0.3),
  foreArm: limb(0.043, 0.26),
  hand: new SphereGeometry(0.046, 8, 6).scale(0.8, 1.25, 1).translate(0, -0.3, 0),
  thigh: limb(0.078, 0.43),
  shin: limb(0.058, 0.43),
  shoe: new BoxGeometry(0.095, 0.075, 0.26).translate(0, -0.46, 0.055),
});

const DOWN = new Vector3(0, -1, 0);
const STEEL = new Color('#2b2d31');
const PROP_COLORS = {
  phone: new Color('#15171c'),
  camera: new Color('#1c1c1f'),
  tray: new Color('#c9ccd0'),
  accordion: new Color('#a3212a'),
  loaf: new Color('#d09a4e'),
  brush: new Color('#7a4c22'),
};
const UPPER = 0.29;
const FORE = 0.3;

/** Rendu instancié de tous les humains (joueur compris) : un appel par pièce, quel que soit l'effectif. */
export class CrowdRenderer {
  private readonly meshes: Record<Part, InstancedMesh>;
  private readonly counts: Record<Part, number>;
  private readonly root = new Matrix4();
  private readonly hips = new Matrix4();
  private readonly legs = new Matrix4();
  private readonly torso = new Matrix4();
  private readonly head = new Matrix4();
  private readonly joint = new Matrix4();
  private readonly chain = new Matrix4();
  private readonly tip = new Matrix4();
  private readonly gun = new Matrix4();
  private readonly q = new Quaternion();
  private readonly e = new Euler();
  private readonly v = new Vector3();
  private readonly s = new Vector3();
  private readonly shoulder = new Vector3();
  private readonly elbowAt = new Vector3();
  private readonly dir = new Vector3();
  private readonly pole = new Vector3();
  private readonly target = new Vector3();
  private readonly grip = new Vector3();
  private fine = true;

  constructor(
    scene: Scene,
    private readonly capacity: number,
  ) {
    const g = geometries();
    const cloth = new MeshStandardMaterial({ roughness: 0.85 });
    const twoSided = new MeshStandardMaterial({ roughness: 0.85, side: 2 });
    const metal = new MeshStandardMaterial({ roughness: 0.38, metalness: 0.65 });
    this.meshes = {} as Record<Part, InstancedMesh>;
    this.counts = {} as Record<Part, number>;
    for (const part of PARTS) {
      const material = part === 'coat' || part === 'vest' ? twoSided : (GUNS as readonly string[]).includes(part) ? metal : cloth;
      const mesh = new InstancedMesh(g[part], material, capacity * (PAIRED.has(part) ? 2 : 1));
      mesh.castShadow = !SHADOWLESS.has(part);
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.setColorAt(0, new Color(1, 1, 1));
      this.meshes[part] = mesh;
      this.counts[part] = 0;
      scene.add(mesh);
    }
  }

  private put(part: Part, m: Matrix4, color: Color): void {
    const k = this.counts[part]++;
    this.meshes[part].setMatrixAt(k, m);
    this.meshes[part].setColorAt(k, color);
  }

  /** out = parent × translation × rotation. */
  private attach(out: Matrix4, parent: Matrix4, x: number, y: number, z: number, rx: number, rz = 0, ry = 0): Matrix4 {
    this.q.setFromEuler(this.e.set(rx, ry, rz));
    this.joint.makeRotationFromQuaternion(this.q).setPosition(x, y, z);
    return out.multiplyMatrices(parent, this.joint);
  }

  /** `eye` : caméra ; les figures derrière elle ou lointaines sont allégées. */
  render(figures: Iterable<Figure>, eye: { x: number; z: number; dirX: number; dirZ: number }): void {
    for (const part of PARTS) this.counts[part] = 0;
    let n = 0;
    for (const f of figures) {
      const dx = f.x - eye.x;
      const dz = f.z - eye.z;
      const ahead = dx * eye.dirX + dz * eye.dirZ;
      if (ahead < -9) continue;
      const d = Math.hypot(dx, dz);
      // Hors du cône de vue, seule l'ombre des figures proches compte.
      if (d > 26 && ahead < d * 0.35) continue;
      if (n++ >= this.capacity) break;
      this.fine = d < FINE_RANGE;
      this.figure(f);
    }
    for (const part of PARTS) {
      const mesh = this.meshes[part];
      mesh.count = this.counts[part];
      mesh.visible = mesh.count > 0;
      if (!mesh.visible) continue;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  /** Bras par cinématique inverse : la main rejoint `target`, exprimée dans le repère du buste. */
  private reach(side: number, target: Vector3, look: Look): void {
    this.shoulder.set(side * 0.2, 0.44, 0);
    this.dir.copy(target).sub(this.shoulder);
    const d = clamp(this.dir.length(), 0.08, UPPER + FORE - 0.015);
    this.dir.normalize();
    const cos = clamp((UPPER * UPPER + d * d - FORE * FORE) / (2 * UPPER * d), -1, 1);
    const sin = Math.sqrt(1 - cos * cos);
    this.pole.set(side * 0.55, -1, -0.25);
    this.pole.addScaledVector(this.dir, -this.pole.dot(this.dir)).normalize();
    this.elbowAt.copy(this.shoulder).addScaledVector(this.dir, UPPER * cos).addScaledVector(this.pole, UPPER * sin);
    this.v.copy(this.elbowAt).sub(this.shoulder).normalize();
    this.joint.makeRotationFromQuaternion(this.q.setFromUnitVectors(DOWN, this.v)).setPosition(this.shoulder);
    this.put('upperArm', this.chain.multiplyMatrices(this.torso, this.joint), look.top);
    this.v.copy(this.shoulder).addScaledVector(this.dir, d).sub(this.elbowAt).normalize();
    this.joint.makeRotationFromQuaternion(this.q.setFromUnitVectors(DOWN, this.v)).setPosition(this.elbowAt);
    this.tip.multiplyMatrices(this.torso, this.joint);
    this.put('foreArm', this.tip, look.top);
    if (this.fine) this.put('hand', this.tip, look.skin);
  }

  /** Place l'arme dans le repère du buste puis amène les deux mains dessus. */
  private weapon(a: Armed, f: Figure, lean: number, swing: number): void {
    const { look } = f;
    if (a.weapon === 'poings') {
      // Garde basse, puis direct du droit porté par le recul.
      const punch = a.recoil;
      this.reach(-1, this.target.set(-0.1 * (1 - punch), 0.36 + punch * 0.1, 0.3 + punch * 0.28), look);
      this.reach(1, this.target.set(0.12, 0.38, 0.26 - punch * 0.06), look);
      return;
    }
    const id = a.weapon as GunId;
    const { long } = WEAPONS[id];
    const t = a.aim * a.aim * (3 - 2 * a.aim);
    const busy = a.reload > 0 ? Math.sin(Math.min(1, a.reload) * Math.PI) : 0;
    const pitch = a.pitch - lean;
    const reachZ = long ? 0.2 : 0.46;
    const c = Math.cos(pitch);
    const s = Math.sin(pitch);
    const up = long ? 0.1 : 0.13;
    const back = a.recoil * (long ? 0.05 : 0.04);
    // Position à l'épaule, tournée autour des épaules selon l'inclinaison du tir.
    const ax = long ? -0.1 : -0.04;
    const ay = 0.42 + up * c - (reachZ - back) * s - busy * 0.12;
    const az = up * s + (reachZ - back) * c - busy * 0.06;
    const cx = long ? -0.12 : -0.23;
    const cy = long ? 0.16 : -0.02;
    const cz = (long ? 0.2 : 0.08) + (long ? 0.02 : 0.13) * swing;
    this.grip.set(lerp(cx, ax, t), lerp(cy, ay, t), lerp(cz, az, t));
    const rx = lerp(long ? 0.35 : 1.35, pitch - a.recoil * 0.12, t) + busy * 0.35;
    const ry = lerp(long ? 0.75 : 0, 0, t);
    this.q.setFromEuler(this.e.set(rx, ry, busy * 0.5, 'YXZ'));
    this.e.order = 'XYZ';
    this.joint.makeRotationFromQuaternion(this.q).setPosition(this.grip);
    const local = this.joint.clone();
    this.put(id, this.gun.multiplyMatrices(this.torso, this.joint), STEEL);
    this.reach(-1, this.target.set(0, -0.04, -0.01).applyMatrix4(local), look);
    if (long) {
      this.reach(1, this.target.set(0, 0.01 - busy * 0.12, (id === 'mitraillette' ? 0.17 : 0.3) - busy * 0.12).applyMatrix4(local), look);
    } else if (t > 0.35 || busy > 0.1) {
      this.reach(1, this.target.set(0.03, -0.05 - busy * 0.08, 0).applyMatrix4(local), look);
    } else {
      this.arm(1, -swing * 0.45, -0.25, 0.1, look);
    }
  }

  private arm(side: number, shoulder: number, elbow: number, spread: number, look: Look): void {
    const upper = this.attach(this.chain, this.torso, side * 0.2, 0.44, 0, shoulder, side * spread);
    this.put('upperArm', upper, look.top);
    const fore = this.attach(this.tip, upper, 0, -0.29, 0, elbow);
    this.put('foreArm', fore, look.top);
    if (this.fine) this.put('hand', fore, look.skin);
  }

  /** Gestes de la vie courante. Renvoie false si le bras `side` garde son balancier. */
  private gesture(g: Gesture, side: number, phase: number, look: Look): boolean {
    const t = this.target;
    switch (g) {
      case 'parle': {
        const beat = Math.sin(phase * 1.7 + side) * Math.sin(phase * 0.43);
        if (side > 0 && beat < -0.2) return false;
        this.reach(side, t.set(side * (0.24 + beat * 0.05), 0.2 + beat * 0.14, 0.28), look);
        return true;
      }
      case 'telephone':
        if (side > 0) return false;
        this.reach(side, t.set(-0.12, 0.66, 0.06), look);
        this.put('phone', this.attach(this.gun, this.torso, -0.115, 0.69, 0.05, 0.1, 0, 1.4), PROP_COLORS.phone);
        return true;
      case 'photo':
        this.reach(side, t.set(side * 0.08, 0.68, 0.26), look);
        if (side > 0) this.put('camera', this.attach(this.gun, this.torso, 0, 0.71, 0.26, -0.08), PROP_COLORS.camera);
        return true;
      case 'plateau':
        if (side < 0) return false;
        this.reach(side, t.set(0.26, 0.5, 0.22), look);
        this.put('tray', this.attach(this.gun, this.torso, 0.26, 0.56, 0.22, 0), PROP_COLORS.tray);
        return true;
      case 'accordeon': {
        const pull = 0.5 + 0.5 * Math.sin(phase * 1.4);
        this.reach(side, t.set(side * (0.2 + pull * 0.07), 0.24, 0.22), look);
        if (side > 0) {
          this.attach(this.gun, this.torso, 0, 0.26, 0.23, -0.1).scale(this.s.set(0.85 + pull * 0.35, 1, 1));
          this.put('accordion', this.gun, PROP_COLORS.accordion);
        }
        return true;
      }
      case 'peur':
        this.reach(side, t.set(side * 0.1, 0.78, -0.02), look);
        return true;
      case 'peint':
        if (side > 0) {
          this.reach(side, t.set(0.16, 0.14, 0.24), look);
          return true;
        }
        this.reach(side, t.set(-0.12 + Math.sin(phase * 0.9) * 0.09, 0.4 + Math.sin(phase * 1.3) * 0.07, 0.42), look);
        this.put('brush', this.attach(this.gun, this.torso, this.target.x, this.target.y, 0.46, -0.1), PROP_COLORS.brush);
        return true;
      case 'salue':
        if (side > 0) return false;
        this.reach(side, t.set(-0.32 + Math.sin(phase * 3) * 0.09, 0.88, 0.08), look);
        return true;
      case 'danse':
        this.reach(side, t.set(side * 0.34, 0.5 + Math.sin(phase * 1.6 + side) * 0.2, 0.2), look);
        return true;
      case 'baguette':
        if (side > 0) return false;
        this.reach(side, t.set(-0.17, 0.2, 0.24), look);
        this.put('loaf', this.attach(this.gun, this.torso, -0.2, 0.24, 0.16, 0.55), PROP_COLORS.loaf);
        return true;
      case 'sac':
        if (side > 0) return false;
        this.arm(side, 0, -0.08, 0.1, look);
        this.put('bag', this.tip, look.scarf ?? look.bottom);
        return true;
    }
  }

  private figure(f: Figure): void {
    const { look, phase } = f;
    const walk = Math.min(1, f.gait);
    const run = Math.max(0, f.gait - 1);
    const seated = f.pose === 'assis';
    const air = f.pose === 'air';
    const fallen = f.pose === 'chute';
    const rolling = f.pose === 'roulade';
    const riding = f.pose === 'velo';
    const crouch = fallen || seated || riding || rolling ? 0 : (f.crouch ?? 0);
    // Mains nues et détendues : les bras suivent simplement la marche.
    const idle = f.armed?.weapon === 'poings' && f.armed.aim < 0.04 && f.armed.recoil < 0.04;
    const armed = fallen || seated || rolling || riding || idle ? null : (f.armed ?? null);
    const bob = Math.abs(Math.cos(phase)) * (0.025 * walk + 0.05 * run) * (1 - crouch * 0.6);
    let hipHeight = seated ? 0.53 : riding ? 0.96 : rolling ? 0.42 : 0.93 - 0.03 * run + bob - 0.02 * walk;
    const tuck = (f.tuck ?? 0) * crouch;
    hipHeight = lerp(hipHeight, 0.53 + 0.14 * walk * (1 - tuck * 0.7), crouch);

    this.q.setFromEuler(this.e.set(f.tilt, f.yaw, 0, 'YXZ'));
    this.e.order = 'XYZ';
    // Un corps couché pivote autour de ses pieds : on le relève pour qu'il repose sur le sol.
    const lift = rolling ? 0.42 : Math.abs(Math.sin(f.tilt)) * 0.14;
    this.root.compose(this.v.set(f.x, f.y + lift, f.z), this.q, this.s.setScalar(look.scale));
    if (rolling) hipHeight = -0.12;

    const stride = f.stride ?? 0;
    this.attach(this.hips, this.root, 0, hipHeight, rolling ? -0.1 : riding ? -0.18 : 0, 0);
    this.attach(this.legs, this.root, 0, hipHeight, rolling ? -0.1 : riding ? -0.18 : 0, 0, 0, stride);
    this.put('hips', this.legs, look.bottom);
    const aiming = armed ? armed.aim : 0;
    let lean = seated ? -0.06 : riding ? 0.42 : rolling ? 1 : 0.04 * walk + 0.2 * run * (1 - aiming) + (air ? 0.12 : 0);
    lean += crouch * 0.16 + tuck * 0.42 + (f.gesture === 'peur' ? 0.35 : 0);
    // Épaulé, le buste se tourne légèrement et accompagne l'inclinaison du tir.
    const bend = armed ? armed.pitch * 0.35 * aiming : 0;
    this.attach(this.torso, this.hips, 0, 0.04, 0, lean + bend);
    this.put('torso', this.torso, look.top);
    if (look.vest) this.put('vest', this.torso, look.vest);
    if (look.coat && !seated && !riding && crouch < 0.4) this.put('coat', this.hips, look.top);
    const nod = f.gesture === 'telephone' ? 0.1 : f.gesture === 'accordeon' ? Math.sin(phase * 0.7) * 0.12 : 0;
    this.attach(this.head, this.torso, 0, 0.53, 0.01, -(lean + bend) * 0.8 + (armed ? armed.pitch * 0.8 * aiming : 0) + nod);
    this.put('head', this.head, look.skin);
    this.put('hair', this.head, look.hair);
    if (look.long) this.put('longHair', this.head, look.hair);
    if (this.fine) {
      if (look.moustache) this.put('moustache', this.head, look.hair);
      const open = f.talk ?? 0;
      this.attach(this.gun, this.head, 0, 0.106 - open * 0.004, 0.104, 0.2).scale(this.s.set(1 - open * 0.3, 1 + open * 3.4, 1));
      this.put('mouth', this.gun, MOUTH);
      // Paupières closes : les yeux s'aplatissent.
      if (f.blink) this.put('face', this.attach(this.gun, this.head, 0, 0.158, 0, 0).scale(this.s.set(1, 0.16, 1)), FACE);
      else this.put('face', this.head, FACE);
    }
    if (look.hat) this.put('hat', this.head, look.hat);
    if (look.scarf && this.fine) this.put('scarf', this.head, look.scarf);
    if (look.dog && f.pose === 'debout') {
      const hop = Math.abs(Math.sin(phase * 1.5)) * 0.035 * walk;
      this.put('dog', this.attach(this.gun, this.root, 0.62, hop, 0.45, Math.sin(phase * 1.5) * 0.05 * walk), look.dog);
    }
    if (riding) this.put('bike', this.root, look.scarf ?? look.bottom);

    const swingOf = (side: number): number => Math.sin(phase + (side > 0 ? 0 : Math.PI));
    const amplitude = 0.5 * walk + 0.45 * run;
    for (const side of [-1, 1]) {
      const swing = swingOf(side);
      const lifted = Math.max(0, Math.cos(phase + (side > 0 ? 0 : Math.PI)));
      // Une rotation X négative porte le membre vers l'avant.
      let hip = -swing * amplitude;
      let knee = lifted * (0.75 * walk + 0.75 * run) + 0.04;
      if (seated) {
        hip = -1.5;
        knee = 1.45;
      } else if (riding) {
        hip = -1.02 + swing * 0.42;
        knee = 1.25 + Math.cos(phase + (side > 0 ? 0 : Math.PI)) * 0.35;
      } else if (rolling) {
        hip = -2;
        knee = 2.2;
      } else if (air) {
        hip = side > 0 ? -0.75 : 0.15;
        knee = side > 0 ? 1.05 : 0.5;
      } else if (fallen) {
        hip = side > 0 ? -0.35 : 0.1;
        knee = side > 0 ? 0.6 : 0.2;
      } else if (crouch > 0.01) {
        // À l'arrêt, un genou à terre ; en marche, jambes fléchies.
        hip = lerp(hip, lerp(side > 0 ? -1.38 : 0, -0.92 - swing * 0.42, walk), crouch);
        knee = lerp(knee, lerp(side > 0 ? 1.5 : 1.5, 1.28 + lifted * 0.35, walk), crouch);
      }
      const thigh = this.attach(this.chain, this.legs, side * 0.088, -0.03, 0, hip);
      this.put('thigh', thigh, look.bottom);
      const shin = this.attach(this.tip, thigh, 0, -0.42, 0, knee);
      this.put('shin', shin, look.bottom);
      if (this.fine) this.put('shoe', shin, look.shoes);
    }

    if (armed) {
      this.weapon(armed, f, lean + bend, swingOf(-1) * amplitude);
      return;
    }
    for (const side of [-1, 1]) {
      if (riding) {
        this.reach(side, this.target.set(side * 0.21, 0.2, 0.5), look);
        continue;
      }
      if (f.gesture && !fallen && !air && !rolling && this.gesture(f.gesture, side, phase, look)) continue;
      let shoulder = swingOf(side) * amplitude * 0.85;
      let elbow = -0.18 - 1.15 * run;
      let spread = 0.1;
      if (seated) {
        shoulder = side > 0 ? -0.75 : -0.45;
        elbow = side > 0 ? -1.25 + Math.sin(phase) * 0.15 : -0.9;
      } else if (air) {
        shoulder = -0.5 * side;
        spread = 0.7;
      } else if (fallen) {
        shoulder = -0.6;
        spread = 0.8;
      } else if (rolling) {
        shoulder = -1.3;
        elbow = -1.2;
      }
      this.arm(side, shoulder, elbow, spread, look);
    }
  }
}
