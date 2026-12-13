import { Color } from 'three';
import type { Look } from '../entities/Crowd';
import { SACHA } from '../entities/Player';
import type { GunId } from '../entities/Weapons';
import type { Faction } from '../systems/FighterSystem';
import type { Role, SceneSpec } from './Cinema';

/** Récit original de « Zinc & Bitume » : personnages, lieux, scènes et objectifs. */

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

const crow = (skin: string, hat?: string): Look => dress({ skin, hair: '#1a1817', top: '#1d1b22', bottom: '#24242a', vest: '#5c2a78', scarf: '#7a3aa0', ...(hat ? { hat } : {}) });
const officer = (skin: string): Look => dress({ skin, hair: '#2a1b14', top: '#22345c', bottom: '#171d2e', hat: '#16213d' });

export const HAUTECOUR = dress({ skin: '#eac2a0', hair: '#8d8a86', top: '#b9a37c', bottom: '#2c2c30', hat: '#4a4034', coat: true, scale: 1.05, moustache: true });
export const BASILE = dress({ skin: '#c68d62', hair: '#1a1817', top: '#3b4a3c', bottom: '#4b4236', vest: '#c8641c', hat: '#8a4a1e', scale: 1.1 });

export const ROLES: Record<string, Role> = {
  sacha: { name: 'Sacha', look: SACHA, voice: 185 },
  marceau: { name: 'Marceau', look: dress({ skin: '#f1cdb0', hair: '#c9c5bd', top: '#f1efe8', bottom: '#26262b', vest: '#26262b', moustache: true }), voice: 118 },
  nour: { name: 'Nour', look: dress({ skin: '#8e5a3a', hair: '#1a1817', top: '#2f7378', bottom: '#2f7378', scarf: '#e0b040', scale: 0.97, long: true }), voice: 225 },
  victoire: { name: 'La Corneille', look: dress({ skin: '#f1cdb0', hair: '#0f0e10', top: '#131216', bottom: '#131216', scarf: '#7a3aa0', coat: true, scale: 1.01, long: true }), voice: 205 },
  basile: { name: 'Basile', look: BASILE, voice: 92 },
  hautecour: { name: 'Commissaire Hautecour', look: HAUTECOUR, voice: 104 },
  ines: { name: 'Inès', look: dress({ skin: '#e2b48f', hair: '#8a3a1c', top: '#2f5a45', bottom: '#3e4f66', coat: true, scale: 0.96, long: true }), voice: 240 },
  corbeau: { name: 'Un Corbeau', look: crow('#e2b48f', '#17161b'), voice: 130 },
  corbeau2: { name: 'Un Corbeau', look: crow('#c68d62'), voice: 150 },
  agent: { name: 'Une agente', look: officer('#c68d62'), voice: 215 },
  agent2: { name: 'Un agent', look: officer('#f1cdb0'), voice: 135 },
};

/** Plateaux : îlot (i, j), côté (0 nord, 1 est, 2 sud, 3 ouest), position le long du trottoir. */
export const STAGES: Record<string, [i: number, j: number, side: number, t: number]> = {
  zinc: [2, 2, 2, 0.45],
  garage: [5, 1, 2, 0.5],
  jardin: [3, 4, 1, 0.5],
  kiosque: [4, 0, 2, 0.5],
  canal: [2, 0, 2, 0.55],
  tour: [0, 2, 2, 0.5],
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
  | { kind: 'arme'; gun: GunId };

export interface Chapter {
  title: string;
  name: string;
  /** Plateau où se trouve le joueur au lancement. */
  start: string;
  guns: GunId[];
  steps: Step[];
}

const PROLOGUE: Chapter = {
  title: 'Prologue',
  name: 'Dernière tournée',
  start: 'zinc',
  guns: ['pistolet'],
  steps: [
    {
      kind: 'scene',
      scene: {
        stage: 'zinc',
        mood: 'calme',
        cast: {
          marceau: { at: [1.1, 1], face: 180 },
          sacha: { at: [-8, -0.2], face: 'marceau', gesture: 'sac' },
          corbeau: { at: [12, -0.8], face: -90, hide: true },
          corbeau2: { at: [13.2, 0.4], face: -90, hide: true },
        },
        beats: [
          { plan: ['ville', [-215, 95, 62], [-420, 0, 70], [-195, 45, 48], [-420, 0, 78]], time: 6, title: ['Zinc & Bitume', 'Paris, un soir d’automne'] },
          { plan: ['ville', [78, 6, 34], [-120, 0, 10], [12, 2, 12], [-120, 0, 9]], time: 5.5, title: ['Prologue', 'Dernière tournée'], do: { sacha: { to: [-0.5, 0.4] } } },
          { plan: ['large', 1], time: 2.6 },
          {
            say: [
              ['marceau', 'Tiens, la sacoche la plus rapide de Paris. Deux minutes de retard.'],
              ['sacha', 'Le boulevard est bouché. Les Corbeaux ont encore barré la rue.'],
              ['marceau', 'Ils barrent les rues, ils se servent dans les caisses. Bientôt, il ne restera qu’eux.'],
              ['marceau', 'Alors j’écris. Depuis un an, je note tout : qui paie, combien, et à qui ça remonte.'],
              ['sacha', 'Marceau… dis-moi que ce carnet n’est pas dans ton tiroir-caisse.'],
              ['marceau', 'Sous la machine à café. Personne ne regarde jamais sous la machine à café.'],
            ],
            do: { sacha: { gesture: null } },
          },
          {
            plan: ['large', -1],
            time: 2.6,
            mood: 'tension',
            do: {
              corbeau: { hide: false, at: [8, -0.6], to: [3.9, -0.5], weapon: 'pistolet' },
              corbeau2: { hide: false, at: [9, 0.8], to: [4.6, 0.8], weapon: 'mitraillette' },
              sacha: { face: 'corbeau' },
              marceau: { face: 'corbeau' },
            },
          },
          {
            say: [
              ['corbeau', 'Monsieur Marceau ! La Corneille réclame un petit carnet.'],
              ['marceau', 'On est fermés.'],
              ['corbeau', 'Alors on va ouvrir.'],
            ],
          },
          { plan: ['gros', 'corbeau'], time: 1, do: { corbeau: { aim: true }, corbeau2: { aim: true } } },
          { plan: ['large', 1], time: 1.5, do: { corbeau: { fire: true }, marceau: { kneel: true, to: [0.4, 1.8] }, sacha: { weapon: 'pistolet', aim: true } } },
        ],
        keep: ['marceau'],
        end: { at: [-1.5, 0.2], face: 90 },
      },
    },
    { kind: 'combat', text: 'Protégez Marceau', faction: 'corbeaux', at: 'zinc', waves: [3, 3], level: 0 },
    {
      kind: 'scene',
      scene: {
        stage: 'zinc',
        mood: 'triste',
        cast: { marceau: { at: [0.5, 1], face: 'sacha', kneel: true }, sacha: { at: [-0.8, 0.5], face: 'marceau' } },
        cars: [{ kind: 'sportive', paint: '#14539a', a: -3 }],
        beats: [
          { plan: ['large', 1], time: 2.2 },
          {
            say: [
              ['marceau', 'Ce n’est rien. L’épaule. J’en ai vu d’autres, en 1987, avec la machine à vapeur.'],
              ['sacha', 'Je ne te laisse pas ici.'],
              ['marceau', 'Les secours arrivent. Les Corbeaux aussi. Prends le carnet et va au garage, chez Nour.'],
              ['marceau', 'Et Sacha… ne le montre à personne qui porte une plaque.'],
              ['sacha', 'La police ? Marceau, qu’est-ce que tu as écrit là-dedans ?'],
              ['marceau', 'La vérité. C’est toujours ce qui fait courir les gens.'],
            ],
          },
        ],
        keep: ['marceau'],
        end: { at: [-2, -0.6], face: 180 },
      },
    },
    { kind: 'fuite', text: 'Prenez une voiture et rejoignez le garage de Nour', faction: 'corbeaux', to: 'garage', raiders: 2 },
    {
      kind: 'scene',
      scene: {
        stage: 'garage',
        mood: 'calme',
        cast: { nour: { at: [0.9, 0.9], face: 'sacha' }, sacha: { at: [-0.6, 0.2], face: 'nour' } },
        beats: [
          { plan: ['large', -1], time: 2.4 },
          {
            say: [
              ['nour', 'Tu conduis toujours comme si la voiture n’était pas à toi.'],
              ['sacha', 'Elle n’est pas à moi.'],
              ['nour', 'Donne ce carnet. Les Corbeaux, une colonne. La bande du Canal, une autre. Et là, une troisième : « H. »'],
              ['sacha', 'Qui est H. ?'],
              ['nour', 'Quelqu’un qui touche dix pour cent des deux côtés. Les bandes se font la guerre, et lui, il encaisse.'],
              ['sacha', 'Alors on va remonter la colonne.'],
            ],
          },
          { plan: ['ville', [205, -70, 12], [182, -110, 6], [225, -55, 40], [60, -60, 8]], time: 4, title: ['Fin du prologue', ''] },
        ],
        end: { at: [-1, -0.4], face: 180 },
      },
    },
  ],
};

const CORNEILLE: Chapter = {
  title: 'Chapitre 1',
  name: 'La Corneille',
  start: 'garage',
  guns: ['pistolet'],
  steps: [
    {
      kind: 'scene',
      scene: {
        stage: 'garage',
        cast: { nour: { at: [0.9, 0.9], face: 'sacha' }, sacha: { at: [-0.6, 0.2], face: 'nour' } },
        beats: [
          { plan: ['ville', [182, -60, 30], [182, -100, 4], [170, -84, 9], [215, -104, 2]], time: 4.5, title: ['Chapitre 1', 'La Corneille'] },
          {
            say: [
              ['nour', 'Victoire Corbin, dite la Corneille. Elle tient le jardin des Marronniers et tout ce qui l’entoure.'],
              ['sacha', 'Si quelqu’un connaît H., c’est elle.'],
              ['nour', 'Elle ne parle qu’aux gens qui lui font peur. Prends ça. Je l’ai remontée moi-même.'],
              ['sacha', 'Une mitraillette. Tu répares vraiment de tout.'],
            ],
          },
        ],
        end: { at: [-1, -0.4], face: 180 },
      },
    },
    { kind: 'arme', gun: 'mitraillette' },
    { kind: 'aller', text: 'Rejoignez le jardin des Corbeaux', to: 'jardin', car: true },
    { kind: 'combat', text: 'Chassez les Corbeaux du jardin', faction: 'corbeaux', at: [4, 4], waves: [4, 5], level: 1 },
    {
      kind: 'scene',
      scene: {
        stage: 'jardin',
        mood: 'tension',
        cast: { victoire: { at: [2.6, 0.4], face: 'sacha' }, sacha: { at: [-1.2, 0], face: 'victoire', weapon: 'mitraillette' } },
        cars: [{ kind: 'berline', paint: '#14324a', a: -6 }],
        beats: [
          { plan: ['gros', 'victoire'], time: 1.6 },
          {
            say: [
              ['victoire', 'Neuf de mes gens pour un carnet de cafetier. Il doit être passionnant.'],
              ['sacha', 'Qui est H. ?'],
              ['victoire', 'Quelqu’un qu’on ne nomme pas sur un trottoir. Vous avez dix secondes d’avance, profitez-en.'],
            ],
          },
          { plan: ['large', -1], time: 2.2, do: { victoire: { to: [14, -1], run: true }, sacha: { face: 90, aim: true } } },
        ],
        end: { at: [-3, -1], face: 180 },
      },
    },
    { kind: 'volant', text: 'La Corneille s’enfuit : prenez le volant' },
    { kind: 'poursuite', text: 'Stoppez la Corneille', paint: '#2a1238', time: 130, hits: 4, cruise: 18 },
    {
      kind: 'scene',
      scene: {
        stage: 'ici',
        mood: 'tension',
        cast: { victoire: { at: [1, 0.7], face: 'sacha', kneel: true }, sacha: { at: [-0.9, 0.1], face: 'victoire' } },
        beats: [
          { plan: ['large', 1], time: 2 },
          {
            say: [
              ['victoire', 'Vous conduisez mal, mais longtemps. Rangez ça, je vais parler.'],
              ['victoire', 'H., c’est Hautecour. Le commissaire Hautecour. C’est lui qui m’a donné ce quartier.'],
              ['sacha', 'Et il a donné le même à la bande du Canal.'],
              ['victoire', 'Pardon ?'],
              ['sacha', 'Troisième colonne. Dix pour cent de vous, dix pour cent d’eux. Il a vendu la même rue deux fois.'],
              ['victoire', 'Alors ce n’est pas à vous que j’en veux ce soir. Trouvez Basile, sur le quai. Dites-lui ce que vous venez de me dire.'],
            ],
            do: { victoire: { kneel: false } },
          },
        ],
        end: { at: [-1.5, -0.5], face: 180 },
      },
    },
  ],
};

const CANAL: Chapter = {
  title: 'Chapitre 2',
  name: 'Dix pour cent',
  start: 'tour',
  guns: ['pistolet', 'mitraillette'],
  steps: [
    { kind: 'aller', text: 'Retrouvez Basile sur le quai', to: 'quai', car: true },
    {
      kind: 'scene',
      scene: {
        stage: 'quai',
        cast: { basile: { at: [0.9, 1.2], face: 'sacha' }, sacha: { at: [-0.8, 0.3], face: 'basile' } },
        beats: [
          { plan: ['ville', [-262, 30, 16], [-430, -20, 40], [-285, -22, 4], [-420, -40, 46]], time: 5 },
          {
            say: [
              ['basile', 'La Corneille m’envoie quelqu’un. Vivant. C’est une première.'],
              ['sacha', 'Hautecour vous fait payer la même rue, à elle et à vous.'],
              ['basile', 'Jolie histoire. Il me faudrait une preuve. Les Corbeaux gardent leurs reçus dans une sacoche, au jardin d’à côté.'],
              ['sacha', 'Et si je la rapporte ?'],
              ['basile', 'Alors le Canal et vous, on est amis. Parole de Basile.'],
            ],
          },
        ],
        keep: ['basile'],
        end: { at: [-1.5, -0.6], face: 180 },
      },
    },
    { kind: 'vol', text: 'Volez la sacoche des Corbeaux', then: 'Rapportez la sacoche à Basile', faction: 'corbeaux', lair: [0, 3], to: 'quai', guards: 4, raiders: 2 },
    {
      kind: 'scene',
      scene: {
        stage: 'quai',
        mood: 'tension',
        cast: {
          basile: { at: [0.9, 1.2], face: 'sacha' },
          sacha: { at: [-0.8, 0.3], face: 'basile' },
          hautecour: { at: [9, 0.2], face: -90, hide: true },
          agent: { at: [10, -0.8], face: -90, hide: true },
          agent2: { at: [10.4, 1.2], face: -90, hide: true },
        },
        cars: [{ kind: 'sportive', paint: '#8a1f1a', a: -7 }],
        beats: [
          {
            say: [
              ['sacha', 'Vos reçus. Comparez les dates avec les vôtres.'],
              ['basile', 'Même jour. Même heure. Même rue. Vous aviez raison.'],
              ['basile', 'Je suis désolé, Sacha. Vraiment. Mais dix pour cent, c’est moins cher qu’une guerre.'],
            ],
          },
          {
            plan: ['large', -1],
            time: 2.8,
            do: {
              hautecour: { hide: false, to: [4, 0] },
              agent: { hide: false, to: [5.2, -0.9] },
              agent2: { hide: false, to: [5.4, 1.1] },
              sacha: { face: 'hautecour' },
              basile: { face: 'hautecour' },
            },
          },
          {
            say: [
              ['hautecour', 'Bonsoir. Commissaire Hautecour. Vous avez quelque chose qui m’appartient.'],
              ['sacha', 'Une colonne entière, oui.'],
              ['hautecour', 'Port d’arme, vol, trouble de l’ordre public. Choisissez, je remplirai le reste.'],
              ['sacha', 'Vous oubliez le délit de fuite.'],
            ],
          },
        ],
        end: { at: [-4.5, -1], face: -90 },
      },
    },
    { kind: 'police', text: 'Semez la police de Hautecour', level: 2 },
    {
      kind: 'scene',
      scene: {
        stage: 'ici',
        mood: 'triste',
        cast: { sacha: { at: [0, 0.6], face: 150, gesture: 'telephone' } },
        beats: [
          { plan: ['large', 1], time: 2 },
          {
            say: [
              ['sacha', 'Nour ? Basile nous a vendus. Et toute la police me cherche.'],
              ['sacha', 'Je sais. On ne bat pas un commissaire avec une mitraillette.'],
              ['sacha', 'Une journaliste ? … Inès. Devant le kiosque. J’y vais.'],
            ],
          },
          { plan: ['gros', 'sacha'], time: 1.6, do: { sacha: { gesture: null } } },
        ],
        end: { at: [0, 0], face: 180 },
      },
    },
  ],
};

const UNE: Chapter = {
  title: 'Chapitre 3',
  name: 'En une',
  start: 'zinc',
  guns: ['pistolet', 'mitraillette'],
  steps: [
    { kind: 'aller', text: 'Rencontrez Inès', to: 'kiosque', car: true },
    {
      kind: 'scene',
      scene: {
        stage: 'kiosque',
        cast: { ines: { at: [0.9, 0.9], face: 'sacha' }, sacha: { at: [-0.7, 0.3], face: 'ines' } },
        beats: [
          { plan: ['ville', [60, -190, 34], [130, -200, 2], [105, -178, 9], [135, -194, 2]], time: 4.5 },
          {
            say: [
              ['ines', 'Un carnet, des reçus. C’est bien. Un commissaire dira que c’est un faux.'],
              ['sacha', 'Que vous faut-il ?'],
              ['ines', 'Sa voix. Basile enregistre tous ses rendez-vous, il n’a confiance en personne. Les bandes sont avec lui.'],
              ['sacha', 'Au jardin du Canal, donc. Avec toute sa bande autour.'],
              ['ines', 'Je boucle à minuit. Prenez le fusil derrière le kiosque. Ne me demandez pas d’où il vient.'],
            ],
          },
        ],
        end: { at: [-1, -0.4], face: 180 },
      },
    },
    { kind: 'arme', gun: 'pompe' },
    { kind: 'aller', text: 'Rejoignez le jardin du Canal', to: 'canal', car: true },
    { kind: 'combat', text: 'Faites plier la bande du Canal', faction: 'canal', at: [2, 1], waves: [3, 4, 4], level: 1, boss: { look: BASILE, health: 220 } },
    {
      kind: 'scene',
      scene: {
        stage: 'canal',
        mood: 'tension',
        cast: { basile: { at: [0.8, 0.9], face: 'sacha', kneel: true }, sacha: { at: [-0.9, 0.2], face: 'basile', weapon: 'pompe' } },
        cars: [{ kind: 'sportive', paint: '#d0a020', a: -5 }],
        beats: [
          { plan: ['large', 1], time: 2 },
          {
            say: [
              ['basile', 'Parole de Basile… Vous savez, elle valait quelque chose, avant.'],
              ['sacha', 'Les enregistrements.'],
              ['basile', 'Poche intérieure. Il y promet le Canal à trois personnes différentes. Je suis la deuxième.'],
              ['basile', 'Mes gars ne savent pas que c’est fini. Roulez vite.'],
            ],
          },
        ],
        end: { at: [-2.5, -0.8], face: 180 },
      },
    },
    { kind: 'fuite', text: 'Rapportez les enregistrements à Inès', faction: 'canal', to: 'kiosque', raiders: 4 },
    {
      kind: 'scene',
      scene: {
        stage: 'kiosque',
        mood: 'calme',
        cast: { ines: { at: [0.9, 0.9], face: 'sacha' }, sacha: { at: [-0.7, 0.3], face: 'ines' } },
        beats: [
          {
            say: [
              ['ines', '« Vous aurez le Canal, mon cher, comme convenu. » C’est lui. C’est mot pour mot lui.'],
              ['ines', 'Une page entière. Demain matin, tout Paris le lit au comptoir.'],
            ],
          },
          { plan: ['gros', 'sacha'], time: 1.8, mood: 'tension', do: { sacha: { gesture: 'telephone' } } },
          {
            plan: ['gros', 'sacha'],
            say: [
              ['hautecour', 'J’ai rendu visite à un ami à vous, à l’hôpital. Un cafetier. Nous prenons l’air, au pied de la tour.'],
              ['hautecour', 'Le carnet contre Marceau. Et dites à la presse que je la salue.'],
            ],
          },
          { say: [['sacha', 'Lancez l’impression, Inès. Je m’occupe du reste.']], do: { sacha: { gesture: null } } },
        ],
        end: { at: [-1, -0.4], face: 180 },
      },
    },
  ],
};

const TOUR: Chapter = {
  title: 'Chapitre 4',
  name: 'La Grande-Tour',
  start: 'kiosque',
  guns: ['pistolet', 'mitraillette', 'pompe'],
  steps: [
    { kind: 'aller', text: 'Passez prendre du renfort au garage', to: 'garage', car: true },
    {
      kind: 'scene',
      scene: {
        stage: 'garage',
        mood: 'tension',
        cast: { nour: { at: [0.9, 1.9], face: 'sacha' }, sacha: { at: [-0.8, 0.3], face: 'nour' }, victoire: { at: [2.4, 0.1], face: 'sacha' } },
        beats: [
          { plan: ['large', -1], time: 4 },
          {
            say: [
              ['sacha', 'Nour, il y a la Corneille dans ton garage.'],
              ['nour', 'Elle a demandé poliment. Moi aussi, ça m’a surprise.'],
              ['victoire', 'Hautecour m’a volée. Ce soir, aucun Corbeau ne tirera sur vous. Les hommes qui restent sont à lui.'],
              ['victoire', 'Voici ma carabine. Je veux la revoir. Lui, non.'],
              ['sacha', 'Je le veux debout, au tribunal. Et Marceau derrière son comptoir.'],
            ],
            do: { sacha: { face: 'victoire' } },
          },
        ],
        keep: ['nour', 'victoire'],
        end: { at: [-1.2, -0.5], face: 180 },
      },
    },
    { kind: 'arme', gun: 'carabine' },
    { kind: 'aller', text: 'Rejoignez le jardin au pied de la tour', to: 'tour', car: true },
    {
      kind: 'scene',
      scene: {
        stage: 'tour',
        mood: 'tension',
        cast: {
          hautecour: { at: [2.4, -0.5], face: 'sacha' },
          marceau: { at: [3.3, 1.6], face: 'sacha', kneel: true },
          sacha: { at: [-1.4, 0], face: 'hautecour', weapon: 'carabine' },
        },
        beats: [
          { plan: ['ville', [-150, 4, 10], [-430, 0, 60], [-190, 2, 5], [-430, 0, 85]], time: 4.5 },
          {
            say: [
              ['hautecour', 'Le carnet, s’il vous plaît. Cette histoire a assez duré.'],
              ['marceau', 'Ne lui donne rien ! Il ne paie même pas son café !'],
              ['sacha', 'Le carnet est déjà à l’imprimerie. Avec votre voix, page deux.'],
              ['hautecour', 'Dans ce cas, il n’y a plus rien à échanger.'],
            ],
          },
          { plan: ['large', -1], time: 1.8, do: { hautecour: { to: [13, -1], run: true }, marceau: { to: [4.2, 2.2] }, sacha: { aim: true } } },
        ],
        end: { at: [-1.5, 0], face: 180 },
      },
    },
    { kind: 'combat', text: 'Repoussez les hommes de Hautecour', faction: 'milice', at: [0, 3], waves: [4, 5, 6], level: 2, boss: { health: 260 } },
    {
      kind: 'scene',
      scene: {
        stage: 'tour',
        mood: 'triomphe',
        cast: { marceau: { at: [0.8, 0.9], face: 'sacha' }, sacha: { at: [-0.8, 0.3], face: 'marceau', weapon: 'carabine' } },
        cars: [{ kind: 'sportive', paint: '#b3261e', a: -5 }],
        beats: [
          {
            say: [
              ['marceau', 'Je vais bien ! Enfin, je vais mal, mais comme d’habitude.'],
              ['marceau', 'Il file en voiture. S’il quitte la ville, il n’y aura pas de procès. Va !'],
            ],
          },
        ],
        keep: ['marceau'],
        end: { at: [-2.5, -0.9], face: 180 },
      },
    },
    { kind: 'volant', text: 'Hautecour s’enfuit : prenez le volant' },
    { kind: 'poursuite', text: 'Stoppez le commissaire Hautecour', paint: '#0b0c10', time: 150, hits: 5, cruise: 18.5 },
    {
      kind: 'scene',
      scene: {
        stage: 'ici',
        mood: 'triomphe',
        cast: {
          hautecour: { at: [0.9, 0.9], face: 'sacha', kneel: true },
          sacha: { at: [-0.9, 0.2], face: 'hautecour' },
          ines: { at: [-2.4, 1], face: 'hautecour' },
          agent: { at: [8, -0.6], face: 'hautecour' },
          agent2: { at: [9, 0.7], face: 'hautecour' },
        },
        beats: [
          { plan: ['large', 1], time: 2 },
          {
            say: [
              ['hautecour', 'Vous n’avez rien. Un carnet de bistrot et un truand bavard.'],
              ['ines', 'Édition spéciale, commissaire. Cent mille exemplaires. Vous êtes très bien, en photo.'],
            ],
            do: { hautecour: { kneel: false } },
          },
          { plan: ['large', -1], time: 2.6, do: { agent: { to: [2.4, 0] }, agent2: { to: [2.8, 1.4] } } },
          {
            say: [
              ['agent', 'Commissaire Hautecour, veuillez nous suivre.'],
              ['hautecour', 'Vous savez à qui vous parlez ?'],
              ['agent', 'Oui. C’est écrit en une.'],
            ],
          },
        ],
        end: { at: [-1.5, -0.5], face: 180 },
      },
    },
    {
      kind: 'scene',
      scene: {
        stage: 'zinc',
        mood: 'calme',
        cast: {
          marceau: { at: [0.9, 1.2], face: 'sacha', gesture: 'plateau' },
          sacha: { at: [-0.7, 0.5], face: 'marceau' },
          nour: { at: [-1.9, 1.2], face: 'marceau' },
          ines: { at: [2.2, 0.3], face: 'marceau' },
          victoire: { at: [7, -0.6], face: -90 },
        },
        beats: [
          { plan: ['ville', [-10, 4, 14], [-60, -12, 2], [-38, -3, 5], [-60, -13, 1.5]], time: 4.5, title: ['Épilogue', 'Trois semaines plus tard'] },
          {
            say: [
              ['marceau', 'Le Zinc est rouvert, et personne n’a rien payé à personne. Sauf vous : ça fera douze euros.'],
              ['nour', 'J’ai réparé ta machine à café. Il y avait un autre carnet dessous.'],
              ['sacha', 'Marceau…'],
              ['marceau', 'Des recettes ! Ce sont des recettes ! … Presque toutes.'],
            ],
          },
          { plan: ['gros', 'victoire'], time: 2.6, do: { victoire: { gesture: 'telephone', face: 'sacha' } } },
          { plan: ['ville', [-60, 10, 8], [-60, -12, 2], [-30, 60, 85], [-420, 0, 60]], time: 8, title: ['Fin', 'Zinc & Bitume'] },
        ],
        end: { at: [-1.5, -0.5], face: 180 },
      },
    },
  ],
};

export const CHAPTERS: readonly Chapter[] = [PROLOGUE, CORNEILLE, CANAL, UNE, TOUR];
