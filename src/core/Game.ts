import { PointLight, Scene, Vector3 } from 'three';
import { CrowdRenderer, type Figure } from '../entities/Crowd';
import { Cover } from '../entities/Cover';
import { Player, type MoveIntent } from '../entities/Player';
import type { Vehicle } from '../entities/Vehicle';
import { WEAPONS, WEAPON_ORDER, type GunId } from '../entities/Weapons';
import { FIXED_STEP, PhysicsWorld } from '../physics/PhysicsWorld';
import { Arsenal } from '../systems/Arsenal';
import { AudioSystem } from '../systems/AudioSystem';
import { CameraRig } from '../systems/CameraRig';
import { CombatSystem } from '../systems/CombatSystem';
import { Effects } from '../systems/Effects';
import type { Fighter } from '../systems/FighterSystem';
import { Fleet, type HumanObstacle } from '../systems/Fleet';
import { Beacon, MissionSystem, type MissionEvents } from '../systems/MissionSystem';
import { PedestrianSystem } from '../systems/PedestrianSystem';
import { PickupSystem, type Pickup } from '../systems/PickupSystem';
import { PoliceSystem } from '../systems/PoliceSystem';
import { RenderPipeline } from '../systems/RenderPipeline';
import { StreetLife } from '../systems/StreetLife';
import { TrafficSystem, type Viewer } from '../systems/TrafficSystem';
import { WantedSystem } from '../systems/WantedSystem';
import { Cinema } from '../story/Cinema';
import { CHAPTERS, ROLES } from '../story/script';
import { buildStages, loadProgress, Story } from '../story/Story';
import { CinemaView } from '../ui/CinemaView';
import { Hud } from '../ui/Hud';
import { City } from '../world/City';
import { Sky } from '../world/Sky';
import { Input } from './Input';
import { clamp, damp, wrapAngle, type Vec2 } from './math';

const MAX_STEPS = 4;
const SHOP_PRICE = 150;
const DRIVE_BY: readonly string[] = ['pistolet', 'mitraillette'];
const GRUMBLES = ['« Non mais ça va pas, non ? »', '« Et mon chapeau, alors ! »', '« Appelez un agent ! »', '« C’est un trottoir, ici ! »'];

/** Ce qui interrompt la partie ; « objectif » est propre à l'histoire. */
type Setback = 'police' | 'hopital' | 'objectif';
/** Rayon dégagé autour d'une cinématique, en mètres. */
const STAGE_RADIUS = 11;

/** Chef d'orchestre : boucle de jeu, simulation à pas fixe et règles qui relient les systèmes. */
export class Game {
  readonly scene = new Scene();
  readonly city: City;
  readonly player: Player;
  readonly fleet: Fleet;
  readonly wanted = new WantedSystem();
  readonly police: PoliceSystem;
  readonly traffic: TrafficSystem;
  readonly pedestrians: PedestrianSystem;
  readonly missions: MissionSystem;
  readonly cinema: Cinema;
  readonly story: Story;
  readonly arsenal = new Arsenal();
  readonly combat: CombatSystem;
  readonly pickups: PickupSystem;
  readonly life: StreetLife;
  readonly rig: CameraRig;
  readonly hud: Hud;
  readonly input: Input;
  readonly pipeline: RenderPipeline;
  private readonly physics: PhysicsWorld;
  private readonly sky: Sky;
  private readonly crowd: CrowdRenderer;
  private readonly effects: Effects;
  private readonly audio = new AudioSystem();
  private readonly beacons: [PointLight, PointLight];
  private readonly humans: HumanObstacle[] = [];
  private readonly figures: Figure[] = [];
  private readonly wheelTracks = new Map<string, { x: number; z: number }>();

  private time = 0;
  private accumulator = 0;
  private last = 0;
  private paused = true;
  private crashCooldown = 0;
  private crouching = false;
  /** Garde l'arme levée un instant après un tir au jugé. */
  private raised = 0;
  private coverHint = false;
  private hintTimer = 0;
  private noiseTimer = 0;
  private readonly shops: Vec2[] = [];
  private readonly shopBeacons: Beacon[] = [];
  private readonly projected = new Vector3();
  private skid = 0;
  /** Compte à rebours avant réapparition (interpellation ou hôpital). */
  private respawn: { timer: number; reason: Setback } | null = null;

  constructor(container: HTMLElement) {
    this.pipeline = new RenderPipeline(container);
    const { renderer } = this.pipeline;
    this.input = new Input(renderer.domElement);
    this.sky = new Sky(this.scene, renderer);
    this.city = new City();
    this.scene.add(this.city.group);
    this.physics = new PhysicsWorld(this.city.colliders);
    this.fleet = new Fleet(this.scene, this.physics, this.city);
    // Ni voiture garée dans un halo de mission, ni devant un lieu du récit.
    const reserved = [...MissionSystem.offerSpots(this.city.layout), ...[...buildStages(this.city).values()].map((s) => s.curb)];
    this.traffic = new TrafficSystem(this.city, this.fleet, reserved);
    this.pedestrians = new PedestrianSystem(this.city);
    this.hud = new Hud(container, this.city.layout);

    // Départ sur le trottoir ensoleillé de l'avenue, face à la tour, un coupé garé juste devant.
    const avenue = this.city.layout.h(3);
    const start = this.city.layout.lanePoint(4, 3, { di: -1, dj: 0 }, 27, avenue.half + 2.6);
    this.player = new Player(this.city, start);
    this.player.teleport(start.x, start.z, -Math.PI / 2);
    this.fleet.spawn('sportive', '#14539a', start.x - 5, avenue.pos - avenue.parking, -Math.PI / 2);

    this.rig = new CameraRig(window.innerWidth / window.innerHeight, this.city.colliders);
    this.rig.snap(-Math.PI / 2);
    this.crowd = new CrowdRenderer(this.scene, 240);
    this.effects = new Effects(this.scene);
    this.combat = new CombatSystem(this.scene, this.city, this.fleet, this.player, this.pedestrians, this.effects, this.audio, {
      playerHit: (amount, from) => this.onPlayerHit(amount, from),
      marker: (kind) => {
        this.hud.mark(kind);
        this.audio.tick(kind);
      },
      civilianHit: (p, byPlayer) => {
        if (byPlayer && p.state === 'ko') this.wanted.report(this.quest.fighting ? 5 : 22);
      },
      vehicleHit: (v, byPlayer) => this.onVehicleHit(v, byPlayer),
      fighterKilled: (f, byPlayer) => this.onFighterKilled(f, byPlayer),
      noise: (x, z, radius) => this.onNoise(x, z, radius),
      exploded: (x, z, byPlayer, vehicle) => this.onExplosion(x, z, byPlayer, vehicle),
    });
    const { fighters } = this.combat;
    this.police = new PoliceSystem(this.city, this.fleet, this.traffic, this.wanted, fighters);
    this.police.onCarFire = (v, weapon) => this.fireFromCar(v, weapon);
    this.pickups = new PickupSystem(this.scene, this.city);
    const world = { city: this.city, fleet: this.fleet, traffic: this.traffic, fighters };
    const feedback: MissionEvents = {
      message: (title, detail) => this.hud.announce(title, detail),
      toast: (text) => this.hud.toast(text),
      chime: (kind) => this.audio.chime(kind),
      reward: (gun) => this.giveGun(gun),
      carFire: (v, weapon) => this.fireFromCar(v, weapon),
    };
    this.missions = new MissionSystem(this.scene, world, this.pickups, feedback);
    this.cinema = new Cinema(this.city, ROLES, this.effects, this.audio, new CinemaView(container, (visible) => (this.hud.hidden = !visible)));
    this.story = new Story(
      this.scene,
      { ...world, player: this.player, pickups: this.pickups, police: this.police, wanted: this.wanted, audio: this.audio, cinema: this.cinema },
      {
        ...feedback,
        reward: (gun) => {
          this.giveGun(gun);
          this.arsenal.select(gun);
        },
        defeat: (reason) => this.knockOut('objectif', reason),
        moved: () => {
          this.crouching = false;
          this.rig.snap(this.player.yaw);
        },
        equip: (guns) => this.arsenal.equip(guns),
        finished: () => this.hud.announce('Fin du prologue', 'La suite arrive. En attendant, la ville est à vous.', 7),
      },
    );
    this.life = new StreetLife(this.scene, this.city, this.pedestrians, this.effects, this.audio);
    this.player.armed = this.arsenal.armed;
    for (const [i, j, along] of [
      [3, 3, 26],
      [1, 5, 40],
      [5, 2, 34],
    ] as const) {
      const road = this.city.layout.h(j);
      const p = this.city.layout.lanePoint(i, j, { di: 1, dj: 0 }, along, road.half + 4.2);
      const beacon = new Beacon('#58d68d');
      beacon.group.position.set(p.x, 0.16, p.z);
      beacon.group.scale.setScalar(0.5);
      this.scene.add(beacon.group);
      this.shops.push(p);
      this.shopBeacons.push(beacon);
    }

    this.beacons = [new PointLight(0x2f6bff, 0, 26, 1.6), new PointLight(0xff2a2a, 0, 26, 1.6)];
    this.scene.add(...this.beacons);
    this.pipeline.setScene(this.scene, this.rig.camera);

    this.traffic.populate(this.viewer);
    this.pedestrians.populate(this.player.position);
    for (const v of this.fleet.vehicles) v.afterStep();

    window.addEventListener('resize', this.resize);
    this.resize();
    document.addEventListener('pointerlockchange', () => {
      if (!this.input.locked && !this.paused) this.pause();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && !this.paused) this.pause();
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && !this.paused && !this.input.locked) this.pause();
    });
  }

  start(): void {
    const progress = loadProgress();
    const names = CHAPTERS.map((c) => `${c.title} · ${c.name}`);
    this.hud.showTitle({
      chapters: names,
      unlocked: progress.unlocked,
      saved: progress.current ? (names[progress.current.chapter] ?? null) : null,
      onContinue: () => this.play(() => this.story.resume()),
      onChapter: (k) => this.play(() => this.story.begin(k)),
      onFree: () => this.resume(),
    });
    this.last = performance.now();
    this.pipeline.renderer.setAnimationLoop((now) => {
      const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
      this.last = now;
      this.frame(dt);
      if (!this.paused) this.pipeline.adapt(dt);
    });
  }

  private play(launch: () => void): void {
    this.resume();
    launch();
  }

  private resume(): void {
    this.paused = false;
    this.input.enabled = true;
    this.input.clear();
    this.input.requestLock();
    this.audio.start();
  }

  private pause(): void {
    this.paused = true;
    this.input.enabled = false;
    this.input.clear();
    this.audio.pause();
    this.hud.showPause({
      onResume: () => this.resume(),
      onRetry: this.story.running && this.playerActive ? () => this.play(() => this.story.retry()) : null,
      // Repartir d'une page neuve remet toute la ville dans son état initial.
      onQuit: () => window.location.reload(),
    });
  }

  private readonly resize = (): void => {
    const { innerWidth: w, innerHeight: h } = window;
    this.rig.camera.aspect = w / Math.max(1, h);
    this.rig.camera.updateProjectionMatrix();
    this.pipeline.resize(w, h);
    this.effects.resize(this.pipeline.renderer.domElement.height, this.rig.camera.fov);
  };

  private get viewer(): Viewer {
    const p = this.player.position;
    return { x: p.x, z: p.z, dirX: Math.sin(this.rig.yaw), dirZ: Math.cos(this.rig.yaw) };
  }

  /** Une image : simulation à pas fixe, puis interpolation visuelle et rendu. */
  frame(dt: number, render = true): void {
    if (!this.paused) {
      if (this.cinema.active) this.cinema.update(dt, this.input);
      this.handleKeys();
      this.accumulator = Math.min(this.accumulator + dt, FIXED_STEP * MAX_STEPS);
      while (this.accumulator >= FIXED_STEP) {
        this.accumulator -= FIXED_STEP;
        this.step();
      }
      this.time += dt;
      this.simulateFrame(dt);
    }
    this.present(this.paused ? 0 : dt, render);
  }

  private get playerDown(): boolean {
    return this.respawn !== null;
  }

  /** Le joueur a la main : ni K.-O., ni cinématique. */
  private get playerActive(): boolean {
    return !this.playerDown && !this.cinema.active;
  }

  /** Mission suivie : l'histoire si elle est en cours, sinon les missions libres. */
  private get quest(): Story | MissionSystem {
    return this.story.running ? this.story : this.missions;
  }

  private handleKeys(): void {
    if (this.input.consume('char:m')) this.hud.toast(this.audio.toggleMute() ? 'Son coupé' : 'Son rétabli');
    const { player, input, arsenal } = this;
    const enter = input.consume('KeyF');
    const buy = input.consume('KeyE');
    const reload = input.consume('KeyR');
    const grenade = input.consume('KeyG');
    const crouch = input.consume('KeyC');
    // Touche physique : A sur un clavier AZERTY, Q sur un QWERTY.
    const cover = input.consume('KeyQ');
    let changed = false;
    WEAPON_ORDER.forEach((id, k) => {
      if (input.consume(`Digit${k + 1}`)) changed = arsenal.select(id) || changed;
    });
    if (player.mode === 'pied') {
      const wheel = input.consumeWheel();
      if (wheel) changed = arsenal.cycle(Math.sign(wheel)) || changed;
    }
    if (changed) this.audio.reload();
    if (!this.playerActive) return;
    if (reload && arsenal.reload()) this.audio.reload();
    if (crouch && player.mode === 'pied') {
      this.crouching = player.cover ? true : !this.crouching;
      player.cover = null;
    }
    if (cover) this.toggleCover();
    if (grenade && arsenal.grenades > 0 && player.mode === 'pied' && !player.stunned) {
      arsenal.grenades--;
      this.combat.throwGrenade();
      if (!this.quest.fighting) this.police.provoke();
    }
    if (buy) this.buy();
    if (!enter) return;
    if (player.mode === 'conduit' && player.vehicle) this.leaveVehicle(player.vehicle);
    else if (player.mode === 'pied' && !player.stunned) {
      const v = this.enterable();
      if (v) this.enterVehicle(v);
    }
  }

  /** Direction demandée au clavier, dans le repère du monde (norme 0 ou 1). */
  private get heading(): Vec2 {
    const { moveX, moveY } = this.input;
    const l = Math.hypot(moveX, moveY);
    if (l === 0) return { x: 0, z: 0 };
    const sin = Math.sin(this.rig.yaw);
    const cos = Math.cos(this.rig.yaw);
    return { x: (sin * moveY - cos * moveX) / l, z: (cos * moveY + sin * moveX) / l };
  }

  private get canHide(): boolean {
    const { player } = this;
    return player.mode === 'pied' && player.grounded && !player.stunned && !player.rolling;
  }

  /** Se plaque contre l'abri le plus proche, file vers le suivant ou quitte l'abri. */
  private toggleCover(): void {
    const { player } = this;
    if (!this.canHide) return;
    const way = this.heading;
    const moving = way.x !== 0 || way.z !== 0;
    const look = { x: Math.sin(this.rig.yaw), z: Math.cos(this.rig.yaw) };
    const { vehicles } = this.fleet;
    const from = player.cover;
    if (from) {
      const next = moving ? Cover.find(this.city, vehicles, player, way, 7, { skip: from, ahead: 0.75, look: { x: -from.face.nx, z: -from.face.nz } }) : null;
      player.cover = null;
      if (next) player.takeCover(next);
      return;
    }
    const spot = (moving ? Cover.find(this.city, vehicles, player, way, 5, { ahead: 0.6, look }) : null) ?? Cover.find(this.city, vehicles, player, look, 2.6);
    if (!spot) {
      this.hud.toast('Aucun abri à portée.');
      return;
    }
    this.crouching = false;
    player.takeCover(spot);
  }

  private get nearShop(): boolean {
    const { player } = this;
    return player.mode === 'pied' && this.shops.some((s) => Math.hypot(s.x - player.x, s.z - player.z) < 2.4);
  }

  /** Armurier : gilet, munitions et grenades en un seul achat. */
  private buy(): void {
    const { player, arsenal } = this;
    if (!this.nearShop) return;
    if (player.money < SHOP_PRICE) {
      this.hud.toast(`Il vous faut ${SHOP_PRICE} €.`);
      return;
    }
    player.money -= SHOP_PRICE;
    player.armor = 100;
    player.health = 100;
    arsenal.supply(2);
    arsenal.addGrenades(3);
    this.audio.pickup();
    this.hud.toast('Gilet, munitions et grenades : bonne chance.');
  }

  private enterable(): Vehicle | null {
    return this.fleet.nearest(this.player.x, this.player.z, 2.8, (v) => Math.abs(v.speed) < 6 && !v.wreck && v.fire === null);
  }

  private giveGun(gun: GunId): void {
    const fresh = this.arsenal.give(gun);
    if (fresh) this.arsenal.select(gun);
    this.hud.toast(fresh ? `Nouvelle arme : ${WEAPONS[gun].label}` : `Munitions : ${WEAPONS[gun].label}`);
    this.audio.pickup();
  }

  /** Ramassage ; renvoie false si l'objet est inutile pour l'instant. */
  private take(p: Pickup): boolean {
    const { player, arsenal } = this;
    switch (p.kind) {
      case 'sacoche':
        return false;
      case 'soin':
        if (player.health >= 99) return false;
        player.health = 100;
        this.hud.toast('Trousse de soins');
        break;
      case 'gilet':
        if (player.armor >= 99) return false;
        player.armor = 100;
        this.hud.toast('Gilet de protection');
        break;
      case 'argent':
        player.money += p.amount;
        this.hud.toast(`+ ${p.amount} €`);
        break;
      case 'munitions':
        arsenal.supply();
        this.hud.toast('Munitions');
        break;
      case 'grenades':
        arsenal.addGrenades(2);
        this.hud.toast('Grenades');
        break;
      default:
        this.giveGun(p.kind);
        return true;
    }
    this.audio.pickup();
    return true;
  }

  private onPlayerHit(amount: number, from: Vec2): void {
    const p = this.player.position;
    // Angle de l'attaquant par rapport au regard, dans le sens horaire à l'écran.
    const bearing = Math.atan2(from.x - p.x, from.z - p.z);
    this.hud.hurt(wrapAngle(this.rig.yaw - bearing), amount);
    this.rig.addShake(clamp(amount / 60, 0.08, 0.6));
    this.audio.thud(0);
  }

  private onVehicleHit(v: Vehicle, byPlayer: boolean): void {
    if (v.damage >= 100) this.quest.targetDestroyed(v);
    if (!byPlayer || v === this.quest.chaseTarget) return;
    if (v.driver === 'police') this.wanted.report(2.5);
    else if (v.driver === 'civil') this.wanted.report(this.quest.fighting ? 0.3 : 1.5);
  }

  private onFighterKilled(f: Fighter, byPlayer: boolean): void {
    const { faction } = f.squad;
    if (byPlayer && faction === 'police') this.wanted.report(20);
    else if (byPlayer && !this.quest.fighting) this.wanted.report(2);
    if (faction === 'police' && !byPlayer) return;
    const near = (): Vec2 => ({ x: f.x + Math.random() - 0.5, z: f.z + Math.random() - 0.5 });
    const roll = Math.random();
    if (roll < 0.34) this.pickups.place(f.weapon, near());
    else if (roll < 0.62) this.pickups.place('munitions', near());
    else if (roll < 0.74) this.pickups.place('soin', near()).timer = 45;
    if (faction !== 'police' && Math.random() < 0.6) this.pickups.place('argent', near(), 20 + Math.floor(Math.random() * 9) * 5);
  }

  /** Un coup de feu ou une explosion : passants, pigeons et conducteurs réagissent. */
  private onNoise(x: number, z: number, radius: number): void {
    if (this.noiseTimer > 0 && radius < 60) return;
    this.noiseTimer = 0.3;
    this.pedestrians.scare(x, z, radius);
    this.life.startle(x, z, radius + 10);
    this.traffic.panic(x, z, radius * 0.75, (v) => this.ejectDriver(v));
  }

  private onExplosion(x: number, z: number, byPlayer: boolean, vehicle: Vehicle | null): void {
    const d = Math.hypot(x - this.player.position.x, z - this.player.position.z);
    this.rig.addShake(clamp(1.3 - d / 45, 0, 1));
    if (vehicle) {
      // L'épave n'a plus de conducteur, quel qu'il soit.
      if (vehicle.driver === 'police') this.police.release(vehicle);
      this.quest.targetDestroyed(vehicle);
      if (vehicle !== this.player.vehicle) this.traffic.release(vehicle);
      vehicle.driver = 'aucun';
    }
    if (byPlayer) {
      if (!this.quest.fighting) this.police.provoke();
      this.wanted.report(this.quest.fighting ? 2 : 15);
    }
  }

  private ejectDriver(v: Vehicle): void {
    const f = v.forward;
    const d = v.spec.width / 2 + 0.6;
    this.pedestrians.eject(v.x + f.z * d - f.x, v.z - f.x * d - f.z, v);
  }

  /** Tir par la vitre d'une voiture ennemie en marche. */
  private fireFromCar(v: Vehicle, weapon: GunId): void {
    const p = this.player.position;
    const dx = p.x - v.x;
    const dz = p.z - v.z;
    const d = Math.hypot(dx, dz) || 1;
    const from = { x: v.x + (dx / d) * 1.2, y: 1.25, z: v.z + (dz / d) * 1.2 };
    const height = this.player.mode === 'conduit' ? 1.1 : this.player.y + this.player.height * 0.65;
    const spread = 0.05 + this.player.speed * 0.0022;
    const jitter = (): number => (Math.random() + Math.random() - 1) * spread;
    const x = dx / d + jitter();
    const y = (height - from.y) / d + jitter() * 0.6;
    const z = dz / d + jitter();
    const n = Math.hypot(x, y, z);
    this.combat.fire({ weapon, byPlayer: false, faction: v.driver === 'police' ? 'police' : 'corbeaux', owner: v, vehicle: v }, from, { x: x / n, y: y / n, z: z / n });
  }

  /** Obstacle bas juste devant : se lever pour tirer par-dessus. */
  private get behindLowCover(): boolean {
    const { player, rig } = this;
    const at = (y: number, d: number): { x: number; y: number; z: number } => ({ x: player.x + Math.sin(rig.yaw) * d, y: player.y + y, z: player.z + Math.cos(rig.yaw) * d });
    const { ballistics } = this.combat;
    return !ballistics.clear(at(0.85, 0), at(0.85, 2.4)) && ballistics.clear(at(1.5, 0), at(1.5, 2.4));
  }

  /** Visée et tir du joueur, au pas fixe. */
  private handleWeapon(h: number, active: boolean): boolean {
    const { input, arsenal, player } = this;
    const pressed = input.consume('tir') && active;
    const held = input.fire && active;
    const driving = player.mode === 'conduit';
    this.raised = Math.max(0, this.raised - h);
    const usable = driving ? DRIVE_BY.includes(arsenal.current) : player.mode === 'pied' && !player.stunned && !player.rolling;
    if (usable && (pressed || held)) {
      this.raised = 0.9;
      // L'arme doit être levée avant que le premier coup parte.
      const ready = driving || arsenal.current === 'poings' || (arsenal.armed.aim > 0.75 && player.exposed);
      if (pressed && player.walled) this.hud.toast('Longez le mur jusqu’à un angle pour tirer.');
      const result = ready ? arsenal.trigger(pressed || !arsenal.spec.auto, held) : null;
      if (result === 'tir') this.shoot();
      else if (result === 'vide' && !arsenal.reload()) this.audio.dry();
      else if (result === 'vide') this.audio.reload();
    } else {
      arsenal.trigger(false, false);
    }
    const { slot } = arsenal;
    if (slot && slot.magazine === 0 && slot.reserve > 0 && !arsenal.isReloading && arsenal.armed.recoil < 0.1 && arsenal.reload()) this.audio.reload();
    const up = active && usable && !player.walled && (input.aim || this.raised > 0);
    const p = player.position;
    const a = this.combat.aim.point;
    const pitch = Math.atan2(player.y + player.muzzleHeight - a.y, Math.max(0.8, Math.hypot(a.x - p.x, a.z - p.z)));
    arsenal.update(h, up && !driving, pitch);
    return up;
  }

  private shoot(): void {
    const { arsenal, player } = this;
    this.combat.playerFire(arsenal);
    const { kick } = arsenal.spec;
    if (arsenal.current === 'poings') return;
    this.rig.kick(kick * (this.input.aim ? 0.8 : 1.1), (Math.random() - 0.5) * kick * 0.7);
    this.rig.addShake(kick * 4);
    this.combat.fighters.provoke(player.position.x, player.position.z, 20);
    // Des témoins finissent par appeler la police, sauf dans le quartier général d'une bande.
    if (this.quest.fighting && this.wanted.level < 2) return;
    this.police.provoke();
    this.wanted.report(0.8);
  }

  private enterVehicle(v: Vehicle): void {
    const occupied = v.driver !== 'aucun';
    if (v.driver === 'police') {
      this.police.release(v);
      this.wanted.report(34);
      this.hud.toast('Voiture de police dérobée !');
    } else if (occupied) {
      this.wanted.report(7);
    }
    if (this.quest.chaseTarget === v) {
      if (this.story.running) this.story.targetBoarded();
      else this.missions.fail('Le fuyard a abandonné sa voiture.');
    }
    this.traffic.release(v);
    if (occupied) this.ejectDriver(v);
    v.controls.handbrake = true;
    v.driver = 'joueur';
    this.player.enter(v);
    if (!DRIVE_BY.includes(this.arsenal.current)) this.arsenal.select(this.arsenal.has('mitraillette') ? 'mitraillette' : 'pistolet');
    this.audio.door();
  }

  private leaveVehicle(v: Vehicle): void {
    if (Math.abs(v.speed) > (v.fire === null ? 5 : 14)) {
      this.hud.toast('Ralentissez avant de descendre.');
      return;
    }
    if (!this.player.exit()) {
      this.hud.toast('Aucune portière dégagée.');
      return;
    }
    v.driver = 'aucun';
    v.siren = false;
    v.horn = false;
    this.crouching = false;
    this.audio.door();
  }

  /** Pas de simulation fixe (60 Hz) : commandes, IA, physique, chocs. */
  private step(): void {
    const { player, input } = this;
    const h = FIXED_STEP;
    this.humans.length = 0;
    this.pedestrians.humans(this.humans);
    this.combat.fighters.humans(this.humans);
    if (!this.cinema.active && (player.mode === 'pied' || player.mode === 'monte')) this.humans.push({ x: player.x, z: player.z, isPlayer: true });

    const active = this.playerActive;
    this.combat.refresh(active);
    if (!active) player.cover = null;
    const up = this.handleWeapon(h, active);
    if (input.run && !up && input.moveY !== 0) this.crouching = false;
    const intent: MoveIntent = {
      x: 0,
      z: 0,
      run: input.run,
      jump: false,
      aim: up,
      face: this.rig.yaw,
      crouch: this.crouching && !(up && this.behindLowCover),
      blind: up && !input.aim,
    };
    const jump = input.consume('Space');
    if (player.mode === 'conduit' && player.vehicle) {
      const { controls } = player.vehicle;
      controls.throttle = active ? input.moveY : 0;
      controls.steer = active ? input.moveX : 0;
      controls.handbrake = active ? input.space : true;
      player.vehicle.horn = active && input.horn;
    } else if (active) {
      Object.assign(intent, this.heading);
      // En visant ou accroupi, Espace déclenche une roulade.
      if (jump && (up || this.crouching || player.cover)) player.startRoll(intent);
      else intent.jump = jump;
    }

    this.traffic.fixedUpdate(this.humans);
    this.police.fixedUpdate(player, this.viewer, active);
    this.quest.fixedUpdate(player);
    for (const v of this.fleet.vehicles) v.fixedUpdate();
    this.physics.step();
    for (const v of this.fleet.vehicles) v.afterStep();
    player.fixedUpdate(h, intent, this.fleet.vehicles);
    this.resolveImpacts();
    this.knockProps();
    this.traffic.stream(this.viewer, player.vehicle);
    this.crashCooldown = Math.max(0, this.crashCooldown - h);
  }

  private resolveImpacts(): void {
    const own = this.player.vehicle;
    const p = this.player.position;
    for (const impact of this.physics.impacts) {
      const a = this.fleet.fromBody(impact.a);
      const b = this.fleet.fromBody(impact.b);
      if (!a) continue;
      const { speed } = impact;
      if (speed > 2.5) {
        a.damage = Math.min(100, a.damage + (speed - 2) * (a.driver === 'police' ? 0.45 : a === own ? 0.7 : 1.5));
        this.audio.crash(speed, Math.hypot(a.x - p.x, a.z - p.z));
        const f = a.forward;
        const side = b ? Math.sign((b.x - a.x) * f.x + (b.z - a.z) * f.z) || 1 : Math.sign(a.speed) || 1;
        this.effects.emit('etincelle', a.x + f.x * side * a.spec.length * 0.48, 0.6, a.z + f.z * side * a.spec.length * 0.48, Math.min(14, 3 + speed), 3.5);
      }
      if (a !== own || this.player.mode !== 'conduit') continue;
      if (speed > 2) this.rig.addShake(clamp(speed / 18, 0.12, 0.9));
      if (speed > 8) this.player.hurt((speed - 8) * 0.8);
      if (!b) continue;
      if (b === this.quest.chaseTarget) {
        this.quest.registerHit(speed);
        continue;
      }
      // Seuls les chocs provoqués par le joueur comptent.
      const f = { x: b.x - a.x, z: b.z - a.z };
      const l = Math.hypot(f.x, f.z) || 1;
      const push = (a.approach.x * f.x + a.approach.z * f.z) / l;
      const received = -(b.approach.x * f.x + b.approach.z * f.z) / l;
      if (speed < 2.2 || this.crashCooldown > 0 || push < 1.5 || received > push) continue;
      this.crashCooldown = 0.9;
      this.wanted.report(clamp(speed * 1.7, 5, 18) + (b.driver === 'police' ? 10 : 0));
    }
  }

  /** Mobilier urbain renversé par les voitures. */
  private knockProps(): void {
    for (const v of this.fleet.vehicles) {
      const speed = Math.hypot(v.velocity.x, v.velocity.z);
      if (speed < 2) continue;
      const f = v.forward;
      this.city.props.near(v.x, v.z, (p) => {
        const dx = p.x - v.x;
        const dz = p.z - v.z;
        if (Math.abs(dx * f.x + dz * f.z) > v.spec.length / 2 + p.radius) return;
        if (Math.abs(-dx * f.z + dz * f.x) > v.spec.width / 2 + p.radius) return;
        this.city.props.knock(p, v.velocity.x / speed, v.velocity.z / speed, speed);
        const loss = p.tall ? 0.86 : 0.97;
        v.body.velocity.x *= loss;
        v.body.velocity.z *= loss;
        const distance = Math.hypot(p.x - this.player.x, p.z - this.player.z);
        this.audio.crash(p.tall ? 6 : 3, distance);
        this.effects.emit(p.tall ? 'etincelle' : 'poussiere', p.x, 0.5, p.z, 5, 1.8);
        if (v === this.player.vehicle) {
          this.wanted.report(p.tall ? 3.5 : 1);
          if (p.tall) this.rig.addShake(0.3);
        }
      });
    }
  }

  /** Règles évaluées une fois par image. */
  private simulateFrame(dt: number): void {
    const { player, wanted } = this;
    const center = player.position;
    const own = player.mode === 'conduit' ? player.vehicle : null;
    this.noiseTimer -= dt;
    this.combat.fighters.update(dt, player, this.playerActive);
    this.combat.update(dt);
    this.life.update(dt, this.time, center, this.fleet.vehicles);
    this.pickups.update(dt, this.time, center, player.mode === 'pied' && this.playerActive ? 1.4 : 0, (p) => this.take(p));
    this.city.update(dt, center.x, center.z);
    this.pedestrians.update(dt, center, this.fleet.vehicles, own);
    for (const hit of this.pedestrians.hits) {
      this.effects.emit('poussiere', hit.x, 0.6, hit.z, 5, 1.2);
      this.audio.crash(hit.speed * 0.4, Math.hypot(hit.x - center.x, hit.z - center.z));
      if (hit.vehicle !== own) continue;
      wanted.report(16);
      this.hud.toast(GRUMBLES[Math.floor(Math.random() * GRUMBLES.length)] as string);
    }
    if (own?.onSidewalk && Math.abs(own.speed) > 3) wanted.report(6 * dt);

    if (wanted.consumeOffence()) this.police.alert(center);
    const before = wanted.level;
    wanted.update(dt, this.police.seen);
    if (before > 0 && wanted.level === 0) this.hud.toast('Vous avez semé la police.');
    wanted.muted = this.story.scripted;
    if (this.story.running) {
      this.missions.hide();
      if (!this.playerDown) this.story.update(dt, this.time, this.viewer);
    } else if (!this.playerDown) this.missions.update(dt, this.time, player, this.viewer);
    this.vehicleEffects(dt);
    this.effects.update(dt);

    if (!this.respawn && player.health <= 0) this.knockOut('hopital');
    else if (!this.respawn && this.police.arrest >= 1) this.knockOut('police');
    if (this.respawn) {
      this.respawn.timer -= dt;
      this.hud.fade = this.respawn.timer < 0.9;
      if (this.respawn.timer <= 0) this.recover(this.respawn.reason);
    }
    this.pipeline.drain = this.respawn ? clamp(1 - (this.respawn.timer - 2) / 0.8, 0, 1) : 0;
  }

  private knockOut(reason: Setback, detail = ''): void {
    this.respawn = { timer: 3.4, reason };
    this.crouching = false;
    if (!this.story.running) this.missions.fail(reason === 'police' ? 'Vous avez été interpellé.' : 'Vous êtes hors d’état de continuer.');
    if (reason === 'objectif') this.hud.announce('Mission échouée', detail, 3.4);
    else if (reason === 'police') this.hud.announce('Au poste !', 'La police vous a interpellé.', 3.4);
    else this.hud.announce('K.-O.', 'Direction l’Hôtel-Dieu.', 3.4);
    this.audio.chime('perdu');
  }

  private recover(reason: Setback): void {
    const { player, city } = this;
    if (this.story.running) {
      this.respawn = null;
      this.hud.fade = false;
      this.story.retry();
      return;
    }
    const fee = Math.min(player.money, reason === 'police' ? 100 : 60);
    player.money -= fee;
    player.health = 100;
    if (player.vehicle) {
      player.vehicle.driver = 'aucun';
      player.vehicle.horn = false;
      player.vehicle.siren = false;
    }
    this.wanted.clear();
    this.police.standDown();
    const n = city.layout.nearestNode(player.x, player.z);
    const j = clamp(n.j, 1, city.layout.rows - 2);
    const i = clamp(n.i, 1, city.layout.cols - 3);
    const road = city.layout.h(j);
    const p = city.layout.lanePoint(i, j, { di: 1, dj: 0 }, 24, road.half + 2.6);
    player.teleport(p.x, p.z, Math.PI / 2);
    this.rig.snap(Math.PI / 2);
    this.respawn = null;
    this.hud.fade = false;
    this.hud.toast(reason === 'police' ? `Amende réglée : ${fee} €` : `Frais d’hospitalisation : ${fee} €`);
  }

  /** Traces de pneus, fumée des dérapages et des moteurs abîmés. */
  private vehicleEffects(dt: number): void {
    const p = this.player.position;
    let loudest = 0;
    for (const v of this.fleet.vehicles) {
      const d = Math.hypot(v.x - p.x, v.z - p.z);
      if (d > 70) continue;
      const f = v.forward;
      if (v.damage > 65 && !v.wreck && Math.random() < dt * (v.damage - 50) * 0.35)
        this.effects.emit('fumee', v.x + f.x * v.spec.length * 0.36, 1, v.z + f.z * v.spec.length * 0.36, 1, 0.5, 0, 0.6, 0);
      const sliding = Math.abs(v.slip) > 2.6 || (v.controls.handbrake && Math.abs(v.speed) > 5);
      for (const s of [-1, 1]) {
        const key = `${v.id}:${s}`;
        const wx = v.x - f.x * v.spec.wheelBase * 0.5 - f.z * s * v.spec.width * 0.42;
        const wz = v.z - f.z * v.spec.wheelBase * 0.5 + f.x * s * v.spec.width * 0.42;
        const previous = this.wheelTracks.get(key);
        if (!sliding) {
          if (previous) this.wheelTracks.delete(key);
          continue;
        }
        if (!previous) this.wheelTracks.set(key, { x: wx, z: wz });
        else if (Math.hypot(wx - previous.x, wz - previous.z) > 0.3) {
          if (this.city.layout.onRoad(wx, wz)) this.effects.skid(previous.x, previous.z, wx, wz);
          previous.x = wx;
          previous.z = wz;
        }
        if (Math.random() < dt * 22) this.effects.emit('poussiere', wx, 0.15, wz, 1, 0.6);
      }
      if (sliding) loudest = Math.max(loudest, clamp((Math.abs(v.slip) + Math.abs(v.speed) * 0.25) / 9, 0, 1) * clamp(1 - d / 45, 0, 1));
    }
    this.skid = damp(this.skid, loudest, 14, dt);
    if (Math.random() < dt * 2.2) {
      const a = Math.random() * 6.28;
      const r = 6 + Math.random() * 16;
      this.effects.emit('feuille', p.x + Math.cos(a) * r, 6, p.z + Math.sin(a) * r, 1, 0.5, 0.8, 0, 0.3);
    }
  }

  private present(dt: number, render: boolean): void {
    const { player, fleet } = this;
    const alpha = this.accumulator / FIXED_STEP;
    for (const v of fleet.vehicles) v.render(alpha, dt, this.time);
    const stepped = player.render(alpha, dt);
    if (stepped && !this.paused) this.audio.step(player.figure.gait > 1.3);
    const filming = this.cinema.active;
    const aiming = this.input.aim && this.playerActive && !player.rolling && (player.mode === 'pied' || player.mode === 'conduit') && this.arsenal.current !== 'poings' && !player.walled;
    const { cover } = player;
    this.rig.update(dt || 1 / 60, alpha, player, this.input.consumeMouse(), { aiming, armed: this.arsenal.current !== 'poings', shoulder: cover && !cover.low ? cover.lean || cover.side : 1 });
    if (filming) this.cinema.frame(this.rig.camera);
    this.rig.camera.updateMatrixWorld();
    this.combat.updateAim(this.rig.camera);
    this.effects.resize(this.pipeline.renderer.domElement.height, this.rig.camera.fov);
    this.sky.update(player.position.x, player.position.z, this.rig.camera.position);
    const stage = this.cinema.center;
    this.sky.interior(stage !== null && stage.x < this.city.layout.bounds.x0 - 100);

    this.figures.length = 0;
    this.figures.push(...this.cinema.figures, ...this.story.extras);
    if (player.visible && !filming) this.figures.push(player.figure);
    const set = this.cinema.center;
    const others = [...this.combat.fighters.all, ...this.pedestrians.riders, ...this.pedestrians.all];
    // Les passants n'entrent pas dans le champ d'une scène.
    this.figures.push(...(set ? others.filter((f) => Math.hypot(f.x - set.x, f.z - set.z) > STAGE_RADIUS) : others));
    const eye = this.rig.camera.position;
    const gaze = this.rig.camera.getWorldDirection(this.projected);
    const flat = Math.hypot(gaze.x, gaze.z) || 1;
    this.crowd.render(this.figures, { x: eye.x, z: eye.z, dirX: gaze.x / flat, dirZ: gaze.z / flat });
    this.shopBeacons.forEach((b) => b.update(this.time));
    this.updateBeacons();
    this.updateHud(dt);
    this.updateAudio(dt);
    if (render) this.pipeline.render(dt);
  }

  private updateBeacons(): void {
    const p = this.player.position;
    const nearest = fleetNearest(this.fleet.vehicles, p.x, p.z);
    const t = (this.time * 2.4) % 1;
    this.beacons.forEach((light, k) => {
      const on = nearest && (k ? t > 0.5 : t < 0.5);
      light.intensity = on ? 22 : 0;
      if (nearest) light.position.set(nearest.x + (k ? -0.4 : 0.4), 2.2, nearest.z);
    });
  }

  /** Abri proche signalé pendant un affrontement, recherché quelques fois par seconde. */
  private updateCoverHint(dt: number): void {
    this.hintTimer -= dt;
    if (this.hintTimer > 0) return;
    this.hintTimer = 0.25;
    const { player } = this;
    const { fighters } = this.combat;
    const danger = fighters.all.some((f) => !f.dead && fighters.hostileToPlayer(f) && Math.hypot(f.x - player.x, f.z - player.z) < 55);
    const look = { x: Math.sin(this.rig.yaw), z: Math.cos(this.rig.yaw) };
    this.coverHint = danger && this.playerActive && this.canHide && !player.cover && Cover.find(this.city, this.fleet.vehicles, player, look, 2.6) !== null;
  }

  private updateHud(dt: number): void {
    this.updateCoverHint(dt);
    const { player, wanted, quest } = this;
    const v = player.vehicle;
    const driving = player.mode === 'conduit' && v !== null;
    const near = player.mode === 'pied' && !this.playerDown ? this.enterable() : null;
    const p = player.position;
    const { arsenal } = this;
    const { slot } = arsenal;
    const shop = this.nearShop;
    const armedNow = arsenal.current !== 'poings' && (driving ? DRIVE_BY.includes(arsenal.current) && (this.input.aim || this.raised > 0) : player.mode === 'pied');
    const aimedAt = this.combat.aim.hit?.target?.owner;
    const hot = this.combat.fighters.all.some((f) => f === aimedAt);
    // Ouverture du réticule : dispersion réelle projetée à l'écran.
    const spread = (player.cover?.blind ? 3 : 1) * arsenal.spread(this.input.aim, player.speed, player.crouched);
    const gap = 3 + (spread * window.innerHeight) / (2 * Math.tan((this.rig.camera.fov * Math.PI) / 360));
    this.hud.update(dt, {
      armor: player.armor,
      weapon: driving && !DRIVE_BY.includes(arsenal.current) ? null : { magazine: slot?.magazine ?? null, reserve: slot?.reserve ?? 0, grenades: arsenal.grenades, reloading: arsenal.isReloading },
      reticle: armedNow && !this.playerDown ? { gap, hot: hot && !this.combat.aim.blocked, blocked: this.combat.aim.blocked } : null,
      bubbles: this.speechBubbles(),
      money: player.money,
      stars: wanted.level,
      evading: wanted.level > 0 && wanted.evasion > 0.02,
      health: player.health,
      status: driving ? v.spec.label : arsenal.spec.label,
      detail: driving ? (v.fire === null ? `État ${Math.round(100 - v.damage)} %` : 'En feu, sortez !') : player.stunned ? 'Sonné' : player.cover ? 'À couvert' : player.crouched ? 'Accroupi' : 'À pied',
      street: this.city.layout.streetName(p.x, p.z),
      speed: driving ? v.speed : null,
      prompt: shop
        ? { key: 'E', text: `Armurier : gilet, munitions, grenades (${SHOP_PRICE} €)` }
        : this.coverHint
          ? { key: 'A', text: 'Se mettre à couvert' }
          : near
          ? { key: 'F', text: near.driver === 'aucun' ? `Monter : ${near.spec.label}` : `Prendre le volant : ${near.spec.label}` }
          : null,
      arrest: this.playerDown ? 0 : this.police.arrest,
      objective: quest.status,
      craving: this.story.running ? player.craving : null,
    });
    this.hud.minimap.update({
      center: p,
      yaw: driving ? v.yaw : player.yaw,
      cameraYaw: this.rig.yaw,
      speed: player.speed,
      vehicles: this.fleet.vehicles,
      ownVehicle: v,
      offers: this.story.running ? [] : this.missions.offers,
      goal: quest.goal,
      fighters: this.combat.fighters.all
        .filter((f) => !f.dead)
        .map((f) => ({ x: f.x, z: f.z, tone: this.combat.fighters.hostileToPlayer(f) ? ('hostile' as const) : f.squad.faction === 'police' ? ('police' as const) : ('neutre' as const) })),
      pickups: this.pickups.all.filter((k) => k.active).map((k) => ({ x: k.x, z: k.z, color: k.kind === 'soin' ? '#4fd07c' : k.kind === 'gilet' ? '#4aa0ee' : '#f2b632' })),
      shops: this.shops,
      time: this.time,
    });
  }

  /** Répliques des passants proches, projetées à l'écran. */
  private speechBubbles(): { x: number; y: number; text: string }[] {
    const out: { x: number; y: number; text: string }[] = [];
    const { camera } = this.rig;
    for (const p of this.pedestrians.all) {
      if (p.lineTime <= 0 || out.length >= 4) continue;
      if (Math.hypot(p.x - camera.position.x, p.z - camera.position.z) > 20) continue;
      const v = this.projected.set(p.x, p.y + (p.pose === 'assis' ? 1.55 : 2.05), p.z).project(camera);
      if (v.z > 1 || Math.abs(v.x) > 0.95 || Math.abs(v.y) > 0.95) continue;
      out.push({ x: ((v.x + 1) / 2) * window.innerWidth, y: ((1 - v.y) / 2) * window.innerHeight, text: p.line });
    }
    return out;
  }

  private updateAudio(dt: number): void {
    const { player } = this;
    const p = player.position;
    const v = player.mode === 'conduit' ? player.vehicle : null;
    let siren = Infinity;
    let horn = Infinity;
    for (const o of this.fleet.vehicles) {
      const d = Math.hypot(o.x - p.x, o.z - p.z);
      if (o.siren) siren = Math.min(siren, d);
      if (o.horn && o !== v) horn = Math.min(horn, d);
    }
    this.audio.update({
      driving: v !== null,
      speed: v?.speed ?? 0,
      throttle: v?.controls.throttle ?? 0,
      topSpeed: v?.spec.topSpeed ?? 40,
      horn: v?.horn ?? false,
      skid: this.skid,
      sirenDistance: siren,
      npcHornDistance: horn,
      musicDistance: this.life.musicDistance,
      dt,
    });
  }
}

function fleetNearest(vehicles: readonly Vehicle[], x: number, z: number): Vehicle | null {
  let best: Vehicle | null = null;
  let distance = 90;
  for (const v of vehicles) {
    const d = v.siren ? Math.hypot(v.x - x, v.z - z) : Infinity;
    if (d < distance) {
      distance = d;
      best = v;
    }
  }
  return best;
}
