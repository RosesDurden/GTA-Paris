import { CanvasTexture, ClampToEdgeWrapping, NoColorSpace, RepeatWrapping, SRGBColorSpace, type Texture } from 'three';
import { Rng } from '../core/math';

/** Toutes les textures du jeu sont dessinées ici, dans des canvas HTML5 : aucun fichier image. */

type Ctx = CanvasRenderingContext2D;

export function canvas(w: number, h: number): Ctx {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D indisponible');
  return ctx;
}

export function toTexture(ctx: Ctx, opts: { color?: boolean; repeat?: boolean } = {}): Texture {
  const t = new CanvasTexture(ctx.canvas);
  t.colorSpace = opts.color === false ? NoColorSpace : SRGBColorSpace;
  t.wrapS = t.wrapT = opts.repeat === false ? ClampToEdgeWrapping : RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

function speckle(ctx: Ctx, rng: Rng, count: number, alpha: number, size = 2): void {
  const { width, height } = ctx.canvas;
  for (let k = 0; k < count; k++) {
    ctx.fillStyle = rng.chance(0.5) ? `rgba(0,0,0,${alpha * rng.next()})` : `rgba(255,255,255,${alpha * rng.next()})`;
    ctx.fillRect(rng.next() * width, rng.next() * height, rng.range(1, size), rng.range(1, size));
  }
}

const gray = (v: number): string => `rgb(${Math.round(v)},${Math.round(v)},${Math.round(v)})`;

export interface FacadeMaps {
  map: Texture;
  emissive: Texture;
  roughness: Texture;
  bump: Texture;
}

export const FACADE_BAYS = 4;
export const FACADE_FLOORS = 5;

/** Étages 1 à 5 d'un immeuble en pierre de taille, 4 travées de large, raccordables horizontalement. */
export function facadeTexture(seed: number, shutters: boolean): FacadeMaps {
  const S = 1024;
  const rng = new Rng(seed);
  const map = canvas(S, S);
  const emi = canvas(S, S);
  const rough = canvas(S, S);
  const bump = canvas(S, S);

  map.fillStyle = '#efe3cb';
  map.fillRect(0, 0, S, S);
  emi.fillStyle = '#000';
  emi.fillRect(0, 0, S, S);
  rough.fillStyle = gray(225);
  rough.fillRect(0, 0, S, S);
  bump.fillStyle = gray(150);
  bump.fillRect(0, 0, S, S);

  // Assises de pierre à joints croisés.
  const course = S / (FACADE_FLOORS * 6);
  for (let r = 0; r * course < S; r++) {
    const y = r * course;
    const shift = r % 2 ? 32 : 0;
    for (let x = -shift; x < S; x += 64) {
      map.fillStyle = `rgba(${rng.chance(0.5) ? '120,90,50' : '255,250,235'},${rng.range(0, 0.1)})`;
      map.fillRect(x, y, 64, course);
      map.fillStyle = 'rgba(110,85,55,.28)';
      map.fillRect(x, y, 1.5, course);
      bump.fillStyle = gray(110);
      bump.fillRect(x, y, 2, course);
    }
    map.fillRect(0, y, S, 1.5);
    bump.fillRect(0, y, S, 2);
  }
  speckle(map, rng, 9000, 0.05);

  const bw = S / FACADE_BAYS;
  const fh = S / FACADE_FLOORS;
  for (let f = 0; f < FACADE_FLOORS; f++) {
    const top = f * fh; // f = 0 : 5e étage
    // Bandeau mouluré entre les étages.
    map.fillStyle = '#f7eed9';
    map.fillRect(0, top + fh - 13, S, 10);
    map.fillStyle = 'rgba(80,60,35,.45)';
    map.fillRect(0, top + fh - 3, S, 3);
    bump.fillStyle = gray(215);
    bump.fillRect(0, top + fh - 13, S, 10);

    for (let b = 0; b < FACADE_BAYS; b++) {
      const w = 92;
      const h = f === 0 ? 142 : 156;
      const x = b * bw + (bw - w) / 2;
      const y = top + fh - h - 14;
      // Encadrement.
      map.fillStyle = '#f8f0dd';
      map.fillRect(x - 15, y - 15, w + 30, h + 15);
      map.fillStyle = 'rgba(90,65,40,.35)';
      map.fillRect(x - 15, y - 15, 2, h + 15);
      map.fillRect(x + w + 13, y - 15, 3, h + 15);
      bump.fillStyle = gray(205);
      bump.fillRect(x - 15, y - 15, w + 30, h + 15);
      // Corniche ou fronton au-dessus de la baie.
      map.fillStyle = '#fbf4e4';
      bump.fillStyle = gray(245);
      if (f === 3) {
        for (const c of [map, bump]) {
          c.beginPath();
          c.moveTo(x - 22, y - 14);
          c.lineTo(x + w / 2, y - 33);
          c.lineTo(x + w + 22, y - 14);
          c.fill();
        }
      } else {
        map.fillRect(x - 21, y - 21, w + 42, 8);
        bump.fillRect(x - 21, y - 21, w + 42, 8);
      }
      map.fillStyle = 'rgba(80,60,35,.5)';
      map.fillRect(x - 21, y - 13, w + 42, 3);

      // Baie vitrée.
      const lit = rng.chance(0.2);
      const glass = map.createLinearGradient(0, y, 0, y + h);
      if (lit) {
        glass.addColorStop(0, '#d9a657');
        glass.addColorStop(1, '#8a5a2a');
      } else {
        glass.addColorStop(0, '#5d6f80');
        glass.addColorStop(0.5, '#33414d');
        glass.addColorStop(1, '#1d262e');
      }
      map.fillStyle = glass;
      map.fillRect(x, y, w, h);
      rough.fillStyle = gray(45);
      rough.fillRect(x, y, w, h);
      bump.fillStyle = gray(25);
      bump.fillRect(x, y, w, h);
      if (lit) {
        const e = emi.createLinearGradient(0, y, 0, y + h);
        e.addColorStop(0, '#ffb45a');
        e.addColorStop(1, '#7a4312');
        emi.fillStyle = e;
        emi.fillRect(x, y, w, h);
      }
      // Rideaux.
      if (rng.chance(0.75)) {
        map.fillStyle = `rgba(240,232,215,${lit ? 0.35 : 0.5})`;
        for (const side of [0, 1]) {
          const ex = side ? x + w : x;
          const dir = side ? -1 : 1;
          map.beginPath();
          map.moveTo(ex, y);
          map.lineTo(ex + dir * w * 0.48, y);
          map.quadraticCurveTo(ex + dir * w * 0.3, y + h * 0.5, ex + dir * w * 0.14, y + h);
          map.lineTo(ex, y + h);
          map.fill();
        }
      }
      // Menuiseries.
      map.fillStyle = '#f4efe4';
      emi.fillStyle = '#000';
      for (const c of [map, emi]) {
        c.fillRect(x, y, w, 6);
        c.fillRect(x, y, 6, h);
        c.fillRect(x + w - 6, y, 6, h);
        c.fillRect(x + w / 2 - 5, y, 10, h);
        for (const t of [0.27, 0.6]) c.fillRect(x, y + h * t, w, 4);
      }
      // Persiennes.
      if (shutters && f > 0) {
        const tone = rng.pick(['#8c9aa0', '#a5a79b', '#c9c5b6']);
        for (const sx of [x - 45, x + w + 5]) {
          map.fillStyle = tone;
          map.fillRect(sx, y, 40, h);
          map.fillStyle = 'rgba(30,35,40,.35)';
          for (let sy = y + 5; sy < y + h - 4; sy += 6) map.fillRect(sx + 4, sy, 32, 2);
          bump.fillStyle = gray(225);
          bump.fillRect(sx, y, 40, h);
        }
      }
      // Garde-corps des étages sans balcon filant (1er, 3e, 4e).
      if (f === 1 || f === 2 || f === 4) {
        const gy = y + h - 50;
        map.strokeStyle = '#17181a';
        map.lineWidth = 3;
        map.strokeRect(x - 5, gy, w + 10, 48);
        map.lineWidth = 2;
        for (let gx = x; gx <= x + w; gx += 11.5) {
          map.beginPath();
          map.moveTo(gx, gy);
          map.lineTo(gx, gy + 48);
          map.stroke();
        }
        map.beginPath();
        for (let gx = x + 12; gx < x + w; gx += 23) {
          map.moveTo(gx + 8, gy + 24);
          map.arc(gx, gy + 24, 8, 0, 7);
        }
        map.stroke();
      }
      // Coulures sous les appuis.
      const stain = map.createLinearGradient(0, y + h, 0, y + h + 40);
      stain.addColorStop(0, 'rgba(70,55,35,.22)');
      stain.addColorStop(1, 'rgba(70,55,35,0)');
      map.fillStyle = stain;
      map.fillRect(x, y + h, w, 40);
    }
  }
  return {
    map: toTexture(map),
    emissive: toTexture(emi),
    roughness: toTexture(rough, { color: false }),
    bump: toTexture(bump, { color: false }),
  };
}

export interface ShopInfo {
  sign: string;
  sub: string;
  wood: string;
  letters: string;
  awning: string | null;
  cafe: boolean;
  goods: 'pain' | 'verres' | 'livres' | 'fleurs' | 'croix' | 'boites' | 'fromages' | 'cadres';
}

export const SHOPS: readonly ShopInfo[] = [
  { sign: 'BOULANGERIE', sub: 'Au Four Doré', wood: '#6b3a1e', letters: '#f5d48a', awning: '#b5652b', cafe: false, goods: 'pain' },
  { sign: 'CAFÉ DU ZINC', sub: 'Bières · Vins · Limonades', wood: '#7c1f22', letters: '#fbe7b2', awning: '#9c2226', cafe: true, goods: 'verres' },
  { sign: 'LIBRAIRIE', sub: 'La Page Cornée', wood: '#1f4a3a', letters: '#f0e2b6', awning: null, cafe: false, goods: 'livres' },
  { sign: 'BRASSERIE', sub: 'L’Ardoise', wood: '#1d3247', letters: '#f0cd7c', awning: '#1f3d5c', cafe: true, goods: 'verres' },
  { sign: 'FLEURISTE', sub: 'Pivoine & Cie', wood: '#4f6b52', letters: '#fff3df', awning: '#5c7f5d', cafe: false, goods: 'fleurs' },
  { sign: 'PHARMACIE', sub: 'du Boulevard', wood: '#e6ebe6', letters: '#157a45', awning: null, cafe: false, goods: 'croix' },
  { sign: 'FROMAGERIE', sub: 'La Meule', wood: '#2f5a78', letters: '#ffe9a8', awning: '#d8b04c', cafe: false, goods: 'fromages' },
  { sign: 'BISTROT', sub: 'Chez Odette', wood: '#24352b', letters: '#f3d58d', awning: '#28493a', cafe: true, goods: 'verres' },
  { sign: 'CHOCOLATIER', sub: 'Noir & Praline', wood: '#3a241b', letters: '#e9c07a', awning: '#5b3626', cafe: false, goods: 'boites' },
  { sign: 'GALERIE', sub: 'Encadrements', wood: '#2b2b2e', letters: '#f2f0ea', awning: null, cafe: false, goods: 'cadres' },
  { sign: 'CAVE À VINS', sub: 'Le Goulot', wood: '#4a1730', letters: '#f1d9a0', awning: null, cafe: false, goods: 'verres' },
  { sign: 'PÂTISSERIE', sub: 'Mille & Une Feuilles', wood: '#cf9aa0', letters: '#5a2430', awning: '#dba4ab', cafe: false, goods: 'pain' },
  { sign: 'SALON DE THÉ', sub: 'La Théière Bleue', wood: '#39627a', letters: '#fdf3d8', awning: '#3f7490', cafe: true, goods: 'boites' },
  { sign: 'PRIMEUR', sub: 'Les Quatre Saisons', wood: '#3d6b2f', letters: '#fff0c0', awning: '#4b8238', cafe: false, goods: 'fleurs' },
];
export const DOOR_CELLS = [14, 15];
export const SHOP_GRID = 4;

function drawGoods(ctx: Ctx, rng: Rng, kind: ShopInfo['goods'], x: number, y: number, w: number, h: number): void {
  const shelves = 3;
  for (let s = 0; s < shelves; s++) {
    const sy = y + (h * (s + 1)) / shelves - 6;
    ctx.fillStyle = 'rgba(60,35,15,.85)';
    ctx.fillRect(x, sy, w, 5);
    for (let gx = x + 6; gx < x + w - 12; gx += rng.range(12, 20)) {
      switch (kind) {
        case 'pain':
          ctx.fillStyle = rng.pick(['#d9963f', '#b96f28', '#e8b566']);
          ctx.beginPath();
          ctx.ellipse(gx + 6, sy - 6, 9, 6, 0, 0, 7);
          ctx.fill();
          break;
        case 'verres':
          ctx.fillStyle = rng.pick(['#274a2b', '#5c1c24', '#b98a35', '#dcd6c2']);
          ctx.fillRect(gx, sy - 24, 8, 24);
          ctx.fillRect(gx + 2, sy - 33, 4, 10);
          break;
        case 'livres': {
          const bookHeight = rng.range(22, 34);
          ctx.fillStyle = rng.pick(['#9b3a2f', '#e0d4b5', '#2f5873', '#c79a3b', '#46603c']);
          ctx.fillRect(gx, sy - bookHeight, 10, bookHeight);
          break;
        }
        case 'fleurs':
          ctx.fillStyle = '#3f6a32';
          ctx.fillRect(gx + 2, sy - 18, 6, 18);
          ctx.fillStyle = rng.pick(['#e2557a', '#f1c64a', '#f5f0ea', '#b05cc0', '#e4703a']);
          ctx.beginPath();
          ctx.arc(gx + 5, sy - 22, 8, 0, 7);
          ctx.fill();
          break;
        case 'fromages':
          ctx.fillStyle = rng.pick(['#f0d27a', '#f6ecd0', '#e0a94c']);
          ctx.beginPath();
          ctx.ellipse(gx + 6, sy - 7, 10, 8, 0, 0, 7);
          ctx.fill();
          break;
        case 'cadres':
          ctx.fillStyle = '#c9a24c';
          ctx.fillRect(gx, sy - 32, 14, 28);
          ctx.fillStyle = rng.pick(['#466a84', '#8b4a3a', '#d4c8a8']);
          ctx.fillRect(gx + 3, sy - 29, 8, 22);
          break;
        default:
          ctx.fillStyle = rng.pick(['#e9e3d5', '#b03a3a', '#d1a64b', '#4d7a8c']);
          ctx.fillRect(gx, sy - 18, 13, 18);
      }
    }
  }
}

/** Atlas 4 × 4 des devantures du rez-de-chaussée : 14 commerces et 2 portes cochères. */
export function shopAtlas(): { map: Texture; emissive: Texture; roughness: Texture } {
  const C = 512;
  const S = C * SHOP_GRID;
  const rng = new Rng(77);
  const map = canvas(S, S);
  const emi = canvas(S, S);
  const rough = canvas(S, S);
  emi.fillStyle = '#000';
  emi.fillRect(0, 0, S, S);
  rough.fillStyle = gray(190);
  rough.fillRect(0, 0, S, S);

  const stone = (ox: number, oy: number): void => {
    map.fillStyle = '#e6d8bd';
    map.fillRect(ox, oy, C, C);
    for (let y = 0; y < C; y += 50) {
      map.fillStyle = 'rgba(90,70,45,.4)';
      map.fillRect(ox, oy + y, C, 4);
      map.fillStyle = 'rgba(255,250,235,.35)';
      map.fillRect(ox, oy + y + 4, C, 3);
    }
  };

  SHOPS.forEach((shop, k) => {
    const ox = (k % SHOP_GRID) * C;
    const oy = Math.floor(k / SHOP_GRID) * C;
    for (const c of [map, emi, rough]) {
      c.save();
      c.beginPath();
      c.rect(ox, oy, C, C);
      c.clip();
    }
    stone(ox, oy);
    // Devanture en bois peint.
    map.fillStyle = shop.wood;
    map.fillRect(ox + 14, oy + 60, C - 28, C - 60);
    map.fillStyle = 'rgba(255,255,255,.12)';
    map.fillRect(ox + 14, oy + 60, C - 28, 7);
    map.fillStyle = 'rgba(0,0,0,.3)';
    map.fillRect(ox + 14, oy + 158, C - 28, 8);
    // Enseigne.
    map.textAlign = 'center';
    map.textBaseline = 'middle';
    map.fillStyle = shop.letters;
    map.font = `700 ${shop.sign.length > 10 ? 50 : 58}px Georgia, 'Times New Roman', serif`;
    map.fillText(shop.sign, ox + C / 2, oy + 102, C - 60);
    map.font = `italic 24px Georgia, 'Times New Roman', serif`;
    map.fillText(shop.sub, ox + C / 2, oy + 141, C - 80);
    // Vitrines de part et d'autre de la porte.
    const windows: [number, number][] = [
      [34, 168],
      [C - 34 - 168, 168],
    ];
    for (const [wx, ww] of windows) {
      const g = map.createLinearGradient(0, oy + 180, 0, oy + 420);
      g.addColorStop(0, '#ffdf9c');
      g.addColorStop(1, '#a8713a');
      map.fillStyle = g;
      map.fillRect(ox + wx, oy + 180, ww, 240);
      const e = emi.createLinearGradient(0, oy + 180, 0, oy + 420);
      e.addColorStop(0, '#d99a4a');
      e.addColorStop(1, '#4a2a10');
      emi.fillStyle = e;
      emi.fillRect(ox + wx, oy + 180, ww, 240);
      rough.fillStyle = gray(50);
      rough.fillRect(ox + wx, oy + 180, ww, 240);
      drawGoods(map, rng, shop.goods, ox + wx + 4, oy + 200, ww - 8, 212);
      map.strokeStyle = shop.wood;
      map.lineWidth = 8;
      map.strokeRect(ox + wx, oy + 180, ww, 240);
      map.strokeStyle = 'rgba(255,255,255,.22)';
      map.lineWidth = 2;
      map.strokeRect(ox + wx + 3, oy + 183, ww - 6, 234);
      // Reflet diagonal.
      map.fillStyle = 'rgba(255,255,255,.1)';
      map.beginPath();
      map.moveTo(ox + wx + 20, oy + 420);
      map.lineTo(ox + wx + 80, oy + 180);
      map.lineTo(ox + wx + 120, oy + 180);
      map.lineTo(ox + wx + 60, oy + 420);
      map.fill();
      // Soubassement à panneaux.
      map.strokeStyle = 'rgba(0,0,0,.35)';
      map.lineWidth = 4;
      map.strokeRect(ox + wx + 10, oy + 436, ww - 20, 56);
    }
    // Porte.
    map.fillStyle = 'rgba(0,0,0,.35)';
    map.fillRect(ox + 212, oy + 176, 88, C - 176);
    map.fillStyle = '#e9b768';
    map.fillRect(ox + 222, oy + 190, 68, 220);
    emi.fillStyle = '#8a5520';
    emi.fillRect(ox + 222, oy + 190, 68, 220);
    map.fillStyle = shop.wood;
    map.fillRect(ox + 222, oy + 290, 68, 8);
    map.fillStyle = '#d8b25a';
    map.fillRect(ox + 280, oy + 340, 6, 34);
    if (shop.goods === 'croix') {
      for (const [c, color] of [
        [map, '#23c46a'],
        [emi, '#1fd06c'],
      ] as const) {
        c.fillStyle = color;
        c.fillRect(ox + 108, oy + 230, 22, 66);
        c.fillRect(ox + 86, oy + 252, 66, 22);
      }
    }
    for (const c of [map, emi, rough]) c.restore();
  });

  DOOR_CELLS.forEach((cell, k) => {
    const ox = (cell % SHOP_GRID) * C;
    const oy = Math.floor(cell / SHOP_GRID) * C;
    stone(ox, oy);
    map.fillStyle = '#f3e8d1';
    map.beginPath();
    map.roundRect(ox + 126, oy + 70, 260, C - 70, [130, 130, 0, 0]);
    map.fill();
    map.fillStyle = k ? '#27473a' : '#23364d';
    map.beginPath();
    map.roundRect(ox + 150, oy + 96, 212, C - 96, [106, 106, 0, 0]);
    map.fill();
    map.strokeStyle = 'rgba(0,0,0,.45)';
    map.lineWidth = 5;
    for (const [px, py, pw, ph] of [
      [166, 220, 82, 120],
      [264, 220, 82, 120],
      [166, 360, 82, 130],
      [264, 360, 82, 130],
    ] as const)
      map.strokeRect(ox + px, oy + py, pw, ph);
    map.fillStyle = 'rgba(0,0,0,.6)';
    map.fillRect(ox + 254, oy + 200, 4, C - 200);
    map.fillStyle = '#d9b45c';
    map.beginPath();
    map.arc(ox + 244, oy + 350, 6, 0, 7);
    map.arc(ox + 268, oy + 350, 6, 0, 7);
    map.fill();
    // Numéro de rue émaillé.
    map.fillStyle = '#1b3f86';
    map.fillRect(ox + 420, oy + 170, 52, 36);
    map.fillStyle = '#fff';
    map.font = '700 26px sans-serif';
    map.textAlign = 'center';
    map.textBaseline = 'middle';
    map.fillText(k ? '27' : '14', ox + 446, oy + 189);
  });
  speckle(map, rng, 12000, 0.05);
  return {
    map: toTexture(map, { repeat: false }),
    emissive: toTexture(emi, { repeat: false }),
    roughness: toTexture(rough, { color: false, repeat: false }),
  };
}

/** Zinc à joints debout. */
export function zincTexture(): Texture {
  const ctx = canvas(256, 256);
  const rng = new Rng(5);
  for (let x = 0; x < 256; x += 64) {
    const v = Math.round(rng.range(-8, 8));
    ctx.fillStyle = `rgb(${122 + v},${137 + v},${152 + v})`;
    ctx.fillRect(x, 0, 64, 256);
    for (let k = 0; k < 30; k++) {
      ctx.fillStyle = `rgba(${rng.chance(0.5) ? '200,215,225' : '60,72,86'},${rng.range(0.02, 0.1)})`;
      ctx.fillRect(x + rng.range(0, 60), rng.range(0, 200), rng.range(2, 18), rng.range(20, 120));
    }
    ctx.fillStyle = 'rgba(50,60,72,.75)';
    ctx.fillRect(x, 0, 3, 256);
    ctx.fillStyle = 'rgba(220,230,238,.55)';
    ctx.fillRect(x + 3, 0, 3, 256);
  }
  ctx.fillStyle = 'rgba(50,60,72,.4)';
  ctx.fillRect(0, 126, 256, 2);
  return toTexture(ctx);
}

/** Lucarne de toit. */
export function dormerTexture(): Texture {
  const ctx = canvas(128, 192);
  ctx.fillStyle = '#e9ddc6';
  ctx.fillRect(0, 0, 128, 192);
  ctx.fillStyle = '#2e3b47';
  ctx.fillRect(20, 34, 88, 150);
  ctx.fillStyle = 'rgba(200,215,230,.25)';
  ctx.fillRect(20, 34, 88, 50);
  ctx.fillStyle = '#f5f0e6';
  ctx.fillRect(20, 34, 88, 6);
  ctx.fillRect(60, 34, 8, 150);
  for (const y of [84, 134]) ctx.fillRect(20, y, 88, 5);
  ctx.fillRect(20, 34, 6, 150);
  ctx.fillRect(102, 34, 6, 150);
  ctx.fillStyle = 'rgba(80,60,40,.4)';
  ctx.fillRect(0, 26, 128, 4);
  return toTexture(ctx, { repeat: false });
}

/** Ferronnerie de balcon, transparente, 1 m de large. */
export function railTexture(): Texture {
  const ctx = canvas(256, 256);
  ctx.fillStyle = ctx.strokeStyle = '#111214';
  ctx.fillRect(0, 4, 256, 18);
  ctx.fillRect(0, 48, 256, 8);
  ctx.fillRect(0, 232, 256, 16);
  for (let x = 0; x < 256; x += 64) ctx.fillRect(x + 28, 48, 8, 190);
  ctx.lineWidth = 8;
  for (const cx of [0, 64, 128, 192, 256]) {
    ctx.beginPath();
    ctx.arc(cx, 100, 22, 0, 7);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(cx, 178, 15, 40, 0, 0, 7);
    ctx.stroke();
  }
  ctx.lineWidth = 5;
  for (let x = 0; x < 256; x += 32) {
    ctx.beginPath();
    ctx.arc(x + 16, 35, 9, 0, 7);
    ctx.stroke();
  }
  return toTexture(ctx);
}

export function asphaltTexture(): Texture {
  const ctx = canvas(512, 512);
  const rng = new Rng(9);
  ctx.fillStyle = '#6d6760';
  ctx.fillRect(0, 0, 512, 512);
  speckle(ctx, rng, 42000, 0.11, 3);
  for (let k = 0; k < 7; k++) {
    ctx.fillStyle = `rgba(30,30,34,${rng.range(0.06, 0.14)})`;
    ctx.beginPath();
    ctx.ellipse(rng.range(90, 420), rng.range(90, 420), rng.range(20, 70), rng.range(15, 50), rng.range(0, 3), 0, 7);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(25,25,28,.4)';
  ctx.lineWidth = 1.5;
  for (let k = 0; k < 4; k++) {
    let x = rng.range(120, 390);
    let y = rng.range(60, 200);
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let s = 0; s < 8; s++) {
      x += rng.range(-14, 14);
      y += rng.range(8, 28);
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  return toTexture(ctx);
}

/** Pavés : rangs réguliers à joints décalés, raccordables sur les quatre bords. */
export function cobbleTexture(base: [number, number, number], cell: number, seed: number): { map: Texture; bump: Texture } {
  const S = 512;
  const ctx = canvas(S, S);
  const bump = canvas(S, S);
  const rng = new Rng(seed);
  const perRow = S / cell;
  ctx.fillStyle = `rgb(${base.map((c) => Math.round(c * 0.55)).join(',')})`;
  ctx.fillRect(0, 0, S, S);
  bump.fillStyle = gray(40);
  bump.fillRect(0, 0, S, S);
  const rows = S / (cell * 0.5);
  for (let r = 0; r < rows; r++) {
    const shift = r % 2 ? cell / 2 : 0;
    for (let c = -1; c <= perRow; c++) {
      // Même teinte aux deux bords pour un raccord invisible.
      const stone = new Rng(seed * 7919 + r * 131 + ((c + perRow) % perRow) * 17 + 1);
      const v = stone.range(-18, 18);
      const x = c * cell + shift + 2;
      const y = r * cell * 0.5 + 2;
      ctx.fillStyle = `rgb(${base.map((b) => Math.round(b + v)).join(',')})`;
      ctx.beginPath();
      ctx.roundRect(x, y, cell - 4, cell * 0.5 - 4, 5);
      ctx.fill();
      bump.fillStyle = gray(170 + stone.range(-25, 25));
      bump.beginPath();
      bump.roundRect(x, y, cell - 4, cell * 0.5 - 4, 6);
      bump.fill();
    }
  }
  speckle(ctx, rng, 9000, 0.09);
  return { map: toTexture(ctx), bump: toTexture(bump, { color: false }) };
}

export function grassTexture(): Texture {
  const ctx = canvas(256, 256);
  const rng = new Rng(31);
  ctx.fillStyle = '#5d7a35';
  ctx.fillRect(0, 0, 256, 256);
  for (let k = 0; k < 9000; k++) {
    ctx.fillStyle = rng.pick(['rgba(50,80,25,.35)', 'rgba(150,170,80,.28)', 'rgba(90,120,45,.35)']);
    ctx.fillRect(rng.next() * 256, rng.next() * 256, 1.5, rng.range(2, 6));
  }
  return toTexture(ctx);
}

/** Bouquet de feuilles de platane pour les cartes de feuillage. */
export function leavesTexture(): Texture {
  const ctx = canvas(256, 256);
  const rng = new Rng(12);
  for (let k = 0; k < 420; k++) {
    const a = rng.range(0, 7);
    const d = Math.sqrt(rng.next()) * 104;
    ctx.save();
    ctx.translate(128 + Math.cos(a) * d, 128 + Math.sin(a) * d);
    ctx.rotate(rng.range(0, 7));
    ctx.fillStyle = rng.pick(['#6f8a33', '#86993b', '#a3a043', '#5a7a2e', '#c0a245', '#7d9238']);
    ctx.beginPath();
    for (let p = 0; p < 10; p++) {
      const r = p % 2 ? 5.5 : 8.5;
      const t = (p / 10) * Math.PI * 2;
      ctx.lineTo(Math.cos(t) * r, Math.sin(t) * r);
    }
    ctx.fill();
    ctx.restore();
  }
  return toTexture(ctx, { repeat: false });
}

/** Affiches imaginaires de la colonne publicitaire. */
export function posterTexture(): Texture {
  const ctx = canvas(1024, 512);
  const posters: [string, string, string, string][] = [
    ['#c8452f', '#ffe7b8', 'LE GRAND', 'CARROUSEL'],
    ['#1d4d6b', '#f7d98b', 'BAL DES', 'TOITS'],
    ['#e0b23f', '#3a2416', 'CIRQUE', 'PAMPRE'],
    ['#2f5d3c', '#f4ecd6', 'OPÉRETTE', 'DU ZINC'],
  ];
  posters.forEach(([bg, fg, a, b], k) => {
    const x = k * 256;
    ctx.fillStyle = '#26382e';
    ctx.fillRect(x, 0, 256, 512);
    ctx.fillStyle = bg;
    ctx.fillRect(x + 14, 14, 228, 484);
    ctx.fillStyle = fg;
    ctx.beginPath();
    if (k % 2) {
      ctx.moveTo(x + 128, 70);
      ctx.lineTo(x + 210, 250);
      ctx.lineTo(x + 46, 250);
    } else {
      ctx.arc(x + 128, 165, 82, 0, 7);
    }
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.font = '700 38px Georgia, serif';
    ctx.fillText(a, x + 128, 340, 210);
    ctx.fillText(b, x + 128, 390, 210);
    ctx.font = 'italic 22px Georgia, serif';
    ctx.fillText('Tous les soirs à 20 h', x + 128, 450, 200);
  });
  return toTexture(ctx);
}

export function labelTexture(text: string, bg: string, fg: string, w = 256, h = 64): Texture {
  const ctx = canvas(w, h);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.round(h * 0.72)}px sans-serif`;
  ctx.fillText(text, w / 2, h * 0.54, w * 0.92);
  return toTexture(ctx, { repeat: false });
}

/** Plaque d'immatriculation au format européen, numéro fictif. */
export function plateTexture(): Texture {
  const ctx = canvas(256, 56);
  ctx.fillStyle = '#f4f4f0';
  ctx.fillRect(0, 0, 256, 56);
  ctx.fillStyle = '#1b46a0';
  ctx.fillRect(0, 0, 24, 56);
  ctx.fillRect(232, 0, 24, 56);
  ctx.fillStyle = '#111';
  ctx.font = '700 40px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('ZB-075-PV', 128, 30, 196);
  return toTexture(ctx, { repeat: false });
}

/** Vaguelettes utilisées en relief pour la Seine. */
export function waterBump(): Texture {
  const S = 256;
  const ctx = canvas(S, S);
  const img = ctx.createImageData(S, S);
  const waves = [
    [3, 1, 0.3],
    [-2, 4, 1.2],
    [5, -3, 2.1],
    [7, 6, 4.2],
    [-9, 4, 0.7],
    [4, 11, 3.3],
  ] as const;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let v = 0;
      for (const [fx, fy, p] of waves) v += Math.sin(((x * fx + y * fy) / S) * Math.PI * 2 + p);
      const o = (y * S + x) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = 128 + v * 20;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(ctx, { color: false });
}
