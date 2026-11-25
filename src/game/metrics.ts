import { BOSS_ATTEMPTS_KEY, GAME_VERSION, METRIKA_ID, PLAYER_ID_KEY, TUTORIAL_RESULT_KEY } from './constants';
import { isTouchDevice } from './view';

/** Дата сборки — подставляет Vite (vite.config.ts). */
declare const __BUILD__: string;

type Value = string | number | boolean;
/** Списки (например, предложенные карточки) — можно передать массивом, уйдут строкой через запятую. */
type Params = Record<string, Value | string[] | null>;
type Metrika = (id: number, method: 'reachGoal', goal: string, params: Record<string, Value>) => void;
export type TutorialResult = 'completed' | 'skipped';

function randomId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore — приватный режим и т.п.
  }
}

const storedPlayer = readStorage(PLAYER_ID_KEY);
const playerId = storedPlayer ?? randomId();
if (!storedPlayer) writeStorage(PLAYER_ID_KEY, playerId);
const sessionId = randomId();
const device = isTouchDevice() ? 'touch' : 'desktop';

/** Текущий забег — подставляется во все события. */
let runId: string | null = null;
/** Где сейчас игрок: нужно для session_end, когда вкладку закрывают посреди уровня. */
let where: { level: number; kind: string; startedAt: number } | null = null;

export function setLevel(level: number, kind: string): void {
  where = { level, kind, startedAt: performance.now() };
}

export function tutorialGroup(): TutorialResult | 'none' {
  const v = readStorage(TUTORIAL_RESULT_KEY);
  return v === 'completed' || v === 'skipped' ? v : 'none';
}

export function saveTutorialResult(result: TutorialResult): void {
  writeStorage(TUTORIAL_RESULT_KEY, result);
}

/** Плоские параметры: null выкидываем, массивы склеиваем в строку. */
function flatten(params: Params): Record<string, Value> {
  const out: Record<string, Value> = {};
  for (const [key, v] of Object.entries(params)) {
    if (v === null) continue;
    out[key] = Array.isArray(v) ? v.join(',') : v;
  }
  return out;
}

/**
 * Отправляет событие целью в Яндекс Метрику: идентификатор цели = имя события.
 * К параметрам события добавляются общие поля: время, версия, id игрока, сессии и забега.
 */
export function track(event: string, params: Params = {}): void {
  const data = flatten({
    ...params,
    event, ts: Date.now(), game_version: GAME_VERSION, build: __BUILD__,
    player_id: playerId, session_id: sessionId, run_id: runId, device,
  });
  if (import.meta.env.DEV) console.log('[analytics]', event, data);
  const ym = (window as Window & { ym?: Metrika }).ym;
  if (typeof ym !== 'function') return;
  try {
    ym(METRIKA_ID, 'reachGoal', event, data);
  } catch (error) {
    console.warn('Analytics error', error);
  }
}

let ended = false;

/** Вызывается один раз при запуске игры. */
export function startSession(): void {
  track('session_start', { is_new_player: storedPlayer === null, tutorial: tutorialGroup() });
  // pagehide надёжнее beforeunload, особенно на телефонах.
  window.addEventListener('pagehide', () => {
    if (ended) return;
    ended = true;
    track('session_end', {
      level: where?.level ?? null,
      level_kind: where?.kind ?? null,
      time_in_level_s: where ? Math.round((performance.now() - where.startedAt) / 1000) : null,
    });
  });
}

/** Номер попытки игрока на этом боссе (считаем по всем забегам на этом устройстве). */
export function bossAttempt(bossId: string): number {
  let counts: Record<string, number> = {};
  try {
    counts = JSON.parse(readStorage(BOSS_ATTEMPTS_KEY) ?? '{}') as Record<string, number>;
  } catch {
    counts = {};
  }
  const n = (Number(counts[bossId]) || 0) + 1;
  counts[bossId] = n;
  writeStorage(BOSS_ATTEMPTS_KEY, JSON.stringify(counts));
  return n;
}

/** Новый забег (или продолжение после перезапуска игры) — run_start; возврат на чекпоинт тот же забег. */
export function enterRun(id: string, params: Params): void {
  if (runId === id) return;
  runId = id;
  track('run_start', params);
}
