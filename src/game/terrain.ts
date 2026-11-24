import Phaser from 'phaser';
import * as C from './constants';
import type { Layout, RavineSpot, RectSpot } from './level';
import type { Biome } from './season';
import { toColor } from './textures';

/** Мост через ущелье: цел, трещит (секунды до обрушения) или уже рухнул. */
interface Bridge {
  ravine: RavineSpot;
  crack: number | null;
  gone: boolean;
  g: Phaser.GameObjects.Graphics;
}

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

  constructor(private scene: Phaser.Scene, layout: Layout, private biome: Biome) {
    this.walls = layout.walls;
    this.climbs = layout.climbs;
    this.ravines = layout.ravines;
    for (const r of layout.ravines) drawRavine(scene, r, biome);
    this.bridges = layout.ravines.map((ravine) => ({ ravine, crack: null, gone: false, g: drawBridge(scene, ravine, biome) }));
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

/** Пологий подъём: светлая земля с поперечными полосами-ступенями. */
function drawRamp(scene: Phaser.Scene, r: RectSpot, b: Biome): void {
  const g = scene.add.graphics().setDepth(C.DEPTH.decal + 0.6);
  g.fillStyle(toColor(b.groundLight), 0.55).fillRect(r.x, r.y, r.w, r.h);
  g.lineStyle(2, toColor(b.groundDark), 0.45);
  for (let y = r.y + 10; y < r.y + r.h; y += 16) g.lineBetween(r.x + 6, y, r.x + r.w - 6, y);
}
