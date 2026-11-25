import * as C from './constants';

/**
 * Настройки баланса, которые можно менять без пересборки — в public/config.jsonc.
 * По умолчанию берутся из constants.ts; при старте игры перекрываются значениями из файла.
 * Некорректные или отсутствующие в файле значения остаются по умолчанию.
 */
export const TUNING = {
  dayCycle: {
    /** Секунд на полную смену дня ночью (и столько же — обратно). */
    phaseDuration: C.PHASE_DURATION,
    /** С какой "темноты" (0..1) начинается закат и ночь. */
    duskFrom: C.DUSK_FROM,
    nightFrom: C.NIGHT_FROM,
    /** Множители силы тёплых и ледяных врагов по фазам: <1 — слабее, >1 — сильнее. */
    phases: {
      day: { ...C.PHASE_STRENGTH.day },
      dusk: { ...C.PHASE_STRENGTH.dusk },
      night: { ...C.PHASE_STRENGTH.night },
    },
  },
  enemies: {
    hpPerLevel: C.ENEMY_HP_PER_LEVEL,
    hpTracking: C.ENEMY_HP_TRACKING,
    hpPerSeason: C.ENEMY_HP_PER_SEASON,
    bossBaseHp: C.BOSS_BASE_HP,
    bossHpBoostFirst: C.BOSS_HP_BOOST_FIRST,
    bossHpBoostLast: C.BOSS_HP_BOOST_LAST,
    finalBossHpMul: C.FINAL_BOSS_HP_MUL,
  },
  /** Уровень-погоня: общие числа и профиль каждой стихии. Пары [a, b] — начало и конец сезона. */
  chase: {
    calmTime: [...C.CHASE_CALM_TIME],
    warnTime: C.CHASE_WARN_TIME,
    surgeTime: [...C.CHASE_SURGE_TIME],
    firstCalm: C.CHASE_FIRST_CALM,
    creepSpeed: C.CHASE_CREEP_SPEED,
    warnSpeed: C.CHASE_WARN_SPEED,
    surgeSpeed: [...C.CHASE_SURGE_SPEED],
    maxLag: C.CHASE_MAX_LAG,
    hit: C.CHASE_HIT_FRACTION,
    rewardFraction: C.CHASE_REWARD_FRACTION,
    enemyMul: C.CHASE_ENEMY_MUL,
    lengthMul: C.CHASE_LENGTH_MUL,
    hazards: {
      tide: { ...C.CHASE_HAZARDS.tide },
      flood: { ...C.CHASE_HAZARDS.flood },
      avalanche: { ...C.CHASE_HAZARDS.avalanche },
      sandstorm: { ...C.CHASE_HAZARDS.sandstorm },
      lava: { ...C.CHASE_HAZARDS.lava },
    },
  },
  /** Боссы: окно для наказания, награда за мастерство и механика каждого босса. */
  bosses: {
    guardDamageMul: C.BOSS_GUARD_DAMAGE_MUL,
    stunDamageMul: C.BOSS_STUN_DAMAGE_MUL,
    attacksPerRest: C.BOSS_ATTACKS_PER_REST,
    restTime: C.BOSS_REST_TIME,
    wallStun: C.BOSS_WALL_STUN,
    fastWinTime: C.BOSS_FAST_TIME,
    bonusChoices: C.BOSS_BONUS_CHOICES,
    crab: { hpMul: C.CRAB_HP_MUL, shellArc: C.CRAB_SHELL_ARC, turnSpeed: [...C.CRAB_TURN_SPEED], flipStun: C.CRAB_FLIP_STUN },
    sundew: {
      hpMul: 1, buds: [...C.ROSE_BUDS], maxBuds: C.ROSE_MAX_BUDS, budHeal: C.ROSE_BUD_HEAL,
      budShotInterval: C.ROSE_BUD_SHOT_INTERVAL, budsStun: C.ROSE_BUDS_STUN,
    },
    yak: { hpMul: 1, pillarStun: C.YAK_PILLAR_STUN },
    scorpion: {
      hpMul: 1, burrowTime: [...C.SCORP_BURROW_TIME], burrowSpeed: C.SCORP_BURROW_SPEED,
      emergeRadius: C.SCORP_EMERGE_RADIUS, emergeDelay: C.SCORP_EMERGE_DELAY, stuckStun: C.SCORP_STUCK_STUN,
      eggs: [...C.SCORP_EGGS], maxEggs: C.SCORP_MAX_EGGS, eggHatch: C.SCORP_EGG_HATCH,
    },
    lava: {
      hpMul: 1, riseTime: C.LAVA_RISE_TIME, islands: C.LAVA_ISLANDS, shiftTime: C.LAVA_SHIFT_TIME,
      sinkTime: C.LAVA_SINK_TIME, hit: C.LAVA_FLOOD_HIT,
    },
  },
  progression: {
    levelsPerUpgrade: C.LEVELS_PER_UPGRADE,
    burstUnlockLevels: [...C.BURST_UNLOCK_LEVELS],
    spreadUnlockLevel: C.SPREAD_UNLOCK_LEVEL,
    ringUnlockLevel: C.RING_UNLOCK_LEVEL,
  },
};

/** Эти значения не могут быть нулём: на них делим или от них зависит сила врага. */
const MUST_BE_POSITIVE = new Set([
  'phaseDuration', 'levelsPerUpgrade', 'warm', 'cold', 'warnTime', 'lengthMul', 'speedMul', 'surgeTimeMul', 'calmTimeMul',
  'attacksPerRest', 'bonusChoices', 'hpMul', 'riseTime', 'sinkTime', 'shiftTime', 'islands', 'eggHatch', 'emergeDelay', 'budShotInterval',
]);

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isValid(key: string, v: unknown): v is number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return false;
  return MUST_BE_POSITIVE.has(key) ? v > 0 : v >= 0;
}

/** Переносит из raw только известные ключи с корректными числами (массивы — той же длины). */
function merge(target: Record<string, unknown>, raw: unknown): void {
  if (!isObject(raw)) return;
  for (const key of Object.keys(target)) {
    const current = target[key];
    const value = raw[key];
    if (typeof current === 'number') {
      if (isValid(key, value)) target[key] = value;
    } else if (Array.isArray(current)) {
      if (Array.isArray(value) && value.length === current.length && value.every((v) => isValid(key, v))) {
        target[key] = [...value];
      }
    } else if (isObject(current)) {
      merge(current, value);
    }
  }
}

/** Убирает комментарии // до конца строки; внутри строк "..." ничего не трогает. */
function stripComments(text: string): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (ch === '\\') out += text[++i] ?? '';
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else {
      out += ch;
    }
  }
  return out;
}

/** Читает public/config.jsonc. Без файла или с битым JSON игра идёт со значениями по умолчанию. */
export async function loadTuning(): Promise<void> {
  try {
    const res = await fetch(C.CONFIG_URL, { cache: 'no-store' });
    if (!res.ok) return;
    merge(TUNING as unknown as Record<string, unknown>, JSON.parse(stripComments(await res.text())));
  } catch {
    // ignore — значения по умолчанию
  }
  const day = TUNING.dayCycle;
  // Закат должен начинаться не позже ночи, обе границы — в пределах 0..1.
  if (!(day.duskFrom <= day.nightFrom && day.nightFrom <= 1)) {
    day.duskFrom = C.DUSK_FROM;
    day.nightFrom = C.NIGHT_FROM;
  }
}
