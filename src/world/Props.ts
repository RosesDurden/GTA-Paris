import { InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three';

export interface PropSpec {
  x: number;
  z: number;
  radius: number;
  /** true : se couche en pivotant sur sa base (lampadaire) ; false : est projeté (chaise). */
  tall: boolean;
  parts: [InstancedMesh, number][];
}

interface Prop extends PropSpec {
  base: Matrix4[] | null;
  dirX: number;
  dirZ: number;
  power: number;
  time: number;
}

const CELL = 12;
const RESET_DISTANCE = 130;

/** Mobilier urbain léger que les voitures renversent ; il est remis en place quand le joueur s'éloigne. */
export class PropField {
  private readonly cells = new Map<string, Prop[]>();
  private readonly broken = new Set<Prop>();
  private readonly m = new Matrix4();
  private readonly toOrigin = new Matrix4();
  private readonly q = new Quaternion();
  private readonly axis = new Vector3();

  add(spec: PropSpec): void {
    const key = `${Math.floor(spec.x / CELL)},${Math.floor(spec.z / CELL)}`;
    const prop: Prop = { ...spec, base: null, dirX: 0, dirZ: 0, power: 0, time: 0 };
    const list = this.cells.get(key);
    if (list) list.push(prop);
    else this.cells.set(key, [prop]);
  }

  near(x: number, z: number, visit: (p: PropSpec) => void): void {
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++) for (const p of this.cells.get(`${cx + a},${cz + b}`) ?? []) if (!p.base) visit(p);
  }

  knock(spec: PropSpec, dirX: number, dirZ: number, power: number): void {
    const p = spec as Prop;
    if (p.base) return;
    p.base = p.parts.map(([mesh, k]) => {
      const m = new Matrix4();
      mesh.getMatrixAt(k, m);
      return m;
    });
    p.dirX = dirX;
    p.dirZ = dirZ;
    p.power = power;
    p.time = 0;
    this.broken.add(p);
  }

  update(dt: number, playerX: number, playerZ: number): void {
    for (const p of this.broken) {
      const base = p.base as Matrix4[];
      const restore = Math.hypot(p.x - playerX, p.z - playerZ) > RESET_DISTANCE;
      const animated = p.time < 1.2;
      p.time += dt;
      if (!animated && !restore) continue;
      const t = Math.min(1, p.time / (p.tall ? 0.55 : 0.8));
      this.axis.set(p.dirZ, 0, -p.dirX).normalize();
      const angle = p.tall ? t * t * 1.5 : t * 1.7;
      const slide = p.tall ? 0.3 * t : Math.min(7, p.power * 0.45) * (1 - (1 - t) ** 2);
      const hop = p.tall ? 0 : Math.sin(t * Math.PI) * 0.9;
      // Rotation autour du pied de l'objet, puis glissement dans le sens du choc.
      this.q.setFromAxisAngle(this.axis, angle);
      this.toOrigin.makeTranslation(-p.x, -0.16, -p.z);
      this.m.makeRotationFromQuaternion(this.q).setPosition(p.x + p.dirX * slide, 0.2 + hop, p.z + p.dirZ * slide);
      this.m.multiply(this.toOrigin);
      p.parts.forEach(([mesh, k], n) => {
        const b = base[n] as Matrix4;
        mesh.setMatrixAt(k, restore ? b : b.clone().premultiply(this.m));
        mesh.instanceMatrix.needsUpdate = true;
      });
      if (restore) {
        p.base = null;
        this.broken.delete(p);
      }
    }
  }
}
