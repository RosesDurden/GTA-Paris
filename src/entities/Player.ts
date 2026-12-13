import { Color } from 'three';
import { clamp, damp, dampAngle, lerp, lerpAngle, wrapAngle, type Vec2 } from '../core/math';
import { circleVsObb } from '../physics/Colliders';
import type { City } from '../world/City';
import type { Armed, Figure, Look } from './Crowd';
import { Cover } from './Cover';
import type { Vehicle } from './Vehicle';

export type PlayerMode = 'pied' | 'monte' | 'conduit' | 'descend';

const RADIUS = 0.34;
const WALK = 2.4;
const RUN = 6.4;
const GRAVITY = 15;
const JUMP = 5.4;
const AIM_WALK = 2.1;
const CROUCH_WALK = 1.9;
const ROLL_TIME = 0.62;
const ROLL_SPEED = 6.2;
const COVER_WALK = 1.9;
const COVER_RUSH = 5.6;
export const STAND_HEIGHT = 1.78;
export const CROUCH_HEIGHT = 1.12;

/** Gabriel, le personnage du jeu : chemise froissée gris-bleu, pantalon de costume. */
export const GABRIEL: Look = {
  skin: new Color('#d8b496'),
  hair: new Color('#3a2a20'),
  top: new Color('#c4cbd3'),
  bottom: new Color('#2f3139'),
  shoes: new Color('#2a1f1a'),
  hat: null,
  scarf: null,
  coat: false,
  scale: 1.04,
};

export interface MoveIntent {
  x: number; // direction monde souhaitée, norme ≤ 1
  z: number;
  run: boolean;
  jump: boolean;
  /** Arme levée : le corps fait face à `face` et se déplace de côté. */
  aim: boolean;
  face: number;
  crouch: boolean;
  /** Tir sans viser : à l'abri, l'arme dépasse seule. */
  blind: boolean;
}

export class Player {
  mode: PlayerMode = 'pied';
  vehicle: Vehicle | null = null;
  health = 100;
  armor = 0;
  money = 250;
  /** Manque d'alcool et de médicaments, de 0 (apaisé) à 100 (à bout). */
  craving = 30;
  /** Secondes depuis le dernier dégât : la santé remonte quand on se met à l'abri. */
  calm = 99;
  crouched = false;
  aiming = false;
  /** Abri auquel le joueur est plaqué, ou null. */
  cover: Cover | null = null;
  x: number;
  z: number;
  y = 0;
  yaw = 0;
  vx = 0;
  vz = 0;
  grounded = true;
  readonly figure: Figure;

  private vy = 0;
  private px: number;
  private py = 0;
  private pz: number;
  private pyaw = 0;
  private stun = 0;
  private roll = 0;
  private rollYaw = 0;
  private rollRest = 0;
  private transition = 0;
  private from: Vec2 & { yaw: number } = { x: 0, z: 0, yaw: 0 };

  constructor(
    private readonly city: City,
    spawn: Vec2,
  ) {
    this.x = this.px = spawn.x;
    this.z = this.pz = spawn.z;
    this.figure = { x: 0, y: 0, z: 0, yaw: 0, phase: 0, gait: 0, pose: 'debout', tilt: 0, look: GABRIEL, crouch: 0, stride: 0 };
  }

  get visible(): boolean {
    return this.mode !== 'conduit';
  }

  get stunned(): boolean {
    return this.stun > 0;
  }

  get rolling(): boolean {
    return this.roll > 0;
  }

  /** Hauteur exposée aux tirs. */
  get height(): number {
    const c = this.cover;
    if (this.roll > 0) return 0.85;
    if (!this.crouched) return STAND_HEIGHT;
    if (c?.arrived) return lerp(Math.min(CROUCH_HEIGHT, c.top - 0.08), c.top + 0.3, c.out);
    return CROUCH_HEIGHT;
  }

  /** Hauteur du canon une fois en position de tir. */
  get muzzleHeight(): number {
    const c = this.cover;
    if (c?.arrived && c.low) return c.blind ? c.top + 0.2 : clamp(c.top + 0.16, 1.45, 1.62);
    return this.crouched ? 0.95 : 1.45;
  }

  /** Endroit d'où partira le tir : penché à l'angle quand l'abri est haut. */
  get firingSpot(): Vec2 {
    const c = this.cover;
    return c?.arrived && c.lean ? c.at(c.leaning(c.lean)) : { x: this.x, z: this.z };
  }

  /** L'arme est dégagée de l'abri. */
  get exposed(): boolean {
    const c = this.cover;
    return !c || (c.arrived && c.out > (c.blind ? 0.4 : 0.8));
  }

  /** À l'abri d'un mur, trop loin d'un angle pour tirer. */
  get walled(): boolean {
    const c = this.cover;
    return c !== null && c.arrived && !c.low && c.lean === 0;
  }

  set armed(a: Armed | null) {
    this.figure.armed = a;
  }

  /** Position utile aux IA : la voiture conduite, sinon le piéton. */
  get position(): Vec2 {
    return this.vehicle && this.mode === 'conduit' ? { x: this.vehicle.x, z: this.vehicle.z } : { x: this.x, z: this.z };
  }

  get velocity(): Vec2 {
    return this.vehicle && this.mode === 'conduit' ? this.vehicle.velocity : { x: this.vx, z: this.vz };
  }

  get speed(): number {
    const v = this.velocity;
    return Math.hypot(v.x, v.z);
  }

  teleport(x: number, z: number, yaw: number): void {
    this.x = this.px = x;
    this.z = this.pz = z;
    this.y = this.py = this.city.layout.groundHeight(x, z);
    this.yaw = this.pyaw = yaw;
    this.vx = this.vz = this.vy = this.stun = this.roll = 0;
    this.crouched = this.aiming = false;
    this.cover = null;
    this.calm = 99;
    this.mode = 'pied';
    this.vehicle = null;
  }

  private doorOf(v: Vehicle, side = 1): Vec2 {
    // Le volant est à gauche : +90° par rapport au cap.
    const f = v.forward;
    const d = v.spec.width / 2 + 0.55;
    return { x: v.x + f.z * d * side + f.x * 0.1, z: v.z - f.x * d * side + f.z * 0.1 };
  }

  enter(v: Vehicle): void {
    this.vehicle = v;
    this.mode = 'monte';
    this.cover = null;
    this.transition = 0;
    this.from = { x: this.x, z: this.z, yaw: this.yaw };
    this.vx = this.vz = this.vy = 0;
  }

  /** Descend par la première portière dégagée. */
  exit(): boolean {
    const v = this.vehicle;
    if (!v) return false;
    const free = [this.doorOf(v, 1), this.doorOf(v, -1), { x: v.x - v.forward.x * 3.2, z: v.z - v.forward.z * 3.2 }].find(
      (p) => !this.city.colliders.overlaps(p.x, p.z, RADIUS),
    );
    if (!free) return false;
    this.from = { x: v.x, z: v.z, yaw: v.yaw };
    this.x = this.px = free.x;
    this.z = this.pz = free.z;
    this.y = this.py = this.city.layout.groundHeight(free.x, free.z);
    this.yaw = this.pyaw = v.yaw + Math.PI / 2;
    this.mode = 'descend';
    this.transition = 0;
    return true;
  }

  hurt(amount: number, bullet = false): void {
    // Le gilet encaisse les deux tiers des balles et des éclats.
    if (bullet && this.armor > 0) {
      const absorbed = Math.min(this.armor, amount * 0.67);
      this.armor -= absorbed;
      amount -= absorbed;
    }
    this.health = clamp(this.health - amount, 0, 100);
    this.calm = 0;
  }

  /** Projeté par un souffle. */
  blast(dx: number, dz: number, power: number): void {
    if (this.mode !== 'pied') return;
    this.vx += dx * power;
    this.vz += dz * power;
    this.vy = Math.min(5, power * 0.6);
    this.stun = Math.max(this.stun, 0.5 + power * 0.08);
    this.grounded = false;
    this.roll = 0;
    this.cover = null;
  }

  startRoll(intent: MoveIntent): void {
    if (this.roll > 0 || this.rollRest > 0 || !this.grounded || this.stun > 0) return;
    this.cover = null;
    this.roll = ROLL_TIME;
    this.rollYaw = Math.hypot(intent.x, intent.z) > 0.1 ? Math.atan2(intent.x, intent.z) : this.yaw;
  }

  /** Se plaque contre un abri ; la course jusqu'à lui est automatique. */
  takeCover(c: Cover): void {
    this.cover = c;
    const facing = Math.sin(this.yaw) * c.face.tx + Math.cos(this.yaw) * c.face.tz;
    c.side = Math.abs(c.s) > c.limit - 0.6 && c.limit > 0.6 ? Math.sign(c.s) || 1 : facing < 0 ? -1 : 1;
  }

  fixedUpdate(h: number, intent: MoveIntent, vehicles: readonly Vehicle[]): void {
    this.px = this.x;
    this.py = this.y;
    this.pz = this.z;
    this.pyaw = this.yaw;
    this.calm += h;
    if (this.health > 0 && this.health < 100 && this.calm > 4) this.health = Math.min(100, this.health + h * (this.health < 60 ? 9 : 1.2));
    this.rollRest = Math.max(0, this.rollRest - h);
    if (this.mode === 'monte' && this.vehicle) {
      this.transition += h / 0.55;
      const door = this.doorOf(this.vehicle);
      const t = clamp(this.transition, 0, 1);
      this.x = lerp(this.from.x, door.x, t);
      this.z = lerp(this.from.z, door.z, t);
      this.yaw = lerpAngle(this.from.yaw, this.vehicle.yaw - Math.PI / 2, t);
      this.y = this.city.layout.groundHeight(this.x, this.z);
      if (t >= 1) this.mode = 'conduit';
      return;
    }
    if (this.mode === 'conduit' && this.vehicle) {
      this.x = this.px = this.vehicle.x;
      this.z = this.pz = this.vehicle.z;
      this.yaw = this.pyaw = this.vehicle.yaw;
      return;
    }
    if (this.mode === 'descend') {
      this.transition += h / 0.35;
      if (this.transition >= 1) {
        this.mode = 'pied';
        this.vehicle = null;
      }
      return;
    }
    if (this.cover && this.stun <= 0 && this.hide(h, this.cover, intent, vehicles)) return;
    this.cover = null;
    this.walk(h, intent, vehicles);
  }

  /** Déplacement plaqué contre l'abri. Renvoie false quand le personnage le quitte. */
  private hide(h: number, c: Cover, intent: MoveIntent, vehicles: readonly Vehicle[]): boolean {
    const { city } = this;
    if (!c.valid || !this.grounded) return false;
    // Une voiture qui arrive dessus chasse de l'abri.
    for (const v of vehicles) {
      if (v === c.source || Math.hypot(v.velocity.x, v.velocity.z) < 1) continue;
      if (Math.hypot(v.x - this.x, v.z - this.z) < 5 && circleVsObb(this.x, this.z, RADIUS + 0.1, v.box)) return false;
    }
    const f = c.face;
    c.age += h;
    const x0 = this.x;
    const z0 = this.z;
    if (!c.arrived) {
      const to = c.at(c.s);
      const dx = to.x - this.x;
      const dz = to.z - this.z;
      const d = Math.hypot(dx, dz);
      if (c.age > 1.6) return false;
      const step = Math.min(d, COVER_RUSH * h);
      if (d > 1e-4) {
        this.x += (dx / d) * step;
        this.z += (dz / d) * step;
        if (d > 0.5) this.yaw = dampAngle(this.yaw, Math.atan2(dx, dz), 16, h);
      }
      const solved = city.colliders.resolveCircle(this, RADIUS, this.y);
      this.x = solved.x;
      this.z = solved.z;
      for (const v of vehicles) {
        const hit = Math.hypot(v.x - this.x, v.z - this.z) < 5 ? circleVsObb(this.x, this.z, RADIUS, v.box) : null;
        if (!hit) continue;
        this.x += hit.nx * hit.depth;
        this.z += hit.nz * hit.depth;
      }
      this.aiming = false;
      this.crouched = c.low && d < 1.4;
      c.arrived = d < 0.12;
      if (c.arrived) c.age = 0;
    } else {
      const along = intent.x * f.tx + intent.z * f.tz;
      const away = intent.x * f.nx + intent.z * f.nz;
      // Reculer franchement fait quitter l'abri.
      c.pull = away > 0.75 && !intent.aim ? c.pull + h : 0;
      if (c.pull > 0.22) return false;
      if (!intent.aim && c.out < 0.3 && Math.abs(along) > 0.3) {
        c.side = Math.sign(along);
        const s = clamp(c.s + along * COVER_WALK * h, -c.limit, c.limit);
        if (s !== c.s) {
          const at = c.at(s);
          if (!city.colliders.overlaps(at.x, at.z, 0.3)) c.s = s;
        } else {
          const next = c.next(city, vehicles, c.side);
          if (next) {
            this.cover = next;
            next.out = 0;
          }
        }
      }
      if (!c.low && (!intent.aim || c.out < 0.15)) {
        c.lean = c.open(c.side, city) ? c.side : c.open(-c.side, city) ? -c.side : 0;
        if (c.lean && intent.aim) c.side = c.lean;
      }
      if (intent.aim) c.blind = intent.blind && (c.low || c.lean !== 0);
      const reach = !intent.aim ? 0 : c.low ? (c.blind ? 0.55 : 1) : c.lean ? (c.blind ? 0.8 : 1) : 0;
      c.out = damp(c.out, reach, 15, h);
      if (c.out < 0.05) c.blind = false;
      const to = c.at(c.lean ? lerp(c.s, c.leaning(c.lean), c.out) : c.s);
      this.x = to.x;
      this.z = to.z;
      this.aiming = intent.aim && !this.walled;
      this.crouched = c.low && (c.blind || c.out < 0.45);
      const moving = Math.abs(along) > 0.3 && c.out < 0.3;
      const rest = c.low || moving ? Math.atan2(f.tx * c.side, f.tz * c.side) : Math.atan2(f.nx, f.nz);
      this.yaw = dampAngle(this.yaw, this.aiming ? intent.face : rest, this.aiming ? 22 : 12, h);
    }
    this.vx = (this.x - x0) / h;
    this.vz = (this.z - z0) / h;
    this.vy = 0;
    this.y = city.layout.groundHeight(this.x, this.z);
    return true;
  }

  private walk(h: number, intent: MoveIntent, vehicles: readonly Vehicle[]): void {
    this.stun = Math.max(0, this.stun - h);
    const control = this.stun > 0 ? 0 : 1;
    const rolling = this.roll > 0;
    this.aiming = intent.aim && control > 0 && !rolling;
    this.crouched = intent.crouch && this.grounded && control > 0;
    // Courir prime sur la marche accroupie, viser prime sur la course.
    const pace = this.aiming ? (this.crouched ? 1.3 : AIM_WALK) : this.crouched ? CROUCH_WALK : intent.run ? RUN : WALK;
    const top = pace * control;
    const response = !this.grounded ? 1.6 : this.stun > 0 ? 2.5 : 11;
    if (rolling) {
      this.roll -= h;
      const push = ROLL_SPEED * clamp(this.roll / ROLL_TIME + 0.35, 0, 1);
      this.vx = Math.sin(this.rollYaw) * push;
      this.vz = Math.cos(this.rollYaw) * push;
      this.yaw = dampAngle(this.yaw, this.rollYaw, 26, h);
      if (this.roll <= 0) this.rollRest = 0.35;
    } else {
      this.vx = damp(this.vx, intent.x * top, response, h);
      this.vz = damp(this.vz, intent.z * top, response, h);
      if (this.aiming) this.yaw = dampAngle(this.yaw, intent.face, 22, h);
      else if (control && Math.hypot(intent.x, intent.z) > 0.1) this.yaw = dampAngle(this.yaw, Math.atan2(intent.x, intent.z), 11, h);
    }
    if (intent.jump && this.grounded && control) {
      this.vy = JUMP;
      this.grounded = false;
    }
    this.vy -= GRAVITY * h;
    let x = this.x + this.vx * h;
    let z = this.z + this.vz * h;
    this.y += this.vy * h;

    let floor = this.city.layout.groundHeight(x, z);
    for (const v of vehicles) {
      const dx = x - v.x;
      const dz = z - v.z;
      if (dx * dx + dz * dz > 25) continue;
      const hit = circleVsObb(x, z, RADIUS, v.box);
      if (!hit) continue;
      // Hauteur de la surface sous les pieds : pavillon ou capot.
      const along = dx * v.forward.x + dz * v.forward.z;
      const { cabin } = v.spec;
      const surface = along < cabin.front + 0.2 && along > cabin.rear - 0.2 ? cabin.roof : cabin.belt + 0.05;
      if (this.y >= surface - 0.3) {
        floor = Math.max(floor, surface);
        continue;
      }
      x += hit.nx * hit.depth;
      z += hit.nz * hit.depth;
      const closing = (v.velocity.x - this.vx) * hit.nx + (v.velocity.z - this.vz) * hit.nz;
      if (closing > 4 && this.stun <= 0.2) {
        this.hurt((closing - 3) * 4.2);
        this.stun = 1.1 + closing * 0.05;
        this.vx = v.velocity.x * 0.8 + hit.nx * 2;
        this.vz = v.velocity.z * 0.8 + hit.nz * 2;
        this.vy = Math.min(5, 1.5 + closing * 0.22);
        this.grounded = false;
      } else if (closing > 0) {
        this.vx += hit.nx * closing;
        this.vz += hit.nz * closing;
      }
    }
    this.city.props.near(x, z, (p) => {
      const dx = x - p.x;
      const dz = z - p.z;
      const d = Math.hypot(dx, dz);
      const min = p.radius + RADIUS;
      if (d < min && d > 1e-4 && this.y < 0.9) {
        x += (dx / d) * (min - d);
        z += (dz / d) * (min - d);
      }
    });
    const solved = this.city.colliders.resolveCircle({ x, z }, RADIUS, this.y);
    const b = this.city.layout.bounds;
    this.x = clamp(solved.x, b.x0 + 0.4, b.x1 - 0.2);
    this.z = clamp(solved.z, b.z0 + 0.2, b.z1 - 0.2);

    if (this.y <= floor + 0.001 || (this.grounded && this.y < floor + 0.25 && this.vy <= 0)) {
      this.y = floor;
      this.vy = 0;
      this.grounded = true;
    } else {
      this.grounded = false;
    }
  }

  /** Met à jour l'animation ; renvoie true au moment où un pied touche le sol. */
  render(alpha: number, dt: number): boolean {
    const f = this.figure;
    f.x = lerp(this.px, this.x, alpha);
    f.z = lerp(this.pz, this.z, alpha);
    f.y = this.grounded ? damp(f.y, this.y, 22, dt) : lerp(this.py, this.y, alpha);
    f.yaw = lerpAngle(this.pyaw, this.yaw, alpha);
    const moving = this.mode === 'monte' ? WALK : this.mode === 'pied' ? Math.hypot(this.vx, this.vz) : 0;
    const gait = moving < WALK ? moving / WALK : 1 + (moving - WALK) / (RUN - WALK);
    f.gait = damp(f.gait, this.stun > 0 ? 0 : gait, 10, dt);
    const previous = f.phase;
    // Pas de côté : les jambes suivent le déplacement, le buste garde la visée.
    let stride = 0;
    let way = 1;
    if (this.aiming && moving > 0.3) {
      stride = wrapAngle(Math.atan2(this.vx, this.vz) - this.yaw);
      if (Math.abs(stride) > Math.PI / 2 + 0.1) {
        stride = wrapAngle(stride + Math.PI);
        way = -1;
      }
    }
    f.stride = damp(f.stride ?? 0, stride, 12, dt);
    const tucked = this.crouched && this.cover?.arrived === true;
    f.crouch = damp(f.crouch ?? 0, this.crouched ? (this.cover?.blind ? 0.6 : 1) : 0, 13, dt);
    f.tuck = damp(f.tuck ?? 0, tucked && !this.cover?.blind ? 1 : 0, 13, dt);
    f.phase += way * dt * (moving * 2.1 + (moving > 0.2 ? 2.4 : 0)) * (moving > 4 ? 0.82 : 1);
    f.pose = this.roll > 0 ? 'roulade' : this.stun > 0 || this.health <= 0 ? 'chute' : this.grounded ? 'debout' : 'air';
    if (this.roll > 0) f.tilt = (1 - this.roll / ROLL_TIME) * Math.PI * 2;
    else {
      if (f.tilt > 1.6) f.tilt = 0;
      f.tilt = damp(f.tilt, this.stun > 0.45 || this.health <= 0 ? -1.5 : 0, 8, dt);
    }
    return this.grounded && f.gait > 0.3 && Math.floor(previous / Math.PI) !== Math.floor(f.phase / Math.PI);
  }
}
