import type { Vec2 } from '../core/math';
import type { GunId } from '../entities/Weapons';
import type { City } from '../world/City';
import type { Block } from '../world/CityLayout';
import type { Faction, FighterSystem, Squad } from './FighterSystem';
import type { Fleet } from './Fleet';

interface Hideout extends Vec2 {
  faction: Exclude<Faction, 'police'>;
  squad: Squad | null;
  cooldown: number;
}

export interface StreetEvent extends Vec2 {
  squads: Squad[];
  age: number;
}

const FIRST_DELAY = 26;
const GANG_GUNS: readonly GunId[] = ['pistolet', 'pistolet', 'mitraillette', 'pompe'];

const pickGun = (): GunId => GANG_GUNS[Math.floor(Math.random() * GANG_GUNS.length)] as GunId;
const distance = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.z - b.z);

/** Bandes postées dans leur quartier et fusillades qui éclatent dans les rues. */
export class StreetEvents {
  /** Fusillade en cours, signalée sur la carte. */
  current: StreetEvent | null = null;
  private timer = FIRST_DELAY;
  private readonly hideouts: Hideout[];

  constructor(
    private readonly city: City,
    private readonly fleet: Fleet,
    private readonly fighters: FighterSystem,
    private readonly announce: (text: string) => void,
  ) {
    const spot = (i: number, j: number, west: boolean, north: boolean): Vec2 => {
      const b = city.layout.block(i, j) as Block;
      return { x: west ? b.x0 + 4 : b.x1 - 4, z: north ? b.z0 + 14 : b.z1 - 14 };
    };
    this.hideouts = [
      { ...spot(1, 1, true, false), faction: 'corbeaux', squad: null, cooldown: 0 },
      { ...spot(5, 2, false, true), faction: 'corbeaux', squad: null, cooldown: 0 },
      { ...spot(2, 4, false, false), faction: 'canal', squad: null, cooldown: 0 },
      { ...spot(6, 4, true, true), faction: 'canal', squad: null, cooldown: 0 },
      { ...spot(3, 0, true, false), faction: 'canal', squad: null, cooldown: 0 },
    ];
  }

  private populate(squad: Squad, count: number, weapon: () => GunId, health = 80): void {
    for (let k = 0; k < count; k++) {
      const a = (k / count) * 6.28 + Math.random();
      this.fighters.spawn(squad, { x: squad.home.x + Math.sin(a) * 1.3, z: squad.home.z + Math.cos(a) * 1.3 }, weapon(), { health });
    }
  }

  /** `quiet` : pas de nouvel événement (mission ou forte recherche en cours). */
  update(dt: number, player: Vec2, quiet: boolean): void {
    for (const h of this.hideouts) {
      h.cooldown -= dt;
      const d = distance(h, player);
      if (h.squad) {
        if (h.squad.members.every((m) => m.dead)) {
          h.squad = null;
          h.cooldown = 150;
        } else if (d > 150) {
          this.fighters.dissolve(h.squad);
          h.squad = null;
        }
      } else if (h.cooldown <= 0 && d < 120 && d > 48) {
        h.squad = this.fighters.squad(h.faction, h, 32, 'repaire');
        this.populate(h.squad, 4, pickGun);
      }
    }

    const e = this.current;
    if (e) {
      e.age += dt;
      const alive = e.squads.filter((s) => s.members.some((m) => !m.dead));
      const far = distance(e, player) > 160;
      if (alive.length > 1 && !far && e.age < 90) return;
      if (far) for (const s of e.squads) this.fighters.dissolve(s);
      this.current = null;
      this.timer = 38 + Math.random() * 34;
      return;
    }
    if (quiet) {
      this.timer = Math.max(this.timer, 14);
      return;
    }
    this.timer -= dt;
    if (this.timer <= 0) this.timer = this.start(player) ? 60 : 4;
  }

  /** Déclenche un affrontement dans une rue proche mais pas sous les yeux du joueur. */
  start(player: Vec2): boolean {
    const { layout, colliders } = this.city;
    for (let attempt = 0; attempt < 30; attempt++) {
      const b = layout.blocks[Math.floor(Math.random() * layout.blocks.length)] as Block;
      const north = Math.random() < 0.5;
      const z = north ? b.z0 + 3.2 : b.z1 - 3.2;
      const x = b.x0 + 20 + Math.random() * (b.x1 - b.x0 - 40);
      const d = Math.hypot(x - player.x, z - player.z);
      if (d < 42 || d > 88) continue;
      const left = { x: x - 10, z };
      const right = { x: x + 10, z };
      if (colliders.overlaps(left.x, left.z, 0.6) || colliders.overlaps(right.x, right.z, 0.6)) continue;
      const police = Math.random() < 0.4;
      const a = this.fighters.squad('corbeaux', left, 40, 'evenement');
      const c = this.fighters.squad(police ? 'police' : 'canal', right, 40, 'evenement');
      this.populate(a, 3 + Math.floor(Math.random() * 2), pickGun);
      this.populate(c, police ? 3 : 4, police ? () => 'pistolet' : pickGun, 90);
      if (police) {
        const road = layout.h(north ? b.j : b.j + 1);
        const park = { x: x + 14, z: north ? road.pos + road.parking : road.pos - road.parking };
        if (this.fleet.isFree(park.x, park.z, 5)) this.fleet.spawn('police', '#eef0f2', park.x, park.z, north ? Math.PI / 2 : -Math.PI / 2).siren = true;
      }
      this.current = { x, z, squads: [a, c], age: 0 };
      this.announce(`${police ? 'La police affronte les Corbeaux' : 'Fusillade entre bandes'} : ${layout.streetName(x, z)}`);
      return true;
    }
    return false;
  }
}
