import Phaser from 'phaser';
import {
  ADRENALINE_STAMINA,
  BEST_SCORE_KEY,
  FROST_ARROW_SLOW_TIME,
  FROST_SLOW_TIME,
  LIGHTNING_INTERVAL,
  LIGHT_ROLL_COST_MUL,
  MAGNET_MUL,
  MAX_BURST,
  MAX_ORBIT,
  PLAYER_BASE_HP,
  PLAYER_BASE_STAMINA,
  POISON_TIME,
  RING_ARROWS,
  RING_EVERY_VOLLEYS,
  RING_POWER,
  SECOND_WIND_HEAL,
  SHELTER_DAMAGE_MUL,
  VAMPIRE_HEAL,
  LEVELS_PER_SEASON,
  SAVE_KEY,
  SPREAD_POWER,
  TUTORIAL_KEY,
} from './constants';
import { TUNING } from './tuning';

export type UpgradeId =
  | 'burst' | 'spread' | 'ring' | 'speed' | 'health' | 'stamina' | 'damage' | 'firerate'
  | 'orbit' | 'shield' | 'thorns' | 'crit' | 'regen' | 'magnet';

export type AbilityId =
  | 'frostRoll'
  | 'shockRoll'
  | 'echoRoll'
  | 'lightRoll'
  | 'pierce'
  | 'ricochet'
  | 'poison'
  | 'vampire'
  | 'shelter'
  | 'lightning'
  | 'explosive'
  | 'frostArrows'
  | 'secondWind'
  | 'adrenaline';

/** Статистика забега — показывается на финальном экране. */
export interface RunStats {
  time: number;
  /** Сколько пикселей пройдено вверх за завершённые уровни. */
  climb: number;
  arrows: number;
  hits: number;
  crits: number;
  damageDealt: number;
  damageTaken: number;
  rolls: number;
  dodges: number;
  orbs: number;
  bosses: number;
  killsByKind: Record<string, number>;
  /** За сколько секунд побеждён каждый босс. */
  bossTimes: number[];
  /** Сколько раз герой погиб и вернулся на чекпоинт. */
  deaths: number;
  /** Самая длинная серия убийств. */
  bestCombo: number;
}

/** Снимок забега на чекпоинте — всё, кроме статистики и самого чекпоинта. */
export type Checkpoint = Omit<RunState, 'stats' | 'checkpoint'>;

/** Всё, что переживает переход между уровнями (и сохраняется). */
export interface RunState {
  season: number;
  level: number;
  seed: string;
  hp: number;
  maxHp: number;
  maxStamina: number;
  speedMul: number;
  damageMul: number;
  fireRateMul: number;
  burst: number;
  spread: boolean;
  ring: boolean;
  /** Стрелы, кружащие вокруг героя ("активная броня"). */
  orbit: number;
  /** Уровень щита: 0 — нет; чем выше, тем быстрее перезарядка. */
  shield: number;
  thorns: number;
  critChance: number;
  regen: number;
  magnetMul: number;
  upgrades: UpgradeId[];
  abilities: AbilityId[];
  xp: number;
  xpNeeded: number;
  kills: number;
  /** Счёт забега (при возврате на чекпоинт откатывается — это и есть цена смерти). */
  score: number;
  stats: RunStats;
  /** Чекпоинт: состояние на начало биома после последнего побеждённого босса (null — ещё нет). */
  checkpoint: Checkpoint | null;
}

export function newStats(): RunStats {
  return {
    time: 0, climb: 0, arrows: 0, hits: 0, crits: 0, damageDealt: 0, damageTaken: 0,
    rolls: 0, dodges: 0, orbs: 0, bosses: 0, killsByKind: {}, bossTimes: [], deaths: 0, bestCombo: 0,
  };
}

export function newRun(season: number): RunState {
  return {
    season,
    // Самый первый забег начинается с обучения (уровень 0).
    level: season === 0 && !isTutorialDone() ? 0 : 1,
    seed: Math.random().toString(36).slice(2),
    hp: PLAYER_BASE_HP,
    maxHp: PLAYER_BASE_HP,
    maxStamina: PLAYER_BASE_STAMINA,
    speedMul: 1,
    damageMul: 1,
    fireRateMul: 1,
    burst: 1,
    spread: false,
    ring: false,
    orbit: 0,
    shield: 0,
    thorns: 0,
    critChance: 0,
    regen: 0,
    magnetMul: 1,
    upgrades: [],
    abilities: [],
    xp: 0,
    xpNeeded: 0,
    kills: 0,
    score: 0,
    stats: newStats(),
    checkpoint: null,
  };
}

/** Вклад атакующих абилок в силу героя (остальные абилки — защитные). */
const ABILITY_POWER: Partial<Record<AbilityId, number>> = {
  pierce: 1.15,
  ricochet: 1.15,
  poison: 1.1,
  echoRoll: 1.05,
  lightning: 1.1,
  explosive: 1.1,
};

/** Во сколько раз атака героя сильнее стартовой (грубая оценка урона в секунду). */
export function offensePower(run: RunState): number {
  const abilities = run.abilities.reduce((mul, id) => mul * (ABILITY_POWER[id] ?? 1), 1);
  return run.damageMul
    * run.fireRateMul
    * run.burst
    * (run.spread ? SPREAD_POWER : 1)
    * (run.ring ? RING_POWER : 1)
    * (1 + run.orbit * 0.25)
    * (1 + run.critChance)
    * abilities;
}

/**
 * Множитель HP врагов: растёт с каждым уровнем, но не быстрее,
 * чем часть реального роста атаки героя — прогресс чувствуется всегда.
 */
export function enemyHpMultiplier(run: RunState): number {
  const { hpPerLevel, hpTracking, hpPerSeason } = TUNING.enemies;
  const byLevel = 1 + (run.level - 1) * hpPerLevel;
  const byPower = 1 + (offensePower(run) - 1) * hpTracking;
  return Math.min(byLevel, byPower) * (1 + run.season * hpPerSeason);
}

export interface Choice<T extends string> {
  id: T;
  trigger: string;
  title: string;
  desc: string;
  color: number;
  canTake: (run: RunState) => boolean;
  apply: (run: RunState) => void;
}

// --- Усиления оружия и героя (за опыт) ---------------------------------------------
// Усиления, добавляющие стрелы, открываются не сразу — чтобы начало игры
// не превращалось в ливень стрел.

function decimal(value: number): string {
  return String(value).replace('.', ',');
}

export const UPGRADES: Choice<UpgradeId>[] = [
  {
    id: 'burst', trigger: 'При выстреле', title: 'Очередь', color: 0xff8a4f,
    desc: `Ещё одна стрела в очереди. Максимум — ${MAX_BURST}`,
    canTake: (r) => r.burst < MAX_BURST && r.level >= TUNING.progression.burstUnlockLevels[r.burst - 1],
    apply: (r) => { r.burst += 1; },
  },
  {
    id: 'spread', trigger: 'При выстреле', title: 'Веер', color: 0xffc94f,
    desc: 'Три стрелы летят веером',
    canTake: (r) => !r.spread && r.level >= TUNING.progression.spreadUnlockLevel,
    apply: (r) => { r.spread = true; },
  },
  {
    id: 'ring', trigger: `Каждый ${RING_EVERY_VOLLEYS}-й залп`, title: 'Кольцо', color: 0xff5f8a,
    desc: `Выпускаешь ещё ${RING_ARROWS} стрел во все стороны`,
    canTake: (r) => !r.ring && r.level >= TUNING.progression.ringUnlockLevel,
    apply: (r) => { r.ring = true; },
  },
  {
    id: 'orbit', trigger: 'Автоматически', title: 'Автострела', color: 0xffe07f,
    desc: 'Новая стрела ищет врагов, а в покое сбивает снаряды',
    canTake: (r) => r.orbit < MAX_ORBIT,
    apply: (r) => { r.orbit += 1; },
  },
  {
    id: 'shield', trigger: 'При ударе', title: 'Щит', color: 0x7fd8ff,
    desc: 'Блокирует удар. Каждый уровень ускоряет перезарядку',
    canTake: (r) => r.shield < 3,
    apply: (r) => { r.shield += 1; },
  },
  {
    id: 'thorns', trigger: 'При касании', title: 'Шипы', color: 0xc0a080,
    desc: 'Враг получает ответный урон',
    canTake: (r) => r.thorns < 3,
    apply: (r) => { r.thorns += 1; },
  },
  {
    id: 'crit', trigger: 'При попадании', title: 'Шанс крита', color: 0xff9fd0,
    desc: '+10% к шансу нанести двойной урон',
    canTake: (r) => r.critChance < 0.5,
    apply: (r) => { r.critChance += 0.1; },
  },
  {
    id: 'regen', trigger: 'Каждую секунду', title: 'Регенерация', color: 0x7fff9f,
    desc: '+1 к восстановлению здоровья',
    canTake: (r) => r.regen < 3,
    apply: (r) => { r.regen += 1; },
  },
  {
    id: 'magnet', trigger: 'Сбор опыта', title: 'Магнит', color: 0x3fe0a8,
    desc: `Опыт притягивается в ${decimal(MAGNET_MUL)} раза дальше, в том числе у флага`,
    canTake: (r) => r.magnetMul < MAGNET_MUL,
    apply: (r) => { r.magnetMul = MAGNET_MUL; },
  },
  {
    id: 'speed', trigger: 'Постоянно', title: 'Скорость бега', color: 0x5fd0ff,
    desc: '+12% к скорости бега',
    canTake: (r) => r.speedMul < 1.6,
    apply: (r) => { r.speedMul += 0.12; },
  },
  {
    id: 'health', trigger: 'Сразу', title: 'Здоровье', color: 0xff4f5f,
    desc: '+25 к запасу здоровья и лечение на 40 HP',
    canTake: () => true,
    apply: (r) => { r.maxHp += 25; r.hp = Math.min(r.maxHp, r.hp + 40); },
  },
  {
    id: 'stamina', trigger: 'Постоянно', title: 'Выносливость', color: 0xc8f04f,
    desc: '+25 к запасу выносливости для перекатов',
    canTake: (r) => r.maxStamina < 250,
    apply: (r) => { r.maxStamina += 25; },
  },
  {
    id: 'damage', trigger: 'При попадании', title: 'Урон стрел', color: 0xd0a0ff,
    desc: '+20% к урону стрел',
    canTake: () => true,
    apply: (r) => { r.damageMul += 0.2; },
  },
  {
    id: 'firerate', trigger: 'При стрельбе', title: 'Скорострельность', color: 0x7fe0b0,
    desc: '+15% к скорости стрельбы',
    canTake: (r) => r.fireRateMul < 2.2,
    apply: (r) => { r.fireRateMul += 0.15; },
  },
];

// --- Абилки (гарантированно за босса) ----------------------------------------------

function ability(id: AbilityId, trigger: string, title: string, desc: string, color: number): Choice<AbilityId> {
  return {
    id, trigger, title, desc, color,
    canTake: (r) => !r.abilities.includes(id),
    apply: (r) => { r.abilities.push(id); },
  };
}

export const ABILITIES: Choice<AbilityId>[] = [
  ability('frostRoll', 'В начале переката', 'Ледяной перекат', `Замедляешь врагов вокруг на ${decimal(FROST_SLOW_TIME)} с`, 0x6fdcff),
  ability('shockRoll', 'Во время переката', 'Таран', 'Наносишь урон всем, кого заденешь', 0xffb04f),
  ability('echoRoll', 'После переката', 'Залп после переката', `Выпускаешь ${RING_ARROWS} стрел во все стороны`, 0xff7fbf),
  ability('lightRoll', 'При перекате', 'Экономия выносливости', `Тратишь на ${Math.round((1 - LIGHT_ROLL_COST_MUL) * 100)}% меньше выносливости`, 0xc8f04f),
  ability('pierce', 'При попадании', 'Пробивание', 'Стрела пробивает первого врага и летит дальше', 0xd8e2ea),
  ability('ricochet', 'При попадании', 'Рикошет', 'Стрела отскакивает к другому врагу', 0x7fb8ff),
  ability('poison', 'При нанесении урона', 'Яд', `Враг получает урон от яда ещё ${POISON_TIME} с`, 0x8fe05f),
  ability('vampire', 'За убийство', 'Вампиризм', `Восстанавливаешь ${VAMPIRE_HEAL} HP`, 0xff4f6f),
  ability('shelter', 'В приседе', 'Укрытие', `Получаешь на ${Math.round((1 - SHELTER_DAMAGE_MUL) * 100)}% меньше урона`, 0xe7be96),
  ability('lightning', `Каждые ${decimal(LIGHTNING_INTERVAL)} с`, 'Молния', 'Молния бьёт ближайшего врага в зоне досягаемости', 0xffe465),
  ability('explosive', 'При убийстве', 'Разрывные стрелы', 'Обычный враг взрывается и ранит соседей', 0xff8a3f),
  ability('frostArrows', 'При попадании', 'Ледяные стрелы', `Стрела замедляет врага на ${decimal(FROST_ARROW_SLOW_TIME)} с`, 0x98f3ff),
  ability('secondWind', 'Раз за уровень', 'Второй шанс', `Переживаешь смертельный удар с ${Math.round(SECOND_WIND_HEAL * 100)}% здоровья`, 0xffd0a0),
  ability('adrenaline', 'За убийство', 'Возврат выносливости', `Восстанавливаешь ${ADRENALINE_STAMINA} ед. выносливости`, 0xe8ff7f),
];

export function rollChoices<T extends string>(pool: Choice<T>[], run: RunState, count = 3): Choice<T>[] {
  const available = pool.filter((c) => c.canTake(run));
  return Phaser.Utils.Array.Shuffle([...available]).slice(0, count);
}

// --- Рекорд ---------------------------------------------------------------------

export function loadBestScore(): number {
  try {
    return Number(localStorage.getItem(BEST_SCORE_KEY)) || 0;
  } catch {
    return 0;
  }
}

/** Сохраняет счёт, если он лучше рекорда. true — новый рекорд. */
export function submitScore(score: number): boolean {
  const best = loadBestScore();
  if (score <= best) return false;
  try {
    localStorage.setItem(BEST_SCORE_KEY, String(Math.round(score)));
  } catch {
    // ignore
  }
  return true;
}

// --- Чекпоинт -------------------------------------------------------------------

/** Запоминает текущее состояние как чекпоинт (вызывается при выходе с уровня босса). */
export function setCheckpoint(run: RunState): void {
  const { stats: _stats, checkpoint: _old, ...rest } = run;
  run.checkpoint = JSON.parse(JSON.stringify(rest)) as Checkpoint;
}

/**
 * Забег после смерти: возвращаемся к чекпоинту с полным здоровьем.
 * Статистика (время, убийства по видам) продолжается, смерть засчитывается. null — чекпоинта нет.
 */
export function respawnFromCheckpoint(run: RunState): RunState | null {
  if (!run.checkpoint) return null;
  const snapshot = JSON.parse(JSON.stringify(run.checkpoint)) as Checkpoint;
  const stats = { ...run.stats, deaths: run.stats.deaths + 1 };
  return { ...snapshot, hp: snapshot.maxHp, stats, checkpoint: run.checkpoint };
}

// --- Сохранение ------------------------------------------------------------------

export function saveRun(run: RunState): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(run));
  } catch {
    // Хранилище может быть недоступно (приватный режим) — игра работает и без него.
  }
}

export function loadRun(): RunState | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as Partial<RunState>;
    if (typeof saved.level !== 'number' || typeof saved.hp !== 'number') return null;
    // Сохранения старых версий могут не знать о новых полях — дополняем значениями по умолчанию.
    const base = newRun(saved.season ?? 0);
    const run = { ...base, ...saved, stats: { ...base.stats, ...saved.stats } };
    // Сохранение из версии с 35 уровнями не должно выходить за конец сезона.
    run.level = Math.min(run.level, LEVELS_PER_SEASON);
    return run;
  } catch {
    return null;
  }
}

export function isTutorialDone(): boolean {
  try {
    return localStorage.getItem(TUTORIAL_KEY) === '1';
  } catch {
    return false;
  }
}

export function markTutorialDone(): void {
  try {
    localStorage.setItem(TUTORIAL_KEY, '1');
  } catch {
    // ignore
  }
}

export function clearRun(): void {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {
    // ignore
  }
}
