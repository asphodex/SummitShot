import Phaser from 'phaser';
import * as C from './constants';
import { sfx } from './sfx';
import { TUNING } from './tuning';
import { viewHeight, viewWidth } from './view';

/** 0 — затишье, 1 — предупреждение, 2 — волна. Идут по кругу 0 → 1 → 2 → 0. */
export type ChasePhase = 0 | 1 | 2;

/** Что случилось за кадр — на это реагирует сцена. */
export type ChaseEvent = 'warn' | 'surge' | 'calm' | null;

interface ChaseStyle {
  /** Название стихии — в баннере и подсказках. */
  name: string;
  /** Профиль стихии в config.jsonc (chase.hazards.<hazard>). */
  hazard: keyof typeof TUNING.chase.hazards;
  fill: number;
  deep: number;
  edge: number;
}

/** Стихия каждого биома. Во втором сезоне id биомов с приставкой "dusk-". */
const STYLES: Record<string, ChaseStyle> = {
  shore: { name: 'Прилив', hazard: 'tide', fill: 0x3f8fd8, deep: 0x1f4f98, edge: 0xe8f6ff },
  tropics: { name: 'Наводнение', hazard: 'flood', fill: 0x5a8a3a, deep: 0x2f5a2a, edge: 0xd8f0a0 },
  alpine: { name: 'Лавина', hazard: 'avalanche', fill: 0xe4ecfa, deep: 0xa8b8d8, edge: 0xffffff },
  mesa: { name: 'Песчаная буря', hazard: 'sandstorm', fill: 0xc8803f, deep: 0x8a4f2a, edge: 0xffd8a0 },
  caldera: { name: 'Лава', hazard: 'lava', fill: 0xff5a1f, deep: 0x9a2010, edge: 0xffd23f },
};

function styleFor(biomeId: string): ChaseStyle {
  return STYLES[biomeId.replace(/^dusk-/, '')] ?? STYLES.shore;
}

/** Ширина, на которую рисуется стихия (с запасом под широкие экраны). */
const DRAW_LEFT = -C.SIDE_EXTRA;
const DRAW_RIGHT = C.GAME_WIDTH + C.SIDE_EXTRA;
const WAVE_STEP = 24;

/**
 * Стихия, поднимающаяся снизу на уровне-погоне.
 * Сама только двигается и рисуется; урон, награды и утопление врагов — в GameScene.
 */
export class Chase {
  /** Верхний край стихии (мировая Y). Всё, что ниже, — в стихии. */
  y: number;
  phase: ChasePhase = 0;
  /** Серия волн подряд, которые героя не задели. */
  streak = 0;
  /** Задела ли героя текущая волна (с начала предупреждения). */
  touched = false;
  /** До первого предупреждения погоня ничем себя не выдаёт — она должна застать врасплох. */
  private revealed = false;

  private timer: number;
  private time = 0;
  private rumbleTimer = 0;
  private readonly style: ChaseStyle;
  private readonly progress: number;
  private readonly g: Phaser.GameObjects.Graphics;
  private readonly warnGlow: Phaser.GameObjects.Graphics;
  private readonly label: Phaser.GameObjects.Text;

  constructor(private scene: Phaser.Scene, biomeId: string, progress: number, startY: number) {
    this.style = styleFor(biomeId);
    this.progress = Phaser.Math.Clamp(progress, 0, 1);
    this.y = startY;
    this.timer = TUNING.chase.firstCalm;
    // Над миром, но под цифрами урона и туманом.
    this.g = scene.add.graphics().setDepth(C.DEPTH.overlay - 2);
    this.warnGlow = scene.add.graphics().setScrollFactor(0).setDepth(C.DEPTH.overlay + 3);
    this.label = scene.add.text(0, 50, '', {
      fontFamily: C.FONT, fontSize: '22px', fontStyle: 'bold', color: '#ffffff', stroke: '#1a1020', strokeThickness: 5,
    }).setOrigin(0.5, 0).setScrollFactor(0).setDepth(C.DEPTH.hud + 2);
  }

  /**
   * Шаг погони. camBottom — нижний край видимого мира: стихия не отстаёт от него
   * больше чем на chase.maxLag. ceiling — выше этой Y стихия не поднимается.
   */
  update(dt: number, camBottom: number, ceiling: number): ChaseEvent {
    this.time += dt;
    this.timer -= dt;
    const event = this.timer <= 0 ? this.nextPhase() : null;

    this.y -= this.speed() * dt;
    this.y = Math.max(ceiling, Math.min(this.y, camBottom + TUNING.chase.maxLag));

    if (this.phase === 1) {
      this.rumbleTimer -= dt;
      if (this.rumbleTimer <= 0) {
        this.rumbleTimer = 0.45;
        sfx.rumble(1 - this.timer / TUNING.chase.warnTime);
      }
    }
    return event;
  }

  private lerp(range: number[]): number {
    return Phaser.Math.Linear(range[0], range[1], this.progress);
  }

  /** Какая стихия (tide, flood…) — для метрик. */
  get hazard(): string {
    return this.style.hazard;
  }

  /** Профиль стихии: множители скорости и длительностей. */
  get profile(): (typeof TUNING.chase.hazards)[keyof typeof TUNING.chase.hazards] {
    return TUNING.chase.hazards[this.style.hazard];
  }

  private surgeTime(): number {
    return this.lerp(TUNING.chase.surgeTime) * this.profile.surgeTimeMul;
  }

  private speed(): number {
    const c = TUNING.chase;
    const h = this.profile;
    if (this.phase === 2) {
      // Волна разгоняется в начале и стихает к концу — так рывок читается лучше.
      const t = 1 - this.timer / this.surgeTime();
      return this.lerp(c.surgeSpeed) * h.speedMul * Math.min(1, 0.35 + t * 3) * (t > 0.8 ? 0.6 : 1);
    }
    return (this.phase === 1 ? c.warnSpeed : c.creepSpeed) * h.creepMul;
  }

  /** Множитель скорости бега на высоте y: у кромки вязкой стихии ноги вязнут. */
  dragAt(y: number): number {
    const suction = this.profile.suction;
    if (suction >= 1 || !this.revealed) return 1;
    const above = this.y - y;
    if (above > C.CHASE_SUCTION_RANGE || above < -40) return 1;
    return suction;
  }

  private nextPhase(): ChaseEvent {
    if (this.phase === 0) {
      this.phase = 1;
      this.revealed = true;
      this.timer = TUNING.chase.warnTime;
      this.touched = false;
      this.rumbleTimer = 0;
      return 'warn';
    }
    if (this.phase === 1) {
      this.phase = 2;
      this.timer = this.surgeTime();
      sfx.surge();
      return 'surge';
    }
    this.phase = 0;
    this.timer = this.lerp(TUNING.chase.calmTime) * this.profile.calmTimeMul;
    this.streak = this.touched ? 0 : Math.min(C.CHASE_MAX_STREAK, this.streak + 1);
    return 'calm';
  }

  /** Рисует стихию и подсказки. camBottom — нижний край видимого мира. */
  draw(camBottom: number): void {
    this.drawBody(camBottom);
    this.drawWarning(camBottom);
    this.drawLabel();
  }

  private waveAmp(): number {
    return this.phase === 2 ? 14 : this.phase === 1 ? 9 : 6;
  }

  private edgeY(x: number): number {
    const t = this.time * (this.phase === 2 ? 4.5 : 2.2);
    const amp = this.waveAmp();
    return this.y + Math.sin(x * 0.018 + t) * amp + Math.sin(x * 0.041 - t * 1.3) * amp * 0.45;
  }

  private drawBody(camBottom: number): void {
    const g = this.g;
    g.clear();
    if (this.y > camBottom + 40) return;
    const s = this.style;
    const bottom = camBottom + 60;

    const xs: number[] = [];
    for (let x = DRAW_LEFT; x <= DRAW_RIGHT; x += WAVE_STEP) xs.push(x);
    const ys = xs.map((x) => this.edgeY(x));

    // Глубина темнее у дна; сверху — основной цвет и светлая кромка.
    g.fillStyle(s.deep, 0.92);
    g.fillRect(DRAW_LEFT, this.y + 60, DRAW_RIGHT - DRAW_LEFT, Math.max(0, bottom - this.y - 60));
    g.fillStyle(s.fill, 0.9);
    this.tracePath(xs, ys, 0);
    g.lineTo(DRAW_RIGHT, this.y + 64);
    g.lineTo(DRAW_LEFT, this.y + 64);
    g.closePath();
    g.fillPath();

    const flicker = this.phase === 1 ? 0.55 + Math.sin(this.time * 18) * 0.45 : 1;
    g.lineStyle(this.phase === 2 ? 7 : 5, s.edge, 0.95 * flicker);
    this.tracePath(xs, ys, 0);
    g.strokePath();
    // Второй, бледный гребень чуть ниже — объём.
    g.lineStyle(3, s.edge, 0.35);
    this.tracePath(xs, ys, 16);
    g.strokePath();
  }

  private tracePath(xs: number[], ys: number[], dy: number): void {
    const g = this.g;
    g.beginPath();
    g.moveTo(xs[0], ys[0] + dy);
    for (let i = 1; i < xs.length; i++) g.lineTo(xs[i], ys[i] + dy);
  }

  /** Пока стихия под экраном, низ экрана светится её цветом — тем ярче, чем она ближе и опаснее. */
  private drawWarning(camBottom: number): void {
    const g = this.warnGlow;
    g.clear();
    if (!this.revealed) return;
    const below = this.y - camBottom;
    const near = Phaser.Math.Clamp(1 - below / (TUNING.chase.maxLag + 160), 0, 1);
    const pulse = this.phase === 0 ? 0.35 : 0.65 + Math.sin(this.time * (this.phase === 2 ? 14 : 9)) * 0.35;
    const alpha = near * pulse * (this.phase === 0 ? 0.35 : 0.8);
    if (alpha <= 0.01) return;
    const w = viewWidth(this.scene);
    const h = viewHeight(this.scene);
    const bands = 8;
    for (let i = 0; i < bands; i++) {
      g.fillStyle(this.style.edge === 0xffffff ? this.style.deep : this.style.fill, alpha * (1 - i / bands) * 0.5);
      g.fillRect(0, h - (i + 1) * 9, w, 9);
    }
  }

  private drawLabel(): void {
    const t = this.label;
    t.setX(viewWidth(this.scene) / 2).setVisible(this.revealed);
    if (this.phase === 1) {
      t.setText(`${this.style.name.toUpperCase()} БЛИЗКО!`).setColor('#ffd23f').setFontSize(26);
      t.setScale(1 + Math.abs(Math.sin(this.time * 9)) * 0.08).setAlpha(1);
    } else if (this.phase === 2) {
      t.setText('БЕГИ ВВЕРХ!').setColor('#ff6a5a').setFontSize(28).setScale(1.05).setAlpha(1);
    } else {
      const streak = this.streak > 0 ? `  ·  серия ×${this.streak}` : '';
      t.setText(`Затишье · ${Math.ceil(Math.max(0, this.timer))}${streak}`).setColor('#e8f6ff').setFontSize(18).setScale(1).setAlpha(0.85);
    }
  }

  /** Погоня закончилась (выход с уровня) — убираем подсказки. */
  hideHud(): void {
    this.label.setVisible(false);
    this.warnGlow.clear();
  }

  /** Кромка стихии в точке x — для эффектов. */
  surfaceAt(x: number): number {
    return this.edgeY(x);
  }

  get edgeColor(): number {
    return this.style.edge;
  }
}
