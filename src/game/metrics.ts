import { BOSS_ATTEMPTS_KEY, METRIKA_ID, PLAYER_ID_KEY, TUTORIAL_RESULT_KEY } from './constants';
import { isTouchDevice } from './view';

/** Дата сборки — подставляет Vite (vite.config.ts). */
declare const __BUILD__: string;

declare global {
  interface Window {
    ym?: (id: number, method: string, ...args: unknown[]) => void;
  }
}

type Params = Record<string, string | number | boolean | string[] | null>;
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

/**
 * Отправляет событие целью в Яндекс Метрику: идентификатор цели = имя события,
 * параметры уходят в параметры визита, вложенными под именем события.
 */
export function track(event: string, params: Params = {}): void {
  const payload = {
    ...params,
    player_id: playerId, session_id: sessionId, run_id: runId, build: __BUILD__, device,
  };
  if (import.meta.env.DEV) console.debug('[metrics]', event, payload);
  try {
    window.ym?.(METRIKA_ID, 'reachGoal', event, { [event]: payload });
  } catch {
    // Метрика заблокирована или не загрузилась — игре это не мешает.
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
