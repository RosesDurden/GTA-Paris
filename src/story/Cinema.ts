import { Vector3, type PerspectiveCamera } from 'three';
import { clamp, damp, dampAngle, type Vec2 } from '../core/math';
import type { Input } from '../core/Input';
import type { Figure, Gesture, Look } from '../entities/Crowd';
import type { GunId } from '../entities/Weapons';
import type { AudioSystem, Mood } from '../systems/AudioSystem';
import type { Effects } from '../systems/Effects';
import type { CinemaView } from '../ui/CinemaView';
import type { City } from '../world/City';
import type { Stage } from './Stage';

/** Personnage du récit. */
export interface Role {
  name: string;
  look: Look;
  /** Hauteur de la voix, en hertz. */
  voice: number;
}

/** Indication de jeu donnée à un acteur. Positions en repère du plateau. */
export interface Cue {
  at?: [number, number];
  to?: [number, number];
  run?: boolean;
  /** Angle en degrés, ou acteur regardé. */
  face?: number | string;
  gesture?: Gesture | null;
  weapon?: GunId | null;
  aim?: boolean;
  /** À genoux, blessé. */
  kneel?: boolean;
  fall?: boolean;
  fire?: boolean;
  hide?: boolean;
}

/** Cadrage : automatique d'après les acteurs, ou explicite dans le plateau ou dans la ville. */
export type Framing =
  | ['gros', string]
  | ['epaule', string, string]
  | ['deux', string, string]
  | ['large', number?]
  /** Positions (x, z, hauteur) de la caméra et du point visé, au début puis à la fin. */
  | ['ville', [number, number, number], [number, number, number], [number, number, number], [number, number, number]];

export interface Beat {
  plan?: Framing;
  time?: number;
  fov?: number;
  do?: Record<string, Cue>;
  title?: [string, string];
  /** Répliques : sans `plan`, la caméra choisit un cadrage pour chacune. */
  say?: [string, string][];
  mood?: Mood | null;
  /** Mini-jeu : la scène attend que le joueur ait tapé ce texte. */
  type?: string;
  /** Le joueur doit appuyer sur une touche ; sans `window`, il a tout son temps. */
  press?: { key: string; label: string; window?: number };
  /** Plan joué seulement si le joueur a réagi à temps (`hit`) ou non (`miss`). */
  when?: 'hit' | 'miss';
}

export interface SceneSpec {
  /** Nom d'un plateau, ou « ici » pour le trottoir le plus proche. */
  stage: string;
  cast: Record<string, Cue>;
  cars?: { kind: 'berline' | 'sportive' | 'police' | 'fourgon' | 'taxi'; paint: string; a: number }[];
  mood?: Mood;
  beats: Beat[];
  /** Personnages qui restent sur place après la scène. */
  keep?: string[];
  /** Place du joueur à la reprise. */
  end?: { at: [number, number]; face: number };
}

interface Actor {
  role: Role;
  figure: Figure;
  target: Vec2 | null;
  run: boolean;
  face: number | string;
  aim: boolean;
  kneel: boolean;
  gesture: Gesture | null;
  hidden: boolean;
  blink: number;
}

/** Un plan : une indication de scène, éventuellement avec une réplique. */
interface Shot {
  beat: Beat;
  first: boolean;
  line: [string, string] | null;
  plan: Framing;
  duration: number;
}

/** Lettre sans accent ni casse : taper « e » suffit pour « é ». */
const plain = (c: string): string => c.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const smooth = (t: number): number => t * t * (3 - 2 * t);
const HEAD = 1.58;

/** Met en scène acteurs, cadrages et dialogues pendant que la ville continue de vivre. */
export class Cinema {
  readonly figures: Figure[] = [];
  private readonly actors = new Map<string, Actor>();
  private shots: Shot[] = [];
  private index = 0;
  private clock = 0;
  private time = 0;
  private stage: Stage | null = null;
  private done: (() => void) | null = null;
  private blip = 0;
  private closing = -1;
  private readonly eye = new Vector3();
  private readonly look = new Vector3();
  private fov = 40;
  private typed = 0;
  private answer: 'hit' | 'miss' | null = null;
  private released = false;

  constructor(
    private readonly city: City,
    private readonly roles: Record<string, Role>,
    private readonly effects: Effects,
    private readonly audio: AudioSystem,
    private readonly view: CinemaView,
  ) {}

  get active(): boolean {
    return this.done !== null;
  }

  /** Centre de la scène : les passants trop proches sont masqués. */
  get center(): Vec2 | null {
    return this.active ? this.stage : null;
  }

  /** Personnages encore en place, à afficher comme figurants dans leur attitude finale. */
  cast(ids: readonly string[]): Figure[] {
    return ids.flatMap((id) => {
      const a = this.actors.get(id);
      if (!a) return [];
      // Scène passée : les indications restantes sont appliquées d'un coup.
      for (const shot of this.shots.slice(this.index + 1)) {
        const cue = shot.first ? shot.beat.do?.[id] : undefined;
        if (cue) this.direct(a, { ...cue, fire: false });
      }
      const f = a.figure;
      if (a.target) Object.assign(f, a.target);
      return [Object.assign(f, { gesture: null, gait: 0, talk: 0, blink: false, crouch: a.kneel ? 1 : 0, yaw: this.heading(a) })];
    });
  }

  play(scene: SceneSpec, stage: Stage, done: () => void): void {
    this.stage = stage;
    this.done = done;
    this.actors.clear();
    for (const [id, cue] of Object.entries(scene.cast)) {
      const role = this.roles[id];
      if (!role) throw new Error(`Personnage inconnu : ${id}`);
      const figure: Figure = { x: 0, y: 0, z: 0, yaw: stage.heading(180), phase: Math.random() * 6, gait: 0, pose: 'debout', tilt: 0, look: role.look, crouch: 0, stride: 0, gesture: null, armed: null };
      const actor: Actor = { role, figure, target: null, run: false, face: 180, aim: false, kneel: false, gesture: null, hidden: false, blink: Math.random() * 3 };
      this.actors.set(id, actor);
      this.direct(actor, cue);
    }
    for (const a of this.actors.values()) a.figure.yaw = this.heading(a);
    const faces = new Map([...this.actors].map(([id, a]) => [id, a.face]));
    this.shots = scene.beats.flatMap((b) => {
      for (const [id, cue] of Object.entries(b.do ?? {})) if (cue.face !== undefined) faces.set(id, cue.face);
      return this.cut(b, faces);
    });
    this.index = 0;
    this.clock = 0;
    this.time = 0;
    this.closing = -1;
    this.answer = null;
    this.view.open();
    this.audio.setMood(scene.mood ?? 'calme');
    this.enter();
  }

  /** Découpe une indication en plans, un par réplique. */
  private cut(beat: Beat, faces: ReadonlyMap<string, number | string>): Shot[] {
    const lines = beat.say ?? [];
    if (!lines.length) return [{ beat, first: true, line: null, plan: beat.plan ?? ['large'], duration: beat.time ?? 2.5 }];
    return lines.map((line, k) => ({
      beat,
      first: k === 0,
      line,
      plan: beat.plan ?? this.autoPlan(line[0], k, faces),
      duration: Math.max(1.7, 1 + line[1].length * 0.056),
    }));
  }

  /** Champ, gros plan, champ, plan à deux : l'interlocuteur est celui que regarde l'orateur. */
  private autoPlan(speaker: string, k: number, faces: ReadonlyMap<string, number | string>): Framing {
    // Didascalie ou voix hors champ : plan large, faute de visage à cadrer.
    if (!this.actors.get(speaker) || this.actors.get(speaker)?.hidden) return ['large', k % 2 ? 1 : -1];
    const face = faces.get(speaker);
    const other = typeof face === 'string' ? face : [...this.actors.keys()].find((id) => id !== speaker && !this.actors.get(id)?.hidden);
    if (!other) return ['gros', speaker];
    return k % 4 === 3 ? ['deux', speaker, other] : k % 4 === 1 ? ['gros', speaker] : ['epaule', other, speaker];
  }

  private direct(a: Actor, cue: Cue): void {
    const stage = this.stage as Stage;
    const f = a.figure;
    if (cue.at) {
      const p = stage.at(...cue.at);
      f.x = p.x;
      f.z = p.z;
      f.y = this.city.layout.groundHeight(p.x, p.z);
      a.target = null;
    }
    if (cue.to) a.target = stage.at(...cue.to);
    if (cue.run !== undefined) a.run = cue.run;
    if (cue.face !== undefined) a.face = cue.face;
    if (cue.gesture !== undefined) a.gesture = cue.gesture;
    if (cue.weapon !== undefined) f.armed = cue.weapon ? { weapon: cue.weapon, aim: 0, pitch: 0, recoil: 0, reload: 0 } : null;
    if (cue.aim !== undefined) a.aim = cue.aim;
    if (cue.kneel !== undefined) a.kneel = cue.kneel;
    if (cue.hide !== undefined) a.hidden = cue.hide;
    if (cue.fall) f.pose = 'chute';
    if (cue.fire && f.armed) {
      f.armed.recoil = 1;
      const d = { x: Math.sin(f.yaw), y: 0, z: Math.cos(f.yaw) };
      this.effects.shot(f.x + d.x * 0.8, f.y + 1.42, f.z + d.z * 0.8, d, 9, true);
      this.audio.gunshot(f.armed.weapon as GunId, 5);
    }
  }

  private enter(): void {
    const shot = this.shots[this.index];
    if (!shot) return;
    this.clock = 0;
    this.blip = 0;
    this.typed = 0;
    this.released = false;
    if (shot.beat.press) this.answer = null;
    if (shot.first) {
      for (const [id, cue] of Object.entries(shot.beat.do ?? {})) {
        const a = this.actors.get(id);
        if (a) this.direct(a, cue);
      }
      if (shot.beat.mood !== undefined) this.audio.setMood(shot.beat.mood);
    }
    this.view.title(shot.beat.title ?? null);
    this.view.line(shot.line ? (this.roles[shot.line[0]]?.name ?? '') : '', shot.line?.[1] ?? '');
  }

  private heading(a: Actor): number {
    if (typeof a.face === 'number') return (this.stage as Stage).heading(a.face);
    const o = this.actors.get(a.face)?.figure;
    return o ? Math.atan2(o.x - a.figure.x, o.z - a.figure.z) : a.figure.yaw;
  }

  update(dt: number, input: Input): void {
    if (!this.active) return;
    this.time += dt;
    this.clock += dt;
    if (input.consume('Enter') && this.closing < 0) this.closing = 0.45;
    const next = input.consume('Space') || input.consume('tir');
    const shot = this.shots[this.index];
    const speaker = shot?.line?.[0];
    this.figures.length = 0;
    for (const [id, a] of this.actors) {
      this.animate(a, dt, id === speaker);
      if (!a.hidden) this.figures.push(a.figure);
    }
    if (shot?.line) {
      // Murmure de voix : une syllabe toutes les quelques lettres.
      const voice = this.roles[shot.line[0]]?.voice ?? 160;
      const spoken = this.clock < shot.duration - 0.7;
      this.blip -= dt;
      if (voice > 0 && spoken && this.blip <= 0) {
        this.blip = 0.085 + Math.random() * 0.07;
        this.audio.babble(voice);
      }
    }
    const waiting = this.interact(shot, input);
    if (this.closing < 0 && !waiting && (this.clock >= (shot?.duration ?? 0) || (next && this.clock > 0.25))) {
      if (this.index < this.shots.length - 1) {
        this.index++;
        while (this.index < this.shots.length - 1 && this.skipped(this.shots[this.index] as Shot)) this.index++;
        if (this.skipped(this.shots[this.index] as Shot)) this.closing = 0.45;
        else this.enter();
      } else this.closing = 0.45;
    }
    if (this.closing >= 0) {
      this.closing -= dt;
      if (this.closing < 0) {
        this.finish();
        return;
      }
    }
    this.view.black(this.closing >= 0 ? 1 - this.closing / 0.45 : clamp(1 - this.time / 0.8, 0, 1));
  }

  private skipped(shot: Shot): boolean {
    return shot.beat.when !== undefined && shot.beat.when !== this.answer;
  }

  /** Mini-jeux du plan courant ; vrai tant que le joueur n'a pas fini. */
  private interact(shot: Shot | undefined, input: Input): boolean {
    const beat = shot?.beat;
    if (!shot || (!beat?.type && !beat?.press)) {
      this.view.typing(null);
      this.view.ask(null);
      input.consumeChars();
      return false;
    }
    let waiting = false;
    if (beat.type) {
      const text = beat.type;
      for (const c of input.consumeChars()) {
        while (this.typed < text.length && !/[\p{L}\p{N}]/u.test(text.charAt(this.typed))) this.typed++;
        const want = text.charAt(this.typed);
        if (want && plain(c) === plain(want)) {
          this.typed++;
          this.audio.babble(1500);
        }
      }
      while (this.typed < text.length && !/[\p{L}\p{N}]/u.test(text.charAt(this.typed))) this.typed++;
      waiting = this.typed < text.length;
      this.view.typing(waiting ? text : null, this.typed);
    }
    if (beat.press && this.answer === null) {
      const { key, label, window } = beat.press;
      if (input.consume(key)) this.answer = 'hit';
      else if (window !== undefined && this.clock >= window) this.answer = 'miss';
      const left = window === undefined ? null : Math.max(0, 1 - this.clock / window);
      this.view.ask(this.answer === null ? label : null, key.replace(/^char:/, '').toUpperCase(), left);
      waiting = waiting || this.answer === null;
    } else this.view.ask(null);
    if (waiting) this.clock = Math.min(this.clock, Math.max(0, shot.duration - 0.6));
    else if (!this.released) {
      this.released = true;
      this.clock = Math.max(this.clock, shot.duration - 0.5);
    }
    return waiting;
  }

  private finish(): void {
    const { done } = this;
    this.done = null;
    this.figures.length = 0;
    this.audio.setMood(null);
    this.view.typing(null);
    this.view.ask(null);
    this.view.close();
    done?.();
  }

  private animate(a: Actor, dt: number, speaking: boolean): void {
    const f = a.figure;
    let speed = 0;
    if (a.target && f.pose !== 'chute') {
      const dx = a.target.x - f.x;
      const dz = a.target.z - f.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.08) a.target = null;
      else {
        speed = Math.min(a.run ? 5 : 1.5, d / Math.max(dt, 1e-3));
        f.x += (dx / d) * speed * dt;
        f.z += (dz / d) * speed * dt;
        f.y = damp(f.y, this.city.layout.groundHeight(f.x, f.z), 14, dt);
        f.yaw = dampAngle(f.yaw, Math.atan2(dx, dz), 10, dt);
      }
    }
    if (speed === 0 && f.pose !== 'chute') f.yaw = dampAngle(f.yaw, this.heading(a), 6, dt);
    f.gait = damp(f.gait, speed < 2.4 ? speed / 2.4 : 1 + (speed - 2.4) / 4, 9, dt);
    f.phase += dt * (speed * 2.1 + (speed > 0.2 ? 2.4 : 0));
    f.crouch = damp(f.crouch ?? 0, a.kneel ? 1 : 0, 7, dt);
    f.tilt = damp(f.tilt, f.pose === 'chute' ? -1.52 : 0, 7, dt);
    f.gesture = speaking && !f.armed && !a.gesture ? 'parle' : a.gesture;
    const open = speaking && this.clock < (this.shots[this.index]?.duration ?? 0) - 0.6 ? Math.abs(Math.sin(this.time * 11) * Math.sin(this.time * 4.3 + 1)) : 0;
    f.talk = damp(f.talk ?? 0, open, 22, dt);
    a.blink -= dt;
    if (a.blink < 0) a.blink = 1.6 + Math.random() * 3.2;
    f.blink = a.blink < 0.11;
    if (f.armed) {
      f.armed.aim = damp(f.armed.aim, a.aim ? 1 : 0, 9, dt);
      f.armed.recoil = damp(f.armed.recoil, 0, 12, dt);
    }
  }

  /** Place la caméra du plan courant. */
  frame(camera: PerspectiveCamera): void {
    const shot = this.shots[this.index];
    if (!shot || !this.stage) return;
    const t = smooth(clamp(this.clock / shot.duration, 0, 1));
    this.compose(shot.plan, t);
    if (shot.beat.fov) this.fov = shot.beat.fov;
    // Léger flottement, comme une caméra portée.
    const s = shot.plan[0] === 'ville' ? 0 : 0.012;
    camera.position.set(
      this.eye.x + Math.sin(this.time * 0.9) * s,
      this.eye.y + Math.sin(this.time * 1.3 + 1) * s,
      this.eye.z + Math.cos(this.time * 0.7) * s,
    );
    camera.lookAt(this.look);
    if (Math.abs(camera.fov - this.fov) > 0.001) {
      camera.fov = this.fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
  }

  private clear(from: Vec2, to: Vec2): boolean {
    if (this.city.colliders.raycast(from, to, 0.18) !== Infinity) return false;
    let free = true;
    const l = Math.hypot(to.x - from.x, to.z - from.z) || 1;
    for (const { figure: o, hidden } of this.actors.values()) {
      // Aucun autre acteur entre la caméra et le sujet, ni collé à l'objectif.
      if (hidden || Math.hypot(o.x - from.x, o.z - from.z) < 0.1) continue;
      const t = clamp(((o.x - from.x) * (to.x - from.x) + (o.z - from.z) * (to.z - from.z)) / (l * l), 0, 1);
      if (Math.hypot(from.x + (to.x - from.x) * t - o.x, from.z + (to.z - from.z) * t - o.z) < 0.42) free = false;
    }
    this.city.props.near(to.x, to.z, (o) => {
      if (Math.hypot(o.x - to.x, o.z - to.z) < o.radius + 0.35) free = false;
    });
    return free;
  }

  private compose(plan: Framing, t: number): void {
    const stage = this.stage as Stage;
    const { eye, look } = this;
    const figure = (id: string): Figure => this.actors.get(id)?.figure ?? ({ x: stage.x, y: 0.16, z: stage.z, yaw: 0, crouch: 0 } as Figure);
    const head = (f: Figure): number => f.y + HEAD * f.look.scale - (f.crouch ?? 0) * 0.55 - (f.pose === 'chute' ? 1.2 : 0);
    const drift = (t - 0.5) * 0.16;
    switch (plan[0]) {
      case 'ville': {
        const [, a, b, c, d] = plan;
        eye.set(a[0] + (c[0] - a[0]) * t, a[2] + (c[2] - a[2]) * t, a[1] + (c[1] - a[1]) * t);
        look.set(b[0] + (d[0] - b[0]) * t, b[2] + (d[2] - b[2]) * t, b[1] + (d[1] - b[1]) * t);
        this.fov = 45;
        return;
      }
      case 'large': {
        const s = plan[1] ?? -1;
        const p = stage.at(s * (5.4 - t * 0.7), -1.55);
        const q = stage.at(0, 0.5);
        eye.set(p.x, 1.95, p.z);
        look.set(q.x, 1.25, q.z);
        this.fov = 48;
        return;
      }
      case 'gros': {
        const f = figure(plan[1]);
        const d = 1.55 - t * 0.12;
        const place = (side: number): Vec2 => ({ x: f.x + Math.sin(f.yaw + side) * d, z: f.z + Math.cos(f.yaw + side) * d });
        const p = [0.5, -0.5, 1, -1].map(place).find((c) => this.clear(f, c)) ?? place(0.5);
        eye.set(p.x, head(f) + 0.04, p.z);
        look.set(f.x, head(f) - 0.06, f.z);
        this.fov = 36;
        return;
      }
      case 'epaule':
      case 'deux': {
        const a = figure(plan[1]);
        const b = figure(plan[2]);
        const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
        const ux = (b.x - a.x) / l;
        const uz = (b.z - a.z) / l;
        if (plan[0] === 'epaule') {
          const place = (s: number): Vec2 => ({ x: a.x - ux * 0.95 - uz * (0.62 + drift) * s, z: a.z - uz * 0.95 + ux * (0.62 + drift) * s });
          const p = [1, -1].map(place).find((c) => this.clear(a, c)) ?? place(1);
          eye.set(p.x, head(a) + 0.16, p.z);
          look.set(b.x, head(b) - 0.1, b.z);
          this.fov = 38;
          return;
        }
        const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
        const d = 1.7 + l * 0.75;
        const place = (s: number): Vec2 => ({ x: mid.x - uz * d * s + ux * drift * 3, z: mid.z + ux * d * s + uz * drift * 3 });
        // Côté rue de préférence : la façade éclairée sert de fond.
        const street = stage.at(0, -6);
        const options = [1, -1].map(place).sort((m, n) => Math.hypot(m.x - street.x, m.z - street.z) - Math.hypot(n.x - street.x, n.z - street.z));
        const p = options.find((c) => this.clear(mid, c)) ?? (options[0] as Vec2);
        eye.set(p.x, 1.62, p.z);
        look.set(mid.x, (head(a) + head(b)) / 2 - 0.22, mid.z);
        this.fov = 42;
      }
    }
  }
}
