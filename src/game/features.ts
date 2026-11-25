import Phaser from 'phaser';
import * as C from './constants';
import type { Layout, RectSpot, TrapKind } from './level';
import type { LevelPlan } from './season';

/**
 * Участки местности для "вылазки": уровень — не просто коридор вверх, а череда препятствий
 * с выбором пути. Здесь только данные (прямоугольники, брёвна); картинка и столкновения — в terrain.ts.
 */

type Rng = Phaser.Math.RandomDataGenerator;
type Segment = 'ledge' | 'gate' | 'ravine' | 'fork' | 'trap';

/** Как часто какой участок встречается в биоме (относительные веса). */
const WEIGHTS: Record<string, Record<Segment, number>> = {
  shore: { ledge: 1, gate: 0.8, ravine: 0.6, fork: 0.9, trap: 0.6 },
  tropics: { ledge: 0.8, gate: 1.8, ravine: 0.9, fork: 1, trap: 0.8 },
  alpine: { ledge: 1.8, gate: 0.5, ravine: 0.9, fork: 0.8, trap: 1 },
  mesa: { ledge: 1.2, gate: 0.7, ravine: 1.3, fork: 1.2, trap: 1 },
  caldera: { ledge: 1.2, gate: 0.6, ravine: 0.7, fork: 0.8, trap: 1.2 },
};

/** Какие ловушки водятся в биоме. */
const TRAPS: Record<string, TrapKind[]> = {
  shore: ['spikes', 'geyser'],
  tropics: ['geyser', 'spikes'],
  alpine: ['rockfall', 'spikes'],
  mesa: ['rockfall', 'spikes'],
  caldera: ['geyser', 'rockfall'],
};

/** Края скал заходят за край прохода, чтобы не осталось щели у стены. */
const EDGE_PAD = 40;

export function addTerrain(layout: Layout, rng: Rng, plan: LevelPlan, top: number, bottom: number): void {
  if (plan.isTutorial) return;
  const progress = Math.max(0, (plan.level - 1) / (C.LEVELS_PER_SEASON - 1));
  const weights = WEIGHTS[plan.biome.id.replace(/^dusk-/, '')] ?? WEIGHTS.shore;
  let y = bottom - rng.between(120, 260);
  for (;;) {
    const kind = pickWeighted(rng, weights);
    const h = segmentHeight(kind, rng, progress);
    if (y - h < top + 80) break;
    if (kind === 'ledge') addLedge(layout, rng, plan, y - h, y);
    else if (kind === 'ravine') addRavine(layout, rng, plan, y - h, y);
    else if (kind === 'fork') addFork(layout, rng, plan, y - h, y);
    else if (kind === 'trap') addTrapRun(layout, rng, plan, y - h, y);
    else addGate(layout, rng, y - h, y);
    layout.bands.push({ top: y - h - 60, bottom: y + 60 });
    y -= h + rng.between(C.TERRAIN_GAP[0], C.TERRAIN_GAP[1]);
  }
}

function pickWeighted<T extends string>(rng: Rng, weights: Record<T, number>): T {
  const entries = Object.entries(weights) as [T, number][];
  let roll = rng.frac() * entries.reduce((s, [, w]) => s + w, 0);
  for (const [k, w] of entries) {
    roll -= w;
    if (roll <= 0) return k;
  }
  return entries[0][0];
}

function segmentHeight(kind: Segment, rng: Rng, progress: number): number {
  if (kind === 'gate') return C.GATE_THICKNESS;
  const range = { ravine: C.RAVINE_DEPTH, ledge: C.LEDGE_THICKNESS, fork: C.FORK_LENGTH, trap: C.TRAP_RUN_LENGTH }[kind];
  return Math.round(Phaser.Math.Linear(range[0], range[1], progress)) + rng.between(-10, 10);
}

/** Заполняет полосу [y, y+h] скалой во всю ширину, кроме проёмов gaps (x1..x2). */
function fillBand(layout: Layout, y: number, h: number, gaps: [number, number][]): void {
  const sorted = [...gaps].sort((a, b) => a[0] - b[0]);
  let x = layout.minX - EDGE_PAD;
  for (const [g1, g2] of sorted) {
    if (g1 > x) layout.walls.push({ x, y, w: g1 - x, h });
    x = Math.max(x, g2);
  }
  const end = layout.maxX + EDGE_PAD;
  if (end > x) layout.walls.push({ x, y, w: end - x, h });
}

/**
 * Уступ: скальный пояс во всю ширину. Обход — пологий подъём у одного края (далеко),
 * короткий путь — карабкаться по стене (медленно, тратит выносливость, стрелять нельзя).
 * В тропиках вместо лестницы бывает расщелина: вход под нависшим камнем (пригнуться),
 * дальше крутая тропа — медленно, но без затрат выносливости.
 */
function addLedge(layout: Layout, rng: Rng, plan: LevelPlan, y: number, yBottom: number): void {
  addCliffBand(layout, rng, plan, y, yBottom - y, true);
}

/** Скальный пояс с обходом (лестница или расщелина с бревном) и стеной для карабканья. */
function addCliffBand(layout: Layout, rng: Rng, plan: LevelPlan, y: number, h: number, allowCrevice: boolean): void {
  const width = layout.maxX - layout.minX;
  const left = rng.frac() < 0.5;
  const tropics = plan.biome.id.endsWith('tropics');
  const crevice = allowCrevice && rng.frac() < (tropics ? 0.6 : 0.2);

  let pass: [number, number];
  if (crevice) {
    const cx = rng.between(layout.minX + 80, layout.maxX - 80);
    pass = [cx - C.CREVICE_WIDTH / 2, cx + C.CREVICE_WIDTH / 2];
    // Нависший камень у входа — под ним пригнуться, дальше крутая тропа вверх.
    layout.beams.push({ x1: pass[0] - 12, x2: pass[1] + 12, y: y + h - 22 });
    layout.gullies.push({ x: pass[0], y, w: pass[1] - pass[0], h });
  } else {
    pass = left
      ? [layout.minX - EDGE_PAD, layout.minX + C.RAMP_WIDTH]
      : [layout.maxX - C.RAMP_WIDTH, layout.maxX + EDGE_PAD];
    layout.ramps.push({ x: pass[0], y, w: pass[1] - pass[0], h });
  }

  // Стена для карабканья — подальше от обхода, чтобы выбор был настоящим.
  const passMid = (pass[0] + pass[1]) / 2;
  let climbX = 0;
  for (let attempt = 0; attempt < 12; attempt++) {
    climbX = rng.between(layout.minX + 40, layout.maxX - 40 - C.CLIMB_WIDTH);
    if (Math.abs(climbX + C.CLIMB_WIDTH / 2 - passMid) > width * 0.35) break;
  }
  const climb: RectSpot = { x: climbX, y, w: C.CLIMB_WIDTH, h };
  layout.climbs.push(climb);
  layout.ledges.push({ x: layout.minX - EDGE_PAD, y, w: width + EDGE_PAD * 2, h });
  fillBand(layout, y, h, [pass, [climb.x, climb.x + climb.w]]);
}

/** Ворота: каменная стена, проходы только под брёвнами — пригнуться или перекатиться. */
function addGate(layout: Layout, rng: Rng, y: number, yBottom: number): void {
  const h = yBottom - y;
  const half = C.GATE_OPENING / 2;
  const first = rng.between(layout.minX + 60 + half, layout.maxX - 60 - half);
  let second = first;
  for (let attempt = 0; attempt < 12 && Math.abs(second - first) < 260; attempt++) {
    second = rng.between(layout.minX + 60 + half, layout.maxX - 60 - half);
  }
  const openings: [number, number][] = [[first - half, first + half]];
  if (Math.abs(second - first) >= 260) openings.push([second - half, second + half]);
  for (const [x1, x2] of openings) layout.beams.push({ x1: x1 - 14, x2: x2 + 14, y: y + h / 2 });
  fillBand(layout, y, h, openings);
}

/**
 * Ущелье: с ближнего края спрыгиваешь вниз (обратно не забраться), по дну — нижнему ярусу —
 * идёшь к дальней скале и выбираешься по лестнице или верёвке, как на уступе.
 */
function addRavine(layout: Layout, rng: Rng, plan: LevelPlan, y: number, yBottom: number): void {
  const x = layout.minX - EDGE_PAD;
  const w = layout.maxX - layout.minX + EDGE_PAD * 2;
  addCliffBand(layout, rng, plan, y, C.RAVINE_WALL, false);
  const floorTop = y + C.RAVINE_WALL;
  layout.ravines.push({ x, y: floorTop, w, h: yBottom - floorTop });
  layout.drops.push({ x, y: yBottom - C.DROP_HEIGHT, w, h: C.DROP_HEIGHT });
}

function trapKindFor(rng: Rng, plan: LevelPlan): TrapKind {
  return rng.pick(TRAPS[plan.biome.id.replace(/^dusk-/, '')] ?? TRAPS.shore);
}

/** Ставит ловушки одного вида в прямоугольник области. */
function fillTraps(layout: Layout, rng: Rng, kind: TrapKind, area: RectSpot): void {
  if (kind === 'rockfall') {
    layout.traps.push({ kind, ...area, phase: 0 });
    return;
  }
  if (kind === 'geyser') {
    const n = Math.max(2, Math.round(area.h / 150));
    for (let i = 0; i < n; i++) {
      const x = rng.between(area.x + 50, area.x + area.w - 50);
      const y = area.y + (area.h / n) * (i + 0.5) + rng.between(-25, 25);
      layout.traps.push({ kind, x, y, w: 0, h: 0, phase: rng.frac() * C.GEYSER_PERIOD });
    }
    return;
  }
  // Шипы: ряды плит во всю ширину. Фазы плит сдвинуты волной — проход открывается по очереди,
  // его надо поймать. В каждом втором ряду одна плита пропущена — безопасная, но узкая щель.
  const n = Math.max(2, Math.round(area.w / 125));
  const plateW = area.w / n;
  let row = 0;
  for (let y = area.y + 30; y < area.y + area.h - 50; y += 110, row++) {
    const skip = row % 2 === 1 ? rng.between(0, n - 1) : -1;
    const rowPhase = rng.frac() * 2;
    for (let i = 0; i < n; i++) {
      if (i === skip) continue;
      layout.traps.push({ kind, x: area.x + i * plateW, y, w: plateW - 4, h: 52, phase: rowPhase + i * 0.35 });
    }
  }
}

/**
 * Развилка: хребет делит путь на две тропы. Одна прямая, но с ловушками;
 * на другой лаз под бревном, за ним тайник — и пара сторожей.
 */
function addFork(layout: Layout, rng: Rng, plan: LevelPlan, y: number, yBottom: number): void {
  const mid = (layout.minX + layout.maxX) / 2 + rng.between(-110, 110);
  const ridge: RectSpot = { x: mid - C.RIDGE_WIDTH / 2, y: y + 50, w: C.RIDGE_WIDTH, h: yBottom - y - 100 };
  layout.walls.push(ridge);
  const lanes: RectSpot[] = [
    { x: layout.minX, y: ridge.y, w: ridge.x - layout.minX, h: ridge.h },
    { x: ridge.x + ridge.w, y: ridge.y, w: layout.maxX - ridge.x - ridge.w, h: ridge.h },
  ];
  const trapLane = rng.frac() < 0.5 ? 0 : 1;
  const trap = lanes[trapLane];
  const loot = lanes[1 - trapLane];
  fillTraps(layout, rng, trapKindFor(rng, plan), { x: trap.x, y: trap.y + 40, w: trap.w, h: trap.h - 80 });

  // Лаз: стена поперёк тропы с проёмом под бревном.
  const gateY = loot.y + loot.h - 90;
  const holeX = rng.between(loot.x + 50, loot.x + loot.w - 50 - C.GATE_OPENING);
  layout.walls.push({ x: loot.x - EDGE_PAD, y: gateY, w: holeX - loot.x + EDGE_PAD, h: C.GATE_THICKNESS });
  const after = holeX + C.GATE_OPENING;
  layout.walls.push({ x: after, y: gateY, w: loot.x + loot.w - after + EDGE_PAD, h: C.GATE_THICKNESS });
  layout.beams.push({ x1: holeX - 14, x2: after + 14, y: gateY + C.GATE_THICKNESS / 2 });

  const cache = { x: loot.x + loot.w / 2 + rng.between(-40, 40), y: loot.y + 90 + rng.between(0, 80) };
  layout.caches.push(cache);
  const guard = rng.pick(plan.enemyKinds);
  for (const dx of [-60, 60]) layout.spawns.push({ kind: guard, x: cache.x + dx, y: cache.y + 70 });
}

/** Участок с ловушками во всю ширину; иногда посередине лежит тайник — приманка. */
function addTrapRun(layout: Layout, rng: Rng, plan: LevelPlan, y: number, yBottom: number): void {
  const area: RectSpot = { x: layout.minX, y, w: layout.maxX - layout.minX, h: yBottom - y };
  fillTraps(layout, rng, trapKindFor(rng, plan), area);
  if (rng.frac() < 0.45) layout.caches.push({ x: rng.between(area.x + 80, area.x + area.w - 80), y: y + area.h / 2 });
}
