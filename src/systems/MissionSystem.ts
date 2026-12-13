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
import type { City } from '../world/City';
import { CityLayout, type Block } from '../world/CityLayout';
import { canvas } from '../world/textures';
import { FACTION_LABEL, type Faction, type FighterSystem, type Squad } from './FighterSystem';
import type { Fleet } from './Fleet';
import { LaneDriver } from './LaneDriver';
import type { Pickup, PickupSystem } from './PickupSystem';
import { CrewedCar, type Quarry } from './Pursuit';
import type { TrafficSystem, Viewer } from './TrafficSystem';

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
  raiders: CrewedCar[];
  sent: number;
  timer: number;
  gun: number;
  time: null;
}

const HITS_NEEDED = 3;
const WAVES = [4, 5, 6] as const;
const RAIDERS = 4;

export const MISSION_COLORS: Record<MissionKind, string> = {
  livraison: '#4fc3ff',
  poursuite: '#ff5a4a',
  assaut: '#c05cff',
  butin: '#ff9c3d',
};

/** Missions libres : livraison chronométrée et course-poursuite. */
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
    private readonly city: City,
    private readonly fleet: Fleet,
    private readonly traffic: TrafficSystem,
    private readonly fighters: FighterSystem,
    private readonly pickups: PickupSystem,
    private readonly events: MissionEvents,
  ) {
    this.offers = MissionSystem.offerSpots(city.layout);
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

  private weaponFor(wave: number): GunId {
    const pool: GunId[][] = [
      ['pistolet', 'pistolet', 'mitraillette'],
      ['pistolet', 'mitraillette', 'pompe'],
      ['mitraillette', 'pompe', 'carabine'],
    ];
    const p = pool[Math.min(wave, 2)] as GunId[];
    return p[Math.floor(Math.random() * p.length)] as GunId;
  }

  private startFight(offer: MissionOffer): void {
    const [i, j] = offer.lair as [number, number];
    const block = this.city.layout.block(i, j) as Block;
    const faction = offer.faction as Faction;
    const zone = { x: (block.x0 + block.x1) / 2, z: (block.z0 + block.z1) / 2 };
    const squad = this.fighters.squad(faction, zone, 60, 'mission', offer.kind === 'assaut');
    if (offer.kind === 'assaut') {
      this.active = { kind: 'assaut', faction, block, zone, squad, wave: 1, pause: 0, away: 0, time: null };
      this.guard(squad, zone, WAVES[0], 0);
      this.events.message(offer.title, `Jardin occupé par ${FACTION_LABEL[faction].replace(/^L/, 'l')}. Repoussez trois vagues.`);
      return;
    }
    squad.purpose = 'repaire';
    squad.leash = 45;
    this.guard(squad, zone, 5, 1);
    const { layout } = this.city;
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
    this.active = { kind: 'butin', faction, zone, squad, bag, stash, raiders: [], sent: 0, timer: 0, gun: 0, time: null };
    this.events.message(offer.title, 'Prenez la sacoche au milieu du jardin, puis semez la bande.');
  }

  /** Dispose des gardes en cercle autour du bassin. */
  private guard(squad: Squad, zone: Vec2, count: number, level: number): void {
    for (let k = 0; k < count; k++) {
      const a = (k / count) * 6.28 + Math.random() * 0.6;
      const r = 6 + Math.random() * 7;
      this.fighters.spawn(squad, { x: zone.x + Math.cos(a) * r, z: zone.z + Math.sin(a) * r }, this.weaponFor(level));
    }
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
      this.fighters.spawn(a.squad, { x: c.x + (Math.random() - 0.5) * 5, z: c.z + (Math.random() - 0.5) * 5 }, boss ? 'carabine' : this.weaponFor(a.wave), boss ? { health: 300, armor: 60, boss } : {});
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
      a.timer = 5;
      this.events.chime('etape');
      this.events.toast('Sacoche récupérée ! Trouvez une voiture et filez.');
      return;
    }
    if (Math.hypot(p.x - a.stash.x, p.z - a.stash.z) < RADIUS + 1) {
      this.win(player, 1100);
      return;
    }
    a.timer -= dt;
    if (a.timer <= 0 && a.sent < RAIDERS && a.raiders.length < 2) {
      a.timer = 7;
      const spot = this.traffic.findLane(viewer, 55, 130, p);
      if (spot) {
        const v = this.fleet.spawn('berline', a.faction === 'corbeaux' ? '#17141c' : '#5a2f14', spot.p.x, spot.p.z, spot.yaw);
        v.driver = 'bande';
        v.setSpeed(10);
        const car = new CrewedCar(v, this.fighters, this.city, this.fleet, a.faction, 2, (squad, at) => this.fighters.spawn(squad, at, this.weaponFor(1)));
        car.squad.hostile = true;
        a.raiders.push(car);
        a.sent++;
      }
    }
  }

  /** Conduite des poursuivants, au pas fixe de la physique. */
  fixedUpdate(player: Player): void {
    const a = this.active;
    if (a?.kind !== 'butin') return;
    const p = player.position;
    const { x: vx, z: vz } = player.velocity;
    const prey: Quarry = { ...p, vx, vz, speed: player.speed, onFoot: player.mode === 'pied', vehicle: player.vehicle };
    for (const car of [...a.raiders]) {
      if (car.lost || Math.hypot(car.vehicle.x - p.x, car.vehicle.z - p.z) > 200) {
        this.abandon(car);
        a.raiders.splice(a.raiders.indexOf(car), 1);
        continue;
      }
      car.update(prey, p, 25, true, true);
    }
    a.gun -= 1 / 60;
    if (a.gun > 0) return;
    a.gun = 0.22 + Math.random() * 0.5;
    const shooter = a.raiders.find((c) => !c.deployed && c.crew > 0 && c.driver.direct && Math.hypot(c.vehicle.x - p.x, c.vehicle.z - p.z) < 36);
    if (shooter) this.events.carFire(shooter.vehicle, 'mitraillette');
  }

  private abandon(car: CrewedCar): void {
    car.vehicle.driver = 'aucun';
    car.squad.purpose = 'evenement';
    car.squad.leash = 40;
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
      const { layout } = this.city;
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
      const target = this.spawnRunaway(player);
      this.active = { kind: 'poursuite', target, hits: 0, cooldown: 0, lost: 0, time: 110 };
      this.events.message(offer.title, 'Rattrapez la voiture en fuite et stoppez-la : trois chocs, ou en tirant.');
    }
    this.events.chime('etape');
  }

  private spawnRunaway(player: Player): Vehicle {
    const { layout } = this.city;
    const p = player.position;
    const lane = LaneDriver.nearestLane(this.city, p.x, p.z, player.yaw);
    const a = layout.node(lane.i, lane.j);
    const b = layout.node(lane.i + lane.d.di, lane.j + lane.d.dj);
    const length = Math.abs(b.x - a.x) + Math.abs(b.z - a.z);
    const road = layout.roadFor(lane.i, lane.j, lane.d);
    // Première place libre devant le joueur.
    let along = Math.min(lane.along + 22, length - 14);
    let spot = layout.lanePoint(lane.i, lane.j, lane.d, along, road.lanes[0] as number);
    for (let k = 0; k < 5 && !this.fleet.isFree(spot.x, spot.z, 6); k++) {
      along -= 7;
      spot = layout.lanePoint(lane.i, lane.j, lane.d, along, road.lanes[0] as number);
    }
    for (const v of [...this.fleet.vehicles]) {
      if (v !== player.vehicle && v.driver !== 'police' && Math.hypot(v.x - spot.x, v.z - spot.z) < 6) this.traffic.remove(v);
    }
    const v = this.fleet.spawn('berline', '#0d0e11', spot.x, spot.z, Math.atan2(lane.d.di, lane.d.dj));
    v.driver = 'fuyard';
    v.setSpeed(9);
    this.traffic.assign(v, new LaneDriver(v, this.city, { ...lane, lane: 0, along }, { cruise: 17.5, turnSpeed: 8, reckless: true }));
    return v;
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
    if (a?.kind === 'poursuite') this.traffic.release(a.target);
    if (a?.kind === 'assaut' || a?.kind === 'butin') {
      a.squad.purpose = 'evenement';
      a.squad.hostile = false;
    }
    if (a?.kind === 'butin') {
      if (a.bag) this.pickups.remove(a.bag);
      for (const car of a.raiders) {
        this.abandon(car);
        car.squad.hostile = false;
      }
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
