/**
 * Clavier + souris.
 * Les déplacements utilisent `event.code` (position physique de la touche) : ZQSD sur un clavier
 * AZERTY et WASD sur un clavier QWERTY fonctionnent donc sans aucun réglage.
 */
export class Input {
  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();
  private mouseX = 0;
  private mouseY = 0;
  private wheelDelta = 0;
  private readonly chars: string[] = [];
  private lockRefused = false;
  private dragging = false;
  /** Boutons de souris : gauche pour tirer, droit pour viser. */
  fire = false;
  aim = false;
  enabled = false;

  constructor(private readonly element: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.down.add(e.code);
      this.pressed.add(e.code);
      // Les touches « lettre » sont aussi lisibles par caractère, quelle que soit la disposition.
      this.pressed.add(`char:${e.key.toLowerCase()}`);
      if (e.key.length === 1) this.chars.push(e.key);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.clear());
    window.addEventListener('mousemove', (e) => {
      if (!this.enabled || (!this.locked && !this.dragging)) return;
      this.mouseX += e.movementX;
      this.mouseY += e.movementY;
    });
    element.addEventListener('mousedown', (e) => {
      if (!this.enabled) return;
      this.dragging = true;
      // Le premier clic ne fait que capturer la souris : il ne doit pas tirer par surprise.
      const captured = this.locked || this.lockRefused;
      this.requestLock();
      if (e.button === 2) this.aim = true;
      if (e.button === 0 && captured) {
        this.fire = true;
        this.pressed.add('tir');
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.fire = false;
      if (e.button === 2) this.aim = false;
      if (e.buttons === 0) this.dragging = false;
    });
    element.addEventListener('contextmenu', (e) => e.preventDefault());
    element.addEventListener('wheel', (e) => (this.wheelDelta += Math.sign(e.deltaY)), { passive: true });
  }

  get locked(): boolean {
    return document.pointerLockElement === this.element;
  }

  requestLock(): void {
    if (this.locked) return;
    // Refus possible (navigateur embarqué, délai après Échap) : la caméra reste utilisable au glisser.
    try {
      const request = this.element.requestPointerLock() as Promise<void> | undefined;
      request?.catch(() => (this.lockRefused = true));
    } catch {
      this.lockRefused = true;
    }
  }

  clear(): void {
    this.down.clear();
    this.pressed.clear();
    this.chars.length = 0;
    this.dragging = false;
    this.fire = this.aim = false;
  }

  private any(...codes: string[]): boolean {
    return codes.some((c) => this.down.has(c));
  }

  get moveX(): number {
    return (this.any('KeyD', 'ArrowRight') ? 1 : 0) - (this.any('KeyA', 'ArrowLeft') ? 1 : 0);
  }

  get moveY(): number {
    return (this.any('KeyW', 'ArrowUp') ? 1 : 0) - (this.any('KeyS', 'ArrowDown') ? 1 : 0);
  }

  get run(): boolean {
    return this.any('ShiftLeft', 'ShiftRight');
  }

  get space(): boolean {
    return this.down.has('Space');
  }

  get horn(): boolean {
    return this.down.has('KeyH');
  }

  /** Vrai une seule fois par appui. */
  consume(code: string): boolean {
    return this.pressed.delete(code);
  }

  /** Caractères tapés depuis le dernier appel (mini-jeu de frappe). */
  consumeChars(): string[] {
    return this.chars.splice(0);
  }

  consumeMouse(): { x: number; y: number; wheel: number } {
    const out = { x: this.mouseX, y: this.mouseY, wheel: this.wheelDelta };
    this.mouseX = this.mouseY = this.wheelDelta = 0;
    return out;
  }

  /** Crans de molette depuis le dernier appel, retirés du zoom (changement d'arme à pied). */
  consumeWheel(): number {
    const w = this.wheelDelta;
    this.wheelDelta = 0;
    return w;
  }
}
