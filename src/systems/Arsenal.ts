import { clamp, damp } from '../core/math';
import type { Armed } from '../entities/Crowd';
import { WEAPONS, WEAPON_ORDER, type GunId, type WeaponId, type WeaponSpec } from '../entities/Weapons';

interface Slot {
  magazine: number;
  reserve: number;
}

const MAX_GRENADES = 6;

/** Armes du joueur : chargeurs, rechargement, cadence et dispersion. */
export class Arsenal {
  current: WeaponId = 'pistolet';
  grenades = 3;
  readonly slots = new Map<GunId, Slot>([['pistolet', { magazine: 12, reserve: 60 }]]);
  readonly armed: Armed = { weapon: 'pistolet', aim: 0, pitch: 0, recoil: 0, reload: 0 };
  /** Ouverture du réticule due aux tirs récents. */
  bloom = 0;
  private reloading = 0;
  private cooldown = 0;
  private dry = false;

  get spec(): WeaponSpec {
    return WEAPONS[this.current];
  }

  get slot(): Slot | null {
    return this.current === 'poings' ? null : (this.slots.get(this.current) ?? null);
  }

  get isReloading(): boolean {
    return this.reloading > 0;
  }

  has(id: WeaponId): boolean {
    return id === 'poings' || this.slots.has(id);
  }

  select(id: WeaponId): boolean {
    if (id === this.current || !this.has(id)) return false;
    this.current = id;
    this.reloading = 0;
    this.bloom = 0;
    this.cooldown = 0.28;
    return true;
  }

  cycle(direction: number): boolean {
    const owned = WEAPON_ORDER.filter((id) => this.has(id));
    const k = owned.indexOf(this.current);
    return this.select(owned[(k + direction + owned.length) % owned.length] as WeaponId);
  }

  /** Ramasse une arme ; renvoie true si elle est nouvelle. */
  give(id: GunId): boolean {
    const spec = WEAPONS[id];
    const slot = this.slots.get(id);
    if (slot) {
      slot.reserve = Math.min(spec.reserve, slot.reserve + spec.pickup);
      return false;
    }
    this.slots.set(id, { magazine: spec.magazine, reserve: spec.pickup });
    return true;
  }

  /** Garantit des armes chargées et de quoi tenir : début de chapitre ou reprise. */
  equip(guns: readonly GunId[]): void {
    for (const id of guns) {
      this.give(id);
      const slot = this.slots.get(id) as Slot;
      slot.magazine = WEAPONS[id].magazine;
      slot.reserve = Math.max(slot.reserve, WEAPONS[id].pickup * 2);
    }
    this.grenades = Math.max(this.grenades, 3);
    this.reloading = 0;
    const best = guns[guns.length - 1];
    if (best) this.select(best);
  }

  /** Munitions pour toutes les armes possédées. */
  supply(share = 1): void {
    for (const [id, slot] of this.slots) {
      const spec = WEAPONS[id];
      slot.reserve = Math.min(spec.reserve, slot.reserve + Math.ceil(spec.pickup * share));
    }
  }

  addGrenades(n: number): void {
    this.grenades = Math.min(MAX_GRENADES, this.grenades + n);
  }

  reload(): boolean {
    const { slot, spec } = this;
    if (!slot || this.reloading > 0 || slot.magazine >= spec.magazine || slot.reserve <= 0) return false;
    this.reloading = spec.reload;
    return true;
  }

  /** Essaie de tirer. 'tir' : un coup part ; 'vide' : déclic à vide (une fois par appui). */
  trigger(pressed: boolean, held: boolean): 'tir' | 'vide' | null {
    if (!held && !pressed) this.dry = false;
    if (this.cooldown > 0 || this.reloading > 0) return null;
    const { spec, slot } = this;
    if (!(spec.auto ? held || pressed : pressed)) return null;
    if (slot && slot.magazine <= 0) {
      if (this.dry) return null;
      this.dry = true;
      return 'vide';
    }
    if (slot) slot.magazine--;
    this.cooldown = 1 / spec.rate;
    this.armed.recoil = 1;
    this.bloom = Math.min(0.06, this.bloom + spec.kick * 0.75);
    return 'tir';
  }

  spread(aiming: boolean, speed: number, crouched: boolean): number {
    const base = aiming ? this.spec.aimed : this.spec.hip;
    return (base + this.bloom * (aiming ? 0.45 : 1) + speed * 0.0028) * (crouched ? 0.7 : 1);
  }

  /** Renvoie true au moment où un rechargement se termine. */
  update(dt: number, raised: boolean, pitch: number): boolean {
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.bloom = damp(this.bloom, 0, 5, dt);
    const a = this.armed;
    a.weapon = this.current;
    a.aim = damp(a.aim, raised ? 1 : 0, 16, dt);
    a.pitch = clamp(pitch, -1.1, 1.1);
    a.recoil = damp(a.recoil, 0, this.current === 'poings' ? 7 : 15, dt);
    a.reload = this.reloading > 0 ? 1 - this.reloading / this.spec.reload : 0;
    if (this.reloading <= 0) return false;
    this.reloading -= dt;
    if (this.reloading > 0) return false;
    const { slot, spec } = this;
    if (slot) {
      const n = Math.min(spec.magazine - slot.magazine, slot.reserve);
      slot.magazine += n;
      slot.reserve -= n;
    }
    return true;
  }
}
