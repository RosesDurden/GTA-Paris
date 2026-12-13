import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  SphereGeometry,
  type Group,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DIRS, type Axis, type CityLayout } from './CityLayout';
import type { PropField } from './Props';
import { STOP_LINE } from './Streets';

export type SignalState = 'vert' | 'orange' | 'rouge';

const GREEN = 9;
const AMBER = 2;
const ALL_RED = 1.2;
const HALF_CYCLE = GREEN + AMBER + ALL_RED;
const CYCLE = HALF_CYCLE * 2;

const LAMPS: { y: number; state: SignalState; on: Color; off: Color }[] = [
  { y: 2.95, state: 'rouge', on: new Color(5, 0.25, 0.15), off: new Color(0.12, 0.01, 0.01) },
  { y: 2.67, state: 'orange', on: new Color(4.5, 1.7, 0.1), off: new Color(0.12, 0.05, 0.01) },
  { y: 2.39, state: 'vert', on: new Color(0.2, 4, 1.2), off: new Color(0.01, 0.1, 0.04) },
];

/** Feux tricolores : logique de cycle par carrefour et rendu instancié. */
export class Signals {
  private time = 0;
  private readonly heads: { i: number; j: number; axis: Axis; last: SignalState | null }[] = [];
  private readonly lamps: InstancedMesh;

  constructor(layout: CityLayout, props: PropField, parent: Group) {
    const transforms: Matrix4[] = [];
    for (let i = 0; i < layout.cols; i++) {
      for (let j = 0; j < layout.rows; j++) {
        for (const d of DIRS) {
          // Approche venant de (i - d) : le feu est à droite, juste avant la ligne d'arrêt.
          if (!layout.hasNode(i - d.di, j - d.dj)) continue;
          const road = layout.roadFor(i, j, d);
          const p = layout.lanePoint(i, j, d, -(layout.crossHalf(i, j, d) + STOP_LINE - 0.4), road.half + 0.55);
          transforms.push(new Matrix4().makeRotationY(Math.atan2(-d.di, -d.dj)).setPosition(p.x, 0.16, p.z));
          this.heads.push({ i, j, axis: d.di ? 'x' : 'z', last: null });
        }
      }
    }
    const pole = new CylinderGeometry(0.055, 0.075, 3.1, 8).translate(0, 1.55, 0);
    const head = new BoxGeometry(0.32, 0.98, 0.24).translate(0, 2.67, 0.1);
    const foot = new CylinderGeometry(0.13, 0.16, 0.5, 8).translate(0, 0.25, 0);
    const body = new InstancedMesh(
      mergeGeometries([pole, head, foot]),
      new MeshStandardMaterial({ color: '#16241d', roughness: 0.55, metalness: 0.3 }),
      transforms.length,
    );
    body.castShadow = true;
    // Couleurs au-delà de 1 : seules les lampes allumées déclenchent le bloom.
    this.lamps = new InstancedMesh(new SphereGeometry(0.095, 8, 5).scale(1, 1, 0.5), new MeshBasicMaterial({ color: 0xffffff }), transforms.length * 3);
    const local = new Matrix4();
    transforms.forEach((m, k) => {
      body.setMatrixAt(k, m);
      LAMPS.forEach((lamp, n) => {
        this.lamps.setMatrixAt(k * 3 + n, local.makeTranslation(0, lamp.y, 0.23).premultiply(m));
        this.lamps.setColorAt(k * 3 + n, lamp.off);
      });
      props.add({ x: m.elements[12], z: m.elements[14], radius: 0.1, tall: true, parts: [[body, k], [this.lamps, k * 3], [this.lamps, k * 3 + 1], [this.lamps, k * 3 + 2]] });
    });
    parent.add(body, this.lamps);
    this.update(0);
  }

  private phase(i: number, j: number, axis: Axis): number {
    const t = (this.time + ((i * 5 + j * 8) % 24) + (axis === 'z' ? HALF_CYCLE : 0)) % CYCLE;
    return t;
  }

  state(i: number, j: number, axis: Axis): SignalState {
    const t = this.phase(i, j, axis);
    return t < GREEN ? 'vert' : t < GREEN + AMBER ? 'orange' : 'rouge';
  }

  /** Les piétons s'engagent seulement en début de phase rouge pour les voitures. */
  canWalkAcross(i: number, j: number, roadAxis: Axis): boolean {
    const t = this.phase(i, j, roadAxis) - GREEN - AMBER;
    return t > 0.6 && t < 5;
  }

  update(dt: number): void {
    this.time += dt;
    let changed = false;
    this.heads.forEach((h, k) => {
      const s = this.state(h.i, h.j, h.axis);
      if (s === h.last) return;
      h.last = s;
      changed = true;
      LAMPS.forEach((lamp, n) => this.lamps.setColorAt(k * 3 + n, lamp.state === s ? lamp.on : lamp.off));
    });
    if (changed && this.lamps.instanceColor) this.lamps.instanceColor.needsUpdate = true;
  }
}
