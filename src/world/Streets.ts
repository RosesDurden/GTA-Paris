import { Color, Group, Mesh, MeshStandardMaterial } from 'three';
import { CityLayout, DIRS, SIDEWALK_HEIGHT, SIDEWALK_WIDTH, type Road } from './CityLayout';
import { MeshBuilder } from './MeshBuilder';
import { asphaltTexture, cobbleTexture, grassTexture } from './textures';

/** Distance entre le bord du carrefour et la ligne d'arrêt (le passage piéton est entre les deux). */
export const STOP_LINE = 5.2;
const PAINT = new Color('#e8e4d8');
const CURB = new Color('#b9b5ab');
const GRAVEL = new Color('#dcc79d');

/** Chaussées, trottoirs pavés, bordures, passages piétons et marquages. */
export function buildStreets(layout: CityLayout): Group {
  const group = new Group();
  group.name = 'rues';
  const asphalt = new MeshBuilder();
  const cobbles = new MeshBuilder();
  const paving = new MeshBuilder();
  const curbs = new MeshBuilder();
  const paint = new MeshBuilder();
  const grass = new MeshBuilder();

  const flat = (mb: MeshBuilder, x0: number, x1: number, z0: number, z1: number, y: number, scale: number, color?: Color): void =>
    mb.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [x0 * scale, -z1 * scale, x1 * scale, -z0 * scale], color);

  const { bounds } = layout;
  const inner = {
    x0: bounds.x0 + SIDEWALK_WIDTH,
    x1: bounds.x1 - SIDEWALK_WIDTH,
    z0: bounds.z0 + SIDEWALK_WIDTH,
    z1: bounds.z1 - SIDEWALK_WIDTH,
  };

  // Chaussées : pavés dans les petites rues, bitume sur les boulevards et aux carrefours.
  for (let i = 0; i < layout.cols; i++) {
    for (let j = 0; j < layout.rows; j++) {
      const v = layout.v(i);
      const h = layout.h(j);
      flat(asphalt, v.pos - v.half, v.pos + v.half, h.pos - h.half, h.pos + h.half, 0, 1 / 9);
      if (i < layout.cols - 1) {
        const next = layout.v(i + 1);
        flat(h.boulevard ? asphalt : cobbles, v.pos + v.half, next.pos - next.half, h.pos - h.half, h.pos + h.half, 0, h.boulevard ? 1 / 9 : 1 / 2.6);
      }
      if (j < layout.rows - 1) {
        const next = layout.h(j + 1);
        flat(v.boulevard ? asphalt : cobbles, v.pos - v.half, v.pos + v.half, h.pos + h.half, next.pos - next.half, 0, v.boulevard ? 1 / 9 : 1 / 2.6);
      }
    }
  }

  // Trottoirs : dessus pavé, bordure de granit.
  const H = SIDEWALK_HEIGHT;
  const curbBox = (x0: number, x1: number, z0: number, z1: number): void => {
    const t = 0.3;
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    curbs.box(cx, H / 2, z0 + t / 2, x1 - x0, H + 0.012, t, 0, CURB);
    curbs.box(cx, H / 2, z1 - t / 2, x1 - x0, H + 0.012, t, 0, CURB);
    curbs.box(x0 + t / 2, H / 2, cz, t, H + 0.012, z1 - z0 - 2 * t, 0, CURB);
    curbs.box(x1 - t / 2, H / 2, cz, t, H + 0.012, z1 - z0 - 2 * t, 0, CURB);
  };
  for (const b of layout.blocks) {
    curbBox(b.x0, b.x1, b.z0, b.z1);
    if (b.kind === 'jardin') {
      const s = SIDEWALK_WIDTH;
      flat(paving, b.x0, b.x1, b.z0, b.z1, H - 0.004, 1 / 2.4);
      // Allées sablées en croix et quatre pelouses.
      flat(paving, b.x0 + s, b.x1 - s, b.z0 + s, b.z1 - s, H + 0.004, 1 / 3, GRAVEL);
      const cx = (b.x0 + b.x1) / 2;
      const cz = (b.z0 + b.z1) / 2;
      for (const [gx0, gx1] of [
        [b.x0 + s + 3, cx - 6],
        [cx + 6, b.x1 - s - 3],
      ] as const)
        for (const [gz0, gz1] of [
          [b.z0 + s + 3, cz - 6],
          [cz + 6, b.z1 - s - 3],
        ] as const)
          flat(grass, gx0, gx1, gz0, gz1, H + 0.05, 1 / 5);
    } else {
      flat(paving, b.x0, b.x1, b.z0, b.z1, H, 1 / 2.4);
    }
  }
  // Trottoirs périphériques.
  const strips: [number, number, number, number][] = [
    [bounds.x0, bounds.x1, bounds.z0, inner.z0],
    [bounds.x0, bounds.x1, inner.z1, bounds.z1],
    [bounds.x0, inner.x0, inner.z0, inner.z1],
    [inner.x1, bounds.x1, inner.z0, inner.z1],
  ];
  for (const [x0, x1, z0, z1] of strips) flat(paving, x0, x1, z0, z1, H, 1 / 2.4);
  const midX = (inner.x0 + inner.x1) / 2;
  const midZ = (inner.z0 + inner.z1) / 2;
  curbs.box(midX, H / 2, inner.z0 - 0.15, inner.x1 - inner.x0, H + 0.012, 0.3, 0, CURB);
  curbs.box(midX, H / 2, inner.z1 + 0.15, inner.x1 - inner.x0, H + 0.012, 0.3, 0, CURB);
  curbs.box(inner.x0 - 0.15, H / 2, midZ, 0.3, H + 0.012, inner.z1 - inner.z0, 0, CURB);
  curbs.box(inner.x1 + 0.15, H / 2, midZ, 0.3, H + 0.012, inner.z1 - inner.z0, 0, CURB);

  // Marquages, décrits dans le repère d'une rue : `s` le long de l'axe, `l` en travers.
  const Y = 0.016;
  const mark = (road: Road, s0: number, s1: number, l0: number, l1: number): void => {
    if (road.axis === 'x') flat(paint, s0, s1, road.pos + l0, road.pos + l1, Y, 1, PAINT);
    else flat(paint, road.pos + l0, road.pos + l1, s0, s1, Y, 1, PAINT);
  };
  for (let i = 0; i < layout.cols; i++) {
    for (let j = 0; j < layout.rows; j++) {
      for (const d of DIRS) {
        if (!layout.hasNode(i + d.di, j + d.dj)) continue;
        const road = layout.roadFor(i, j, d);
        const sign = d.di + d.dj;
        const center = d.di ? layout.v(i).pos : layout.h(j).pos;
        const edge = center + sign * layout.crossHalf(i, j, d);
        const span = (a: number, b: number): [number, number] => [Math.min(edge + sign * a, edge + sign * b), Math.max(edge + sign * a, edge + sign * b)];
        // Passage piéton : bandes parallèles à la circulation.
        const [z0, z1] = span(0.9, 4.1);
        for (let l = -road.half + 0.5; l < road.half - 0.4; l += 1) mark(road, z0, z1, l, l + 0.5);
        // Ligne d'arrêt sur les voies entrantes (à gauche du sens sortant).
        const [a0, a1] = span(STOP_LINE, STOP_LINE + 0.35);
        // Décalage « droite » pour une voiture arrivant au carrefour (direction -d).
        const side = d.di ? -d.di : d.dj;
        mark(road, a0, a1, side > 0 ? 0.1 : -road.half + 0.2, side > 0 ? road.half - 0.2 : -0.1);
        // Ligne axiale et séparations de voies : chaque tronçon n'est tracé qu'une fois.
        if (sign < 0) continue;
        const far = d.di ? layout.v(i + 1) : layout.h(j + 1);
        const s0 = edge + STOP_LINE + 1;
        const s1 = far.pos - far.half - STOP_LINE - 1;
        if (road.boulevard) {
          mark(road, s0, s1, -0.16, -0.06);
          mark(road, s0, s1, 0.06, 0.16);
        }
        for (let s = s0; s < s1 - 2.5; s += 6) {
          if (road.boulevard) {
            mark(road, s, s + 2.5, 4.05, 4.17);
            mark(road, s, s + 2.5, -4.17, -4.05);
          }
          // File de stationnement.
          for (const k of [-1, 1]) {
            const l = k * (road.parking - 1.15);
            mark(road, s, s + 0.9, Math.min(l, l + k * 0.08), Math.max(l, l + k * 0.08));
          }
        }
      }
    }
  }

  const street = cobbleTexture([132, 124, 114], 64, 3);
  const side = cobbleTexture([182, 172, 156], 128, 8);
  const add = (mb: MeshBuilder, material: MeshStandardMaterial): void => {
    if (mb.empty) return;
    const mesh = new Mesh(mb.build(), material);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  };
  add(asphalt, new MeshStandardMaterial({ map: asphaltTexture(), roughness: 0.82 }));
  add(cobbles, new MeshStandardMaterial({ map: street.map, bumpMap: street.bump, bumpScale: 1.6, roughness: 0.72 }));
  add(paving, new MeshStandardMaterial({ map: side.map, bumpMap: side.bump, bumpScale: 0.8, roughness: 0.86, vertexColors: true }));
  add(curbs, new MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
  add(grass, new MeshStandardMaterial({ map: grassTexture(), roughness: 1 }));
  add(
    paint,
    new MeshStandardMaterial({ vertexColors: true, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  );
  return group;
}
