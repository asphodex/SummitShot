import Phaser from 'phaser';
import * as C from './constants';
import { Chase } from './chase';
import { LavaFlood } from './lavaflood';
import { Terrain } from './terrain';
import { abilityIcon } from './abilityIcons';
import { showChoice } from './choice';
import type { StepId } from './tutorial';
import { bossAttempt, enterRun, saveTutorialResult, setLevel, track, tutorialGroup } from './metrics';
import { bossDamageMul, bossDeflects, bossHpMul, isBossStunned, stunBoss } from './bosses';
import {
  ENEMY_DEFS,
  initialState,
  isHidden,
  isShielded,
  thinkEnemy,
  type Enemy,
  type EnemyWorld,
  type StunReason,
} from './enemies';
import { isDawn, nightness, phaseHint, phaseOf, skyColor, strengthFor, type DayPhase } from './daycycle';
import { Hud } from './hud';
import { TUNING } from './tuning';
import { isTouchDevice, openTouchEditor, TouchControls } from './touch';
import { Tutorial } from './tutorial';
import { BEAM_HALF_THICKNESS, generateLayout, type Arena, type Layout } from './level';
import { planLevel, type EnemyKind, type LevelPlan } from './season';
import { music } from './music';
import { sfx } from './sfx';
import {
  DAMAGE_FONT_CHARS,
  biomeKey,
  characterShadow,
  cliffKey,
  createBiomeTextures,
  createCommonTextures,
  createDamageFont,
  enemyTint,
  makeTexture,
  toColor,
} from './textures';
import {
  ABILITIES,
  UPGRADES,
  clearRun,
  enemyHpMultiplier,
  loadRun,
  markTutorialDone,
  newRun,
  respawnFromCheckpoint,
  rollChoices,
  saveRun,
  setCheckpoint,
  submitScore,
  loadBestScore,
  type AbilityId,
  type RunState,
} from './upgrades';
import { CANVAS_SCALE, RENDER_SCALE, setupView, viewHeight, viewWidth, computeWorldZoom } from './view';

type Mode = 'play' | 'choice' | 'exit' | 'dead' | 'pause' | 'ending';
type KeyName = 'up' | 'down' | 'left' | 'right' | 'up2' | 'down2' | 'left2' | 'right2' | 'fire' | 'roll' | 'crouch' | 'crouch2';
type Img = Phaser.GameObjects.Image;

interface Obstacle {
  x: number; y: number; r: number;
  /** Ледяная колонна: её можно разбить (картинка и тень — в parts). */
  ice?: boolean;
  parts?: Img[];
}
interface Beam { x1: number; x2: number; y: number }
interface Pool { x: number; y: number; rx: number; ry: number }

interface Arrow {
  x: number; y: number; vx: number; vy: number;
  life: number; damage: number; pierce: number; bounces: number;
  hits: Enemy[]; stuck: number; sprite: Img; shadow: Img;
  /** Выпущена кликом мыши (нужно обучению). */
  mouse: boolean;
}

interface Shot {
  x: number; y: number; vx: number; vy: number;
  high: boolean; damage: number; life: number; sprite: Img; shadow: Img;
  /** Уже засчитан как уклонение (для статистики). */
  dodged: boolean;
  /** Кто выпустил — для причины смерти в метриках. */
  cause: string;
}

interface Orb {
  x: number; y: number; vx: number; vy: number; z: number; vz: number;
  value: number; age: number; sprite: Img; shadow: Img;
}

/** Стрела-ласточка: летает сама, с инерцией. */
interface Swallow {
  x: number; y: number; vx: number; vy: number;
  sprite: Img;
  target: Enemy | null;
  /** Последний, кого ударила, — следующей выбирает другого, если есть. */
  last: Enemy | null;
  /** Сидит на орбите (точно следует за своим местом вокруг героя). */
  docked: boolean;
}

/** Как игрок играет на уровне — счётчики для метрик (тык/зажатие пробела, перекаты, присед). */
function newPlayStats() {
  return {
    shots: 0, shots_mouse: 0, shots_space: 0, space_taps: 0, space_holds: 0, space_hold_s: 0,
    hits_taken: 0, crouch_presses: 0, beams_crawled: 0, beams_rolled: 0, beams_bumped: 0,
  };
}
type PlayStats = ReturnType<typeof newPlayStats>;

interface Blast { x: number; y: number; r: number; timer: number; delay: number; ring: Img; fill: Img; power: number; cause: string }

interface Player {
  x: number; y: number; vx: number; vy: number;
  stamina: number; staminaDelay: number; invuln: number;
  fireCooldown: number; volley: number;
  burstLeft: number; burstTimer: number; burstAngle: number;
  crouch: boolean; crouchK: number;
  roll: number; rollDx: number; rollDy: number; rollHits: Set<Enemy>;
  aim: number; squash: number; walk: number; dustTimer: number;
  sprite: Img; shadow: Img; bow: Img;
  // Активная броня и пассивки.
  orbitAngle: number; swallows: Swallow[];
  // Анимация лука: угол на экране, отдача после выстрела, натяжение и стрела на тетиве.
  bowAngle: number; bowKick: number; bowDraw: number; nocked: Img;
  shieldReady: boolean; shieldTimer: number; shieldRing: Img;
  lightningTimer: number; secondWindUsed: boolean;
  /** Карабкается по скальной стене: медленно, тратит выносливость, не стреляет. */
  onWall: boolean;
  /** Прыжок с обрыва: сколько секунд осталось, откуда и куда по высоте. */
  jump: number; jumpFromY: number; jumpToY: number;
}

/** Как враг получил урон — от этого зависят эффекты. */
type HitSource = 'arrow' | 'poison' | 'other';

/** Высота, на которой летят стрелы над землёй. */
const ARROW_HEIGHT = 14;
const MOBILE_TRAIL_LIMIT = 48;
const MOBILE_SPARK_LIMIT = 64;
const MOBILE_AMBIENT_INTERVAL_FACTOR = 2;
const ORB_GRAVITY = 700;
const SHOT_LIFETIME = 6;
const EXIT_DURATION = 1.4;

/**
 * Главная сцена: один уровень восхождения. Каждый новый уровень — рестарт сцены
 * с тем же RunState (опыт, усиления и здоровье переносятся).
 */
export class GameScene extends Phaser.Scene {
  private run!: RunState;
  private plan!: LevelPlan;
  private layout!: Layout;
  private arena: Arena | null = null;
  private mode: Mode = 'play';

  private player!: Player;
  private obstacles: Obstacle[] = [];
  private beams: Beam[] = [];
  private pools: Pool[] = [];
  private enemies: Enemy[] = [];
  private arrows: Arrow[] = [];
  private shots: Shot[] = [];
  private orbs: Orb[] = [];
  private blasts: Blast[] = [];

  private boss: Enemy | null = null;
  private arenaLocked = false;
  private gate: Phaser.GameObjects.TileSprite | null = null;
  private world!: EnemyWorld;

  private keys!: Record<KeyName, Phaser.Input.Keyboard.Key>;
  private hud!: Hud;
  private dust!: Phaser.GameObjects.Particles.ParticleEmitter;
  private sparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  private chunks!: Phaser.GameObjects.Particles.ParticleEmitter;
  private hurtOverlay!: Img;
  private fog!: Img;
  private vignette!: Img;
  private arrowTrail!: Phaser.GameObjects.Particles.ParticleEmitter;

  private hitstop = 0;
  private hurtFlash = 0;
  private pickupStreak = 0;
  private pickupStreakTimer = 0;
  private pendingUpgrades = 0;
  private pendingAbility = false;
  private exitTimer = 0;
  private exitStarted = false;
  private lastShotSfx = 0;
  private lastShotByMouse = false;
  /** Клик мышью, который ещё не превратился в выстрел. */
  private mouseShotQueued = false;
  /** Сценарий обучения — только на уровне 0. */
  private tutorial: Tutorial | null = null;
  /** Сенсорное управление (только на телефонах и планшетах): джойстик, рывок, присед, автострельба. */
  private touch: TouchControls | null = null;
  /**
   * Камера интерфейса — только на телефоне: мир там увеличен, а интерфейс
   * (всё со scrollFactor 0) остаётся в прежнем масштабе, чтобы меню и баннеры помещались на экран.
   */
  private uiCam: Phaser.Cameras.Scene2D.Camera | null = null;
  private levelTime = 0;
  /** Для метрик: что было на старте уровня, кого игрок видел, от чего последний удар. */
  private levelStart = { kills: 0, rolls: 0, score: 0 };
  private seenEnemies = new Set<Enemy>();
  private levelBestCombo = 0;
  private lastHitCause = 'unknown';
  private levelEnded = false;
  private bossStuns = 0;
  private play: PlayStats = newPlayStats();
  private levelStartStats = { arrows: 0, hits: 0, dodges: 0 };
  /** Когда зажали пробел (levelTime) и был ли зажат присед — чтобы ловить нажатия и отпускания. */
  private spaceDownAt = -1;
  private crouchHeld = false;
  private bumping = false;
  private prevPlayerY = 0;
  private tutorialStepAt = 0;
  private tutorialStepPlay: PlayStats = newPlayStats();
  private tutorialStepRolls = 0;
  private tutorialTracked = false;
  /** Самая высокая точка, до которой игрок поднялся на этом уровне (в пикселях от старта). */
  private levelClimb = 0;
  /** Лазерные прицелы снайперов. */
  private aimLines!: Phaser.GameObjects.Graphics;
  /** Объекты меню паузы (null — пауза закрыта). */
  private pauseParts: Phaser.GameObjects.GameObject[] | null = null;
  /** Смена суток: текущая фаза, заливка неба и подпись в HUD. */
  private dayPhase: DayPhase = 'day';
  private shadowAngle = 0;
  private shadowLength = 1;
  private shadowAlpha = 1;
  private sky!: Phaser.GameObjects.Rectangle;
  private phaseText!: Phaser.GameObjects.Text;
  /** Враг, который сейчас "думает" — его выстрелы и взрывы получают его силу. */
  private shooter: Enemy | null = null;
  /** Когда каждый враг в последний раз получил урон от орбиты / шипов (время уровня). */
  private orbitHitAt = new Map<Enemy, number>();
  private thornsHitAt = new Map<Enemy, number>();
  /** Время уровня, когда началась битва с боссом. */
  private bossStartTime = 0;
  /** Сколько урона герой получил к началу битвы с боссом — чтобы понять, была ли победа чистой. */
  private bossStartDamage = 0;
  /** Награда за босса за мастерство (null — обычный выбор из 3). */
  private bossBonus: string | null = null;
  /** Счётчик FPS (клавиша F) — чтобы проверять производительность на своём ПК. */
  private fpsText: Phaser.GameObjects.Text | null = null;
  /** Пул всплывающих цифр урона. */
  private popPool: Phaser.GameObjects.BitmapText[] = [];
  private popActive = 0;
  /** Неподвижный декор уровня — прячем всё, что вне экрана. */
  private decor: { obj: Phaser.GameObjects.Components.Visible; y: number }[] = [];
  private lastCullY = Number.NaN;
  /** Вертолёт финальной катсцены. */
  private heli: { body: Img; rotor: Img; shadow: Img; ladder: Phaser.GameObjects.Graphics; chop: number } | null = null;
  /** Эффекты босса поверх спрайта (панцирь краба и т.п.). */
  private bossFx: Phaser.GameObjects.Graphics | null = null;
  /** Серия убийств: длина и сколько секунд осталось до обрыва. */
  private combo = 0;
  private comboTimer = 0;
  /** Сколько урона герой получил к началу уровня — для бонуса "без урона". */
  private levelStartDamage = 0;
  /** Номер ступени, на которой стоял герой (для звука шагов по лестнице). */
  private lastStair = 0;
  /** Сейчас нарисован в позе лазания. */
  private climbPose = false;
  /** Тайники уровня. */
  private caches: { x: number; y: number; sprite: Img; open: boolean }[] = [];
  /** Последняя проверка, видит ли враг героя. */
  private sightCache = new Map<Enemy, { at: number; sees: boolean }>();
  /** Когда каждый враг в последний раз наступил на шипы. */
  private spikeHitAt = new Map<Enemy, number>();
  /** Скалы, стены для карабканья и прочая местность вылазки. */
  private terrain!: Terrain;
  /** Лава на арене финального босса во второй фазе. */
  private lava: LavaFlood | null = null;
  /** Стихия уровня-погони (null — обычный уровень). */
  private chase: Chase | null = null;

  constructor() {
    super('GameScene');
  }

  init(data: { run?: RunState }): void {
    this.run = data.run ?? newRun(0);
  }

  create(): void {
    setupView(this);
    this.setupWorldZoom();
    this.resetState();
    const run = this.run;
    this.plan = planLevel(run.season, run.level, run.seed);
    this.layout = generateLayout(this.plan);
    this.arena = this.layout.arena;

    createCommonTextures(this);
    createDamageFont(this);
    createBiomeTextures(this, this.plan.biome, this.plan.biomeIndex);
    if (run.xpNeeded <= 0) run.xpNeeded = this.computeXpNeeded();
    this.levelStartDamage = run.stats.damageTaken;
    saveRun(run);

    const cam = this.cameras.main;
    this.fitCamera();
    cam.setBackgroundColor(this.plan.biome.groundDark);

    this.buildWorld();
    this.createPlayer();
    this.createEffects();
    this.createWorldApi();
    this.setupInput();
    this.touch = isTouchDevice() ? new TouchControls(this, () => this.togglePause()) : null;
    this.hud = new Hud(this, this.plan.biome.name, run.level);
    if (this.plan.isTutorial) this.startTutorial();
    if (this.plan.isChase) this.startChase();

    cam.scrollY = this.plan.length - this.worldViewH() + this.cameraDrop();
    cam.fadeIn(450, 20, 10, 30);
    this.uiCam?.fadeIn(450, 20, 10, 30);
    if (!this.plan.isTutorial) this.showBanner();
    this.trackLevelStart();
  }

  private resetState(): void {
    this.mode = 'play';
    this.obstacles = [];
    this.beams = [];
    this.pools = [];
    this.enemies = [];
    this.arrows = [];
    this.shots = [];
    this.orbs = [];
    this.blasts = [];
    this.boss = null;
    this.arenaLocked = false;
    this.gate = null;
    this.hitstop = 0;
    this.hurtFlash = 0;
    this.pickupStreak = 0;
    this.pendingUpgrades = 0;
    this.pendingAbility = false;
    this.exitTimer = 0;
    this.exitStarted = false;
    this.levelTime = 0;
    this.levelClimb = 0;
    this.seenEnemies.clear();
    this.levelBestCombo = 0;
    this.lastHitCause = 'unknown';
    this.levelEnded = false;
    this.bossStuns = 0;
    this.play = newPlayStats();
    this.spaceDownAt = -1;
    this.crouchHeld = false;
    this.bumping = false;
    this.tutorialStepAt = 0;
    this.tutorialStepPlay = newPlayStats();
    this.tutorialStepRolls = 0;
    this.tutorialTracked = false;
    this.pauseParts = null;
    this.orbitHitAt.clear();
    this.thornsHitAt.clear();
    this.bossStartTime = 0;
    this.bossStartDamage = 0;
    this.bossBonus = null;
    this.heli = null;
    this.tutorial = null;
    this.mouseShotQueued = false;
    this.shooter = null;
    this.popPool = [];
    this.fpsText = null;
    this.popActive = 0;
    this.decor = [];
    this.lastCullY = Number.NaN;
    this.endTarget = null;
    this.climbing = false;
    this.ladderLength = 0;
    this.chase = null;
    this.combo = 0;
    this.comboTimer = 0;
    this.caches = [];
    this.spikeHitAt.clear();
    this.sightCache.clear();
    this.bossFx = null;
    this.brokenPillars = [];
    this.lava = null;
  }

  /**
   * Сколько опыта нужно до следующего усиления: весь опыт врагов этого уровня
   * × levelsPerUpgrade из конфига (≈ одно усиление на 0.7 уровня, если зачищать всё).
   */
  private computeXpNeeded(): number {
    const spawnXp = this.layout.spawns.reduce((sum, s) => sum + ENEMY_DEFS[s.kind].xp, 0);
    const perLevel = Math.max(25, spawnXp + (this.plan.isBoss ? 60 : 0));
    return Math.round(perLevel * TUNING.progression.levelsPerUpgrade);
  }

  // ===========================================================================
  // Построение уровня
  // ===========================================================================

  private tiledSurface(x: number, y: number, width: number, height: number, key: string): Phaser.GameObjects.TileSprite {
    if (this.game.renderer.type !== Phaser.CANVAS) return this.add.tileSprite(x, y, width, height, key);
    // В конструкторе CanvasTexture копирует пустой холст в ImageData. Задаём настоящий
    // размер после создания, до первой отрисовки, чтобы не копировать всю карту.
    const sprite = this.add.tileSprite(x, y, 1, 1, key).setSize(width, height);
    // Phaser 4.2 возвращает холст в пул, но оставляет его временную текстуру в общем кеше.
    // Снимаем только регистрацию: сам TileSprite продолжает владеть холстом до уничтожения.
    const { displayTexture } = sprite as unknown as { displayTexture?: Phaser.Textures.CanvasTexture | null };
    if (displayTexture) this.textures.removeKey(displayTexture.key);
    return sprite;
  }

  private buildWorld(): void {
    const b = this.plan.biome;
    const L = this.plan.length;

    // На телефоне земля продолжается ниже края уровня — туда может заглянуть камера (см. cameraDrop).
    const groundH = L + (isTouchDevice() ? C.TOUCH_WORLD_BOTTOM_PAD : 0);
    this.tiledSurface(-C.SIDE_EXTRA, 0, C.GAME_WIDTH + C.SIDE_EXTRA * 2, groundH, biomeKey(b, 'ground'))
      .setOrigin(0).setDepth(C.DEPTH.ground).setTileScale(1 / RENDER_SCALE);

    for (const d of this.layout.decals) {
      this.keepDecor(this.add.image(d.x, d.y, biomeKey(b, `decal${d.variant}`)).setDepth(C.DEPTH.decal).setAlpha(0.85), d.y);
    }

    for (const p of this.layout.pools) {
      const img = this.keepDecor(this.add.image(p.x, p.y, biomeKey(b, 'pool')).setDepth(C.DEPTH.pool), p.y);
      img.setScale((p.rx * 2) / 160, (p.ry * 2) / 88);
      if (b.poolHurts) {
        this.tweens.add({ targets: img, alpha: 0.75, duration: 700 + Math.random() * 400, yoyo: true, repeat: -1 });
      }
      this.pools.push(p);
    }

    this.buildCliffs();
    this.terrain = new Terrain(this, this.layout, b);
    for (const c of this.layout.caches) {
      this.add.image(c.x + 3, c.y + 2, 'shadow').setScale(0.7, 0.5).setDepth(C.DEPTH.shadow);
      const sprite = this.add.image(c.x, c.y, 'chest').setOrigin(0.5, 0.88).setDepth(C.DEPTH.world + c.y);
      this.tweens.add({ targets: sprite, scaleY: 1.06, duration: 700, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
      this.caches.push({ x: c.x, y: c.y, sprite, open: false });
    }

    for (const o of this.layout.obstacles) {
      if (o.kind === 'ice') {
        this.addIcePillar(o.x, o.y, o.r);
        continue;
      }
      const key = o.kind === 'tree' ? biomeKey(b, 'tree') : biomeKey(b, `rock${o.variant}`);
      const img = this.keepDecor(this.add.image(o.x, o.y, key).setScale(o.scale).setDepth(C.DEPTH.world + o.y), o.y);
      img.setOrigin(0.5, o.kind === 'tree' ? 0.94 : 0.6);
      this.keepDecor(this.add.image(o.x + 4, o.y + 3, 'shadow').setScale((o.r * 2.6) / 64).setDepth(C.DEPTH.shadow), o.y);
      if (o.kind === 'tree') {
        img.setAngle(-1.2);
        this.tweens.add({ targets: img, angle: 1.2, duration: 1600 + Math.random() * 900, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
      }
      this.obstacles.push({ x: o.x, y: o.y, r: o.r });
    }

    for (const beam of this.layout.beams) this.buildBeam(beam);

    // Флаг на вершине — выход с уровня.
    const flag = this.add.image(C.GAME_WIDTH / 2, C.EXIT_Y, 'flag').setOrigin(0.5, 0.92).setDepth(C.DEPTH.world + C.EXIT_Y);
    this.tweens.add({ targets: flag, scaleX: 0.92, duration: 500, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
    this.add.image(C.GAME_WIDTH / 2, C.EXIT_Y, 'shadow').setScale(1.4, 1).setDepth(C.DEPTH.shadow);
    this.add.image(C.GAME_WIDTH / 2, C.EXIT_Y - 30, 'soft').setScale(5).setAlpha(0.35).setDepth(C.DEPTH.decal);

    for (const s of this.layout.spawns) this.createEnemy(s.kind, s.x, s.y);

    if (this.arena) this.buildArena(this.arena);

    // Атмосфера: туман сверху, виньетка, красная вспышка урона.
    this.fog = this.add.image(0, 0, 'fog').setOrigin(0)
      .setScrollFactor(0).setDepth(C.DEPTH.overlay).setTint(toColor(b.fog)).setAlpha(C.FOG_ALPHA);
    this.vignette = this.add.image(0, 0, 'vignette').setOrigin(0)
      .setScrollFactor(0).setDepth(C.DEPTH.overlay + 1);
    this.hurtOverlay = this.add.image(0, 0, 'hurt').setOrigin(0)
      .setScrollFactor(0).setDepth(C.DEPTH.overlay + 2).setAlpha(0);
    // Заливка умножается на картинку: к ночи всё темнеет и синеет, а не сереет.
    this.sky = this.add.rectangle(0, 0, 10, 10, 0xffffff, 1).setOrigin(0)
      // Выше тумана: ночью затемняется и он, иначе верх экрана выглядит засвеченным.
      .setScrollFactor(0).setDepth(C.DEPTH.overlay + 0.5).setBlendMode(Phaser.BlendModes.MULTIPLY);
    this.phaseText = this.add.text(0, 56, '', {
      fontFamily: C.FONT, fontSize: '15px', fontStyle: 'bold', color: '#ffe8c0', stroke: '#1a1020', strokeThickness: 4,
    }).setOrigin(1, 0).setScrollFactor(0).setDepth(C.DEPTH.hud + 1);
    this.fitOverlays();
    this.updateDayCycle(true);
  }

  /**
   * Смена суток по игровому времени: экран темнеет, тёплые враги слабеют, ледяные крепнут.
   * Время сохраняется между уровнями; на паузе и в меню выбора оно не идёт.
   */
  private updateDayCycle(initial = false): void {
    const elapsed = this.run.stats.time;
    const night = this.plan.isTutorial ? 0 : nightness(elapsed);
    // Один расчёт на всех: на закате и рассвете тени длинные и направлены в разные стороны.
    const horizon = Math.sin(Math.PI * night);
    this.shadowAngle = (isDawn(elapsed) ? 1 : -1) * horizon * 1.12;
    this.shadowLength = 0.34 + 0.64 * horizon - 0.1 * night;
    this.shadowAlpha = 0.47 - 0.22 * night;
    const color = skyColor(night);
    this.sky.setVisible(color !== 0xffffff);
    if (color !== this.sky.fillColor) this.sky.setFillStyle(color, 1);
    // Ночью туман редеет — светлая дымка в темноте выглядела бы засветом.
    this.fog.setAlpha(C.FOG_ALPHA * (1 - night * 0.6));

    const phase = phaseOf(night);
    if (phase === this.dayPhase && !initial) return;
    this.dayPhase = phase;
    const dawn = isDawn(elapsed);
    this.phaseText.setText(phaseHint(phase, dawn));
    if (initial) return;
    sfx.gateOpen();
  }

  private totalClimb(): number {
    if (this.plan.isTutorial) return this.run.stats.climb;
    this.levelClimb = Math.max(this.levelClimb, this.plan.length - 130 - this.player.y);
    return this.run.stats.climb + this.levelClimb;
  }

  /** Сила врага в текущей фазе суток: <1 — ослаблен, >1 — усилен. */
  private strengthOf(e: Enemy): number {
    const temp = e.kind === 'boss' ? this.plan.biome.boss.temp : ENEMY_DEFS[e.kind].temp;
    return strengthFor(temp, this.dayPhase);
  }

  private shooterStrength(): number {
    return this.shooter ? this.strengthOf(this.shooter) : 1;
  }

  /** Камера по центру поля; на широком экране видно больше скал по бокам. */
  private fitCamera(): void {
    // Без setBounds: при зуме камеры Phaser считает границы от центра, а у нас начало координат в углу.
    this.cameras.main.scrollX = this.cameraTargetX();
  }

  /** Поле уже экрана (телефон с зумом) — камера идёт за героем по горизонтали, иначе стоит по центру. */
  private cameraTargetX(): number {
    const w = this.worldViewW();
    if (w >= C.GAME_WIDTH || !this.player) return (C.GAME_WIDTH - w) / 2;
    return Phaser.Math.Clamp(this.player.x - w / 2, 0, C.GAME_WIDTH - w);
  }

  /**
   * На телефоне камера может опуститься ниже края уровня: тогда герой на старте
   * (plan.length - 130) стоит на высоте TOUCH_CAMERA_ANCHOR, а не внизу под джойстиком.
   */
  private cameraDrop(): number {
    if (!this.touch) return 0;
    return Phaser.Math.Clamp(this.worldViewH() * (1 - C.TOUCH_CAMERA_ANCHOR) - 130, 0, C.TOUCH_WORLD_BOTTOM_PAD);
  }

  /** Видимая часть мира (на телефоне меньше экрана интерфейса в worldZoom раз). */
  private worldViewW(): number {
    return viewWidth(this) / this.worldZoom;
  }

  private worldViewH(): number {
    return viewHeight(this) / this.worldZoom;
  }

  private worldZoom = 1;

  private setupWorldZoom(): void {
    this.uiCam = null;
    if (!isTouchDevice()) return;
    this.worldZoom = computeWorldZoom();
    this.cameras.main.setZoom(CANVAS_SCALE * this.worldZoom);
    this.uiCam = this.cameras.add(0, 0, this.scale.width, this.scale.height, false, 'ui').setOrigin(0, 0).setZoom(CANVAS_SCALE);
  }

  /** Каждый объект рисует одна камера: интерфейс (scrollFactor 0) — камера интерфейса, остальное — мир. */
  private assignCameras(): void {
    const ui = this.uiCam;
    if (!ui) return;
    const worldId = this.cameras.main.id;
    for (const obj of this.children.list) {
      const screenSpace = (obj as Partial<Phaser.GameObjects.Components.ScrollFactor>).scrollFactorX === 0;
      obj.cameraFilter = screenSpace ? worldId : ui.id;
    }
  }

  private fitOverlays(): void {
    const width = viewWidth(this);
    const height = viewHeight(this);
    this.fog.setDisplaySize(width, 170);
    this.vignette.setDisplaySize(width, height);
    this.hurtOverlay.setDisplaySize(width, height);
    this.sky?.setSize(width, height);
    this.phaseText?.setX(width - 16);
    this.fpsText?.setPosition(width - 16, 150);
  }

  /** Окно изменило размер: подгоняем камеру и экранные слои. */
  private onResize(): void {
    if (this.uiCam) {
      this.worldZoom = computeWorldZoom();
      this.cameras.main.setZoom(CANVAS_SCALE * this.worldZoom);
      this.uiCam.setSize(this.scale.width, this.scale.height);
    }
    this.fitCamera();
    this.fitOverlays();
    if (this.pauseParts) this.drawPause();
    this.lastCullY = Number.NaN;
  }

  private toggleFps(): void {
    if (this.fpsText) {
      this.fpsText.destroy();
      this.fpsText = null;
      return;
    }
    this.fpsText = this.add.text(viewWidth(this) - 16, 150, '', {
      fontFamily: 'monospace', fontSize: '14px', color: '#9cffd6', backgroundColor: '#1a1020', padding: { x: 6, y: 3 },
    }).setOrigin(1, 0).setScrollFactor(0).setDepth(C.DEPTH.modal + 5);
  }

  private updateFps(): void {
    if (!this.fpsText || this.game.loop.frame % 15 !== 0) return;
    const drawn = this.children.list.filter((o) => (o as Partial<Phaser.GameObjects.Components.Visible>).visible !== false).length;
    const renderer = this.game.renderer.type === Phaser.WEBGL ? 'WebGL' : 'Canvas';
    this.fpsText.setText(`${Math.round(this.game.loop.actualFps)} FPS · ${renderer} · ${drawn}/${this.children.list.length} obj`);
  }

  /** Запоминает неподвижный объект, чтобы прятать его, когда он за экраном. */
  private keepDecor<T extends Phaser.GameObjects.Components.Visible>(obj: T, y: number): T {
    this.decor.push({ obj, y });
    return obj;
  }

  private isOnScreen(y: number): boolean {
    const top = this.cameras.main.scrollY - C.CULL_MARGIN;
    return y > top && y < top + this.worldViewH() + C.CULL_MARGIN * 2;
  }

  /**
   * Отсечение: рисуем только то, что рядом с экраном. На длинных уровнях
   * так отрисовывается ~200 объектов вместо ~600. Пересчёт — только когда камера сдвинулась.
   */
  private cullDecor(): void {
    const scrollY = this.cameras.main.scrollY;
    if (Math.abs(scrollY - this.lastCullY) < 16) return;
    this.lastCullY = scrollY;
    for (const d of this.decor) d.obj.setVisible(this.isOnScreen(d.y));
  }

  private buildCliffs(): void {
    const b = this.plan.biome;
    const L = this.plan.length;
    const dark = toColor(b.cliffDark);
    this.add.rectangle(-C.SIDE_EXTRA, 0, C.SIDE_EXTRA + C.SIDE_WALL, L, dark).setOrigin(0).setDepth(C.DEPTH.decal);
    this.add.rectangle(C.GAME_WIDTH - C.SIDE_WALL, 0, C.SIDE_EXTRA + C.SIDE_WALL, L, dark).setOrigin(0).setDepth(C.DEPTH.decal);
    const rng = this.plan.rng;
    for (let y = -40; y < L + 80; y += 62) {
      for (const side of [0, 1]) {
        const x = side === 0 ? rng.between(-20, 20) : C.GAME_WIDTH - rng.between(-20, 20);
        const yy = y + rng.between(-14, 14);
        this.keepDecor(this.add.image(x, yy, cliffKey(b, yy))
          .setOrigin(0.5, 0.7)
          .setScale(rng.realInRange(0.8, 1.1))
          .setFlipX(side === 1)
          .setDepth(C.DEPTH.world + yy + 40), yy);
      }
    }
    this.buildOuterCliffs(rng);
    if (isTouchDevice()) this.buildBottomCliffs();
  }

  /**
   * Скалы ниже края уровня — только на телефоне, куда опускается камера.
   * Свой генератор случайных чисел: раскладка самого уровня не меняется.
   */
  private buildBottomCliffs(): void {
    const b = this.plan.biome;
    const L = this.plan.length;
    const pad = C.TOUCH_WORLD_BOTTOM_PAD;
    const rng = new Phaser.Math.RandomDataGenerator([`${this.run.seed}:bottom`]);
    const dark = toColor(b.cliffDark);
    this.add.rectangle(-C.SIDE_EXTRA, L, C.SIDE_EXTRA + C.SIDE_WALL, pad, dark).setOrigin(0).setDepth(C.DEPTH.decal);
    this.add.rectangle(C.GAME_WIDTH - C.SIDE_WALL, L, C.SIDE_EXTRA + C.SIDE_WALL, pad, dark).setOrigin(0).setDepth(C.DEPTH.decal);
    for (let y = L + 80; y < L + pad; y += 62) {
      for (const side of [0, 1]) {
        const x = side === 0 ? rng.between(-20, 20) : C.GAME_WIDTH - rng.between(-20, 20);
        const yy = y + rng.between(-14, 14);
        this.keepDecor(this.add.image(x, yy, cliffKey(b, yy))
          .setOrigin(0.5, 0.7)
          .setScale(rng.realInRange(0.8, 1.1))
          .setFlipX(side === 1)
          .setDepth(C.DEPTH.world + yy + 40), yy);
      }
    }
  }

  /**
   * Дальние скалы за краями поля — видны только на широких экранах.
   * Темнее и крупнее, чтобы читались как задний план, а не как препятствия.
   */
  private buildOuterCliffs(rng: Phaser.Math.RandomDataGenerator): void {
    const b = this.plan.biome;
    for (let y = -60; y < this.plan.length + 100; y += 84) {
      for (let col = 1; col * C.OUTER_CLIFF_STEP < C.SIDE_EXTRA; col++) {
        for (const side of [0, 1]) {
          const offset = col * C.OUTER_CLIFF_STEP + rng.between(-25, 25);
          const x = side === 0 ? -offset : C.GAME_WIDTH + offset;
          const yy = y + rng.between(-30, 30);
          const shade = Math.max(0x80, 0xd8 - col * 0x18);
          this.keepDecor(this.add.image(x, yy, cliffKey(b, yy))
            .setOrigin(0.5, 0.7)
            .setScale(rng.realInRange(1.1, 1.5))
            .setFlipX(rng.frac() < 0.5)
            .setTint(Phaser.Display.Color.GetColor(shade, shade, shade))
            .setDepth(C.DEPTH.world + yy + 40), yy);
        }
      }
    }
  }

  private buildBeam(beam: Beam): void {
    const width = beam.x2 - beam.x1;
    this.keepDecor(this.add.rectangle(beam.x1, beam.y + 4, width, 14, 0x000000, 0.18).setOrigin(0, 0.5).setDepth(C.DEPTH.shadow), beam.y);
    for (const x of [beam.x1 + 8, beam.x2 - 8]) {
      this.keepDecor(this.add.image(x, beam.y + 12, 'post').setOrigin(0.5, 0.9).setDepth(C.DEPTH.world + beam.y + 10), beam.y);
    }
    this.keepDecor(this.add.image(beam.x1, beam.y - 26, 'log').setOrigin(0, 0.5)
      .setDisplaySize(width, 30)
      .setDepth(C.DEPTH.world + beam.y + 30), beam.y);
    this.beams.push(beam);
  }

  private buildArena(arena: Arena): void {
    this.gate = this.tiledSurface(C.SIDE_WALL, arena.gateY, C.GAME_WIDTH - C.SIDE_WALL * 2, 76, 'stake')
      .setOrigin(0, 0.85)
      .setTileScale(1 / RENDER_SCALE)
      .setDepth(C.DEPTH.world + arena.gateY);
    this.boss = this.createBoss(arena);
    this.bossFx = this.add.graphics();
    if (this.isFinalLevel()) this.buildVolcanoCrater(arena);
  }

  /** Ледяная колонна (арена Снежного яка). grow — вырастает из земли. */
  private addIcePillar(x: number, y: number, r: number, grow = false): void {
    const img = this.add.image(x, y, 'icePillar').setOrigin(0.5, 0.88).setDepth(C.DEPTH.world + y);
    const shadow = this.add.image(x + 4, y + 3, 'shadow').setScale((r * 2.6) / 64).setDepth(C.DEPTH.shadow);
    this.obstacles.push({ x, y, r, ice: true, parts: [img, shadow] });
    if (grow) {
      img.setScale(1, 0);
      this.tweens.add({ targets: img, scaleY: 1, duration: 450, ease: 'Back.Out' });
      this.puff(x, y, 0xe8f6ff, 10);
    }
  }

  /** Разбитые колонны запоминаем, чтобы як мог вырастить их снова. */
  private brokenPillars: { x: number; y: number; r: number }[] = [];

  private breakPillar(x: number, y: number, r: number): boolean {
    const i = this.obstacles.findIndex((o) => o.ice && Math.hypot(o.x - x, o.y - y) < o.r + r);
    if (i < 0) return false;
    const [o] = this.obstacles.splice(i, 1);
    for (const part of o.parts ?? []) part.destroy();
    this.brokenPillars.push({ x: o.x, y: o.y, r: o.r });
    sfx.boom();
    sfx.frost();
    this.chunks.particleTint = 0xd8f0ff;
    this.chunks.explode(26, o.x, o.y - 40);
    this.sparks.particleTint = 0xffffff;
    this.sparks.explode(12, o.x, o.y - 50);
    return true;
  }

  private regrowPillars(): void {
    const p = this.player;
    // Колонну прямо в герое не выращиваем — она остаётся в списке разбитых.
    this.brokenPillars = this.brokenPillars.filter((s) => {
      if (Math.hypot(p.x - s.x, p.y - s.y) < s.r + 30) return true;
      this.addIcePillar(s.x, s.y, s.r, true);
      return false;
    });
  }

  private isFinalLevel(): boolean {
    return this.plan.level === C.LEVELS_PER_SEASON;
  }

  /** Финал: кратер вулкана — лавовые озёра по краям арены и дым с искрами. */
  private buildVolcanoCrater(arena: Arena): void {
    const b = this.plan.biome;
    for (const [x, y] of [[175, 330], [C.GAME_WIDTH - 175, 330]]) {
      const pool = { x, y, rx: 70, ry: 42 };
      const img = this.add.image(x, y, biomeKey(b, 'pool')).setDepth(C.DEPTH.pool).setScale(140 / 160, 84 / 88);
      if (b.poolHurts) this.tweens.add({ targets: img, alpha: 0.75, duration: 600, yoyo: true, repeat: -1 });
      this.pools.push(pool);
    }
    this.add.particles(0, 0, 'soft', {
      x: { min: C.SIDE_WALL, max: C.GAME_WIDTH - C.SIDE_WALL }, y: arena.bottom,
      lifespan: 3500, speedY: { min: -120, max: -50 }, speedX: { min: -20, max: 20 },
      scale: { start: 0.4, end: 0 }, tint: [0xffb03f, 0xff5a1f], blendMode: 'ADD',
      frequency: 50 * (isTouchDevice() ? MOBILE_AMBIENT_INTERVAL_FACTOR : 1),
    }).setDepth(C.DEPTH.overlay - 6);
  }

  // ===========================================================================
  // Создание сущностей
  // ===========================================================================

  private createPlayer(): void {
    const x = C.GAME_WIDTH / 2;
    const y = this.plan.length - 130;
    this.player = {
      x, y, vx: 0, vy: 0,
      stamina: this.run.maxStamina, staminaDelay: 0, invuln: 0,
      fireCooldown: 0, volley: 0, burstLeft: 0, burstTimer: 0, burstAngle: 0,
      crouch: false, crouchK: 0,
      roll: 0, rollDx: 0, rollDy: -1, rollHits: new Set(),
      aim: -Math.PI / 2, squash: 0, walk: 0, dustTimer: 0,
      shadow: this.add.image(x, y, characterShadow(this, 'player')).setOrigin(0.5, 0.1).setDepth(C.DEPTH.shadow),
      sprite: this.add.image(x, y, 'player').setOrigin(0.5, 0.9),
      bow: this.add.image(x, y, 'bow').setOrigin(0.25, 0.5),
      orbitAngle: 0, swallows: [],
      bowAngle: -Math.PI / 2, bowKick: 0, bowDraw: 0,
      nocked: this.add.image(x, y, 'arrow').setOrigin(0.85, 0.5).setVisible(false),
      shieldReady: this.run.shield > 0, shieldTimer: 0,
      shieldRing: this.add.image(x, y, 'ring').setTint(0x7fd8ff).setScale(0.5).setAlpha(0),
      lightningTimer: C.LIGHTNING_INTERVAL, secondWindUsed: false,
      onWall: false,
      jump: 0, jumpFromY: 0, jumpToY: 0,
    };
  }

  private createEnemy(kind: EnemyKind, x: number, y: number, small = false): Enemy {
    const def = ENEMY_DEFS[kind];
    const d = this.plan.difficulty;
    const baseScale = small ? 0.6 : 0.9;
    const hp = Math.round(def.hp * enemyHpMultiplier(this.run) * (small ? 0.4 : 1));
    const e: Enemy = {
      kind, x, y, vx: 0, vy: 0, kx: 0, ky: 0,
      radius: def.radius * (small ? 0.65 : 1),
      hp, maxHp: hp,
      damage: Math.round(def.damage * this.damageScale()),
      speed: def.speed * (0.9 + Math.random() * 0.2) * (1 + (d - 1) * 0.08),
      xp: small ? Math.ceil(def.xp / 2) : def.xp,
      flying: def.flying, small,
      sprite: this.add.image(x, y, kind).setOrigin(0.5, 0.72).setScale(baseScale),
      shadow: this.add.image(x, y, characterShadow(this, kind)).setOrigin(0.5, 0.28).setDepth(C.DEPTH.shadow),
      baseScale, awake: false, dead: false,
      state: initialState(kind), timer: 0.4 + Math.random() * 1.2, aim: Math.random() * 10, alt: Math.random() < 0.5, bumped: false,
      hop: 0, flash: 0, squash: 0, wobble: Math.random() * 10, slow: 0, poison: 0, poisonTick: 0,
      boss: null,
    };
    e.sprite.setDepth(C.DEPTH.world + y);
    this.enemies.push(e);
    return e;
  }

  private createBoss(arena: Arena): Enemy {
    const b = this.plan.biome;
    // Босс подчиняется тому же правилу роста HP, что и обычные враги; финальный — крупнее.
    const final = this.isFinalLevel();
    const hp = Math.round(TUNING.enemies.bossBaseHp * enemyHpMultiplier(this.run) * (final ? TUNING.enemies.finalBossHpMul : 1)
      * this.bossHpBoost() * bossHpMul(b.id.replace(/^dusk-/, '')));
    const e = this.createEnemy(b.enemies[0], arena.bossX, arena.bossY);
    e.kind = 'boss';
    e.state = 'idle';
    e.sprite.setTexture(biomeKey(b, 'boss')).setOrigin(0.5, 0.75);
    e.shadow.setTexture(characterShadow(this, e.sprite.texture.key)).setOrigin(0.5, 0.25);
    e.baseScale = final ? 1 : 0.8;
    e.radius = final ? 68 : 56;
    e.hp = hp;
    e.maxHp = hp;
    e.speed = 95;
    e.damage = Math.round(24 * this.damageScale());
    e.xp = 60;
    e.flying = false;
    e.boss = {
      name: b.boss.name, patterns: b.boss.patterns, pattern: null, lastPattern: null,
      id: b.id.replace(/^dusk-/, ''), stun: 0, attacks: 0, facing: Math.PI / 2, flipped: false,
      cooldown: 1.5, step: 0, stepTimer: 0, spin: 0, phase2: false, minion: b.enemies[0],
    };
    return e;
  }

  /** Усиление HP босса: ×3 у первого босса и до ×5 у последнего (линейно по номеру босса). */
  private bossHpBoost(): number {
    const bosses = Math.floor(C.LEVELS_PER_SEASON / C.BOSS_EVERY);
    const index = Math.floor(this.plan.level / C.BOSS_EVERY) - 1;
    const t = bosses > 1 ? Phaser.Math.Clamp(index / (bosses - 1), 0, 1) : 1;
    return Phaser.Math.Linear(TUNING.enemies.bossHpBoostFirst, TUNING.enemies.bossHpBoostLast, t);
  }

  private startTutorial(): void {
    this.tutorial = new Tutorial({
      scene: this,
      playerX: () => this.player.x,
      playerY: () => this.player.y,
      spawnDummy: (x, y, hp) => {
        const e = this.createEnemy('dummy', x, y);
        e.awake = true;
        if (hp !== undefined) e.hp = e.maxHp = hp;
        this.puff(x, y, 0xffffff, 8);
        return e;
      },
      removeDummy: (e) => {
        e.dead = true;
        this.puff(e.x, e.y, 0xffffff, 8);
        e.sprite.destroy();
        e.shadow.destroy();
      },
      fireShot: (x, y, angle, speed) => this.fireShot(x, y, angle, speed, false),
      skip: () => this.skipTutorial(),
      stepDone: (step, index) => this.trackTutorialStep(step, index),
    }, this.touch !== null);
  }

  private skipTutorial(): void {
    if (!this.tutorial || this.mode !== 'play') return;
    this.trackTutorialEnd('skipped');
    this.finishLevel();
  }

  private damageScale(): number {
    return 0.75 + this.plan.difficulty * 0.25;
  }

  private createEffects(): void {
    const b = this.plan.biome;
    this.dust = this.add.particles(0, 0, 'soft', {
      lifespan: 520, speed: { min: 10, max: 55 }, scale: { start: 0.45, end: 1.1 },
      alpha: { start: 0.55, end: 0 }, tint: toColor(b.groundLight), emitting: false,
    }).setDepth(C.DEPTH.shadow + 1);
    this.sparks = this.add.particles(0, 0, 'spark', {
      maxAliveParticles: isTouchDevice() ? MOBILE_SPARK_LIMIT : 0,
      lifespan: 360, speed: { min: 90, max: 280 }, scale: { start: 0.65, end: 0 },
      rotate: { min: 0, max: 360 }, emitting: false,
    }).setDepth(C.DEPTH.overlay - 10);
    this.chunks = this.add.particles(0, 0, 'dot', {
      lifespan: 650, speed: { min: 110, max: 330 }, scale: { start: 1, end: 0.2 },
      gravityY: 520, emitting: false,
    }).setDepth(C.DEPTH.overlay - 11);
    this.aimLines = this.add.graphics().setDepth(C.DEPTH.overlay - 12);
    this.arrowTrail = this.add.particles(0, 0, 'soft', {
      maxAliveParticles: isTouchDevice() ? MOBILE_TRAIL_LIMIT : 0,
      lifespan: 160, speed: 0, scale: { start: 0.28, end: 0 }, alpha: { start: 0.55, end: 0 }, emitting: false,
    }).setDepth(C.DEPTH.overlay - 13);
    this.createAmbient();
  }

  private createAmbient(): void {
    const b = this.plan.biome;
    const W = viewWidth(this);
    const H = viewHeight(this);
    const configs: Record<string, Phaser.Types.GameObjects.Particles.ParticleEmitterConfig & { texture: string }> = {
      snow: { texture: 'dot', x: { min: -40, max: W }, y: -10, lifespan: 9000, speedX: { min: -15, max: 35 }, speedY: { min: 40, max: 95 }, scale: { min: 0.25, max: 0.7 }, alpha: 0.9, frequency: 45 },
      leaves: { texture: 'leaf', x: { min: -60, max: W }, y: -10, lifespan: 9000, speedX: { min: 20, max: 60 }, speedY: { min: 35, max: 70 }, rotate: { start: 0, end: 540 }, tint: toColor(b.foliageLight), alpha: 0.85, frequency: 260 },
      embers: { texture: 'soft', x: { min: 0, max: W }, y: H + 10, lifespan: 6000, speedX: { min: -20, max: 20 }, speedY: { min: -90, max: -35 }, scale: { start: 0.35, end: 0.05 }, tint: [0xffb03f, 0xff5a1f], blendMode: 'ADD', frequency: 80 },
      dust: { texture: 'soft', x: -20, y: { min: 0, max: H }, lifespan: 8000, speedX: { min: 70, max: 140 }, speedY: { min: -10, max: 10 }, scale: { min: 0.2, max: 0.6 }, tint: toColor(b.groundLight), alpha: { start: 0.4, end: 0 }, frequency: 110 },
      motes: { texture: 'soft', x: { min: 0, max: W }, y: { min: 0, max: H }, lifespan: 4000, speedX: { min: -10, max: 10 }, speedY: { min: -25, max: -5 }, scale: { start: 0.25, end: 0 }, alpha: { start: 0.7, end: 0 }, blendMode: 'ADD', frequency: 140 },
    };
    const { texture, ...config } = configs[b.ambient];
    if (isTouchDevice() && typeof config.frequency === 'number') config.frequency *= MOBILE_AMBIENT_INTERVAL_FACTOR;
    this.add.particles(0, 0, texture, config).setScrollFactor(0).setDepth(C.DEPTH.overlay - 5);
  }

  private createWorldApi(): void {
    this.world = {
      playerX: 0, playerY: 0,
      minX: this.layout.minX, maxX: this.layout.maxX,
      arenaTop: this.arena?.top ?? 0, arenaBottom: this.arena?.bottom ?? 0,
      fireShot: (x, y, angle, speed, high) => this.fireShot(x, y, angle, speed, high),
      spawnMinion: (kind, x, y) => {
        const m = this.createEnemy(kind, x, y);
        m.awake = true;
        this.puff(x, y, 0xffffff, 10);
      },
      spawnBlast: (x, y, r, delay) => this.spawnBlast(x, y, r, delay),
      countMinions: () => this.enemies.filter((e) => !e.dead && e.awake && e.kind !== 'boss').length,
      shake: (intensity, ms) => this.cameras.main.shake(ms, intensity * C.BOSS_SHAKE_MUL),
      roar: () => sfx.bossRoar(),
      detonate: (e) => {
        this.spawnBlast(e.x, e.y, 72, 0.01);
        this.killEnemy(e);
      },
      healAround: (healer, radius, fraction) => this.healAround(healer, radius, fraction),
      bossStunned: (e, reason) => this.onBossStunned(e, reason),
      rockNear: (x, y, r) => this.obstacles.some((o) => Math.hypot(o.x - x, o.y - y) < o.r + r),
      breakPillar: (x, y, r) => this.breakPillar(x, y, r),
      regrowPillars: () => this.regrowPillars(),
      hatchEgg: (e, kind, count) => this.hatchEgg(e, kind, count),
      startLavaFlood: () => this.startLavaFlood(),
      healBoss: (fraction, from) => this.healBoss(fraction, from),
      bossEnraged: () => !!this.boss?.boss?.phase2,
      countKind: (kind) => this.enemies.filter((e) => !e.dead && e.kind === kind).length,
    };
  }

  /** Бутон росянки подлечивает босса — по лозе пробегает зелёная вспышка. */
  private healBoss(fraction: number, from: Enemy): void {
    const boss = this.boss;
    if (!boss || boss.dead || boss.hp >= boss.maxHp) return;
    const heal = Math.round(boss.maxHp * fraction);
    boss.hp = Math.min(boss.maxHp, boss.hp + heal);
    this.popText(boss.x + Phaser.Math.Between(-30, 30), boss.y - boss.radius * 1.6, `+${heal}`, '#7fff9f', 16);
    this.sparks.particleTint = 0x7fff9f;
    this.sparks.emitParticleAt(from.x, from.y - 30, 3);
  }

  private startLavaFlood(): void {
    const arena = this.arena;
    if (!arena || this.lava) return;
    this.lava = new LavaFlood(this, {
      left: this.layout.minX, right: this.layout.maxX, top: arena.gateY + 60, bottom: arena.bottom - 20,
    }, toColor(this.plan.biome.groundLight), this.player.x, this.player.y);
    sfx.surge();
    this.popText(this.player.x, this.player.y - 70, 'На острова!', '#ffd23f', 24);
  }

  private updateLava(dt: number): void {
    const lava = this.lava;
    if (!lava) return;
    lava.update(dt);
    lava.draw();
    const p = this.player;
    if (!lava.isSafe(p.x, p.y)) this.hurtPlayer(Math.round(this.run.maxHp * TUNING.bosses.lava.hit), 'lava');
    if (lava.risen && !lava.isSafe(p.x, p.y) && Math.random() < 0.3) {
      this.chunks.particleTint = 0xff7a2f;
      this.chunks.emitParticleAt(p.x, p.y, 1);
    }
  }

  /** Яйцо скорпиона лопается — выбегают детёныши. Без опыта: яйцо нужно было разбить раньше. */
  private hatchEgg(egg: Enemy, kind: EnemyKind, count: number): void {
    egg.dead = true;
    egg.sprite.destroy();
    egg.shadow.destroy();
    this.puff(egg.x, egg.y - 10, 0xefe2c4, 12);
    sfx.kill();
    for (let i = 0; i < count; i++) {
      const m = this.createEnemy(kind, egg.x + (i - (count - 1) / 2) * 24, egg.y);
      m.awake = true;
    }
  }

  private healAround(healer: Enemy, radius: number, fraction: number): void {
    sfx.heal();
    const ring = this.add.image(healer.x, healer.y, 'ring').setTint(0x7fff9f).setScale(0.2).setDepth(C.DEPTH.pool + 1);
    this.tweens.add({ targets: ring, scale: (radius * 2) / 128, alpha: 0, duration: 450, onComplete: () => ring.destroy() });
    for (const e of this.enemies) {
      if (e.dead || e === healer || e.hp >= e.maxHp) continue;
      if (Math.hypot(e.x - healer.x, e.y - healer.y) > radius) continue;
      const amount = Math.round(e.maxHp * fraction);
      e.hp = Math.min(e.maxHp, e.hp + amount);
      this.popText(e.x, e.y - 44, `+${amount}`, '#7fff9f', 16);
    }
  }

  private setupInput(): void {
    const kb = this.input.keyboard;
    if (!kb) throw new Error('Keyboard input is unavailable.');
    const K = Phaser.Input.Keyboard.KeyCodes;
    this.keys = kb.addKeys({
      up: K.W, down: K.S, left: K.A, right: K.D,
      up2: K.UP, down2: K.DOWN, left2: K.LEFT, right2: K.RIGHT,
      fire: K.SPACE, roll: K.SHIFT, crouch: K.C, crouch2: K.CTRL,
    }) as Record<KeyName, Phaser.Input.Keyboard.Key>;
    this.input.mouse?.disableContextMenu();
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      sfx.unlock();
      // Запоминаем клик: даже очень короткое нажатие (между кадрами) даст выстрел.
      if (!this.touch && pointer.leftButtonDown()) this.mouseShotQueued = true;
    });

    kb.on('keydown-ESC', () => this.togglePause());
    kb.on('keydown-F', () => this.toggleFps());
    kb.on('keydown-M', () => {
      const muted = music.toggleMute();
      this.popText(this.player.x, this.player.y - 60, muted ? 'музыка выкл.' : 'музыка вкл.', '#e8dccc', 16);
    });
    kb.on('keydown-ENTER', () => this.skipTutorial());
    kb.on('keydown-P', () => this.togglePause());
    // Окно потеряло фокус — ставим паузу, чтобы не умереть, пока игрок отошёл.
    const onBlur = () => {
      if (this.mode === 'play') this.openPause();
    };
    this.game.events.on(Phaser.Core.Events.BLUR, onBlur);
    const onResize = () => this.onResize();
    this.scale.on(Phaser.Scale.Events.RESIZE, onResize);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.game.events.off(Phaser.Core.Events.BLUR, onBlur);
      this.scale.off(Phaser.Scale.Events.RESIZE, onResize);
    });
  }

  // ===========================================================================
  // Главный цикл
  // ===========================================================================

  update(_time: number, deltaMs: number): void {
    const dt = Math.min(deltaMs / 1000, 1 / 30);

    if (this.mode === 'play') {
      if (this.hitstop > 0) this.hitstop -= dt;
      else this.step(dt);
    } else if (this.mode === 'exit') {
      this.stepExit(dt);
    } else if (this.mode === 'ending') {
      this.stepEnding(dt);
    }

    this.cullDecor();
    this.updateMusic();
    this.updateDayCycle();
    this.updateFps();
    this.assignCameras();
    this.updateHurtOverlay(dt);
    this.touch?.setActive(this.mode === 'play');
    this.touch?.update(dt);
    this.hud.update({
      run: this.run,
      stamina: this.player.stamina,
      progress: Phaser.Math.Clamp(1 - (this.player.y - C.EXIT_Y) / (this.plan.length - 130 - C.EXIT_Y), 0, 1),
      combo: { count: this.combo, mul: this.comboMul(), left: this.comboTimer / C.COMBO_WINDOW },
      boss: this.boss && this.arenaLocked && !this.boss.dead
        ? { name: this.boss.boss?.name ?? '', hp: this.boss.hp, maxHp: this.boss.maxHp, stunned: isBossStunned(this.boss) }
        : null,
    }, dt);
  }

  private step(dt: number): void {
    this.levelTime += dt;
    if (this.combo > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.combo = 0;
    }
    this.run.stats.time += dt;
    this.updatePlayer(dt);
    this.updateCamera(dt);
    this.updateTerrain(dt);
    this.updateChase(dt);
    this.updateLava(dt);
    this.updateShooting(dt);
    this.updateArrows(dt);
    this.updateArmor(dt);
    this.updateEnemies(dt);
    this.tutorial?.update(dt);
    this.updateShots(dt);
    this.updateOrbs(dt);
    this.updateBlasts(dt);
    this.checkArena();
    this.checkExit();
    this.syncPlayer(dt);
  }

  // ===========================================================================
  // Игрок
  // ===========================================================================

  private has(id: AbilityId): boolean {
    return this.run.abilities.includes(id);
  }

  private playerRadius(): number {
    return C.PLAYER_RADIUS * (this.player.crouch ? C.CROUCH_RADIUS_MUL : 1);
  }

  private moveInput(): { x: number; y: number } {
    const k = this.keys;
    const x = (k.right.isDown || k.right2.isDown ? 1 : 0) - (k.left.isDown || k.left2.isDown ? 1 : 0);
    const y = (k.down.isDown || k.down2.isDown ? 1 : 0) - (k.up.isDown || k.up2.isDown ? 1 : 0);
    const len = Math.hypot(x, y);
    if (len > 0) return { x: x / len, y: y / len };
    return this.touch ? this.touch.move() : { x: 0, y: 0 };
  }

  private updatePlayer(dt: number): void {
    this.trackInput();
    const p = this.player;
    const run = this.run;
    const move = this.moveInput();
    const pointer = this.input.activePointer;
    // Нажатие "Рывка" во время переката сбрасываем, чтобы не было запоздалого второго.
    const touchRoll = this.touch?.consumeRoll() ?? false;

    p.invuln -= dt;
    p.staminaDelay -= dt;

    if (p.jump > 0) {
      this.updateJump(dt);
      return;
    }
    const wall = p.roll > 0 ? null : this.terrain.climbAt(p.x, p.y);
    p.onWall = !!wall;
    if (p.roll > 0) {
      this.updateRoll(dt);
    } else if (wall) {
      this.updateClimb(dt, move, wall);
    } else {
      p.crouch = this.keys.crouch.isDown || this.keys.crouch2.isDown || pointer.rightButtonDown() || !!this.touch?.crouching;
      if (Phaser.Input.Keyboard.JustDown(this.keys.roll) || touchRoll) this.tryRoll(move.x, move.y);

      const pool = this.poolAt(p.x, p.y);
      const speed = C.PLAYER_BASE_SPEED * run.speedMul
        * (p.crouch ? C.CROUCH_SPEED_MUL : 1)
        * (pool ? C.POOL_SLOW_MUL : 1)
        * (this.chase ? this.chase.dragAt(p.y) : 1)
        * this.slopeSpeed();
      const k = Math.min(1, dt * C.PLAYER_ACCEL);
      p.vx += (move.x * speed - p.vx) * k;
      p.vy += (move.y * speed - p.vy) * k;

      if (pool && this.plan.biome.poolHurts) this.hurtPlayer(C.LAVA_DPS * 0.4, 'pool');

      if (p.staminaDelay <= 0) {
        const regen = p.crouch ? C.STAMINA_REGEN_CROUCH : C.STAMINA_REGEN;
        p.stamina = Math.min(run.maxStamina, p.stamina + regen * dt);
      }

      const moving = Math.hypot(p.vx, p.vy);
      if (moving > 30) {
        p.walk += dt * moving * 0.055;
        p.dustTimer -= dt;
        if (p.dustTimer <= 0) {
          p.dustTimer = p.crouch ? 0.3 : 0.16;
          this.dust.emitParticleAt(p.x, p.y, 1);
        }
      }
    }

    const prevY = p.y;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    this.collidePlayer();
    this.checkDrop(prevY);
  }

  /** Множитель скорости на подъёме: лестница чуть медленнее, крутая тропа — заметно. */
  private slopeSpeed(): number {
    const slope = this.terrain.slopeAt(this.player.x, this.player.y);
    return slope === 'stairs' ? C.STAIRS_SPEED_MUL : slope === 'gully' ? C.GULLY_SPEED_MUL : 1;
  }

  /** У обрыва: снизу — прыжок на дно ущелья, со дна обратно — упор. */
  private checkDrop(prevY: number): void {
    const p = this.player;
    const drop = this.terrain.crossDrop(p.x, prevY, p.y, this.playerRadius());
    if (!drop) return;
    if (drop.kind === 'block') {
      p.y = drop.y;
      p.vy = Math.min(p.vy, 0);
      return;
    }
    p.roll = 0;
    p.jump = C.JUMP_TIME;
    p.jumpFromY = p.y;
    p.jumpToY = drop.landY;
    sfx.roll();
  }

  /** Прыжок вниз: без управления, по дуге; на приземлении — пыль и приседание. */
  private updateJump(dt: number): void {
    const p = this.player;
    p.jump -= dt;
    const t = 1 - Math.max(0, p.jump) / C.JUMP_TIME;
    p.y = Phaser.Math.Linear(p.jumpFromY, p.jumpToY, t);
    p.vx *= Math.max(0, 1 - dt * 6);
    p.x += p.vx * dt;
    p.vy = 0;
    if (p.jump > 0) return;
    p.squash = 0.35;
    this.dust.explode(12, p.x, p.y);
    sfx.step();
  }

  /** Ловушки и тайники. */
  private updateTerrain(dt: number): void {
    const p = this.player;
    const cam = this.cameras.main;
    this.terrain.updateTraps(dt, p.x, p.y, cam.scrollY, cam.scrollY + this.worldViewH(), (x, y, r, d) => this.spawnBlast(x, y, r, d));
    if (this.terrain.spikeUpAt(p.x, p.y)) this.hurtPlayer(Math.round(this.run.maxHp * C.SPIKE_HIT), 'spikes');
    this.spikeEnemies();
    for (const c of this.caches) {
      if (!c.open && Math.hypot(c.x - p.x, c.y - p.y) < 34) this.openCache(c);
    }
  }

  /** Шипы ранят и врагов — их можно заманить. */
  private spikeEnemies(): void {
    for (const e of this.enemies) {
      if (e.dead || !e.awake || e.flying || e.kind === 'boss' || isHidden(e)) continue;
      if (!this.terrain.spikeUpAt(e.x, e.y)) continue;
      if (this.levelTime - (this.spikeHitAt.get(e) ?? -99) < 1) continue;
      this.spikeHitAt.set(e, this.levelTime);
      this.hitEnemy(e, e.maxHp * C.SPIKE_ENEMY_HIT * this.strengthOf(e), 0, -1);
    }
  }

  /** Тайник: опыт и немного здоровья. */
  private openCache(c: { x: number; y: number; sprite: Img; open: boolean }): void {
    c.open = true;
    this.tweens.killTweensOf(c.sprite);
    c.sprite.setTexture('chestOpen').setScale(1);
    sfx.levelUp();
    this.sparks.particleTint = 0xffd23f;
    this.sparks.explode(18, c.x, c.y - 24);
    this.addScore(C.SCORE_CACHE);
    const xp = this.run.xpNeeded * C.CACHE_XP;
    for (let i = 0; i < 10; i++) this.spawnOrb(c.x, c.y - 20, xp / 10);
    const heal = Math.round(Math.min(this.run.maxHp - this.run.hp, this.run.maxHp * C.CACHE_HEAL));
    this.run.hp += heal;
    this.popText(c.x, c.y - 60, heal > 0 ? `Тайник! +${heal}` : 'Тайник!', '#ffd23f', 22);
  }

  /** На стене: медленно, без переката и приседа; выносливость тает, на нуле — срыв вниз. */
  private updateClimb(dt: number, move: { x: number; y: number }, wall: { x: number; y: number; w: number; h: number }): void {
    const p = this.player;
    p.crouch = false;
    const speed = C.PLAYER_BASE_SPEED * this.run.speedMul * C.CLIMB_SPEED_MUL;
    const k = Math.min(1, dt * C.PLAYER_ACCEL);
    p.vx += (move.x * speed - p.vx) * k;
    p.vy += (move.y * speed - p.vy) * k;
    p.stamina -= C.CLIMB_STAMINA_DRAIN * dt;
    p.staminaDelay = C.STAMINA_REGEN_DELAY;
    p.walk += dt * Math.hypot(p.vx, p.vy) * 0.08;
    if (Math.random() < dt * 4) this.dust.emitParticleAt(p.x + Phaser.Math.Between(-8, 8), p.y, 1);
    if (p.stamina > 0) return;
    // Сил не осталось — срывается к подножию стены.
    p.stamina = 0;
    p.y = wall.y + wall.h + C.PLAYER_RADIUS + 8;
    p.vx = 0;
    p.vy = 160;
    this.dust.explode(10, p.x, p.y);
    this.popText(p.x, p.y - 50, 'Сорвался!', '#ffb0a0', 20);
    this.hurtPlayer(Math.round(this.run.maxHp * C.CLIMB_FALL_HIT), 'fall');
  }

  private tryRoll(mx: number, my: number): void {
    const p = this.player;
    const cost = C.ROLL_COST * (this.has('lightRoll') ? C.LIGHT_ROLL_COST_MUL : 1);
    if (p.stamina < cost) {
      this.popText(p.x, p.y - 40, '…', '#ffd060', 18);
      return;
    }
    const dx = mx === 0 && my === 0 ? 0 : mx;
    const dy = mx === 0 && my === 0 ? -1 : my;
    p.roll = C.ROLL_DURATION;
    p.rollDx = dx;
    p.rollDy = dy;
    p.rollHits.clear();
    p.crouch = false;
    p.stamina -= cost;
    this.tutorial?.onRoll();
    p.staminaDelay = C.STAMINA_REGEN_DELAY;
    p.burstLeft = 0;
    this.run.stats.rolls += 1;
    sfx.roll();
    this.dust.explode(8, p.x, p.y);

    if (this.has('frostRoll')) this.frostNova();
  }

  private updateRoll(dt: number): void {
    const p = this.player;
    p.roll -= dt;
    // Перекатом стену не перепрыгнуть — на ней перекат обрывается.
    if (this.terrain.climbAt(p.x, p.y)) p.roll = 0;
    const t = 1 - p.roll / C.ROLL_DURATION;
    const speed = C.ROLL_SPEED * (1 - t * 0.55);
    p.vx = p.rollDx * speed;
    p.vy = p.rollDy * speed;
    if (Math.random() < 0.6) this.dust.emitParticleAt(p.x, p.y, 1);

    if (this.has('shockRoll')) {
      for (const e of this.enemies) {
        if (e.dead || p.rollHits.has(e)) continue;
        if (Math.hypot(e.x - p.x, e.y - p.y) < e.radius + C.PLAYER_RADIUS + 6) {
          p.rollHits.add(e);
          this.hitEnemy(e, C.SHOCK_ROLL_DAMAGE * this.run.damageMul, p.rollDx, p.rollDy);
        }
      }
    }

    if (p.roll <= 0) {
      p.squash = 0.2;
      if (this.has('echoRoll')) this.fireRing(C.RING_DAMAGE_MUL);
    }
  }

  private frostNova(): void {
    const p = this.player;
    sfx.frost();
    const ring = this.add.image(p.x, p.y, 'ring').setTint(0x9fe0ff).setDepth(C.DEPTH.overlay - 12).setScale(0.2);
    this.tweens.add({
      targets: ring,
      scale: (C.FROST_ROLL_RADIUS * 2) / 128,
      alpha: 0,
      duration: 380,
      ease: 'Quad.Out',
      onComplete: () => ring.destroy(),
    });
    this.sparks.particleTint = 0xbff0ff;
    this.sparks.explode(14, p.x, p.y);
    for (const e of this.enemies) {
      if (!e.dead && Math.hypot(e.x - p.x, e.y - p.y) < C.FROST_ROLL_RADIUS) e.slow = C.FROST_SLOW_TIME;
    }
  }

  private collidePlayer(): void {
    const p = this.player;
    const r = this.playerRadius();
    this.pushOutOfObstacles(p, r);
    this.terrain.pushOut(p, r);

    let bumped = false;
    if (!p.crouch && p.roll <= 0) {
      for (const beam of this.beams) {
        const y = p.y;
        this.pushOutOfBeam(p, r, beam);
        if (p.y > y && y > beam.y) bumped = true;
      }
    }
    this.trackBeams(bumped);

    p.x = Phaser.Math.Clamp(p.x, this.layout.minX - 10 + r, this.layout.maxX + 10 - r);
    // Внутри уровня можно ходить и назад; на арене босса — только внутри арены.
    const floor = this.arenaLocked && this.arena ? this.arena.bottom : this.plan.length;
    const bottom = floor - r - 6;
    if (p.y > bottom) {
      p.y = bottom;
      p.vy = Math.min(p.vy, 0);
    }
    if (this.gate && this.arena && this.boss && !this.boss.dead) {
      p.y = Math.max(p.y, this.arena.gateY + 20 + r);
    }
    if (this.tutorial) p.y = Math.max(p.y, this.tutorial.minPlayerY());
  }

  private pushOutOfObstacles(o: { x: number; y: number }, r: number): boolean {
    let hit = false;
    for (const ob of this.obstacles) {
      const dy = o.y - ob.y;
      const min = ob.r + r;
      if (dy > min || dy < -min) continue;
      const dx = o.x - ob.x;
      const d = Math.hypot(dx, dy);
      if (d >= min || d < 0.001) continue;
      o.x = ob.x + (dx / d) * min;
      o.y = ob.y + (dy / d) * min;
      hit = true;
    }
    return hit;
  }

  private pushOutOfBeam(o: { x: number; y: number }, r: number, beam: Beam): void {
    const top = beam.y - BEAM_HALF_THICKNESS;
    const bottom = beam.y + BEAM_HALF_THICKNESS;
    const cx = Phaser.Math.Clamp(o.x, beam.x1, beam.x2);
    const cy = Phaser.Math.Clamp(o.y, top, bottom);
    const dx = o.x - cx;
    const dy = o.y - cy;
    const d = Math.hypot(dx, dy);
    if (d >= r) return;
    if (d < 0.001) {
      o.y = o.y < beam.y ? top - r : bottom + r;
      return;
    }
    o.x = cx + (dx / d) * r;
    o.y = cy + (dy / d) * r;
  }

  private poolAt(x: number, y: number): Pool | null {
    for (const pool of this.pools) {
      const nx = (x - pool.x) / pool.rx;
      const ny = (y - pool.y) / pool.ry;
      if (nx * nx + ny * ny < 0.8) return pool;
    }
    return null;
  }

  private syncPlayer(dt: number): void {
    const p = this.player;
    p.crouchK += ((p.crouch ? 1 : 0) - p.crouchK) * Math.min(1, dt * 18);
    p.squash *= Math.max(0, 1 - dt * 10);

    const moving = Math.hypot(p.vx, p.vy) > 30 && p.roll <= 0;
    const slope = this.terrain.slopeAt(p.x, p.y);
    // На подъёме покачивание привязано к шагам по высоте: ступени лестницы или шаги по осыпи, со звуком.
    const stepLen = slope === 'gully' ? C.GULLY_STEP : C.STAIR_STEP;
    const hop = p.jump > 0 ? Math.sin((1 - p.jump / C.JUMP_TIME) * Math.PI) * 22 : 0;
    const bob = hop + (!moving ? 0 : slope ? Math.abs(Math.sin((p.y / stepLen) * Math.PI)) * 5 : Math.abs(Math.sin(p.walk)) * 3);
    const stepIndex = Math.floor(p.y / stepLen);
    if (slope && moving && stepIndex !== this.lastStair) {
      sfx.step();
      // По осыпи из-под ног сыплется каменная крошка.
      if (slope === 'gully') this.dust.explode(3, p.x, p.y + 6);
    }
    this.lastStair = stepIndex;
    this.syncClimbPose();
    const sx = 1 + p.crouchK * 0.14 - p.squash * 0.5;
    const sy = 1 - p.crouchK * 0.3 + p.squash;

    p.sprite.setPosition(p.x, p.y - bob).setScale(sx, sy).setDepth(C.DEPTH.world + p.y);
    if (p.roll > 0) {
      const t = 1 - p.roll / C.ROLL_DURATION;
      p.sprite.setRotation(t * Math.PI * 2 * (p.rollDx < 0 ? -1 : 1));
    } else {
      p.sprite.setRotation(moving ? Math.sin(p.walk) * 0.07 : 0);
    }
    if (Math.abs(p.vx) > 20) p.sprite.setFlipX(p.vx < 0);

    const blink = p.invuln > 0 && p.roll <= 0 && Math.floor(this.time.now / 60) % 2 === 0;
    p.sprite.setAlpha(blink ? 0.45 : 1);
    p.shadow.setPosition(p.x, p.y + 3).setFlipX(p.sprite.flipX).setRotation(this.shadowAngle)
      .setDisplaySize(36 * sx, 54 * this.shadowLength * sy)
      .setAlpha(this.shadowAlpha * (1 - hop / 60));

    this.syncBow(dt);
  }

  /**
   * Лук: быстро доворачивается к цели, натягивается к следующему выстрелу
   * и пружинит от отдачи — чтобы стрельба ощущалась резкой.
   */
  private syncBow(dt: number): void {
    const p = this.player;
    const turn = Phaser.Math.Angle.Wrap(p.aim - p.bowAngle);
    p.bowAngle += turn * Math.min(1, dt * C.BOW_TURN_SPEED);
    p.bowKick = Math.max(0, p.bowKick - dt * 7);

    const holding = this.wantsFire() && this.mode === 'play';
    const interval = C.FIRE_INTERVAL / this.run.fireRateMul;
    const targetDraw = holding ? Phaser.Math.Clamp(1 - p.fireCooldown / interval, 0, 1) : 0;
    p.bowDraw += (targetDraw - p.bowDraw) * Math.min(1, dt * 18);

    // Отдача: лук отскакивает назад и "вздрагивает" плечами (затухающая волна).
    const wobble = Math.sin(p.bowKick * 18) * p.bowKick;
    const dist = C.BOW_DISTANCE - p.bowKick * C.BOW_KICK_BACK - p.bowDraw * 3;
    const cos = Math.cos(p.bowAngle);
    const sin = Math.sin(p.bowAngle);
    const bx = p.x + cos * dist;
    const by = p.y - C.BOW_CHEST_HEIGHT + p.crouchK * 8 + sin * dist;
    const visible = p.roll <= 0 && !p.onWall;
    p.bow
      .setVisible(visible)
      .setPosition(bx, by)
      .setRotation(p.bowAngle)
      .setScale(1 + p.bowDraw * 0.12 - p.bowKick * 0.15, 1 - p.bowDraw * 0.18 + wobble * 0.35)
      .setDepth(C.DEPTH.world + p.y + 1);

    // Стрела на тетиве: появляется при натяжении и отъезжает назад вместе с ним.
    const showNocked = visible && p.bowDraw > 0.25 && p.bowKick < 0.4;
    p.nocked
      .setVisible(showNocked)
      .setPosition(bx + cos * (14 - p.bowDraw * 8), by + sin * (14 - p.bowDraw * 8))
      .setRotation(p.bowAngle)
      .setAlpha(Math.min(1, (p.bowDraw - 0.25) * 3))
      .setDepth(C.DEPTH.world + p.y + 2);
  }

  /** На стене — поза лазания со спины: руки перехватываются по мере подъёма, тень остаётся у подножия. */
  private syncClimbPose(): void {
    const p = this.player;
    if (p.onWall) {
      p.sprite.setTexture(Math.floor(p.walk / 2.2) % 2 === 0 ? 'climbA' : 'climbB');
      p.sprite.setFlipX(false);
      p.shadow.setVisible(false);
      this.climbPose = true;
      return;
    }
    if (!this.climbPose) return;
    this.climbPose = false;
    p.sprite.setTexture('player');
    p.shadow.setVisible(true);
  }

  /** Куда смотрит лук между выстрелами: на ближайшего врага, иначе — по ходу движения. */
  private updateIdleAim(): void {
    const p = this.player;
    if (!this.touch && this.input.activePointer.leftButtonDown()) return;
    const target = this.nearestEnemy(p.x, p.y, C.AUTO_AIM_RANGE, []);
    if (target) p.aim = Math.atan2(target.y - p.y, target.x - p.x);
    else if (Math.hypot(p.vx, p.vy) > 60) p.aim = Math.atan2(p.vy, p.vx);
  }

  private updateCamera(dt: number): void {
    const cam = this.cameras.main;
    cam.scrollX += (this.cameraTargetX() - cam.scrollX) * Math.min(1, dt * 8);
    const viewH = this.worldViewH();
    const anchor = this.touch ? C.TOUCH_CAMERA_ANCHOR : C.CAMERA_ANCHOR;
    if (this.arenaLocked && this.arena) {
      // Арена целиком в кадре; если экран ниже арены (телефон) — камера ходит за героем внутри неё.
      const lowest = Math.max(this.arena.top, this.arena.bottom - viewH + this.cameraDrop());
      const arenaTarget = Phaser.Math.Clamp(this.player.y - viewH * anchor, this.arena.top, lowest);
      cam.scrollY += (arenaTarget - cam.scrollY) * Math.min(1, dt * 4);
      return;
    }
    const target = Phaser.Math.Clamp(this.player.y - viewH * anchor, 0, this.plan.length - viewH + this.cameraDrop());
    cam.scrollY += (target - cam.scrollY) * Math.min(1, dt * 8);
  }

  private hurtPlayer(amount: number, cause: string, fromX?: number, fromY?: number): void {
    const p = this.player;
    if (p.roll > 0 || p.invuln > 0 || this.mode !== 'play') return;
    if (this.tryShieldBlock()) return;
    this.lastHitCause = cause;
    this.play.hits_taken += 1;
    // В обучении попадания только показываются — здоровье не тратится.
    const dmg = this.tutorial ? 0 : Math.round(amount * (this.has('shelter') && p.crouch ? C.SHELTER_DAMAGE_MUL : 1));
    this.run.hp -= dmg;
    this.run.stats.damageTaken += dmg;
    p.invuln = C.HURT_INVULNERABILITY;
    if (fromX !== undefined && fromY !== undefined) {
      const a = Math.atan2(p.y - fromY, p.x - fromX);
      p.vx += Math.cos(a) * 320;
      p.vy += Math.sin(a) * 320;
    }
    p.squash = -0.25;
    sfx.hurt();
    this.cameras.main.shake(180, 0.012);
    this.hurtFlash = 0.85;
    this.hitstop = Math.max(this.hitstop, 0.06);
    if (dmg > 0) this.popText(p.x, p.y - 44, `-${dmg}`, '#ff4f5f', 22);
    if (dmg > 0) this.breakCombo();
    if (this.run.hp <= 0 && !this.trySecondWind()) this.die();
  }

  /** "Второе дыхание": раз за уровень вместо смерти восстанавливает часть здоровья. */
  private trySecondWind(): boolean {
    const p = this.player;
    if (!this.has('secondWind') || p.secondWindUsed) return false;
    p.secondWindUsed = true;
    this.run.hp = Math.round(this.run.maxHp * C.SECOND_WIND_HEAL);
    p.invuln = 2;
    sfx.levelUp();
    this.cameras.main.flash(250, 255, 220, 160);
    this.sparks.particleTint = 0xffd0a0;
    this.sparks.explode(24, p.x, p.y - 20);
    this.popText(p.x, p.y - 60, '❦', '#ffd0a0', 30);
    return true;
  }

  private updateHurtOverlay(dt: number): void {
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 2.5);
    const low = this.run.hp / this.run.maxHp < 0.3 && this.mode === 'play';
    const pulse = low ? 0.25 + Math.sin(this.time.now / 180) * 0.15 : 0;
    this.hurtOverlay.setAlpha(Math.max(this.hurtFlash, pulse));
  }

  // ===========================================================================
  // Стрельба
  // ===========================================================================

  private updateShooting(dt: number): void {
    const p = this.player;
    p.fireCooldown -= dt;
    // На стене руки заняты.
    if (p.onWall) {
      p.burstLeft = 0;
      return;
    }

    if (p.burstLeft > 0) {
      p.burstTimer -= dt;
      if (p.burstTimer <= 0) {
        p.burstLeft -= 1;
        p.burstTimer = C.BURST_DELAY;
        this.fireSet(p.burstAngle);
      }
    }

    if (p.burstLeft <= 0) this.updateIdleAim();

    const mouse = this.mouseFireAllowed() && (this.input.activePointer.leftButtonDown() || this.mouseShotQueued);
    if (!this.wantsFire() || p.roll > 0 || p.fireCooldown > 0) return;
    this.mouseShotQueued = false;

    sfx.unlock();
    p.fireCooldown = C.FIRE_INTERVAL / this.run.fireRateMul;
    this.lastShotByMouse = mouse;
    this.play.shots += 1;
    if (!this.touch) this.play[mouse ? 'shots_mouse' : 'shots_space'] += 1;
    const angle = this.aimAngle(this.lastShotByMouse);
    p.aim = angle;
    p.volley += 1;
    this.fireSet(angle);
    p.burstLeft = this.run.burst - 1;
    p.burstTimer = C.BURST_DELAY;
    p.burstAngle = angle;
    if (this.run.ring && p.volley % C.RING_EVERY_VOLLEYS === 0) this.fireRing(C.RING_DAMAGE_MUL);
    p.squash = -0.1;
  }

  /** Хочет ли игрок стрелять: пробел или ЛКМ; на телефоне — сам, когда рядом есть враг. */
  private wantsFire(): boolean {
    if (this.touch) return this.nearestEnemy(this.player.x, this.player.y, C.AUTO_AIM_RANGE, []) !== null;
    if (!this.mouseFireAllowed()) {
      this.mouseShotQueued = false;
      return this.keys.fire.isDown;
    }
    return this.keys.fire.isDown || this.input.activePointer.leftButtonDown() || this.mouseShotQueued;
  }

  /** Мышью не стреляем на телефоне и на шаге обучения, где учат пробел. */
  private mouseFireAllowed(): boolean {
    return !this.touch && (this.tutorial?.allowsMouseFire() ?? true);
  }

  /** Мышь — стрельба в курсор; пробел — автоприцел в ближайшего врага, иначе вперёд. */
  private aimAngle(useMouse: boolean): number {
    const p = this.player;
    if (useMouse) {
      const pointer = this.input.activePointer;
      const wp = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
      return Math.atan2(wp.y - (p.y - ARROW_HEIGHT), wp.x - p.x);
    }
    const target = this.nearestEnemy(p.x, p.y, C.AUTO_AIM_RANGE, []);
    return target ? Math.atan2(target.y - p.y, target.x - p.x) : -Math.PI / 2;
  }

  private nearestEnemy(x: number, y: number, range: number, exclude: Enemy[]): Enemy | null {
    let best: Enemy | null = null;
    let bestD = range;
    for (const e of this.enemies) {
      if (e.dead || !e.awake || isHidden(e) || exclude.includes(e)) continue;
      const d = Math.hypot(e.x - x, e.y - y);
      // За скалой цель не видна — автоприцел её не выбирает.
      if (d < bestD && !this.terrain.lineBlocked(x, y, e.x, e.y)) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  private fireSet(angle: number): void {
    const p = this.player;
    const angles = this.run.spread ? [angle - C.SPREAD_ANGLE, angle, angle + C.SPREAD_ANGLE] : [angle];
    // Стрелы вылетают с кончика лука, а не из центра героя.
    const tipX = p.x + Math.cos(angle) * C.BOW_DISTANCE;
    const tipY = p.y + Math.sin(angle) * C.BOW_DISTANCE;
    for (const a of angles) this.spawnArrow(tipX, tipY, a, 1);
    p.aim = angle;
    p.bowAngle = angle;
    p.bowKick = 1;
    p.bowDraw = 0;
    this.muzzleFlash(tipX, p.y - C.BOW_CHEST_HEIGHT + Math.sin(angle) * C.BOW_DISTANCE, angle);
    sfx.shoot();
  }

  /** Короткая вспышка и искры на кончике лука в момент выстрела. */
  private muzzleFlash(x: number, y: number, angle: number): void {
    const flash = this.add.image(x, y, 'soft').setTint(0xfff3c4).setBlendMode(Phaser.BlendModes.ADD)
      .setScale(0.5, 0.3).setRotation(angle).setDepth(C.DEPTH.overlay - 10);
    this.tweens.add({ targets: flash, scaleX: 1.6, scaleY: 0.5, alpha: 0, duration: 110, ease: 'Quad.Out', onComplete: () => flash.destroy() });
    this.sparks.particleTint = 0xfff0c0;
    this.sparks.emitParticleAt(x + Math.cos(angle) * 6, y + Math.sin(angle) * 6, 2);
  }

  private fireRing(damageMul: number): void {
    const p = this.player;
    for (let i = 0; i < C.RING_ARROWS; i++) {
      this.spawnArrow(p.x, p.y, (i / C.RING_ARROWS) * Math.PI * 2 - Math.PI / 2, damageMul);
    }
    this.sparks.particleTint = 0xffe08a;
    this.sparks.explode(8, p.x, p.y - ARROW_HEIGHT);
  }

  private spawnArrow(x: number, y: number, angle: number, damageMul: number): void {
    const sprite = this.add.image(x, y - ARROW_HEIGHT, 'arrow').setOrigin(0.85, 0.5).setRotation(angle);
    const shadow = this.add.image(x, y, 'shadow').setScale(0.3, 0.2).setDepth(C.DEPTH.shadow).setAlpha(0.6);
    this.run.stats.arrows += 1;
    this.arrows.push({
      x, y,
      vx: Math.cos(angle) * C.ARROW_SPEED,
      vy: Math.sin(angle) * C.ARROW_SPEED,
      life: C.ARROW_LIFETIME,
      damage: C.ARROW_DAMAGE * this.run.damageMul * damageMul,
      pierce: this.has('pierce') ? 1 : 0,
      bounces: this.has('ricochet') ? 1 : 0,
      hits: [], stuck: 0, sprite, shadow, mouse: this.lastShotByMouse,
    });
  }

  private updateArrows(dt: number): void {
    const cam = this.cameras.main;
    const bottom = cam.scrollY + this.worldViewH() + 40;
    const right = cam.scrollX + this.worldViewW();
    const showTrail = this.game.loop.frame % 2 === 0;
    for (const a of this.arrows) {
      if (a.stuck > 0) {
        a.stuck -= dt;
        a.sprite.setAlpha(Math.min(1, a.stuck * 3));
        if (a.stuck <= 0) a.life = 0;
        continue;
      }
      a.x += a.vx * dt;
      a.y += a.vy * dt;
      a.life -= dt;

      const offscreen = a.y < cam.scrollY - 40 || a.y > bottom || a.x < 0 || a.x > C.GAME_WIDTH;
      if (offscreen) a.life = 0;
      if (a.life <= 0) continue;

      if (this.obstacles.some((o) => Math.hypot(o.x - a.x, o.y - a.y) < o.r) || this.terrain.blocksShot(a.x, a.y)) {
        a.stuck = 0.6;
        a.shadow.setVisible(false);
        this.sparks.particleTint = 0xfff0c0;
        this.sparks.explode(3, a.x, a.y - ARROW_HEIGHT);
        continue;
      }

      for (const e of this.enemies) {
        if (e.dead || a.hits.includes(e) || isHidden(e) || (e.kind === 'boss' && !e.awake)) continue;
        if (Math.hypot(e.x - a.x, e.y - a.y) > e.radius + C.ARROW_RADIUS) continue;
        if (isShielded(e) || bossDeflects(e, a.x - a.vx * 0.02, a.y - a.vy * 0.02) || (e.kind === 'dummy' && this.tutorial && !this.tutorial.canHitDummy(a.mouse))) {
          this.deflectArrow(a, e);
          break;
        }
        a.hits.push(e);
        const speed = Math.hypot(a.vx, a.vy);
        this.run.stats.hits += 1;
        if (this.has('frostArrows')) e.slow = Math.max(e.slow, C.FROST_ARROW_SLOW_TIME);
        this.hitEnemy(e, a.damage, a.vx / speed, a.vy / speed, 'arrow');
        if (a.pierce > 0) {
          a.pierce -= 1;
        } else if (a.bounces > 0) {
          a.bounces -= 1;
          this.redirectArrow(a);
        } else {
          a.life = 0;
        }
        break;
      }

      // Первые доли секунды стрела вытянута — так читается скорость; плюс короткий след.
      const fresh = Math.max(0, a.life - (C.ARROW_LIFETIME - C.ARROW_STRETCH_TIME)) / C.ARROW_STRETCH_TIME;
      a.sprite.setPosition(a.x, a.y - ARROW_HEIGHT).setScale(1 + fresh * 0.9, 1 - fresh * 0.2).setDepth(C.DEPTH.world + a.y);
      if (showTrail && a.x >= cam.scrollX && a.x <= right) {
        this.arrowTrail.emitParticleAt(a.x, a.y - ARROW_HEIGHT, 1);
      }
      a.shadow.setPosition(a.x, a.y);
    }
    this.arrows = this.arrows.filter((a) => {
      if (a.life > 0 || a.stuck > 0) return true;
      a.sprite.destroy();
      a.shadow.destroy();
      return false;
    });
  }

  /** Стрела отскакивает от панциря и падает. */
  private deflectArrow(a: Arrow, e: Enemy): void {
    a.life = 0;
    e.squash = 0.12;
    sfx.block();
    this.sparks.particleTint = 0xd8e2ea;
    this.sparks.explode(5, a.x, a.y - ARROW_HEIGHT);
    if (Math.random() < 0.3) this.popText(e.x, e.y - 40, 'x', '#d8e2ea', 16);
  }

  private redirectArrow(a: Arrow): void {
    const next = this.nearestEnemy(a.x, a.y, 320, a.hits);
    if (!next) {
      a.life = 0;
      return;
    }
    const angle = Math.atan2(next.y - a.y, next.x - a.x);
    a.vx = Math.cos(angle) * C.ARROW_SPEED;
    a.vy = Math.sin(angle) * C.ARROW_SPEED;
    a.life = C.ARROW_LIFETIME;
    a.sprite.setRotation(angle);
    this.sparks.particleTint = 0x7fb8ff;
    this.sparks.explode(4, a.x, a.y - ARROW_HEIGHT);
  }

  // ===========================================================================
  // Активная броня и пассивки
  // ===========================================================================

  private updateArmor(dt: number): void {
    const run = this.run;
    if (run.regen > 0 && run.hp < run.maxHp) run.hp = Math.min(run.maxHp, run.hp + run.regen * dt);
    this.updateOrbit(dt);
    this.updateShield(dt);
    if (this.has('lightning')) this.updateLightning(dt);
  }

  /**
   * Стрелы-ласточки: сами носятся от врага к врагу с инерцией (виражи, петли),
   * ранят всех, через кого пролетают, и сбивают вражеские снаряды. Без врагов — возвращаются на орбиту.
   */
  private updateOrbit(dt: number): void {
    const p = this.player;
    const n = this.run.orbit;
    while (p.swallows.length < n) {
      p.swallows.push({
        x: p.x, y: p.y, vx: 0, vy: 0, target: null, last: null, docked: true,
        sprite: this.add.image(p.x, p.y, 'arrow').setOrigin(0.5),
      });
    }
    if (n === 0) return;
    p.orbitAngle += C.ORBIT_SPEED * dt;
    p.swallows.forEach((s, i) => {
      const a = p.orbitAngle + (i / n) * Math.PI * 2;
      const slotX = p.x + Math.cos(a) * C.ORBIT_RADIUS;
      const slotY = p.y + Math.sin(a) * C.ORBIT_RADIUS * 0.75;
      this.steerSwallow(s, slotX, slotY, dt);
      this.swallowHits(s);
      const angle = s.docked ? a + Math.PI / 2 : Math.atan2(s.vy, s.vx);
      s.sprite.setPosition(s.x, s.y - ARROW_HEIGHT).setRotation(angle).setDepth(C.DEPTH.world + s.y);
      if (!s.docked && this.game.loop.frame % 2 === 0) this.arrowTrail.emitParticleAt(s.x, s.y - ARROW_HEIGHT, 1);
    });
  }

  /** Цель ласточки: ближайший к ней враг рядом с героем, по возможности не тот, кого она только что ударила. */
  private pickSwallowTarget(s: Swallow): Enemy | null {
    const p = this.player;
    let best: Enemy | null = null;
    let bestD = Infinity;
    for (const e of this.enemies) {
      if (e.dead || !e.awake || isHidden(e) || isShielded(e)) continue;
      if (Math.hypot(e.x - p.x, e.y - p.y) > C.SWALLOW_HUNT_RANGE) continue;
      const d = Math.hypot(e.x - s.x, e.y - s.y) + (e === s.last ? 400 : 0);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  private steerSwallow(s: Swallow, slotX: number, slotY: number, dt: number): void {
    const p = this.player;
    const t = s.target;
    const lost = !t || t.dead || isHidden(t) || Math.hypot(t.x - p.x, t.y - p.y) > C.SWALLOW_HUNT_RANGE * 1.3;
    if (lost) s.target = this.pickSwallowTarget(s);

    if (s.target) {
      s.docked = false;
      // Поворот с ограниченным ускорением, а не прямой полёт: на скорости ласточка
      // проскакивает цель и закладывает вираж, но всегда к ней сходится (не кружит вечно).
      const dx = s.target.x - s.x;
      const dy = s.target.y - s.y;
      const d = Math.hypot(dx, dy) || 1;
      const steerX = (dx / d) * C.SWALLOW_MAX_SPEED - s.vx;
      const steerY = (dy / d) * C.SWALLOW_MAX_SPEED - s.vy;
      const steer = Math.hypot(steerX, steerY) || 1;
      const k = Math.min(1, (C.SWALLOW_ACCEL * dt) / steer);
      s.vx += steerX * k;
      s.vy += steerY * k;
    } else if (s.docked) {
      s.vx = (slotX - s.x) / Math.max(dt, 1e-3);
      s.vy = (slotY - s.y) / Math.max(dt, 1e-3);
      s.x = slotX;
      s.y = slotY;
      return;
    } else {
      // Возврат на орбиту пружиной: подлетает, чуть проскакивает и садится.
      s.vx += ((slotX - s.x) * C.SWALLOW_RETURN_K - s.vx * C.SWALLOW_RETURN_DAMP) * dt;
      s.vy += ((slotY - s.y) * C.SWALLOW_RETURN_K - s.vy * C.SWALLOW_RETURN_DAMP) * dt;
      if (Math.hypot(slotX - s.x, slotY - s.y) < 14 && Math.hypot(s.vx - p.vx, s.vy - p.vy) < 220) s.docked = true;
    }
    s.x += s.vx * dt;
    s.y += s.vy * dt;
  }

  private swallowHits(s: Swallow): void {
    for (const e of this.enemies) {
      if (e.dead || !e.awake || isHidden(e) || isShielded(e)) continue;
      if (Math.hypot(e.x - s.x, e.y - s.y) > e.radius + 8) continue;
      if (this.levelTime - (this.orbitHitAt.get(e) ?? -99) < C.ORBIT_HIT_COOLDOWN) continue;
      this.orbitHitAt.set(e, this.levelTime);
      const speed = Math.hypot(s.vx, s.vy) || 1;
      this.hitEnemy(e, C.ORBIT_DAMAGE * this.run.damageMul, s.vx / speed, s.vy / speed);
      if (e === s.target) {
        // Ударила цель — летит к следующей, а лёгкий боковой толчок даёт пируэт.
        s.last = e;
        s.target = null;
        const side = Math.random() < 0.5 ? 1 : -1;
        const nx = -s.vy / speed;
        const ny = s.vx / speed;
        s.vx += nx * side * 260;
        s.vy += ny * side * 260;
      }
    }
    for (const shot of this.shots) {
      if (shot.high || shot.life <= 0 || Math.hypot(shot.x - s.x, shot.y - s.y) > 16) continue;
      shot.life = 0;
      this.run.stats.dodges += 1;
      this.sparks.particleTint = 0xffe07f;
      this.sparks.explode(4, shot.x, shot.y - 8);
    }
  }

  private shieldCooldown(): number {
    return C.SHIELD_COOLDOWNS[Math.min(this.run.shield, C.SHIELD_COOLDOWNS.length) - 1];
  }

  private updateShield(dt: number): void {
    const p = this.player;
    if (this.run.shield <= 0) return;
    if (!p.shieldReady) {
      p.shieldTimer -= dt;
      if (p.shieldTimer <= 0) {
        p.shieldReady = true;
        sfx.select();
      }
    }
    const pulse = 0.35 + Math.sin(this.time.now / 200) * 0.1;
    p.shieldRing
      .setPosition(p.x, p.y - 18)
      .setAlpha(p.shieldReady ? pulse : 0)
      .setScale(0.42, 0.42)
      .setDepth(C.DEPTH.world + p.y + 2);
  }

  /** Щит поглощает удар. Возвращает true, если удар заблокирован. */
  private tryShieldBlock(): boolean {
    const p = this.player;
    if (!p.shieldReady) return false;
    p.shieldReady = false;
    p.shieldTimer = this.shieldCooldown();
    p.invuln = 0.5;
    sfx.block();
    this.sparks.particleTint = 0x7fd8ff;
    this.sparks.explode(14, p.x, p.y - 18);
    const ring = this.add.image(p.x, p.y - 18, 'ring').setTint(0x7fd8ff).setScale(0.42).setDepth(C.DEPTH.overlay - 12);
    this.tweens.add({ targets: ring, scale: 1.4, alpha: 0, duration: 320, onComplete: () => ring.destroy() });
    return true;
  }

  private updateLightning(dt: number): void {
    const p = this.player;
    p.lightningTimer -= dt;
    if (p.lightningTimer > 0) return;
    const target = this.nearestEnemy(p.x, p.y, C.LIGHTNING_RANGE, []);
    if (!target) return;
    p.lightningTimer = C.LIGHTNING_INTERVAL;
    this.drawLightning(p.x, p.y - 30, target.x, target.y - 16);
    sfx.zap();
    this.hitEnemy(target, C.LIGHTNING_DAMAGE * this.run.damageMul, 0, 0);
  }

  private drawLightning(x1: number, y1: number, x2: number, y2: number): void {
    const g = this.add.graphics().setDepth(C.DEPTH.overlay - 9);
    const segments = 7;
    g.lineStyle(4, 0xfff07f, 1).beginPath().moveTo(x1, y1);
    for (let i = 1; i < segments; i++) {
      const t = i / segments;
      g.lineTo(x1 + (x2 - x1) * t + Phaser.Math.Between(-14, 14), y1 + (y2 - y1) * t + Phaser.Math.Between(-14, 14));
    }
    g.lineTo(x2, y2).strokePath();
    this.tweens.add({ targets: g, alpha: 0, duration: 220, onComplete: () => g.destroy() });
    this.sparks.particleTint = 0xfff07f;
    this.sparks.explode(8, x2, y2);
  }

  private explode(x: number, y: number): void {
    const ring = this.add.image(x, y, 'ring').setTint(0xff8a3f).setScale(0.2).setDepth(C.DEPTH.overlay - 12);
    this.tweens.add({ targets: ring, scale: (C.EXPLOSION_RADIUS * 2) / 128, alpha: 0, duration: 260, onComplete: () => ring.destroy() });
    this.chunks.particleTint = 0xff8a3f;
    this.chunks.explode(10, x, y - 10);
    for (const e of [...this.enemies]) {
      if (e.dead || isHidden(e) || Math.hypot(e.x - x, e.y - y) > C.EXPLOSION_RADIUS) continue;
      this.hitEnemy(e, C.EXPLOSION_DAMAGE * this.run.damageMul, e.x - x, e.y - y);
    }
  }

  // ===========================================================================
  // Враги
  // ===========================================================================

  private updateEnemies(dt: number): void {
    const p = this.player;
    const cam = this.cameras.main;
    this.world.playerX = p.x;
    this.world.playerY = p.y;
    const pr = this.playerRadius();
    this.aimLines.clear();

    for (const e of this.enemies) {
      if (e.dead) continue;
      if (e.kind !== 'boss' && this.isOnScreen(e.y)) this.seenEnemies.add(e);
      if (!e.awake) {
        if (e.kind !== 'boss' && this.levelTime > C.START_GRACE && e.y > cam.scrollY + C.WAKE_INSET && e.y < cam.scrollY + this.worldViewH()
          && this.enemySees(e)) this.wake(e);
        // Спящий враг за экраном: просто прячем, без анимации.
        if (!e.awake && !this.isOnScreen(e.y)) {
          e.sprite.setVisible(false);
          e.shadow.setVisible(false);
          continue;
        }
        this.syncEnemy(e, dt);
        continue;
      }

      const mul = e.slow > 0 ? C.FROST_SLOW_MUL : 1;
      e.slow -= dt;
      this.updatePoison(e, dt);
      if (e.dead) continue;

      e.bumped = false;
      const power = this.strengthOf(e);
      if (this.enemySees(e)) {
        this.shooter = e;
        thinkEnemy(e, this.world, dt * mul);
        this.shooter = null;
      } else {
        // Героя за скалой не видно — враг стоит и ждёт, не стреляет.
        e.vx = 0;
        e.vy = 0;
      }
      this.moveEnemy(e, (e.vx * mul * power + e.kx) * dt, (e.vy * mul * power + e.ky) * dt);
      const damp = Math.max(0, 1 - dt * 10);
      e.kx *= damp;
      e.ky *= damp;

      if (e.kind === 'sniper' && e.state === 'aim') this.drawAimLine(e);

      const reach = e.radius + pr - 4;
      const canBite = e.damage > 0 && e.hop < 8 && !isHidden(e) && !isBossStunned(e);
      if (canBite && Math.abs(e.x - p.x) < reach && Math.abs(e.y - p.y) < reach && Math.hypot(e.x - p.x, e.y - p.y) < reach) {
        this.applyThorns(e);
        this.hurtPlayer(e.damage * power, this.causeOf(e), e.x, e.y);
      }
      this.syncEnemy(e, dt);
    }

    this.separateEnemies();
    this.enemies = this.enemies.filter((e) => !e.dead);
  }

  /** Видит ли враг героя (скалы закрывают обзор). Проверка раз в 0.25 с — она не бесплатная. */
  private enemySees(e: Enemy): boolean {
    if (e.kind === 'boss') return true;
    const cached = this.sightCache.get(e);
    if (cached && this.levelTime - cached.at < 0.25) return cached.sees;
    const p = this.player;
    const sees = !this.terrain.lineBlocked(e.x, e.y, p.x, p.y);
    this.sightCache.set(e, { at: this.levelTime, sees });
    return sees;
  }

  /** Двигает врага мелкими шагами: быстрый враг не проскочит тонкую стену за один кадр. */
  private moveEnemy(e: Enemy, dx: number, dy: number): void {
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 10));
    for (let i = 0; i < steps; i++) {
      e.x += dx / steps;
      e.y += dy / steps;
      this.collideEnemy(e);
    }
  }

  /** Красный лазер снайпера: тонкий, пока целится, и толстый перед выстрелом. */
  private drawAimLine(e: Enemy): void {
    const locked = e.timer <= 0.35;
    const len = 900;
    this.aimLines
      .lineStyle(locked ? 3 : 1.5, 0xff3f3f, locked ? 0.85 : 0.45)
      .lineBetween(e.x, e.y - 10, e.x + Math.cos(e.aim) * len, e.y - 10 + Math.sin(e.aim) * len);
  }

  private wake(e: Enemy): void {
    e.awake = true;
    e.squash = 0.35;
    this.popText(e.x, e.y - 46, '!', '#ffd23f', 22);
  }

  private updatePoison(e: Enemy, dt: number): void {
    if (e.poison <= 0) return;
    e.poison -= dt;
    e.poisonTick -= dt;
    if (e.poisonTick > 0) return;
    e.poisonTick = 0.5;
    this.hitEnemy(e, C.POISON_DPS * 0.5 * this.run.damageMul, 0, 0, 'poison');
  }

  /** Шипы: враг, коснувшийся героя, ранится (не чаще раза в секунду). */
  private applyThorns(e: Enemy): void {
    if (this.run.thorns <= 0) return;
    if (this.levelTime - (this.thornsHitAt.get(e) ?? -99) < 1) return;
    this.thornsHitAt.set(e, this.levelTime);
    this.hitEnemy(e, C.THORNS_DAMAGE * this.run.thorns * this.run.damageMul, e.x - this.player.x, e.y - this.player.y);
  }

  private collideEnemy(e: Enemy): void {
    if (!e.flying && this.pushOutOfObstacles(e, e.radius * 0.8)) e.bumped = true;
    if (!e.flying && this.terrain.pushOut(e, e.radius * 0.8, true)) e.bumped = true;
    // Брёвна задерживают наземных врагов так же, как героя (летающие — над ними).
    if (!e.flying && e.kind !== 'boss') for (const beam of this.beams) this.pushOutOfBeam(e, e.radius * 0.7, beam);
    const minX = this.layout.minX + e.radius * 0.5;
    const maxX = this.layout.maxX - e.radius * 0.5;
    if (e.x < minX || e.x > maxX) {
      e.x = Phaser.Math.Clamp(e.x, minX, maxX);
      e.bumped = true;
    }
    if (e.kind === 'boss' && this.arena) {
      const top = this.arena.gateY + 90;
      const bottom = this.arena.bottom - 70;
      if (e.y < top || e.y > bottom) {
        e.y = Phaser.Math.Clamp(e.y, top, bottom);
        e.bumped = true;
      }
    }
  }

  private separateEnemies(): void {
    const list = this.enemies;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.dead || !a.awake) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (b.dead || !b.awake || a.flying !== b.flying) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const min = (a.radius + b.radius) * 0.85;
        if (Math.abs(dx) > min || Math.abs(dy) > min) continue;
        const d = Math.hypot(dx, dy) || 1;
        if (d >= min) continue;
        const push = (min - d) / 2;
        const wa = a.kind === 'boss' ? 0 : 1;
        const wb = b.kind === 'boss' ? 0 : 1;
        a.x -= (dx / d) * push * wa;
        a.y -= (dy / d) * push * wa;
        b.x += (dx / d) * push * wb;
        b.y += (dy / d) * push * wb;
      }
    }
  }

  private syncEnemy(e: Enemy, dt: number): void {
    e.flash -= dt;
    e.squash *= Math.max(0, 1 - dt * 9);
    const moving = Math.hypot(e.vx, e.vy) > 10;
    const fly = e.flying ? 20 + Math.sin(e.wobble * 6) * 5 : 0;
    const walk = moving && !e.flying ? Math.abs(Math.sin(e.wobble * 14)) * 2.5 : 0;
    const idle = !e.awake ? Math.sin(e.wobble + this.time.now / 400) * 0.03 : 0;
    const s = e.baseScale;

    e.sprite
      .setPosition(e.x, e.y - e.hop - fly - walk)
      .setScale(s * (1 + e.squash * 0.6 - idle), s * (1 - e.squash + idle))
      .setDepth(C.DEPTH.world + e.y);
    if (e.flying) e.sprite.setRotation(Math.sin(e.wobble * 12) * 0.12);
    else if (e.kind === 'boss') e.sprite.setRotation(0);

    if (e.kind === 'mole') this.syncMole(e, dt);
    if (isShielded(e)) e.sprite.setScale(s * 1.1, s * 0.7);
    if (isBossStunned(e)) this.syncStunnedBoss(e);
    if (e.kind === 'boss') {
      this.syncBurrow(e);
      this.drawBossFx(e);
    }

    // Замах перед атакой — мигание красным, чтобы успеть увернуться.
    const windup = e.state === 'windup' && Math.floor(this.time.now / 90) % 2 === 0;
    if (isHidden(e)) e.sprite.setTint(toColor(this.plan.biome.groundDark)).setTintMode(Phaser.TintModes.MULTIPLY);
    else if (isShielded(e)) e.sprite.setTint(0x9a9aa8).setTintMode(Phaser.TintModes.MULTIPLY);
    else if (e.flash > 0) e.sprite.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
    else if (isBossStunned(e)) e.sprite.setTint(0xfff0b0).setTintMode(Phaser.TintModes.MULTIPLY);
    else if (windup) e.sprite.setTint(0xff5a4a).setTintMode(Phaser.TintModes.FILL);
    else if (e.slow > 0) e.sprite.setTint(0x9fe0ff).setTintMode(Phaser.TintModes.MULTIPLY);
    else if (e.poison > 0) e.sprite.setTint(0xa8ff8a).setTintMode(Phaser.TintModes.MULTIPLY);
    else if (this.strengthOf(e) > 1) e.sprite.setTint(0xa8dcff).setTintMode(Phaser.TintModes.MULTIPLY);
    else if (this.strengthOf(e) < 1) e.sprite.setTint(0xb8b0c0).setTintMode(Phaser.TintModes.MULTIPLY);
    else e.sprite.setTint(0xffffff).setTintMode(Phaser.TintModes.MULTIPLY);

    const lift = Phaser.Math.Clamp((e.hop + fly) / 90, 0, 1);
    const size = e.radius * 3 * (1 - lift * 0.5);
    e.shadow.setPosition(e.x, e.y).setRotation(this.shadowAngle)
      .setDisplaySize(size, size * this.shadowLength).setAlpha(this.shadowAlpha * (1 - lift));

    // Под землёй и за пределами экрана тени не видны.
    const visible = this.isOnScreen(e.y);
    e.sprite.setVisible(visible);
    e.shadow.setVisible(visible && !isHidden(e));
  }

  /** Оглушённый босс покачивается, над головой кружат искры. */
  private syncStunnedBoss(e: Enemy): void {
    const t = this.time.now / 1000;
    e.sprite.setRotation(Math.sin(t * 7) * 0.1);
    if (Math.random() < 0.25) {
      const a = t * 6 + Math.random();
      this.sparks.particleTint = 0xffe066;
      this.sparks.emitParticleAt(e.x + Math.cos(a) * e.radius * 0.7, e.y - e.radius * 1.6 + Math.sin(a) * 8, 1);
    }
  }

  /** Зарывшийся босс — большой холмик песка, за ним пыль. */
  private syncBurrow(e: Enemy): void {
    const hidden = isHidden(e);
    const key = hidden ? 'mound' : biomeKey(this.plan.biome, 'boss');
    if (e.sprite.texture.key !== key) {
      e.sprite.setTexture(key).setOrigin(0.5, hidden ? 0.6 : 0.75);
      this.puff(e.x, e.y, toColor(this.plan.biome.groundLight), 12);
    }
    if (!hidden) return;
    e.sprite.setScale(2.6 + Math.sin(this.time.now / 60) * 0.1, 2.4);
    if (Math.random() < 0.5) this.dust.emitParticleAt(e.x + Phaser.Math.Between(-30, 30), e.y, 1);
  }

  /** Панцирь краба — дуга с той стороны, откуда стрелы отскакивают. Перевёрнутый краб — вверх ногами. */
  private drawBossFx(e: Enemy): void {
    const g = this.bossFx;
    const b = e.boss;
    if (!g || !b) return;
    g.clear();
    if (e.dead) return;
    if (b.id === 'tropics') {
      this.drawVines(g, e);
      return;
    }
    if (b.id !== 'shore') return;
    e.sprite.setFlipY(b.flipped);
    if (b.stun > 0) return;
    g.setDepth(C.DEPTH.world + e.y + 1);
    const r = e.radius + 10;
    const cy = e.y - e.radius * 0.45;
    g.lineStyle(9, toColor(this.plan.biome.boss.colorDark), 0.85);
    g.beginPath();
    g.arc(e.x, cy, r, b.facing - TUNING.bosses.crab.shellArc, b.facing + TUNING.bosses.crab.shellArc);
    g.strokePath();
    g.lineStyle(3, 0xfff0d0, 0.6);
    g.beginPath();
    g.arc(e.x, cy, r + 4, b.facing - TUNING.bosses.crab.shellArc * 0.8, b.facing + TUNING.bosses.crab.shellArc * 0.8);
    g.strokePath();
  }

  /** Лозы от бутонов к росянке: по ним видно, кого сбивать первым. */
  private drawVines(g: Phaser.GameObjects.Graphics, boss: Enemy): void {
    const t = this.time.now / 1000;
    g.setDepth(C.DEPTH.shadow + 0.5);
    for (const bud of this.enemies) {
      if (bud.dead || bud.kind !== 'bud') continue;
      const pulse = 0.45 + Math.sin(t * 5 + bud.x) * 0.25;
      g.lineStyle(5, 0x2f7d3a, 0.7);
      g.lineBetween(bud.x, bud.y, boss.x, boss.y);
      g.lineStyle(2, 0x7fff9f, pulse);
      g.lineBetween(bud.x, bud.y, boss.x, boss.y);
    }
  }

  private onBossStunned(e: Enemy, reason: StunReason): void {
    const text = { flip: 'Перевернулся!', wall: 'Оглушён!', rest: 'Выдохся!', buds: 'Бутоны сбиты!', pillar: 'Лёд вдребезги!', stuck: 'Застрял!' }[reason];
    this.popText(e.x, e.y - e.radius * 1.9, text, '#ffe066', 26);
    sfx.stun();
    this.bossStuns += 1;
    this.sparks.particleTint = 0xffe066;
    this.sparks.explode(16, e.x, e.y - e.radius);
  }

  /** Под землёй крот — бегущий холмик земли; наверху — сам крот. */
  private syncMole(e: Enemy, dt: number): void {
    const under = isHidden(e);
    const key = under ? 'mound' : 'mole';
    if (e.sprite.texture.key !== key) {
      e.sprite.setTexture(key);
      if (!under) this.puff(e.x, e.y, toColor(this.plan.biome.groundDark), 8);
    }
    if (under && e.awake && Math.random() < dt * 12) this.dust.emitParticleAt(e.x, e.y, 1);
  }

  private hitEnemy(e: Enemy, damage: number, dirX: number, dirY: number, source: HitSource = 'other'): void {
    if (e.dead || isHidden(e)) return;
    if (!e.awake && e.kind !== 'boss') this.wake(e);
    const isPoison = source === 'poison';
    const crit = source === 'arrow' && Math.random() < this.run.critChance;
    const bossMul = bossDamageMul(e);
    const dmg = Math.max(1, Math.round((damage * (crit ? 2 : 1) * bossMul) / this.strengthOf(e)));
    e.hp -= dmg;
    this.run.stats.damageDealt += dmg;
    if (crit) this.run.stats.crits += 1;
    e.flash = isPoison || e.kind === 'boss' ? 0.04 : 0.09;
    e.squash = isPoison ? 0.1 : 0.28;
    if (e.kind !== 'boss') {
      e.kx += dirX * 220;
      e.ky += dirY * 220;
    }
    if (!isPoison && this.has('poison')) e.poison = C.POISON_TIME;

    // По боссу в обороне цифры серые и мелкие, по оглушённому — оранжевые и крупные.
    const color = isPoison ? '#a8ff8a' : crit ? '#ffd23f' : bossMul > 1 ? '#ff9a3f' : bossMul < 1 ? '#b8b8c4' : '#ffffff';
    const size = isPoison ? 14 : crit || bossMul > 1 ? 24 : bossMul < 1 ? 15 : 18;
    this.popText(e.x + Phaser.Math.Between(-10, 10), e.y - 40 - e.hop, `${dmg}`, color, size);
    if (!isPoison) {
      sfx.hit();
      this.sparks.particleTint = 0xffffff;
      this.sparks.explode(4, e.x, e.y - 14);
    }
    if (e.hp <= 0) this.killEnemy(e);
  }

  private killEnemy(e: Enemy): void {
    e.dead = true;
    if (e.kind === 'dummy') {
      this.tutorial?.onDummyKilled(e);
    } else {
      this.run.kills += 1;
      const byKind = this.run.stats.killsByKind;
      byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;
    }
    const tint = enemyTint(e.kind);

    this.chunks.particleTint = tint;
    this.chunks.explode(e.kind === 'boss' ? 60 : 14, e.x, e.y - 16);
    this.sparks.particleTint = 0xfff6c0;
    this.sparks.explode(e.kind === 'boss' ? 30 : 6, e.x, e.y - 16);
    this.dust.explode(6, e.x, e.y);

    const sprite = e.sprite;
    sprite.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
    this.tweens.add({
      targets: sprite,
      scaleX: e.baseScale * 1.5,
      scaleY: e.baseScale * 0.2,
      alpha: 0,
      duration: 160,
      onComplete: () => sprite.destroy(),
    });
    e.shadow.destroy();

    const xpMul = e.kind === 'dummy' ? 1 : this.registerKill(e);
    const orbCount = Math.min(14, Math.ceil(e.xp / 2));
    for (let i = 0; i < orbCount; i++) this.spawnOrb(e.x, e.y, (e.xp * xpMul) / orbCount);

    sfx.kill();

    if (this.has('vampire') && this.run.hp < this.run.maxHp) {
      this.run.hp = Math.min(this.run.maxHp, this.run.hp + C.VAMPIRE_HEAL);
      this.popText(this.player.x, this.player.y - 50, `+${C.VAMPIRE_HEAL}`, '#7fff9f', 16);
    }
    if (this.has('adrenaline')) {
      this.player.stamina = Math.min(this.run.maxStamina, this.player.stamina + C.ADRENALINE_STAMINA);
    }
    if (this.has('explosive') && e.kind !== 'boss') this.explode(e.x, e.y);

    if (e.kind === 'blob' && !e.small) {
      for (const s of [-1, 1]) {
        const child = this.createEnemy('blob', e.x + s * 18, e.y, true);
        child.awake = true;
        child.kx = s * 200;
      }
    }

    if (e.kind === 'boss') this.onBossDefeated(e);
    // Последний бутон сбит — росянка беззащитна.
    if (e.kind === 'bud' && this.boss && !this.boss.dead && !this.enemies.some((o) => !o.dead && o.kind === 'bud')) {
      stunBoss(this.boss, this.world, TUNING.bosses.sundew.budsStun, 'buds');
    }
  }

  // ===========================================================================
  // Музыка: интенсивность по тому, что происходит
  // ===========================================================================

  private updateMusic(): void {
    const p = this.player;
    const near = this.enemies.filter((e) => !e.dead && e.awake && e.kind !== 'boss'
      && Math.abs(e.y - p.y) < 480 && Math.hypot(e.x - p.x, e.y - p.y) < 480).length;
    let intensity = this.plan.isTutorial ? 0 : 1;
    if (near >= 1) intensity = 2;
    if (near >= 4 || this.comboTier() >= 2) intensity = 3;
    // Погоня: предупреждение и волна — громче, чем бой.
    if (this.chase?.phase === 1) intensity = Math.max(intensity, 2);
    if (this.chase?.phase === 2 || this.lava) intensity = 3;
    const boss = !!(this.boss && this.arenaLocked && !this.boss.dead);
    music.set({
      biome: this.plan.biomeIndex,
      intensity,
      boss,
      enraged: boss && !!this.boss?.boss?.phase2,
      sparkle: this.comboTier() >= 2,
      ducked: this.mode !== 'play' && this.mode !== 'exit',
    });
  }

  // ===========================================================================
  // Счёт и серия убийств
  // ===========================================================================

  private comboTier(count = this.combo): number {
    let tier = 0;
    C.COMBO_TIERS.forEach((t, i) => { if (count >= t.at) tier = i; });
    return tier;
  }

  private comboMul(): number {
    return C.COMBO_TIERS[this.comboTier()].mul;
  }

  /** Убийство продлевает серию и приносит очки × множитель. Возвращает множитель опыта. */
  private registerKill(e: Enemy): number {
    const before = this.comboTier();
    this.combo += 1;
    this.comboTimer = C.COMBO_WINDOW;
    this.run.stats.bestCombo = Math.max(this.run.stats.bestCombo, this.combo);
    this.levelBestCombo = Math.max(this.levelBestCombo, this.combo);
    const tier = this.comboTier();
    const mul = this.comboMul();
    if (tier > before) {
      sfx.comboUp(tier);
      this.popText(this.player.x, this.player.y - 70, `×${mul}!`, tier >= 3 ? '#ff6a5a' : '#ffd23f', 26 + tier * 3);
    }
    this.addScore(e.xp * C.SCORE_PER_XP * mul);
    return 1 + (mul - 1) * C.COMBO_XP_SHARE;
  }

  private breakCombo(): void {
    if (this.combo >= C.COMBO_TIERS[1].at) {
      sfx.comboBreak();
      this.popText(this.player.x, this.player.y - 70, 'серия прервана', '#c8b8c8', 16);
    }
    this.combo = 0;
    this.comboTimer = 0;
  }

  private addScore(points: number): void {
    this.run.score += Math.round(points);
    this.hud.pulseScore();
  }

  // ===========================================================================
  // Метрики (события уходят в Яндекс Метрику, см. metrics.ts и EVENTS.md)
  // ===========================================================================

  private levelKind(): string {
    const p = this.plan;
    return p.isTutorial ? 'tutorial' : p.isBoss ? 'boss' : p.isChase ? 'chase' : 'normal';
  }

  private parTime(): number {
    return (this.plan.length / C.PLAYER_BASE_SPEED) * C.PAR_TIME_MUL;
  }

  /** Причина урона: враг по виду, босс по имени. */
  private causeOf(e: Enemy | null): string {
    if (!e) return 'unknown';
    return e.kind === 'boss' ? `boss:${e.boss?.id ?? 'boss'}` : `enemy:${e.kind}`;
  }

  private trackLevelStart(): void {
    const run = this.run;
    enterRun(run.seed, {
      start_level: run.level,
      resumed: run.stats.time > 0,
      from_checkpoint: run.stats.deaths > 0,
      tutorial: tutorialGroup(),
    });
    this.levelStart = { kills: run.kills, rolls: run.stats.rolls, score: run.score };
    this.levelStartStats = { arrows: run.stats.arrows, hits: run.stats.hits, dodges: run.stats.dodges };
    this.prevPlayerY = this.player.y;
    setLevel(run.level, this.levelKind());
    track('level_start', {
      level: run.level, biome: this.plan.biome.name, kind: this.levelKind(),
      enemies_total: this.plan.enemyCount, par_time_s: Math.round(this.parTime()),
    });
  }

  /** Один раз за уровень: прошёл, умер или вышел через паузу. */
  private trackLevelEnd(result: 'cleared' | 'died' | 'quit'): void {
    if (this.levelEnded) return;
    this.levelEnded = true;
    const run = this.run;
    const seen = [...this.seenEnemies];
    const others = this.enemies.filter((e) => e.kind !== 'boss');
    track('level_end', {
      level: run.level, kind: this.levelKind(), result, tutorial: tutorialGroup(),
      duration_s: Math.round(this.levelTime),
      enemies_total: others.length,
      enemies_seen: seen.length,
      enemies_killed: run.kills - this.levelStart.kills,
      enemies_bypassed: seen.filter((e) => !e.dead).length,
      damage_taken: run.stats.damageTaken - this.levelStartDamage,
      hp_left_pct: Math.max(0, Math.round((run.hp / run.maxHp) * 100)),
      rolls: run.stats.rolls - this.levelStart.rolls,
      score_gained: Math.round(run.score - this.levelStart.score),
      best_combo: this.levelBestCombo,
      ...this.playParams(),
    });
  }

  /** Счётчики «как играет» плюс меткость и уклонения с начала уровня. */
  private playParams(): Record<string, number> {
    const s = this.run.stats;
    const arrows = s.arrows - this.levelStartStats.arrows;
    return {
      ...this.play,
      space_hold_s: Math.round(this.play.space_hold_s * 10) / 10,
      accuracy: arrows > 0 ? Math.round(((s.hits - this.levelStartStats.hits) / arrows) * 100) / 100 : 0,
      rolls_dodged: s.dodges - this.levelStartStats.dodges,
    };
  }

  /** Нажатия и отпускания пробела (тык или зажатие) и нажатия приседа. */
  private trackInput(): void {
    if (this.touch) return;
    const space = this.keys.fire.isDown;
    if (space && this.spaceDownAt < 0) this.spaceDownAt = this.levelTime;
    if (!space && this.spaceDownAt >= 0) {
      const held = this.levelTime - this.spaceDownAt;
      this.spaceDownAt = -1;
      if (held < C.SPACE_TAP_MAX) this.play.space_taps += 1;
      else this.play.space_holds += 1;
      this.play.space_hold_s += held;
    }
    const crouch = this.keys.crouch.isDown || this.keys.crouch2.isDown || this.input.activePointer.rightButtonDown();
    if (crouch && !this.crouchHeld) this.play.crouch_presses += 1;
    this.crouchHeld = crouch;
  }

  /** Как прошёл бревно (присед или перекат) и сколько раз упёрся в него. */
  private trackBeams(bumped: boolean): void {
    const p = this.player;
    if (bumped && !this.bumping) this.play.beams_bumped += 1;
    this.bumping = bumped;
    if (this.touch?.crouching && !this.crouchHeld) this.play.crouch_presses += 1;
    if (this.touch) this.crouchHeld = this.touch.crouching;
    for (const beam of this.beams) {
      if (this.prevPlayerY > beam.y && p.y <= beam.y && p.x >= beam.x1 && p.x <= beam.x2) {
        this.play[p.roll > 0 ? 'beams_rolled' : 'beams_crawled'] += 1;
      }
    }
    this.prevPlayerY = p.y;
  }

  /** Шаг обучения: время на него и попытки (выстрелы, перекаты или упирания в бревно — по шагу). */
  private trackTutorialStep(step: StepId, index: number): void {
    const before = this.tutorialStepPlay;
    const rolls = this.run.stats.rolls - this.tutorialStepRolls;
    const attempts = step === 'aim' ? this.play.shots_mouse - before.shots_mouse
      : step === 'shoot' ? this.play.shots - before.shots
      : step === 'roll' ? rolls
      : this.play.beams_bumped - before.beams_bumped + 1;
    track('tutorial_step', { step_id: step, step_index: index, step_time_s: Math.round(this.levelTime - this.tutorialStepAt), attempts });
    this.tutorialStepAt = this.levelTime;
    this.tutorialStepPlay = { ...this.play };
    this.tutorialStepRolls = this.run.stats.rolls;
  }

  private trackTutorialEnd(result: 'completed' | 'skipped'): void {
    if (this.tutorialTracked) return;
    this.tutorialTracked = true;
    saveTutorialResult(result);
    track('tutorial_end', {
      result,
      skipped_at_step: result === 'skipped' ? this.tutorial?.currentStep ?? null : null,
      duration_s: Math.round(this.levelTime),
      ...this.playParams(),
    });
  }

  private trackBossEnd(result: 'win' | 'death', mastery: string): void {
    const boss = this.boss;
    if (!boss || !this.arenaLocked) return;
    track('boss_end', {
      boss_id: boss.boss?.id ?? 'boss', result,
      duration_s: Math.round(this.levelTime - this.bossStartTime),
      stuns: this.bossStuns,
      boss_hp_left_pct: boss.dead ? 0 : Math.round((boss.hp / boss.maxHp) * 100),
      mastery,
    });
  }

  /** Выбор карточки: что предлагали, что взяли и какой по счёту уровень этого улучшения. */
  private trackChoice(source: 'levelup' | 'boss_bonus' | 'mastery', offered: { id: string }[], picked: string): void {
    track('upgrade_choice', {
      level: this.run.level, source,
      offered: offered.map((o) => o.id), picked,
      picked_rank: [...this.run.upgrades, ...this.run.abilities].filter((id) => id === picked).length,
      pick_index: offered.findIndex((o) => o.id === picked),
    });
  }

  private trackRunEnd(result: 'victory' | 'death'): void {
    const run = this.run;
    track('run_end', {
      result, max_level: run.level, bosses_beaten: run.stats.bosses,
      score: Math.round(run.score), total_time_s: Math.round(run.stats.time), deaths: run.stats.deaths,
    });
  }

  private trackDeath(): void {
    const run = this.run;
    track('death', {
      level: run.level, kind: this.levelKind(), cause: this.lastHitCause,
      progress_pct: Math.min(100, Math.round((this.levelClimb / this.plan.length) * 100)),
      time_in_level_s: Math.round(this.levelTime),
    });
    if (this.boss && !this.boss.dead) this.trackBossEnd('death', 'none');
    this.trackLevelEnd('died');
    if (!run.checkpoint) this.trackRunEnd('death');
  }

  /** Бонус у флага: за прохождение, без урона и за скорость — молча, только счёт в углу вспыхивает. */
  private levelBonus(): void {
    if (this.plan.isTutorial) return;
    const noHit = this.run.stats.damageTaken === this.levelStartDamage;
    const par = this.parTime();
    const fast = this.plan.isBoss ? 0 : Math.max(0, Math.round(par - this.levelTime)) * C.SCORE_PER_SECOND;
    const total = C.SCORE_LEVEL + (noHit ? C.SCORE_NO_HIT : 0) + fast;
    this.addScore(total);
  }

  // ===========================================================================
  // Погоня: стихия поднимается снизу волнами
  // ===========================================================================

  private startChase(): void {
    const progress = (this.plan.level - 1) / (C.LEVELS_PER_SEASON - 1);
    this.chase = new Chase(this, this.plan.biome.id, progress, this.plan.length + 120);
  }

  private updateChase(dt: number): void {
    const chase = this.chase;
    if (!chase) return;
    const cam = this.cameras.main;
    const camBottom = cam.scrollY + this.worldViewH();
    const event = chase.update(dt, camBottom, C.EXIT_Y + C.SAFE_EXIT);
    if (event === 'surge') this.splashChase(chase, 24);
    if (event === 'calm') this.onWaveEnd(chase);
    if (chase.phase === 2 && Math.random() < dt * 25) this.splashChase(chase, 1);
    if (chase.phase === 2 && Math.random() < dt * chase.profile.debris) this.throwDebris(chase);

    const p = this.player;
    if (p.y > chase.surfaceAt(p.x) - 4) {
      // Перекат сквозь кромку — честный уход от удара, серия не сбрасывается.
      if (p.roll <= 0) chase.touched = true;
      this.hurtPlayer(Math.round(this.run.maxHp * TUNING.chase.hit), `chase:${chase.hazard}`, p.x, p.y + 60);
    }
    this.drownInChase(chase);
    chase.draw(camBottom);
  }

  /** Ком (снег, камень, лава) вылетает из кромки вперёд — уворачиваться прямо на бегу. */
  private throwDebris(chase: Chase): void {
    const cam = this.cameras.main;
    const x = Phaser.Math.Clamp(this.player.x + Phaser.Math.Between(-260, 260), cam.scrollX + 40, cam.scrollX + this.worldViewW() - 40);
    // Если стихия ещё под экраном — ком вылетает из-за нижнего края.
    const y = Math.min(chase.surfaceAt(x) - 10, cam.scrollY + this.worldViewH() + 30);
    this.fireShot(x, y, -Math.PI / 2 + Phaser.Math.FloatBetween(-0.35, 0.35), Phaser.Math.Between(240, 320), false);
    this.chunks.particleTint = chase.edgeColor;
    this.chunks.explode(5, x, y);
  }

  /** Брызги по кромке стихии в пределах экрана. */
  private splashChase(chase: Chase, count: number): void {
    const cam = this.cameras.main;
    this.chunks.particleTint = chase.edgeColor;
    for (let i = 0; i < count; i++) {
      const x = cam.scrollX + Math.random() * this.worldViewW();
      this.chunks.emitParticleAt(x, chase.surfaceAt(x) - 6, 1);
    }
  }

  /** Волна закончилась: если не задела — награда, растущая с серией чистых волн. */
  private onWaveEnd(chase: Chase): void {
    const p = this.player;
    if (chase.streak === 0) {
      this.popText(p.x, p.y - 60, 'Задело волной · серия сброшена', '#ffb0a0', 16);
      return;
    }
    const xp = this.run.xpNeeded * TUNING.chase.rewardFraction * chase.streak;
    const count = 4 + chase.streak * 2;
    for (let i = 0; i < count; i++) this.spawnOrb(p.x, p.y - 30, xp / count);
    sfx.waveClear(chase.streak);
    this.addScore(C.SCORE_WAVE * chase.streak);
    this.sparks.particleTint = chase.edgeColor;
    this.sparks.explode(10 + chase.streak * 4, p.x, p.y - 20);
    const title = chase.streak >= C.CHASE_MAX_STREAK ? 'Неуловимый!' : 'Волна позади!';
    this.popText(p.x, p.y - 64, `${title} ×${chase.streak}`, '#9cffd6', 22);
  }

  /** Стихия глотает наземных врагов и опыт, до которого не успели добежать. */
  private drownInChase(chase: Chase): void {
    for (const e of this.enemies) {
      if (!e.dead && !e.flying && e.kind !== 'boss' && e.y > chase.y + 24) this.drownEnemy(e, chase);
    }
    for (const o of this.orbs) {
      if (o.value > 0 && o.y > chase.y + 12) {
        o.value = 0;
        o.sprite.destroy();
        o.shadow.destroy();
      }
    }
  }

  /** Враг уходит под стихию: без опыта и без зачёта в убийства. */
  private drownEnemy(e: Enemy, chase: Chase): void {
    e.dead = true;
    this.chunks.particleTint = chase.edgeColor;
    this.chunks.explode(6, e.x, e.y - 8);
    const sprite = e.sprite;
    this.tweens.add({ targets: sprite, y: sprite.y + 14, scaleY: e.baseScale * 0.3, alpha: 0, duration: 260, onComplete: () => sprite.destroy() });
    e.shadow.destroy();
  }

  // ===========================================================================
  // Снаряды врагов и взрывы
  // ===========================================================================

  private fireShot(x: number, y: number, angle: number, speed: number, high: boolean): void {
    const sprite = this.add.image(x, y, high ? 'shot_high' : 'shot_low');
    const shadow = this.add.image(x, y, 'shadow').setDepth(C.DEPTH.shadow).setScale(high ? 0.3 : 0.35, high ? 0.22 : 0.3);
    this.shots.push({
      x, y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      high,
      damage: Math.round((high ? 14 : 10) * this.damageScale() * this.shooterStrength()),
      life: SHOT_LIFETIME,
      sprite, shadow, dodged: false, cause: this.causeOf(this.shooter),
    });
    if (this.time.now - this.lastShotSfx > 70) {
      this.lastShotSfx = this.time.now;
      sfx.enemyShot(high);
    }
  }

  private updateShots(dt: number): void {
    const p = this.player;
    const cam = this.cameras.main;
    const pr = this.playerRadius();
    const t = this.time.now / 1000;

    for (const s of this.shots) {
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.life -= dt;
      if (s.y > cam.scrollY + this.worldViewH() + 60 || s.y < cam.scrollY - 200 || s.x < 0 || s.x > C.GAME_WIDTH) s.life = 0;
      if (!s.high && (this.obstacles.some((o) => Math.hypot(o.x - s.x, o.y - s.y) < o.r) || this.terrain.blocksShot(s.x, s.y))) {
        s.life = 0;
        this.dust.explode(3, s.x, s.y);
      }
      if (s.life <= 0) continue;

      if (Math.hypot(s.x - p.x, s.y - p.y) < pr + C.ENEMY_SHOT_RADIUS) {
        const ducked = s.high && p.crouch;
        if (!ducked && p.roll <= 0 && p.invuln <= 0) {
          this.hurtPlayer(s.damage, s.cause, s.x, s.y);
          s.life = 0;
          continue;
        }
        // Пролетел над присевшим или сквозь перекат — засчитываем уклонение.
        if (!s.dodged && (ducked || p.roll > 0)) {
          s.dodged = true;
          this.run.stats.dodges += 1;
        }
      }
      const h = s.high ? C.HIGH_SHOT_HEIGHT : 8;
      s.sprite.setPosition(s.x, s.y - h).setDepth(C.DEPTH.world + s.y + (s.high ? 40 : 0)).setScale(1 + Math.sin(t * 20 + s.x) * 0.08);
      s.shadow.setPosition(s.x, s.y);
    }
    this.shots = this.shots.filter((s) => {
      if (s.life > 0) return true;
      s.sprite.destroy();
      s.shadow.destroy();
      return false;
    });
  }

  /** Убирает все вражеские снаряды сразу (после победы над боссом). */
  private clearShots(): void {
    for (const s of this.shots) {
      this.sparks.particleTint = s.high ? 0xffb03f : 0xd27bff;
      this.sparks.explode(2, s.x, s.y);
      s.sprite.destroy();
      s.shadow.destroy();
    }
    this.shots = [];
  }

  private spawnBlast(x: number, y: number, r: number, delay: number): void {
    const fill = this.add.image(x, y, 'disc').setTint(0xff3f3f).setScale(0).setDepth(C.DEPTH.pool + 1);
    const ring = this.add.image(x, y, 'ring').setTint(0xff3f3f).setScale((r * 2) / 128).setDepth(C.DEPTH.pool + 1).setAlpha(0.8);
    this.blasts.push({ x, y, r, timer: delay, delay, ring, fill, power: this.shooterStrength(), cause: this.causeOf(this.shooter) });
    sfx.telegraph();
  }

  private updateBlasts(dt: number): void {
    const p = this.player;
    for (const b of this.blasts) {
      b.timer -= dt;
      b.fill.setScale(((1 - b.timer / b.delay) * b.r * 2) / 128);
      b.ring.setAlpha(0.5 + Math.sin(this.time.now / 50) * 0.3);
      if (b.timer > 0) continue;

      sfx.boom();
      this.cameras.main.shake(160, 0.01 * C.BOSS_SHAKE_MUL);
      this.chunks.particleTint = 0xff7a2f;
      this.chunks.explode(16, b.x, b.y);
      this.dust.explode(10, b.x, b.y);
      if (Math.hypot(p.x - b.x, p.y - b.y) < b.r + C.PLAYER_RADIUS) {
        this.hurtPlayer(Math.round(20 * this.damageScale() * b.power), b.cause, b.x, b.y);
      }
    }
    this.blasts = this.blasts.filter((b) => {
      if (b.timer > 0) return true;
      b.ring.destroy();
      b.fill.destroy();
      return false;
    });
  }

  // ===========================================================================
  // Опыт
  // ===========================================================================

  private spawnOrb(x: number, y: number, value: number): void {
    const a = Math.random() * Math.PI * 2;
    const speed = 60 + Math.random() * 160;
    this.orbs.push({
      x, y,
      vx: Math.cos(a) * speed,
      vy: Math.sin(a) * speed,
      z: 10, vz: 160 + Math.random() * 140,
      value, age: 0,
      sprite: this.add.image(x, y, 'orb'),
      shadow: this.add.image(x, y, 'shadow').setScale(0.22, 0.16).setDepth(C.DEPTH.shadow),
    });
  }

  /** pull — с какого расстояния опыт летит к герою (по умолчанию обычный радиус × магнит). */
  private updateOrbs(dt: number, pull = C.XP_MAGNET_RADIUS * this.run.magnetMul): void {
    const p = this.player;
    this.pickupStreakTimer -= dt;
    if (this.pickupStreakTimer <= 0) this.pickupStreak = 0;

    for (const o of this.orbs) {
      // Опыт, который уже проглотила стихия погони.
      if (o.value <= 0) continue;
      o.age += dt;
      o.vz -= ORB_GRAVITY * dt;
      o.z += o.vz * dt;
      if (o.z < 0) {
        o.z = 0;
        o.vz = -o.vz * 0.45;
      }

      const dx = p.x - o.x;
      const dy = p.y - o.y;
      const d = Math.hypot(dx, dy);
      if (o.age > 0.35 && d < pull) {
        const pull = 340 + o.age * 300;
        o.vx += ((dx / d) * pull - o.vx) * Math.min(1, dt * 8);
        o.vy += ((dy / d) * pull - o.vy) * Math.min(1, dt * 8);
      } else {
        const f = Math.max(0, 1 - dt * 3);
        o.vx *= f;
        o.vy *= f;
      }
      o.x += o.vx * dt;
      o.y += o.vy * dt;

      if (o.age > 0.3 && d < C.XP_PICKUP_RADIUS) {
        this.collectOrb(o);
        continue;
      }
      o.sprite
        .setPosition(o.x, o.y - 8 - o.z - Math.sin(o.age * 6) * 2)
        .setRotation(Math.sin(o.age * 5) * 0.3)
        .setDepth(C.DEPTH.world + o.y);
      o.shadow.setPosition(o.x, o.y);
    }
    this.orbs = this.orbs.filter((o) => o.value > 0);
  }

  private collectOrb(o: Orb): void {
    this.run.xp += o.value;
    this.run.stats.orbs += 1;
    o.value = 0;
    o.sprite.destroy();
    o.shadow.destroy();
    sfx.pickup(this.pickupStreak);
    this.pickupStreak += 1;
    this.pickupStreakTimer = 0.45;
    this.hud.pulseXp();
    this.sparks.particleTint = 0x9cffd6;
    this.sparks.emitParticleAt(this.player.x, this.player.y - 20, 1);

    while (this.run.xp >= this.run.xpNeeded) {
      this.run.xp -= this.run.xpNeeded;
      this.run.xpNeeded = this.computeXpNeeded();
      this.pendingUpgrades += 1;
    }
    if (this.pendingUpgrades > 0 && this.mode === 'play') {
      this.levelUpBurst();
      this.runChoices(() => this.resumePlay());
    }
  }

  private levelUpBurst(): void {
    const p = this.player;
    sfx.levelUp();
    this.sparks.particleTint = 0x9cffd6;
    this.sparks.explode(20, p.x, p.y - 20);
    const ring = this.add.image(p.x, p.y, 'ring').setTint(0x9cffd6).setScale(0.1).setDepth(C.DEPTH.overlay - 12);
    this.tweens.add({ targets: ring, scale: 2.2, alpha: 0, duration: 500, onComplete: () => ring.destroy() });
  }

  // ===========================================================================
  // Выбор усилений и абилок
  // ===========================================================================

  /** Показывает все накопленные выборы по очереди: сначала абилку за босса, потом усиления. */
  private runChoices(onDone: () => void): void {
    if (this.pendingAbility) {
      this.pendingAbility = false;
      const options = rollChoices(ABILITIES, this.run, this.bossBonus ? TUNING.bosses.bonusChoices : 3);
      if (options.length > 0) {
        this.mode = 'choice';
        const title = this.bossBonus ? `${this.bossBonus} Абилка на выбор из ${TUNING.bosses.bonusChoices}` : 'Награда за босса — новая абилка';
        showChoice(this, title, options, (c) => {
          c.apply(this.run);
          this.trackChoice(this.bossBonus ? 'mastery' : 'boss_bonus', options, c.id);
          this.runChoices(onDone);
        });
        return;
      }
    }
    if (this.pendingUpgrades > 0) {
      this.pendingUpgrades -= 1;
      this.mode = 'choice';
      const offered = rollChoices(UPGRADES, this.run);
      showChoice(this, 'Новое усиление', offered, (c) => {
        c.apply(this.run);
        this.run.upgrades.push(c.id);
        this.trackChoice('levelup', offered, c.id);
        if (c.id === 'shield') this.player.shieldReady = true;
        this.player.stamina = Math.min(this.player.stamina, this.run.maxStamina);
        this.runChoices(onDone);
      });
      return;
    }
    onDone();
  }

  private resumePlay(): void {
    this.mode = 'play';
    this.mouseShotQueued = false;
    this.player.invuln = Math.max(this.player.invuln, 0.8);
  }

  // ===========================================================================
  // Босс, выход, смерть
  // ===========================================================================

  private checkArena(): void {
    if (!this.arena || !this.boss || this.arenaLocked) return;
    if (this.player.y > this.arena.bottom - 50) return;
    this.arenaLocked = true;
    const boss = this.boss;
    sfx.bossRoar();
    this.cameras.main.shake(700, 0.012 * C.BOSS_SHAKE_MUL);
    this.showBanner(boss.boss?.name ?? '', 'Босс');
    boss.squash = 0.4;
    this.time.delayedCall(1300, () => {
      boss.awake = true;
      this.bossStartTime = this.levelTime;
      this.bossStartDamage = this.run.stats.damageTaken;
      const bossId = boss.boss?.id ?? 'boss';
      track('boss_start', {
        boss_id: bossId, level: this.run.level, attempt: bossAttempt(bossId),
        upgrades: [...this.run.upgrades, ...this.run.abilities], hp_pct: Math.round((this.run.hp / this.run.maxHp) * 100),
      });
    });
  }

  private onBossDefeated(boss: Enemy): void {
    this.bossFx?.clear();
    this.addScore(C.SCORE_BOSS * this.comboMul());
    this.lava?.destroy();
    this.lava = null;
    this.run.stats.bosses += 1;
    this.run.stats.bossTimes.push(Math.round(this.levelTime - this.bossStartTime));
    const mastery = this.masteryBonus();
    this.trackBossEnd('win', mastery === null ? 'none' : this.run.stats.damageTaken === this.bossStartDamage ? 'no_hit' : 'fast');
    this.hitstop = C.HITSTOP_BOSS_KILL;
    this.cameras.main.shake(900, 0.02 * C.BOSS_SHAKE_MUL);
    this.cameras.main.flash(300, 255, 240, 200);
    sfx.bossRoar();
    this.clearShots();
    for (const b of this.blasts) {
      b.ring.destroy();
      b.fill.destroy();
    }
    this.blasts = [];
    for (const e of this.enemies) {
      if (!e.dead && e !== boss) this.killEnemy(e);
    }
    for (let i = 0; i < 4; i++) {
      this.time.delayedCall(i * 160, () => {
        this.chunks.particleTint = [0xffd23f, 0xff5a4a, 0x3fe0a8, 0x7fb8ff][i];
        this.chunks.explode(24, boss.x + Phaser.Math.Between(-50, 50), boss.y - Phaser.Math.Between(10, 60));
      });
    }

    this.time.delayedCall(700, () => {
      sfx.gateOpen();
      if (this.gate) {
        this.tweens.add({ targets: this.gate, scaleY: 0, alpha: 0, duration: 600, ease: 'Back.In' });
      }
    });

    // Вершина вулкана: вместо награды — спасение на вертолёте.
    if (this.isFinalLevel()) {
      this.startEnding();
      return;
    }
    this.pendingAbility = true;
    this.bossBonus = this.masteryBonus();
    if (this.bossBonus) this.popText(boss.x, boss.y - 120, this.bossBonus, '#ffd23f', 30);
    this.time.delayedCall(1400, () => {
      if (this.mode === 'play') this.runChoices(() => this.resumePlay());
    });
  }

  /** Без урона или быстро — за это абилка выбирается из 4. */
  private masteryBonus(): string | null {
    if (this.run.stats.damageTaken === this.bossStartDamage) return 'Без единой царапины!';
    if (this.levelTime - this.bossStartTime < TUNING.bosses.fastWinTime) return 'Молниеносно!';
    return null;
  }

  private checkExit(): void {
    if (this.exitStarted || this.player.y > C.EXIT_Y + 30) return;
    if (this.boss && !this.boss.dead) return;
    this.exitStarted = true;
    this.mode = 'exit';
    this.exitTimer = 0;
    this.chase?.hideHud();
    this.levelBonus();
    sfx.gateOpen();
    const colors = [0xff5a4a, 0xffd23f, 0x3fe0a8, 0x7fb8ff, 0xff7fbf];
    colors.forEach((c, i) => {
      this.time.delayedCall(i * 90, () => {
        this.chunks.particleTint = c;
        this.chunks.explode(14, C.GAME_WIDTH / 2 + Phaser.Math.Between(-30, 30), C.EXIT_Y - 70);
      });
    });
  }

  private stepExit(dt: number): void {
    const p = this.player;
    this.exitTimer += dt;
    p.vx = (C.GAME_WIDTH / 2 - p.x) * 2;
    p.vy = (C.EXIT_Y - 6 - p.y) * 2;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.crouch = false;
    p.roll = 0;
    this.updateArrows(dt);
    // После босса собираем всю добычу арены; на обычном уровне — только то, что рядом с флагом.
    const bossLoot = !!this.boss?.dead;
    this.updateOrbs(dt, bossLoot ? Infinity : C.XP_EXIT_PULL_RADIUS * this.run.magnetMul);
    this.syncPlayer(dt);

    if (this.exitTimer < EXIT_DURATION) return;
    this.exitTimer = -999;
    this.runChoices(() => this.finishLevel());
  }

  private finishLevel(): void {
    this.mode = 'exit';
    const run = this.run;
    if (this.tutorial) this.trackTutorialEnd('completed');
    this.trackLevelEnd('cleared');
    if (this.plan.isTutorial) markTutorialDone();
    else run.stats.climb = this.totalClimb();
    run.level += 1;
    run.hp = Math.min(run.maxHp, run.hp + run.maxHp * 0.1);
    // Победа над боссом — чекпоинт: после смерти вернёмся к началу следующего биома с этим билдом.
    if (this.plan.isBoss) setCheckpoint(run);
    saveRun(run);
    const cam = this.cameras.main;
    cam.fadeOut(450, 20, 10, 30);
    this.uiCam?.fadeOut(450, 20, 10, 30);
    cam.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => this.scene.restart({ run }));
  }

  private die(): void {
    this.mode = 'dead';
    const p = this.player;
    this.chase?.hideHud();
    this.trackDeath();
    const previousBest = loadBestScore();
    const record = submitScore(this.run.score);
    // Есть чекпоинт — сразу сохраняем забег с него: даже если закрыть игру, "Продолжить" начнёт оттуда.
    const respawn = respawnFromCheckpoint(this.run);
    if (respawn) saveRun(respawn);
    else clearRun();
    sfx.death();
    this.cameras.main.shake(400, 0.02);
    this.hurtFlash = 1;
    p.bow.setVisible(false);
    p.nocked.setVisible(false);
    this.tweens.add({ targets: p.sprite, angle: 90, scaleY: 0.6, duration: 500, ease: 'Bounce.Out' });
    this.chunks.particleTint = 0xff4f5f;
    this.chunks.explode(20, p.x, p.y - 16);

    this.time.delayedCall(900, () => this.showResults(record, previousBest, respawn));
  }

  // ===========================================================================
  // Финал: спасение на вертолёте
  // ===========================================================================

  /** Куда герой сам идёт во время катсцены (null — стоит или висит на лестнице). */
  private endTarget: { x: number; y: number } | null = null;
  private climbing = false;

  /**
   * Катсцена после победы над Лавовым монстром:
   * герой выходит в центр кратера → пускает сигнальную ракету → прилетает вертолёт →
   * спускается лестница → герой забирается → вертолёт улетает → экран статистики.
   */
  private startEnding(): void {
    this.mode = 'ending';
    // После боя на телефоне камера могла остаться у края арены.
    this.tweens.add({
      targets: this.cameras.main, scrollX: (C.GAME_WIDTH - this.worldViewW()) / 2,
      scrollY: Math.max(0, 340 - this.worldViewH() / 2), duration: 2200, ease: 'Sine.InOut',
    });
    this.climbing = false;
    this.trackLevelEnd('cleared');
    this.trackRunEnd('victory');
    submitScore(this.run.score);
    clearRun();
    sfx.victory();
    const p = this.player;
    p.roll = 0;
    p.crouch = false;
    const at = (ms: number, fn: () => void) => this.time.delayedCall(ms, fn);

    at(1200, () => { this.endTarget = { x: C.GAME_WIDTH / 2, y: 470 }; });
    at(2600, () => this.fireFlare());
    at(3600, () => this.heliArrive());
    at(6000, () => this.dropLadder());
    at(6800, () => this.climbLadder());
    at(8300, () => this.heliDepart());
    at(9900, () => {
      const cam = this.cameras.main;
      cam.fadeOut(1100, 255, 246, 225);
      this.uiCam?.fadeOut(1100, 255, 246, 225);
      cam.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => this.scene.start('EndScene', { run: this.run }));
    });
  }

  private stepEnding(dt: number): void {
    const p = this.player;
    this.updateArrows(dt);
    this.updateOrbs(dt, Infinity);
    this.updateHeli(dt);
    if (this.climbing) return;
    if (this.endTarget) {
      p.vx = (this.endTarget.x - p.x) * 2.2;
      p.vy = (this.endTarget.y - p.y) * 2.2;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (Math.hypot(this.endTarget.x - p.x, this.endTarget.y - p.y) < 3) this.endTarget = null;
    } else {
      p.vx = 0;
      p.vy = 0;
      p.aim = -Math.PI / 2;
    }
    this.syncPlayer(dt);
  }

  /** Сигнальная ракета: красная звезда взлетает вверх и вспыхивает. */
  private fireFlare(): void {
    const p = this.player;
    sfx.flare();
    const flare = this.add.image(p.x, p.y - 30, 'soft').setTint(0xff4f3f).setScale(0.8).setBlendMode(Phaser.BlendModes.ADD).setDepth(C.DEPTH.overlay - 8);
    const trail = this.add.particles(0, 0, 'soft', {
      follow: flare, lifespan: 600, speed: { min: 5, max: 30 }, scale: { start: 0.5, end: 0 },
      tint: [0xff4f3f, 0xffb03f], blendMode: 'ADD', frequency: 20,
    }).setDepth(C.DEPTH.overlay - 9);
    this.tweens.add({
      targets: flare, y: p.y - 420, duration: 1100, ease: 'Quad.Out',
      onComplete: () => {
        this.sparks.particleTint = 0xff4f3f;
        this.sparks.explode(30, flare.x, flare.y);
        this.cameras.main.flash(200, 255, 120, 100);
        sfx.boom();
        flare.destroy();
        this.time.delayedCall(600, () => trail.destroy());
      },
    });
  }

  private heliArrive(): void {
    const body = this.add.image(C.GAME_WIDTH / 2 + this.worldViewW() / 2 + 200, -150, 'heli').setDepth(C.DEPTH.overlay - 7).setAngle(-8);
    const rotor = this.add.image(body.x, body.y, 'rotor').setDepth(C.DEPTH.overlay - 6).setAlpha(0.8);
    const shadow = this.add.image(body.x, body.y, 'shadow').setDepth(C.DEPTH.shadow).setScale(3, 2).setAlpha(0);
    const ladder = this.add.graphics().setDepth(C.DEPTH.overlay - 8);
    this.heli = { body, rotor, shadow, ladder, chop: 0 };
    this.ladderLength = 0;
    this.tweens.add({ targets: body, x: C.GAME_WIDTH / 2 + 10, y: 250, angle: 0, duration: 2300, ease: 'Sine.Out' });
  }

  /** Длина верёвочной лестницы под вертолётом. */
  private ladderLength = 0;

  private dropLadder(): void {
    if (!this.heli) return;
    sfx.select();
    this.tweens.add({ targets: this, ladderLength: this.player.y - 20 - (this.heli.body.y + 30), duration: 600, ease: 'Bounce.Out' });
  }

  private climbLadder(): void {
    const p = this.player;
    const heli = this.heli;
    if (!heli) return;
    this.climbing = true;
    p.bow.setVisible(false);
    p.nocked.setVisible(false);
    p.swallows.forEach((s) => s.sprite.setVisible(false));
    p.shieldRing.setVisible(false);
    p.sprite.setRotation(0).setScale(1).setDepth(C.DEPTH.overlay - 7.5);
    this.tweens.add({ targets: p.shadow, alpha: 0, duration: 800 });
    this.tweens.add({ targets: p.sprite, y: heli.body.y + 50, duration: 1400, ease: 'Sine.InOut' });
    this.tweens.add({ targets: this, ladderLength: 40, duration: 1400, ease: 'Sine.InOut' });
    this.tweens.add({ targets: p.sprite, angle: { from: -6, to: 6 }, duration: 180, yoyo: true, repeat: 7 });
  }

  private heliDepart(): void {
    const heli = this.heli;
    if (!heli) return;
    sfx.gateOpen();
    const dx = -this.worldViewW();
    const dy = -520;
    this.tweens.add({ targets: heli.body, x: heli.body.x + dx, y: heli.body.y + dy, angle: -14, duration: 2600, ease: 'Sine.In' });
    this.tweens.add({ targets: this.player.sprite, x: this.player.sprite.x + dx, y: this.player.sprite.y + dy, duration: 2600, ease: 'Sine.In' });
  }

  /** Винт крутится, вертолёт стрекочет и поднимает пыль, лестница качается. */
  private updateHeli(dt: number): void {
    const heli = this.heli;
    if (!heli) return;
    const { body, rotor, shadow, ladder } = heli;
    const hub = body.getLocalTransformMatrix().transformPoint(-29, -39);
    rotor.setPosition(hub.x, hub.y).setRotation(rotor.rotation + dt * 32);

    heli.chop -= dt;
    if (heli.chop <= 0) {
      heli.chop = 0.085;
      sfx.chop();
    }

    const groundY = 470;
    const height = Math.max(0, groundY - body.y);
    shadow.setPosition(body.x, groundY).setAlpha(Phaser.Math.Clamp(0.6 - height / 900, 0, 0.5));
    if (height < 320 && Math.random() < dt * 30) this.dust.emitParticleAt(body.x + Phaser.Math.Between(-120, 120), groundY, 1);

    ladder.clear();
    if (this.ladderLength <= 0) return;
    const sway = Math.sin(this.time.now / 260) * 6;
    const topY = body.y + 30;
    const bottomY = topY + this.ladderLength;
    ladder.lineStyle(2, 0xe8dcc0, 1);
    ladder.lineBetween(body.x - 8, topY, body.x - 8 + sway, bottomY);
    ladder.lineBetween(body.x + 8, topY, body.x + 8 + sway, bottomY);
    ladder.lineStyle(2, 0x9a6a42, 1);
    for (let y = topY + 10; y < bottomY; y += 12) {
      const s = sway * ((y - topY) / this.ladderLength);
      ladder.lineBetween(body.x - 8 + s, y, body.x + 8 + s, y);
    }
  }

  // ===========================================================================
  // Пауза
  // ===========================================================================

  private togglePause(): void {
    if (this.mode === 'play') this.openPause();
    else if (this.mode === 'pause') this.closePause();
  }

  private openPause(): void {
    this.mode = 'pause';
    this.time.paused = true;
    this.tweens.pauseAll();
    sfx.pause();
    this.drawPause();
  }

  private drawPause(): void {
    this.pauseParts?.forEach((part) => part.destroy());
    const w = viewWidth(this);
    const h = viewHeight(this);
    const dim = this.add.rectangle(w / 2, h / 2, w, h, 0x081d2b, 0.88);
    const hero = this.heroCard();
    const menu = this.add.container();
    const title = this.add.text(0, 0, 'Пауза', {
      fontFamily: C.FONT, fontStyle: 'bold', fontSize: '46px', color: '#fff3d4', stroke: '#102533', strokeThickness: 6,
    }).setOrigin(0.5);
    const menuW = 412;
    menu.add(this.pauseButton(0, 29, menuW, 'Продолжить', true, () => this.closePause()));
    menu.add(this.pauseButton(-88, 103, 236, 'Уровень заново', false, () => this.leavePause(() => {
      this.scene.restart({ run: loadRun() ?? newRun(this.run.season) });
    })));
    menu.add(this.pauseButton(124, 103, 164, 'В меню', false, () => this.leavePause(() => this.scene.start('MenuScene'))));
    let menuH: number;
    if (this.touch) {
      const settings = this.pauseButton(0, 177, menuW, 'Настроить управление', false, () => openTouchEditor(this, () => this.touch?.reloadLayout()));
      menu.add(settings);
      menuH = settings.y + settings.height / 2;
    } else {
      const controls = this.controlsCard().setOrigin(0.5, 0).setY(155);
      controls.setScale(menuW / controls.width);
      menu.add(controls);
      menuH = controls.y + controls.displayHeight;
    }

    // В узком окне колонки идут друг под другом.
    const stacked = h > w;
    const gap = 30;
    const headerH = 76;
    const heroScale = 0.92;
    if (stacked) {
      const height = headerH + hero.height * heroScale + gap + menuH;
      const scale = Math.min(1.65, (h - 48) / height);
      const top = (h - height * scale) / 2;
      title.setScale(scale).setPosition(w / 2, top + 27 * scale);
      hero.setScale(scale * heroScale).setPosition(w / 2, top + headerH * scale);
      menu.setScale(scale).setPosition(w / 2, hero.y + hero.displayHeight + gap * scale);
    } else {
      const bodyH = Math.min(h - headerH - 40, Math.max(hero.height, menuH), this.touch ? hero.height : menuH * 1.15);
      const menuScale = this.touch ? Math.min(1.35, bodyH / menuH) : bodyH / menuH;
      const scale = Math.min(1, (w - gap - 40) / (bodyH * hero.width / hero.height + menuW * menuScale));
      const height = bodyH * scale;
      const top = (h + headerH - height) / 2;
      title.setPosition(w / 2, top - 49);
      hero.setScale(height * heroScale / hero.height);
      menu.setScale(menuScale * scale);
      hero.setPosition((w - gap - menuW * menu.scaleX) / 2, top + (height - hero.displayHeight) / 2);
      menu.setPosition((w + gap + hero.displayWidth) / 2, top + (height - menuH * menu.scaleY) / 2);
    }
    this.pauseParts = [dim, menu, hero, title].map((part) => part.setScrollFactor(0).setDepth(C.DEPTH.modal + 1));
  }

  /** Памятка для клавиатуры и мыши. */
  private controlsCard(): Img {
    const key = 'controls-keys';
    makeTexture(this, key, 392, 284, (ctx) => {
      const rows = [
        { action: 'Движение', keys: ['WASD', 'Стрелки'], color: '#147f78',
          icon: 'M0 -13V13M-13 0H13M-5 -8L0 -13L5 -8M-5 8L0 13L5 8M-8 -5L-13 0L-8 5M8 -5L13 0L8 5' },
        { action: 'Стрельба', keys: ['ЛКМ', 'Пробел'], color: '#c45e27',
          icon: 'M-6 -14Q11 0 -6 14L-13 0ZM-13 0H14M8 -5L14 0L8 5' },
        { action: 'Перекат', keys: ['Shift'], color: '#306fa8',
          icon: 'M11 -4A12 12 0 1 0 11 5M11 -12V-3H2M-3 -4L2 0L-3 4' },
        { action: 'Присед', keys: ['Ctrl', 'C', 'ПКМ'], color: '#8054a1',
          icon: 'M-11 13H11M-8 8L3 4L-6 0L-1 -5L7 0H12M6 -9A3 3 0 1 1 6 -9.1Z' },
        { action: 'Пауза', keys: ['Esc', 'P'], color: '#2a5365',
          icon: 'M-7 -9H-4V9H-7ZM4 -9H7V9H4Z' },
      ];
      const box = (x: number, y: number, w: number, h: number, r: number, fill: string) => {
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, r);
        ctx.fill();
      };
      box(0, 0, 392, 284, 20, '#102c39');
      ctx.strokeStyle = '#49717a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(1, 1, 390, 282, 19);
      ctx.stroke();
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.font = `bold 20px ${C.FONT}`;
      ctx.fillStyle = '#ffce60';
      ctx.fillText('Управление', 196, 29);
      for (const x of [22, 286]) box(x, 28, 84, 2, 1, '#49717a');
      ctx.lineCap = ctx.lineJoin = 'round';
      rows.forEach((row, i) => {
        const y = 72 + i * 46;
        if (i) box(20, y - 23, 352, 1, 0, '#2b4a57');
        box(18, y - 17, 34, 34, 17, row.color);
        ctx.save();
        ctx.translate(35, y);
        ctx.scale(0.78, 0.78);
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#fffbea';
        ctx.stroke(new Path2D(row.icon));
        ctx.restore();
        ctx.textAlign = 'left';
        ctx.font = `bold 17px ${C.FONT}`;
        ctx.fillStyle = '#fff3d9';
        ctx.fillText(row.action, 65, y + 1);

        ctx.textAlign = 'center';
        ctx.font = `bold 16px ${C.FONT}`;
        let right = 374;
        const labels = row.keys;
        for (let j = labels.length - 1; j >= 0; j--) {
          const label = labels[j];
          const width = Math.max(34, Math.ceil(ctx.measureText(label).width) + 18);
          box(right - width, y - 13, width, 30, 7, '#78969a');
          box(right - width, y - 14, width, 28, 7, '#e0edeb');
          ctx.fillStyle = '#163747';
          ctx.fillText(label, right - width / 2, y);
          right -= width + 8;
        }
      });
    });
    return this.add.image(0, 0, key);
  }

  /** Сводка прокачки героя для экрана паузы. */
  private heroCard(): Phaser.GameObjects.Container {
    const r = this.run;
    const panel = this.add.graphics();
    const card = this.add.container(0, 0, [panel]);
    const text = (x: number, y: number, value: string, size: number, color: string) => {
      const label = this.add.text(x, y, value, {
        fontFamily: C.FONT, fontStyle: 'bold', fontSize: `${size}px`, color,
      }).setOrigin(0, 0.5);
      card.add(label);
      return label;
    };

    const bonus = (mul: number) => `+${Math.round((mul - 1) * 100)}%`;
    const damage = Math.round(C.ARROW_DAMAGE * r.damageMul);
    const stats = [
      ['Выстрелов в очереди', String(r.burst)],
      ['Урон стрелы', r.damageMul > 1 ? `${damage} (${bonus(r.damageMul)})` : String(damage)],
      ['Скорострельность', r.fireRateMul > 1 ? bonus(r.fireRateMul) : 'Обычная'],
      ['Шанс критического удара', `${Math.round(r.critChance * 100)}%`],
      ['Скорость бега', r.speedMul > 1 ? bonus(r.speedMul) : 'Обычная'],
      ['Врагов повержено', String(r.kills)],
    ];
    // В паузе показываем все выбранные награды, включая повторные усиления.
    const counts = new Map<string, number>();
    for (const id of [...r.abilities, ...r.upgrades]) counts.set(id, (counts.get(id) ?? 0) + 1);
    const rewards = [...ABILITIES, ...UPGRADES].filter((item) => counts.has(item.id));
    const rows = Math.max(1, Math.ceil(rewards.length / 2));
    const statH = rows > 9 ? 27 : 33;
    const rewardH = rows > 9 ? 32 : 35;
    const y = 126 + stats.length * statH;
    const height = y + 65 + rows * rewardH;
    panel.fillStyle(0x081d2b).fillRoundedRect(-222, 6, 444, height, 22);
    panel.fillStyle(0xfff3d9).fillRoundedRect(-222, 0, 444, height, 22);
    panel.fillStyle(0x194456).fillRoundedRect(-222, 0, 444, 116, { tl: 22, tr: 22, bl: 0, br: 0 });
    panel.lineStyle(3, 0xffce60).strokeRoundedRect(-222, 0, 444, height, 22);
    stats.forEach(([label, value], i) => {
      const rowTop = 126 + i * statH;
      if (i) panel.fillStyle(0xe4d8bc).fillRect(-201, rowTop, 402, 1);
      text(-201, rowTop + statH / 2, label, 17, '#315566');
      text(201, rowTop + statH / 2, value, 18, '#102c39').setOrigin(1, 0.5);
    });
    panel.fillStyle(0xf4e4c2).fillRect(-220, y + 7, 440, 36);
    text(-201, y + 25, 'Способности и усиления', 17, '#194456');
    if (!rewards.length) text(-201, y + 68, 'Собирай опыт для первого усиления', 16, '#526973');
    rewards.forEach((item, i) => {
      const x = -204 + (i % 2) * 211;
      const cy = y + 68 + Math.floor(i / 2) * rewardH;
      const count = counts.get(item.id) ?? 1;
      card.add(this.add.image(x + 15, cy, abilityIcon(this, item)).setDisplaySize(30, 30));
      const name = text(x + 36, cy, item.title, 15, '#163747');
      const maxWidth = count > 1 ? 128 : 164;
      if (name.width > maxWidth) name.setFontSize(14).setLineSpacing(-2).setWordWrapWidth(maxWidth);
      if (count > 1) text(x + 196, cy, `×${count}`, 15, '#15675e').setOrigin(1, 0.5);
    });

    card.add(this.add.image(-178, 61, 'player').setScale(1.55));
    text(-135, 26, 'Герой', 22, '#fff3d9');
    const level = this.plan.isTutorial ? 'Обучение' : `${this.plan.biome.name}  ${r.level}/${C.LEVELS_PER_SEASON}`;
    const location = text(201, 26, level, 16, '#ffce60').setOrigin(1, 0.5);
    location.setScale(Math.min(1, 250 / location.width));
    const meter = (label: string, cy: number, current: number, max: number, color: number) => {
      text(-135, cy, label, 14, '#fff3d9');
      text(201, cy, `${Math.ceil(current)}/${max}`, 14, '#fff3d9').setOrigin(1, 0.5);
      panel.fillStyle(0x0b2433).fillRoundedRect(-8, cy - 6, 134, 12, 6);
      const width = 134 * Phaser.Math.Clamp(current / max, 0, 1);
      if (width > 0) panel.fillStyle(color).fillRoundedRect(-8, cy - 6, width, 12, Math.min(6, width / 2));
    };
    meter('Здоровье', 61, r.hp, r.maxHp, 0xff6573);
    meter('Выносливость', 89, this.player.stamina, r.maxStamina, 0xffce60);
    return card.setSize(444, height);
  }

  private pauseButton(x: number, y: number, width: number, label: string, primary: boolean, onClick: () => void): Phaser.GameObjects.Container {
    const plate = this.add.graphics();
    const left = -width / 2;
    plate.fillStyle(primary ? 0xd78033 : 0x102535).fillRoundedRect(left, -29, width, 62, 15);
    plate.fillStyle(primary ? 0xffce60 : 0x285365).fillRoundedRect(left, -29, width, 57, 15);
    plate.lineStyle(2, primary ? 0xffedac : 0x679092).strokeRoundedRect(left + 1, -28, width - 2, 55, 14);
    const text = this.add.text(0, -1, label, {
      fontFamily: C.FONT, fontStyle: 'bold', fontSize: primary ? '25px' : '21px', color: primary ? '#342733' : '#fff3d4',
    }).setOrigin(0.5);
    // Твины на паузе остановлены, поэтому наведение — мгновенное.
    return this.add.container(x, y, [plate, text]).setScrollFactor(0).setSize(width, 60).setInteractive({ useHandCursor: true })
      .on('pointerover', () => { plate.setScale(1.03); sfx.select(); })
      .on('pointerout', () => plate.setScale(1))
      .on('pointerdown', onClick);
  }

  private closePause(): void {
    this.destroyPause();
    this.mode = 'play';
    this.mouseShotQueued = false;
    this.player.invuln = Math.max(this.player.invuln, 0.5);
    sfx.pause();
    // Если пока стояли на паузе накопились выборы (например, после босса) — показываем.
    if (this.pendingAbility || this.pendingUpgrades > 0) this.runChoices(() => this.resumePlay());
  }

  private leavePause(next: () => void): void {
    this.trackLevelEnd('quit');
    this.destroyPause();
    sfx.pick();
    next();
  }

  private destroyPause(): void {
    this.pauseParts?.forEach((p) => p.destroy());
    this.pauseParts = null;
    this.time.paused = false;
    this.tweens.resumeAll();
  }

  // ===========================================================================
  // UI-эффекты
  // ===========================================================================

  /**
   * Всплывающий текст. Цифры урона идут через растровый шрифт и пул объектов —
   * это дёшево даже при десятках попаданий в секунду.
   */
  private popText(x: number, y: number, text: string, color: string, size: number): void {
    if ([...text].every((ch) => DAMAGE_FONT_CHARS.includes(ch))) {
      this.popNumber(x, y, text, color, size);
      return;
    }
    const t = this.add.text(x, y, text, {
      fontFamily: C.FONT, fontSize: `${size}px`, fontStyle: 'bold', color, stroke: '#1a1020', strokeThickness: 4,
    }).setOrigin(0.5).setDepth(C.DEPTH.overlay - 1).setScale(0.4);
    this.tweens.add({ targets: t, scale: 1, duration: 120, ease: 'Back.Out' });
    this.tweens.add({ targets: t, y: y - 34, alpha: 0, delay: 200, duration: 450, ease: 'Quad.In', onComplete: () => t.destroy() });
  }

  private popNumber(x: number, y: number, text: string, color: string, size: number): void {
    if (this.popActive >= C.MAX_POPUPS) return;
    const t = this.popPool.pop() ?? this.add.bitmapText(0, 0, 'dmg', '').setOrigin(0.5).setDepth(C.DEPTH.overlay - 1);
    this.popActive += 1;
    // Шрифт нарисован с детализацией RENDER_SCALE — уменьшаем обратно.
    const scale = size / 22 / RENDER_SCALE;
    t.setText(text).setPosition(x, y).setTint(toColor(color)).setAlpha(1).setVisible(true).setScale(scale * 0.4);
    this.tweens.add({ targets: t, scale, duration: 120, ease: 'Back.Out' });
    this.tweens.add({
      targets: t, y: y - 34, alpha: 0, delay: 200, duration: 450, ease: 'Quad.In',
      onComplete: () => {
        t.setVisible(false);
        this.popPool.push(t);
        this.popActive -= 1;
      },
    });
  }

  private puff(x: number, y: number, tint: number, count: number): void {
    this.chunks.particleTint = tint;
    this.chunks.explode(count, x, y);
    this.dust.explode(count, x, y);
  }

  private showBanner(title?: string, subtitle?: string): void {
    const plan = this.plan;
    const main = title ?? plan.biome.name;
    const sub = subtitle ?? (plan.isBoss ? `Уровень ${plan.level} · логово босса`
      : `Уровень ${plan.level} из ${C.LEVELS_PER_SEASON}`);
    const style = { fontFamily: C.FONT, fontStyle: 'bold', stroke: '#1a1020' };
    const big = this.add.text(viewWidth(this) / 2, 190, main, { ...style, fontSize: '54px', color: '#fff6dc', strokeThickness: 8 })
      .setOrigin(0.5).setScrollFactor(0).setDepth(C.DEPTH.hud + 5).setAlpha(0).setScale(1.4);
    const small = this.add.text(viewWidth(this) / 2, 246, sub, { ...style, fontSize: '20px', color: '#ffd8a0', strokeThickness: 5 })
      .setOrigin(0.5).setScrollFactor(0).setDepth(C.DEPTH.hud + 5).setAlpha(0);
    this.tweens.add({ targets: big, alpha: 1, scale: 1, duration: 420, ease: 'Back.Out' });
    this.tweens.add({ targets: small, alpha: 1, duration: 300, delay: 200 });
    this.tweens.add({
      targets: [big, small], alpha: 0, y: '-=20', delay: 1800, duration: 500,
      onComplete: () => { big.destroy(); small.destroy(); },
    });
  }

  /** Итоги попытки. Сохранение и подсчёт рекорда выполняются один раз в die(). */
  private showResults(record: boolean, previousBest: number, respawn: RunState | null): void {
    const width = 640;
    const height = respawn ? 468 : 380;
    const dim = this.add.rectangle(0, 0, 1, 1, 0x061924, 0.82).setScrollFactor(0).setDepth(C.DEPTH.modal);
    const panel = this.add.container().setScrollFactor(0).setDepth(C.DEPTH.modal + 1);
    const layout = () => {
      const w = viewWidth(this);
      const h = viewHeight(this);
      const scale = Math.min(1.45, (w - 48) / width, (h - 72) / height, h / 580);
      dim.setPosition(w / 2, h / 2).setDisplaySize(w, h);
      panel.setPosition(w / 2, (h - height * scale) / 2).setScale(scale);
    };
    layout();
    this.scale.on(Phaser.Scale.Events.RESIZE, layout);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.scale.off(Phaser.Scale.Events.RESIZE, layout));

    const bg = this.add.graphics();
    bg.fillStyle(0x091e2b).fillRoundedRect(-324, -4, 648, height + 12, 26);
    bg.fillStyle(0x123343).fillRoundedRect(-320, 0, width, height, 22);
    bg.fillStyle(0xfff3d9).fillRect(-320, 166, width, 105);
    bg.fillStyle(0xdac99f).fillRect(-1, 185, 2, 67);
    panel.add(bg);

    // Панорама из главного меню. Нижняя часть затемнена для контраста с заголовком.
    makeTexture(this, 'resultsPeak', width, 166, (ctx) => {
      ctx.beginPath();
      ctx.roundRect(0, 0, width, 166, [22, 22, 0, 0]);
      ctx.clip();
      const summit = this.textures.get('summit').getSourceImage() as HTMLCanvasElement;
      ctx.drawImage(summit, 0, 0, 1440, 374, 0, 0, width, 166);
      const shade = ctx.createLinearGradient(0, 32, 0, 166);
      shade.addColorStop(0, '#12334300');
      shade.addColorStop(0.55, '#123343e6');
      shade.addColorStop(1, '#123343');
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, width, 166);
    });
    panel.add(this.add.image(0, 0, 'resultsPeak').setOrigin(0.5, 0));
    const text = (x: number, y: number, value: string, size: number, color: string) => {
      const label = this.add.text(x, y, value, { fontFamily: C.FONT, fontStyle: 'bold', fontSize: size + 'px', color }).setOrigin(0.5);
      label.setScale(Math.min(1, (x === 0 ? 600 : 290) / label.width));
      panel.add(label);
    };
    text(0, 93, respawn ? 'Попытка окончена' : 'Попробуем снова?', 44, '#fff6db');
    text(0, 140, `${this.plan.biome.name}  ·  Уровень ${this.run.level} из ${C.LEVELS_PER_SEASON}`, 23, '#ffda80');
    text(-160, 194, record ? 'НОВЫЙ РЕКОРД!' : 'СЧЁТ', 18, record ? '#a64819' : '#41616a');
    text(-160, 234, Math.round(this.run.score).toLocaleString('ru-RU'), 38, record ? '#a64819' : '#123343');
    text(160, 194, record ? 'ПРЕЖНИЙ РЕКОРД' : 'РЕКОРД', 18, '#41616a');
    text(160, 234, previousBest ? previousBest.toLocaleString('ru-RU') : '—', 38, '#123343');
    if (respawn) {
      const from = planLevel(respawn.season, respawn.level, respawn.seed);
      text(0, 304, `Контрольная точка · ${from.biome.name}, уровень ${respawn.level}`, 23, '#ffda80');
      text(0, 337, 'Полное здоровье и усиления с этой точки', 20, '#e2eff1');
    }
    const border = this.add.graphics();
    border.lineStyle(3, 0xffce60).strokeRoundedRect(-320, 0, width, height, 22);
    panel.add(border);

    const fresh = () => {
      clearRun();
      this.scene.restart({ run: newRun(this.run.season) });
    };
    const resume = () => {
      if (!respawn) return fresh();
      track('checkpoint_respawn', { level: respawn.level, deaths_in_run: respawn.stats.deaths });
      this.scene.restart({ run: respawn });
    };
    let used = false;
    const run = (action: () => void) => {
      if (used) return;
      used = true;
      sfx.pick();
      action();
    };
    const y = height - 57;
    const primary = this.pauseButton(respawn ? 134 : 0, y, respawn ? 316 : 400, respawn ? 'Продолжить' : 'Новый забег', true, () => run(resume));
    panel.add(primary);
    if (respawn) {
      panel.add(this.pauseButton(-166, y, 252, this.touch ? 'Новый забег' : 'N — новый забег', false, () => run(fresh)));
    }

    const onKey = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (respawn && event.code === 'KeyN') run(fresh);
      else if (['Space', 'Enter', 'KeyR'].includes(event.code)) run(resume);
    };
    this.input.keyboard?.on('keydown', onKey);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.input.keyboard?.off('keydown', onKey));
    this.tweens.add({ targets: [panel, dim], alpha: { from: 0, to: 1 }, duration: 230 });
  }
}
