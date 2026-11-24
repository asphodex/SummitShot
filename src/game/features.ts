import Phaser from 'phaser';
import * as C from './constants';
import type { Layout, RectSpot } from './level';
import type { LevelPlan } from './season';

/**
 * Участки местности для "вылазки": уровень — не просто коридор вверх, а череда препятствий
 * с выбором пути. Здесь только данные (прямоугольники, брёвна); картинка и столкновения — в terrain.ts.
 */

type Rng = Phaser.Math.RandomDataGenerator;
type Segment = 'ledge' | 'gate' | 'ravine';

/** Как часто какой участок встречается в биоме (относительные веса). */
const WEIGHTS: Record<string, Record<Segment, number>> = {
  shore: { ledge: 1, gate: 0.8, ravine: 0.6 },
  tropics: { ledge: 0.8, gate: 1.8, ravine: 0.9 },
  alpine: { ledge: 1.8, gate: 0.5, ravine: 0.9 },
  mesa: { ledge: 1.2, gate: 0.7, ravine: 1.3 },
  caldera: { ledge: 1.2, gate: 0.6, ravine: 0.7 },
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
    else if (kind === 'ravine') addRavine(layout, rng, y - h, y);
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
  const range = kind === 'ravine' ? C.RAVINE_DEPTH : C.LEDGE_THICKNESS;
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
 * В тропиках вместо подъёма бывает расщелина с бревном — пролезть только пригнувшись.
 */
function addLedge(layout: Layout, rng: Rng, plan: LevelPlan, y: number, yBottom: number): void {
  const h = yBottom - y;
  const width = layout.maxX - layout.minX;
  const left = rng.frac() < 0.5;
  const tropics = plan.biome.id.endsWith('tropics');
  const crevice = rng.frac() < (tropics ? 0.6 : 0.2);

  let pass: [number, number];
  if (crevice) {
    const cx = rng.between(layout.minX + 80, layout.maxX - 80);
    pass = [cx - C.CREVICE_WIDTH / 2, cx + C.CREVICE_WIDTH / 2];
    layout.beams.push({ x1: pass[0] - 12, x2: pass[1] + 12, y: y + h / 2 });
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
 * Ущелье (спуск и подъём): можно спуститься на дно — там медленно — и выбраться наверх по стене,
 * а можно рискнуть мостом: он трещит под ногами и через секунду рушится.
 */
function addRavine(layout: Layout, rng: Rng, y: number, yBottom: number): void {
  const x = layout.minX - EDGE_PAD;
  const w = layout.maxX - layout.minX + EDGE_PAD * 2;
  const bridgeX = rng.between(layout.minX + 60, layout.maxX - 60 - C.BRIDGE_WIDTH);
  layout.ravines.push({ x, y, w, h: yBottom - y, bridgeX });
  // Стена наверху — по обе стороны моста (над мостом карабкаться не нужно, пока он цел).
  layout.climbs.push({ x, y, w: bridgeX - x, h: C.RAVINE_CLIMB });
  const right = bridgeX + C.BRIDGE_WIDTH;
  layout.climbs.push({ x: right, y, w: x + w - right, h: C.RAVINE_CLIMB });
}
