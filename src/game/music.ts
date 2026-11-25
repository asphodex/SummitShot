import * as C from './constants';
import { sfx } from './sfx';

/**
 * Процедурная музыка на WebAudio — без аудиофайлов.
 * Пять слоёв включаются по интенсивности: 0 — пэд, 1 — арпеджио, 2 — бас и хэты,
 * 3 — барабаны и мелодия; ещё слой "блеск" — на высокой серии убийств.
 * У каждого биома своя тональность, лад и последовательность аккордов; у босса — свой, минорный.
 */

export interface MusicState {
  biome: number;
  /** 0..3 — насколько напряжённо сейчас. */
  intensity: number;
  boss: boolean;
  /** Вторая фаза босса — быстрее. */
  enraged: boolean;
  /** Высокая серия убийств — верхний блестящий слой. */
  sparkle: boolean;
  /** Пауза, выбор усиления, смерть — музыка приглушена. */
  ducked: boolean;
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const DORIAN = [0, 2, 3, 5, 7, 9, 10];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const PHRYGIAN_DOM = [0, 1, 4, 5, 7, 8, 10];

/** Тональность биома: основная нота (MIDI), лад, аккорды (ступени лада) по тактам, темп. */
const KEYS = [
  { root: 60, scale: MAJOR, chords: [0, 4, 5, 3], bpm: 104 }, // Берег — светло
  { root: 62, scale: DORIAN, chords: [0, 3, 0, 6], bpm: 108 }, // Тропики
  { root: 64, scale: MINOR, chords: [0, 5, 2, 6], bpm: 112 }, // Альпы
  { root: 57, scale: PHRYGIAN_DOM, chords: [0, 1, 0, 6], bpm: 100 }, // Меса
  { root: 54, scale: MINOR, chords: [0, 5, 3, 4], bpm: 116 }, // Кальдера
];
const BOSS_CHORDS = [0, 5, 6, 0];

/** Ритмы на 16 шагов такта. */
const BASS_STEPS = [0, 6, 8, 14];
const LEAD_STEPS = [0, 3, 6, 10, 12];
const LAYERS = 5;
const LAYER_VOLUME = [0.9, 0.8, 1, 1, 0.7];

function freq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

class Music {
  private out: GainNode | null = null;
  private layers: GainNode[] = [];
  private timer: number | null = null;
  private nextTime = 0;
  private step = 0;
  private bar = 0;
  private state: MusicState = { biome: 0, intensity: 1, boss: false, enraged: false, sparkle: false, ducked: false };
  /** Слышимая интенсивность: растёт сразу, падает с задержкой. */
  private level = 1;
  private calmSince = 0;
  private muted = loadMuted();
  /** Последние применённые громкости — чтобы не дёргать автоматизацию каждый кадр. */
  private appliedKey = '';

  /** Сцена сообщает, что происходит; вызывается каждый кадр. */
  set(state: MusicState): void {
    this.state = state;
    if (!this.ensure()) return;
    const now = performance.now() / 1000;
    if (state.intensity >= this.level) {
      this.level = state.intensity;
      this.calmSince = now;
    } else if (now - this.calmSince > C.MUSIC_CALM_DELAY) {
      this.level = state.intensity;
      this.calmSince = now;
    }
    this.applyGains();
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    try {
      localStorage.setItem(C.MUSIC_MUTED_KEY, this.muted ? '1' : '0');
    } catch {
      // ignore
    }
    this.applyGains();
    return this.muted;
  }

  private ensure(): boolean {
    const audio = sfx.audio();
    if (!audio) return false;
    if (!this.out) {
      this.out = audio.ctx.createGain();
      this.out.gain.value = 0;
      this.out.connect(audio.ctx.destination);
      for (let i = 0; i < LAYERS; i++) {
        const g = audio.ctx.createGain();
        g.gain.value = 0;
        g.connect(this.out);
        this.layers.push(g);
      }
    }
    if (this.timer === null) {
      this.nextTime = audio.ctx.currentTime + 0.1;
      this.timer = window.setInterval(() => this.tick(), 25);
    }
    return true;
  }

  private applyGains(): void {
    const audio = sfx.audio();
    if (!audio || !this.out) return;
    const t = audio.ctx.currentTime;
    const s = this.state;
    const volume = this.muted ? 0 : C.MUSIC_VOLUME * (s.ducked ? C.MUSIC_DUCK : 1);
    const level = s.boss ? 3 : this.level;
    const on = [true, level >= 1, level >= 2, level >= 3, s.sparkle];
    const key = `${volume}|${on.join()}`;
    if (key === this.appliedKey) return;
    this.appliedKey = key;
    this.out.gain.setTargetAtTime(volume, t, 0.25);
    this.layers.forEach((g, i) => g.gain.setTargetAtTime(on[i] ? LAYER_VOLUME[i] : 0, t, 0.6));
  }

  private bpm(): number {
    const s = this.state;
    const base = KEYS[s.biome % KEYS.length].bpm;
    return base + (s.boss ? (s.enraged ? 16 : 10) : this.level >= 3 ? 8 : 0);
  }

  /** Планировщик: заранее расставляет ноты на ближайшие ~120 мс. */
  private tick(): void {
    const audio = sfx.audio();
    if (!audio) return;
    const now = audio.ctx.currentTime;
    // Вкладка была скрыта — не пытаемся догнать пропущенное.
    if (this.nextTime < now - 0.2) this.nextTime = now + 0.05;
    while (this.nextTime < now + 0.12) {
      if (!this.muted) this.playStep(audio.ctx, audio.noise, this.nextTime);
      this.nextTime += 60 / this.bpm() / 4;
      this.step = (this.step + 1) % 16;
      if (this.step === 0) this.bar += 1;
    }
  }

  /** Ноты аккорда текущего такта: ступень лада и две терции над ней. */
  private chord(): number[] {
    const key = KEYS[this.state.biome % KEYS.length];
    const scale = this.state.boss ? MINOR : key.scale;
    const chords = this.state.boss ? BOSS_CHORDS : key.chords;
    const degree = chords[this.bar % chords.length];
    return [0, 2, 4].map((k) => {
      const d = degree + k;
      return key.root + scale[d % 7] + 12 * Math.floor(d / 7);
    });
  }

  private playStep(ctx: AudioContext, noise: AudioBuffer, t: number): void {
    const step = this.step;
    const chord = this.chord();
    const sixteenth = 60 / this.bpm() / 4;
    const [pad, arp, groove, drums, sparkle] = this.layers;

    if (step === 0) for (const n of chord) this.note(ctx, pad, 'triangle', n - 12, t, sixteenth * 16, 0.05, 0.3);
    if (step % 2 === 0) this.note(ctx, arp, 'triangle', chord[[0, 1, 2, 1][(step / 2) % 4]] + 12, t, 0.18, 0.05, 0.005);
    if (BASS_STEPS.includes(step)) this.note(ctx, groove, 'sawtooth', chord[0] - 24, t, 0.22, 0.09, 0.005, 700);
    if (step % 4 === 2) this.hit(ctx, noise, groove, t, 0.04, 0.05, 7000);
    if (step % 4 === 0) this.kick(ctx, drums, t);
    if (step === 4 || step === 12) this.hit(ctx, noise, drums, t, 0.12, 0.1, 1800);
    if (step % 2 === 1) this.hit(ctx, noise, drums, t, 0.025, 0.03, 9000);
    if (LEAD_STEPS.includes(step)) {
      const n = chord[(this.bar + step) % 3] + 12 + (step === 12 ? 2 : 0);
      this.note(ctx, drums, 'square', n, t, 0.12, 0.022, 0.005);
    }
    if (step % 2 === 1) this.note(ctx, sparkle, 'sine', chord[step % 3] + 24, t, 0.1, 0.03, 0.002);
  }

  private note(ctx: AudioContext, out: GainNode, type: OscillatorType, midi: number, t: number,
    dur: number, vol: number, attack: number, lowpass = 0): void {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq(midi);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(vol, t + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    if (lowpass > 0) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = lowpass;
      osc.connect(f).connect(env);
    } else {
      osc.connect(env);
    }
    env.connect(out);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  /** Ударный из шума: хэт (высокий фильтр) или малый барабан (средний). */
  private hit(ctx: AudioContext, noise: AudioBuffer, out: GainNode, t: number, dur: number, vol: number, band: number): void {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = band > 5000 ? 'highpass' : 'bandpass';
    f.frequency.value = band;
    const env = ctx.createGain();
    env.gain.setValueAtTime(vol, t);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(env).connect(out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  private kick(ctx: AudioContext, out: GainNode, t: number): void {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(45, t + 0.15);
    env.gain.setValueAtTime(0.28, t);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    osc.connect(env).connect(out);
    osc.start(t);
    osc.stop(t + 0.22);
  }
}

function loadMuted(): boolean {
  try {
    return localStorage.getItem(C.MUSIC_MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

export const music = new Music();
