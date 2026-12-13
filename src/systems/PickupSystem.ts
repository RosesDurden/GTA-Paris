import {
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RingGeometry,
  type Scene,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Vec2 } from '../core/math';
import { GUNS, gunGeometry, type GunId } from '../entities/Weapons';
import type { City } from '../world/City';

export type PickupKind = GunId | 'munitions' | 'soin' | 'gilet' | 'argent' | 'grenades' | 'sacoche';

export interface Pickup extends Vec2 {
  kind: PickupKind;
  amount: number;
  /** Objet fixe de la ville, qui réapparaît ; sinon butin temporaire. */
  fixed: boolean;
  /** Secondes avant réapparition (fixe) ou disparition (butin). */
  timer: number;
  active: boolean;
  group: Group;
  item: Mesh;
}

const RESPAWN = 75;
const LIFETIME = 45;
const COLORS: Record<PickupKind, string> = {
  pistolet: '#ffc95e',
  mitraillette: '#ffc95e',
  pompe: '#ffc95e',
  carabine: '#ffc95e',
  munitions: '#ffc95e',
  grenades: '#ffc95e',
  soin: '#62e08c',
  gilet: '#5db4ff',
  argent: '#b5e86a',
  sacoche: '#ff9c3d',
};

const merged = (parts: BufferGeometry[]): BufferGeometry => {
  const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  if (!g) throw new Error('Fusion de géométrie impossible');
  return g;
};

/** Armes, munitions, soins, gilets et argent à ramasser. */
export class PickupSystem {
  readonly all: Pickup[] = [];
  private readonly geometries: Record<PickupKind, BufferGeometry>;
  private readonly ring = new RingGeometry(0.42, 0.52, 28).rotateX(-Math.PI / 2);
  private readonly rings = new Map<PickupKind, MeshBasicMaterial>();
  private readonly materials = new Map<PickupKind, MeshStandardMaterial>();

  constructor(
    private readonly scene: Scene,
    private readonly city: City,
  ) {
    const guns = Object.fromEntries(GUNS.map((id) => [id, gunGeometry(id).scale(1.5, 1.5, 1.5).translate(0, 0, -0.2)])) as Record<GunId, BufferGeometry>;
    this.geometries = {
      ...guns,
      munitions: merged([new BoxGeometry(0.42, 0.24, 0.26), new BoxGeometry(0.44, 0.04, 0.28).translate(0, 0.13, 0), new BoxGeometry(0.16, 0.04, 0.05).translate(0, 0.18, 0)]),
      soin: merged([new BoxGeometry(0.4, 0.3, 0.2), new BoxGeometry(0.24, 0.07, 0.23), new BoxGeometry(0.07, 0.24, 0.23)]),
      gilet: merged([new BoxGeometry(0.4, 0.42, 0.16), new BoxGeometry(0.1, 0.16, 0.14).translate(-0.14, 0.27, 0), new BoxGeometry(0.1, 0.16, 0.14).translate(0.14, 0.27, 0)]),
      argent: merged([new BoxGeometry(0.3, 0.07, 0.15), new BoxGeometry(0.3, 0.07, 0.15).rotateY(0.5).translate(0.02, 0.08, 0)]),
      grenades: merged([new CylinderGeometry(0.09, 0.09, 0.2, 10).translate(-0.11, 0, 0), new CylinderGeometry(0.09, 0.09, 0.2, 10).translate(0.11, 0, 0)]),
      sacoche: merged([new BoxGeometry(0.62, 0.36, 0.28), new BoxGeometry(0.64, 0.05, 0.3).translate(0, 0.08, 0), new BoxGeometry(0.22, 0.05, 0.05).translate(0, 0.25, 0)]),
    };
    this.stock();
  }

  /** Répartit des objets fixes dans les jardins et aux angles des rues. */
  private stock(): void {
    const { blocks } = this.city.layout;
    const cycle: PickupKind[] = ['soin', 'munitions', 'gilet', 'pompe', 'soin', 'grenades', 'mitraillette', 'munitions', 'gilet', 'soin', 'carabine', 'munitions'];
    let n = 0;
    blocks.forEach((b, k) => {
      if (k % 2 && b.kind !== 'jardin') return;
      const p =
        b.kind === 'jardin'
          ? { x: (b.x0 + b.x1) / 2 + 11, z: (b.z0 + b.z1) / 2 - 11 }
          : { x: k % 4 ? b.x0 + 3.4 : b.x1 - 3.4, z: k % 8 < 4 ? b.z0 + 3.4 : b.z1 - 3.4 };
      this.place(cycle[n++ % cycle.length] as PickupKind, p, 1, true);
    });
  }

  place(kind: PickupKind, at: Vec2, amount = 1, fixed = false): Pickup {
    const p = this.city.colliders.resolveCircle(at, 0.5);
    const color = new Color(COLORS[kind]);
    let ring = this.rings.get(kind);
    if (!ring) this.rings.set(kind, (ring = new MeshBasicMaterial({ color: color.clone().multiplyScalar(1.5), transparent: true, opacity: 0.8, depthWrite: false, side: DoubleSide })));
    let material = this.materials.get(kind);
    if (!material) {
      const gun = (GUNS as readonly string[]).includes(kind);
      this.materials.set(
        kind,
        (material = new MeshStandardMaterial({
          color: gun ? '#33353b' : color,
          roughness: 0.5,
          metalness: gun ? 0.6 : 0.1,
          emissive: color,
          emissiveIntensity: gun ? 0.22 : 0.35,
        })),
      );
    }
    const group = new Group();
    const item = new Mesh(this.geometries[kind], material);
    item.castShadow = true;
    item.position.y = 0.75;
    const halo = new Mesh(this.ring, ring);
    halo.position.y = 0.05;
    group.add(item, halo);
    group.position.set(p.x, this.city.layout.groundHeight(p.x, p.z), p.z);
    this.scene.add(group);
    const pickup: Pickup = { ...p, kind, amount, fixed, timer: fixed ? 0 : LIFETIME, active: true, group, item };
    this.all.push(pickup);
    return pickup;
  }

  remove(p: Pickup): void {
    const k = this.all.indexOf(p);
    if (k >= 0) this.all.splice(k, 1);
    p.group.removeFromParent();
  }

  /** `take` renvoie false si l'objet ne sert à rien pour l'instant. */
  update(dt: number, time: number, at: Vec2, reach: number, take: (p: Pickup) => boolean): void {
    for (const p of [...this.all]) {
      if (!p.active) {
        p.timer -= dt;
        if (p.timer <= 0) p.active = true;
        p.group.visible = p.active;
        continue;
      }
      const d = Math.hypot(p.x - at.x, p.z - at.z);
      p.group.visible = d < 90;
      p.item.rotation.y = time * 1.6 + p.x;
      p.item.position.y = 0.72 + Math.sin(time * 2.4 + p.z) * 0.07;
      if (d < reach && take(p)) {
        if (p.fixed) {
          p.active = false;
          p.timer = RESPAWN;
          p.group.visible = false;
        } else {
          this.remove(p);
        }
        continue;
      }
      if (p.fixed || p.kind === 'sacoche') continue;
      p.timer -= dt;
      if (p.timer <= 0) this.remove(p);
    }
  }
}
