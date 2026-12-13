import { PerspectiveCamera, Vector3 } from 'three';
import { clamp, damp, dampAngle } from '../core/math';
import type { Player } from '../entities/Player';
import type { StaticColliders } from '../physics/Colliders';

const SENSITIVITY = 0.0023;

export interface View {
  /** Arme levée : la caméra passe par-dessus l'épaule droite. */
  aiming: boolean;
  armed: boolean;
  /** Épaule choisie : 1 à droite, -1 à gauche. */
  shoulder: number;
}

/** Caméra orbitale à la 3e personne, avec transition douce entre marche et conduite. */
export class CameraRig {
  readonly camera: PerspectiveCamera;
  yaw = 0;
  pitch = 0.2;
  private distance = 4.6;
  private zoom = 1;
  private idle = 10;
  private free = 1;
  private shake = 0;
  private readonly focus = new Vector3();
  private ready = false;
  private side = 0;
  /** Relèvement dû au recul, qui retombe de lui-même entre deux tirs. */
  private rise = 0;

  constructor(
    aspect: number,
    private readonly colliders: StaticColliders,
  ) {
    this.camera = new PerspectiveCamera(62, aspect, 0.15, 2600);
  }

  /** Recul : relève la visée. */
  kick(pitch: number, yaw: number): void {
    this.pitch -= pitch;
    this.rise += pitch;
    this.yaw += yaw;
  }

  addShake(amount: number): void {
    this.shake = Math.min(1, this.shake + amount);
  }

  snap(yaw: number): void {
    this.yaw = yaw;
    this.pitch = 0.18;
    this.ready = false;
  }

  update(dt: number, alpha: number, player: Player, mouse: { x: number; y: number; wheel: number }, view: View): void {
    const sensitivity = SENSITIVITY * (view.aiming ? 0.6 : 1);
    this.yaw -= mouse.x * sensitivity;
    // Le joueur qui compense à la souris n'est pas ramené une seconde fois.
    this.rise = Math.max(0, this.rise - Math.max(0, mouse.y * sensitivity));
    const settled = damp(this.rise, 0, 6, dt);
    const lowest = player.mode !== 'conduit' ? -0.95 : view.aiming ? -0.22 : -0.35;
    this.pitch = clamp(this.pitch + mouse.y * sensitivity + (this.rise - settled) * 0.85, lowest, 1.25);
    this.rise = settled;
    this.zoom = clamp(this.zoom + mouse.wheel * 0.08, 0.7, 1.8);
    this.idle = Math.abs(mouse.x) + Math.abs(mouse.y) > 0.5 ? 0 : this.idle + dt;

    const v = player.vehicle;
    const driving = v !== null && player.mode !== 'descend';
    let tx: number;
    let ty: number;
    let tz: number;
    let wantedDistance = 4.4;
    let fov = 62;
    if (driving) {
      const p = v.renderPosition(alpha);
      tx = p.x;
      ty = p.y + v.spec.cabin.roof * 0.62 + 0.55;
      tz = p.z;
      wantedDistance = v.spec.length * 1.12 + 1.9;
      const speed = Math.abs(v.speed);
      fov = 62 + clamp(speed / 45, 0, 1) * 17;
      // La caméra revient derrière la voiture dès que la souris est immobile.
      if (view.aiming) {
        this.idle = 0;
        fov = 54;
        ty += 0.55;
      }
      if (this.idle > 1.1 && speed > 2) {
        const heading = v.speed >= 0 ? Math.atan2(v.velocity.x, v.velocity.z) : p.yaw;
        const strength = clamp((this.idle - 1.1) * 2, 0, 1) * clamp(speed / 12, 0.25, 1);
        this.yaw = dampAngle(this.yaw, heading, 3.6 * strength, dt);
        this.pitch = damp(this.pitch, 0.2, 1.6 * strength, dt);
      }
    } else {
      tx = player.figure.x;
      ty = player.figure.y + 1.58 - 0.5 * (player.figure.crouch ?? 0) + 0.28 * (player.figure.tuck ?? 0);
      if (player.rolling) ty -= 0.35;
      if (view.aiming) {
        wantedDistance = 2.5;
        fov = 47;
      }
      tz = player.figure.z;
    }

    if (!this.ready) {
      this.focus.set(tx, ty, tz);
      this.distance = wantedDistance;
      this.ready = true;
    }
    // Suivi serré en régime établi, plus souple pendant un changement de mode.
    const gap = Math.hypot(tx - this.focus.x, tz - this.focus.z);
    const follow = player.mode === 'monte' || player.mode === 'descend' ? 7 : driving ? 26 : 20;
    if (gap > 25) this.focus.set(tx, ty, tz);
    this.focus.x = damp(this.focus.x, tx, follow, dt);
    this.focus.z = damp(this.focus.z, tz, follow, dt);
    this.focus.y = damp(this.focus.y, ty, 9, dt);
    this.distance = damp(this.distance, wantedDistance * (view.aiming ? 1 : this.zoom), view.aiming ? 13 : 5, dt);
    // Décalage à droite de l'épaule, réduit si un mur gêne de ce côté.
    const shift = driving ? (view.aiming ? 0.7 : 0) : view.aiming ? 0.72 : view.armed ? 0.42 : 0;
    const hand = driving ? 1 : view.shoulder;
    let side = shift;
    if (shift > 0) {
      const rx = -Math.cos(this.yaw) * hand;
      const rz = Math.sin(this.yaw) * hand;
      const wall = this.colliders.raycast(this.focus, { x: this.focus.x + rx * (shift + 0.3), z: this.focus.z + rz * (shift + 0.3) });
      if (wall < 1) side = Math.max(0, wall * (shift + 0.3) - 0.3);
    }
    this.side = damp(this.side, side * hand, 12, dt);
    const ox = this.focus.x - Math.cos(this.yaw) * this.side;
    const oz = this.focus.z + Math.sin(this.yaw) * this.side;

    const cp = Math.cos(this.pitch);
    const dx = -Math.sin(this.yaw) * cp;
    const dz = -Math.cos(this.yaw) * cp;
    // Recul limité par les façades.
    const reach = this.distance;
    const hit = this.colliders.raycast({ x: ox, z: oz }, { x: ox + dx * reach, z: oz + dz * reach }, view.aiming ? 0.2 : 0.35);
    const allowed = clamp(hit === Infinity ? 1 : hit, 0.12, 1);
    this.free = allowed < this.free ? allowed : damp(this.free, allowed, 5, dt);
    let d = reach * this.free;
    // Regard vers le haut : la caméra avance au lieu de passer sous la chaussée.
    if (this.pitch < 0) d = Math.min(d, (this.focus.y - 0.4) / Math.sin(-this.pitch));
    this.shake = damp(this.shake, 0, 6, dt);
    const s = this.shake * this.shake * 0.35;
    this.camera.position.set(
      ox + dx * d + (Math.random() - 0.5) * s,
      Math.max(0.45, this.focus.y + Math.sin(this.pitch) * d + (Math.random() - 0.5) * s),
      oz + dz * d + (Math.random() - 0.5) * s,
    );
    if (d > 0.3) this.camera.lookAt(ox, this.focus.y + 0.12 * (view.aiming ? 0 : 1), oz);
    const nextFov = damp(this.camera.fov, fov, view.aiming || !driving ? 12 : 3, dt);
    if (Math.abs(nextFov - this.camera.fov) > 0.001) {
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }
  }
}
