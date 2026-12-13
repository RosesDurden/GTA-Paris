import { clamp, damp, dampAngle, type Vec2 } from '../core/math';
import { Color } from 'three';
import { randomLook, type Figure, type Gesture } from '../entities/Crowd';
import type { Vehicle } from '../entities/Vehicle';
import type { Target } from '../physics/Ballistics';
import { circleVsObb } from '../physics/Colliders';
import type { City } from '../world/City';
import { SIDEWALK_HEIGHT, type Block } from '../world/CityLayout';
import type { HumanObstacle } from './Fleet';

type PedState = 'marche' | 'attend' | 'traverse' | 'fuit' | 'projete' | 'scene' | 'terre' | 'ko';

export interface Pedestrian extends Figure {
  state: PedState;
  block: Block;
  /** Angle visé du trottoir : côté ouest/est et nord/sud de l'îlot. */
  sx: number;
  sz: number;
  axis: 'x' | 'z';
  inset: number;
  pace: number;
  timer: number;
  vx: number;
  vy: number;
  vz: number;
  seat: number;
  /** Réplique affichée au-dessus de la tête, et sa durée restante. */
  line: string;
  lineTime: number;
  /** Aller-retour d'un serveur entre deux tables, de 0 à 1. */
  walkPhase: number;
}

const MAX_WALKERS = 74;
const MAX_SCENES = 92;
const SCENE_RANGE = 78;
const CHATTER: Partial<Record<Gesture | 'assis' | 'marche', string[]>> = {
  parle: ['Et là, il me dit « jamais ! »', 'Tu as vu le prix du café ?', 'On se retrouve au kiosque ?', 'Non mais franchement…', 'Ah, la lumière de ce soir !'],
  telephone: ['Je suis en bas de chez toi !', 'Allô ? Ça coupe…', 'Oui, j’ai pris le pain.'],
  photo: ['Ne bouge plus… Parfait !', 'Encore une avec la tour !', 'Attends, il y a un pigeon.'],
  peint: ['Le zinc, c’est tout un gris.', 'Il me manque un bleu…'],
  plateau: ['Chaud devant !', 'Deux noisettes, j’arrive !'],
  assis: ['Garçon, l’addition !', 'On est bien, là.', 'Encore un petit crème ?'],
  marche: ['Je vais rater mon métro !', 'Pardon !', 'Quelle belle soirée.', 'Où est passée la rue du Moineau ?'],
  salue: ['Beaux abricots, goûtez-moi ça !', 'Trois bottes pour le prix de deux !', 'Approchez, approchez !'],
};
const SCREAMS = ['À l’abri !', 'Ça tire !', 'Au secours !', 'Courez !', 'Mais ils sont fous !'];
const DESPAWN = 120;

export interface PedestrianHit {
  x: number;
  z: number;
  speed: number;
  vehicle: Vehicle;
}

/** Passants sur les trottoirs, traversées aux feux, clients en terrasse et réactions au danger. */
export class PedestrianSystem {
  readonly all: Pedestrian[] = [];
  /** Cyclistes, déplacés par StreetLife tant qu'ils sont en selle. */
  readonly riders: Pedestrian[] = [];
  readonly hits: PedestrianHit[] = [];
  private readonly lateHits: PedestrianHit[] = [];
  private timer = 0;
  private started = false;
  private lastCenter: Vec2 = { x: 0, z: 0 };
  /** Secondes depuis la dernière alerte : la vie reprend peu à peu. */
  private calm = 99;
  private chatTimer = 2;

  constructor(private readonly city: City) {}

  private corner(b: Block, sx: number, sz: number, inset: number): Vec2 {
    return { x: sx ? b.x1 - inset : b.x0 + inset, z: sz ? b.z1 - inset : b.z0 + inset };
  }

  private create(x: number, z: number, block: Block, state: PedState): Pedestrian {
    const p: Pedestrian = {
      x,
      y: this.city.layout.groundHeight(x, z),
      z,
      yaw: Math.random() * 6.28,
      phase: Math.random() * 6.28,
      gait: 0,
      pose: 'debout',
      tilt: 0,
      look: randomLook(),
      state,
      block,
      sx: 0,
      sz: 0,
      axis: 'x',
      inset: 2 + Math.random() * 1.4,
      pace: 1.1 + Math.random() * 0.6,
      timer: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      seat: -1,
      line: '',
      lineTime: 0,
      walkPhase: Math.random(),
    };
    if (state === 'marche') this.dress(p);
    this.all.push(p);
    return p;
  }

  /** Accessoires des passants : téléphone, pain, sac, chien ou tenue de course. */
  private dress(p: Pedestrian): void {
    const roll = Math.random();
    if (roll < 0.1) p.gesture = 'telephone';
    else if (roll < 0.19) p.gesture = 'baguette';
    else if (roll < 0.36) p.gesture = 'sac';
    else if (roll < 0.46) p.look.dog = new Color(['#8a5f3a', '#2a2522', '#d8cdb8', '#6e6a66'][Math.floor(Math.random() * 4)]);
    else if (roll < 0.53) {
      p.pace = 3.1;
      p.look.coat = false;
      p.look.scarf = null;
      p.look.top = new Color(['#e4572e', '#17bebb', '#ffc914', '#7fb069'][Math.floor(Math.random() * 4)]);
    }
  }

  private spawnWalker(center: Vec2, min: number): void {
    const { blocks } = this.city.layout;
    for (let attempt = 0; attempt < 12; attempt++) {
      const b = blocks[Math.floor(Math.random() * blocks.length)] as Block;
      const axis = Math.random() < 0.5 ? 'x' : 'z';
      const inset = 2 + Math.random() * 1.4;
      const sx = Math.random() < 0.5 ? 0 : 1;
      const sz = Math.random() < 0.5 ? 0 : 1;
      const p = this.corner(b, sx, sz, inset);
      if (axis === 'x') p.x = b.x0 + 4 + Math.random() * (b.x1 - b.x0 - 8);
      else p.z = b.z0 + 4 + Math.random() * (b.z1 - b.z0 - 8);
      const d = Math.hypot(p.x - center.x, p.z - center.z);
      if (d < min || d > DESPAWN - 15) continue;
      Object.assign(this.create(p.x, p.z, b, 'marche'), { axis, inset, sx, sz });
      return;
    }
  }

  populate(center: Vec2): void {
    for (let k = 0; k < MAX_WALKERS; k++) this.spawnWalker(center, 8);
    this.fillTerraces(center);
  }

  /** Occupe les terrasses, bancs, étals et autres scènes de rue proches. */
  private fillTerraces(center: Vec2): void {
    // Déplacement brusque (réapparition) : le quartier est déjà habité à l'arrivée.
    if (Math.hypot(center.x - this.lastCenter.x, center.z - this.lastCenter.z) > 40) this.started = false;
    this.lastCenter = { x: center.x, z: center.z };
    if (this.calm < 12 && this.started) return;
    const taken = new Set(this.all.filter((p) => p.seat >= 0).map((p) => p.seat));
    const free = this.city.anchors
      .map((a, k) => ({ a, k, d: Math.hypot(a.x - center.x, a.z - center.z) }))
      .filter((c) => c.d < SCENE_RANGE && !taken.has(c.k) && (this.started === false || c.d > 26))
      .sort((a, b) => a.d - b.d);
    for (const { a, k } of free) {
      if (taken.size >= MAX_SCENES) break;
      const p = this.create(a.x, a.z, this.city.layout.blocks[0] as Block, 'scene');
      p.seat = k;
      p.yaw = a.yaw;
      p.pose = a.pose;
      p.gesture = a.gesture;
      if (a.gesture === 'plateau') {
        Object.assign(p.look, { top: new Color('#f1efe8'), bottom: new Color('#17171a'), vest: new Color('#17171a'), coat: false, hat: null, scarf: null });
      }
      if (a.gesture === 'salue') Object.assign(p.look, { vest: new Color('#2f6b45'), coat: false });
      if (a.gesture === 'peint') Object.assign(p.look, { top: new Color('#dfe4ea'), hat: new Color('#26335c'), coat: false });
      if (a.gesture === 'accordeon') Object.assign(p.look, { top: new Color('#e9e6dc'), vest: new Color('#26262b'), hat: new Color('#3b3f46'), scarf: new Color('#b33a32'), coat: false });
      taken.add(k);
    }
    this.started = true;
  }

  /** Conducteur chassé de sa voiture : il s'enfuit en courant. */
  eject(x: number, z: number, awayFrom: Vec2): void {
    const p = this.create(x, z, this.nearestBlock(x, z), 'fuit');
    this.flee(p, awayFrom, 5);
  }

  private nearestBlock(x: number, z: number): Block {
    const gap = (b: Block): number =>
      Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.z0 - z, 0, z - b.z1));
    return this.city.layout.blocks.reduce((a, b) => (gap(b) < gap(a) ? b : a));
  }

  private flee(p: Pedestrian, from: Vec2, duration: number): void {
    const dx = p.x - from.x;
    const dz = p.z - from.z;
    const d = Math.hypot(dx, dz) || 1;
    p.state = 'fuit';
    p.pose = 'debout';
    p.seat = -1;
    p.crouch = 0;
    if (p.gesture && p.gesture !== 'sac' && p.gesture !== 'baguette') p.gesture = null;
    p.timer = duration;
    p.vx = (dx / d) * 4.9;
    p.vz = (dz / d) * 4.9;
  }

  humans(out: HumanObstacle[]): void {
    for (const p of this.all) if (p.state !== 'scene' && p.state !== 'ko') out.push({ x: p.x, z: p.z, isPlayer: false });
    for (const p of this.riders) out.push({ x: p.x, z: p.z, isPlayer: false });
  }

  targets(out: Target[]): void {
    for (const p of this.riders) if (p.pose === 'velo') out.push({ x: p.x, y: p.y, z: p.z, height: 1.8, owner: p });
    for (const p of this.all) {
      if (p.state === 'ko' || p.state === 'projete') continue;
      out.push({ x: p.x, y: p.y, z: p.z, height: p.pose === 'assis' ? 1.35 : p.state === 'terre' ? 1.05 : 1.74, owner: p });
    }
  }

  rider(x: number, z: number): Pedestrian {
    const p = this.create(x, z, this.city.layout.blocks[0] as Block, 'scene');
    this.all.pop();
    p.pose = 'velo';
    p.look.coat = false;
    p.look.scarf = new Color(['#b8402f', '#2f6f8f', '#3c7a4e', '#d8b23c', '#26262a'][Math.floor(Math.random() * 5)]);
    this.riders.push(p);
    return p;
  }

  dismiss(p: Pedestrian): void {
    const k = this.riders.indexOf(p);
    if (k >= 0) this.riders.splice(k, 1);
  }

  /** Un cycliste à terre redevient un passant. */
  adopt(p: Pedestrian): void {
    this.dismiss(p);
    this.all.push(p);
  }

  runOver(p: Pedestrian, v: Vehicle, nx: number, nz: number): void {
    const speed = Math.hypot(v.velocity.x, v.velocity.z);
    this.lateHits.push({ x: p.x, z: p.z, speed, vehicle: v });
    this.throwDown(p, v.velocity.x * 0.85 + nx * 2, v.velocity.z * 0.85 + nz * 2, Math.min(5.5, 1.6 + speed * 0.2));
  }

  /** Touché par une balle ou un coup : hors de combat. */
  shoot(p: Pedestrian, dir: Vec2): void {
    p.state = 'ko';
    p.pose = 'chute';
    p.gesture = null;
    p.crouch = 0;
    p.seat = -1;
    p.timer = 40;
    p.lineTime = 0;
    p.vx = dir.x * 1.8;
    p.vz = dir.z * 1.8;
    p.yaw = Math.atan2(-dir.x, -dir.z);
  }

  blast(p: Pedestrian, dir: Vec2, power: number): void {
    if (p.state === 'ko') return;
    if (power > 4) {
      this.shoot(p, dir);
      p.vx = dir.x * power * 0.7;
      p.vz = dir.z * power * 0.7;
      return;
    }
    this.throwDown(p, dir.x * power, dir.z * power, 2 + power * 0.3);
  }

  private throwDown(p: Pedestrian, vx: number, vz: number, vy: number): void {
    p.state = 'projete';
    p.pose = 'chute';
    p.gesture = null;
    p.crouch = 0;
    p.seat = -1;
    p.timer = 2.4;
    p.vx = vx;
    p.vz = vz;
    p.vy = vy;
    p.yaw = Math.atan2(-vx, -vz);
  }

  /** Coups de feu : on fuit, ou on se jette à terre quand c'est tout près. */
  scare(x: number, z: number, radius: number): void {
    this.calm = 0;
    for (const p of this.all) {
      if (p.state === 'ko' || p.state === 'projete' || p.state === 'terre') continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d > radius) continue;
      if (p.state === 'fuit') {
        p.timer = Math.max(p.timer, 3);
        continue;
      }
      if (Math.random() < 0.22 && d > 4) {
        p.state = 'terre';
        p.pose = 'debout';
        p.gesture = 'peur';
        p.seat = -1;
        p.timer = 4 + Math.random() * 5;
      } else {
        this.flee(p, { x: x + (Math.random() - 0.5) * 8, z: z + (Math.random() - 0.5) * 8 }, 5 + Math.random() * 5);
      }
      if (Math.random() < 0.2) this.say(p, SCREAMS);
    }
  }

  private say(p: Pedestrian, lines: readonly string[]): void {
    p.line = lines[Math.floor(Math.random() * lines.length)] as string;
    p.lineTime = 3.2;
  }

  /** De temps en temps, un passant proche prend la parole. */
  private chat(dt: number, center: Vec2): void {
    for (const p of this.all) p.lineTime = Math.max(0, p.lineTime - dt);
    this.chatTimer -= dt;
    if (this.chatTimer > 0 || this.calm < 10) return;
    this.chatTimer = 1.6 + Math.random() * 2.6;
    const near = this.all.filter((p) => p.lineTime <= 0 && (p.state === 'scene' || p.state === 'marche') && Math.hypot(p.x - center.x, p.z - center.z) < 15);
    const p = near[Math.floor(Math.random() * near.length)];
    if (!p) return;
    const lines = CHATTER[p.pose === 'assis' ? 'assis' : (p.gesture ?? 'marche')] ?? (p.state === 'marche' ? CHATTER.marche : undefined);
    if (lines) this.say(p, lines);
  }

  update(dt: number, center: Vec2, vehicles: readonly Vehicle[], threat: Vehicle | null): void {
    this.hits.length = 0;
    this.hits.push(...this.lateHits.splice(0));
    this.timer += dt;
    this.calm += dt;
    this.chat(dt, center);
    if (this.timer > 0.6) {
      this.timer = 0;
      for (let k = this.all.length - 1; k >= 0; k--) {
        const p = this.all[k] as Pedestrian;
        if (Math.hypot(p.x - center.x, p.z - center.z) > (p.state === 'scene' ? SCENE_RANGE + 12 : p.state === 'ko' ? 65 : DESPAWN)) this.all.splice(k, 1);
      }
      const walkers = this.all.filter((p) => p.state !== 'scene' && p.state !== 'ko').length;
      for (let k = walkers; k < Math.min(MAX_WALKERS, walkers + 3); k++) this.spawnWalker(center, 45);
      this.fillTerraces(center);
    }
    for (const p of this.all) this.step(p, dt, vehicles, threat);
  }

  private step(p: Pedestrian, dt: number, vehicles: readonly Vehicle[], threat: Vehicle | null): void {
    if (p.state !== 'projete' && p.state !== 'ko') {
      for (const v of vehicles) {
        const dx = p.x - v.x;
        const dz = p.z - v.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > 14) continue;
        const speed = Math.hypot(v.velocity.x, v.velocity.z);
        const hit = circleVsObb(p.x, p.z, 0.3, v.box);
        if (!hit) continue;
        if (speed > 2.6) {
          this.hits.push({ x: p.x, z: p.z, speed, vehicle: v });
          this.throwDown(p, v.velocity.x * 0.85 + hit.nx * 2, v.velocity.z * 0.85 + hit.nz * 2, Math.min(5.5, 1.6 + speed * 0.2));
          return;
        }
        p.x += hit.nx * hit.depth;
        p.z += hit.nz * hit.depth;
      }
      // Une voiture menaçante fonce vers le passant : il saute de côté.
      if (threat && p.state !== 'fuit') {
        const dx = p.x - threat.x;
        const dz = p.z - threat.z;
        const d = Math.hypot(dx, dz);
        const { x: vx, z: vz } = threat.velocity;
        const speed = Math.hypot(vx, vz);
        if (speed > 5 && d < 4 + speed * 0.55 && (dx * vx + dz * vz) / (d * speed) > 0.86 && (p.state === 'traverse' || threat.onSidewalk)) {
          const side = Math.sign(-dx * vz + dz * vx) || 1;
          this.flee(p, { x: p.x + (vz / speed) * side, z: p.z - (vx / speed) * side }, 1.6);
        }
      }
    }

    const { layout, colliders } = this.city;
    let speed = 0;
    switch (p.state) {
      case 'scene': {
        p.y = SIDEWALK_HEIGHT;
        const a = this.city.anchors[p.seat];
        if (!a?.patrol) {
          p.phase += dt * (p.gesture === 'accordeon' ? 2.4 : 1.3);
          p.gait = 0;
          if (a && p.pose === 'debout') p.yaw = dampAngle(p.yaw, a.yaw + Math.sin(p.phase * 0.31) * 0.25, 3, dt);
          return;
        }
        // Serveur : aller, pause, retour, pause.
        p.walkPhase = (p.walkPhase + dt / 11) % 1;
        const leg = p.walkPhase < 0.5 ? clamp(p.walkPhase / 0.3, 0, 1) : 1 - clamp((p.walkPhase - 0.5) / 0.3, 0, 1);
        const moving = p.walkPhase % 0.5 < 0.3;
        const dx = a.patrol.x - a.x;
        const dz = a.patrol.z - a.z;
        p.x = a.x + dx * leg;
        p.z = a.z + dz * leg;
        speed = moving ? Math.hypot(dx, dz) / 3.3 : 0;
        const heading = p.walkPhase < 0.5 ? Math.atan2(dx, dz) : Math.atan2(-dx, -dz);
        p.yaw = dampAngle(p.yaw, moving ? heading : a.yaw, 8, dt);
        break;
      }
      case 'terre':
        p.timer -= dt;
        p.phase += dt * 4;
        p.gait = damp(p.gait, 0, 8, dt);
        p.crouch = damp(p.crouch ?? 0, 1, 8, dt);
        if (p.timer <= 0) {
          p.gesture = null;
          this.flee(p, { x: p.x + Math.random() - 0.5, z: p.z + Math.random() - 0.5 }, 3);
        }
        return;
      case 'ko': {
        p.timer -= dt;
        p.tilt = damp(p.tilt, -1.52, 7, dt);
        p.vx = damp(p.vx, 0, 5, dt);
        p.vz = damp(p.vz, 0, 5, dt);
        const solved = colliders.resolveCircle({ x: p.x + p.vx * dt, z: p.z + p.vz * dt }, 0.3);
        p.x = solved.x;
        p.z = solved.z;
        p.y = damp(p.y, layout.groundHeight(p.x, p.z), 10, dt);
        return;
      }
      case 'projete': {
        p.timer -= dt;
        const ground = layout.groundHeight(p.x, p.z);
        p.vy -= 15 * dt;
        p.y += p.vy * dt;
        if (p.y <= ground) {
          p.y = ground;
          p.vy = Math.abs(p.vy) > 2 ? -p.vy * 0.25 : 0;
          p.vx = damp(p.vx, 0, 5, dt);
          p.vz = damp(p.vz, 0, 5, dt);
        }
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        p.tilt = damp(p.tilt, p.timer > 0.6 ? -1.52 : 0, 7, dt);
        const solved = colliders.resolveCircle(p, 0.3, p.y);
        p.x = solved.x;
        p.z = solved.z;
        if (p.timer <= 0) {
          // Plus de peur que de mal : il se relève et déguerpit.
          p.tilt = 0;
          this.flee(p, { x: p.x - p.vx - 0.1, z: p.z - p.vz }, 4);
        }
        return;
      }
      case 'fuit': {
        p.timer -= dt;
        speed = 4.9;
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        const solved = colliders.resolveCircle(p, 0.3);
        p.x = clamp(solved.x, layout.bounds.x0 + 0.4, layout.bounds.x1 - 0.4);
        p.z = clamp(solved.z, layout.bounds.z0 + 0.4, layout.bounds.z1 - 0.4);
        p.yaw = dampAngle(p.yaw, Math.atan2(p.vx, p.vz), 10, dt);
        if (p.timer <= 0) {
          p.block = this.nearestBlock(p.x, p.z);
          const b = p.block;
          p.sx = p.x > (b.x0 + b.x1) / 2 ? 1 : 0;
          p.sz = p.z > (b.z0 + b.z1) / 2 ? 1 : 0;
          p.state = 'marche';
        }
        break;
      }
      case 'attend': {
        p.timer -= dt;
        const n = this.crossing(p);
        if (n && this.city.signals.canWalkAcross(n.i, n.j, n.roadAxis)) {
          p.block = n.block;
          if (p.axis === 'x') p.sx = 1 - p.sx;
          else p.sz = 1 - p.sz;
          p.state = 'traverse';
        } else if (p.timer <= 0 || !n) {
          this.turn(p);
        }
        break;
      }
      case 'marche':
      case 'traverse': {
        const t = this.corner(p.block, p.sx, p.sz, p.inset);
        const dx = t.x - p.x;
        const dz = t.z - p.z;
        const d = Math.hypot(dx, dz);
        speed = p.state === 'traverse' ? 2 : p.pace;
        if (d < 0.35) {
          if (p.state === 'traverse') {
            p.state = 'marche';
            if (p.axis === 'x') p.sx = 1 - p.sx;
            else p.sz = 1 - p.sz;
          } else if (this.crossing(p) && Math.random() < 0.55) {
            p.state = 'attend';
            p.timer = 18;
          } else {
            this.turn(p);
          }
          break;
        }
        p.x += (dx / d) * speed * dt;
        p.z += (dz / d) * speed * dt;
        const solved = colliders.resolveCircle(p, 0.28);
        p.x = solved.x;
        p.z = solved.z;
        p.yaw = dampAngle(p.yaw, Math.atan2(dx, dz), 8, dt);
        break;
      }
    }
    const gait = speed < 2.4 ? speed / 1.7 : 1 + (speed - 2.4) / 3.5;
    p.gait = damp(p.gait, Math.min(gait, 1.8), 8, dt);
    p.phase += dt * (speed * 2.2 + (speed > 0 ? 2.2 : 0)) * (speed > 4 ? 0.82 : 1);
    p.tilt = damp(p.tilt, 0, 8, dt);
    p.crouch = damp(p.crouch ?? 0, 0, 8, dt);
    p.y = damp(p.y, layout.groundHeight(p.x, p.z), 14, dt);
  }

  /** Rue à traverser droit devant, s'il y a un îlot en face. */
  private crossing(p: Pedestrian): { i: number; j: number; roadAxis: 'x' | 'z'; block: Block } | null {
    const { block: b, sx, sz } = p;
    if (p.axis === 'x') {
      const block = this.city.layout.block(b.i + (sx ? 1 : -1), b.j);
      return block ? { i: b.i + sx, j: b.j + sz, roadAxis: 'z', block } : null;
    }
    const block = this.city.layout.block(b.i, b.j + (sz ? 1 : -1));
    return block ? { i: b.i + sx, j: b.j + sz, roadAxis: 'x', block } : null;
  }

  private turn(p: Pedestrian): void {
    p.state = 'marche';
    if (p.axis === 'x') {
      p.axis = 'z';
      p.sz = 1 - p.sz;
    } else {
      p.axis = 'x';
      p.sx = 1 - p.sx;
    }
  }
}
