import Phaser from 'phaser';
import * as C from './constants';
import { TUNING } from './tuning';

interface Island {
  x: number;
  y: number;
  /** 0..1 — как сильно остров уже вырос (появляется не мгновенно). */
  grow: number;
  /** null — остров стоит; число — трескается и через столько секунд утонет. */
  sinking: number | null;
}

/** Ширина и высота острова (вид сверху 2.5D — эллипс). */
const ISLAND_RX = 74;
const ISLAND_RY = 50;

/**
 * Финал: во второй фазе Лавового монстра арену заливает лава.
 * Безопасны только острова; раз в LAVA_SHIFT_TIME секунд старые трескаются и тонут,
 * а новые всплывают в другом месте — нужно перебегать, не прекращая стрелять.
 */
export class LavaFlood {
  private islands: Island[] = [];
  private level = 0;
  private time = 0;
  private shiftTimer: number = TUNING.bosses.lava.shiftTime;
  private readonly g: Phaser.GameObjects.Graphics;

  constructor(
    scene: Phaser.Scene,
    private readonly area: { left: number; right: number; top: number; bottom: number },
    private readonly groundColor: number,
    playerX: number,
    playerY: number,
  ) {
    // Над землёй и лужами, но под тенями и героем.
    this.g = scene.add.graphics().setDepth(C.DEPTH.pool + 0.5);
    this.islands = this.pickIslands([{ x: playerX, y: playerY }]);
  }

  /** Лава поднялась полностью — с этого момента она жжёт. */
  get risen(): boolean {
    return this.level >= 1;
  }

  update(dt: number): void {
    this.time += dt;
    this.level = Math.min(1, this.level + dt / TUNING.bosses.lava.riseTime);
    for (const i of this.islands) {
      i.grow = Math.min(1, i.grow + dt * 2.5);
      if (i.sinking !== null) i.sinking -= dt;
    }
    this.islands = this.islands.filter((i) => i.sinking === null || i.sinking > 0);

    this.shiftTimer -= dt;
    if (this.shiftTimer <= 0) {
      this.shiftTimer = TUNING.bosses.lava.shiftTime;
      this.shift();
    }
  }

  /** Старые острова трескаются, новые всплывают подальше от них. */
  private shift(): void {
    const old = this.islands.filter((i) => i.sinking === null);
    for (const i of old) i.sinking = TUNING.bosses.lava.sinkTime;
    this.islands.push(...this.pickIslands(old));
  }

  private pickIslands(avoid: { x: number; y: number }[]): Island[] {
    const a = this.area;
    const result: Island[] = [];
    // Первый набор — один остров под героем, чтобы лава не застала врасплох.
    const first = avoid.length === 1 && this.islands.length === 0 ? avoid[0] : null;
    if (first) result.push(this.island(first.x, first.y));
    for (let attempt = 0; attempt < 80 && result.length < TUNING.bosses.lava.islands; attempt++) {
      const x = Phaser.Math.Between(a.left + ISLAND_RX, a.right - ISLAND_RX);
      const y = Phaser.Math.Between(a.top + ISLAND_RY, a.bottom - ISLAND_RY);
      const tooClose = [...result, ...(first ? [] : avoid)].some((p) => Math.hypot(p.x - x, (p.y - y) * 1.4) < ISLAND_RX * 2.1);
      if (!tooClose) result.push(this.island(x, y));
    }
    return result;
  }

  private island(x: number, y: number): Island {
    const a = this.area;
    return {
      x: Phaser.Math.Clamp(x, a.left + ISLAND_RX, a.right - ISLAND_RX),
      y: Phaser.Math.Clamp(y, a.top + ISLAND_RY, a.bottom - ISLAND_RY),
      grow: 0,
      sinking: null,
    };
  }

  /** Стоит ли точка на острове (тонущий остров ещё держит). */
  isSafe(x: number, y: number): boolean {
    if (!this.risen) return true;
    const a = this.area;
    if (x < a.left || x > a.right || y < a.top || y > a.bottom) return true;
    return this.islands.some((i) => {
      const nx = (x - i.x) / (ISLAND_RX * i.grow);
      const ny = (y - i.y) / (ISLAND_RY * i.grow);
      return nx * nx + ny * ny < 1;
    });
  }

  draw(): void {
    const g = this.g;
    const a = this.area;
    g.clear();
    const glow = 0.5 + Math.sin(this.time * 3) * 0.08;
    g.fillStyle(0x9a2010, 0.9 * this.level);
    g.fillRect(a.left, a.top, a.right - a.left, a.bottom - a.top);
    g.fillStyle(0xff5a1f, glow * this.level);
    // Светлые "жилы" лавы медленно плывут.
    for (let k = 0; k < 6; k++) {
      const y = a.top + ((k * 97 + this.time * 14) % (a.bottom - a.top));
      g.fillRect(a.left, y, a.right - a.left, 10);
    }

    for (const i of this.islands) {
      const sinking = i.sinking !== null;
      const blink = sinking && Math.floor(this.time * 10) % 2 === 0;
      const k = i.grow * (i.sinking !== null ? Math.max(0.35, i.sinking / TUNING.bosses.lava.sinkTime) : 1);
      g.fillStyle(0x3a2018, 1);
      g.fillEllipse(i.x, i.y + 6, ISLAND_RX * 2 * k, ISLAND_RY * 2 * k);
      g.fillStyle(blink ? 0xffb03f : this.groundColor, 1);
      g.fillEllipse(i.x, i.y, ISLAND_RX * 2 * k, ISLAND_RY * 2 * k);
      if (sinking) {
        // Трещины на тонущем острове.
        g.lineStyle(3, 0xff5a1f, 0.9);
        g.lineBetween(i.x - ISLAND_RX * 0.5 * k, i.y - 6, i.x + ISLAND_RX * 0.3 * k, i.y + 10);
        g.lineBetween(i.x, i.y - ISLAND_RY * 0.6 * k, i.x - 8, i.y + ISLAND_RY * 0.5 * k);
      }
    }
  }

  destroy(): void {
    this.g.destroy();
  }
}
