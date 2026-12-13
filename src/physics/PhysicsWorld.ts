import { Body, Box, Broadphase, ContactMaterial, Material, Vec3, World } from 'cannon-es';
import type { Obb, StaticColliders } from './Colliders';

/**
 * Broadphase adaptée à la ville : peu de corps mobiles, des centaines d'obstacles fixes.
 * Les obstacles fixes passent par l'index spatial au lieu d'être testés un à un.
 */
class CityBroadphase extends Broadphase {
  readonly staticBodies = new Map<Obb, Body>();

  constructor(private readonly colliders: StaticColliders) {
    super();
    this.useBoundingBoxes = true;
  }

  override collisionPairs(world: World, p1: Body[], p2: Body[]): void {
    const moving = world.bodies.filter((b) => b.type === Body.DYNAMIC);
    for (let a = 0; a < moving.length; a++) {
      const body = moving[a] as Body;
      for (let b = a + 1; b < moving.length; b++) {
        const other = moving[b] as Body;
        const dx = body.position.x - other.position.x;
        const dz = body.position.z - other.position.z;
        if (dx * dx + dz * dz < 64) this.intersectionTest(body, other, p1, p2);
      }
      const r = body.boundingRadius;
      const { x, z } = body.position;
      this.colliders.query(x - r, z - r, x + r, z + r, (o) => {
        const fixed = this.staticBodies.get(o);
        if (fixed) this.intersectionTest(body, fixed, p1, p2);
      });
    }
  }
}

export interface Impact {
  a: Body;
  b: Body;
  speed: number;
}

export const FIXED_STEP = 1 / 60;

export class PhysicsWorld {
  readonly world: World;
  readonly impacts: Impact[] = [];
  private readonly carMaterial = new Material('voiture');
  private readonly wallMaterial = new Material('decor');

  constructor(colliders: StaticColliders) {
    const broadphase = new CityBroadphase(colliders);
    this.world = new World({ gravity: new Vec3(0, 0, 0), broadphase });
    this.world.addContactMaterial(new ContactMaterial(this.carMaterial, this.carMaterial, { friction: 0.15, restitution: 0.15 }));
    this.world.addContactMaterial(new ContactMaterial(this.carMaterial, this.wallMaterial, { friction: 0.04, restitution: 0.12 }));
    for (const o of colliders.all) {
      const body = new Body({ mass: 0, material: this.wallMaterial, position: new Vec3(o.x, 1.5, o.z) });
      body.addShape(new Box(new Vec3(o.hx, 1.5, o.hz)));
      body.quaternion.setFromEuler(0, o.yaw, 0);
      body.updateAABB();
      this.world.addBody(body);
      broadphase.staticBodies.set(o, body);
    }
  }

  createCarBody(width: number, length: number, mass: number): Body {
    const body = new Body({ mass, material: this.carMaterial, linearDamping: 0, angularDamping: 0.05 });
    body.addShape(new Box(new Vec3(width / 2, 0.6, length / 2)));
    // La conduite est arcade : la caisse reste à plat, roulis et tangage sont purement visuels.
    body.linearFactor.set(1, 0, 1);
    body.angularFactor.set(0, 1, 0);
    body.position.y = 0.7;
    body.addEventListener('collide', (e: { body: Body; contact: { getImpactVelocityAlongNormal(): number } }) => {
      const speed = Math.abs(e.contact.getImpactVelocityAlongNormal());
      if (speed > 0.8) this.impacts.push({ a: body, b: e.body, speed });
    });
    this.world.addBody(body);
    return body;
  }

  remove(body: Body): void {
    this.world.removeBody(body);
  }

  step(): void {
    this.impacts.length = 0;
    this.world.step(FIXED_STEP);
  }
}
