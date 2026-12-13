import { Rng, type Vec2 } from '../core/math';

/**
 * Plan de la ville : une grille irrégulière de rues, en données pures (aucun rendu).
 * Repère : +x = est, +z = sud. La Seine et la tour sont à l'ouest, dans l'axe de la rue z = 0.
 */

export type Axis = 'x' | 'z';
export type Dir = { di: number; dj: number };

export const DIRS: readonly Dir[] = [
  { di: 1, dj: 0 },
  { di: -1, dj: 0 },
  { di: 0, dj: 1 },
  { di: 0, dj: -1 },
];

export interface Road {
  axis: Axis; // sens de circulation
  pos: number; // coordonnée de l'axe de la chaussée
  width: number;
  half: number;
  lanes: number[]; // décalage des voies par rapport à l'axe
  parking: number; // décalage de la file de stationnement
  boulevard: boolean;
  name: string;
}

export interface Block {
  i: number;
  j: number;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  kind: 'immeubles' | 'jardin';
}

export const SIDEWALK_WIDTH = 6;
export const SIDEWALK_HEIGHT = 0.16;
export const PERIMETER_DEPTH = 20;
export const RIVER_WIDTH = 95;

const V_WIDTHS = [22, 14, 14, 22, 14, 14, 22, 14];
const H_WIDTHS = [22, 14, 14, 22, 14, 14, 22];
const BLOCKS_X = [78, 70, 84, 72, 78, 70, 76];
const BLOCKS_Z = [74, 70, 82, 82, 70, 74];
const GARDENS = new Set(['2,1', '4,4', '0,3']);

const V_NAMES = [
  'Quai des Bouquinistes',
  'Rue du Chat-Perché',
  'Rue des Trois-Lucarnes',
  'Boulevard des Zingueurs',
  'Rue de la Vieille-Enseigne',
  'Rue du Moineau',
  'Boulevard Belle-Façade',
  'Rue des Remparts-Gris',
];
const H_NAMES = [
  'Boulevard du Nord-Vent',
  'Rue du Four-Doré',
  'Rue des Cordes-à-Linge',
  'Avenue de la Grande-Tour',
  'Rue de l’Ardoise',
  'Passage des Orfèvres',
  'Boulevard des Marronniers',
];

const makeRoad = (axis: Axis, pos: number, width: number, name: string): Road => ({
  axis,
  pos,
  width,
  half: width / 2,
  lanes: width > 18 ? [2.4, 5.8] : [2.6],
  parking: width > 18 ? 9.6 : 5.75,
  boulevard: width > 18,
  name,
});

function buildRoads(axis: Axis, widths: number[], gaps: number[], names: string[], zeroIndex: number): Road[] {
  let cursor = 0;
  const positions = widths.map((w, k) => {
    if (k > 0) cursor += (widths[k - 1] as number) / 2 + (gaps[k - 1] as number) + w / 2;
    return cursor;
  });
  const origin = positions[zeroIndex] as number;
  return widths.map((w, k) => makeRoad(axis, (positions[k] as number) - origin, w, names[k] as string));
}

export class CityLayout {
  /** Rues nord-sud (x constant). */
  readonly vertical = buildRoads('z', V_WIDTHS, BLOCKS_X, V_NAMES, 3);
  /** Rues est-ouest (z constant). */
  readonly horizontal = buildRoads('x', H_WIDTHS, BLOCKS_Z, H_NAMES, 3);
  readonly blocks: Block[] = [];
  readonly bounds: { x0: number; x1: number; z0: number; z1: number };

  constructor() {
    for (let i = 0; i < this.vertical.length - 1; i++) {
      for (let j = 0; j < this.horizontal.length - 1; j++) {
        const w = this.v(i);
        const e = this.v(i + 1);
        const n = this.h(j);
        const s = this.h(j + 1);
        this.blocks.push({
          i,
          j,
          x0: w.pos + w.half,
          x1: e.pos - e.half,
          z0: n.pos + n.half,
          z1: s.pos - s.half,
          kind: GARDENS.has(`${i},${j}`) ? 'jardin' : 'immeubles',
        });
      }
    }
    const w = this.v(0);
    const e = this.v(this.vertical.length - 1);
    const n = this.h(0);
    const s = this.h(this.horizontal.length - 1);
    // Limite jouable : bord extérieur des trottoirs périphériques.
    this.bounds = {
      x0: w.pos - w.half - SIDEWALK_WIDTH,
      x1: e.pos + e.half + SIDEWALK_WIDTH,
      z0: n.pos - n.half - SIDEWALK_WIDTH,
      z1: s.pos + s.half + SIDEWALK_WIDTH,
    };
  }

  v(i: number): Road {
    return this.vertical[i] as Road;
  }

  h(j: number): Road {
    return this.horizontal[j] as Road;
  }

  get cols(): number {
    return this.vertical.length;
  }

  get rows(): number {
    return this.horizontal.length;
  }

  block(i: number, j: number): Block | undefined {
    return this.blocks.find((b) => b.i === i && b.j === j);
  }

  node(i: number, j: number): Vec2 {
    return { x: this.v(i).pos, z: this.h(j).pos };
  }

  hasNode(i: number, j: number): boolean {
    return i >= 0 && j >= 0 && i < this.cols && j < this.rows;
  }

  /** Rue empruntée en quittant le carrefour (i, j) dans la direction d. */
  roadFor(i: number, j: number, d: Dir): Road {
    return d.di !== 0 ? this.h(j) : this.v(i);
  }

  /** Demi-largeur de la rue transversale au carrefour. */
  crossHalf(i: number, j: number, d: Dir): number {
    return d.di !== 0 ? this.v(i).half : this.h(j).half;
  }

  /** Point sur une voie : `along` mètres après le carrefour (i, j), voie de droite décalée de `offset`. */
  lanePoint(i: number, j: number, d: Dir, along: number, offset: number): Vec2 {
    const n = this.node(i, j);
    // Vecteur « droite » de la direction (dx, dz) : (-dz, dx). Circulation à droite.
    return { x: n.x + d.di * along - d.dj * offset, z: n.z + d.dj * along + d.di * offset };
  }

  verticalAt(x: number, margin = 0): number {
    return this.vertical.findIndex((r) => Math.abs(x - r.pos) < r.half + margin);
  }

  horizontalAt(z: number, margin = 0): number {
    return this.horizontal.findIndex((r) => Math.abs(z - r.pos) < r.half + margin);
  }

  onRoad(x: number, z: number): boolean {
    const b = this.bounds;
    const inside =
      x > b.x0 + SIDEWALK_WIDTH && x < b.x1 - SIDEWALK_WIDTH && z > b.z0 + SIDEWALK_WIDTH && z < b.z1 - SIDEWALK_WIDTH;
    return inside && (this.verticalAt(x) >= 0 || this.horizontalAt(z) >= 0);
  }

  groundHeight(x: number, z: number): number {
    return this.onRoad(x, z) ? 0 : SIDEWALK_HEIGHT;
  }

  streetName(x: number, z: number): string {
    let best = '';
    let bestDistance = Infinity;
    for (const r of [...this.vertical, ...this.horizontal]) {
      const d = Math.abs((r.axis === 'z' ? x : z) - r.pos) - r.half;
      if (d < bestDistance) {
        bestDistance = d;
        best = r.name;
      }
    }
    return best;
  }

  nearestNode(x: number, z: number): { i: number; j: number } {
    const closest = (roads: Road[], p: number): number =>
      roads.reduce((b, r, k) => (Math.abs(r.pos - p) < Math.abs((roads[b] as Road).pos - p) ? k : b), 0);
    return { i: closest(this.vertical, x), j: closest(this.horizontal, z) };
  }

  /** Itinéraire GPS le long des rues entre deux points (plus court chemin sur la grille). */
  route(from: Vec2, to: Vec2): Vec2[] {
    const project = (p: Vec2): { p: Vec2; onV: number; onH: number } => {
      const n = this.nearestNode(p.x, p.z);
      const dv = Math.abs(p.x - this.v(n.i).pos);
      const dh = Math.abs(p.z - this.h(n.j).pos);
      return dv < dh
        ? { p: { x: this.v(n.i).pos, z: p.z }, onV: n.i, onH: -1 }
        : { p: { x: p.x, z: this.h(n.j).pos }, onV: -1, onH: n.j };
    };
    const a = project(from);
    const b = project(to);
    const points: Vec2[] = [from, a.p];
    if (a.onV >= 0 && b.onH >= 0) {
      points.push({ x: a.p.x, z: b.p.z });
    } else if (a.onH >= 0 && b.onV >= 0) {
      points.push({ x: b.p.x, z: a.p.z });
    } else if (a.onV >= 0 && b.onV >= 0 && a.onV !== b.onV) {
      const cost = (r: Road): number => Math.abs(r.pos - a.p.z) + Math.abs(r.pos - b.p.z);
      const via = this.horizontal.reduce((m, r) => (cost(r) < cost(m) ? r : m));
      points.push({ x: a.p.x, z: via.pos }, { x: b.p.x, z: via.pos });
    } else if (a.onH >= 0 && b.onH >= 0 && a.onH !== b.onH) {
      const cost = (r: Road): number => Math.abs(r.pos - a.p.x) + Math.abs(r.pos - b.p.x);
      const via = this.vertical.reduce((m, r) => (cost(r) < cost(m) ? r : m));
      points.push({ x: via.pos, z: a.p.z }, { x: via.pos, z: b.p.z });
    }
    points.push(b.p, to);
    return points;
  }

  static pathLength(points: Vec2[]): number {
    let sum = 0;
    for (let k = 1; k < points.length; k++) {
      const a = points[k - 1] as Vec2;
      const b = points[k] as Vec2;
      sum += Math.hypot(b.x - a.x, b.z - a.z);
    }
    return sum;
  }

  randomNode(rng: Rng): { i: number; j: number } {
    return { i: rng.int(0, this.cols - 1), j: rng.int(0, this.rows - 1) };
  }
}
