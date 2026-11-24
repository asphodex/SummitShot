import Phaser from 'phaser';
import * as C from './constants';
import type { Layout, RavineSpot, RectSpot, TrapSpot } from './level';
import type { Biome } from './season';
import { toColor } from './textures';

/** Мост через ущелье: цел, трещит (секунды до обрушения) или уже рухнул. */
interface Bridge {
  ravine: RavineSpot;
  crack: number | null;
  gone: boolean;
  g: Phaser.GameObjects.Graphics;
}

/** Ловушка на сцене: картинка и таймер (камнепад — пауза между камнями, гейзер — до извержения). */
interface Trap {
  spot: TrapSpot;
  g: Phaser.GameObjects.Graphics;
  /** Шипы: 0 — спрятаны, 1 — предупреждение, 2 — торчат. */
  state: number;
  timer: number;
}

const SPIKE_CYCLE = C.SPIKE_DOWN + C.SPIKE_WARN + C.SPIKE_UP;

/** Что случилось с мостом за кадр. */
export type TerrainEvent = { kind: 'crack' | 'collapse'; x: number; y: number; onIt: boolean } | null;

/** Высота видимой "лицевой" стороны скалы (вид сверху под углом — видна южная грань). */
const FACE = 26;

/**
 * Местность вылазки на сцене: рисует скалы, стены для карабканья и подъёмы,
 * отвечает на вопросы "можно ли тут пройти" и "карабкается ли герой".
 */
export class Terrain {
  readonly walls: RectSpot[];
  readonly climbs: RectSpot[];
  private readonly ravines: RavineSpot[];
  private readonly bridges: Bridge[];
  private readonly traps: Trap[];
  private time = 0;

  constructor(private scene: Phaser.Scene, layout: Layout, private biome: Biome) {
    this.walls = layout.walls;
    this.climbs = layout.climbs;
    this.ravines = layout.ravines;
    for (const r of layout.ravines) drawRavine(scene, r, biome);
    this.bridges = layout.ravines.map((ravine) => ({ ravine, crack: null, gone: false, g: drawBridge(scene, ravine, biome) }));
    this.traps = layout.traps.map((spot) => ({
      spot, g: scene.add.graphics().setDepth(C.DEPTH.decal + 0.7), state: -1,
      timer: spot.kind === 'geyser' ? spot.phase : C.ROCKFALL_INTERVAL,
    }));
    for (const t of this.traps) {
      if (t.spot.kind === 'geyser') drawVent(t.g, t.spot, biome);
      if (t.spot.kind === 'rockfall') drawRockfallZone(t.g, t.spot, biome);
    }
    for (const r of layout.ramps) drawRamp(scene, r, biome);
    for (const r of layout.climbs) drawClimb(scene, r, biome);
    for (const r of layout.walls) drawWall(scene, r, biome);
  }

  /** Выталкивает круг (x, y, r) из скал. true — был упор. */
  pushOut(o: { x: number; y: number }, r: number): boolean {
    let hit = false;
    for (const w of this.walls) {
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

  /** Стена для карабканья под точкой (null — не на стене). */
  climbAt(x: number, y: number): RectSpot | null {
    return this.climbs.find((c) => x > c.x && x < c.x + c.w && y > c.y && y < c.y + c.h) ?? null;
  }

  private onBridge(b: Bridge, x: number, y: number): boolean {
    const r = b.ravine;
    return !b.gone && x > r.bridgeX && x < r.bridgeX + C.BRIDGE_WIDTH && y > r.y && y < r.y + r.h;
  }

  /** На дне ущелья (не на целом мосту) — идти медленнее. */
  inRavine(x: number, y: number): boolean {
    for (const r of this.ravines) {
      if (x < r.x || x > r.x + r.w || y < r.y + C.RAVINE_CLIMB || y > r.y + r.h) continue;
      return !this.bridges.some((b) => b.ravine === r && this.onBridge(b, x, y));
    }
    return false;
  }

  /** Мосты: первый шаг — трещит, через BRIDGE_COLLAPSE секунд рушится, и на его месте тоже приходится карабкаться. */
  update(dt: number, px: number, py: number): TerrainEvent {
    let event: TerrainEvent = null;
    for (const b of this.bridges) {
      if (b.gone) continue;
      const on = this.onBridge(b, px, py);
      if (b.crack === null) {
        if (!on) continue;
        b.crack = C.BRIDGE_COLLAPSE;
        event = { kind: 'crack', x: px, y: py, onIt: true };
        continue;
      }
      b.crack -= dt;
      b.g.setX(Math.sin(b.crack * 70) * 2);
      if (b.crack > 0) continue;
      b.gone = true;
      const r = b.ravine;
      this.climbs.push({ x: r.bridgeX, y: r.y, w: C.BRIDGE_WIDTH, h: C.RAVINE_CLIMB });
      this.scene.tweens.add({ targets: b.g, alpha: 0, y: 40, duration: 380, onComplete: () => b.g.destroy() });
      event = { kind: 'collapse', x: r.bridgeX + C.BRIDGE_WIDTH / 2, y: r.y + r.h / 2, onIt: on };
    }
    return event;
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

/** Скала: верхняя площадка (приподнятая земля), светлая кромка и тёмная лицевая грань снизу. */
function drawWall(scene: Phaser.Scene, r: RectSpot, b: Biome): void {
  const g = scene.add.graphics().setDepth(C.DEPTH.world + r.y + r.h);
  const top = toColor(b.cliffLight);
  const face = toColor(b.cliff);
  const dark = toColor(b.cliffDark);
  g.fillStyle(top, 1).fillRect(r.x, r.y, r.w, r.h - FACE);
  g.fillStyle(face, 1).fillRect(r.x, r.y + r.h - FACE, r.w, FACE);
  g.fillStyle(dark, 1).fillRect(r.x, r.y + r.h - 6, r.w, 6);
  // Неровная кромка сверху и трещины на грани — чтобы скала не выглядела плоским прямоугольником.
  g.fillStyle(toColor(b.rockLight), 0.6);
  for (let x = r.x + 6; x < r.x + r.w - 6; x += 22) {
    g.fillTriangle(x, r.y + 4, x + 11, r.y - 5 - ((x * 7) % 6), x + 22, r.y + 4);
  }
  g.lineStyle(2, dark, 0.7);
  for (let x = r.x + 14; x < r.x + r.w - 8; x += 38) {
    g.lineBetween(x, r.y + r.h - FACE + 3, x + 6, r.y + r.h - 8);
  }
  g.fillStyle(dark, 0.18);
  for (let y = r.y + 16; y < r.y + r.h - FACE - 10; y += 30) {
    for (let x = r.x + ((y * 13) % 40); x < r.x + r.w - 10; x += 52) g.fillCircle(x, y, 4);
  }
}

/** Стена для карабканья: скальная грань с уступчиками-зацепами. */
function drawClimb(scene: Phaser.Scene, r: RectSpot, b: Biome): void {
  const g = scene.add.graphics().setDepth(C.DEPTH.decal + 0.6);
  const face = toColor(b.cliff);
  const light = toColor(b.cliffLight);
  const dark = toColor(b.cliffDark);
  g.fillStyle(face, 1).fillRect(r.x, r.y, r.w, r.h);
  g.fillStyle(dark, 0.35).fillRect(r.x, r.y, 6, r.h).fillRect(r.x + r.w - 6, r.y, 6, r.h);
  for (let y = r.y + 12; y < r.y + r.h - 6; y += 18) {
    const shift = ((y - r.y) / 18) % 2 === 0 ? 0 : 14;
    for (let x = r.x + 14 + shift; x < r.x + r.w - 14; x += 30) {
      g.fillStyle(light, 1).fillRoundedRect(x - 8, y - 3, 16, 5, 2);
      g.fillStyle(dark, 0.6).fillRect(x - 7, y + 2, 14, 2);
    }
  }
  g.lineStyle(3, light, 0.9).lineBetween(r.x, r.y + 1, r.x + r.w, r.y + 1);
}

/** Ущелье: тёмное дно с полосами глубины и светлая кромка у нижнего края (отсюда начинается спуск). */
function drawRavine(scene: Phaser.Scene, r: RavineSpot, b: Biome): void {
  const g = scene.add.graphics().setDepth(C.DEPTH.decal + 0.4);
  const dark = toColor(b.cliffDark);
  g.fillStyle(dark, 1).fillRect(r.x, r.y, r.w, r.h);
  g.fillStyle(toColor(b.groundDark), 0.35);
  for (let y = r.y + C.RAVINE_CLIMB + 14; y < r.y + r.h - 10; y += 26) g.fillRect(r.x, y, r.w, 8);
  g.fillStyle(toColor(b.rockDark), 0.8);
  for (let x = r.x + 30; x < r.x + r.w; x += 70) g.fillCircle(x + ((x * 17) % 30), r.y + C.RAVINE_CLIMB + 40 + ((x * 7) % 60), 7);
  g.lineStyle(4, toColor(b.groundLight), 0.9).lineBetween(r.x, r.y + r.h, r.x + r.w, r.y + r.h);
}

/** Хлипкий мост из досок поперёк ущелья. */
function drawBridge(scene: Phaser.Scene, r: RavineSpot, b: Biome): Phaser.GameObjects.Graphics {
  const g = scene.add.graphics().setDepth(C.DEPTH.decal + 0.8);
  const x = r.bridgeX;
  const wood = toColor(b.trunk);
  g.fillStyle(0x000000, 0.25).fillRect(x + 4, r.y, C.BRIDGE_WIDTH, r.h);
  for (let y = r.y; y < r.y + r.h; y += 14) {
    g.fillStyle(wood, 1).fillRect(x, y, C.BRIDGE_WIDTH, 11);
    g.fillStyle(0x000000, 0.2).fillRect(x, y + 9, C.BRIDGE_WIDTH, 2);
  }
  g.lineStyle(3, 0x5a3a20, 1).lineBetween(x + 3, r.y, x + 3, r.y + r.h).lineBetween(x + C.BRIDGE_WIDTH - 3, r.y, x + C.BRIDGE_WIDTH - 3, r.y + r.h);
  return g;
}

/** Плита с шипами: спрятаны — только отверстия, предупреждение — кончики, торчат — частокол. */
function drawSpikes(g: Phaser.GameObjects.Graphics, s: TrapSpot, state: number, b: Biome): void {
  g.clear();
  g.fillStyle(toColor(b.rockDark), 0.9).fillRoundedRect(s.x, s.y, s.w, s.h, 6);
  g.lineStyle(2, toColor(b.rockLight), 0.5).strokeRoundedRect(s.x, s.y, s.w, s.h, 6);
  const tip = state === 0 ? 0 : state === 1 ? 6 : 22;
  for (let y = s.y + 14; y < s.y + s.h - 4; y += 16) {
    for (let x = s.x + 10; x < s.x + s.w - 6; x += 16) {
      if (tip === 0) {
        g.fillStyle(0x000000, 0.5).fillCircle(x, y, 2.5);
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

/** Пологий подъём: светлая земля с поперечными полосами-ступенями. */
function drawRamp(scene: Phaser.Scene, r: RectSpot, b: Biome): void {
  const g = scene.add.graphics().setDepth(C.DEPTH.decal + 0.6);
  g.fillStyle(toColor(b.groundLight), 0.55).fillRect(r.x, r.y, r.w, r.h);
  g.lineStyle(2, toColor(b.groundDark), 0.45);
  for (let y = r.y + 10; y < r.y + r.h; y += 16) g.lineBetween(r.x + 6, y, r.x + r.w - 6, y);
}
