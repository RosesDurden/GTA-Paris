import { Mesh, MeshStandardMaterial, SphereGeometry, Vector3, type PerspectiveCamera, type Scene } from 'three';
import { clamp } from '../core/math';
import type { Player } from '../entities/Player';
import type { Vehicle } from '../entities/Vehicle';
import { MUZZLE, WEAPONS, type GunId, type WeaponId } from '../entities/Weapons';
import { Ballistics, type Hit, type Point3, type Target } from '../physics/Ballistics';
import type { City } from '../world/City';
import type { Arsenal } from './Arsenal';
import type { AudioSystem } from './AudioSystem';
import type { Effects } from './Effects';
import { Fighter, FighterSystem, type Faction } from './FighterSystem';
import type { Fleet } from './Fleet';
import type { Pedestrian, PedestrianSystem } from './PedestrianSystem';

export interface CombatEvents {
  playerHit(amount: number, from: { x: number; z: number }): void;
  marker(kind: 'touche' | 'tete' | 'fatal'): void;
  civilianHit(p: Pedestrian, byPlayer: boolean): void;
  vehicleHit(v: Vehicle, byPlayer: boolean): void;
  fighterKilled(f: Fighter, byPlayer: boolean): void;
  /** Détonation ou coup de feu entendu alentour. */
  noise(x: number, z: number, radius: number, byPlayer: boolean): void;
  exploded(x: number, z: number, byPlayer: boolean, vehicle: Vehicle | null): void;
}

interface Shot {
  weapon: GunId;
  byPlayer: boolean;
  faction: Faction | null;
  owner: object;
  vehicle: Vehicle | null;
  scale?: number;
}

interface Grenade extends Point3 {
  vx: number;
  vy: number;
  vz: number;
  fuse: number;
  mesh: Mesh;
}

const FIRE_DELAY = 4.2;
const BLAST = 7.5;

/** Tirs, impacts, grenades, incendies et explosions. */
export class CombatSystem {
  readonly ballistics: Ballistics;
  readonly fighters: FighterSystem;
  /** Point visé par le réticule, et ce qu'il recouvre. */
  readonly aim: { point: Point3; hit: Hit | null; blocked: boolean } = { point: { x: 0, y: 0, z: 0 }, hit: null, blocked: false };
  private readonly targets: Target[] = [];
  private readonly grenades: Grenade[] = [];
  private readonly grenadeGeometry = new SphereGeometry(0.07, 10, 8);
  private readonly grenadeMaterial = new MeshStandardMaterial({ color: '#35452f', roughness: 0.6, metalness: 0.3 });
  private readonly eye = new Vector3();
  private readonly look = new Vector3();
  private readonly hitByPlayer = new WeakSet<Vehicle>();

  constructor(
    private readonly scene: Scene,
    private readonly city: City,
    private readonly fleet: Fleet,
    private readonly player: Player,
    private readonly pedestrians: PedestrianSystem,
    private readonly effects: Effects,
    private readonly audio: AudioSystem,
    private readonly events: CombatEvents,
  ) {
    this.ballistics = new Ballistics(city.colliders, fleet.vehicles);
    this.fighters = new FighterSystem(city, fleet, this.ballistics, {
      fire: (f, from, dir) => this.fire({ weapon: f.weapon, byPlayer: false, faction: f.squad.faction, owner: f, vehicle: null }, from, dir),
      killed: (f, byPlayer) => {
        if (byPlayer) this.events.marker('fatal');
        this.events.fighterKilled(f, byPlayer);
      },
      reloaded: (f) => this.audio.reload(this.distance(f)),
    });
  }

  private distance(p: { x: number; z: number }): number {
    const c = this.player.position;
    return Math.hypot(p.x - c.x, p.z - c.z);
  }

  /** Recense les humains exposés ; à appeler avant les tirs du pas courant. */
  refresh(playerActive: boolean): void {
    const { targets, player } = this;
    targets.length = 0;
    if (playerActive && player.mode !== 'conduit') targets.push({ x: player.x, y: player.y, z: player.z, height: player.height, owner: player });
    this.fighters.targets(targets);
    this.pedestrians.targets(targets);
  }

  /** Projette le réticule dans la scène. */
  updateAim(camera: PerspectiveCamera): void {
    const { player, eye, look } = this;
    camera.getWorldPosition(eye);
    camera.getWorldDirection(look);
    // Le rayon part à hauteur du joueur, pour ignorer ce qui se trouve entre lui et la caméra.
    const p = player.position;
    const skip = Math.max(0, (p.x - eye.x) * look.x + (p.z - eye.z) * look.z + (player.y + 1.3 - eye.y) * look.y);
    const from = { x: eye.x + look.x * skip, y: eye.y + look.y * skip, z: eye.z + look.z * skip };
    const hit = this.ballistics.trace(from, look, 140, this.targets, player, player.vehicle);
    this.aim.hit = hit;
    const d = hit?.distance ?? 140;
    this.aim.point = { x: from.x + look.x * d, y: from.y + look.y * d, z: from.z + look.z * d };
    this.aim.blocked = this.masked();
  }

  /** Un obstacle proche sépare le canon du point visé par la caméra. */
  private masked(): boolean {
    const { player } = this;
    if (player.mode !== 'pied') return false;
    const a = this.aim.point;
    const spot = player.firingSpot;
    const o = { x: spot.x, y: player.y + player.muzzleHeight, z: spot.z };
    const d = { x: a.x - o.x, y: a.y - o.y, z: a.z - o.z };
    const l = Math.hypot(d.x, d.y, d.z) || 1;
    const hit = this.ballistics.trace(o, { x: d.x / l, y: d.y / l, z: d.z / l }, l, [], player, null);
    return hit !== null && hit.distance < l - 1.2;
  }

  /** Coup parti de l'arme du joueur, vers le réticule. */
  playerFire(arsenal: Arsenal): void {
    const { player } = this;
    const weapon: WeaponId = arsenal.current;
    if (weapon === 'poings') {
      this.punch();
      return;
    }
    const a = this.aim.point;
    const p = player.position;
    const yaw = Math.atan2(a.x - p.x, a.z - p.z);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const car = player.mode === 'conduit' ? player.vehicle : null;
    // En voiture, l'arme passe par la vitre la plus proche de la cible.
    const reach = car ? 1.15 : 0.25 + MUZZLE[weapon];
    const height = car ? 1.2 : player.y + player.muzzleHeight;
    const side = car ? 0 : 0.1;
    const from = { x: p.x + fx * reach - fz * side, y: height, z: p.z + fz * reach + fx * side };
    // Canon déjà dans un mur : le coup part depuis le buste.
    if (!car && this.ballistics.clear({ x: p.x, y: height, z: p.z }, from) === false) {
      from.x = p.x;
      from.z = p.z;
    }
    let dx = a.x - from.x;
    let dy = a.y - from.y;
    let dz = a.z - from.z;
    const l = Math.hypot(dx, dy, dz) || 1;
    const loose = player.cover?.blind ? 3 : 1;
    const spread = loose * arsenal.spread(player.aiming || car !== null, car ? Math.abs(car.speed) * 0.5 : player.speed, player.crouched);
    const angle = Math.random() * 6.28;
    const r = Math.sqrt(Math.random()) * spread;
    dx = dx / l - fz * Math.cos(angle) * r;
    dy = dy / l + Math.sin(angle) * r;
    dz = dz / l + fx * Math.cos(angle) * r;
    const n = Math.hypot(dx, dy, dz);
    this.fire({ weapon, byPlayer: true, faction: null, owner: player, vehicle: car }, from, { x: dx / n, y: dy / n, z: dz / n });
  }

  fire(shot: Shot, from: Point3, dir: Point3): void {
    const spec = WEAPONS[shot.weapon];
    const exposed = shot.byPlayer
      ? this.targets
      : this.targets.filter((t) => t.owner === this.player || (t.owner instanceof Fighter && t.owner.squad.faction !== shot.faction));
    for (let k = 0; k < spec.pellets; k++) {
      let d = dir;
      if (spec.pellets > 1) {
        const s = 0.045;
        const x = dir.x + (Math.random() - 0.5) * s * 2;
        const y = dir.y + (Math.random() - 0.5) * s * 1.4;
        const z = dir.z + (Math.random() - 0.5) * s * 2;
        const n = Math.hypot(x, y, z);
        d = { x: x / n, y: y / n, z: z / n };
      }
      const hit = this.ballistics.trace(from, d, spec.range, exposed, shot.owner, shot.vehicle);
      const length = hit?.distance ?? spec.range;
      if (k === 0) this.effects.shot(from.x, from.y, from.z, d, length, true);
      else if (k < 5) this.effects.tracer(from.x, from.y, from.z, d, length);
      if (hit) this.resolve(shot, hit, d, length);
    }
    // Balle qui frôle le joueur.
    if (!shot.byPlayer) this.whizz(from, dir);
    this.audio.gunshot(shot.weapon, this.distance(from));
    this.events.noise(from.x, from.z, 42, shot.byPlayer);
  }

  private whizz(from: Point3, d: Point3): void {
    const p = this.player.position;
    const t = (p.x - from.x) * d.x + (p.z - from.z) * d.z;
    if (t < 4) return;
    const miss = Math.hypot(from.x + d.x * t - p.x, from.z + d.z * t - p.z);
    if (miss < 1.6) this.audio.whizz();
  }

  private resolve(shot: Shot, hit: Hit, d: Point3, length: number): void {
    const spec = WEAPONS[shot.weapon];
    // Les dégâts faiblissent dans le dernier tiers de la portée.
    const falloff = 1 - 0.55 * clamp((length / spec.range - 0.45) / 0.55, 0, 1);
    this.effects.impact(hit);
    if (hit.vehicle) {
      this.damageVehicle(hit.vehicle, (shot.byPlayer ? spec.damage * 0.4 : spec.npcDamage * 0.7) * falloff, shot.byPlayer);
      this.audio.ricochet(this.distance(hit), true);
      return;
    }
    const owner = hit.target?.owner;
    if (!owner) {
      if (Math.random() < 0.35) this.audio.ricochet(this.distance(hit), false);
      return;
    }
    if (owner === this.player) {
      const amount = spec.npcDamage * falloff * (shot.scale ?? 1);
      this.player.hurt(amount, true);
      this.events.playerHit(amount, { x: this.player.x - d.x * 10, z: this.player.z - d.z * 10 });
      return;
    }
    if (owner instanceof Fighter) {
      const amount = (shot.byPlayer ? spec.damage : spec.npcDamage * 2.2) * falloff * (hit.head ? (owner.boss ? 1.7 : 3) : 1);
      if (shot.byPlayer) this.events.marker(hit.head ? 'tete' : 'touche');
      this.fighters.damage(owner, amount, shot.byPlayer, d);
      return;
    }
    if (shot.byPlayer) this.events.marker('touche');
    this.pedestrians.shoot(owner as Pedestrian, d);
    this.events.civilianHit(owner as Pedestrian, shot.byPlayer);
  }

  private punch(): void {
    const { player } = this;
    const fx = Math.sin(player.yaw);
    const fz = Math.cos(player.yaw);
    this.audio.swing();
    for (const t of this.targets) {
      if (t.owner === player) continue;
      const dx = t.x - player.x;
      const dz = t.z - player.z;
      const d = Math.hypot(dx, dz);
      if (d > WEAPONS.poings.range || (dx * fx + dz * fz) / (d || 1) < 0.4) continue;
      const dir = { x: fx, z: fz };
      this.audio.thud(0);
      this.effects.emit('touche', t.x, t.y + 1.3, t.z, 3, 0.8);
      if (t.owner instanceof Fighter) {
        this.events.marker('touche');
        this.fighters.damage(t.owner, WEAPONS.poings.damage, true, dir);
      } else {
        this.pedestrians.shoot(t.owner as Pedestrian, dir);
        this.events.civilianHit(t.owner as Pedestrian, true);
      }
      return;
    }
  }

  throwGrenade(): void {
    const { player } = this;
    const a = this.aim.point;
    const from = { x: player.position.x, y: player.y + 1.5, z: player.position.z };
    const dx = a.x - from.x;
    const dz = a.z - from.z;
    const d = Math.hypot(dx, dz) || 1;
    // Tir en cloche : la vitesse s'adapte à la distance visée, dans la limite du lancer.
    const reach = clamp(d, 5, 30);
    const speed = clamp(Math.sqrt(reach * 10.5), 7, 17);
    const mesh = new Mesh(this.grenadeGeometry, this.grenadeMaterial);
    mesh.castShadow = true;
    this.scene.add(mesh);
    const c = 0.8;
    this.grenades.push({ x: from.x + (dx / d) * 0.5, y: from.y, z: from.z + (dz / d) * 0.5, vx: (dx / d) * speed * c, vy: speed * 0.55, vz: (dz / d) * speed * c, fuse: 2.3, mesh });
    this.audio.swing();
  }

  damageVehicle(v: Vehicle, amount: number, byPlayer: boolean): void {
    if (v.wreck) return;
    v.damage = Math.min(100, v.damage + amount * (v.driver === 'joueur' ? 0.6 : 1));
    if (byPlayer) this.hitByPlayer.add(v);
    this.events.vehicleHit(v, byPlayer);
  }

  explode(x: number, y: number, z: number, size: number, byPlayer: boolean, source: Vehicle | null = null): void {
    const reach = BLAST * size;
    this.effects.explosion(x, y, z, size);
    this.audio.explosion(this.distance({ x, z }));
    const strength = (tx: number, tz: number): number => clamp(1 - Math.hypot(tx - x, tz - z) / reach, 0, 1);
    const heading = (tx: number, tz: number): { x: number; z: number } => {
      const l = Math.hypot(tx - x, tz - z) || 1;
      return { x: (tx - x) / l, z: (tz - z) / l };
    };
    const shielded = (t: Point3): boolean => !this.ballistics.clear({ x, y: y + 0.9, z }, { x: t.x, y: t.y + 1, z: t.z }, source);
    const { player } = this;
    const s = strength(player.position.x, player.position.z);
    if (s > 0 && (player.vehicle === source || !shielded({ x: player.position.x, y: player.y, z: player.position.z }))) {
      const inside = player.mode === 'conduit';
      const amount = inside && player.vehicle === source ? 400 : (inside ? 35 : 105) * s;
      player.hurt(amount, true);
      const h = heading(player.position.x, player.position.z);
      player.blast(h.x, h.z, 7 * s);
      this.events.playerHit(amount, { x, z });
    }
    for (const f of [...this.fighters.all]) {
      const k = strength(f.x, f.z);
      if (k > 0 && !f.dead && !shielded(f)) this.fighters.damage(f, 190 * k, byPlayer, heading(f.x, f.z));
    }
    for (const p of [...this.pedestrians.all]) {
      const k = strength(p.x, p.z);
      if (k <= 0.08) continue;
      const h = heading(p.x, p.z);
      this.pedestrians.blast(p, h, 8 * k);
      this.events.civilianHit(p, byPlayer);
    }
    for (const v of this.fleet.vehicles) {
      if (v === source) continue;
      const k = strength(v.x, v.z);
      if (k <= 0) continue;
      const h = heading(v.x, v.z);
      v.body.velocity.x += h.x * 7 * k;
      v.body.velocity.z += h.z * 7 * k;
      v.body.angularVelocity.y += (Math.random() - 0.5) * 3 * k;
      this.damageVehicle(v, 95 * k, byPlayer);
    }
    this.city.props.near(x, z, (p) => {
      if (Math.hypot(p.x - x, p.z - z) > reach * 0.8) return;
      const h = heading(p.x, p.z);
      this.city.props.knock(p, h.x, h.z, 10);
    });
    this.events.noise(x, z, 75, byPlayer);
    this.events.exploded(x, z, byPlayer, source);
  }

  update(dt: number): void {
    this.updateGrenades(dt);
    for (const v of [...this.fleet.vehicles]) {
      if (v.wreck) {
        if (Math.random() < dt * 5) this.effects.emit('suie', v.x, 1, v.z, 1, 0.35, 0, 0.7, 0);
        continue;
      }
      if (v.damage < 100) continue;
      v.fire ??= FIRE_DELAY;
      v.fire -= dt;
      const f = v.forward;
      const nose = v.spec.length * 0.34;
      if (Math.random() < dt * 34) this.effects.emit('feu', v.x + f.x * nose, 0.95, v.z + f.z * nose, 1, 0.7, 0, 1, 0);
      if (Math.random() < dt * 9) this.effects.emit('suie', v.x + f.x * nose, 1.4, v.z + f.z * nose, 1, 0.5, 0, 1.2, 0);
      if (v.fire > 0) continue;
      v.destroy();
      this.explode(v.x, 0.5, v.z, 1, this.hitByPlayer.has(v), v);
    }
  }

  private updateGrenades(dt: number): void {
    for (let k = this.grenades.length - 1; k >= 0; k--) {
      const g = this.grenades[k] as Grenade;
      g.fuse -= dt;
      g.vy -= 14 * dt;
      const speed = Math.hypot(g.vx, g.vy, g.vz);
      if (speed > 0.05) {
        const d = { x: g.vx / speed, y: g.vy / speed, z: g.vz / speed };
        const hit = this.ballistics.trace(g, d, speed * dt + 0.08, []);
        if (hit) {
          const along = g.vx * hit.nx + g.vy * hit.ny + g.vz * hit.nz;
          g.vx = (g.vx - 1.45 * along * hit.nx) * 0.66;
          g.vy = (g.vy - 1.45 * along * hit.ny) * 0.66;
          g.vz = (g.vz - 1.45 * along * hit.nz) * 0.66;
          if (Math.abs(along) > 2) this.audio.ricochet(this.distance(g), false);
        }
        g.x += g.vx * dt;
        g.y = Math.max(0.1, g.y + g.vy * dt);
        g.z += g.vz * dt;
      }
      g.mesh.position.set(g.x, g.y, g.z);
      if (g.fuse > 0) continue;
      g.mesh.removeFromParent();
      this.grenades.splice(k, 1);
      this.explode(g.x, g.y, g.z, 0.95, true);
    }
  }
}
