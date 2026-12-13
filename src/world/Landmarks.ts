import { Color, Group, Mesh, MeshStandardMaterial, PlaneGeometry, type Texture } from 'three';
import { Rng, lerp } from '../core/math';
import { makeObb, type StaticColliders } from '../physics/Colliders';
import { RIVER_WIDTH, SIDEWALK_HEIGHT, type CityLayout } from './CityLayout';
import { MeshBuilder, type V3 } from './MeshBuilder';
import { waterBump, zincTexture } from './textures';

const IRON = new Color('#6d5240');
const STONE = new Color('#cdbfa4');
const STONE_DARK = new Color('#a3957c');

/** Demi-largeur extérieure de la tour selon l'altitude (profil exponentiel évasé). */
const towerHalf = (y: number): number => 4 + 52 * Math.exp(-y / 62) * (1 - y / 420);

/** Tour de fer stylisée : quatre piliers en treillis qui fusionnent au-dessus du deuxième étage. */
function towerGeometry(): MeshBuilder {
  const mb = new MeshBuilder();
  const merged = 118;
  const summit = 270;
  // Piliers.
  const steps = 15;
  const corners = (y: number, sx: number, sz: number): V3[] => {
    const outer = towerHalf(y);
    const thickness = lerp(22, 12.5, y / merged);
    const innerEdge = Math.max(0.3, outer - thickness);
    return [
      [sx * outer, y, sz * outer],
      [sx * innerEdge, y, sz * outer],
      [sx * innerEdge, y, sz * innerEdge],
      [sx * outer, y, sz * innerEdge],
    ];
  };
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (let s = 0; s < steps; s++) {
        const lo = corners((merged * s) / steps, sx, sz);
        const hi = corners((merged * (s + 1)) / steps, sx, sz);
        for (let k = 0; k < 4; k++) {
          const n = (k + 1) % 4;
          mb.beam(lo[k] as V3, hi[k] as V3, 1.9, IRON);
          mb.beam(lo[k] as V3, hi[n] as V3, 0.8, IRON);
          mb.beam(lo[n] as V3, hi[k] as V3, 0.8, IRON);
          mb.beam(hi[k] as V3, hi[n] as V3, 0.9, IRON);
        }
      }
    }
  }
  // Fût supérieur.
  const upper = 20;
  const ring = (y: number): V3[] => {
    const h = towerHalf(y);
    return [
      [h, y, h],
      [-h, y, h],
      [-h, y, -h],
      [h, y, -h],
    ];
  };
  for (let s = 0; s < upper; s++) {
    const a = ring(lerp(merged, summit, s / upper));
    const b = ring(lerp(merged, summit, (s + 1) / upper));
    for (let k = 0; k < 4; k++) {
      const n = (k + 1) % 4;
      mb.beam(a[k] as V3, b[k] as V3, 1.5, IRON);
      mb.beam(a[k] as V3, b[n] as V3, 0.7, IRON);
      mb.beam(a[n] as V3, b[k] as V3, 0.7, IRON);
      mb.beam(b[k] as V3, b[n] as V3, 0.7, IRON);
    }
  }
  // Plateformes.
  for (const [y, extra, h] of [
    [57, 3.5, 5],
    [merged, 3, 4],
    [summit, 3.5, 5],
  ] as const) {
    const half = towerHalf(y) + extra;
    for (const s of [-1, 1]) {
      mb.box(0, y, s * (half - 2), half * 2, h, 4, 0, IRON);
      mb.box(s * (half - 2), y, 0, 4, h, half * 2, 0, IRON);
    }
    if (y > 100) mb.box(0, y, 0, half * 1.8, h * 0.6, half * 1.8, 0, IRON);
  }
  // Grandes arches décoratives sous le premier étage.
  const arcHalf = towerHalf(20) - 18;
  for (const s of [-1, 1]) {
    const o = towerHalf(40) - 1;
    for (let k = 0; k < 18; k++) {
      const a0 = (Math.PI * k) / 18;
      const a1 = (Math.PI * (k + 1)) / 18;
      const p = (a: number, r: number): [number, number] => [Math.cos(a) * arcHalf * r, 20 + Math.sin(a) * 33 * r];
      for (const r of [1, 1.08]) {
        const [x0, y0] = p(a0, r);
        const [x1, y1] = p(a1, r);
        mb.beam([x0, y0, s * o], [x1, y1, s * o], 1.1, IRON);
        mb.beam([s * o, y0, x0], [s * o, y1, x1], 1.1, IRON);
      }
      const [xa, ya] = p(a0, 1);
      const [xb, yb] = p(a1, 1.08);
      mb.beam([xa, ya, s * o], [xb, yb, s * o], 0.6, IRON);
      mb.beam([s * o, ya, xa], [s * o, yb, xb], 0.6, IRON);
    }
  }
  // Lanternon et antenne.
  mb.box(0, summit + 7, 0, 6, 9, 6, 0, IRON);
  mb.beam([0, summit + 11, 0], [0, summit + 34, 0], 1.6, IRON);
  // Socles en pierre.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) mb.box(sx * (towerHalf(0) - 11), 0, sz * (towerHalf(0) - 11), 28, 6, 28, 0, STONE);
  return mb;
}

/** Tout ce qui ferme l'horizon ouest : quai, Seine, rive opposée, pont et tour. */
export class Landmarks {
  readonly group = new Group();
  private readonly water: Texture;

  constructor(layout: CityLayout, colliders: StaticColliders) {
    const { bounds } = layout;
    const bank = bounds.x0;
    const far = bank - RIVER_WIDTH;
    const zSpan = bounds.z1 - bounds.z0 + 600;
    const waterY = -4.5;

    const stone = new MeshBuilder();
    // Parapet et mur de quai, interrompus au droit du pont.
    const bridgeHalf = 13;
    for (const s of [-1, 1]) {
      const edge = s < 0 ? bounds.z0 - 20 : bounds.z1 + 20;
      const a = s * bridgeHalf;
      const mid = (a + edge) / 2;
      const len = Math.abs(edge - a);
      stone.box(bank - 0.25, 0.55, mid, 0.5, 1, len, 0, STONE);
      stone.box(bank - 0.25, 1.1, mid, 0.7, 0.14, len, 0, STONE_DARK);
      colliders.add(makeObb(bank - 0.5, mid, 0.5, len / 2, 0, 1.2, false));
    }
    stone.box(bank - 0.6, -2.5, 0, 1, 5.2, zSpan, 0, STONE_DARK);
    stone.box(far + 0.6, -2, 0, 1, 6, zSpan, 0, STONE_DARK);
    stone.box(far, 1.4, 0, 0.6, 1, zSpan, 0, STONE);

    // Pont de pierre vers la tour, fermé par des barrières de chantier.
    const spans = 4;
    const deck = RIVER_WIDTH;
    stone.box(bank - deck / 2, -0.35, 0, deck + 4, 1, bridgeHalf * 2, 0, STONE);
    for (const s of [-1, 1]) {
      stone.box(bank - deck / 2, 0.75, s * (bridgeHalf - 0.3), deck, 1.2, 0.6, 0, STONE);
      colliders.add(makeObb(bank - deck / 2, s * (bridgeHalf - 0.3), deck / 2, 0.4, 0, 1.4, false));
      for (let k = 0; k < spans; k++) {
        for (let a = 0; a < 10; a++) {
          const w = deck / spans;
          const t0 = a / 10;
          const t1 = (a + 1) / 10;
          const x0 = bank - (k + t0) * w;
          const x1 = bank - (k + t1) * w;
          const arch = (t: number): number => waterY + 3.6 * Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2));
          const z = s * (bridgeHalf - 0.4);
          const lo: [V3, V3] = [
            [x1, arch(t1), z],
            [x0, arch(t0), z],
          ];
          const hi: [V3, V3] = [
            [x0, -0.6, z],
            [x1, -0.6, z],
          ];
          if (s > 0) stone.quad(lo[0], lo[1], hi[0], hi[1], undefined, STONE);
          else stone.quad(lo[1], lo[0], hi[1], hi[0], undefined, STONE);
        }
      }
    }
    for (let k = 1; k < spans; k++) stone.box(bank - (k * deck) / spans, -3, 0, 3.2, 5, bridgeHalf * 2 + 4, 0, STONE_DARK);
    const red = new Color('#c23a2a');
    const white = new Color('#f2efe6');
    for (let k = 0; k < 12; k++) stone.box(bank - 3, 0.75, -bridgeHalf + 1.6 + k * 2.08, 0.16, 0.55, 2.08, 0, k % 2 ? white : red);
    for (let k = 0; k < 5; k++) stone.box(bank - 3, 0.4, -11 + k * 5.5, 0.5, 0.9, 0.14, 0, red);
    colliders.add(makeObb(bank - 3.2, 0, 0.5, bridgeHalf, 0, 1.2, false));

    // Rive opposée : alignement d'immeubles simplifiés, ouvert dans l'axe de la tour.
    const rng = new Rng(64);
    const roof = new MeshBuilder();
    const facade = new MeshBuilder();
    const windows = new Color('#5b5348');
    for (let z = -zSpan / 2; z < zSpan / 2; z += 24) {
      if (Math.abs(z + 12) < 74) continue;
      const h = rng.range(18, 23);
      const tone = new Color('#e8d8b8').multiplyScalar(rng.range(0.82, 1));
      const x = far - 26;
      facade.box(x, h / 2 + 1, z + 12, 18, h, 24, 0, tone);
      roof.box(x, h + 3, z + 12, 14.5, 4.4, 23.6, 0);
      for (let f = 0; f < 5; f++)
        for (let b = 0; b < 8; b++) facade.box(x + 9.02, 5.6 + f * 3.1, z + 1.6 + b * 2.95, 0.08, 1.9, 1.1, 0, windows);
    }
    // Jardins de l'autre rive.
    const lawn = new MeshBuilder();
    lawn.box(far - 400, 0.4, 0, 800, 1.2, zSpan, 0, new Color('#8d9455'));
    lawn.box(far - 150, 0.6, 0, 300, 1.2, 60, 0, new Color('#c9b689'));
    const hedge = new Color('#6f7a35');
    for (let x = 0; x < 11; x++) {
      for (const s of [-1, 1]) {
        lawn.box(far - 14 - x * 16, 5, s * 38, 13, 8, 9, 0, hedge);
        lawn.box(far - 14 - x * 16, 4.2, s * 52, 13, 7, 9, 0, hedge);
      }
    }

    const painted = new MeshStandardMaterial({ vertexColors: true, roughness: 0.88 });
    for (const mb of [stone, facade, lawn]) {
      const mesh = new Mesh(mb.build(), painted);
      mesh.receiveShadow = true;
      mesh.castShadow = mb === stone;
      this.group.add(mesh);
    }
    this.group.add(new Mesh(roof.build(), new MeshStandardMaterial({ map: zincTexture(), roughness: 0.5, metalness: 0.3 })));

    const tower = new Mesh(towerGeometry().build(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.2 }));
    tower.position.set(far - 250, 1, 0);
    tower.scale.setScalar(0.92);
    this.group.add(tower);

    this.water = waterBump();
    this.water.repeat.set(9, 90);
    const river = new Mesh(
      new PlaneGeometry(RIVER_WIDTH, zSpan).rotateX(-Math.PI / 2),
      new MeshStandardMaterial({ color: '#39514e', roughness: 0.16, metalness: 0.25, bumpMap: this.water, bumpScale: 5 }),
    );
    river.position.set(bank - RIVER_WIDTH / 2, waterY, 0);
    this.group.add(river);

    // Sol lointain sous les rangées périphériques.
    const ground = new Mesh(new PlaneGeometry(1600, 2400).rotateX(-Math.PI / 2), new MeshStandardMaterial({ color: '#a89a80', roughness: 1 }));
    ground.position.set(bank + 800, -0.3 + SIDEWALK_HEIGHT / 2, 0);
    this.group.add(ground);
  }

  update(dt: number): void {
    this.water.offset.y += dt * 0.12;
    this.water.offset.x += dt * 0.01;
  }
}
