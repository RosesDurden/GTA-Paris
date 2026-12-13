import type { Vec2 } from '../core/math';
import type { City } from '../world/City';
import type { Block } from '../world/CityLayout';

const INSET = 3.4;

/**
 * Plateau de tournage posé sur un trottoir. Repère local : `a` vers la droite quand on regarde
 * la façade, `b` vers la façade. Les angles valent 0 face à la façade et 90 vers `a`.
 */
export class Stage {
  constructor(
    readonly x: number,
    readonly z: number,
    readonly yaw: number,
  ) {}

  at(a: number, b: number): Vec2 {
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    return { x: this.x - cos * a + sin * b, z: this.z + sin * a + cos * b };
  }

  heading(degrees: number): number {
    return this.yaw - (degrees * Math.PI) / 180;
  }

  /** Place de stationnement devant le plateau. */
  get curb(): Vec2 {
    return this.curbAt(0);
  }

  /** Place de stationnement décalée de `a` mètres. */
  curbAt(a: number): Vec2 {
    return this.at(a, -INSET - 1.35);
  }

  /** Côté 0 nord, 1 est, 2 sud, 3 ouest d'un îlot ; cherche un tronçon dégagé autour de `t`. */
  static on(city: City, b: Block, side: number, t: number): Stage {
    const length = side % 2 ? b.z1 - b.z0 : b.x1 - b.x0;
    const make = (s: number): Stage => {
      if (side === 0) return new Stage(b.x0 + s, b.z0 + INSET, 0);
      if (side === 1) return new Stage(b.x1 - INSET, b.z0 + s, -Math.PI / 2);
      if (side === 2) return new Stage(b.x0 + s, b.z1 - INSET, Math.PI);
      return new Stage(b.x0 + INSET, b.z0 + s, Math.PI / 2);
    };
    return Stage.clearest(city, make, t * length, 12, length - 12);
  }

  /** Plateau du quai, dos à la chaussée et face à la Seine. */
  static quay(city: City, z: number): Stage {
    const quay = city.layout.v(0);
    const { bounds } = city.layout;
    return Stage.clearest(city, (s) => new Stage(quay.pos - quay.half - INSET, s, -Math.PI / 2), z, bounds.z0 + 20, bounds.z1 - 20);
  }

  private static clearest(city: City, make: (s: number) => Stage, wanted: number, min: number, max: number): Stage {
    let best = make(wanted);
    let bestScore = Infinity;
    for (let k = 0; k < 50; k++) {
      const s = wanted + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.9;
      if (s < min || s > max) continue;
      const stage = make(s);
      const score = stage.clutter(city) * 4 + k * 0.1;
      if (score >= bestScore) continue;
      bestScore = score;
      best = stage;
    }
    return best;
  }

  /** Trottoir le plus proche d'un point, pour jouer une scène là où l'action s'est arrêtée. */
  static near(city: City, p: Vec2): Stage {
    if (p.x < city.layout.v(0).pos - 4) return Stage.quay(city, p.z);
    const gap = (b: Block): number => Math.hypot(Math.max(b.x0 - p.x, 0, p.x - b.x1), Math.max(b.z0 - p.z, 0, p.z - b.z1));
    const b = city.layout.blocks.reduce((m, o) => (gap(o) < gap(m) ? o : m));
    const sides = [p.z - b.z0, b.x1 - p.x, b.z1 - p.z, p.x - b.x0].map(Math.abs);
    const side = sides.indexOf(Math.min(...sides));
    const t = side % 2 ? (p.z - b.z0) / (b.z1 - b.z0) : (p.x - b.x0) / (b.x1 - b.x0);
    return Stage.on(city, b, side, Math.min(0.85, Math.max(0.15, t)));
  }

  /** Nombre de points encombrés dans la zone de jeu. */
  private clutter(city: City): number {
    let n = 0;
    for (let a = -4.5; a <= 4.5; a += 0.9) {
      for (const b of [-1.5, -0.4, 0.8, 1.7]) {
        const p = this.at(a, b);
        if (city.colliders.overlaps(p.x, p.z, 0.35)) n++;
        city.props.near(p.x, p.z, (o) => {
          if (Math.hypot(o.x - p.x, o.z - p.z) < o.radius + 0.35) n++;
        });
      }
    }
    return n;
  }
}
