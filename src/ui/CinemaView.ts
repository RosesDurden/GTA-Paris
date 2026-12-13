/** Habillage des cinématiques : bandes noires, sous-titres, cartons et fondus. */
export class CinemaView {
  private readonly root = document.createElement('div');
  private readonly speaker: HTMLElement;
  private readonly text: HTMLElement;
  private readonly card: HTMLElement;
  private readonly veil: HTMLElement;
  private readonly typer: HTMLElement;
  private readonly prompt: HTMLElement;

  constructor(
    container: HTMLElement,
    private readonly toggleHud: (visible: boolean) => void,
  ) {
    this.root.className = 'cinema';
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="noir"></div>
      <div class="bande haut"></div>
      <div class="bande bas"><div class="sous-titre" aria-live="polite"><strong></strong><p></p></div></div>
      <div class="carton"><h2></h2><p></p></div>
      <div class="frappe" hidden><small>Tapez au clavier</small><p></p></div>
      <div class="invite" hidden></div>
      <div class="passer"><kbd>Espace</kbd> suite <kbd>Entrée</kbd> passer</div>`;
    const find = (s: string): HTMLElement => this.root.querySelector(s) as HTMLElement;
    this.speaker = find('.sous-titre strong');
    this.text = find('.sous-titre p');
    this.card = find('.carton');
    this.veil = find('.noir');
    this.typer = find('.frappe');
    this.prompt = find('.invite');
    container.append(this.root);
  }

  open(): void {
    this.root.hidden = false;
    this.black(1);
    this.toggleHud(false);
  }

  close(): void {
    this.root.hidden = true;
    this.toggleHud(true);
  }

  black(opacity: number): void {
    this.veil.style.opacity = opacity.toFixed(2);
  }

  line(speaker: string, text: string): void {
    this.speaker.textContent = speaker;
    this.text.textContent = text;
  }

  /** Mini-jeu de frappe : le texte à saisir, dont `done` caractères sont déjà tapés. */
  typing(text: string | null, done = 0): void {
    this.typer.hidden = text === null;
    if (text === null) return;
    const p = this.typer.lastElementChild as HTMLElement;
    p.replaceChildren();
    const ok = document.createElement('span');
    ok.textContent = text.slice(0, done);
    const next = document.createElement('b');
    next.textContent = text.charAt(done);
    p.append(ok, next, document.createTextNode(text.slice(done + 1)));
  }

  /** Invite d'action en bas de l'écran, avec le temps restant (0 à 1) ou `null` s'il est illimité. */
  ask(label: string | null, key = '', left: number | null = null): void {
    this.prompt.hidden = label === null;
    if (label === null) return;
    this.prompt.replaceChildren();
    const k = document.createElement('kbd');
    k.textContent = key;
    this.prompt.append(k, document.createTextNode(` ${label}`));
    if (left !== null) {
      const bar = document.createElement('i');
      bar.style.width = `${Math.round(left * 100)}%`;
      this.prompt.append(bar);
    }
  }

  title(card: [string, string] | null): void {
    this.card.classList.toggle('visible', card !== null);
    if (!card) return;
    (this.card.firstElementChild as HTMLElement).textContent = card[0];
    (this.card.lastElementChild as HTMLElement).textContent = card[1];
  }
}
