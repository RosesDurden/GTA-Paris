import { BoxGeometry, BufferGeometry, CylinderGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Armes inventées pour le jeu : noms, dessins et réglages. */
export type WeaponId = 'poings' | 'pistolet' | 'mitraillette' | 'pompe' | 'carabine';
export type GunId = Exclude<WeaponId, 'poings'>;

export const WEAPON_ORDER: readonly WeaponId[] = ['poings', 'pistolet', 'mitraillette', 'pompe', 'carabine'];
export const GUNS: readonly GunId[] = ['pistolet', 'mitraillette', 'pompe', 'carabine'];

export interface WeaponSpec {
  label: string;
  /** Dégâts par projectile : tirés par le joueur, et par les adversaires. */
  damage: number;
  npcDamage: number;
  rate: number; // coups par seconde
  auto: boolean;
  pellets: number;
  magazine: number;
  reserve: number; // réserve maximale
  pickup: number; // munitions dans une caisse
  reload: number; // secondes
  /** Dispersion en radians, au jugé puis à l'épaule. */
  hip: number;
  aimed: number;
  kick: number;
  range: number;
  /** Distance de combat préférée par les adversaires. */
  comfort: [number, number];
  long: boolean;
}

export const WEAPONS: Record<WeaponId, WeaponSpec> = {
  poings: {
    label: 'Mains nues', damage: 34, npcDamage: 0, rate: 2.2, auto: false, pellets: 1, magazine: 0, reserve: 0, pickup: 0, reload: 0,
    hip: 0, aimed: 0, kick: 0, range: 1.7, comfort: [1, 1.5], long: false,
  },
  pistolet: {
    label: 'Pistolet Moineau', damage: 30, npcDamage: 7, rate: 5.5, auto: false, pellets: 1, magazine: 12, reserve: 120, pickup: 24, reload: 1.25,
    hip: 0.026, aimed: 0.006, kick: 0.014, range: 90, comfort: [8, 20], long: false,
  },
  mitraillette: {
    label: 'Mitraillette Frelon', damage: 17, npcDamage: 4.5, rate: 12.5, auto: true, pellets: 1, magazine: 32, reserve: 256, pickup: 64, reload: 1.7,
    hip: 0.042, aimed: 0.015, kick: 0.009, range: 80, comfort: [7, 17], long: true,
  },
  pompe: {
    label: 'Fusil Bélier', damage: 14, npcDamage: 3.4, rate: 1.35, auto: false, pellets: 8, magazine: 7, reserve: 49, pickup: 14, reload: 2.3,
    hip: 0.07, aimed: 0.045, kick: 0.045, range: 42, comfort: [5, 11], long: true,
  },
  carabine: {
    label: 'Carabine Faucon', damage: 33, npcDamage: 8, rate: 8.5, auto: true, pellets: 1, magazine: 30, reserve: 210, pickup: 60, reload: 2,
    hip: 0.036, aimed: 0.0065, kick: 0.013, range: 130, comfort: [12, 28], long: true,
  },
};

const box = (w: number, h: number, l: number, x: number, y: number, z: number, rx = 0): BufferGeometry =>
  new BoxGeometry(w, h, l).rotateX(rx).translate(x, y, z).toNonIndexed();
const tube = (r: number, l: number, y: number, z: number): BufferGeometry =>
  new CylinderGeometry(r, r, l, 8).rotateX(Math.PI / 2).translate(0, y, z).toNonIndexed();

/** Canon vers +z, haut vers +y, origine dans la poignée. */
export function gunGeometry(id: GunId): BufferGeometry {
  const parts: Record<GunId, () => BufferGeometry[]> = {
    pistolet: () => [box(0.034, 0.05, 0.21, 0, 0.055, 0.06), box(0.032, 0.12, 0.05, 0, -0.02, -0.01, 0.2), box(0.02, 0.02, 0.06, 0, 0.005, 0.055), tube(0.011, 0.05, 0.06, 0.18)],
    mitraillette: () => [
      box(0.05, 0.075, 0.3, 0, 0.055, 0.08), box(0.036, 0.12, 0.05, 0, -0.03, -0.01, 0.2), box(0.03, 0.2, 0.045, 0, -0.07, 0.15, -0.08),
      tube(0.016, 0.16, 0.06, 0.3), box(0.03, 0.03, 0.2, 0, 0.06, -0.17), box(0.032, 0.1, 0.02, 0, 0.03, -0.27), box(0.012, 0.03, 0.012, 0, 0.11, 0.2),
    ],
    pompe: () => [
      box(0.045, 0.07, 0.26, 0, 0.045, 0.06), box(0.036, 0.11, 0.05, 0, -0.025, -0.02, 0.35), tube(0.017, 0.5, 0.062, 0.42), tube(0.015, 0.4, 0.028, 0.36),
      box(0.05, 0.05, 0.16, 0, 0.026, 0.34), box(0.04, 0.09, 0.26, 0, 0.0, -0.2, -0.12),
    ],
    carabine: () => [
      box(0.048, 0.08, 0.34, 0, 0.055, 0.1), box(0.036, 0.12, 0.05, 0, -0.03, -0.01, 0.25), box(0.03, 0.17, 0.06, 0, -0.06, 0.15, -0.25),
      tube(0.013, 0.34, 0.065, 0.48), box(0.044, 0.05, 0.22, 0, 0.058, 0.36), box(0.036, 0.08, 0.24, 0, 0.035, -0.19), tube(0.02, 0.13, 0.125, 0.08), box(0.012, 0.04, 0.012, 0, 0.1, 0.6),
    ],
  };
  const g = mergeGeometries(parts[id]());
  if (!g) throw new Error('Fusion de géométrie impossible');
  return g;
}

/** Longueur du canon devant la poignée, pour placer la flamme et les traçantes. */
export const MUZZLE: Record<GunId, number> = { pistolet: 0.22, mitraillette: 0.4, pompe: 0.68, carabine: 0.66 };
