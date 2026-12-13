import { Color } from 'three';
import type { Look } from '../entities/Crowd';
import { GABRIEL } from '../entities/Player';
import type { GunId } from '../entities/Weapons';
import type { Faction } from '../systems/FighterSystem';
import type { Role, SceneSpec } from './Cinema';

/** Récit : personnages, lieux, scènes et objectifs. Voir `docs/histoire/` pour le texte de référence. */

const dress = (o: { skin: string; hair: string; top: string; bottom: string; hat?: string; scarf?: string; vest?: string; coat?: boolean; scale?: number; long?: boolean; moustache?: boolean }): Look => ({
  skin: new Color(o.skin),
  hair: new Color(o.hair),
  top: new Color(o.top),
  bottom: new Color(o.bottom),
  shoes: new Color('#231b17'),
  hat: o.hat ? new Color(o.hat) : null,
  scarf: o.scarf ? new Color(o.scarf) : null,
  coat: o.coat ?? false,
  scale: o.scale ?? 1,
  long: o.long ?? false,
  moustache: o.moustache ?? false,
  ...(o.vest ? { vest: new Color(o.vest) } : {}),
});

export const ROLES: Record<string, Role> = {
  gabriel: { name: 'Gabriel', look: GABRIEL, voice: 112 },
  sofia: { name: 'Sofia', look: dress({ skin: '#b98a63', hair: '#0f0e10', top: '#1d1d22', bottom: '#2a2d3a', scale: 0.9, long: true }), voice: 232 },
  manuel: { name: 'Manuel', look: dress({ skin: '#e2b48f', hair: '#6b4a2a', top: '#2f5a86', bottom: '#2c2c30', scale: 1.07 }), voice: 128 },
  nadia: { name: 'Nadia', look: dress({ skin: '#8e5a3a', hair: '#1a1817', top: '#a34a5a', bottom: '#2c2c30', scale: 0.96, long: true }), voice: 215 },
  benoit: { name: 'Benoît', look: dress({ skin: '#f1cdb0', hair: '#3a2a20', top: '#6a7a5a', bottom: '#3a3d45', scale: 1.02 }), voice: 140 },
  lefranc: { name: 'Mme Lefranc', look: dress({ skin: '#eac2a0', hair: '#8d8a86', top: '#2c3a50', bottom: '#1f2430', scale: 0.97, long: true }), voice: 190 },
  hamid: { name: 'Hamid', look: dress({ skin: '#b98a63', hair: '#8d8a86', top: '#e8e2d0', bottom: '#3a3d45', vest: '#3b5a3f', moustache: true, scale: 1.0 }), voice: 120 },
  odile: { name: 'Maman', look: dress({ skin: '#eac2a0', hair: '#9a9894', top: '#7a4a5a', bottom: '#2c2c30', long: true }), voice: 205 },
  /** Didascalie : texte sans voix, affiché sans nom. */
  off: { name: '', look: dress({ skin: '#000000', hair: '#000000', top: '#000000', bottom: '#000000' }), voice: 0 },
};

/** Plateaux de rue : îlot (i, j), côté (0 nord, 1 est, 2 sud, 3 ouest), position le long du trottoir. Les intérieurs sont dans `Interiors.ts`. */
export const STAGES: Record<string, [i: number, j: number, side: number, t: number]> = {
  parking: [0, 2, 2, 0.5],
  colombes: [2, 2, 2, 0.45],
};
/** Plateau du quai, face à la Seine : défini à part, hors des îlots. */
export const QUAY_Z = -40;

export type Step =
  | { kind: 'scene'; scene: SceneSpec }
  /** Rejoindre un plateau ; `car` garantit une voiture à proximité du départ. */
  | { kind: 'aller'; text: string; to: string; car?: boolean }
  /** Prendre le volant de n'importe quelle voiture. */
  | { kind: 'volant'; text: string }
  | { kind: 'combat'; text: string; faction: Faction; at: string | [number, number]; waves: number[]; level: number; boss?: { look?: Look; health: number } }
  /** Voler une sacoche gardée dans un jardin, puis la mettre à l'abri. */
  | { kind: 'vol'; text: string; then: string; faction: Faction; lair: [number, number]; to: string; guards: number; raiders: number }
  | { kind: 'fuite'; text: string; faction: Faction; to: string; raiders: number }
  | { kind: 'poursuite'; text: string; paint: string; time: number; hits: number; cruise: number }
  | { kind: 'police'; text: string; level: number }
  | { kind: 'arme'; gun: GunId }
  /** Fixe la jauge de manque (0 à 100) et enchaîne. */
  | { kind: 'etat'; craving: number };

export interface Chapter {
  title: string;
  name: string;
  /** Plateau où se trouve le joueur au lancement. */
  start: string;
  guns: GunId[];
  /** Argent remis à la fin du chapitre. */
  reward?: number;
  /** Manque au début du chapitre (0 à 100). */
  craving?: number;
  steps: Step[];
}

const say = (who: string, text: string): [string, string] => [who, text];
const OPEN = 'Dossier Morin : sinistre 2026-1204, dégât des eaux, expertise en attente.';

const PROLOGUE: Chapter = {
  title: 'Prologue',
  name: 'Huit heures',
  start: 'bureau',
  guns: [],
  reward: 80,
  craving: 38,
  steps: [
    {
      kind: 'scene',
      scene: {
        stage: 'bureau',
        mood: 'calme',
        cast: {
          gabriel: { at: [8.3, 1.1], face: 90 },
          nadia: { at: [-3.7, 0.2], face: 180, kneel: true },
          benoit: { at: [3.7, 0.2], face: 180, kneel: true },
          lefranc: { at: [5.6, 3.0], face: 180, kneel: true },
          manuel: { at: [-2.5, 1.1], face: 180, hide: true },
        },
        beats: [
          { plan: ['large', -1], time: 5.2, title: ['Prologue', 'Huit heures'], do: { gabriel: { to: [0.2, 1.1] } } },
          { plan: ['large', 1], time: 1.6, do: { gabriel: { to: [0.2, 0.2], face: 180 } } },
          { plan: ['large', 1], time: 1.2, do: { gabriel: { kneel: true } } },
          { say: [say('nadia', 'Salut, Gabriel.'), say('gabriel', 'Salut.')] },
          { plan: ['gros', 'gabriel'], time: 16, type: OPEN, mood: null },
          { plan: ['large', 1], time: 2.4, do: { manuel: { hide: false, to: [1.9, 0.5] } }, mood: 'tension' },
          {
            say: [
              say('manuel', 'Eh, Gabriel ! T’as vu ta tête ?'),
              say('gabriel', 'Bonjour, Manuel.'),
              say('manuel', 'Non mais sérieusement, t’as dormi cette nuit ? On dirait qu’on t’a déterré ce matin.'),
              say('off', '(Rires dans l’open space.)'),
              say('manuel', 'Un conseil, mec : un peu de fond de teint, un peu de sport. Parce que là, franchement, t’as une sale gueule.'),
              say('off', '(Les rires s’élargissent.)'),
              say('benoit', 'Et la prochaine fois, prends la taille au-dessus pour la chemise, elle te boudine !'),
              say('manuel', 'Je rigole, hein ! Te vexe pas.'),
            ],
          },
          { plan: ['gros', 'gabriel'], time: 3.6, do: { gabriel: { face: 'manuel' } }, mood: 'triste' },
          { say: [say('off', '(Le bruit s’éloigne. Gabriel serre les poings. Il n’ose rien répondre.)')], plan: ['gros', 'gabriel'] },
          { say: [say('off', '(Il sort le flacon de sa poche et avale quatre cachets.)')], plan: ['gros', 'gabriel'] },
          { say: [say('gabriel', 'Onze ans…')], plan: ['gros', 'gabriel'] },
          { plan: ['large', -1], time: 5.5, do: { gabriel: { kneel: false, face: 180, to: [0.2, 1.1] } } },
          { plan: ['large', 1], time: 5, do: { gabriel: { to: [8.6, 1.1], face: 90 } } },
          { say: [say('lefranc', 'Gabriel, le dossier Morin, c’est pour midi.')], plan: ['large', 1] },
          { plan: ['large', 1], time: 2.2 },
        ],
        end: { at: [8.4, 1.1], face: 90 },
      },
    },
    { kind: 'etat', craving: 14 },
    {
      kind: 'scene',
      scene: {
        stage: 'parking',
        mood: 'triste',
        cast: { gabriel: { at: [-1.4, -3.6], face: 90, kneel: true } },
        cars: [{ kind: 'berline', paint: '#6d7176', a: -2.2 }],
        beats: [
          { plan: ['large', 1], time: 3, title: ['Parking', 'Neuf heures dix'] },
          { say: [say('off', '(Il boucle sa ceinture, puis éclate en sanglots. Il frappe le volant, encore et encore.)')], plan: ['gros', 'gabriel'] },
          { say: [say('gabriel', 'Onze ans de perdus pour ce travail de merde…')], plan: ['gros', 'gabriel'] },
          { plan: ['gros', 'gabriel'], time: 2 },
        ],
        end: { at: [-1.4, -3.2], face: 180 },
      },
    },
    { kind: 'volant', text: 'Prenez le volant' },
    { kind: 'aller', text: 'Rentrez à Colombes : arrêtez-vous à l’épicerie', to: 'colombes' },
    {
      kind: 'scene',
      scene: {
        stage: 'colombes',
        mood: 'triste',
        cast: { gabriel: { at: [-1.5, -3.4], face: 90 }, odile: { at: [-1.5, -3.4], face: 180, hide: true } },
        beats: [
          { plan: ['gros', 'gabriel'], time: 1.8 },
          {
            plan: ['gros', 'gabriel'],
            say: [
              say('off', '(Son téléphone vibre : « Maman ». Il ne décroche pas. Un message vocal s’affiche.)'),
              say('odile', 'Gabriel, c’est maman. Tu ne rappelles pas… Je voulais juste savoir si tout allait bien. Rappelle-moi, d’accord ?'),
              say('gabriel', 'Bien sûr, maman. Tout va très bien.'),
              say('off', '(Il aperçoit l’enseigne rouge d’une épicerie.)'),
            ],
          },
          { plan: ['large', 1], time: 2.6, do: { gabriel: { to: [1.2, -0.8], face: 0 } } },
        ],
        end: { at: [1.2, -0.8], face: 0 },
      },
    },
    {
      kind: 'scene',
      scene: {
        stage: 'epicerie',
        mood: 'calme',
        cast: {
          gabriel: { at: [-5, -3.8], face: 0 },
          hamid: { at: [4.6, 1.5], face: 180 },
          sofia: { at: [8.4, -1.8], face: 90, hide: true },
        },
        beats: [
          { plan: ['large', -1], time: 4.5, title: ['Épicerie « Au Petit Marché »', 'Colombes'], do: { gabriel: { to: [3.2, -0.5] } } },
          {
            plan: ['large', -1],
            say: [
              say('hamid', 'Bonjour. Vous êtes bien matinal pour de l’alcool.'),
              say('gabriel', 'C’est pour… un repas. Ce soir.'),
              say('hamid', 'Bien sûr.'),
            ],
            do: { gabriel: { face: 'hamid' } },
          },
          { plan: ['large', 1], time: 2.4, mood: 'tension', do: { sofia: { hide: false, weapon: 'pistolet', to: [5.6, -1.4] }, hamid: { face: 'sofia' } } },
          {
            say: [
              say('sofia', 'Monsieur Benali, deux options : une facile, une compliquée.'),
              say('hamid', 'Encore…'),
              say('sofia', 'La caisse, le coffre, vite. Personne ne bouge.'),
              say('hamid', 'Il y a trois cents euros dans la caisse. Le coffre est vide depuis hier.'),
              say('sofia', 'Alors on commence par la caisse.'),
            ],
            do: { sofia: { aim: true, face: 'hamid' } },
          },
          { plan: ['large', 1], time: 1.8, do: { sofia: { aim: false, face: 'gabriel', to: [4.6, -0.9] } } },
          {
            say: [
              say('sofia', 'Et vous ?'),
              say('gabriel', 'Moi ? J’achetais ça.'),
              say('sofia', 'Vous avez l’air d’avoir passé une sale matinée.'),
              say('gabriel', 'On peut dire ça.'),
              say('sofia', 'Votre nom ?'),
              say('gabriel', 'Gabriel.'),
              say('sofia', 'Moi, c’est Sofia. Vous faites quoi dans la vie, Gabriel ?'),
              say('gabriel', 'Je gère des dossiers d’assurance.'),
              say('sofia', 'Vous le faites bien ?'),
              say('gabriel', 'Je viens de partir sans prévenir.'),
              say('sofia', 'Parfait.'),
              say('sofia', 'J’ai besoin de quelqu’un pour tenir la porte et surveiller la rue. Deux minutes. Je coupe en deux.'),
              say('gabriel', 'Pourquoi moi ?'),
              say('sofia', 'Parce que vous êtes le seul client qui n’a pas crié. Et parce que vous n’avez rien à perdre. Ça se voit.'),
              say('off', '(Son téléphone s’éclaire : « Maman ».)'),
              say('sofia', 'Alors ? Retourner à votre bureau, ou vivre quelque chose ?'),
            ],
          },
          { plan: ['gros', 'gabriel'], time: 6, press: { key: 'char:o', label: '« D’accord. »' }, mood: 'triste' },
          {
            say: [
              say('gabriel', 'D’accord. Qu’est-ce que je fais ?'),
              say('sofia', 'Vous gardez la porte. Si une voiture de police passe, vous toussez.'),
              say('gabriel', 'Je… tousse ?'),
              say('sofia', 'Fort.'),
            ],
          },
          { plan: ['large', -1], time: 3, mood: 'tension', do: { gabriel: { to: [7.4, -1.8], face: 90 }, sofia: { aim: true, face: 'hamid' } } },
          { plan: ['gros', 'gabriel'], time: 4.2, press: { key: 'char:t', label: 'Tousser, une voiture de police passe !', window: 3.2 } },
          { when: 'hit', say: [say('sofia', 'Bien joué.')], plan: ['gros', 'gabriel'] },
          { when: 'miss', say: [say('sofia', 'Gabriel ! Tu dormais ?')], plan: ['gros', 'gabriel'] },
          { say: [say('off', '(La voiture passe sans ralentir.)')], plan: ['large', -1], do: { sofia: { aim: false, to: [6.6, -1.0] } } },
          {
            say: [
              say('sofia', 'Fini. Deux minutes, comme promis. Votre part.'),
              say('gabriel', 'Quatre-vingts euros.'),
              say('sofia', 'Je n’ai jamais dit que c’était lucratif.'),
            ],
            plan: ['large', 1],
          },
          { say: [say('off', '(Hamid reprend les deux bouteilles posées sur le comptoir et les remet en rayon, lentement.)')], plan: ['large', 1], do: { gabriel: { to: [8.1, -1.6] }, sofia: { to: [8.7, -1.9] } } },
        ],
        end: { at: [7.4, -1.8], face: 90 },
      },
    },
    {
      kind: 'scene',
      scene: {
        stage: 'colombes',
        mood: 'calme',
        cast: { gabriel: { at: [0.4, 0.2], face: 'sofia' }, sofia: { at: [1.8, 0.1], face: 'gabriel' } },
        cars: [{ kind: 'berline', paint: '#6d7176', a: -4 }],
        beats: [
          { plan: ['large', 1], time: 2 },
          {
            say: [
              say('sofia', 'Tu vas où, maintenant ?'),
              say('gabriel', 'Chez moi. Boire, je crois.'),
              say('sofia', 'Et demain ? Le bureau ?'),
              say('off', '(Gabriel ne répond pas. Elle note un numéro sur un papier.)'),
              say('sofia', 'Je n’ai pas besoin d’un associé. J’ai besoin de quelqu’un qui conduit proprement, qui ne pose pas trop de questions, et qui a une tête de monsieur tranquille. La police ne regarde jamais les messieurs tranquilles.'),
              say('gabriel', 'Une tête de monsieur tranquille.'),
              say('sofia', 'Tu m’as aidée. Je n’oublie jamais ceux qui m’aident.'),
            ],
          },
          { plan: ['large', -1], time: 4.5, do: { sofia: { to: [9, 0.6], face: 90 } } },
          { say: [say('gabriel', 'Une tête de monsieur tranquille…')], plan: ['gros', 'gabriel'] },
          { plan: ['gros', 'gabriel'], time: 2.4, title: ['Fin du prologue', 'À suivre'] },
        ],
        end: { at: [0.4, -1], face: 180 },
      },
    },
  ],
};

export const CHAPTERS: readonly Chapter[] = [PROLOGUE];
