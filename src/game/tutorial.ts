import Phaser from 'phaser';
import {
  DEPTH,
  FONT,
  TUTORIAL_BEAM_Y,
  TUTORIAL_HOLD_DUMMY_HP,
  TUTORIAL_ROLL_BEAM_Y,
  TUTORIAL_ROLLS,
  TUTORIAL_SHOT_INTERVAL,
  TUTORIAL_SHOT_SPEED,
  TUTORIAL_TASK_WIDTH,
} from './constants';
import type { Enemy } from './enemies';
import { sfx } from './sfx';
import { actionIcon } from './touch';
import { makeTexture } from './textures';
import { viewHeight, viewWidth } from './view';

/** Что сценарию обучения нужно от игровой сцены. */
export interface TutorialHost {
  scene: Phaser.Scene;
  playerX(): number;
  playerY(): number;
  spawnDummy(x: number, y: number, hp?: number): Enemy;
  removeDummy(e: Enemy): void;
  fireShot(x: number, y: number, angle: number, speed: number): void;
  skip(): void;
  /** Шаг выполнен — для метрик. */
  stepDone(step: StepId, index: number): void;
}

export type StepId = 'shoot' | 'aim' | 'roll' | 'crouch' | 'rollBeam' | 'exit';

type Step = { id: StepId; text: string };

/** Сначала мышь — её игрок пробует сам; потом пробел, который сам целится в ближайшего врага. */
const DESKTOP_STEPS: Step[] = [
  { id: 'aim', text: 'Наведи курсор на мишень и нажми ЛКМ' },
  { id: 'shoot', text: 'Зажми ПРОБЕЛ для автострельбы' },
  { id: 'roll', text: 'Нажимай SHIFT для переката' },
  { id: 'crouch', text: 'Зажми Ctrl, C или ПКМ и ползи вверх под бревном' },
  { id: 'rollBeam', text: 'Беги вверх к бревну и нажми SHIFT' },
  { id: 'exit', text: 'Иди вверх к флагу' },
];

/** На телефоне лук стреляет сам, поэтому шага с прицелом мышью нет. */
const TOUCH_STEPS: Step[] = [
  { id: 'shoot', text: 'Лук стреляет сам по мишени' },
  { id: 'roll', text: 'Нажимай «Перекат»' },
  { id: 'crouch', text: 'Зажми «Присед» и ползи\nпод бревном ↑' },
  { id: 'rollBeam', text: 'Беги вверх к бревну и жми «Перекат»' },
  { id: 'exit', text: 'Иди вверх к флагу' },
];

/** Пауза между выполненным шагом и следующей подсказкой. */
const NEXT_STEP_DELAY_MS = 900;
const TASK_HOLD_MS = 950;
const TASK_SLIDE_MS = 650;
const TASK_LEFT_SCALE = 0.82;
/** Насколько ниже бревна держим героя, пока не дошли до шага с приседом. */
const BEAM_GUARD = 70;

/** Рисуем рамку и вершину один раз для всех шагов обучения. */
function taskPlate(scene: Phaser.Scene): Phaser.GameObjects.Image {
  const w = TUTORIAL_TASK_WIDTH;
  makeTexture(scene, 'tutorialPlate', w, 114, (ctx) => {
    const rect = (inset: number, bottom: number, color: string) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(inset, inset, w - 2 * inset, bottom - inset, 18 - inset);
      ctx.fill();
    };
    rect(0, 114, '#0b2332');
    rect(3, 110, '#c17a32');
    rect(3, 107, '#ffe49a');
    rect(6, 104, '#123343');
    ctx.clip();
    ctx.fillStyle = '#ffcd5c';
    ctx.fillRect(0, 0, w, 39);
    ctx.fillStyle = '#ffe798';
    ctx.fillRect(0, 6, w, 3);

    // Снежная вершина с флагом, как на заставке.
    ctx.translate(w - 106, 0);
    const shape = (color: string, ...points: number[]) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (let i = 0; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
      ctx.fill();
    };
    shape('#e49b3f', 0,39, 27,23, 50,35, 83,19, 110,34, 110,39);
    shape('#235368', 12,39, 53,20, 67,29, 75,26, 99,39);
    shape('#123343', 53,20, 54,39, 86,39);
    shape('#fff6dc', 35,29, 53,20, 67,29, 55,26, 51,30, 48,26);
    ctx.fillStyle = '#123343';
    ctx.fillRect(52, 9, 2, 12);
    shape('#e84830', 54,9, 72,12, 54,17);
  });
  return scene.add.image(0, 0, 'tutorialPlate').setOrigin(0.5, 0);
}

/**
 * Обучение на уровне 0: задание по шагам — выстрел мышью, стрельба с зажатым пробелом,
 * перекаты под обстрелом, присед под одним бревном и перекат сквозь другое. Каждый шаг ждёт, пока игрок
 * сделает нужное действие.
 */
export class Tutorial {
  private index = -1;
  private dummy: Enemy | null = null;
  private shotTimer = 0;
  private advancing = false;
  /** Мишень уже выстрелила на шаге с перекатом — перекаты начинают засчитываться. */
  private dummyFired = false;
  private rolls = 0;
  private slideTime = 0;
  private panel: Phaser.GameObjects.Container;
  private label: Phaser.GameObjects.Text;
  private icon: Phaser.GameObjects.Image | null = null;
  private prompt: Phaser.GameObjects.Text;
  private hint: Phaser.GameObjects.Text;
  private marker: Phaser.GameObjects.Image;
  private steps: Step[];

  constructor(private host: TutorialHost, private touch: boolean) {
    this.steps = touch ? TOUCH_STEPS : DESKTOP_STEPS;
    const scene = host.scene;
    const w = TUTORIAL_TASK_WIDTH;
    const plate = taskPlate(scene);
    this.label = scene.add.text(-w / 2 + 19, 23, '', {
      fontFamily: FONT, fontSize: '19px', fontStyle: 'bold', color: '#102c39',
    }).setOrigin(0, 0.5);
    this.prompt = scene.add.text(0, 71, '', {
      fontFamily: FONT, fontSize: '24px', fontStyle: 'bold', color: '#fff6dc',
      align: 'center', wordWrap: { width: w - 24 },
    }).setOrigin(0.5);
    this.panel = scene.add.container(viewWidth(scene) / 2, 70, [plate, this.label, this.prompt])
      .setScrollFactor(0).setDepth(DEPTH.hud + 3);
    if (touch) {
      this.icon = scene.add.image(0, 71, actionIcon(scene, 'roll')).setVisible(false);
      this.panel.add(this.icon);
    }
    this.hint = scene.add.text(0, 0, touch ? 'Пропустить »' : 'Enter — пропустить обучение', {
      fontFamily: FONT, fontSize: touch ? '18px' : '15px', fontStyle: 'bold', color: '#fff3d4', stroke: '#102c39', strokeThickness: 4,
    }).setOrigin(0.5).setScrollFactor(0).setDepth(DEPTH.hud + 3).setAlpha(0.8);
    // Без клавиатуры пропуск — нажатием на подсказку.
    if (touch) this.hint.setOrigin(0, 0.5).setPadding(12, 8, 12, 8).setInteractive().on('pointerdown', () => host.skip());
    this.marker = scene.add.image(0, 0, 'ring').setTint(0xffd23f).setVisible(false).setDepth(DEPTH.pool + 1);
    scene.tweens.add({ targets: this.marker, alpha: 0.35, duration: 450, yoyo: true, repeat: -1 });
    this.next();
  }

  /** Текущий шаг — на нём игрок мог пропустить обучение. */
  get currentStep(): StepId {
    return this.step;
  }

  private get step(): StepId {
    return this.steps[Math.max(0, this.index)].id;
  }

  /** Самая верхняя точка, куда пускаем героя: за каждое бревно — только на его шаге. */
  minPlayerY(): number {
    if (this.index < this.stepIndex('crouch')) return TUTORIAL_BEAM_Y + BEAM_GUARD;
    if (this.index < this.stepIndex('rollBeam')) return TUTORIAL_ROLL_BEAM_Y + BEAM_GUARD;
    return -Infinity;
  }

  private stepIndex(id: StepId): number {
    return this.steps.findIndex((s) => s.id === id);
  }

  /**
   * На шаге с мышью мишень пробивают только стрелы, выпущенные кликом,
   * на шаге с пробелом — только без мыши, на шаге с перекатом — никакие.
   */
  canHitDummy(byMouse: boolean): boolean {
    if (this.step === 'aim') return byMouse;
    if (this.step === 'shoot') return !byMouse;
    return this.step !== 'roll';
  }

  /** На шаге с пробелом мышь не стреляет — чтобы игрок попробовал именно клавишу. */
  allowsMouseFire(): boolean {
    return this.step !== 'shoot';
  }

  onDummyKilled(e: Enemy): void {
    if (e !== this.dummy) return;
    this.dummy = null;
    if (this.step === 'shoot' || this.step === 'aim') this.complete();
  }

  /** Засчитывается любой перекат, как только мишень начала стрелять. */
  onRoll(): void {
    if (this.step !== 'roll' || !this.dummyFired || this.advancing) return;
    this.rolls += 1;
    this.showRollProgress();
    if (this.rolls >= TUTORIAL_ROLLS) this.complete();
  }

  private setPrompt(text: string, action?: 'roll' | 'crouch'): void {
    const showIcon = !!this.icon && !!action;
    const iconSpace = showIcon ? 62 : 0;
    this.prompt.setWordWrapWidth(TUTORIAL_TASK_WIDTH - 24 - iconSpace).setText(text).setX(iconSpace / 2);
    this.icon?.setVisible(showIcon);
    if (this.icon && action) {
      this.icon.setTexture(actionIcon(this.host.scene, action)).setDisplaySize(54, 54).setX(-this.prompt.width / 2 - 4);
    }
  }

  private showRollProgress(): void {
    this.setPrompt(this.steps[this.index].text, 'roll');
    this.label.setText(`ЦЕЛЬ ${this.index + 1}/${this.steps.length}   ·   Перекаты ${this.rolls}/${TUTORIAL_ROLLS}`);
  }

  update(dt: number): void {
    const scene = this.host.scene;
    const cx = viewWidth(scene) / 2;
    // Один раз в начале обучения. Пересчитываем путь при изменении размера окна.
    this.slideTime += dt * 1000;
    const progress = Phaser.Math.Clamp((this.slideTime - TASK_HOLD_MS) / TASK_SLIDE_MS, 0, 1);
    const slide = Phaser.Math.Easing.Sine.InOut(progress);
    const left = 12 + TUTORIAL_TASK_WIDTH * TASK_LEFT_SCALE / 2;
    this.panel.setX(Phaser.Math.Linear(cx, left, slide))
      .setScale(Phaser.Math.Linear(1, TASK_LEFT_SCALE, slide));
    this.hint.setPosition(this.touch ? 8 : cx, viewHeight(scene) - 46);

    // Маркер подсвечивает цель шага: мишень или бревно над героем.
    const d = this.dummy;
    const beam = this.beamY();
    if (d && !d.dead) {
      this.marker.setVisible(true).setPosition(d.x, d.y).setScale(0.5);
    } else if (beam !== null && !this.advancing) {
      this.marker.setVisible(true).setPosition(this.host.playerX(), beam).setScale(0.6);
    } else {
      this.marker.setVisible(false);
    }

    if (this.advancing) return;
    if (this.step === 'roll') this.updateShooter(dt);
    if (beam !== null && this.host.playerY() < beam - 24) this.complete();
  }

  /** Бревно, которое нужно пройти на текущем шаге, или null. */
  private beamY(): number | null {
    if (this.step === 'crouch') return TUTORIAL_BEAM_Y;
    if (this.step === 'rollBeam') return TUTORIAL_ROLL_BEAM_Y;
    return null;
  }

  /** Мишень-стрелок бьёт по герою низкими выстрелами — от них нужно перекатиться. */
  private updateShooter(dt: number): void {
    const d = this.dummy;
    if (!d || d.dead) return;
    this.shotTimer -= dt;
    if (this.shotTimer > 0) return;
    this.shotTimer = TUTORIAL_SHOT_INTERVAL;
    if (!this.dummyFired) {
      this.dummyFired = true;
      this.showRollProgress();
      this.highlight();
    }
    d.squash = 0.3;
    const angle = Math.atan2(this.host.playerY() - d.y, this.host.playerX() - d.x);
    this.host.fireShot(d.x, d.y - 10, angle, TUTORIAL_SHOT_SPEED);
  }

  private complete(): void {
    if (this.advancing) return;
    this.advancing = true;
    this.host.stepDone(this.step, this.index);
    sfx.pick();
    const autoShot = this.touch && this.step === 'shoot';
    this.setPrompt(autoShot ? '✓ Лук стреляет сам' : '✓ Получилось!');
    this.prompt.setColor('#9cffd6');
    const scene = this.host.scene;
    scene.time.delayedCall(NEXT_STEP_DELAY_MS, () => this.next());
  }

  private highlight(): void {
    this.host.scene.tweens.add({ targets: this.prompt, scale: { from: 0.85, to: 1 }, duration: 350, ease: 'Back.Out' });
  }

  private next(): void {
    this.index = Math.min(this.index + 1, this.steps.length - 1);
    this.advancing = false;
    this.label.setText(`ЦЕЛЬ ${this.index + 1}/${this.steps.length}`);
    const action = this.step === 'crouch' ? 'crouch' : this.step === 'rollBeam' ? 'roll' : undefined;
    this.setPrompt(this.steps[this.index].text, action);
    this.prompt.setColor('#fff6dc');
    this.highlight();

    const px = this.host.playerX();
    const py = this.host.playerY();
    // При мобильном зуме цель прямо над героем уходит за экран. Ставим её сбоку, ближе к центру поля.
    const targetX = px <= 480 ? px + 180 : px - 180;
    const targetY = Math.max(TUTORIAL_BEAM_Y + 45, py - 82);
    if (this.dummy && !this.dummy.dead) this.host.removeDummy(this.dummy);
    this.dummy = null;

    switch (this.step) {
      case 'shoot':
        // На телефоне лук стреляет сам — зажимать нечего, мишень обычная.
        this.dummy = this.touch ? this.host.spawnDummy(targetX, targetY) : this.host.spawnDummy(px, py - 230, TUTORIAL_HOLD_DUMMY_HP);
        break;
      case 'aim':
        // Сбоку от героя — чтобы пришлось прицелиться мышью.
        this.dummy = this.host.spawnDummy(px < 480 ? 760 : 200, py - 150);
        break;
      case 'roll':
        this.dummy = this.touch ? this.host.spawnDummy(targetX, targetY) : this.host.spawnDummy(480, Math.max(TUTORIAL_BEAM_Y + 110, py - 280));
        this.shotTimer = 1;
        this.dummyFired = false;
        this.rolls = 0;
        this.setPrompt('Дождись выстрела мишени');
        break;
      default:
        break;
    }
  }
}
