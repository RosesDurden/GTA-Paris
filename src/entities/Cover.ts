import { clamp, type Vec2 } from '../core/math';
import { circleVsObb, type Obb } from '../physics/Colliders';
import type { City } from '../world/City';
import { Vehicle } from './Vehicle';

/** Distance entre le joueur et la face de l'abri. */
export const COVER_GAP = 0.37;
/** En dessous de cette hauteur, on tire par-dessus ; au-delà, on se penche à l'angle. */
const LOW = 1.42;
const BODY = 0.3;

type Source = Obb | Vehicle;

interface Face {
  /** Normale, du côté du joueur. */
  nx: number;
  nz: number;
  /** Direction de la droite de l'écran quand on regarde l'abri. */
  tx: number;
  tz: number;
  cx: number;
  cz: number;
  half: number;
}

function faceOf(source: Source, axis: 0 | 1, sign: number): Face {
  const b = source instanceof Vehicle ? source.box : source;
  const nx = (axis === 0 ? b.cos : b.sin) * sign;
  const nz = (axis === 0 ? -b.sin : b.cos) * sign;
  const depth = axis === 0 ? b.hx : b.hz;
  return { nx, nz, tx: nz, tz: -nx, cx: b.x + nx * depth, cz: b.z + nz * depth, half: axis === 0 ? b.hz : b.hx };
}

/** Place du joueur contre une face d'obstacle : façade, étal, parapet, arbre ou voiture arrêtée. */
export class Cover {
  /** Position le long de la face, depuis son milieu. */
  s = 0;
  /** Faux pendant la course vers l'abri. */
  arrived = false;
  age = 0;
  /** Dernier côté regardé : 1 à droite, -1 à gauche. */
  side = 1;
  /** Sortie de l'abri pour tirer : 0 caché, 1 exposé. */
  out = 0;
  /** Angle choisi pour se pencher, 0 sans angle ou derrière un abri bas. */
  lean = 0;
  /** Tir à l'aveugle en cours. */
  blind = false;
  /** Temps passé à tirer le personnage hors de l'abri. */
  pull = 0;

  private constructor(
    readonly source: Source,
    readonly axis: 0 | 1,
    readonly sign: number,
  ) {}

  get face(): Face {
    return faceOf(this.source, this.axis, this.sign);
  }

  /** Voiture basse : on tire par-dessus le toit ou le capot. */
  get low(): boolean {
    const o = this.source;
    return o instanceof Vehicle ? o.spec.cabin.roof < 1.7 : o.height <= LOW;
  }

  /** Hauteur réellement protégée à cet endroit. */
  get top(): number {
    const o = this.source;
    if (!(o instanceof Vehicle)) return o.height;
    const { cabin } = o.spec;
    if (this.axis === 1) return this.low ? cabin.belt : cabin.roof;
    const f = this.face;
    const along = this.s * (f.tx * o.forward.x + f.tz * o.forward.z);
    return along < cabin.front + 0.3 && along > cabin.rear - 0.3 ? cabin.roof : cabin.belt;
  }

  get limit(): number {
    return Math.max(0, this.face.half - BODY);
  }

  /** L'obstacle tient toujours sa place. */
  get valid(): boolean {
    const o = this.source;
    return !(o instanceof Vehicle) || Math.hypot(o.velocity.x, o.velocity.z) < 0.8;
  }

  at(s: number, gap = COVER_GAP): Vec2 {
    const f = this.face;
    return { x: f.cx + f.tx * s + f.nx * gap, z: f.cz + f.tz * s + f.nz * gap };
  }

  /** Position latérale quand le joueur se penche de ce côté. */
  leaning(side: number): number {
    return side * (this.face.half + 0.4);
  }

  /** Vrai si l'angle est assez proche et dégagé pour s'y pencher. */
  open(side: number, city: City): boolean {
    if (this.limit - this.s * side > 0.75) return false;
    const edge = this.face.half;
    const stand = this.at(side * (edge + 0.4));
    // Un mur dans le prolongement ferme l'angle.
    const wall = this.at(side * (edge + 0.5), -0.2);
    return !city.colliders.overlaps(stand.x, stand.z, BODY) && !city.colliders.overlaps(wall.x, wall.z, 0.05);
  }

  /** Meilleur abri à portée, dans la direction `dir` de préférence. */
  static find(city: City, vehicles: readonly Vehicle[], p: Vec2, dir: Vec2, reach: number, options: { skip?: Cover; ahead?: number; look?: Vec2 } = {}): Cover | null {
    const look = options.look ?? dir;
    let best: Cover | null = null;
    let bestScore = Infinity;
    const consider = (source: Source): void => {
      for (const axis of [0, 1] as const) {
        for (const sign of [-1, 1]) {
          const f = faceOf(source, axis, sign);
          if (f.half < 0.22) continue;
          const dx = p.x - f.cx;
          const dz = p.z - f.cz;
          if (dx * f.nx + dz * f.nz < -0.1) continue;
          const c = new Cover(source, axis, sign);
          c.s = clamp(dx * f.tx + dz * f.tz, -c.limit, c.limit);
          const at = c.at(c.s);
          const gx = at.x - p.x;
          const gz = at.z - p.z;
          const d = Math.hypot(gx, gz);
          if (d > reach) continue;
          const ahead = d > 0.05 ? (gx * dir.x + gz * dir.z) / d : 0;
          if (options.ahead !== undefined && ahead < options.ahead) continue;
          // L'abri vers lequel on va l'emporte, de préférence entre soi et ce qu'on regarde.
          const score = d - ahead * 1.6 + (f.nx * look.x + f.nz * look.z) * 1.3;
          if (score >= bestScore || !Cover.free(city, vehicles, at, source)) continue;
          if (d > 0.6 && city.colliders.raycast(p, at, 0.15) !== Infinity) continue;
          bestScore = score;
          best = c;
        }
      }
    };
    const { skip } = options;
    for (const v of vehicles) {
      if (v === skip?.source || Math.hypot(v.x - p.x, v.z - p.z) > reach + 3.5) continue;
      if (Math.hypot(v.velocity.x, v.velocity.z) < 0.4 && v.fire === null) consider(v);
    }
    // Copie préalable : la recherche d'une place libre interroge le même index.
    const near: Obb[] = [];
    city.colliders.query(p.x - reach, p.z - reach, p.x + reach, p.z + reach, (o) => near.push(o));
    for (const o of near) if (o !== skip?.source && o.height >= 0.7) consider(o);
    return best;
  }

  /** Prolongement de l'abri au-delà de son bord : façade voisine ou pan coupé. */
  next(city: City, vehicles: readonly Vehicle[], side: number): Cover | null {
    const f = this.face;
    const p = this.at(side * (f.half + 0.45), COVER_GAP);
    const c = Cover.find(city, vehicles, p, { x: -f.nx, z: -f.nz }, 1.1, { skip: this });
    if (!c || c.low !== this.low) return null;
    const g = c.face;
    if (g.nx * f.nx + g.nz * f.nz < 0.6) return null;
    c.side = side;
    return c;
  }

  private static free(city: City, vehicles: readonly Vehicle[], at: Vec2, source: Source): boolean {
    if (city.colliders.overlaps(at.x, at.z, BODY)) return false;
    return !vehicles.some((v) => v !== source && Math.hypot(v.x - at.x, v.z - at.z) < 5 && circleVsObb(at.x, at.z, BODY, v.box) !== null);
  }
}
