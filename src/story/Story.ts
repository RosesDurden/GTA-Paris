import type { Scene } from 'three';
import type { Vec2 } from '../core/math';
import type { Figure } from '../entities/Crowd';
import type { Player } from '../entities/Player';
import type { Vehicle } from '../entities/Vehicle';
import type { GunId } from '../entities/Weapons';
import type { AudioSystem } from '../systems/AudioSystem';
import { RaiderPack, ringGuards, spawnRunaway, weaponFor, type EncounterWorld } from '../systems/Encounters';
import type { Squad } from '../systems/FighterSystem';
import { Beacon, type MissionEvents } from '../systems/MissionSystem';
import type { Pickup, PickupSystem } from '../systems/PickupSystem';
import type { PoliceSystem } from '../systems/PoliceSystem';
import type { Viewer } from '../systems/TrafficSystem';
import type { WantedSystem } from '../systems/WantedSystem';
import type { City } from '../world/City';
import type { Block } from '../world/CityLayout';
import type { Cinema, SceneSpec } from './Cinema';
import { CHAPTERS, QUAY_Z, STAGES, type Chapter, type Step } from './script';
import { Stage } from './Stage';
import { buildInteriors } from './Interiors';

export interface StoryWorld extends EncounterWorld {
  player: Player;
  pickups: PickupSystem;
  police: PoliceSystem;
  wanted: WantedSystem;
  audio: AudioSystem;
  cinema: Cinema;
}

export interface StoryEvents extends MissionEvents {
  /** Objectif manqué : le jeu enchaîne sur une reprise au point de passage. */
  defeat(reason: string): void;
  /** Le joueur a été déplacé : la caméra se replace derrière lui. */
  moved(): void;
  /** Armes du joueur au début d'un chapitre ou à une reprise. */
  equip(guns: readonly GunId[]): void;
  finished(): void;
}

interface Checkpoint extends Vec2 {
  chapter: number;
  step: number;
  yaw: number;
  /** Combat : vagues déjà repoussées. */
  wave?: number;
}

export interface StoryProgress {
  /** Dernier chapitre accessible depuis le menu. */
  unlocked: number;
  /** Partie en cours, ou null. */
  current: Checkpoint | null;
}

/** État propre à l'objectif en cours. */
interface Run {
  squad: Squad | null;
  zone: Vec2;
  block: Block | null;
  wave: number;
  pause: number;
  away: number;
  bag: Pickup | null;
  raiders: RaiderPack | null;
  target: Vehicle | null;
  hits: number;
  cooldown: number;
  time: number | null;
  age: number;
}

const SAVE_KEY = 'zinc-et-bitume/histoire';
const REACH = 6.5;
const gap = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.z - b.z);
const blankRun = (): Run => ({
  squad: null,
  zone: { x: 0, z: 0 },
  block: null,
  wave: 0,
  pause: 0,
  away: 0,
  bag: null,
  raiders: null,
  target: null,
  hits: 0,
  cooldown: 0,
  time: null,
  age: 0,
});

/** Lit la sauvegarde ; une valeur absente ou illisible donne une partie vierge. */
export function loadProgress(): StoryProgress {
  const blank: StoryProgress = { unlocked: 0, current: null };
  try {
    const p = JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null') as StoryProgress | null;
    if (!p || !Number.isInteger(p.unlocked)) return blank;
    const c = p.current;
    const valid = c && CHAPTERS[c.chapter]?.steps[c.step] && [c.x, c.z, c.yaw].every(Number.isFinite);
    return { unlocked: Math.min(Math.max(0, p.unlocked), CHAPTERS.length - 1), current: valid ? c : null };
  } catch {
    return blank;
  }
}

/** Plateaux du récit, calculés une fois le décor de la ville en place. */
export function buildStages(city: City): Map<string, Stage> {
  const stages = new Map([['quai', Stage.quay(city, QUAY_Z)]]);
  for (const [id, [i, j, side, t]] of Object.entries(STAGES)) stages.set(id, Stage.on(city, city.layout.block(i, j) as Block, side, t));
  return stages;
}

/** Déroule les chapitres : cinématiques, objectifs, points de passage et sauvegarde. */
export class Story {
  running = false;
  /** Personnages restés sur place après une scène. */
  extras: Figure[] = [];
  private readonly progress = loadProgress();
  private readonly beacon = new Beacon('#ffc23d');
  private readonly stages: ReadonlyMap<string, Stage>;
  private chapter: Chapter = CHAPTERS[0] as Chapter;
  private index = 0;
  private point: Checkpoint = { chapter: 0, step: 0, x: 0, z: 0, yaw: 0 };
  private run: Run = blankRun();
  /** Voiture stoppée à l'objectif précédent, garée dans la scène qui suit. */
  private caught: Vehicle | null = null;
  private hint = 0;

  constructor(
    scene: Scene,
    private readonly world: StoryWorld,
    private readonly events: StoryEvents,
  ) {
    this.stages = new Map([...buildStages(world.city), ...buildInteriors(world.city, scene)]);
    this.beacon.group.visible = false;
    scene.add(this.beacon.group);
  }

  get step(): Step | undefined {
    return this.chapter.steps[this.index];
  }

  /** Affrontement prévu par le récit : la police ferme les yeux. */
  get fighting(): boolean {
    const k = this.step?.kind;
    return this.running && (k === 'combat' || k === 'vol' || k === 'fuite' || k === 'poursuite');
  }

  /** Le récit fixe lui-même l'indice de recherche. */
  get scripted(): boolean {
    return this.fighting || (this.running && this.step?.kind === 'police');
  }

  get chaseTarget(): Vehicle | null {
    return this.run.target;
  }

  get goal(): Vec2 | null {
    const s = this.step;
    const r = this.run;
    if (!this.running || !s) return null;
    switch (s.kind) {
      case 'aller':
      case 'fuite':
        return this.stage(s.to).curb;
      case 'vol':
        return r.bag ?? this.stage(s.to).curb;
      case 'combat':
        return r.zone;
      case 'poursuite':
        return r.target ? { x: r.target.x, z: r.target.z } : null;
      case 'volant': {
        const p = this.world.player.position;
        return this.world.fleet.nearest(p.x, p.z, 45, (v) => v.driver === 'aucun' && !v.wreck && v.fire === null);
      }
      default:
        return null;
    }
  }

  get status(): { text: string; time: number | null } | null {
    const s = this.step;
    const r = this.run;
    if (!this.running || !s || !('text' in s)) return null;
    let { text } = s;
    if (s.kind === 'combat') {
      const left = r.squad?.members.filter((m) => !m.dead).length ?? 0;
      const wave = s.waves.length > 1 ? `, vague ${r.wave} / ${s.waves.length}` : '';
      if (left > 0) text += ` : ${left} adversaire${left > 1 ? 's' : ''}${wave}`;
      else if (r.wave < s.waves.length) text += ' : des renforts arrivent';
    } else if (s.kind === 'vol' && !r.bag) text = s.then;
    else if (s.kind === 'poursuite') text += ` : ${r.hits} / ${s.hits} chocs, ou tirez`;
    return { text, time: r.time };
  }

  // Démarrage et sauvegarde

  /** Commence un chapitre depuis son début. */
  begin(chapter: number): void {
    const c = CHAPTERS[chapter] as Chapter;
    const stage = this.stage(c.start);
    this.world.player.craving = c.craving ?? 30;
    this.resumeAt({ chapter, step: 0, ...stage.at(-1.5, -0.4), yaw: stage.heading(180) });
    if (c.steps[0]?.kind !== 'scene') this.events.message(c.title, c.name);
  }

  /** Reprend la partie sauvegardée. */
  resume(): void {
    const c = this.progress.current;
    if (c) this.resumeAt(c);
    else this.begin(0);
  }

  /** Retour au dernier point de passage. */
  retry(): void {
    this.resumeAt(this.point);
  }

  private resumeAt(c: Checkpoint): void {
    const { player } = this.world;
    this.reset();
    this.running = true;
    this.chapter = CHAPTERS[c.chapter] as Chapter;
    this.index = c.step;
    this.calm();
    if (player.vehicle) player.vehicle.driver = 'aucun';
    player.teleport(c.x, c.z, c.yaw);
    player.health = 100;
    this.events.moved();
    const gifts = this.chapter.steps.slice(0, c.step).flatMap((s) => (s.kind === 'arme' ? [s.gun] : []));
    this.events.equip([...this.chapter.guns, ...gifts]);
    this.enter(c.step, c.wave);
  }

  private save(current: Checkpoint | null): void {
    this.progress.current = current;
    if (current) this.progress.unlocked = Math.max(this.progress.unlocked, current.chapter);
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(this.progress));
    } catch {
      // Stockage refusé (navigation privée) : la partie continue sans sauvegarde.
    }
  }

  // Enchaînement des étapes

  private enter(index: number, wave = 0): void {
    const { player, audio, wanted, police, fighters, pickups } = this.world;
    this.reset();
    this.index = index;
    const s = this.step;
    if (!s) {
      this.complete();
      return;
    }
    // Une poursuite se reprend avant d'avoir pris le volant.
    if (s.kind !== 'poursuite') {
      const p = player.position;
      this.point = { chapter: CHAPTERS.indexOf(this.chapter), step: index, x: p.x, z: p.z, yaw: player.yaw, wave };
      this.save(this.point);
    }
    const r = this.run;
    if (this.fighting) {
      this.calm();
      player.armor = 100;
    }
    if (s.kind === 'scene') {
      this.playScene(s.scene);
      return;
    }
    audio.setMood(this.fighting || s.kind === 'police' ? 'action' : null);
    switch (s.kind) {
      case 'arme':
        this.events.reward(s.gun);
        this.enter(index + 1);
        return;
      case 'etat':
        player.craving = s.craving;
        this.enter(index + 1);
        return;
      case 'aller':
        if (s.car) this.ensureCar();
        break;
      case 'volant':
        this.ensureCar();
        break;
      case 'combat':
        if (typeof s.at === 'string') r.zone = this.stage(s.at).at(0, 0);
        else this.useGarden(s.at);
        r.squad = fighters.squad(s.faction, r.zone, 60, 'mission', true);
        r.wave = Math.min(wave, s.waves.length - 1);
        this.nextWave(s);
        break;
      case 'vol':
        this.useGarden(s.lair);
        r.squad = fighters.squad(s.faction, r.zone, 45, 'repaire');
        ringGuards(fighters, r.squad, r.zone, s.guards, 1);
        r.bag = pickups.place('sacoche', { x: r.zone.x + 5.2, z: r.zone.z - 3.4 });
        this.ensureCar();
        break;
      case 'fuite':
        this.ensureCar();
        r.raiders = this.raiders(s.faction, s.raiders);
        break;
      case 'poursuite':
        r.target = spawnRunaway(this.world, player, s.paint, 45, s.cruise);
        // Carrosserie renforcée : quelques balles ne suffisent pas.
        r.target.damage = -60;
        r.time = s.time;
        break;
      case 'police':
        this.ensureCar();
        wanted.setLevel(s.level);
        police.alert(player.position);
        break;
    }
    // L'objectif reste affiché en haut : le premier combat présente plutôt la mise à couvert.
    const lesson = s.kind === 'combat' && this.chapter === CHAPTERS[0];
    this.events.toast(lesson ? 'A : se mettre à couvert. Visez pour sortir et tirer.' : s.text);
    this.events.chime('etape');
  }

  private complete(): void {
    const next = CHAPTERS.indexOf(this.chapter) + 1;
    this.world.player.money += this.chapter.reward ?? 0;
    if (next < CHAPTERS.length) {
      this.begin(next);
      return;
    }
    this.save(null);
    this.running = false;
    this.extras = [];
    this.world.audio.setMood(null);
    this.events.finished();
  }

  /** Retire tout ce que l'objectif précédent avait installé. */
  private reset(): void {
    const r = this.run;
    if (r.squad) this.world.fighters.dissolve(r.squad);
    r.raiders?.clear();
    if (r.bag) this.world.pickups.remove(r.bag);
    if (r.target && r.target !== this.caught) this.world.traffic.remove(r.target);
    this.run = blankRun();
    this.beacon.group.visible = false;
  }

  private calm(): void {
    this.world.wanted.clear();
    this.world.police.standDown();
  }

  // Décors

  private stage(id: string): Stage {
    const stage = this.stages.get(id);
    if (!stage) throw new Error(`Plateau inconnu : ${id}`);
    return stage;
  }

  private useGarden([i, j]: [number, number]): void {
    const b = this.world.city.layout.block(i, j) as Block;
    this.run.block = b;
    this.run.zone = { x: (b.x0 + b.x1) / 2, z: (b.z0 + b.z1) / 2 };
  }

  private playScene(scene: SceneSpec): void {
    const { player, fleet, traffic, cinema } = this.world;
    const stage = scene.stage === 'ici' ? Stage.near(this.world.city, player.position) : this.stage(scene.stage);
    this.calm();
    const own = player.vehicle;
    if (own) {
      own.driver = 'aucun';
      own.horn = own.siren = false;
      own.controls.throttle = own.controls.steer = 0;
      own.controls.handbrake = true;
    }
    // Le trottoir et sa file de stationnement sont dégagés, puis garnis.
    const guests = [own, this.caught].filter((v): v is Vehicle => v !== null && !v.wreck && v.fire === null && v.damage < 85);
    for (const v of [...fleet.vehicles]) {
      if (!guests.includes(v) && (gap(v, stage.curb) < 22 || v === this.caught)) traffic.remove(v);
    }
    const heading = stage.heading(-90);
    const taken: number[] = [];
    for (const c of scene.cars ?? []) {
      const p = stage.curbAt(c.a);
      fleet.spawn(c.kind, c.paint, p.x, p.z, heading);
      taken.push(c.a);
    }
    for (const v of guests) {
      const a = [7, -7, 13, -13].find((o) => taken.every((t) => Math.abs(t - o) > 5.5)) ?? 19;
      taken.push(a);
      const p = stage.curbAt(a);
      v.driver = 'aucun';
      v.place(p.x, p.z, heading);
    }
    this.caught = null;
    const end = scene.end ?? { at: [0, 0] as [number, number], face: 180 };
    const at = stage.at(...end.at);
    player.teleport(at.x, at.z, stage.heading(end.face));
    player.health = 100;
    this.events.moved();
    this.extras = [];
    cinema.play(scene, stage, () => {
      this.extras = cinema.cast(scene.keep ?? []);
      this.events.moved();
      this.enter(this.index + 1);
    });
  }

  /** Garantit une voiture utilisable tout près du joueur. */
  private ensureCar(): void {
    const { player, fleet, traffic, city } = this.world;
    if (player.mode !== 'pied') return;
    const p = player.position;
    if (fleet.nearest(p.x, p.z, 14, (v) => v.driver === 'aucun' && !v.wreck && v.fire === null && v.damage < 60)) return;
    const stage = Stage.near(city, p);
    const at = stage.curbAt(-5);
    for (const v of [...fleet.vehicles]) if (gap(v, at) < 5.6) traffic.remove(v);
    fleet.spawn('berline', '#7a1f24', at.x, at.z, stage.heading(-90));
  }

  private raiders(faction: Squad['faction'], count: number): RaiderPack {
    return new RaiderPack(this.world, faction, count, (v, gun) => this.events.carFire(v, gun));
  }

  // Règles des objectifs

  private nextWave(s: Extract<Step, { kind: 'combat' }>): void {
    const r = this.run;
    const { fighters, player } = this.world;
    const squad = r.squad as Squad;
    const count = s.waves[r.wave] as number;
    const last = r.wave === s.waves.length - 1;
    const p = player.position;
    const boss = last ? s.boss : undefined;
    if (r.block && r.wave === 0) ringGuards(fighters, squad, r.zone, count, s.level);
    else {
      let spots: Vec2[];
      if (r.block) {
        const b = r.block;
        spots = [
          { x: b.x0 + 8, z: b.z0 + 8 },
          { x: b.x1 - 8, z: b.z0 + 8 },
          { x: b.x0 + 8, z: b.z1 - 8 },
          { x: b.x1 - 8, z: b.z1 - 8 },
        ].sort((m, n) => gap(n, p) - gap(m, p));
      } else {
        const stage = this.stage(s.at as string);
        spots = r.wave === 0 ? [stage.at(12, -0.4), stage.at(17, 0.6)] : [stage.at(-24, 0), stage.at(26, 0)];
      }
      for (let k = 0; k < count; k++) {
        const c = spots[k % 2] as Vec2;
        const at = { x: c.x + (Math.random() - 0.5) * 4, z: c.z + (Math.random() - 0.5) * 2.4 };
        if (boss && k === 0) fighters.spawn(squad, at, 'carabine', { health: boss.health, armor: 60, boss: true, ...(boss.look ? { look: boss.look } : {}) });
        else fighters.spawn(squad, at, weaponFor(s.level + (last ? 1 : 0)), { health: s.level === 0 ? 70 : 100 });
      }
    }
    // Une défaite fait reprendre à la vague atteinte, pas au début du combat.
    this.point.wave = r.wave;
    this.save(this.point);
    r.wave++;
    if (r.wave > 1) {
      this.events.chime('etape');
      this.events.toast(boss ? 'Voilà leur chef !' : 'Des renforts arrivent !');
    }
  }

  private get hitsNeeded(): number {
    return this.step?.kind === 'poursuite' ? this.step.hits : 0;
  }

  registerHit(speed: number): void {
    const r = this.run;
    if (!r.target || r.cooldown > 0 || speed < 2) return;
    r.hits++;
    r.cooldown = 2;
    this.events.chime('etape');
    this.events.toast(`Touché ! ${r.hits} / ${this.hitsNeeded}`);
  }

  targetDestroyed(v: Vehicle): void {
    if (this.run.target === v) this.run.hits = this.hitsNeeded;
  }

  /** Le joueur prend le volant de la voiture poursuivie : elle est rattrapée. */
  targetBoarded(): void {
    this.run.hits = this.hitsNeeded;
  }

  fixedUpdate(player: Player): void {
    this.run.raiders?.fixedUpdate(player);
  }

  private next(): void {
    this.events.chime('etape');
    this.enter(this.index + 1);
  }

  /** Arrivée à une adresse, une fois la police semée. */
  private arrived(to: string, dt: number): boolean {
    const { player, wanted } = this.world;
    if (gap(player.position, this.stage(to).curb) > REACH) return false;
    if (wanted.level === 0) return true;
    this.hint -= dt;
    if (this.hint <= 0) {
      this.hint = 4;
      this.events.toast('Semez d’abord la police.');
    }
    return false;
  }

  update(dt: number, time: number, viewer: Viewer): void {
    const s = this.step;
    const { player } = this.world;
    if (!this.running || !s || this.world.cinema.active) {
      this.beacon.group.visible = false;
      return;
    }
    const r = this.run;
    const p = player.position;
    r.age += dt;
    player.craving = Math.min(100, player.craving + dt * 0.25);
    const { goal } = this;
    this.beacon.group.visible = goal !== null && s.kind !== 'combat' && s.kind !== 'poursuite' && s.kind !== 'volant';
    if (goal) this.beacon.group.position.set(goal.x, 0, goal.z);
    this.beacon.update(time);

    switch (s.kind) {
      case 'aller':
        if (this.arrived(s.to, dt)) this.next();
        return;
      case 'volant':
        if (player.mode === 'conduit' && player.vehicle && !player.vehicle.wreck) this.next();
        return;
      case 'fuite':
        r.raiders?.update(dt, player, viewer);
        if (this.arrived(s.to, dt)) this.next();
        return;
      case 'vol': {
        if (!r.bag) {
          r.raiders?.update(dt, player, viewer);
          if (this.arrived(s.to, dt)) this.next();
          return;
        }
        const squad = r.squad as Squad;
        if (gap(p, r.zone) < 17) squad.hostile = true;
        if (player.mode !== 'pied' || gap(p, r.bag) > 1.8) return;
        this.world.pickups.remove(r.bag);
        r.bag = null;
        squad.hostile = true;
        squad.purpose = 'mission';
        squad.leash = 80;
        r.raiders = this.raiders(s.faction, s.raiders);
        this.events.chime('etape');
        this.events.toast(s.then);
        return;
      }
      case 'combat': {
        r.away = gap(p, r.zone) > 115 ? r.away + dt : 0;
        if (r.away > 9) {
          this.events.defeat('Vous avez abandonné le combat.');
          return;
        }
        if (r.squad?.members.some((m) => !m.dead)) return;
        const over = r.wave >= s.waves.length;
        if (r.pause <= 0) {
          r.pause = over ? 2 : 3.5;
          // Le temps de souffler entre deux vagues.
          player.health = 100;
          return;
        }
        r.pause -= dt;
        if (r.pause > 0) return;
        if (over) this.next();
        else this.nextWave(s);
        return;
      }
      case 'poursuite': {
        const target = r.target as Vehicle;
        r.cooldown -= dt;
        r.time = (r.time ?? 0) - dt;
        if (r.hits >= s.hits) {
          this.world.traffic.release(target);
          target.damage = Math.max(0, target.damage);
          this.caught = target;
          this.next();
          return;
        }
        r.away = gap(target, p) > 260 ? r.away + dt : 0;
        if (r.away > 10) this.events.defeat('La voiture vous a semé.');
        else if (r.time <= 0) this.events.defeat('Vous avez perdu trop de temps.');
        return;
      }
      case 'police':
        if (r.age > 1 && this.world.wanted.level === 0) this.next();
    }
  }
}
