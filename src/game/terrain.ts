import Phaser from 'phaser';
import * as C from './constants';
import type { Layout, RectSpot } from './level';
import type { Biome } from './season';
import { toColor } from './textures';

/** Высота видимой "лицевой" стороны скалы (вид сверху под углом — видна южная грань). */
const FACE = 26;

/**
 * Местность вылазки на сцене: рисует скалы, стены для карабканья и подъёмы,
 * отвечает на вопросы "можно ли тут пройти" и "карабкается ли герой".
 */
export class Terrain {
  readonly walls: RectSpot[];
  readonly climbs: RectSpot[];

  constructor(scene: Phaser.Scene, layout: Layout, biome: Biome) {
    this.walls = layout.walls;
    this.climbs = layout.climbs;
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

/** Пологий подъём: светлая земля с поперечными полосами-ступенями. */
function drawRamp(scene: Phaser.Scene, r: RectSpot, b: Biome): void {
  const g = scene.add.graphics().setDepth(C.DEPTH.decal + 0.6);
  g.fillStyle(toColor(b.groundLight), 0.55).fillRect(r.x, r.y, r.w, r.h);
  g.lineStyle(2, toColor(b.groundDark), 0.45);
  for (let y = r.y + 10; y < r.y + r.h; y += 16) g.lineBetween(r.x + 6, y, r.x + r.w - 6, y);
}
