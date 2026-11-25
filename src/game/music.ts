import * as C from './constants';
import { sfx } from './sfx';

/**
 * Процедурная музыка на WebAudio — без аудиофайлов.
 * Сначала слышны протяжные струны, затем щипки и флейта. В бою вступают бас
 * и барабаны, а на высокой серии убийств — редкие колокольчики.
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
  { root: 60, scale: MAJOR, chords: [0, 4, 5, 3, 0, 2, 3, 4], bpm: 88 }, // Берег
  { root: 62, scale: DORIAN, chords: [0, 3, 0, 6, 2, 3, 6, 0], bpm: 100 }, // Тропики
  { root: 64, scale: MINOR, chords: [0, 5, 2, 6, 3, 0, 5, 6], bpm: 84 }, // Альпы
  { root: 57, scale: PHRYGIAN_DOM, chords: [0, 1, 0, 6, 3, 1, 6, 0], bpm: 94 }, // Меса
  { root: 54, scale: MINOR, chords: [0, 5, 3, 4, 0, 2, 6, 4], bpm: 106 }, // Кальдера
];
const BOSS_CHORDS = [0, 0, 5, 6, 0, 3, 5, 4];

/** Ступени от корня аккорда на каждую восьмую. При -1 предыдущая нота затухает сама. */
const PICKING = [
  [0, 4, 2, -1, 7, -1, 4, 2],
  [0, -1, 4, 2, -1, 4, 2, -1],
  [0, 2, 4, -1, 2, 7, -1, 4],
  [0, -1, 2, 4, -1, -1, 2, -1],
];
/** Фраза флейты по тактам. У ноты указаны шаг, ступень от корня аккорда и длина в шестнадцатых. */
const FLUTE = [
  [[4, 2, 4], [8, 4, 6], [14, 5, 2]],
  [[0, 2, 8], [10, 0, 4]],
  [[2, 0, 3], [5, 1, 3], [8, 2, 7]],
  [],
  [[0, 4, 6], [6, 5, 2], [8, 7, 7]],
  [[0, 4, 5], [6, 2, 7]],
  [[2, 4, 4], [6, 3, 2], [8, 2, 6]],
  [[0, 0, 9]],
];
const STRING_MIDI = 55;
const BAR_STEPS = 16;
// Струнный фон, мелодия, бас, ударные, колокольчики.
const LAYER_VOLUME = [0.72, 0.62, 0.82, 0.82, 0.5];

function freq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Один щипок на весь саундтрек. Верхние обертоны струны затухают быстрее основного тона. */
function makeString(ctx: AudioContext): AudioBuffer {
  const rate = 24000;
  const buffer = ctx.createBuffer(1, rate * 2, rate);
  const data = buffer.getChannelData(0);
  const partials = [0.62, 0.31, 0.15, 0.04, -0.07, -0.08, -0.04, 0.02];
  partials.forEach((amplitude, i) => {
    const harmonic = i + 1;
    const angle = 2 * Math.PI * freq(STRING_MIDI) * harmonic / rate;
    const damping = Math.exp(-(3.6 + i * i * 0.65) / rate);
    for (let j = 0; j < data.length; j++) {
      data[j] += amplitude * Math.sin(angle * j);
      amplitude *= damping;
    }
  });
  return buffer;
}

class Music {
  private out: GainNode | null = null;
  private pluckBuffer: AudioBuffer | null = null;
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
      this.pluckBuffer = makeString(audio.ctx);
      for (let i = 0; i < LAYER_VOLUME.length; i++) {
        const g = audio.ctx.createGain();
        g.gain.value = 0;
        g.connect(this.out);
        this.layers.push(g);
      }
      // Тихие отражения мелодии по сторонам. Общая громкость и пауза действуют и на них.
      const reflections = audio.ctx.createChannelMerger(2);
      for (const [channel, seconds] of [0.18, 0.27].entries()) {
        const delay = audio.ctx.createDelay();
        delay.delayTime.value = seconds;
        const send = audio.ctx.createGain();
        send.gain.value = 0.16;
        this.layers[1].connect(delay).connect(send).connect(reflections, 0, channel);
      }
      reflections.connect(this.out);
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
      this.step = (this.step + 1) % BAR_STEPS;
      if (this.step === 0) this.bar += 1;
    }
  }

  private playStep(ctx: AudioContext, noise: AudioBuffer, t: number): void {
    const { biome, boss, enraged, sparkle } = this.state;
    const key = KEYS[biome % KEYS.length];
    const scale = boss ? MINOR : key.scale;
    const chords = boss ? BOSS_CHORDS : key.chords;
    const degree = chords[this.bar % chords.length];
    const pitch = (offset: number) => {
      const d = degree + offset;
      return key.root + scale[d % scale.length] + 12 * Math.floor(d / scale.length);
    };
    // Держим бас и аккомпанемент близко к тонике при смене аккорда.
    const octave = degree >= 4 ? -12 : 0;
    const root = pitch(0) + octave;
    const step = this.step;
    const unit = 60 / this.bpm() / 4;
    const [strings, melody, bass, drums, bells] = this.layers;
    const level = boss ? 3 : this.level;

    if (step === 0) {
      for (const interval of [0, 2, 4]) {
        this.note(ctx, strings, 'strings', pitch(interval) + octave - 12, t, unit * BAR_STEPS + 0.4, 0.036);
      }
    }

    if (level >= 1) {
      const phrase = this.bar % FLUTE.length;
      const repeat = Math.floor(this.bar / FLUTE.length) % 2;
      if (step % 2 === 0) {
        const pattern = PICKING[(this.bar + biome + repeat) % PICKING.length];
        const interval = pattern[step / 2];
        if (interval >= 0) this.pluck(ctx, melody, pitch(interval) + octave, t, step === 0 ? 0.13 : 0.09);
      }
      // На повторе флейта пропускает первые четыре такта, оставляя место струнам.
      if (repeat === 0 || phrase >= 4 || boss) {
        for (const [start, offset, length] of FLUTE[phrase]) {
          if (step !== start) continue;
          const n = pitch(offset) - (boss ? 12 : 0);
          this.note(ctx, melody, 'flute', n, t, length * unit + 0.08, 0.068);
          this.air(ctx, noise, melody, t, 0.24, 0.032, freq(n) * 2.5);
        }
      }
    }

    if (level >= 2 && (step === 0 || step === 10)) {
      this.pluck(ctx, bass, root - 12, t, step === 0 ? 0.16 : 0.1);
      this.drum(ctx, noise, bass, t, 82, step === 0 ? 0.17 : 0.11);
    }
    if (level >= 3) {
      if (step === 4 || step === 12) this.drum(ctx, noise, drums, t, 146, 0.12);
      if (step === 7 || (step === 14 && (this.bar % 2 === 1 || enraged))) {
        this.drum(ctx, noise, drums, t, 112, 0.085);
      }
      if (boss && (step === 6 || (enraged && step % 4 === 2))) {
        this.pluck(ctx, drums, root, t, 0.11);
      }
    }
    if (sparkle && (step === 2 || step === 11)) {
      const n = pitch(step === 2 ? 4 : 2) + 12;
      this.note(ctx, bells, 'bell', n, t, 0.85, 0.04);
      this.note(ctx, bells, 'bell', n + 12.1, t, 0.32, 0.012);
    }
  }

  private pluck(ctx: AudioContext, out: GainNode, midi: number, t: number, volume: number): void {
    if (!this.pluckBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.pluckBuffer;
    src.playbackRate.value = freq(midi) / freq(STRING_MIDI);
    const gain = ctx.createGain();
    gain.gain.value = volume * (0.9 + Math.random() * 0.2);
    src.connect(gain).connect(out);
    src.start(t + Math.random() * 0.009);
  }

  private note(ctx: AudioContext, out: GainNode, instrument: 'strings' | 'flute' | 'bell',
    midi: number, t: number, dur: number, vol: number): void {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    const attack = instrument === 'strings' ? 0.36 : instrument === 'flute' ? 0.08 : 0.006;
    osc.type = instrument === 'strings' ? 'triangle' : 'sine';
    osc.frequency.value = freq(midi);
    if (instrument === 'flute') {
      // На выдохе высота чуть поднимается, на длинных нотах появляется вибрато.
      osc.detune.setValueAtTime(-24, t);
      osc.detune.linearRampToValueAtTime(0, t + attack);
      for (let dt = 0.25; dt < dur; dt += 0.2) {
        osc.detune.linearRampToValueAtTime(7, t + dt);
        osc.detune.linearRampToValueAtTime(-7, t + dt + 0.1);
      }
    }
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(vol, t + attack);
    if (instrument !== 'bell') env.gain.linearRampToValueAtTime(vol * 0.75, t + dur * 0.65);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(env).connect(out);
    osc.start(t);
    osc.stop(t + dur);
  }

  private air(ctx: AudioContext, noise: AudioBuffer, out: GainNode, t: number, dur: number, vol: number, band: number): void {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = band;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(vol, t + dur * 0.1);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(env).connect(out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur);
  }

  /** Удар ладонью по коже и затухающий резонанс барабана. */
  private drum(ctx: AudioContext, noise: AudioBuffer, out: GainNode, t: number, hz: number, vol: number): void {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.frequency.setValueAtTime(hz * 1.65, t);
    osc.frequency.exponentialRampToValueAtTime(hz, t + 0.045);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(vol, t + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
    osc.connect(env).connect(out);
    osc.start(t);
    osc.stop(t + 0.42);
    this.air(ctx, noise, out, t, 0.1, vol * 0.85, hz * 9);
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
