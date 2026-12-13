import {
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  ConeGeometry,
  Euler,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
  type Scene,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, damp, dampAngle, type Vec2 } from '../core/math';
import type { Vehicle } from '../entities/Vehicle';
import { circleVsObb } from '../physics/Colliders';
import type { City } from '../world/City';
import { DIRS, RIVER_WIDTH, type Dir } from '../world/CityLayout';
import { MeshBuilder } from '../world/MeshBuilder';
import { STOP_LINE } from '../world/Streets';
import type { AudioSystem } from './AudioSystem';
import type { Effects } from './Effects';
import type { Pedestrian, PedestrianSystem } from './PedestrianSystem';

const BIRDS_PER_FLOCK = 9;
const MAX_BIRDS = 135;
const MAX_CYCLISTS = 11;
const CYCLE_SPEED = 4.6;

interface Bird {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  flap: number;
  hop: number;
}

interface Flock {
  home: Vec2;
  birds: Bird[];
  /** Temps de vol restant ; 0 au sol. */
  flying: number;
}

interface Cyclist {
  rider: Pedestrian;
  i: number;
  j: number;
  d: Dir;
  along: number;
  /** Traversée d'un carrefour : points de la courbe et avancement. */
  turn: { a: Vec2; c: Vec2; b: Vec2; t: number; length: number; next: Dir } | null;
  speed: number;
  blocked: number;
  hurry: number;
}

const merged = (parts: BufferGeometry[]): BufferGeometry => {
  const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  if (!g) throw new Error('Fusion de géométrie impossible');
  return g;
};

/** Ce qui anime la ville hors des passants : pigeons, cyclistes, bateaux, jets d'eau, musique. */
export class StreetLife {
  /** Distance au musicien le plus proche, pour l'audio. */
  musicDistance = Infinity;
  private readonly flocks: Flock[];
  private readonly body: InstancedMesh;
  private readonly wings: InstancedMesh;
  private readonly cyclists: Cyclist[] = [];
  private readonly boats: { group: Group; speed: number; x: number; z: number }[] = [];
  private readonly m = new Matrix4();
  private readonly base = new Matrix4();
  private readonly q = new Quaternion();
  private readonly e = new Euler(0, 0, 0, 'YXZ');
  private readonly p = new Vector3();
  private readonly one = new Vector3(1, 1, 1);
  private spawnTimer = 0;

  constructor(
    scene: Scene,
    private readonly city: City,
    private readonly pedestrians: PedestrianSystem,
    private readonly effects: Effects,
    private readonly audio: AudioSystem,
  ) {
    this.flocks = city.decor.roosts.map((home) => ({
      home,
      flying: 0,
      birds: Array.from({ length: BIRDS_PER_FLOCK }, () => this.bird(home)),
    }));
    const feathers = new MeshStandardMaterial({ roughness: 0.8 });
    this.body = new InstancedMesh(
      merged([
        new CapsuleGeometry(0.062, 0.12, 3, 7).rotateX(Math.PI / 2 - 0.25).translate(0, 0.13, 0),
        new SphereGeometry(0.042, 7, 6).translate(0, 0.22, 0.115),
        new ConeGeometry(0.014, 0.05, 5).rotateX(Math.PI / 2).translate(0, 0.215, 0.17),
        new BoxGeometry(0.07, 0.012, 0.13).rotateX(0.2).translate(0, 0.12, -0.17),
      ]),
      feathers,
      MAX_BIRDS,
    );
    // Aile dont la charnière est à l'origine, tendue vers +x.
    const wing = new BufferGeometry();
    wing.setAttribute('position', new Float32BufferAttribute([0, 0, 0.07, 0.3, 0, 0.0, 0, 0, -0.08, 0.3, 0, 0.0, 0.2, 0, -0.1, 0, 0, -0.08], 3));
    wing.computeVertexNormals();
    this.wings = new InstancedMesh(wing, new MeshStandardMaterial({ roughness: 0.8, side: 2 }), MAX_BIRDS * 2);
    const tones = ['#7d838f', '#6a707c', '#8d8a88', '#4e535e', '#d8d6d2'].map((c) => new Color(c));
    for (let k = 0; k < MAX_BIRDS; k++) {
      const c = tones[(k * 7) % tones.length] as Color;
      this.body.setColorAt(k, c);
      this.wings.setColorAt(k * 2, c);
      this.wings.setColorAt(k * 2 + 1, c);
    }
    for (const mesh of [this.body, this.wings]) {
      mesh.count = 0;
      mesh.frustumCulled = false;
      scene.add(mesh);
    }
    this.body.castShadow = true;
    this.buildBoats(scene);
  }

  // ---------------------------------------------------------------- Pigeons

  private bird(home: Vec2): Bird {
    const a = Math.random() * 6.28;
    const r = Math.sqrt(Math.random()) * 2.6;
    return { x: home.x + Math.cos(a) * r, y: 0.16, z: home.z + Math.sin(a) * r, vx: 0, vy: 0, vz: 0, yaw: Math.random() * 6.28, flap: Math.random() * 6, hop: Math.random() * 3 };
  }

  private takeOff(f: Flock, from: Vec2): void {
    f.flying = 9 + Math.random() * 5;
    const away = Math.atan2(f.home.x - from.x, f.home.z - from.z);
    for (const b of f.birds) {
      const a = away + (Math.random() - 0.5) * 1.6;
      const v = 4 + Math.random() * 3;
      b.vx = Math.sin(a) * v;
      b.vz = Math.cos(a) * v;
      b.vy = 4 + Math.random() * 2.5;
    }
  }

  /** Un coup de feu fait lever tous les vols alentour. */
  startle(x: number, z: number, radius: number): void {
    for (const f of this.flocks) if (f.flying <= 0 && Math.hypot(f.home.x - x, f.home.z - z) < radius) this.takeOff(f, { x, z });
    for (const c of this.cyclists) if (Math.hypot(c.rider.x - x, c.rider.z - z) < radius) c.hurry = 6;
  }

  private updateBirds(dt: number, player: Vec2, vehicles: readonly Vehicle[]): void {
    let n = 0;
    for (const f of this.flocks) {
      const d = Math.hypot(f.home.x - player.x, f.home.z - player.z);
      if (d > 95) continue;
      if (f.flying <= 0) {
        const car = vehicles.find((v) => Math.hypot(v.x - f.home.x, v.z - f.home.z) < 4.5 && Math.abs(v.speed) > 1.5);
        if (d < 4.2 || car) {
          this.takeOff(f, car ?? player);
          this.audio.flutter(d);
          this.effects.emit('plume', f.home.x, 0.8, f.home.z, 5, 1.2);
        }
      } else {
        f.flying -= dt;
        // Le vol revient se poser quand le calme est revenu.
        if (f.flying <= 0 && d < 7) f.flying = 2;
      }
      for (const b of f.birds) {
        if (n >= MAX_BIRDS) break;
        this.moveBird(f, b, dt);
        const airborne = b.y > 0.3;
        this.q.setFromEuler(this.e.set(airborne ? -0.1 : b.hop < 0.35 ? 0.75 : 0, b.yaw, 0));
        this.base.compose(this.p.set(b.x, b.y, b.z), this.q, this.one);
        this.body.setMatrixAt(n, this.base);
        const beat = airborne ? Math.sin(b.flap) * 0.95 : -1.45;
        for (const s of [0, 1]) {
          this.m.makeRotationZ(s ? Math.PI - beat : beat).setPosition((s ? -1 : 1) * 0.05, 0.165, 0);
          this.wings.setMatrixAt(n * 2 + s, this.m.premultiply(this.base));
        }
        n++;
      }
    }
    this.body.count = n;
    this.wings.count = n * 2;
    this.body.instanceMatrix.needsUpdate = this.wings.instanceMatrix.needsUpdate = true;
  }

  private moveBird(f: Flock, b: Bird, dt: number): void {
    if (f.flying > 0 || b.y > 0.2) {
      const landing = f.flying < 3.5;
      const dx = f.home.x - b.x;
      const dz = f.home.z - b.z;
      const d = Math.hypot(dx, dz) || 1;
      // Cercle autour du perchoir, puis descente.
      const spin = landing ? 0 : 1;
      const pull = landing ? 5 : clamp((d - 9) * 0.5, -1.5, 5);
      const speed = landing ? Math.min(7, d * 1.4) : 7.5;
      const tx = ((dx / d) * pull + (-dz / d) * 5 * spin) || 0;
      const tz = ((dz / d) * pull + (dx / d) * 5 * spin) || 0;
      const l = Math.hypot(tx, tz) || 1;
      b.vx = damp(b.vx, (tx / l) * speed, 1.6, dt);
      b.vz = damp(b.vz, (tz / l) * speed, 1.6, dt);
      const height = landing ? (d < 3 ? 0.16 : 3) : 8 + Math.sin(b.hop) * 2;
      b.vy = damp(b.vy, clamp((height - b.y) * 1.3, -3.4, 5), 2.5, dt);
      b.x += b.vx * dt;
      b.z += b.vz * dt;
      b.y = Math.max(0.16, b.y + b.vy * dt);
      b.flap += dt * (b.vy > -0.5 ? 26 : 12);
      if (Math.hypot(b.vx, b.vz) > 0.3) b.yaw = dampAngle(b.yaw, Math.atan2(b.vx, b.vz), 7, dt);
      if (f.flying <= 0 && b.y < 0.6) b.y = damp(b.y, 0.16, 6, dt);
      return;
    }
    // Au sol : quelques pas, puis picore.
    b.y = 0.16;
    b.hop -= dt;
    if (b.hop > 1.1) {
      b.x += Math.sin(b.yaw) * 0.35 * dt;
      b.z += Math.cos(b.yaw) * 0.35 * dt;
    }
    if (b.hop > 0) return;
    b.hop = 0.6 + Math.random() * 2.2;
    const back = Math.hypot(b.x - f.home.x, b.z - f.home.z) > 2.6;
    b.yaw = back ? Math.atan2(f.home.x - b.x, f.home.z - b.z) : b.yaw + (Math.random() - 0.5) * 2.4;
  }

  // -------------------------------------------------------------- Cyclistes

  /** Les cyclistes roulent entre la voie de droite et les voitures garées. */
  private offset(i: number, j: number, d: Dir): number {
    return this.city.layout.roadFor(i, j, d).boulevard ? 7.7 : 4.15;
  }

  private spawnCyclist(center: Vec2, min: number): void {
    const { layout } = this.city;
    for (let attempt = 0; attempt < 14; attempt++) {
      const i = Math.floor(Math.random() * layout.cols);
      const j = Math.floor(Math.random() * layout.rows);
      const d = DIRS[Math.floor(Math.random() * 4)] as Dir;
      if (!layout.hasNode(i + d.di, j + d.dj)) continue;
      const along = layout.crossHalf(i, j, d) + 8 + Math.random() * 30;
      const p = layout.lanePoint(i, j, d, along, this.offset(i, j, d));
      const distance = Math.hypot(p.x - center.x, p.z - center.z);
      if (distance < min || distance > 125) continue;
      const rider = this.pedestrians.rider(p.x, p.z);
      rider.yaw = Math.atan2(d.di, d.dj);
      this.cyclists.push({ rider, i, j, d, along, turn: null, speed: CYCLE_SPEED, blocked: 0, hurry: 0 });
      return;
    }
  }

  private updateCyclists(dt: number, center: Vec2, vehicles: readonly Vehicle[]): void {
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0 && this.cyclists.length < MAX_CYCLISTS) {
      this.spawnTimer = 0.8;
      this.spawnCyclist(center, 60);
    }
    for (let k = this.cyclists.length - 1; k >= 0; k--) {
      const c = this.cyclists[k] as Cyclist;
      const { rider } = c;
      const gone = Math.hypot(rider.x - center.x, rider.z - center.z) > 150;
      if (gone || rider.pose !== 'velo') {
        // Tombé de vélo : il rejoint les passants.
        if (gone) this.pedestrians.dismiss(rider);
        else this.pedestrians.adopt(rider);
        this.cyclists.splice(k, 1);
        continue;
      }
      this.ride(c, dt, vehicles);
    }
  }

  private ride(c: Cyclist, dt: number, vehicles: readonly Vehicle[]): void {
    const { layout, signals } = this.city;
    const { rider } = c;
    c.hurry = Math.max(0, c.hurry - dt);
    let wanted = CYCLE_SPEED * (c.hurry > 0 ? 1.7 : 1);
    const fx = Math.sin(rider.yaw);
    const fz = Math.cos(rider.yaw);
    for (const v of vehicles) {
      const dx = v.x - rider.x;
      const dz = v.z - rider.z;
      if (dx * dx + dz * dz > 64) continue;
      const hit = circleVsObb(rider.x, rider.z, 0.42, v.box);
      const speed = Math.hypot(v.velocity.x, v.velocity.z);
      if (hit && speed > 3) {
        this.pedestrians.runOver(rider, v, hit.nx, hit.nz);
        return;
      }
      const along = dx * fx + dz * fz;
      if (along > 0 && along < v.spec.length / 2 + 2.6 && Math.abs(-dx * fz + dz * fx) < v.spec.width / 2 + 0.35) wanted = Math.min(wanted, Math.max(0, v.velocity.x * fx + v.velocity.z * fz));
    }
    // Coincé trop longtemps derrière un véhicule, il se faufile.
    c.blocked = wanted < 0.5 ? c.blocked + dt : 0;
    if (c.blocked > 4) wanted = 1.6;

    let at: Vec2;
    if (c.turn) {
      const t = c.turn;
      t.t += (c.speed * dt) / t.length;
      const u = Math.min(1, t.t);
      const w = 1 - u;
      at = { x: w * w * t.a.x + 2 * w * u * t.c.x + u * u * t.b.x, z: w * w * t.a.z + 2 * w * u * t.c.z + u * u * t.b.z };
      if (t.t >= 1) {
        c.i += c.d.di;
        c.j += c.d.dj;
        c.d = t.next;
        c.along = layout.crossHalf(c.i, c.j, c.d) + 0.5;
        c.turn = null;
      }
    } else {
      const a = layout.node(c.i, c.j);
      const ni = c.i + c.d.di;
      const nj = c.j + c.d.dj;
      const b = layout.node(ni, nj);
      const length = Math.abs(b.x - a.x) + Math.abs(b.z - a.z);
      const cross = layout.crossHalf(ni, nj, c.d);
      const stop = length - cross - STOP_LINE - 1.1;
      const red = signals.state(ni, nj, c.d.di ? 'x' : 'z') !== 'vert' && c.hurry <= 0;
      if (red && c.along < stop + 0.4 && c.along > stop - 9) wanted = Math.min(wanted, Math.max(0, (stop - c.along) * 1.3));
      c.along += c.speed * dt;
      at = layout.lanePoint(c.i, c.j, c.d, c.along, this.offset(c.i, c.j, c.d));
      if (c.along > length - cross - 0.5) c.turn = this.chooseTurn(c, at, ni, nj);
    }
    c.speed = damp(c.speed, wanted, wanted < c.speed ? 5 : 1.6, dt);
    const dx = at.x - rider.x;
    const dz = at.z - rider.z;
    if (Math.hypot(dx, dz) > 1e-3) rider.yaw = dampAngle(rider.yaw, Math.atan2(dx, dz), 9, dt);
    rider.x = at.x;
    rider.z = at.z;
    rider.y = layout.groundHeight(at.x, at.z);
    rider.phase += dt * c.speed * 1.5;
  }

  private chooseTurn(c: Cyclist, from: Vec2, ni: number, nj: number): Cyclist['turn'] {
    const { layout } = this.city;
    const { d } = c;
    const right: Dir = { di: -d.dj || 0, dj: d.di };
    const left: Dir = { di: d.dj, dj: -d.di || 0 };
    const open = (o: Dir): boolean => layout.hasNode(ni + o.di, nj + o.dj);
    const next = open(d) && (Math.random() < 0.65 || !open(right)) ? d : open(right) ? right : left;
    const b = layout.lanePoint(ni, nj, next, layout.crossHalf(ni, nj, next) + 0.5, this.offset(ni, nj, next));
    const corner = next === d ? { x: (from.x + b.x) / 2, z: (from.z + b.z) / 2 } : d.di ? { x: b.x, z: from.z } : { x: from.x, z: b.z };
    const length = Math.hypot(corner.x - from.x, corner.z - from.z) * 0.9 + Math.hypot(b.x - corner.x, b.z - corner.z) * 0.9;
    return { a: from, c: corner, b, t: 0, length: Math.max(1, length), next };
  }

  // ------------------------------------------------- Bateaux, eau et musique

  private buildBoats(scene: Scene): void {
    const hull = new MeshBuilder();
    const white = new Color('#ece6d8');
    const blue = new Color('#1f3f66');
    hull.box(0, 0.35, 0, 5, 1.5, 30, 0, blue);
    hull.box(0, 1.12, 0, 5.2, 0.12, 30.4, 0, white);
    hull.box(0, 0.5, 16, 3.2, 1.2, 3, 0, blue);
    for (let k = -6; k <= 6; k++) for (const s of [-1, 1]) hull.box(s * 2.1, 1.8, k * 2, 0.12, 1.3, 0.12, 0, white);
    hull.box(0, 2.5, 0, 4.6, 0.14, 25.5, 0, white);
    for (let k = -5; k <= 5; k++) hull.box(0, 1.4, k * 2.2, 3.4, 0.4, 0.5, 0, new Color('#b8483a'));
    const geometry = hull.build();
    const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.5 });
    const lights = new MeshBasicMaterial({ color: new Color(2.6, 1.8, 0.9) });
    const { bounds } = this.city.layout;
    for (const [k, lane] of [0.32, 0.64, 0.4].entries()) {
      const group = new Group();
      const boat = new Mesh(geometry, material);
      boat.castShadow = true;
      group.add(boat);
      for (const s of [-1, 1]) {
        const strip = new Mesh(new BoxGeometry(0.06, 0.08, 25), lights);
        strip.position.set(s * 2.32, 2.38, 0);
        group.add(strip);
      }
      const x = bounds.x0 - RIVER_WIDTH * lane;
      const speed = k % 2 ? -4.2 : 3.6;
      group.rotation.y = speed > 0 ? 0 : Math.PI;
      this.boats.push({ group, speed, x, z: -220 + k * 190 });
      scene.add(group);
    }
  }

  update(dt: number, time: number, center: Vec2, vehicles: readonly Vehicle[]): void {
    if (this.cyclists.length === 0 && this.spawnTimer <= 0) for (let k = 0; k < MAX_CYCLISTS; k++) this.spawnCyclist(center, 18);
    this.updateBirds(dt, center, vehicles);
    this.updateCyclists(dt, center, vehicles);
    for (const b of this.boats) {
      b.z += b.speed * dt;
      if (Math.abs(b.z) > 420) b.z = -Math.sign(b.z) * 418;
      b.group.position.set(b.x, -4.45 + Math.sin(time * 0.9 + b.x) * 0.05, b.z);
      b.group.rotation.z = Math.sin(time * 0.7 + b.x) * 0.008;
    }
    for (const f of this.city.decor.fountains) {
      if (Math.hypot(f.x - center.x, f.z - center.z) > 70) continue;
      if (Math.random() < dt * 60) this.effects.emit('eau', f.x, 3.35, f.z, 2, 0.9, 0, 3.4, 0);
    }
    this.musicDistance = this.city.decor.musicians.reduce((d, m) => Math.min(d, Math.hypot(m.x - center.x, m.z - center.z)), Infinity);
  }
}
