import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  type Scene,
} from 'three';
import type { Vec2 } from '../core/math';
import type { Player } from '../entities/Player';
import type { GunId } from '../entities/Weapons';
import type { Vehicle } from '../entities/Vehicle';
import { CityLayout, type Block } from '../world/CityLayout';
import { canvas } from '../world/textures';
import { HITS_NEEDED, RaiderPack, ringGuards, spawnRunaway, weaponFor, type EncounterWorld } from './Encounters';
import { FACTION_LABEL, type Faction, type Squad } from './FighterSystem';
import type { Pickup, PickupSystem } from './PickupSystem';
import type { Viewer } from './TrafficSystem';

export type MissionKind = 'livraison' | 'poursuite' | 'assaut' | 'butin';

export interface MissionOffer extends Vec2 {
  kind: MissionKind;
  title: string;
  /** Jardin tenu par la bande, pour les missions de combat. */
  lair?: [number, number];
  faction?: Faction;
}

export interface MissionEvents {
  message(title: string, detail: string): void;
  toast(text: string): void;
  chime(kind: 'etape' | 'gagne' | 'perdu'): void;
  /** Récompense en matériel. */
  reward(gun: GunId): void;
  carFire(v: Vehicle, weapon: GunId): void;
}

const RADIUS = 4.2;

/** Colonne de lumière signalant un objectif. */
export class Beacon {
  readonly group = new Group();
  private readonly ring: Mesh;

  constructor(color: string) {
    const ctx = canvas(4, 128);
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(255,255,255,.75)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 4, 128);
    const tone = new Color(color).multiplyScalar(1.6);
    const beam = new Mesh(
      new CylinderGeometry(2.1, 2.1, 7, 32, 1, true).translate(0, 3.5, 0),
      new MeshBasicMaterial({ color: tone, map: new CanvasTexture(ctx.canvas), transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, fog: false }),
    );
    this.ring = new Mesh(
      new RingGeometry(2, 2.5, 40).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ color: tone, transparent: true, opacity: 0.85, depthWrite: false, side: DoubleSide }),
    );
    this.ring.position.y = 0.06;
    this.group.add(beam, this.ring);
  }

  update(time: number): void {
    this.ring.scale.setScalar(1 + Math.sin(time * 3) * 0.08);
    this.group.rotation.y = time * 0.6;
  }
}

interface Delivery {
  kind: 'livraison';
  stops: Vec2[];
  index: number;
  time: number;
}

interface Chase {
  kind: 'poursuite';
  target: Vehicle;
  hits: number;
  cooldown: number;
  lost: number;
  time: number;
}

/** Vagues à repousser dans un jardin. */
interface Assault {
  kind: 'assaut';
  faction: Faction;
  block: Block;
  zone: Vec2;
  squad: Squad;
  wave: number;
  pause: number;
  away: number;
  time: null;
}

/** Sacoche à voler puis à mettre à l'abri, poursuivi par la bande. */
interface Heist {
  kind: 'butin';
  faction: Faction;
  zone: Vec2;
  squad: Squad;
  bag: Pickup | null;
  stash: Vec2;
  raiders: RaiderPack | null;
  time: null;
}

const WAVES = [4, 5, 6] as const;
const RAIDERS = 4;

export const MISSION_COLORS: Record<MissionKind, string> = {
  livraison: '#4fc3ff',
  poursuite: '#ff5a4a',
  assaut: '#c05cff',
  butin: '#ff9c3d',
};

/** Missions libres : livraisons, courses-poursuites, assauts et sacoches à voler. */
export class MissionSystem {
  readonly offers: MissionOffer[];
  private readonly offerBeacons: Beacon[] = [];
  private readonly goalBeacon = new Beacon('#ffc23d');
  private active: Delivery | Chase | Assault | Heist | null = null;
  /** Évite de relancer la mission tant que le joueur n'a pas quitté le halo. */
  private armed = true;
  private hintTimer = 0;

  constructor(
    scene: Scene,
    private readonly world: EncounterWorld,
    private readonly pickups: PickupSystem,
    private readonly events: MissionEvents,
  ) {
    this.offers = MissionSystem.offerSpots(world.city.layout);
    for (const o of this.offers) {
      const b = new Beacon(MISSION_COLORS[o.kind]);
      b.group.position.set(o.x, 0, o.z);
      this.offerBeacons.push(b);
      scene.add(b.group);
    }
    this.goalBeacon.group.visible = false;
    scene.add(this.goalBeacon.group);
  }

  /** Les halos occupent la file de stationnement, hors des voies de circulation. */
  static offerSpots(layout: CityLayout): MissionOffer[] {
    const spot = (i: number, j: number, along: number): Vec2 =>
      layout.lanePoint(i, j, { di: 1, dj: 0 }, along, layout.h(j).parking);
    return [
      { ...spot(3, 3, 46), kind: 'livraison', title: 'Croissants express' },
      { ...spot(1, 3, 40), kind: 'poursuite', title: 'La berline noire' },
      { ...spot(5, 0, 40), kind: 'livraison', title: 'Bouquets pour l’opérette' },
      { ...spot(4, 6, 44), kind: 'poursuite', title: 'Le chauffard du soir' },
      { ...spot(4, 4, 20), kind: 'assaut', title: 'Reprendre le jardin', lair: [4, 4], faction: 'corbeaux' },
      { ...spot(2, 1, 40), kind: 'assaut', title: 'Nettoyage de printemps', lair: [2, 1], faction: 'canal' },
      { ...spot(4, 3, 30), kind: 'butin', title: 'La sacoche du Canal', lair: [4, 4], faction: 'canal' },
      { ...spot(0, 3, 50), kind: 'butin', title: 'Le magot des Corbeaux', lair: [0, 3], faction: 'corbeaux' },
    ];
  }

  /** Masque les halos pendant l'histoire. */
  hide(): void {
    for (const b of this.offerBeacons) b.group.visible = false;
  }

  get running(): boolean {
    return this.active !== null;
  }

  /** Mission de combat : la police ferme les yeux sur les coups de feu visant la bande. */
  get fighting(): boolean {
    return this.active?.kind === 'assaut' || this.active?.kind === 'butin';
  }

  /** Véhicule à percuter : ces chocs ne sont pas comptés comme infractions. */
  get chaseTarget(): Vehicle | null {
    return this.active?.kind === 'poursuite' ? this.active.target : null;
  }

  get goal(): Vec2 | null {
    if (!this.active) return null;
    if (this.active.kind === 'assaut') return this.active.zone;
    if (this.active.kind === 'butin') return this.active.bag ?? this.active.stash;
    if (this.active.kind === 'poursuite') return { x: this.active.target.x, z: this.active.target.z };
    return this.active.stops[this.active.index] ?? null;
  }

  get status(): { text: string; time: number | null } | null {
    if (!this.active) return null;
    const a = this.active;
    if (a.kind === 'assaut') {
      const left = a.squad.members.filter((m) => !m.dead).length;
      return { text: a.pause > 0 ? 'Une nouvelle vague approche' : `Vague ${a.wave} / ${WAVES.length} : ${left} adversaire${left > 1 ? 's' : ''}`, time: null };
    }
    if (a.kind === 'butin') return { text: a.bag ? 'Volez la sacoche gardée par la bande' : 'Mettez la sacoche à l’abri', time: null };
    return a.kind === 'livraison'
      ? { text: `Livraison ${a.index + 1} / ${a.stops.length}`, time: a.time }
      : { text: `Stoppez la voiture en fuite : ${a.hits} / ${HITS_NEEDED} chocs, ou tirez`, time: a.time };
  }

  private startFight(offer: MissionOffer): void {
    const [i, j] = offer.lair as [number, number];
    const block = this.world.city.layout.block(i, j) as Block;
    const faction = offer.faction as Faction;
    const zone = { x: (block.x0 + block.x1) / 2, z: (block.z0 + block.z1) / 2 };
    const squad = this.world.fighters.squad(faction, zone, 60, 'mission', offer.kind === 'assaut');
    if (offer.kind === 'assaut') {
      this.active = { kind: 'assaut', faction, block, zone, squad, wave: 1, pause: 0, away: 0, time: null };
      ringGuards(this.world.fighters, squad, zone, WAVES[0], 0);
      this.events.message(offer.title, `Jardin occupé par ${FACTION_LABEL[faction].replace(/^L/, 'l')}. Repoussez trois vagues.`);
      return;
    }
    squad.purpose = 'repaire';
    squad.leash = 45;
    ringGuards(this.world.fighters, squad, zone, 5, 1);
    const { layout } = this.world.city;
    let stash: Vec2 = layout.lanePoint(0, 0, { di: 1, dj: 0 }, 40, layout.h(0).parking);
    for (let guard = 0; guard < 80; guard++) {
      const a = Math.floor(Math.random() * (layout.cols - 1));
      const b = Math.floor(Math.random() * layout.rows);
      const p = layout.lanePoint(a, b, { di: 1, dj: 0 }, Math.abs(layout.v(a + 1).pos - layout.v(a).pos) / 2, layout.h(b).parking);
      const d = CityLayout.pathLength(layout.route(zone, p));
      if (d < 260 || d > 430) continue;
      stash = p;
      break;
    }
    const bag = this.pickups.place('sacoche', { x: zone.x + 5.2, z: zone.z - 3.4 });
    this.active = { kind: 'butin', faction, zone, squad, bag, stash, raiders: null, time: null };
    this.events.message(offer.title, 'Prenez la sacoche au milieu du jardin, puis semez la bande.');
  }

  /** La vague suivante arrive par les angles du jardin les plus éloignés du joueur. */
  private nextWave(a: Assault, p: Vec2): void {
    const { block: b } = a;
    const corners = [
      { x: b.x0 + 8, z: b.z0 + 8 },
      { x: b.x1 - 8, z: b.z0 + 8 },
      { x: b.x0 + 8, z: b.z1 - 8 },
      { x: b.x1 - 8, z: b.z1 - 8 },
    ].sort((m, n) => Math.hypot(n.x - p.x, n.z - p.z) - Math.hypot(m.x - p.x, m.z - p.z));
    const count = WAVES[a.wave] as number;
    for (let k = 0; k < count; k++) {
      const c = corners[k % 2] as Vec2;
      const boss = a.wave === WAVES.length - 1 && k === 0;
      this.world.fighters.spawn(a.squad, { x: c.x + (Math.random() - 0.5) * 5, z: c.z + (Math.random() - 0.5) * 5 }, boss ? 'carabine' : weaponFor(a.wave), boss ? { health: 300, armor: 60, boss } : {});
    }
    a.wave++;
    this.events.chime('etape');
    this.events.toast(a.wave === WAVES.length ? 'Dernière vague, avec leur chef !' : 'Nouvelle vague !');
  }

  private updateAssault(a: Assault, dt: number, player: Player): void {
    const p = player.position;
    a.away = Math.hypot(p.x - a.zone.x, p.z - a.zone.z) > 115 ? a.away + dt : 0;
    if (a.away > 9) {
      this.fail('Vous avez abandonné le jardin à la bande.');
      return;
    }
    if (a.squad.members.some((m) => !m.dead)) return;
    if (a.wave >= WAVES.length) {
      this.win(player, 900);
      this.events.reward(a.faction === 'corbeaux' ? 'carabine' : 'mitraillette');
      return;
    }
    if (a.pause <= 0) {
      a.pause = 4;
      return;
    }
    a.pause -= dt;
    if (a.pause <= 0) this.nextWave(a, p);
  }

  private updateHeist(a: Heist, dt: number, time: number, player: Player, viewer: Viewer): void {
    const p = player.position;
    const goal = a.bag ?? a.stash;
    this.goalBeacon.group.visible = true;
    this.goalBeacon.group.position.set(goal.x, 0, goal.z);
    this.goalBeacon.update(time);
    if (a.bag) {
      // Approcher la sacoche suffit à alerter les gardes.
      if (Math.hypot(p.x - a.zone.x, p.z - a.zone.z) < 17) a.squad.hostile = true;
      if (player.mode !== 'pied' || Math.hypot(p.x - a.bag.x, p.z - a.bag.z) > 1.8) return;
      this.pickups.remove(a.bag);
      a.bag = null;
      a.squad.hostile = true;
      a.squad.purpose = 'mission';
      a.squad.leash = 80;
      a.raiders = new RaiderPack(this.world, a.faction, RAIDERS, (v, gun) => this.events.carFire(v, gun));
      this.events.chime('etape');
      this.events.toast('Sacoche récupérée ! Trouvez une voiture et filez.');
      return;
    }
    if (Math.hypot(p.x - a.stash.x, p.z - a.stash.z) < RADIUS + 1) {
      this.win(player, 1100);
      return;
    }
    a.raiders?.update(dt, player, viewer);
  }

  /** Conduite des poursuivants, au pas fixe de la physique. */
  fixedUpdate(player: Player): void {
    if (this.active?.kind === 'butin') this.active.raiders?.fixedUpdate(player);
  }

  /** La voiture poursuivie est hors d'usage. */
  targetDestroyed(v: Vehicle): void {
    if (this.active?.kind === 'poursuite' && this.active.target === v) this.active.hits = HITS_NEEDED;
  }

  private start(offer: MissionOffer, player: Player): void {
    this.armed = false;
    if (offer.lair) {
      this.startFight(offer);
      this.events.chime('etape');
      return;
    }
    if (offer.kind === 'livraison') {
      const { layout } = this.world.city;
      const stops: Vec2[] = [];
      let from: Vec2 = offer;
      let distance = 0;
      for (let guard = 0; stops.length < 4 && guard < 200; guard++) {
        const i = Math.floor(Math.random() * (layout.cols - 1));
        const j = Math.floor(Math.random() * layout.rows);
        const along = Math.abs(layout.v(i + 1).pos - layout.v(i).pos) / 2;
        const p = layout.lanePoint(i, j, { di: 1, dj: 0 }, along, layout.h(j).parking);
        const d = CityLayout.pathLength(layout.route(from, p));
        if (d < 130 || d > 340) continue;
        stops.push(p);
        distance += d;
        from = p;
      }
      this.active = { kind: 'livraison', stops, index: 0, time: distance / 11.5 + 16 };
      this.events.message(offer.title, 'Livrez les quatre adresses avant la fin du chrono.');
    } else {
      const target = spawnRunaway(this.world, player, '#0d0e11');
      this.active = { kind: 'poursuite', target, hits: 0, cooldown: 0, lost: 0, time: 110 };
      this.events.message(offer.title, 'Rattrapez la voiture en fuite et stoppez-la : trois chocs, ou en tirant.');
    }
    this.events.chime('etape');
  }

  /** Signalé par le jeu quand le joueur percute la voiture poursuivie. */
  registerHit(speed: number): void {
    const a = this.active;
    if (a?.kind !== 'poursuite' || a.cooldown > 0 || speed < 2) return;
    a.hits++;
    a.cooldown = 1.2;
    this.events.chime('etape');
    this.events.toast(`Touché ! ${a.hits} / ${HITS_NEEDED}`);
  }

  fail(reason: string): void {
    if (!this.active) return;
    this.finish();
    this.events.message('Mission échouée', reason);
    this.events.chime('perdu');
  }

  private win(player: Player, reward: number): void {
    this.finish();
    player.money += reward;
    this.events.message('Mission réussie', `Vous gagnez ${reward} €.`);
    this.events.chime('gagne');
  }

  private finish(): void {
    const a = this.active;
    if (a?.kind === 'poursuite') this.world.traffic.release(a.target);
    if (a?.kind === 'assaut' || a?.kind === 'butin') {
      a.squad.purpose = 'evenement';
      a.squad.hostile = false;
    }
    if (a?.kind === 'butin') {
      if (a.bag) this.pickups.remove(a.bag);
      a.raiders?.stop();
    }
    this.active = null;
    this.goalBeacon.group.visible = false;
  }

  update(dt: number, time: number, player: Player, viewer: Viewer): void {
    const p = player.position;
    this.hintTimer -= dt;
    this.offerBeacons.forEach((b, k) => {
      const o = this.offers[k] as MissionOffer;
      b.group.visible = !this.active;
      b.update(time);
      if (this.active || !this.armed || Math.hypot(o.x - p.x, o.z - p.z) > RADIUS) return;
      if (player.mode !== 'conduit' && !o.lair) {
        if (this.hintTimer <= 0) {
          this.hintTimer = 6;
          this.events.toast(`${o.title} : revenez au volant d'une voiture.`);
        }
        return;
      }
      // Passer en trombe dans le halo ne suffit pas : il faut ralentir.
      if (player.speed > 9) {
        if (this.hintTimer <= 0) {
          this.hintTimer = 6;
          this.events.toast(`${o.title} : ralentissez dans le halo pour accepter.`);
        }
        return;
      }
      this.start(o, player);
    });
    if (!this.active && !this.armed && this.offers.every((o) => Math.hypot(o.x - p.x, o.z - p.z) > RADIUS + 3)) this.armed = true;

    const a = this.active;
    if (!a) return;
    if (a.kind === 'assaut') {
      this.updateAssault(a, dt, player);
      return;
    }
    if (a.kind === 'butin') {
      this.updateHeist(a, dt, time, player, viewer);
      return;
    }
    a.time -= dt;
    if (a.time <= 0) {
      this.fail(a.kind === 'livraison' ? 'Le chrono est écoulé.' : 'Le fuyard vous a échappé.');
      return;
    }
    if (a.kind === 'livraison') {
      const stop = a.stops[a.index];
      if (!stop) {
        this.win(player, 300 + Math.round(a.time) * 5);
        return;
      }
      this.goalBeacon.group.visible = true;
      this.goalBeacon.group.position.set(stop.x, 0, stop.z);
      this.goalBeacon.update(time);
      if (Math.hypot(stop.x - p.x, stop.z - p.z) < RADIUS + 1) {
        a.index++;
        if (a.index < a.stops.length) {
          this.events.toast('Livré ! Adresse suivante.');
          this.events.chime('etape');
        }
      }
      return;
    }
    a.cooldown -= dt;
    if (a.hits >= HITS_NEEDED) {
      this.win(player, 450);
      return;
    }
    const d = Math.hypot(a.target.x - p.x, a.target.z - p.z);
    a.lost = d > 190 ? a.lost + dt : 0;
    if (a.lost > 7) this.fail('Le fuyard vous a semé.');
  }
}
