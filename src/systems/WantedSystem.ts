import { clamp } from '../core/math';

/** Seuils d'infraction cumulée pour 1 à 5 étoiles. */
const THRESHOLDS = [12, 32, 58, 88, 122] as const;
const MAX_HEAT = 140;

/** Indice de recherche : monte avec les infractions, retombe quand la police perd le joueur de vue. */
export class WantedSystem {
  heat = 0;
  level = 0;
  /** Progression de la fuite, de 0 à 1, quand plus aucune patrouille ne voit le joueur. */
  evasion = 0;
  /** Vrai pendant les affrontements et les fuites du récit : l'indice ne monte plus. */
  muted = false;
  private hidden = 0;
  private offence = false;

  report(amount: number): void {
    if (this.muted) return;
    this.heat = clamp(this.heat + amount, 0, MAX_HEAT);
    if (amount > 0.5) {
      this.hidden = 0;
      this.offence = true;
    }
    this.refresh();
  }

  /** Vrai une seule fois après une infraction caractérisée. */
  consumeOffence(): boolean {
    const o = this.offence;
    this.offence = false;
    return o;
  }

  setLevel(level: number): void {
    this.heat = level > 0 ? (THRESHOLDS[clamp(level, 1, 5) - 1] as number) + 4 : 0;
    this.hidden = 0;
    this.refresh();
  }

  clear(): void {
    this.setLevel(0);
    this.evasion = 0;
  }

  private refresh(): void {
    this.level = THRESHOLDS.filter((t) => this.heat >= t).length;
  }

  update(dt: number, seen: boolean): void {
    if (this.level === 0) {
      this.heat = Math.max(0, this.heat - dt * 0.8);
      this.evasion = 0;
      return;
    }
    this.hidden = seen ? 0 : this.hidden + dt;
    const needed = 9 + this.level * 2.5;
    this.evasion = clamp(this.hidden / needed, 0, 1);
    if (this.evasion >= 1) this.clear();
  }
}
