import type { CityLayout } from '../world/CityLayout';
import { Minimap } from './Minimap';
import './style.css';

const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.8l3.1 6.6 7.1.9-5.2 5 1.3 7.1L12 17.9l-6.3 3.5L7 14.3l-5.2-5 7.1-.9z"/></svg>';

const COMMANDS = `
  <div class="commandes">
    <div><kbd>Z</kbd><kbd>Q</kbd><kbd>S</kbd><kbd>D</kbd> se déplacer, conduire</div>
    <div><kbd>Clic droit</kbd> viser</div>
    <div><kbd>Clic gauche</kbd> tirer</div>
    <div><kbd>R</kbd> recharger</div>
    <div><kbd>1</kbd>…<kbd>5</kbd> ou molette : changer d’arme</div>
    <div><kbd>G</kbd> lancer une grenade</div>
    <div><kbd>A</kbd> se mettre à couvert, quitter l’abri</div>
    <div><kbd>C</kbd> s’accroupir</div>
    <div><kbd>Maj</kbd> courir</div>
    <div><kbd>Espace</kbd> sauter, roulade en visant, frein à main</div>
    <div><kbd>F</kbd> monter, descendre de voiture</div>
    <div><kbd>E</kbd> acheter chez l’armurier</div>
    <div><kbd>H</kbd> klaxonner</div>
    <div><kbd>M</kbd> couper le son</div>
    <div><kbd>Échap</kbd> pause</div>
  </div>`;

export interface TitleMenu {
  /** Titres des chapitres ; ceux au-delà de `unlocked` sont verrouillés. */
  chapters: readonly string[];
  unlocked: number;
  /** Chapitre de la partie sauvegardée, ou null. */
  saved: string | null;
  onContinue(): void;
  onChapter(k: number): void;
  onFree(): void;
}

export interface PauseMenu {
  onResume(): void;
  /** Reprise au point de passage, pendant l'histoire. */
  onRetry: (() => void) | null;
  onQuit(): void;
}

interface Choice {
  label: string;
  run(): void;
  second?: boolean;
  disabled?: boolean;
}

export interface HudState {
  money: number;
  stars: number;
  evading: boolean;
  health: number;
  status: string;
  detail: string;
  street: string;
  speed: number | null;
  prompt: { key: string; text: string } | null;
  armor: number;
  weapon: { magazine: number | null; reserve: number; grenades: number; reloading: boolean } | null;
  /** Réticule : ouverture en pixels, ou null pour le masquer. */
  reticle: { gap: number; hot: boolean; blocked: boolean } | null;
  bubbles: readonly { x: number; y: number; text: string }[];
  arrest: number;
  objective: { text: string; time: number | null } | null;
  /** Manque du héros (0 à 100), ou null hors de l'histoire. */
  craving: number | null;
}

function query<T extends Element>(root: ParentNode, selector: string): T {
  const e = root.querySelector<T>(selector);
  if (!e) throw new Error(`Élément d'interface manquant : ${selector}`);
  return e;
}

/** Interface en surimpression et écrans d'accueil et de pause. */
export class Hud {
  readonly minimap: Minimap;
  private readonly root = document.createElement('div');
  private readonly screen = document.createElement('div');
  private readonly veil = document.createElement('div');
  private readonly cache = new Map<string, string>();
  private readonly stars: SVGElement[];
  private readonly arcs: { element: HTMLElement; time: number; angle: number }[];
  private readonly bubbles: HTMLElement[];
  private pain = 0;
  private markTimer = 0;
  private arcCursor = 0;
  private announceTimer = 0;
  private toastTimer = 0;

  constructor(container: HTMLElement, layout: CityLayout) {
    this.minimap = new Minimap(layout);
    this.root.className = 'hud';
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="douleur"></div>
      <div class="voile-manque"></div>
      <div class="directions"><i></i><i></i><i></i><i></i></div>
      <div class="bulles">${'<p></p>'.repeat(4)}</div>
      <div class="viseur"><i></i><i></i><i></i><i></i><b></b><em></em></div>
      <div class="etat">
        <div class="argent plaque"></div>
        <div class="etoiles" role="img">${STAR.repeat(5)}</div>
        <div class="jauge sante"><i></i></div>
        <div class="jauge gilet"><i></i></div>
        <div class="jauge manque" title="Manque"><i></i><small>Manque</small></div>
        <div class="statut"><strong></strong><span></span></div>
      </div>
      <div class="carte"><div class="rue plaque"></div></div>
      <div class="compteur"><b></b><span>km/h</span></div>
      <div class="munitions"><b></b><span></span><small></small></div>
      <div class="objectif plaque"><span></span><b></b></div>
      <div class="annonce" role="status"><h2></h2><p></p></div>
      <div class="aide">
        <div class="interpellation">Interpellation en cours, filez !<div class="jauge"><i></i></div></div>
        <div class="avis" role="status"></div>
        <div class="invite"></div>
      </div>`;
    query(this.root, '.carte').prepend(this.minimap.element);
    this.arcs = [...this.root.querySelectorAll<HTMLElement>('.directions i')].map((element) => ({ element, time: 0, angle: 0 }));
    this.bubbles = [...this.root.querySelectorAll<HTMLElement>('.bulles p')];
    this.stars = [...this.root.querySelectorAll<SVGElement>('.etoiles svg')];

    this.screen.className = 'ecran';
    this.veil.className = 'voile';
    container.append(this.root, this.veil, this.screen);
  }

  private set(selector: string, value: string, apply: (e: HTMLElement, v: string) => void): void {
    if (this.cache.get(selector) === value) return;
    this.cache.set(selector, value);
    apply(query<HTMLElement>(this.root, selector), value);
  }

  private text(selector: string, value: string): void {
    this.set(selector, value, (e, v) => (e.textContent = v));
  }

  private show(selector: string, visible: boolean): void {
    if (this.cache.get(`?${selector}`) === String(visible)) return;
    this.cache.set(`?${selector}`, String(visible));
    query<HTMLElement>(this.root, selector).style.display = visible ? '' : 'none';
  }

  private bar(selector: string, value: number): void {
    this.set(selector, value.toFixed(2), (e, v) => (e.style.transform = `scaleX(${v})`));
  }

  update(dt: number, s: HudState): void {
    this.text('.argent', `${s.money.toLocaleString('fr-FR')} €`);
    const key = `${s.stars}${s.evading}`;
    this.set('.etoiles', key, (e) => {
      e.setAttribute('aria-label', `Indice de recherche : ${s.stars} sur 5`);
      e.classList.toggle('fuite', s.evading);
      this.stars.forEach((star, k) => star.classList.toggle('active', k < s.stars));
    });
    this.bar('.sante i', s.health / 100);
    this.show('.gilet', s.armor > 0.5);
    this.bar('.gilet i', s.armor / 100);
    this.show('.manque', s.craving !== null);
    if (s.craving !== null) {
      this.bar('.manque i', s.craving / 100);
      this.set('.manque', String(s.craving > 70), (e, v) => e.classList.toggle('fort', v === 'true'));
      this.set('.voile-manque', (Math.max(0, s.craving - 45) / 55).toFixed(2), (e, v) => (e.style.opacity = v));
    } else this.set('.voile-manque', '0.00', (e, v) => (e.style.opacity = v));
    this.combat(dt, s);
    this.set('.sante', String(s.health < 35), (e, v) => e.classList.toggle('faible', v === 'true'));
    this.text('.statut strong', s.status);
    this.text('.statut span', s.detail);
    this.text('.rue', s.street);
    this.show('.compteur', s.speed !== null);
    if (s.speed !== null) this.text('.compteur b', String(Math.round(Math.abs(s.speed) * 3.6)));
    this.show('.objectif', s.objective !== null);
    if (s.objective) {
      const t = Math.max(0, Math.ceil(s.objective.time ?? 99));
      this.text('.objectif span', s.objective.text);
      this.show('.objectif b', s.objective.time !== null);
      this.text('.objectif b', `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`);
      this.set('.objectif', String(t <= 10), (e, v) => e.classList.toggle('urgent', v === 'true'));
    }
    this.show('.interpellation', s.arrest > 0.05);
    this.bar('.interpellation i', s.arrest);
    this.show('.invite', s.prompt !== null);
    if (s.prompt) this.set('.invite', `<kbd>${s.prompt.key}</kbd> ${s.prompt.text}`, (e, v) => (e.innerHTML = v));
    this.toastTimer -= dt;
    this.show('.avis', this.toastTimer > 0);
    this.announceTimer -= dt;
    this.set('.annonce', String(this.announceTimer > 0), (e, v) => e.classList.toggle('visible', v === 'true'));
  }

  private combat(dt: number, s: HudState): void {
    this.show('.munitions', s.weapon !== null);
    this.root.classList.toggle('volant', s.speed !== null);
    if (s.weapon) {
      const { magazine, reserve, grenades, reloading } = s.weapon;
      this.text('.munitions b', magazine === null ? '' : reloading ? '…' : String(magazine));
      this.text('.munitions span', magazine === null ? '' : String(reserve));
      this.text('.munitions small', `${grenades} grenade${grenades > 1 ? 's' : ''}`);
      this.set('.munitions', String(magazine !== null && magazine <= 3 && !reloading), (e, v) => e.classList.toggle('vide', v === 'true'));
    }
    this.show('.viseur', s.reticle !== null);
    if (s.reticle) {
      this.set('.viseur', `${s.reticle.gap.toFixed(1)}|${s.reticle.hot}|${s.reticle.blocked}`, (e) => {
        e.style.setProperty('--jeu', `${s.reticle?.gap ?? 8}px`);
        e.classList.toggle('cible', s.reticle?.hot ?? false);
        e.classList.toggle('masque', s.reticle?.blocked ?? false);
      });
    }
    this.markTimer -= dt;
    this.show('.viseur em', this.markTimer > 0);
    this.pain = Math.max(0, this.pain - dt * 1.5);
    const wounded = Math.max(0, 1 - s.health / 45) * 0.75;
    this.set('.douleur', Math.min(1, this.pain + wounded).toFixed(2), (e, v) => (e.style.opacity = v));
    for (const a of this.arcs) {
      a.time = Math.max(0, a.time - dt);
      a.element.style.opacity = String(Math.min(1, a.time * 1.6));
    }
    this.bubbles.forEach((e, k) => {
      const b = s.bubbles[k];
      e.style.display = b ? '' : 'none';
      if (!b) return;
      if (e.textContent !== b.text) e.textContent = b.text;
      e.style.transform = `translate(-50%, -100%) translate(${b.x.toFixed(1)}px, ${b.y.toFixed(1)}px)`;
    });
  }

  /** Dégât reçu : `angle` est la direction de l'attaquant par rapport au regard (0 devant, sens horaire). */
  hurt(angle: number, amount: number): void {
    this.pain = Math.min(0.9, this.pain + 0.16 + amount * 0.02);
    const a = this.arcs[this.arcCursor++ % this.arcs.length];
    if (!a) return;
    a.time = 1.1;
    a.element.style.transform = `rotate(${angle}rad)`;
  }

  mark(kind: 'touche' | 'tete' | 'fatal'): void {
    this.markTimer = kind === 'fatal' ? 0.32 : 0.14;
    this.set('.viseur em', kind, (e, v) => (e.className = v));
  }

  toast(text: string): void {
    this.text('.avis', text);
    this.toastTimer = 3.2;
  }

  announce(title: string, detail: string, duration = 4): void {
    this.text('.annonce h2', title);
    this.text('.annonce p', detail);
    this.announceTimer = duration;
  }

  set fade(on: boolean) {
    this.veil.classList.toggle('visible', on);
  }

  /** Masque l'interface pendant les cinématiques. */
  set hidden(on: boolean) {
    this.root.classList.toggle('cache', on);
  }

  showTitle(menu: TitleMenu): void {
    const main: Choice[] = menu.saved
      ? [
          { label: `Continuer : ${menu.saved}`, run: () => menu.onContinue() },
          { label: 'Nouvelle partie', run: () => menu.onChapter(0), second: true },
        ]
      : [{ label: 'Commencer l’histoire', run: () => menu.onChapter(0) }];
    main.push({ label: 'Ville libre', run: () => menu.onFree(), second: true });
    this.openScreen(
      `<div class="enseigne plaque"><small>Paris, fin d’après-midi</small><h1>Zinc &amp; Bitume</h1></div>
       <p class="accroche">Onze ans de bureau, un flacon dans la poche et une rencontre qui change tout. Suivez Gabriel dans l’histoire, ou parcourez la ville à votre guise.</p>
       <div class="menu"></div>
       <div class="chapitres"></div>
       <details><summary>Commandes</summary>${COMMANDS}</details>`,
      main,
      menu.chapters.map((label, k) => ({ label, run: () => menu.onChapter(k), disabled: k > menu.unlocked })),
    );
  }

  showPause(menu: PauseMenu): void {
    const choices: Choice[] = [{ label: 'Reprendre', run: () => menu.onResume() }];
    if (menu.onRetry) choices.push({ label: 'Revenir au point de passage', run: menu.onRetry, second: true });
    choices.push({ label: 'Menu principal', run: () => menu.onQuit(), second: true });
    this.openScreen(`<div class="enseigne plaque"><h1>Pause</h1></div><div class="menu"></div>${COMMANDS}`, choices);
  }

  showError(message: string): void {
    this.screen.hidden = false;
    this.screen.innerHTML = '<div class="enseigne plaque"><h1>Zinc &amp; Bitume</h1></div><p class="accroche"></p>';
    query(this.screen, '.accroche').textContent = message;
  }

  private openScreen(html: string, choices: readonly Choice[], chapters: readonly Choice[] = []): void {
    this.screen.hidden = false;
    this.screen.innerHTML = html;
    const add = (into: string, c: Choice): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = c.label;
      b.classList.toggle('second', c.second ?? false);
      b.disabled = c.disabled ?? false;
      b.addEventListener('click', () => {
        this.screen.hidden = true;
        this.root.hidden = false;
        c.run();
      });
      query(this.screen, into).append(b);
      return b;
    };
    for (const c of chapters) add('.chapitres', c);
    choices.map((c) => add('.menu', c))[0]?.focus();
  }
}
