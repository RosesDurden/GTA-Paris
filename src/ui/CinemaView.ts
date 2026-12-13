/** Habillage des cinématiques : bandes noires, sous-titres, cartons et fondus. */
export class CinemaView {
  private readonly root = document.createElement('div');
  private readonly speaker: HTMLElement;
  private readonly text: HTMLElement;
  private readonly card: HTMLElement;
  private readonly veil: HTMLElement;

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
      <div class="passer"><kbd>Espace</kbd> suite <kbd>Entrée</kbd> passer</div>`;
    const find = (s: string): HTMLElement => this.root.querySelector(s) as HTMLElement;
    this.speaker = find('.sous-titre strong');
    this.text = find('.sous-titre p');
    this.card = find('.carton');
    this.veil = find('.noir');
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

  title(card: [string, string] | null): void {
    this.card.classList.toggle('visible', card !== null);
    if (!card) return;
    (this.card.firstElementChild as HTMLElement).textContent = card[0];
    (this.card.lastElementChild as HTMLElement).textContent = card[1];
  }
}
