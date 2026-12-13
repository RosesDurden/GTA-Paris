import { Color } from 'three';
import { clamp, damp, dampAngle, wrapAngle, type Vec2 } from '../core/math';
import { randomLook, type Armed, type Figure, type Look, type Pose } from '../entities/Crowd';
import type { Player } from '../entities/Player';
import type { Vehicle } from '../entities/Vehicle';
import { WEAPONS, type GunId } from '../entities/Weapons';
import type { Ballistics, Point3, Target } from '../physics/Ballistics';
import { circleVsObb } from '../physics/Colliders';
import type { City } from '../world/City';
import type { Fleet, HumanObstacle } from './Fleet';
import { nextWaypoint } from './Pursuit';

/** Deux bandes rivales inventées, les hommes de main du commissaire, et la police. */
export type Faction = 'corbeaux' | 'canal' | 'milice' | 'police';
export type Purpose = 'repaire' | 'mission' | 'evenement' | 'equipage' | 'deroute';

export const FACTION_LABEL: Record<Faction, string> = {
  corbeaux: 'Les Corbeaux',
  canal: 'La bande du Canal',
  milice: 'Les hommes de Hautecour',
  police: 'La police',
};

export interface Squad {
  faction: Faction;
  home: Vec2;
  /** Distance maximale de poursuite autour de `home`. */
  leash: number;
  purpose: Purpose;
  /** Le groupe s'en prend au joueur. */
  hostile: boolean;
  members: Fighter[];
}

interface Foe extends Point3 {
  height: number;
  speed: number;
  vehicle: Vehicle | null;
  ref: object;
  faction: Faction | null;
  /** Le joueur est plaqué contre un abri. */
  covered?: boolean;
}

interface Cover extends Vec2 {
  low: boolean;
  /** Vecteur latéral pour se pencher derrière un obstacle haut. */
  sx: number;
  sz: number;
}

export class Fighter implements Figure {
  y = 0;
  yaw = Math.random() * 6.28;
  phase = Math.random() * 6.28;
  gait = 0;
  pose: Pose = 'debout';
  tilt = 0;
  crouch = 0;
  stride = 0;
  readonly armed: Armed;
  health = 100;
  armor = 0;
  dead = false;
  /** Temps écoulé depuis la mise hors de combat. */
  down = 0;
  /** Joueur en vue : alimente la police. */
  seesPlayer = false;
  target: Foe | null = null;
  lastSeen: Vec2 | null = null;
  visible = false;
  unseen = 0;
  think = Math.random() * 0.4;
  reaction = 0;
  magazine: number;
  burst = 0;
  cooldown = 0;
  reload = 0;
  flinch = 0;
  up = true;
  peek = 0;
  cover: Cover | null = null;
  replan = 0;
  goal: Vec2 | null = null;
  /** Détour par un carrefour quand un immeuble barre le chemin. */
  detour: Vec2 | null = null;
  vx = 0;
  vz = 0;
  slide = Math.random() < 0.5 ? -1 : 1;
  boss = false;

  constructor(
    public x: number,
    public z: number,
    readonly weapon: GunId,
    readonly look: Look,
    readonly squad: Squad,
  ) {
    this.armed = { weapon, aim: 0, pitch: 0, recoil: 0, reload: 0 };
    this.magazine = WEAPONS[weapon].magazine;
  }

  get height(): number {
    return 1.76 - this.crouch * 0.62;
  }
}

export interface FighterEvents {
  fire(f: Fighter, from: Point3, dir: Point3): void;
  killed(f: Fighter, byPlayer: boolean): void;
  reloaded(f: Fighter): void;
}

const RADIUS = 0.32;
const SIGHT = 62;
const MAX_ATTACKERS = 4;
const BODY_TIME = 26;

const OUTFITS: Record<Faction, () => Partial<Look>> = {
  corbeaux: () => ({
    top: new Color('#1d1b22'),
    bottom: new Color('#24242a'),
    vest: new Color('#5c2a78'),
    scarf: new Color('#7a3aa0'),
    hat: Math.random() < 0.5 ? new Color('#17161b') : null,
    coat: false,
  }),
  canal: () => ({
    top: new Color('#3b4a3c'),
    bottom: new Color('#4b4236'),
    vest: new Color('#c8641c'),
    scarf: new Color('#d9772a'),
    hat: Math.random() < 0.5 ? new Color('#8a4a1e') : null,
    coat: false,
  }),
  milice: () => ({
    top: new Color('#3a3f45'),
    bottom: new Color('#26282c'),
    vest: new Color('#14161a'),
    scarf: null,
    hat: Math.random() < 0.7 ? new Color('#14161a') : null,
    coat: false,
  }),
  police: () => ({
    top: new Color('#22345c'),
    bottom: new Color('#171d2e'),
    shoes: new Color('#101114'),
    hat: new Color('#16213d'),
    scarf: null,
    coat: false,
  }),
};

/** Combattants à pied : bandes et policiers qui cherchent un abri, ripostent et manœuvrent. */
export class FighterSystem {
  readonly all: Fighter[] = [];
  readonly squads: Squad[] = [];
  /** La police a ordre de tirer sur le joueur. */
  policeEngages = false;
  /** La police recherche le joueur (pour l'approche en vue d'une interpellation). */
  policeSeeks = false;
  private attackers = 0;
  private readonly foes: Foe[] = [];
  private playerFoe: Foe | null = null;

  constructor(
    private readonly city: City,
    private readonly fleet: Fleet,
    private readonly ballistics: Ballistics,
    private readonly events: FighterEvents,
  ) {}

  squad(faction: Faction, home: Vec2, leash: number, purpose: Purpose, hostile = false): Squad {
    const s: Squad = { faction, home: { x: home.x, z: home.z }, leash, purpose, hostile, members: [] };
    this.squads.push(s);
    return s;
  }

  spawn(squad: Squad, at: Vec2, weapon: GunId, options: { health?: number; armor?: number; boss?: boolean; look?: Look } = {}): Fighter {
    const free = this.city.colliders.resolveCircle(at, RADIUS);
    const look: Look = { ...randomLook(), ...OUTFITS[squad.faction]() };
    if (squad.faction === 'police' && options.armor) look.vest = new Color('#0e1424');
    if (options.look) Object.assign(look, options.look);
    else if (options.boss) {
      look.scale = 1.12;
      look.hat = new Color('#c9a227');
    }
    const f = new Fighter(free.x, free.z, weapon, look, squad);
    f.y = this.city.layout.groundHeight(f.x, f.z);
    f.health = options.health ?? 100;
    f.armor = options.armor ?? 0;
    f.boss = options.boss ?? false;
    squad.members.push(f);
    this.all.push(f);
    return f;
  }

  remove(f: Fighter): void {
    const k = this.all.indexOf(f);
    if (k >= 0) this.all.splice(k, 1);
    const m = f.squad.members.indexOf(f);
    if (m >= 0) f.squad.members.splice(m, 1);
  }

  dissolve(squad: Squad): void {
    for (const m of [...squad.members]) this.remove(m);
    const k = this.squads.indexOf(squad);
    if (k >= 0) this.squads.splice(k, 1);
  }

  /** Mission terminée : les survivants baissent les armes, s'enfuient et disparaissent. */
  disperse(squad: Squad): void {
    squad.purpose = 'deroute';
    squad.hostile = false;
    for (const m of squad.members) if (!m.dead) this.forget(m);
  }

  targets(out: Target[]): void {
    for (const f of this.all) if (!f.dead) out.push({ x: f.x, y: f.y, z: f.z, height: f.height, owner: f });
  }

  humans(out: HumanObstacle[]): void {
    for (const f of this.all) if (!f.dead) out.push({ x: f.x, z: f.z, isPlayer: false });
  }

  hostileToPlayer(f: Fighter): boolean {
    return f.squad.faction === 'police' ? this.policeEngages : f.squad.hostile;
  }

  /** Un tir du joueur met en alerte les bandes toutes proches. */
  provoke(x: number, z: number, radius: number): void {
    for (const s of this.squads) {
      if (s.faction === 'police' || s.hostile || s.purpose === 'deroute') continue;
      if (s.members.some((m) => !m.dead && Math.hypot(m.x - x, m.z - z) < radius)) s.hostile = true;
    }
  }

  damage(f: Fighter, amount: number, byPlayer: boolean, dir: Vec2): void {
    if (f.dead) return;
    if (byPlayer && f.squad.faction !== 'police' && f.squad.purpose !== 'deroute') f.squad.hostile = true;
    if (f.armor > 0) {
      const absorbed = Math.min(f.armor, amount * 0.6);
      f.armor -= absorbed;
      amount -= absorbed;
    }
    f.health -= amount;
    f.flinch = f.boss ? 0.08 : 0.26;
    if (f.health > 0) return;
    f.dead = true;
    f.pose = 'chute';
    f.crouch = 0;
    f.vx = dir.x * 2.2;
    f.vz = dir.z * 2.2;
    f.yaw = Math.atan2(-dir.x, -dir.z);
    this.events.killed(f, byPlayer);
  }

  update(dt: number, player: Player, playerActive: boolean): void {
    this.foes.length = 0;
    const p = player.position;
    const driving = player.mode === 'conduit';
    this.playerFoe = playerActive
      ? {
          x: p.x,
          z: p.z,
          y: driving ? 0 : player.y,
          height: driving ? 1.5 : player.height,
          speed: player.speed,
          vehicle: driving ? player.vehicle : null,
          ref: player,
          faction: null,
          covered: player.cover !== null,
        }
      : null;
    for (const f of this.all) {
      if (!f.dead && f.squad.purpose !== 'deroute') this.foes.push({ x: f.x, y: f.y, z: f.z, height: f.height, speed: Math.hypot(f.vx, f.vz), vehicle: null, ref: f, faction: f.squad.faction });
    }
    this.attackers = 0;
    for (const f of [...this.all]) {
      if (!f.dead) {
        const away = Math.hypot(f.x - p.x, f.z - p.z);
        if (f.squad.purpose === 'deroute') this.flee(f, p, away, dt);
        else if (f.squad.purpose === 'evenement' && away > 165) this.remove(f);
        else this.step(f, dt);
        continue;
      }
      this.fall(f, dt);
      if (f.down > BODY_TIME || (f.down > 6 && Math.hypot(f.x - p.x, f.z - p.z) > 70)) this.remove(f);
    }
    for (let k = this.squads.length - 1; k >= 0; k--) {
      const s = this.squads[k] as Squad;
      if (s.purpose !== 'equipage' && s.members.length === 0) this.squads.splice(k, 1);
    }
  }

  private flee(f: Fighter, p: Vec2, away: number, dt: number): void {
    if (away > 55) {
      this.remove(f);
      return;
    }
    const k = 12 / (away || 1);
    this.move(f, { x: f.x + (f.x - p.x) * k, z: f.z + (f.z - p.z) * k }, 5.4, dt);
    if (!f.dead) this.animate(f, false, false, dt);
  }

  private fall(f: Fighter, dt: number): void {
    f.down += dt;
    f.tilt = damp(f.tilt, -1.52, 7, dt);
    f.vx = damp(f.vx, 0, 5, dt);
    f.vz = damp(f.vz, 0, 5, dt);
    if (Math.abs(f.vx) + Math.abs(f.vz) < 0.02) return;
    const s = this.city.colliders.resolveCircle({ x: f.x + f.vx * dt, z: f.z + f.vz * dt }, RADIUS);
    f.x = s.x;
    f.z = s.z;
    f.y = damp(f.y, this.city.layout.groundHeight(f.x, f.z), 12, dt);
  }

  private sees(f: Fighter, foe: Foe): boolean {
    return this.ballistics.clear({ x: f.x, y: f.y + 1.52, z: f.z }, { x: foe.x, y: foe.y + foe.height * 0.82, z: foe.z }, foe.vehicle);
  }

  /** Choisit la cible la plus proche en vue. */
  private acquire(f: Fighter): void {
    const { faction } = f.squad;
    let best: Foe | null = null;
    let bestD = SIGHT;
    const consider = (foe: Foe, bias: number): boolean => {
      const d = Math.hypot(foe.x - f.x, foe.z - f.z) * bias;
      if (d >= bestD || !this.sees(f, foe)) return false;
      bestD = d;
      best = foe;
      return true;
    };
    for (const foe of this.foes) if (foe.faction !== faction) consider(foe, 1);
    f.seesPlayer = false;
    const pf = this.playerFoe;
    if (pf) {
      // Les bandes en mission visent d'abord le joueur.
      if (this.hostileToPlayer(f)) f.seesPlayer = consider(pf, f.squad.purpose === 'mission' ? 0.5 : 0.85);
      else if (faction === 'police' && this.policeSeeks) f.seesPlayer = Math.hypot(pf.x - f.x, pf.z - f.z) < SIGHT && this.sees(f, pf);
    }
    const previous = f.target;
    const found = best as Foe | null;
    f.visible = found !== null;
    if (found) {
      if (!previous || previous.ref !== found.ref || f.unseen > 2.5) f.reaction = 0.35 + Math.random() * 0.55;
      f.target = found;
      f.lastSeen = { x: found.x, z: found.z };
      f.unseen = 0;
    } else if (previous && f.unseen > 14) {
      this.forget(f);
    }
  }

  private forget(f: Fighter): void {
    f.target = null;
    f.visible = false;
    f.lastSeen = null;
    f.cover = null;
    f.replan = 0;
  }

  /** Abri proche qui s'interpose entre le combattant et sa cible. */
  private findCover(f: Fighter, foe: Vec2): Cover | null {
    const [near, far] = WEAPONS[f.weapon].comfort;
    const obstacles: { x: number; z: number; hx: number; hz: number; cos: number; sin: number; low: boolean }[] = [];
    for (const v of this.fleet.vehicles) {
      if (Math.abs(v.speed) > 1 || v.fire !== null || Math.hypot(v.x - f.x, v.z - f.z) > 16) continue;
      obstacles.push({ ...v.box, low: true });
    }
    this.city.colliders.query(f.x - 13, f.z - 13, f.x + 13, f.z + 13, (o) => {
      if (!o.opaque && Math.max(o.hx, o.hz) < 4) obstacles.push({ x: o.x, z: o.z, hx: o.hx, hz: o.hz, cos: o.cos, sin: o.sin, low: o.height < 1.5 });
    });
    let best: Cover | null = null;
    let bestScore = 15;
    for (const o of obstacles) {
      const dx = o.x - foe.x;
      const dz = o.z - foe.z;
      const d = Math.hypot(dx, dz);
      if (d < 4 || d > 48) continue;
      const ux = dx / d;
      const uz = dz / d;
      const reach = Math.abs(ux * o.cos - uz * o.sin) * o.hx + Math.abs(ux * o.sin + uz * o.cos) * o.hz;
      const c: Cover = { x: o.x + ux * (reach + 0.5), z: o.z + uz * (reach + 0.5), low: o.low, sx: -uz, sz: ux };
      const range = d + reach;
      const misfit = range < near ? (near - range) * 1.2 : range > far ? (range - far) * 0.5 : 0;
      const score = Math.hypot(c.x - f.x, c.z - f.z) + misfit + Math.random() * 4;
      if (score >= bestScore) continue;
      if (this.all.some((m) => m !== f && !m.dead && m.cover && Math.hypot(m.cover.x - c.x, m.cover.z - c.z) < 1.1)) continue;
      if (this.city.colliders.overlaps(c.x, c.z, 0.28)) continue;
      bestScore = score;
      best = c;
    }
    return best;
  }

  private plan(f: Fighter, foe: Vec2): void {
    f.replan = 3.5 + Math.random() * 3.5;
    f.cover = Math.random() < 0.8 ? this.findCover(f, foe) : null;
    if (f.cover) return;
    // Pas d'abri : déplacement latéral en gardant une distance confortable.
    const dx = f.x - foe.x;
    const dz = f.z - foe.z;
    const [near, far] = WEAPONS[f.weapon].comfort;
    const wanted = clamp(Math.hypot(dx, dz), near, far);
    const a = Math.atan2(dx, dz) + (Math.random() - 0.5) * 1.1;
    f.goal = { x: foe.x + Math.sin(a) * wanted, z: foe.z + Math.cos(a) * wanted };
    f.replan = 1.4 + Math.random() * 1.6;
  }

  private step(f: Fighter, dt: number): void {
    const { squad } = f;
    f.think -= dt;
    f.replan -= dt;
    f.peek -= dt;
    f.cooldown -= dt;
    f.reaction -= dt;
    f.flinch = Math.max(0, f.flinch - dt);
    if (!f.visible) f.unseen += dt;
    const thinking = f.think <= 0;
    if (thinking) {
      f.think = 0.28 + Math.random() * 0.14;
      this.acquire(f);
    }
    if (f.reload > 0) {
      f.reload -= dt;
      if (f.reload <= 0) f.magazine = WEAPONS[f.weapon].magazine;
    }

    // La cible est suivie en continu entre deux réflexions.
    if (f.target) {
      const { ref } = f.target;
      const live = ref === this.playerFoe?.ref ? this.playerFoe : (this.foes.find((o) => o.ref === ref) ?? null);
      if (!live || (live === this.playerFoe && !this.hostileToPlayer(f)) || (ref as Fighter).dead) {
        this.forget(f);
      } else {
        f.target = live;
        if (f.visible) f.lastSeen = { x: live.x, z: live.z };
      }
    }

    let speed = 0;
    let destination: Vec2 | null = null;
    let crouch = false;
    let raise = false;
    const pf = this.playerFoe;

    if (f.target && f.lastSeen) {
      const foe = f.target;
      const d = Math.hypot(foe.x - f.x, foe.z - f.z);
      // Un joueur à l'abri fixe ses adversaires : certains le débordent, les autres attendent plus longtemps.
      const patience = foe.covered ? (f.slide > 0 ? 8 : 13) : 2.2;
      if (f.unseen > patience) {
        // Cible perdue : avance vers sa dernière position, sans s'éloigner du repaire.
        const strayed = Math.hypot(f.lastSeen.x - squad.home.x, f.lastSeen.z - squad.home.z) > squad.leash;
        f.cover = null;
        destination = strayed ? squad.home : f.lastSeen;
        speed = 3.6;
        raise = f.unseen < patience + 3;
        if (Math.hypot(f.x - f.lastSeen.x, f.z - f.lastSeen.z) < 2.5) f.unseen += dt * 4;
      } else {
        if (f.replan <= 0) this.plan(f, foe);
        if (f.peek <= 0) {
          f.up = !f.up;
          f.peek = f.up ? 1.3 + Math.random() * 1.5 : 0.8 + Math.random() * 1.1;
        }
        if (f.reload > 0) f.up = false;
        const c = f.cover;
        if (c) {
          const lean = c.low || !f.up ? 0 : 0.62 * f.slide;
          destination = { x: c.x + c.sx * lean, z: c.z + c.sz * lean };
          const away = Math.hypot(destination.x - f.x, destination.z - f.z);
          const arrived = away < 0.9;
          speed = arrived ? (away > 0.12 ? 1.4 : 0) : 4.9;
          crouch = arrived && c.low && !f.up;
          raise = arrived ? f.up : away < 5;
        } else {
          destination = f.goal;
          speed = 2.2;
          raise = true;
        }
        if (raise && f.reaction <= 0 && f.flinch <= 0 && f.visible) this.shoot(f, foe, d);
      }
    } else if (squad.faction === 'police' && this.policeSeeks && pf) {
      // Interpellation : s'approche arme basse.
      const d = Math.hypot(pf.x - f.x, pf.z - f.z);
      destination = d > 2.4 ? pf : null;
      speed = d > 6 ? 5.2 : 2.6;
    } else {
      const d = Math.hypot(squad.home.x - f.x, squad.home.z - f.z);
      if ((squad.purpose === 'mission' || squad.purpose === 'equipage') && squad.hostile && pf) {
        // En mission, la bande vient au contact.
        destination = pf;
        speed = 3.9;
      } else if (d > 5.5 && squad.leash < Infinity) {
        destination = squad.home;
        speed = 1.6;
      } else {
        f.phase += dt * 1.4;
        f.yaw = dampAngle(f.yaw, Math.atan2(squad.home.x - f.x, squad.home.z - f.z), 2, dt);
      }
    }
    if (f.flinch > 0) speed *= 0.25;
    if (thinking) {
      const blocked = destination !== null && this.city.colliders.raycast(f, destination, 0.3) !== Infinity;
      f.detour = blocked && destination ? nextWaypoint(this.city, f, destination, 4) : null;
    }
    this.move(f, destination && f.detour ? f.detour : destination, speed, dt);
    if (!f.dead) this.animate(f, raise, crouch, dt);
  }

  private animate(f: Fighter, raise: boolean, crouch: boolean, dt: number): void {
    const moving = Math.hypot(f.vx, f.vz);
    let stride = 0;
    let way = 1;
    if (f.target && f.visible && raise) {
      const dx = f.target.x - f.x;
      const dz = f.target.z - f.z;
      f.yaw = dampAngle(f.yaw, Math.atan2(dx, dz), 12, dt);
      f.armed.pitch = Math.atan2(1.42 + f.y - (f.target.y + f.target.height * 0.7), Math.hypot(dx, dz));
      if (moving > 0.4) {
        stride = wrapAngle(Math.atan2(f.vx, f.vz) - f.yaw);
        if (Math.abs(stride) > Math.PI / 2 + 0.1) {
          stride = wrapAngle(stride + Math.PI);
          way = -1;
        }
      }
    } else if (moving > 0.3) {
      f.yaw = dampAngle(f.yaw, Math.atan2(f.vx, f.vz), 10, dt);
    }
    f.stride = damp(f.stride, stride, 10, dt);
    f.crouch = damp(f.crouch, crouch ? 1 : 0, 10, dt);
    f.armed.aim = damp(f.armed.aim, raise && f.visible ? 1 : 0, 11, dt);
    f.armed.recoil = damp(f.armed.recoil, 0, 14, dt);
    f.armed.reload = f.reload > 0 ? clamp(1 - f.reload / (WEAPONS[f.weapon].reload * 1.25), 0.01, 1) : 0;
    f.gait = damp(f.gait, moving < 2.4 ? moving / 2.4 : 1 + (moving - 2.4) / 4, 9, dt);
    f.phase += way * dt * (moving * 2.1 + (moving > 0.2 ? 2.4 : 0)) * (moving > 4 ? 0.82 : 1);
    f.y = damp(f.y, this.city.layout.groundHeight(f.x, f.z), 14, dt);
  }

  private shoot(f: Fighter, foe: Foe, d: number): void {
    const spec = WEAPONS[f.weapon];
    if (f.reload > 0 || d > spec.range) return;
    if (foe === this.playerFoe) this.attackers++;
    if (f.cooldown > 0) return;
    if (f.magazine <= 0) {
      f.reload = spec.reload * 1.25;
      this.events.reloaded(f);
      return;
    }
    if (f.burst <= 0) f.burst = spec.auto ? 3 + Math.floor(Math.random() * 5) : 1 + Math.floor(Math.random() * 3);
    f.burst--;
    f.magazine--;
    // Les adversaires tirent par rafales, moins vite que l'arme ne le permet.
    f.cooldown = f.burst > 0 ? (spec.auto ? 1.25 / spec.rate : 0.34 + Math.random() * 0.15) : (f.boss ? 0.45 : 0.75) + Math.random() * 0.9;
    if (spec.pellets > 1) f.cooldown = Math.max(f.cooldown, 1.1);
    f.armed.recoil = 1;

    const from = { x: f.x + Math.sin(f.yaw) * 0.45, y: f.y + 1.42 - f.crouch * 0.45, z: f.z + Math.cos(f.yaw) * 0.45 };
    let dx = foe.x - from.x;
    let dy = foe.y + foe.height * (foe.vehicle ? 0.75 : 0.66) - from.y;
    let dz = foe.z - from.z;
    const l = Math.hypot(dx, dy, dz) || 1;
    // Au-delà de quelques tireurs simultanés, les autres ne font que maintenir la pression.
    const crowd = foe === this.playerFoe && this.attackers > MAX_ATTACKERS ? 2.4 : 1;
    const spread = (f.boss ? 0.03 : 0.045) * crowd + foe.speed * 0.0052;
    const bell = (): number => (Math.random() + Math.random() + Math.random() - 1.5) * 1.15;
    dx = dx / l + bell() * spread;
    dy = dy / l + bell() * spread * 0.7;
    dz = dz / l + bell() * spread;
    const n = Math.hypot(dx, dy, dz);
    this.events.fire(f, from, { x: dx / n, y: dy / n, z: dz / n });
  }

  private move(f: Fighter, to: Vec2 | null, speed: number, dt: number): void {
    let wx = 0;
    let wz = 0;
    if (to && speed > 0) {
      const dx = to.x - f.x;
      const dz = to.z - f.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.1) {
        const v = Math.min(speed, d * 6);
        wx = (dx / d) * v;
        wz = (dz / d) * v;
      }
    }
    for (const o of this.all) {
      if (o === f || o.dead) continue;
      const dx = f.x - o.x;
      const dz = f.z - o.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > 1 || d2 < 1e-6) continue;
      const d = Math.sqrt(d2);
      wx += (dx / d) * (1 - d) * 2.5;
      wz += (dz / d) * (1 - d) * 2.5;
    }
    f.vx = damp(f.vx, wx, 9, dt);
    f.vz = damp(f.vz, wz, 9, dt);
    let x = f.x + f.vx * dt;
    let z = f.z + f.vz * dt;
    for (const v of this.fleet.vehicles) {
      if ((x - v.x) ** 2 + (z - v.z) ** 2 > 14) continue;
      const hit = circleVsObb(x, z, RADIUS, v.box);
      if (!hit) continue;
      const impact = Math.hypot(v.velocity.x, v.velocity.z);
      if (impact > 4.5) {
        this.damage(f, impact * 11, v.driver === 'joueur', { x: v.velocity.x / impact, z: v.velocity.z / impact });
        f.vx = v.velocity.x * 0.7;
        f.vz = v.velocity.z * 0.7;
        return;
      }
      x += hit.nx * hit.depth;
      z += hit.nz * hit.depth;
      // Contourne la carrosserie au lieu de pousser contre elle.
      if (wx * hit.nx + wz * hit.nz < -0.4 * speed) {
        x -= hit.nz * f.slide * speed * dt;
        z += hit.nx * f.slide * speed * dt;
      }
    }
    const solved = this.city.colliders.resolveCircle({ x, z }, RADIUS);
    const pushX = solved.x - x;
    const pushZ = solved.z - z;
    const push = Math.hypot(pushX, pushZ);
    if (push > 1e-4 && speed > 0 && (wx * pushX + wz * pushZ) / push < -0.5 * speed) {
      solved.x -= (pushZ / push) * f.slide * speed * dt;
      solved.z += (pushX / push) * f.slide * speed * dt;
    }
    const b = this.city.layout.bounds;
    f.x = clamp(solved.x, b.x0 + 0.5, b.x1 - 0.4);
    f.z = clamp(solved.z, b.z0 + 0.4, b.z1 - 0.4);
    // Bloqué trop longtemps : essaie l'autre côté.
    if (speed > 2 && Math.hypot(f.vx, f.vz) < speed * 0.3 && Math.random() < dt * 0.5) f.slide *= -1;
  }
}
