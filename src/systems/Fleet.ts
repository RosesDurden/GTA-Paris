import type { Body } from 'cannon-es';
import type { Scene } from 'three';
import type { VehicleKind } from '../entities/VehicleModel';
import { Vehicle } from '../entities/Vehicle';
import type { Vec2 } from '../core/math';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { City } from '../world/City';

/** Humain vu par les conducteurs IA. */
export interface HumanObstacle extends Vec2 {
  isPlayer: boolean;
}

/** Registre de tous les véhicules présents dans la scène. */
export class Fleet {
  readonly vehicles: Vehicle[] = [];
  private readonly byBody = new Map<Body, Vehicle>();

  constructor(
    private readonly scene: Scene,
    private readonly physics: PhysicsWorld,
    private readonly city: City,
  ) {}

  spawn(kind: VehicleKind, paint: string, x: number, z: number, yaw: number): Vehicle {
    const v = new Vehicle(kind, paint, x, z, yaw, this.physics, this.city.layout);
    this.vehicles.push(v);
    this.byBody.set(v.body, v);
    this.scene.add(v.model.root);
    return v;
  }

  remove(v: Vehicle): void {
    const k = this.vehicles.indexOf(v);
    if (k < 0) return;
    this.vehicles.splice(k, 1);
    this.byBody.delete(v.body);
    v.dispose();
  }

  fromBody(body: Body): Vehicle | undefined {
    return this.byBody.get(body);
  }

  isFree(x: number, z: number, radius: number): boolean {
    return this.vehicles.every((v) => Math.hypot(v.x - x, v.z - z) > radius);
  }

  nearest(x: number, z: number, radius: number, accept: (v: Vehicle) => boolean): Vehicle | null {
    let best: Vehicle | null = null;
    let bestDistance = radius;
    for (const v of this.vehicles) {
      if (!accept(v)) continue;
      // Distance à la carrosserie et non au centre.
      const dx = x - v.x;
      const dz = z - v.z;
      const f = v.forward;
      const along = Math.max(0, Math.abs(dx * f.x + dz * f.z) - v.spec.length / 2);
      const across = Math.max(0, Math.abs(-dx * f.z + dz * f.x) - v.spec.width / 2);
      const d = Math.hypot(along, across);
      if (d < bestDistance) {
        bestDistance = d;
        best = v;
      }
    }
    return best;
  }
}
