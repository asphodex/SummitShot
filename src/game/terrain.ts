import Phaser from 'phaser';
import * as C from './constants';
import type { Layout, RectSpot, TrapSpot } from './level';
import type { Biome } from './season';
import { biomeKey, toColor } from './textures';

/** Ловушка на сцене: картинка и таймер (камнепад — пауза между камнями, гейзер — до извержения). */
interface Trap {
  spot: TrapSpot;
  g: Phaser.GameObjects.Graphics;
  /** Шипы: 0 — спрятаны, 1 — предупреждение, 2 — торчат. */
  state: number;
  timer: number;
}

const SPIKE_CYCLE = C.SPIKE_DOWN + C.SPIKE_WARN + C.SPIKE_UP;

/** Что делать с героем у обрыва: спрыгнуть вниз (на landY) или упереться (не забраться обратно). */
export type DropResult = { kind: 'jump'; landY: number } | { kind: 'block'; y: number } | null;


/** Псевдослучайное число 0..1 от координат — узор скалы одинаковый при каждом построении. */
function hash(x: number, y: number): number {
  const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

/**
 * Местность вылазки на сцене: рисует скалы, стены для карабканья и подъёмы,
 * отвечает на вопросы "можно ли тут пройти" и "карабкается ли герой".
 */
export class Terrain {
  readonly walls: RectSpot[];
  readonly climbs: RectSpot[];
  private readonly ramps: RectSpot[];
  private readonly gullies: RectSpot[];
  private readonly drops: RectSpot[];
  private readonly traps: Trap[];
  private time = 0;

  constructor(private scene: Phaser.Scene, layout: Layout, private biome: Biome) {
    this.walls = layout.walls;
    this.climbs = layout.climbs;
    this.ramps = layout.ramps;
    this.gullies = layout.gullies;
    this.drops = layout.drops;
    for (const r of layout.ledges) drawTier(scene, r);
    for (const r of layout.ravines) drawRavine(scene, r, biome);
    for (const r of layout.drops) drawDrop(scene, r, biome);
    this.traps = layout.traps.map((spot) => ({
      spot, g: scene.add.graphics().setDepth(C.DEPTH.decal + 0.7), state: -1,
      timer: spot.kind === 'geyser' ? spot.phase : C.ROCKFALL_INTERVAL,
    }));
    for (const t of this.traps) {
      if (t.spot.kind === 'geyser') drawVent(t.g, t.spot, biome);
      if (t.spot.kind === 'rockfall') drawRockfallZone(t.g, t.spot, biome);
    }
    for (const r of layout.ramps) drawRamp(scene, r, biome);
    for (const r of layout.gullies) drawGully(scene, r, biome);
    for (const r of layout.climbs) drawClimb(scene, r, biome);
    for (const r of layout.walls) drawWall(scene, r, biome);
  }

  /** Выталкивает круг (x, y, r) из скал (а врагов — ещё и из обрывов). true — был упор. */
  pushOut(o: { x: number; y: number }, r: number, withDrops = false): boolean {
    let hit = false;
    for (const w of withDrops ? [...this.walls, ...this.drops] : this.walls) {
      if (o.y < w.y - r || o.y > w.y + w.h + r || o.x < w.x - r || o.x > w.x + w.w + r) continue;
      const cx = Phaser.Math.Clamp(o.x, w.x, w.x + w.w);
      const cy = Phaser.Math.Clamp(o.y, w.y, w.y + w.h);
      const dx = o.x - cx;
      const dy = o.y - cy;
      const d = Math.hypot(dx, dy);
      if (d >= r) continue;
      hit = true;
      if (d > 0.001) {
        o.x = cx + (dx / d) * r;
        o.y = cy + (dy / d) * r;
        continue;
      }
      // Центр внутри скалы — выталкиваем к ближайшему краю.
      const exits = [o.x - w.x, w.x + w.w - o.x, o.y - w.y, w.y + w.h - o.y];
      const i = exits.indexOf(Math.min(...exits));
      if (i === 0) o.x = w.x - r;
      else if (i === 1) o.x = w.x + w.w + r;
      else if (i === 2) o.y = w.y - r;
      else o.y = w.y + w.h + r;
    }
    return hit;
  }

  /** Скала или отвесная стена в точке — стрелы и низкие снаряды сюда не пролетают. */
  blocksShot(x: number, y: number): boolean {
    const inside = (r: RectSpot) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h;
    return this.walls.some(inside) || this.climbs.some(inside);
  }

  /** Между двумя точками скала — не видно (для автоприцела). */
  lineBlocked(x1: number, y1: number, x2: number, y2: number): boolean {
    const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 18);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (this.blocksShot(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t)) return true;
    }
    return false;
  }

  /** Подъём под ногами: лестница, крутая тропа или ровная земля. */
  slopeAt(x: number, y: number): 'stairs' | 'gully' | null {
    const inside = (r: RectSpot) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h;
    if (this.ramps.some(inside)) return 'stairs';
    if (this.gullies.some(inside)) return 'gully';
    return null;
  }

  /** Стена для карабканья под точкой (null — не на стене). */
  climbAt(x: number, y: number): RectSpot | null {
    return this.climbs.find((c) => x > c.x && x < c.x + c.w && y > c.y && y < c.y + c.h) ?? null;
  }

  /**
   * Обрыв: идёшь к нему снизу — спрыгиваешь на дно (landY), со дна обратно — упираешься.
   * prevY — где герой был до шага, y — где оказался.
   */
  crossDrop(x: number, prevY: number, y: number, r: number): DropResult {
    for (const d of this.drops) {
      if (x < d.x || x > d.x + d.w) continue;
      const top = d.y;
      const bottom = d.y + d.h;
      if (prevY >= bottom && y < prevY && y < bottom + r) return { kind: 'jump', landY: top - r - 4 };
      if (prevY <= top && y + r > top) return { kind: 'block', y: top - r };
    }
    return null;
  }

  /**
   * Ловушки: шипы ходят по циклу, камнепад сыплет камни на героя в зоне,
   * гейзеры извергаются по расписанию (только на экране). blast — круг-предупреждение с ударом.
   */
  updateTraps(dt: number, px: number, py: number, camTop: number, camBottom: number,
    blast: (x: number, y: number, r: number, delay: number) => void): void {
    this.time += dt;
    for (const t of this.traps) {
      const s = t.spot;
      if (s.kind === 'spikes') {
        const state = this.spikeState(s);
        if (state !== t.state) {
          t.state = state;
          drawSpikes(t.g, s, state, this.biome);
        }
        t.g.setX(state === 1 ? Math.sin(this.time * 60) * 1.5 : 0);
      } else if (s.kind === 'rockfall') {
        if (px < s.x || px > s.x + s.w || py < s.y || py > s.y + s.h) continue;
        t.timer -= dt;
        if (t.timer > 0) continue;
        t.timer = C.ROCKFALL_INTERVAL;
        blast(px + Phaser.Math.Between(-90, 90), py - Phaser.Math.Between(0, 110), C.ROCKFALL_RADIUS, C.ROCKFALL_DELAY);
      } else {
        t.timer -= dt;
        if (t.timer > 0) continue;
        t.timer += C.GEYSER_PERIOD;
        if (s.y > camTop - 60 && s.y < camBottom + 60) blast(s.x, s.y, C.GEYSER_RADIUS, C.GEYSER_WARN);
      }
    }
  }

  private spikeState(s: TrapSpot): number {
    const t = (this.time + s.phase) % SPIKE_CYCLE;
    return t < C.SPIKE_DOWN ? 0 : t < C.SPIKE_DOWN + C.SPIKE_WARN ? 1 : 2;
  }

  /** Под точкой торчат шипы. */
  spikeUpAt(x: number, y: number): boolean {
    return this.traps.some((t) => t.spot.kind === 'spikes' && t.state === 2
      && x > t.spot.x && x < t.spot.x + t.spot.w && y > t.spot.y && y < t.spot.y + t.spot.h);
  }

  /** Точка внутри скалы — туда нельзя ставить врагов и награды. */
  blocked(x: number, y: number, margin: number): boolean {
    return this.walls.some((w) => x > w.x - margin && x < w.x + w.w + margin && y > w.y - margin && y < w.y + w.h + margin);
  }
}

/**
 * Скала — непроходимая каменная масса: тёмная обводка, каменный верх с валунами
 * и высокая тёмная грань снизу (её видно из-за наклона камеры).
 */
function drawWall(scene: Phaser.Scene, r: RectSpot, b: Biome): void {
  // У высоких уступов грань выше — так виден перепад высоты; у тонких стен ворот — пониже.
  const FACE = r.h >= 100 ? Math.min(64, r.h * 0.45) : Math.min(34, r.h - 8);
  const depth = C.DEPTH.world + r.y + r.h;
  const g = scene.add.graphics().setDepth(depth);
  const top = toColor(b.cliff);
  const light = toColor(b.cliffLight);
  const dark = toColor(b.cliffDark);
  const lip = r.y + r.h - FACE;
  const right = r.x + r.w;
  g.fillStyle(0x142033, 0.2).fillRoundedRect(r.x + 3, r.y + 8, r.w + 4, r.h, 6);
  g.fillStyle(dark).fillRoundedRect(r.x - 2, r.y - 2, r.w + 4, r.h + 4, 5);
  g.fillStyle(top).fillRect(r.x, r.y, r.w, r.h - FACE);
  // Грани на верхней плоскости и сколы на отвесном краю.
  for (let y = r.y; y < lip; y += 30) {
    for (let x = r.x; x < right; x += 44) {
      const k = hash(x, y);
      g.fillStyle(k > 0.5 ? light : dark, 0.24);
      g.fillTriangle(x, y, Math.min(x + 44, right), y, Math.min(x + k * 42, right), Math.min(y + 30, lip));
    }
  }
  for (let x = r.x; x < right; x += 28) {
    const next = Math.min(x + 28, right);
    const split = x + (next - x) * hash(x, lip);
    g.fillStyle(0x101a2b, 0.32).fillTriangle(x, lip + FACE, next, lip + FACE, split, lip);
    g.fillStyle(light, 0.38).fillTriangle(x, lip, split, lip, x, lip + FACE * 0.7);
    g.fillStyle(light, 0.8).fillTriangle(x, lip, next, lip, split, lip + 3 + hash(x, r.y) * 5);
  }
  g.lineStyle(2, light, 0.9).lineBetween(r.x, lip, right, lip);
  // Валуны по верху — сразу видно, что здесь не пройти.
  for (let x = r.x + 30; x < r.x + r.w - 20; x += 64 + hash(x, r.y) * 40) {
    const y = r.y + 8 + hash(x, r.h) * Math.max(0, r.h - FACE - 30);
    scene.add.image(x, y, biomeKey(b, `rock${Math.floor(hash(y, x) * 3)}`))
      .setScale(0.55 + hash(x, y) * 0.3).setOrigin(0.5, 0.7).setDepth(depth + 0.5);
  }
}

/**
 * Стена для карабканья: отвесная скала с неровными зацепами и свисающей верёвкой с узлами —
 * знак "здесь можно лезть". Зацепы раскиданы неровно, чтобы не путать со ступенями.
 */
function drawClimb(scene: Phaser.Scene, r: RectSpot, b: Biome): void {
  const g = scene.add.graphics().setDepth(C.DEPTH.decal + 0.6);
  const face = toColor(b.cliff);
  const light = toColor(b.cliffLight);
  const dark = toColor(b.cliffDark);
  g.fillStyle(dark, 1).fillRect(r.x, r.y, r.w, r.h);
  g.fillStyle(face, 1).fillRect(r.x + 4, r.y + 4, r.w - 8, r.h - 8);
  g.lineStyle(2, 0x000000, 0.22);
  for (let x = r.x + 12; x < r.x + r.w - 6; x += 20 + hash(x, r.y) * 12) g.lineBetween(x, r.y + 6, x - 4, r.y + r.h - 4);
  for (let y = r.y + 14; y < r.y + r.h - 8; y += 15) {
    for (let x = r.x + 12; x < r.x + r.w - 10; x += 24) {
      const k = hash(x, y);
      if (k < 0.5) continue;
      const hx = x + (k - 0.5) * 18;
      g.fillStyle(light, 1).fillEllipse(hx, y, 7 + k * 4, 5);
      g.fillStyle(0x000000, 0.35).fillEllipse(hx + 1, y + 3, 7 + k * 4, 3);
    }
  }
  // Верёвка с узлами от колышка на краю — по центру стены.
  const cx = r.x + r.w / 2;
  g.fillStyle(0x5a3a20, 1).fillRect(cx - 5, r.y - 6, 10, 10);
  g.lineStyle(4, 0xc8a066, 1);
  g.beginPath();
  g.moveTo(cx, r.y);
  for (let y = r.y; y <= r.y + r.h; y += 8) g.lineTo(cx + Math.sin((y - r.y) / 14) * 3, y);
  g.strokePath();
  g.fillStyle(0x8a6034, 1);
  for (let y = r.y + 16; y < r.y + r.h - 4; y += 22) g.fillCircle(cx + Math.sin((y - r.y) / 14) * 3, y, 4);
  g.lineStyle(3, light, 0.9).lineBetween(r.x, r.y + 1, r.x + r.w, r.y + 1);
}

/**
 * Ярус над уступом: земля выше чуть светлее (ближе к небу), а под скалой на нижний ярус
 * падает тень — вместе это читается как перепад высоты, а не полоса на земле.
 */
function drawTier(scene: Phaser.Scene, r: RectSpot): void {
  scene.add.rectangle(r.x, 0, r.w, r.y, 0xffffff, 0.05).setOrigin(0).setDepth(C.DEPTH.decal + 0.3);
  const g = scene.add.graphics().setDepth(C.DEPTH.decal + 0.5);
  const bottom = r.y + r.h;
  for (let i = 0; i < 8; i++) g.fillStyle(0x000000, 0.32 * (1 - i / 8)).fillRect(r.x, bottom + i * 7, r.w, 7);
}

/** Дно ущелья — нижний ярус: темнее земли, с осыпью; у ближнего края тень от обрыва. */
function drawRavine(scene: Phaser.Scene, r: RectSpot, b: Biome): void {
  const g = scene.add.graphics().setDepth(C.DEPTH.decal + 0.4);
  g.fillStyle(0x000000, 0.22).fillRect(r.x, r.y, r.w, r.h);
  g.fillStyle(toColor(b.rockDark), 0.7);
  for (let x = r.x + 20; x < r.x + r.w; x += 46) {
    g.fillCircle(x + hash(x, r.y) * 24, r.y + 20 + hash(r.y, x) * Math.max(10, r.h - 60), 4 + hash(x, x) * 5);
  }
  const bottom = r.y + r.h;
  for (let i = 0; i < 6; i++) g.fillStyle(0x000000, 0.28 * (1 - i / 6)).fillRect(r.x, bottom - C.DROP_HEIGHT - (i + 1) * 8, r.w, 8);
}

/** Край обрыва: светлая кромка земли и тёмный срез вниз — отсюда спрыгивают. */
function drawDrop(scene: Phaser.Scene, r: RectSpot, b: Biome): void {
  const g = scene.add.graphics().setDepth(C.DEPTH.decal + 0.45);
  g.fillStyle(toColor(b.cliffDark), 1).fillRect(r.x, r.y, r.w, r.h * 0.6);
  g.fillStyle(toColor(b.groundLight), 1).fillRect(r.x, r.y + r.h * 0.6, r.w, r.h * 0.4);
  // Неровная кромка: комья земли свисают в обрыв.
  g.fillStyle(toColor(b.groundLight), 1);
  for (let x = r.x; x < r.x + r.w; x += 18) {
    g.fillTriangle(x, r.y + r.h * 0.6, x + 9, r.y + r.h * 0.6 - 4 - hash(x, r.y) * 8, x + 18, r.y + r.h * 0.6);
  }
}

/** Плита с шипами: спрятаны — только отверстия, предупреждение — кончики, торчат — частокол. */
function drawSpikes(g: Phaser.GameObjects.Graphics, s: TrapSpot, state: number, b: Biome): void {
  g.clear();
  g.fillStyle(0x18202d, 0.95).fillRoundedRect(s.x, s.y + 3, s.w, s.h, 6);
  g.fillStyle(toColor(b.rockDark)).fillRoundedRect(s.x, s.y, s.w, s.h, 6);
  g.fillStyle(state === 1 ? 0xff5634 : 0x1d2940, state === 1 ? 0.52 : 0.3)
    .fillRoundedRect(s.x + 3, s.y + 3, s.w - 6, s.h - 6, 4);
  g.lineStyle(2, toColor(b.rockLight), 0.5).strokeRoundedRect(s.x, s.y, s.w, s.h, 6);
  const tip = state === 0 ? 0 : state === 1 ? 6 : 22;
  for (let y = s.y + 14; y < s.y + s.h - 4; y += 16) {
    for (let x = s.x + 10; x < s.x + s.w - 6; x += 16) {
      if (tip === 0) {
        g.fillStyle(0x151828, 0.8).fillEllipse(x, y, 8, 5);
        continue;
      }
      g.fillStyle(0xd8dce4, 1).fillTriangle(x - 4, y + 2, x, y + 2 - tip, x + 4, y + 2);
      g.fillStyle(0x8a909c, 1).fillTriangle(x, y + 2, x, y + 2 - tip, x + 4, y + 2);
    }
  }
  if (state === 1) g.lineStyle(3, 0xff5a4a, 0.8).strokeRoundedRect(s.x, s.y, s.w, s.h, 6);
}

/** Жерло гейзера: тёмное кольцо с жидкостью биома. */
function drawVent(g: Phaser.GameObjects.Graphics, s: TrapSpot, b: Biome): void {
  g.fillStyle(toColor(b.rockDark), 1).fillEllipse(s.x, s.y, 54, 30);
  g.fillStyle(toColor(b.pool), 1).fillEllipse(s.x, s.y, 36, 18);
  g.fillStyle(toColor(b.poolLight), 0.8).fillEllipse(s.x - 6, s.y - 3, 12, 5);
}

/** Зона камнепада: осыпь мелких камней и трещины — видно, что здесь сверху что-то падает. */
function drawRockfallZone(g: Phaser.GameObjects.Graphics, s: TrapSpot, b: Biome): void {
  g.fillStyle(toColor(b.rockDark), 0.55);
  for (let i = 0; i < Math.round((s.w * s.h) / 5000); i++) {
    const x = s.x + ((i * 97) % Math.max(1, Math.floor(s.w)));
    const y = s.y + ((i * 61) % Math.max(1, Math.floor(s.h)));
    g.fillCircle(x, y, 3 + (i % 3));
  }
  g.lineStyle(2, toColor(b.rockDark), 0.35);
  for (let i = 0; i < Math.round(s.h / 120); i++) {
    const y = s.y + 60 + i * 120;
    g.lineBetween(s.x + 40 + i * 60, y, s.x + 90 + i * 60, y + 18);
  }
}

/** Крутая тропа в расщелине: осыпь между тёмными стенками и стрелки вверх. */
function drawGully(scene: Phaser.Scene, r: RectSpot, b: Biome): void {
  const g = scene.add.graphics().setDepth(C.DEPTH.decal + 0.6);
  const dark = toColor(b.cliffDark);
  g.fillStyle(toColor(b.groundDark), 1).fillRect(r.x, r.y, r.w, r.h);
  // Осыпь: мелкие камни, гуще к краям.
  for (let y = r.y + 6; y < r.y + r.h; y += 9) {
    for (let x = r.x + 4; x < r.x + r.w - 4; x += 10) {
      const k = hash(x, y);
      if (k < 0.55) continue;
      g.fillStyle(k > 0.85 ? toColor(b.rockLight) : toColor(b.rockDark), 0.8).fillCircle(x + k * 6, y, 1.5 + k * 2);
    }
  }
  for (let i = 0; i < 3; i++) {
    g.fillStyle(dark, 0.3).fillRect(r.x, r.y, 4 + i * 5, r.h).fillRect(r.x + r.w - 4 - i * 5, r.y, 4 + i * 5, r.h);
  }
  const cx = r.x + r.w / 2;
  g.lineStyle(3, toColor(b.groundLight), 0.55);
  for (let y = r.y + 20; y < r.y + r.h - 36; y += 34) {
    g.beginPath();
    g.moveTo(cx - 10, y + 7);
    g.lineTo(cx, y);
    g.lineTo(cx + 10, y + 7);
    g.strokePath();
  }
}

/**
 * Лестница в обход уступа: каменные ступени (светлая проступь, тёмный подступенок)
 * между боковыми стенками — подъём, а не просто проход.
 */
function drawRamp(scene: Phaser.Scene, r: RectSpot, b: Biome): void {
  const g = scene.add.graphics().setDepth(C.DEPTH.decal + 0.6);
  const tread = toColor(b.rockLight);
  const riser = toColor(b.rockDark);
  const side = toColor(b.cliffDark);
  g.fillStyle(toColor(b.rock), 1).fillRect(r.x, r.y, r.w, r.h);
  for (let y = r.y; y < r.y + r.h; y += C.STAIR_STEP) {
    const h = Math.min(C.STAIR_STEP, r.y + r.h - y);
    g.fillStyle(tread, 1).fillRect(r.x + 10, y, r.w - 20, h * 0.65);
    g.fillStyle(riser, 1).fillRect(r.x + 10, y + h * 0.65, r.w - 20, h * 0.35);
    g.fillStyle(0xffffff, 0.25).fillRect(r.x + 10, y, r.w - 20, 2);
  }
  // Боковые стенки лестницы.
  g.fillStyle(side, 1).fillRect(r.x, r.y, 10, r.h).fillRect(r.x + r.w - 10, r.y, 10, r.h);
  // Тень от уступа под нижней ступенью.
  g.fillStyle(0x000000, 0.25).fillRect(r.x, r.y + r.h, r.w, 8);
}
