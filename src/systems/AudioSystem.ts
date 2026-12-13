import { clamp } from '../core/math';
import type { GunId } from '../entities/Weapons';

/** Timbre de chaque arme : coupure du souffle, durée, niveau et coup grave. */
const SHOTS: Record<GunId, { cut: number; length: number; level: number; thump: number }> = {
  pistolet: { cut: 3200, length: 0.17, level: 0.5, thump: 150 },
  mitraillette: { cut: 2600, length: 0.11, level: 0.38, thump: 170 },
  pompe: { cut: 1700, length: 0.36, level: 0.8, thump: 85 },
  carabine: { cut: 2900, length: 0.2, level: 0.58, thump: 115 },
};

/** Petite valse en la mineur, écrite pour le jeu : [note MIDI, durée en temps]. */
const WALTZ: readonly [number, number][] = [
  [76, 2], [74, 1], [72, 2], [71, 1], [69, 3], [64, 2], [69, 1],
  [71, 2], [72, 1], [74, 2], [72, 1], [71, 3], [68, 3],
  [77, 2], [76, 1], [74, 2], [72, 1], [74, 3], [69, 2], [72, 1],
  [71, 1], [72, 1], [71, 1], [68, 2], [71, 1], [69, 3], [69, 3],
];
/** Basse et accord de chaque mesure. */
const CHORDS: readonly [number, number, number][] = [
  [45, 60, 64], [45, 60, 64], [45, 60, 64], [45, 60, 64], [40, 59, 62], [40, 59, 62], [40, 59, 62], [40, 59, 62],
  [38, 62, 65], [38, 62, 65], [38, 62, 65], [38, 60, 65], [40, 59, 62], [40, 59, 62], [45, 60, 64], [45, 60, 64],
];

/** Couleur musicale d'une scène ou d'une mission. */
export type Mood = 'calme' | 'tension' | 'triste' | 'triomphe' | 'action';

/** Durée d'un temps, accords tenus (notes MIDI, basse en tête) et caractère, par ambiance. */
const SCORES: Record<Mood, { beat: number; pulse: boolean; arpeggio: boolean; chords: readonly (readonly number[])[] }> = {
  calme: { beat: 0.62, pulse: false, arpeggio: true, chords: [[45, 60, 64, 69], [41, 57, 60, 65], [48, 60, 64, 67], [43, 59, 62, 67]] },
  tension: { beat: 0.55, pulse: true, arpeggio: false, chords: [[38, 57, 62, 65], [38, 58, 62, 65], [38, 56, 62, 65], [37, 57, 61, 64]] },
  triste: { beat: 0.8, pulse: false, arpeggio: true, chords: [[38, 57, 62, 65], [34, 58, 62, 65], [43, 55, 58, 62], [33, 57, 61, 64]] },
  triomphe: { beat: 0.48, pulse: true, arpeggio: true, chords: [[48, 60, 64, 67], [43, 59, 62, 67], [45, 60, 64, 69], [41, 60, 65, 69]] },
  action: { beat: 0.25, pulse: true, arpeggio: false, chords: [[33, 45, 52, 57], [33, 45, 52, 57], [29, 45, 53, 57], [31, 47, 50, 55]] },
};

interface Voice {
  gain: GainNode;
}

/** Tous les sons sont synthétisés avec la Web Audio API : aucun fichier audio. */
export class AudioSystem {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private engine!: Voice & { oscillators: OscillatorNode[]; filter: BiquadFilterNode; rumble: GainNode };
  private hornVoice!: Voice;
  private npcHorn!: Voice;
  private siren!: Voice & { tone: OscillatorNode[]; filter: BiquadFilterNode };
  private skid!: Voice;
  private wind!: Voice & { filter: BiquadFilterNode };
  private muted = false;
  private gear = 1;
  private rpm = 0;
  private lastCrash = 0;
  private lastShot = 0;
  private lastPing = 0;
  private music!: GainNode;
  private musicLevel = 0;
  private score!: GainNode;
  private mood: Mood | null = null;
  private bar = 0;
  private nextBar = 0;

  /** À appeler depuis un clic : les navigateurs bloquent l'audio avant tout geste de l'utilisateur. */
  start(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = (this.ctx = new AudioContext());
    const limiter = ctx.createDynamicsCompressor();
    limiter.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.6;
    this.master.connect(limiter);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let k = 0; k < data.length; k++) data[k] = Math.random() * 2 - 1;

    this.buildEngine(ctx);
    this.hornVoice = this.buildHorn(ctx, [415, 523]);
    this.npcHorn = this.buildHorn(ctx, [370, 466]);
    this.buildSiren(ctx);
    this.skid = { gain: this.noiseLoop(ctx, 'bandpass', 1500, 2.5).gain };
    this.wind = this.noiseLoop(ctx, 'lowpass', 500, 0.5);
    this.buildAmbience(ctx);
    this.buildMusic(ctx);
    this.score = this.voice(ctx);
    this.score.gain.value = 1;
    this.conduct();
  }

  /** Accordéon des rues, joué en boucle et audible seulement près des musiciens. */
  private buildMusic(ctx: AudioContext): void {
    this.music = this.voice(ctx);
    const reed = ctx.createBiquadFilter();
    reed.type = 'lowpass';
    reed.frequency.value = 2400;
    reed.connect(this.music);
    const beat = 0.36;
    const note = (midi: number, at: number, duration: number, level: number): void => {
      // Deux anches légèrement désaccordées donnent le vibrato musette.
      for (const detune of [-9, 9]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = 440 * 2 ** ((midi - 69) / 12);
        o.detune.value = detune;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, at);
        g.gain.linearRampToValueAtTime(level, at + 0.03);
        g.gain.setValueAtTime(level, at + duration * 0.8);
        g.gain.linearRampToValueAtTime(0, at + duration);
        o.connect(g).connect(reed);
        o.start(at);
        o.stop(at + duration + 0.02);
      }
    };
    let next = 0;
    let bar = 0;
    const melody: { beat: number; midi: number; length: number }[] = [];
    let cursor = 0;
    for (const [midi, length] of WALTZ) {
      melody.push({ beat: cursor, midi, length });
      cursor += length;
    }
    const loop = (): void => {
      if (ctx.state === 'running') {
        if (next < ctx.currentTime) next = ctx.currentTime + 0.05;
        while (next < ctx.currentTime + 0.9) {
          if (this.musicLevel > 0.01) {
            const [bass, low, high] = CHORDS[bar % CHORDS.length] as [number, number, number];
            note(bass, next, beat * 0.8, 0.16);
            for (const k of [1, 2]) for (const m of [low, high]) note(m, next + k * beat, beat * 0.45, 0.07);
            for (const n of melody) if (Math.floor(n.beat / 3) === bar % CHORDS.length) note(n.midi, next + (n.beat % 3) * beat, n.length * beat * 0.95, 0.15);
          }
          bar++;
          next += beat * 3;
        }
      }
      setTimeout(loop, 300);
    };
    loop();
  }

  /** Change la musique de scène ; null l'arrête. */
  setMood(mood: Mood | null): void {
    if (mood === this.mood) return;
    this.mood = mood;
    this.bar = 0;
    const { ctx } = this;
    if (!ctx) return;
    // L'ancienne musique s'éteint pendant que la nouvelle entre sur sa propre voie.
    this.score.gain.setTargetAtTime(0, ctx.currentTime, 0.35);
    this.score = this.voice(ctx);
    this.score.gain.value = 1;
    this.nextBar = ctx.currentTime + 0.25;
  }

  /** Programme les mesures à venir de la musique de scène. */
  private conduct(): void {
    const { ctx, mood } = this;
    if (ctx?.state === 'running' && mood) {
      const { beat, pulse, arpeggio, chords } = SCORES[mood];
      if (this.nextBar < ctx.currentTime) this.nextBar = ctx.currentTime + 0.05;
      while (this.nextBar < ctx.currentTime + 0.8) {
        const t = this.nextBar;
        const action = mood === 'action';
        const [bass = 45, ...upper] = chords[(action ? this.bar >> 1 : this.bar) % chords.length] ?? [];
        const length = beat * 4;
        if (!action) for (const m of upper) this.tone(m, t, length * 1.1, 0.035, 'triangle', 0.35);
        this.tone(bass, t, length, 0.07, 'sine', 0.05);
        if (arpeggio) [0, 1, 2, 1].forEach((k, n) => this.tone((upper[k] ?? 60) + 12, t + n * beat, beat * 1.8, 0.03, 'sine', 0.01));
        if (action) {
          for (let k = 0; k < 4; k++) this.tone(bass, t + k * beat, beat * 0.7, 0.06, 'sawtooth', 0.01);
          if (this.bar % 2 === 0) for (const m of upper) this.tone(m, t, beat * 0.9, 0.018, 'sawtooth', 0.01);
        }
        if (pulse) for (const n of [0, 2]) this.tone(mood === 'tension' ? 26 : 31, t + n * beat, 0.2, 0.16, 'sine', 0.005);
        this.bar++;
        this.nextBar += length;
      }
    }
    setTimeout(() => this.conduct(), 250);
  }

  private tone(midi: number, at: number, duration: number, level: number, type: OscillatorType, attack: number): void {
    const { ctx } = this;
    if (!ctx) return;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = 440 * 2 ** ((midi - 69) / 12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(level, at + attack);
    g.gain.setTargetAtTime(0, at + Math.max(attack, duration * 0.6), duration * 0.16);
    o.connect(g).connect(this.score);
    o.start(at);
    o.stop(at + duration * 1.6);
  }

  /** Syllabe d'une voix synthétique, pour accompagner les sous-titres. */
  babble(pitch: number): void {
    const { ctx } = this;
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    const f = pitch * (0.9 + Math.random() * 0.25);
    o.frequency.setValueAtTime(f, t);
    o.frequency.linearRampToValueAtTime(f * (0.9 + Math.random() * 0.16), t + 0.09);
    const formant = ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.frequency.value = 450 + Math.random() * 1100;
    formant.Q.value = 3;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.11, t + 0.02);
    g.gain.linearRampToValueAtTime(0, t + 0.1);
    o.connect(formant).connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.12);
  }

  private voice(ctx: AudioContext): GainNode {
    const g = ctx.createGain();
    g.gain.value = 0;
    g.connect(this.master);
    return g;
  }

  private noiseLoop(ctx: AudioContext, type: BiquadFilterType, frequency: number, q: number): Voice & { filter: BiquadFilterNode } {
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const gain = this.voice(ctx);
    src.connect(filter).connect(gain);
    src.start();
    return { gain, filter };
  }

  private buildEngine(ctx: AudioContext): void {
    const gain = this.voice(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 400;
    filter.Q.value = 1.2;
    filter.connect(gain);
    const oscillators = (
      [
        ['sawtooth', 0.5],
        ['square', 0.22],
        ['triangle', 0.6],
      ] as const
    ).map(([type, level]) => {
      const o = ctx.createOscillator();
      o.type = type;
      const g = ctx.createGain();
      g.gain.value = level;
      o.connect(g).connect(filter);
      o.start();
      return o;
    });
    // Souffle d'échappement modulé par le régime.
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 180;
    const rumble = ctx.createGain();
    rumble.gain.value = 0.25;
    src.connect(band).connect(rumble).connect(gain);
    src.start();
    this.engine = { gain, filter, oscillators, rumble };
  }

  /** Avertisseur à deux notes simultanées. */
  private buildHorn(ctx: AudioContext, notes: number[]): Voice {
    const gain = this.voice(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1100;
    filter.Q.value = 0.6;
    filter.connect(gain);
    for (const f of notes) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.connect(filter);
      o.start();
    }
    return { gain };
  }

  /** Deux-tons : alternance de deux notes fixes. */
  private buildSiren(ctx: AudioContext): void {
    const gain = this.voice(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 2200;
    filter.connect(gain);
    const tone = [1, 2].map((harmonic) => {
      const o = ctx.createOscillator();
      o.type = harmonic === 1 ? 'square' : 'triangle';
      o.frequency.value = 435 * harmonic;
      const g = ctx.createGain();
      g.gain.value = harmonic === 1 ? 0.5 : 0.35;
      o.connect(g).connect(filter);
      o.start();
      return o;
    });
    this.siren = { gain, tone, filter };
  }

  /** Rumeur de la ville : circulation lointaine, klaxons épars, moineaux. */
  private buildAmbience(ctx: AudioContext): void {
    const bed = this.noiseLoop(ctx, 'lowpass', 240, 0.4);
    bed.gain.gain.value = 0.16;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const depth = ctx.createGain();
    depth.gain.value = 0.05;
    lfo.connect(depth).connect(bed.gain.gain);
    lfo.start();
    const loop = (): void => {
      if (ctx.state === 'running') {
        if (Math.random() < 0.05) {
          // Cloches d'une église voisine.
          for (let k = 0; k < 5; k++) for (const [f, l] of [[392, 0.03], [588, 0.016], [940, 0.009]] as const) this.beep(f, 2.4, l, 'sine', k * 1.35);
        } else if (Math.random() < 0.3) this.beep(330 + Math.random() * 120, 0.25, 0.012, 'sawtooth');
        else for (let k = 0; k < 2 + Math.random() * 4; k++) this.chirp(k * 0.13);
      }
      setTimeout(loop, 2500 + Math.random() * 5500);
    };
    setTimeout(loop, 2000);
  }

  private chirp(delay: number): void {
    const { ctx } = this;
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const f = 3400 + Math.random() * 1200;
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 1.35, t + 0.04);
    o.frequency.exponentialRampToValueAtTime(f * 0.9, t + 0.09);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.018, t + 0.02);
    g.gain.linearRampToValueAtTime(0, t + 0.1);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.12);
  }

  private beep(frequency: number, duration: number, level: number, type: OscillatorType, delay = 0): void {
    const { ctx } = this;
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = frequency;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + duration + 0.02);
  }

  private burst(frequency: number, duration: number, level: number, type: BiquadFilterType = 'lowpass'): void {
    const { ctx } = this;
    if (!ctx) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(frequency, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(60, frequency * 0.25), t + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    src.connect(filter).connect(g).connect(this.master);
    src.start(t, Math.random() * 2);
    src.stop(t + duration);
  }

  crash(speed: number, distance: number): void {
    const { ctx } = this;
    if (!ctx || ctx.currentTime - this.lastCrash < 0.09) return;
    const level = clamp(speed / 16, 0.05, 1) * clamp(1 - distance / 70, 0, 1);
    if (level < 0.03) return;
    this.lastCrash = ctx.currentTime;
    this.burst(900 + speed * 90, 0.25 + speed * 0.015, level * 0.9);
    if (speed > 6) this.burst(4200, 0.4, level * 0.25, 'highpass');
    this.beep(70 + Math.random() * 25, 0.2, level * 0.5, 'triangle');
  }

  /** Niveau perçu à une distance donnée, ou 0 si inaudible. */
  private near(distance: number, reach: number): number {
    return clamp(1 - distance / reach, 0, 1) ** 1.7;
  }

  gunshot(weapon: GunId, distance: number): void {
    const { ctx } = this;
    const level = this.near(distance, 170) * SHOTS[weapon].level;
    if (!ctx || level < 0.015) return;
    // Les tirs lointains se superposent : on en limite le nombre.
    if (distance > 6 && ctx.currentTime - this.lastShot < 0.028) return;
    this.lastShot = ctx.currentTime;
    const s = SHOTS[weapon];
    const muffle = 1 - 0.75 * clamp(distance / 110, 0, 1);
    this.burst(s.cut * muffle * (0.92 + Math.random() * 0.16), s.length * (1 + distance / 90), level);
    this.burst(Math.max(260, s.cut * 0.28), s.length * 2.6, level * 0.32);
    this.drop(s.thump, s.length * 0.9, level * 0.75);
    if (distance < 14) this.burst(5200, 0.03, level * 0.35, 'highpass');
  }

  /** Coup grave dont la hauteur chute. */
  private drop(frequency: number, duration: number, level: number): void {
    const { ctx } = this;
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(frequency, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(28, frequency * 0.3), t + duration);
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + duration + 0.02);
  }

  explosion(distance: number): void {
    const level = this.near(distance, 260);
    if (level < 0.02) return;
    this.burst(900, 1.5, level * 1.1);
    this.burst(220, 2.4, level * 0.9);
    this.drop(95, 0.9, level);
  }

  reload(distance = 0): void {
    const level = this.near(distance, 22) * 0.2;
    if (level < 0.01) return;
    this.beep(1500, 0.03, level, 'square');
    this.beep(900, 0.04, level, 'square', 0.22);
    this.beep(2100, 0.03, level, 'square', 0.5);
  }

  dry(): void {
    this.beep(1900, 0.025, 0.09, 'square');
  }

  whizz(): void {
    this.burst(6500, 0.09, 0.16, 'bandpass');
  }

  ricochet(distance: number, metal: boolean): void {
    const { ctx } = this;
    const level = this.near(distance, 48);
    if (!ctx || level < 0.04 || ctx.currentTime - this.lastPing < 0.05) return;
    this.lastPing = ctx.currentTime;
    if (metal) this.beep(1300 + Math.random() * 900, 0.09, level * 0.1, 'triangle');
    this.burst(metal ? 3000 : 1500, 0.06, level * 0.16);
  }

  swing(): void {
    this.burst(1100, 0.14, 0.1, 'bandpass');
  }

  thud(distance: number): void {
    const level = this.near(distance, 30);
    this.burst(420, 0.12, level * 0.5);
    this.drop(120, 0.12, level * 0.4);
  }

  /** Confirmation discrète d'un tir au but. */
  tick(kind: 'touche' | 'tete' | 'fatal'): void {
    this.beep(kind === 'touche' ? 1250 : kind === 'tete' ? 1750 : 820, 0.05, 0.07, 'triangle');
    if (kind === 'fatal') this.beep(540, 0.09, 0.08, 'triangle', 0.05);
  }

  pickup(): void {
    this.beep(740, 0.09, 0.1, 'triangle');
    this.beep(1110, 0.12, 0.1, 'triangle', 0.07);
  }

  flutter(distance: number): void {
    const { ctx } = this;
    const level = this.near(distance, 40);
    if (!ctx || level < 0.03) return;
    for (let k = 0; k < 9; k++) setTimeout(() => this.burst(1500, 0.045, level * 0.14, 'bandpass'), k * 62);
  }

  step(running: boolean): void {
    this.burst(running ? 900 : 650, 0.07, running ? 0.12 : 0.06);
  }

  door(): void {
    this.burst(500, 0.12, 0.4);
    this.beep(95, 0.12, 0.25, 'triangle');
  }

  chime(kind: 'etape' | 'gagne' | 'perdu'): void {
    const notes = kind === 'etape' ? [660, 880] : kind === 'gagne' ? [523, 659, 784, 1047] : [392, 330, 262];
    notes.forEach((f, k) => this.beep(f, 0.35, 0.16, 'triangle', k * 0.11));
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.6, this.ctx.currentTime, 0.05);
    return this.muted;
  }

  pause(): void {
    void this.ctx?.suspend();
  }

  update(state: {
    driving: boolean;
    speed: number;
    throttle: number;
    topSpeed: number;
    horn: boolean;
    skid: number;
    sirenDistance: number;
    npcHornDistance: number;
    musicDistance: number;
    dt: number;
  }): void {
    const { ctx } = this;
    if (!ctx) return;
    const t = ctx.currentTime;
    const set = (p: AudioParam, v: number, tau = 0.05): void => void p.setTargetAtTime(v, t, tau);

    // Boîte de vitesses simulée : le régime retombe à chaque rapport.
    const v = Math.abs(state.speed);
    const ratios = [0, 9, 17, 26, 37, state.topSpeed + 8];
    if (v > (ratios[this.gear] as number) && this.gear < 5) this.gear++;
    else if (this.gear > 1 && v < (ratios[this.gear - 1] as number) * 0.78) this.gear--;
    const lo = (ratios[this.gear - 1] as number) * 0.55;
    const target = 0.16 + 0.84 * clamp((v - lo) / ((ratios[this.gear] as number) - lo), 0, 1);
    this.rpm += (Math.max(target, state.throttle > 0 ? 0.28 : 0.14) - this.rpm) * Math.min(1, state.dt * 9);
    const base = 34 + this.rpm * 118;
    const [saw, square, sub] = this.engine.oscillators;
    if (saw && square && sub) {
      set(saw.frequency, base);
      set(square.frequency, base * 1.505);
      set(sub.frequency, base * 0.5);
    }
    set(this.engine.filter.frequency, 220 + this.rpm * 1100 + Math.max(0, state.throttle) * 700);
    set(this.engine.gain.gain, state.driving ? 0.13 + 0.12 * Math.max(0, state.throttle) + this.rpm * 0.06 : 0, 0.08);
    set(this.engine.rumble.gain, 0.25 + this.rpm * 0.5);

    set(this.wind.gain.gain, state.driving ? clamp(v / 45, 0, 1) * 0.22 : 0);
    set(this.wind.filter.frequency, 300 + v * 28);
    set(this.hornVoice.gain.gain, state.horn ? 0.2 : 0, 0.012);
    set(this.npcHorn.gain.gain, 0.16 * clamp(1 - state.npcHornDistance / 60, 0, 1) ** 2, 0.015);
    set(this.skid.gain.gain, state.skid * 0.22, 0.04);

    this.musicLevel = this.near(state.musicDistance, 46);
    set(this.music.gain, this.musicLevel * 0.42, 0.25);

    // « Pin-pon » : 435 Hz puis 580 Hz, une demi-seconde chacun.
    const near = clamp(1 - state.sirenDistance / 170, 0, 1);
    const note = t % 1.1 < 0.55 ? 435 : 580;
    this.siren.tone.forEach((o, k) => set(o.frequency, note * (k + 1), 0.006));
    set(this.siren.gain.gain, near * near * 0.17, 0.1);
    set(this.siren.filter.frequency, 500 + near * 2600);
  }
}
