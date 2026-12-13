import type { Body } from 'cannon-es';
import { clamp, damp, lerp, lerpAngle, type Vec2 } from '../core/math';
import { FIXED_STEP, type PhysicsWorld } from '../physics/PhysicsWorld';
import type { CityLayout } from '../world/CityLayout';
import { VEHICLE_SPECS, VehicleModel, type VehicleKind, type VehicleSpec } from './VehicleModel';

export type DriverKind = 'aucun' | 'joueur' | 'civil' | 'police' | 'fuyard' | 'bande';

export interface Controls {
  /** -1 (frein / marche arrière) à 1 (pleins gaz). */
  throttle: number;
  /** -1 (gauche) à 1 (droite). */
  steer: number;
  handbrake: boolean;
}

const MAX_STEER = 0.6;
let nextId = 1;

/**
 * Véhicule : corps rigide cannon-es pour les chocs, modèle de pneus arcade pour la conduite.
 * Cap `yaw` : avant = (sin yaw, cos yaw) dans le plan (x, z).
 */
export class Vehicle {
  readonly id = nextId++;
  readonly spec: VehicleSpec;
  readonly model: VehicleModel;
  readonly body: Body;
  readonly controls: Controls = { throttle: 0, steer: 0, handbrake: false };
  driver: DriverKind = 'aucun';
  siren = false;
  horn = false;
  damage = 0;
  /** Secondes avant l'explosion d'une voiture en feu ; null si elle ne brûle pas. */
  fire: number | null = null;
  wreck = false;
  /** Vitesse longitudinale et latérale, m/s. */
  speed = 0;
  slip = 0;
  /** Vitesse juste avant le pas de physique : sert à désigner le responsable d'un choc. */
  readonly approach: Vec2 = { x: 0, z: 0 };
  /** Stationnement d'origine, pour le flux de voitures garées. */
  parkedSpot = -1;

  x = 0;
  z = 0;
  yaw = 0;
  private px = 0;
  private pz = 0;
  private pyaw = 0;
  private steerAngle = 0;
  private yawRate = 0;
  private height = 0;
  private roll = 0;
  private pitch = 0;
  private accel = 0;
  private bump = 0;

  constructor(
    readonly kind: VehicleKind,
    readonly paint: string,
    x: number,
    z: number,
    yaw: number,
    private readonly physics: PhysicsWorld,
    private readonly layout: CityLayout,
  ) {
    this.spec = VEHICLE_SPECS[kind];
    this.model = new VehicleModel(kind, paint);
    this.body = physics.createCarBody(this.spec.width, this.spec.length, this.spec.mass);
    this.place(x, z, yaw);
  }

  place(x: number, z: number, yaw: number): void {
    this.body.position.set(x, 0.7, z);
    this.body.quaternion.setFromEuler(0, yaw, 0);
    this.body.velocity.setZero();
    this.body.angularVelocity.setZero();
    this.body.aabbNeedsUpdate = true;
    this.x = this.px = x;
    this.z = this.pz = z;
    this.yaw = this.pyaw = yaw;
    this.height = this.layout.groundHeight(x, z);
  }

  get forward(): Vec2 {
    return { x: Math.sin(this.yaw), z: Math.cos(this.yaw) };
  }

  /** Vecteur vitesse dans le plan. */
  get velocity(): Vec2 {
    return { x: this.body.velocity.x, z: this.body.velocity.z };
  }

  get onSidewalk(): boolean {
    const f = this.forward;
    const r = this.spec.wheelBase / 2;
    return [-r, r].every((d) => !this.layout.onRoad(this.x + f.x * d, this.z + f.z * d));
  }

  /** Boîte orientée au sol, pour les tests piétons et caméra. */
  get box(): { x: number; z: number; hx: number; hz: number; cos: number; sin: number } {
    return { x: this.x, z: this.z, hx: this.spec.width / 2, hz: this.spec.length / 2, cos: Math.cos(this.yaw), sin: Math.sin(this.yaw) };
  }

  /** Carcasse calcinée : ne roule plus. */
  destroy(): void {
    this.wreck = true;
    this.fire = null;
    this.damage = 100;
    this.siren = this.horn = false;
    this.controls.throttle = this.controls.steer = 0;
    this.model.char();
  }

  setSpeed(v: number): void {
    const f = this.forward;
    this.body.velocity.set(f.x * v, 0, f.z * v);
  }

  /** Applique moteur, freins et adhérence au corps rigide avant le pas de physique. */
  fixedUpdate(): void {
    const h = FIXED_STEP;
    const { body, spec, controls } = this;
    const f = this.forward;
    const r: Vec2 = { x: -f.z, z: f.x };
    let vf = body.velocity.x * f.x + body.velocity.z * f.z;
    let vl = body.velocity.x * r.x + body.velocity.z * r.z;
    const before = vf;
    const health = 1 - 0.45 * clamp((this.damage - 50) / 50, 0, 1);

    if (this.wreck) vf = this.towardsZero(vf, 9 * h);
    if (this.driver === 'aucun' || this.wreck) {
      controls.throttle = controls.steer = 0;
      controls.handbrake = false;
      vf = this.towardsZero(vf, 5 * h);
    }
    const { throttle } = controls;
    if (throttle > 0) {
      if (vf < -0.3) vf = Math.min(0, vf + 14 * h);
      else vf += spec.power * health * throttle * Math.max(0, 1 - (vf / spec.topSpeed) ** 2) * h;
    } else if (throttle < 0) {
      if (vf > 0.4) vf = Math.max(0, vf + 15 * throttle * h);
      else vf = Math.max(-9, vf + 5.5 * throttle * h);
    }
    // Frein moteur, roulement et traînée.
    vf = this.towardsZero(vf, (0.25 + (Math.abs(throttle) < 0.05 ? 1.1 : 0) + 0.0016 * vf * vf) * h);
    if (controls.handbrake) vf = this.towardsZero(vf, 5.5 * h);

    // Braquage réduit à haute vitesse, retour progressif.
    const limit = lerp(MAX_STEER, 0.13, clamp(Math.abs(vf) / 34, 0, 1));
    this.steerAngle = damp(this.steerAngle, controls.steer * limit, 9, h);

    // Adhérence latérale : au-delà de la limite, la voiture glisse.
    const grip = controls.handbrake ? spec.grip * 0.28 : spec.grip;
    vl -= clamp(vl * Math.min(1, (controls.handbrake ? 2.5 : 11) * h), -grip * h, grip * h);

    let wanted = (-vf * Math.tan(this.steerAngle)) / spec.wheelBase;
    const maxYaw = (spec.grip * (controls.handbrake ? 1.9 : 1.1)) / Math.max(4, Math.abs(vf));
    wanted = clamp(wanted * (controls.handbrake ? 1.7 : 1), -maxYaw, maxYaw);
    body.angularVelocity.y = damp(body.angularVelocity.y, wanted, controls.handbrake ? 5 : 9, h);

    body.velocity.x = f.x * vf + r.x * vl;
    body.velocity.z = f.z * vf + r.z * vl;
    this.approach.x = body.velocity.x;
    this.approach.z = body.velocity.z;
    this.accel = (vf - before) / h;
  }

  private towardsZero(v: number, amount: number): number {
    return Math.abs(v) <= amount ? 0 : v - Math.sign(v) * amount;
  }

  /** Relit l'état du corps après le pas de physique. */
  afterStep(): void {
    const { body } = this;
    this.px = this.x;
    this.pz = this.z;
    this.pyaw = this.yaw;
    this.x = body.position.x;
    this.z = body.position.z;
    this.yaw = 2 * Math.atan2(body.quaternion.y, body.quaternion.w);
    const f = this.forward;
    this.speed = body.velocity.x * f.x + body.velocity.z * f.z;
    this.slip = -body.velocity.x * f.z + body.velocity.z * f.x;
    this.yawRate = body.angularVelocity.y;
  }

  renderPosition(alpha: number): { x: number; y: number; z: number; yaw: number } {
    return { x: lerp(this.px, this.x, alpha), y: this.height, z: lerp(this.pz, this.z, alpha), yaw: lerpAngle(this.pyaw, this.yaw, alpha) };
  }

  render(alpha: number, dt: number, time: number): void {
    const p = this.renderPosition(alpha);
    const ground = this.layout.groundHeight(p.x, p.z);
    if (Math.abs(ground - this.height) > 0.05 && Math.abs(this.speed) > 2) this.bump = Math.min(0.05, Math.abs(this.speed) * 0.004);
    this.height = damp(this.height, ground, 16, dt);
    this.bump = damp(this.bump, 0, 5, dt);
    this.roll = damp(this.roll, clamp(this.yawRate * this.speed * 0.0055, -0.075, 0.075), 7, dt);
    this.pitch = damp(this.pitch, clamp(-this.accel * 0.0045, -0.04, 0.05) + Math.sin(time * 38) * this.bump, 8, dt);
    const { root } = this.model;
    root.position.set(p.x, this.height, p.z);
    root.rotation.y = p.yaw;
    this.model.update({
      speed: this.speed,
      steer: this.steerAngle / MAX_STEER,
      roll: this.roll,
      pitch: this.pitch,
      braking: this.driver !== 'aucun' && (this.controls.handbrake || (this.controls.throttle < -0.05 && this.speed > 0.2)),
      siren: this.siren,
      time: time + this.id * 0.17,
      dt,
    });
  }

  dispose(): void {
    this.physics.remove(this.body);
    this.model.root.removeFromParent();
  }
}
