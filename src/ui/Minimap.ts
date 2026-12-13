import type { Vec2 } from '../core/math';
import type { Vehicle } from '../entities/Vehicle';
import type { CityLayout } from '../world/CityLayout';
import { RIVER_WIDTH, SIDEWALK_WIDTH } from '../world/CityLayout';
import { canvas } from '../world/textures';

const SIZE = 208;
const MAP_SCALE = 2; // pixels par mètre sur le plan pré-dessiné
const MARGIN = 140;
const PINS: Record<string, [color: string, glyph: string]> = {
  livraison: ['#1779b8', 'L'],
  poursuite: ['#c5382b', 'P'],
  assaut: ['#8a35c4', 'A'],
  butin: ['#c9680f', 'B'],
};

export interface MinimapView {
  center: Vec2;
  /** Cap du joueur et orientation de la caméra (le haut de la carte). */
  yaw: number;
  cameraYaw: number;
  speed: number;
  vehicles: readonly Vehicle[];
  ownVehicle: Vehicle | null;
  offers: readonly { x: number; z: number; kind: string }[];
  goal: Vec2 | null;
  fighters: readonly { x: number; z: number; tone: 'hostile' | 'police' | 'neutre' }[];
  pickups: readonly { x: number; z: number; color: string }[];
  shops: readonly Vec2[];
  event: Vec2 | null;
  time: number;
}

/** Mini-carte circulaire orientée selon la caméra, avec itinéraire GPS. */
export class Minimap {
  readonly element: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly plan: HTMLCanvasElement;
  private readonly origin: Vec2;
  private readonly dpr = Math.min(2, window.devicePixelRatio || 1);
  private zoom = 1;

  constructor(private readonly layout: CityLayout) {
    this.ctx = canvas(SIZE * this.dpr, SIZE * this.dpr);
    this.element = this.ctx.canvas;
    this.element.setAttribute('role', 'img');
    this.element.setAttribute('aria-label', 'Mini-carte');
    const { bounds } = layout;
    this.origin = { x: bounds.x0 - MARGIN, z: bounds.z0 - MARGIN };
    this.plan = this.draw();
  }

  private draw(): HTMLCanvasElement {
    const { bounds, blocks, vertical, horizontal } = this.layout;
    const ctx = canvas((bounds.x1 - bounds.x0 + MARGIN * 2) * MAP_SCALE, (bounds.z1 - bounds.z0 + MARGIN * 2) * MAP_SCALE);
    const rect = (x0: number, z0: number, x1: number, z1: number, color: string): void => {
      ctx.fillStyle = color;
      ctx.fillRect((x0 - this.origin.x) * MAP_SCALE, (z0 - this.origin.z) * MAP_SCALE, (x1 - x0) * MAP_SCALE, (z1 - z0) * MAP_SCALE);
    };
    rect(bounds.x0 - MARGIN, bounds.z0 - MARGIN, bounds.x1 + MARGIN, bounds.z1 + MARGIN, '#b9ab8d');
    rect(bounds.x0 - RIVER_WIDTH, bounds.z0 - MARGIN, bounds.x0, bounds.z1 + MARGIN, '#4f8296');
    const s = SIDEWALK_WIDTH;
    rect(bounds.x0, bounds.z0, bounds.x1, bounds.z1, '#d9cdb2');
    for (const r of [...vertical, ...horizontal]) {
      const color = r.boulevard ? '#fff6dc' : '#f3ead2';
      if (r.axis === 'z') rect(r.pos - r.half, bounds.z0 + s, r.pos + r.half, bounds.z1 - s, color);
      else rect(bounds.x0 + s, r.pos - r.half, bounds.x1 - s, r.pos + r.half, color);
    }
    for (const b of blocks) {
      rect(b.x0, b.z0, b.x1, b.z1, '#d9cdb2');
      rect(b.x0 + s, b.z0 + s, b.x1 - s, b.z1 - s, b.kind === 'jardin' ? '#93b06a' : '#a3947a');
      if (b.kind === 'jardin') {
        ctx.fillStyle = '#4f8296';
        ctx.beginPath();
        ctx.arc(((b.x0 + b.x1) / 2 - this.origin.x) * MAP_SCALE, ((b.z0 + b.z1) / 2 - this.origin.z) * MAP_SCALE, 7, 0, 7);
        ctx.fill();
      }
    }
    rect(bounds.x0 - RIVER_WIDTH, -13, bounds.x0, 13, '#e6dcc2');
    return ctx.canvas;
  }

  update(view: MinimapView): void {
    const { ctx, dpr } = this;
    const half = SIZE / 2;
    // Le champ s'élargit avec la vitesse.
    const wanted = 1.15 - Math.min(0.5, view.speed * 0.016);
    this.zoom += (wanted - this.zoom) * 0.06;
    const angle = view.cameraYaw + Math.PI;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const toScreen = (p: Vec2): [number, number] => {
      const dx = (p.x - view.center.x) * this.zoom;
      const dz = (p.z - view.center.z) * this.zoom;
      return [half + dx * cos - dz * sin, half + dx * sin + dz * cos];
    };

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#b9ab8d';
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(angle);
    ctx.scale(this.zoom / MAP_SCALE, this.zoom / MAP_SCALE);
    ctx.drawImage(this.plan, -(view.center.x - this.origin.x) * MAP_SCALE, -(view.center.z - this.origin.z) * MAP_SCALE);
    ctx.restore();

    if (view.goal) {
      ctx.beginPath();
      this.layout.route(view.center, view.goal).forEach((p, k) => {
        const [x, y] = toScreen(p);
        if (k) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.lineWidth = 5;
      ctx.lineJoin = ctx.lineCap = 'round';
      ctx.strokeStyle = '#e08a12';
      ctx.stroke();
    }

    const blink = Math.floor(view.time * 4) % 2 === 0;
    for (const v of view.vehicles) {
      if (v === view.ownVehicle) continue;
      const [x, y] = toScreen(v);
      if (Math.hypot(x - half, y - half) > half + 6) continue;
      const police = v.driver === 'police';
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.PI - v.yaw + angle);
      ctx.fillStyle = police ? (blink ? '#1846ff' : '#f02a2a') : v.wreck ? '#2b2522' : v.driver === 'bande' ? '#c5241b' : v.driver === 'fuyard' ? '#111' : v.kind === 'taxi' ? '#b87a00' : v.driver === 'aucun' ? '#8b8577' : '#3f4a5c';
      const w = police ? 7 : 4.2;
      const l = police ? 10 : 7;
      ctx.fillRect(-w / 2, -l / 2, w, l);
      ctx.restore();
      if (police) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(x, y, 8, 0, 7);
        ctx.stroke();
      }
    }

    const dot = (p: Vec2, radius: number, color: string, ring: string): void => {
      const [x, y] = toScreen(p);
      if (Math.hypot(x - half, y - half) > half - 2) return;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, 7);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = ring;
      ctx.stroke();
    };
    for (const p of view.pickups) dot(p, 2.6, p.color, '#1d2a1f');
    for (const f of view.fighters) dot(f, 4, f.tone === 'hostile' ? '#e02318' : f.tone === 'police' ? '#1846ff' : '#8a4fb8', '#fff');

    // Les objectifs restent visibles en bordure quand ils sont hors champ.
    const pin = (p: Vec2, color: string, glyph: string): void => {
      let [x, y] = toScreen(p);
      const d = Math.hypot(x - half, y - half);
      const max = half - 17;
      if (d > max) {
        x = half + ((x - half) / d) * max;
        y = half + ((y - half) / d) * max;
      }
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, 7);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = '700 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(glyph, x, y + 0.5);
    };
    if (view.goal) pin(view.goal, '#d9770a', '!');
    else {
      for (const s of view.shops) pin(s, '#2f7d4f', '€');
      for (const o of view.offers) {
        const [color, glyph] = PINS[o.kind] ?? ['#444', '?'];
        pin(o, color, glyph);
      }
      if (view.event) pin(view.event, blink ? '#e02318' : '#7c120c', '✕');
    }

    // Joueur.
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(angle + Math.PI - view.yaw);
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(7, 8);
    ctx.lineTo(0, 4);
    ctx.lineTo(-7, 8);
    ctx.closePath();
    ctx.fillStyle = '#c2322b';
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.restore();

    // Nord.
    const r = half - 9;
    ctx.fillStyle = '#17213a';
    ctx.font = '700 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', half + sin * r, half - cos * r);
  }
}
