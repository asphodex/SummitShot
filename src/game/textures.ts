import Phaser from 'phaser';
import type { Biome, EnemyKind } from './season';
import { RENDER_SCALE } from './view';

/**
 * Вся графика рисуется кодом на canvas — без файлов-ассетов.
 * Стиль: low-poly грани со светом сверху-слева и мягкие тени, как в PEAK.
 */

type Ctx = CanvasRenderingContext2D;
type Point = [number, number];

const LIGHT_ANGLE = Math.atan2(-1, -0.8);
const WOOD = '#9a6a42';
const WOOD_DARK = '#6a4428';
const WOOD_LIGHT = '#c48f5c';

// --- Цвета -------------------------------------------------------------------

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function mix(a: string, b: string, t: number): string {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const c = ca.map((v, i) => Math.round(v + (cb[i] - v) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

export function toColor(hex: string): number {
  return parseInt(hex.replace('#', ''), 16);
}

// --- Базовые кисти --------------------------------------------------------------

/**
 * Рисует текстуру в RENDER_SCALE раз детальнее, но для игры она остаётся размером w x h:
 * изображения делят размер на resolution, частицы берут логический размер кадра.
 */
export function makeTexture(scene: Phaser.Scene, key: string, w: number, h: number, draw: (ctx: Ctx) => void): void {
  if (scene.textures.exists(key)) return;
  const r = RENDER_SCALE;
  const tex = scene.textures.createCanvas(key, Math.ceil(w * r), Math.ceil(h * r));
  if (!tex) return;
  const ctx = tex.getContext();
  ctx.scale(r, r);
  draw(ctx);
  tex.refresh();

  tex.source[0].resolution = r;
  const frame = tex.get();
  frame.width = w;
  frame.height = h;
  frame.halfWidth = Math.floor(w / 2);
  frame.halfHeight = Math.floor(h / 2);
  frame.centerX = Math.floor(w / 2);
  frame.centerY = Math.floor(h / 2);
  // realWidth/realHeight (от них считается origin) читаются из data.sourceSize — его нет в типах Phaser.
  const sourceSize = (frame as unknown as { data: { sourceSize: { w: number; h: number } } }).data.sourceSize;
  sourceSize.w = w;
  sourceSize.h = h;
}

const make = makeTexture;

function ellipse(ctx: Ctx, x: number, y: number, rx: number, ry: number, fill: string): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

function poly(ctx: Ctx, pts: Point[], fill: string): void {
  ctx.fillStyle = fill;
  ctx.strokeStyle = fill;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

/** Цвет грани в зависимости от того, смотрит ли она на свет. */
function shade(angle: number, light: string, mid: string, dark: string): string {
  const t = (Math.cos(angle - LIGHT_ANGLE) + 1) / 2;
  return t > 0.5 ? mix(mid, light, (t - 0.5) * 2) : mix(dark, mid, t * 2);
}

/** Low-poly "камень": выдавленный многоугольник с гранями. */
function lowPoly(
  ctx: Ctx,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  sides: number,
  height: number,
  light: string,
  mid: string,
  dark: string,
): void {
  const pts: Point[] = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
    const r = 0.82 + Math.random() * 0.2;
    pts.push([cx + Math.cos(a) * rx * r, cy + Math.sin(a) * ry * r]);
  }
  // Отдельные сколы на теневой стороне вместо сплошной тёмной полосы.
  if (height > 0) {
    for (let i = 0; i < sides; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % sides];
      const bottom: Point = [b[0], b[1] + height];
      const side = mix(dark, '#142438', 0.12 + (i % 3) * 0.12);
      poly(ctx, [a, b, bottom, [a[0], a[1] + height]], side);
      poly(ctx, [a, b, bottom], mix(dark, mid, i % 2 ? 0.32 : 0.08));
    }
  }
  const apex: Point = [cx - rx * 0.22, cy - ry * 0.28];
  for (let i = 0; i < sides; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % sides];
    const angle = Math.atan2((a[1] + b[1]) / 2 - cy, (a[0] + b[0]) / 2 - cx);
    poly(ctx, [apex, a, b], shade(angle, light, mid, dark));
    if (rx > 18 && i % 2 === 0) {
      poly(ctx, [a, b, [a[0] * 0.72 + cx * 0.28, a[1] * 0.72 + cy * 0.28]], '#fff5cb29');
    }
  }
}

/** Панорама для меню. Один холст на все размеры окна, без перерисовки в update. */
export function createPanorama(scene: Phaser.Scene): void {
  make(scene, 'scoutMenu', 88, 108, (ctx) => {
    ctx.scale(2, 2);
    drawScout(ctx);
  });
  // Панорама масштабируется целиком. На дисплеях с высоким DPI достаточно исходных 1440 × 720.
  if (scene.textures.exists('summit')) return;
  const panorama = scene.textures.createCanvas('summit', 1440, 720);
  if (!panorama) return;
  const ctx = panorama.getContext();
  const rng = new Phaser.Math.RandomDataGenerator(['summit']);
  drawSummit(ctx, rng);
  drawLake(ctx, rng);
  drawForest(ctx, rng);
  drawLookout(ctx, rng);
  panorama.refresh();
}

function drawSummit(ctx: Ctx, rng: Phaser.Math.RandomDataGenerator): void {
  const sky = ctx.createLinearGradient(0, 0, 0, 465);
  sky.addColorStop(0, '#4ba9bc');
  sky.addColorStop(0.33, '#ffdc9b');
  sky.addColorStop(0.76, '#ff9972');
  sky.addColorStop(1, '#ffe4ad');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1440, 720);
  const sun = ctx.createRadialGradient(1082, 97, 48, 1082, 97, 282);
  sun.addColorStop(0, '#fffacc');
  sun.addColorStop(0.2, '#fff1a57f');
  sun.addColorStop(1, '#ffe99700');
  ctx.fillStyle = sun;
  ctx.fillRect(700, 0, 740, 460);
  ellipse(ctx, 1082, 97, 51, 51, '#fffce1');
  for (let i = 0; i < 21; i++) {
    const x = rng.between(0, 1440);
    const y = rng.between(30, 240);
    const w = rng.between(40, 175);
    poly(ctx, [[x - w, y], [x - 22, y - 5], [x, y - 14], [x + 29, y - 6], [x + w, y + 2]], '#fff4d663');
  }
  // Снежная вершина с освещённым восточным склоном.
  poly(ctx, [[0, 204], [175, 100], [290, 211], [453, 125], [489, 162], [656, 96], [880, 206], [921, 157], [1008, 213], [1190, 92], [1284, 179], [1440, 90], [1440, 460], [0, 460]], '#cf9291');
  poly(ctx, [[140, 372], [377, 247], [451, 226], [589, 130], [618, 132], [719, 51], [770, 108], [792, 111], [884, 203], [918, 195], [1135, 368], [1140, 443], [108, 443]], '#58678a');
  poly(ctx, [[719, 51], [770, 108], [792, 111], [884, 203], [918, 195], [1135, 368], [948, 332], [820, 231], [851, 305], [745, 176]], '#ec967a');
  poly(ctx, [[719, 51], [658, 154], [627, 164], [543, 287], [684, 192], [757, 301], [705, 166]], '#414e78');
  poly(ctx, [[719, 51], [618, 132], [589, 130], [509, 188], [579, 163], [571, 182], [634, 147], [665, 148], [652, 178], [702, 112]], '#b6d2dc');
  poly(ctx, [[719, 51], [770, 108], [792, 111], [861, 181], [797, 147], [803, 164], [737, 112], [749, 151], [710, 103], [687, 124]], '#fff5db');
  poly(ctx, [[719, 51], [697, 83], [665, 102], [636, 129], [648, 106]], '#ffdfb4');
  ctx.fillStyle = '#2c4054';
  ctx.fillRect(718, 17, 3, 37);
  poly(ctx, [[721, 17], [754, 21], [747, 26], [760, 33], [721, 30]], '#ed4b31');
  for (const [x, y, w] of [[315, 93, 13], [351, 81, 8], [376, 100, 10], [1123, 127, 11], [1150, 115, 7]]) {
    poly(ctx, [[x - w, y], [x - 3, y + 1], [x, y + 4], [x + 5, y], [x + w, y - 1], [x, y + 7]], '#42516a');
  }
  const mist = ctx.createLinearGradient(0, 164, 0, 445);
  mist.addColorStop(0, '#ffc7a000');
  mist.addColorStop(1, '#ffd4ad');
  ctx.fillStyle = mist;
  ctx.fillRect(0, 164, 1440, 286);
}

function drawLake(ctx: Ctx, rng: Phaser.Math.RandomDataGenerator): void {
  const lake = ctx.createLinearGradient(0, 414, 0, 649);
  lake.addColorStop(0, '#ffe1a5');
  lake.addColorStop(0.32, '#7bcabc');
  lake.addColorStop(1, '#217b86');
  ctx.fillStyle = lake;
  ctx.fillRect(0, 414, 1440, 306);
  for (let i = 0; i < 125; i++) {
    const x = rng.between(340, 1100);
    const y = rng.between(417, 598);
    ellipse(ctx, x, y, rng.between(3, 43), rng.frac() + 0.4, Math.abs(x - 880) < 70 ? '#fff6c1cb' : '#f6ffef61');
  }
}

function drawForest(ctx: Ctx, rng: Phaser.Math.RandomDataGenerator): void {
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(side === 1 ? 0 : 1440, 0);
    ctx.scale(side, 1);
    const shift = side * 37;
    poly(ctx, [[0, 127], [183, 225 + shift], [239, 212 + shift], [330, 290], [410, 284], [528, 376], [685 + shift, 415], [0, 422]], '#7d788e');
    poly(ctx, [[0, 194], [188, 284], [260, 278], [392, 374], [443, 371], [584 + shift, 430], [0, 440]], '#49677a');
    for (let i = 0; i < 3; i++) {
      const color = ['#33606a', '#1d4955', '#102e3e'][i];
      const end = 572 - i * 66 + shift;
      const base = 453 + i * 54;
      const edge = (x: number) => base - (end - x) * (0.32 + i * 0.06) + 10 * Math.sin(x / 47 + i);
      const ridge: Point[] = [];
      for (let x = 0; x < end; x += 10) {
        const y = edge(x);
        ridge.push([x, y]);
        const h = (end - x) / end * rng.between(24, 76 + i * 65);
        for (let k = 0; k < 4; k++) {
          const w = h * (0.08 + k * 0.032);
          const foot = y - h * (0.56 - k * 0.2);
          poly(ctx, [[x - w, foot], [x, foot - h * 0.44], [x + w, foot], [x, foot - h * 0.05]], color);
        }
      }
      poly(ctx, [...ridge, [end + 44, base + 6], [0, base + 23]], color);
    }
    poly(ctx, [[0, 432], [260, 539], [359, 549], [503, 613], [721, 653], [721, 720], [0, 720]], '#102c39');
    ctx.restore();
  }
}

function drawLookout(ctx: Ctx, rng: Phaser.Math.RandomDataGenerator): void {
  poly(ctx, [[0, 632], [314, 598], [448, 611], [581, 570], [710, 558], [860, 574], [1040, 623], [1440, 617], [1440, 720], [0, 720]], '#14323b');
  poly(ctx, [[332, 630], [505, 602], [581, 570], [710, 558], [860, 574], [1036, 630], [816, 668], [593, 656]], '#385457');
  poly(ctx, [[450, 610], [581, 570], [710, 558], [860, 574], [974, 611], [761, 646], [602, 632]], '#8b7662');
  poly(ctx, [[532, 587], [694, 553], [854, 569], [912, 594], [710, 617]], '#ffc27a');
  poly(ctx, [[524, 591], [638, 560], [795, 560], [690, 570], [608, 593]], '#ffe4a3');
  for (let i = 0; i < 140; i++) {
    const x = rng.between(0, 1440);
    const y = 663 - Math.abs(x - 720) * 0.17 + rng.between(-17, 30);
    const h = rng.between(8, 41);
    poly(ctx, [[x - 12, y + 16], [x - 8, y - h], [x + 1, y], [x + 15, y - h * 0.8], [x + 7, y + 16]], i % 3 ? '#14343b' : '#245459');
    if (i % 6 === 0) ellipse(ctx, x - 8, y - h, 3, 3, '#ffc268');
  }
}

// --- Общие текстуры ---------------------------------------------------------------

/** Один перевёрнутый силуэт на вид персонажа, с плавным ослаблением к краю. */
export function characterShadow(scene: Phaser.Scene, spriteKey: string): string {
  const key = 'shadow-' + spriteKey;
  make(scene, key, 64, 64, (ctx) => {
    const source = scene.textures.get(spriteKey).getSourceImage() as HTMLCanvasElement;
    ctx.save();
    ctx.translate(0, 64);
    ctx.scale(1, -1);
    ctx.drawImage(source, 0, 0, 64, 64);
    ctx.restore();
    ctx.globalCompositeOperation = 'source-in';
    const fade = ctx.createLinearGradient(0, 0, 0, 64);
    fade.addColorStop(0, '#15132b');
    fade.addColorStop(1, '#15132b80');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, 64, 64);
    ctx.globalCompositeOperation = 'source-over';
  });
  return key;
}

export function createCommonTextures(scene: Phaser.Scene): void {
  make(scene, 'shadow', 64, 32, (ctx) => {
    const g = ctx.createRadialGradient(32, 16, 2, 32, 16, 32);
    g.addColorStop(0, 'rgba(20,10,30,0.55)');
    g.addColorStop(0.6, 'rgba(20,10,30,0.35)');
    g.addColorStop(1, 'rgba(20,10,30,0)');
    ctx.fillStyle = g;
    ctx.save();
    ctx.scale(1, 0.5);
    ctx.beginPath();
    ctx.arc(32, 32, 32, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });

  make(scene, 'soft', 32, 32, (ctx) => {
    const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.6)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 32, 32);
  });

  make(scene, 'dot', 12, 12, (ctx) => ellipse(ctx, 6, 6, 5.5, 5.5, '#ffffff'));

  make(scene, 'leaf', 14, 8, (ctx) => {
    ellipse(ctx, 7, 4, 6.5, 3.2, '#ffffff');
  });

  make(scene, 'spark', 20, 20, (ctx) => {
    poly(ctx, [[10, 0], [12.5, 7.5], [20, 10], [12.5, 12.5], [10, 20], [7.5, 12.5], [0, 10], [7.5, 7.5]], '#ffffff');
  });

  make(scene, 'ring', 128, 128, (ctx) => {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(64, 64, 60, 0, Math.PI * 2);
    ctx.stroke();
  });

  make(scene, 'disc', 128, 128, (ctx) => {
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,0.35)');
    g.addColorStop(0.85, 'rgba(255,255,255,0.6)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  });

  make(scene, 'vignette', 480, 320, (ctx) => {
    const g = ctx.createRadialGradient(240, 170, 120, 240, 160, 320);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(20,8,30,0.55)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 480, 320);
  });

  make(scene, 'hurt', 480, 320, (ctx) => {
    const g = ctx.createRadialGradient(240, 160, 90, 240, 160, 300);
    g.addColorStop(0, 'rgba(255,40,40,0)');
    g.addColorStop(1, 'rgba(255,30,50,0.85)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 480, 320);
  });

  make(scene, 'fog', 8, 128, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, 'rgba(255,255,255,0.9)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 8, 128);
  });

  make(scene, 'player', 44, 54, drawScout);
  // Лазание: вид со спины, руки тянутся вверх — два кадра для перехвата руками.
  make(scene, 'climbA', 44, 54, (ctx) => drawScout(ctx, true, false));
  make(scene, 'climbB', 44, 54, (ctx) => drawScout(ctx, true, true));

  make(scene, 'bow', 34, 34, (ctx) => {
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#3a2416';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(8, 17, 15, -1.2, 1.2);
    ctx.stroke();
    ctx.strokeStyle = '#e6993b';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(8, 17, 15, -1.2, 1.2);
    ctx.stroke();
    for (const y of [4, 30]) ellipse(ctx, 14, y, 2.5, 2.5, '#ffd468');
    roundRect(ctx, 20, 13, 5, 8, 2, '#723421');
    ctx.strokeStyle = '#fff4bd';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(8 + Math.cos(-1.2) * 15, 17 + Math.sin(-1.2) * 15);
    ctx.lineTo(8 + Math.cos(1.2) * 15, 17 + Math.sin(1.2) * 15);
    ctx.stroke();
  });

  make(scene, 'arrow', 36, 10, (ctx) => {
    ctx.fillStyle = '#5a3a22';
    ctx.fillRect(4, 4, 26, 2);
    ctx.fillStyle = '#f1e9d8';
    ctx.fillRect(5, 4.2, 22, 1.2);
    poly(ctx, [[36, 5], [28, 1], [29, 5], [28, 9]], '#d8e2ea');
    poly(ctx, [[36, 5], [29, 5], [28, 9]], '#8796a8');
    poly(ctx, [[0, 1], [9, 4], [5, 4]], '#ff6b5a');
    poly(ctx, [[0, 9], [9, 6], [5, 6]], '#ff6b5a');
  });

  make(scene, 'shot_low', 26, 26, (ctx) => {
    const g = ctx.createRadialGradient(13, 13, 2, 13, 13, 13);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.35, '#d27bff');
    g.addColorStop(0.75, '#7a2fd0');
    g.addColorStop(1, 'rgba(90,20,160,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 26, 26);
  });

  make(scene, 'shot_high', 34, 34, (ctx) => {
    const g = ctx.createRadialGradient(17, 17, 2, 17, 17, 17);
    g.addColorStop(0, '#fffbe0');
    g.addColorStop(0.35, '#ffcf4a');
    g.addColorStop(0.7, '#ff7a1f');
    g.addColorStop(1, 'rgba(255,90,20,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 34, 34);
  });

  make(scene, 'orb', 18, 18, (ctx) => {
    poly(ctx, [[9, 0], [17, 9], [9, 18], [1, 9]], '#105150');
    poly(ctx, [[9, 1], [16, 9], [9, 17], [2, 9]], '#3fd0a0');
    poly(ctx, [[9, 1], [16, 9], [9, 9]], '#9cffd6');
    poly(ctx, [[9, 1], [2, 9], [9, 9]], '#6af0bf');
    poly(ctx, [[9, 17], [16, 9], [9, 9]], '#1f9a7a');
  });

  make(scene, 'flag', 80, 120, (ctx) => {
    lowPoly(ctx, 40, 104, 30, 12, 8, 8, '#d9d9d9', '#a8a8a8', '#6f6f6f');
    ctx.fillStyle = '#4a3a2a';
    ctx.fillRect(38, 10, 4, 92);
    ctx.fillStyle = '#8a6a4a';
    ctx.fillRect(38, 10, 2, 92);
    poly(ctx, [[42, 12], [76, 22], [42, 36]], '#ff5a4a');
    poly(ctx, [[42, 24], [76, 22], [42, 36]], '#d83a3a');
    ellipse(ctx, 40, 9, 4, 4, '#ffd25f');
  });

  make(scene, 'stake', 30, 76, (ctx) => {
    poly(ctx, [[3, 14], [15, 0], [27, 14], [27, 76], [3, 76]], WOOD);
    poly(ctx, [[3, 14], [15, 0], [15, 76], [3, 76]], WOOD_LIGHT);
    ctx.fillStyle = WOOD_DARK;
    ctx.fillRect(3, 40, 24, 5);
  });

  make(scene, 'post', 26, 40, (ctx) => {
    ellipse(ctx, 13, 34, 11, 5, WOOD_DARK);
    ctx.fillStyle = WOOD;
    ctx.fillRect(4, 8, 18, 26);
    ctx.fillStyle = WOOD_LIGHT;
    ctx.fillRect(4, 8, 7, 26);
    ellipse(ctx, 13, 8, 9, 4, '#d9b080');
  });

  make(scene, 'log', 256, 34, (ctx) => {
    roundRect(ctx, 2, 4, 252, 26, 12, WOOD_DARK);
    roundRect(ctx, 2, 4, 252, 16, 10, WOOD);
    roundRect(ctx, 6, 6, 244, 6, 3, WOOD_LIGHT);
    ctx.strokeStyle = 'rgba(60,30,10,0.4)';
    ctx.lineWidth = 1.5;
    for (let x = 20; x < 240; x += 26) {
      ctx.beginPath();
      ctx.moveTo(x, 12);
      ctx.lineTo(x + 14, 24);
      ctx.stroke();
    }
    ellipse(ctx, 248, 17, 6, 12, '#d9b080');
    ellipse(ctx, 248, 17, 3, 6, WOOD);
  });

  for (const kind of Object.keys(ENEMY_COLORS) as EnemyKind[]) {
    make(scene, kind, 64, 64, (ctx) => drawEnemy(ctx, kind, ENEMY_COLORS[kind]));
  }

  // Тайник: сундук закрытый и открытый.
  for (const open of [false, true]) {
    make(scene, open ? 'chestOpen' : 'chest', 56, 52, (ctx) => {
      ellipse(ctx, 28, 46, 24, 6, 'rgba(30,20,20,0.35)');
      roundRect(ctx, 6, 22, 44, 24, 4, '#7a4a24');
      roundRect(ctx, 6, 22, 44, 6, 3, '#9a6234');
      roundRect(ctx, 6, 40, 44, 4, 2, '#5a3218');
      if (open) {
        roundRect(ctx, 8, 24, 40, 6, 2, '#ffd23f');
        ellipse(ctx, 28, 24, 14, 5, '#fff2a0');
        roundRect(ctx, 6, 4, 44, 12, 4, '#9a6234');
        roundRect(ctx, 6, 13, 44, 4, 2, '#5a3218');
      } else {
        roundRect(ctx, 6, 12, 44, 14, 6, '#9a6234');
        roundRect(ctx, 6, 12, 44, 5, 4, '#b8783e');
        roundRect(ctx, 24, 20, 8, 10, 2, '#ffd23f');
      }
      roundRect(ctx, 9, open ? 4 : 12, 4, open ? 40 : 32, 2, '#d8b060');
      roundRect(ctx, 43, open ? 4 : 12, 4, open ? 40 : 32, 2, '#d8b060');
    });
  }

  // Ледяная колонна на арене Снежного яка.
  make(scene, 'icePillar', 64, 110, (ctx) => {
    ellipse(ctx, 32, 98, 26, 9, 'rgba(60,80,120,0.35)');
    poly(ctx, [[14, 96], [10, 40], [24, 8], [40, 4], [54, 36], [50, 96]], '#7fb8e8');
    poly(ctx, [[24, 8], [40, 4], [54, 36], [50, 96], [34, 98]], '#a8d8ff');
    poly(ctx, [[22, 22], [30, 12], [32, 70], [24, 86]], '#e8f6ff');
    poly(ctx, [[40, 4], [54, 36], [44, 30]], '#ffffff');
  });

  make(scene, 'heli', 210, 120, drawHeli);
  make(scene, 'rotor', 240, 240, (ctx) => {
    // Размытый диск вращения + светлые лопасти — видно и на тёмной лаве.
    ctx.globalAlpha = 0.18;
    ellipse(ctx, 120, 120, 118, 118, '#ffffff');
    ctx.globalAlpha = 0.85;
    for (const a of [0.3, 0.3 + Math.PI / 2]) {
      ctx.save();
      ctx.translate(120, 120);
      ctx.rotate(a);
      roundRect(ctx, -118, -6, 236, 12, 6, '#e8e8f0');
      roundRect(ctx, -118, 1, 236, 5, 3, '#9a9aa8');
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    ellipse(ctx, 120, 120, 9, 9, '#2a2a30');
  });

  // Холмик земли над кротом (тонируется под цвет биома).
  make(scene, 'mound', 48, 28, (ctx) => {
    lowPoly(ctx, 24, 16, 20, 9, 7, 4, '#ffffff', '#d8d8d8', '#a0a0a0');
    for (const [x, y] of [[10, 22], [38, 21], [30, 25]]) ellipse(ctx, x, y, 3, 2, '#b8b8b8');
  });
}

/** Спасательный вертолёт: красно-белый, как в горных спасслужбах. */
function drawHeli(ctx: Ctx): void {
  // Хвост.
  roundRect(ctx, 115, 46, 80, 12, 6, '#b8322c');
  roundRect(ctx, 115, 46, 80, 5, 3, '#e8453c');
  poly(ctx, [[180, 50], [200, 22], [206, 26], [196, 54]], '#e8453c');
  ellipse(ctx, 198, 56, 9, 9, 'rgba(60,60,70,0.5)');
  // Полозья.
  ctx.strokeStyle = '#3a3a44';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  for (const y of [104, 112]) {
    ctx.beginPath();
    ctx.moveTo(22, y);
    ctx.lineTo(118, y);
    ctx.stroke();
  }
  ctx.lineWidth = 3;
  for (const x of [45, 95]) {
    ctx.beginPath();
    ctx.moveTo(x, 84);
    ctx.lineTo(x, 110);
    ctx.stroke();
  }
  // Корпус.
  roundRect(ctx, 18, 26, 120, 66, 30, '#b8322c');
  roundRect(ctx, 18, 26, 120, 52, 28, '#e8453c');
  roundRect(ctx, 30, 60, 108, 9, 4, '#ffffff');
  ellipse(ctx, 46, 48, 22, 18, '#3a5a7a');
  ellipse(ctx, 42, 43, 16, 12, '#8fd0ff');
  ellipse(ctx, 37, 39, 6, 4, '#ffffff');
  roundRect(ctx, 76, 36, 30, 22, 4, '#3a5a7a');
  roundRect(ctx, 78, 38, 26, 10, 3, '#8fd0ff');
  // Втулка винта.
  roundRect(ctx, 68, 14, 16, 14, 4, '#3a3a44');
}

// --- Шрифт цифр урона -------------------------------------------------------------

/** Символы растрового шрифта для цифр урона (x — "отскок от панциря"). */
export const DAMAGE_FONT_CHARS = '0123456789+-!x';
const DAMAGE_CELL_W = 15;
const DAMAGE_CELL_H = 28;

/**
 * Растровый шрифт для всплывающих цифр: рисуется один раз, а каждая цифра —
 * это кусочек общей текстуры. Обычный Text перерисовывал бы canvas на каждом попадании.
 */
export function createDamageFont(scene: Phaser.Scene): void {
  if (scene.cache.bitmapFont.exists('dmg')) return;
  make(scene, 'dmgfont', DAMAGE_CELL_W * DAMAGE_FONT_CHARS.length, DAMAGE_CELL_H, (ctx) => {
    ctx.font = 'bold 21px "Trebuchet MS", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    [...DAMAGE_FONT_CHARS].forEach((ch, i) => {
      const x = i * DAMAGE_CELL_W + DAMAGE_CELL_W / 2;
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#1a1020';
      ctx.strokeText(ch, x, DAMAGE_CELL_H / 2 + 1);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(ch, x, DAMAGE_CELL_H / 2 + 1);
    });
  });
  scene.cache.bitmapFont.add('dmg', Phaser.GameObjects.RetroFont.Parse(scene, {
    image: 'dmgfont',
    // Шрифт разбирается по реальным пикселям текстуры (с учётом детализации).
    width: Math.ceil(DAMAGE_CELL_W * RENDER_SCALE),
    height: Math.ceil(DAMAGE_CELL_H * RENDER_SCALE),
    chars: DAMAGE_FONT_CHARS,
    charsPerRow: DAMAGE_FONT_CHARS.length,
    'offset.x': 0,
    'offset.y': 0,
    'spacing.x': 0,
    'spacing.y': 0,
    lineSpacing: 0,
  }));
}

// --- Персонаж -------------------------------------------------------------------

/** Скаут со спины: шляпа, шарф и огромный рюкзак — как в PEAK. */
/** Лучник со спины. При подъёме меняется положение рук и ног, снаряжение остаётся тем же. */
function drawScout(ctx: Ctx, climbing = false, alt = false): void {
  const ink = '#252338';
  const leather = '#6e3523';
  for (const side of [-1, 1]) {
    const raised = climbing && (side === 1) === alt;
    const foot = raised ? 37 : 42;
    const x = 22 + side * 6;
    roundRect(ctx, x - 4.5, foot, 9, 11, 3, ink);
    roundRect(ctx, x - 3, foot, 6, 8, 2, '#485477');
    roundRect(ctx, x - 3, foot + 5, 6, 2, 1, '#bb7141');
    const hand = climbing ? (raised ? 11 : 5) : 37;
    const arm = 22 + side * (climbing ? 16 : 14);
    roundRect(ctx, arm - 4.5, Math.min(hand, 25), 9, Math.abs(hand - 25) + 4, 4, ink);
    roundRect(ctx, arm - 3, Math.min(hand, 26), 6, Math.abs(hand - 26) + 2, 3, '#239d9b');
    ellipse(ctx, arm, hand, 4, 4, ink);
    ellipse(ctx, arm, hand - 0.6, 2.7, 2.5, '#d58447');
  }
  // Колчан справа, концы шарфа слева.
  for (const x of [32, 36, 40]) {
    const y = x === 36 ? 4 : 7;
    poly(ctx, [[28,32],[x-1,y],[x+1,y+1],[31,32]], ink);
    poly(ctx, [[x-2,y+4],[x-1,y-1],[x+2,y],[x+1,y+5]], '#ffd876');
  }
  poly(ctx, [[10,18],[1,25],[6,26],[1,32],[18,26]], '#811f37');
  poly(ctx, [[15,18],[8,19],[1,25],[8,24],[4,29],[17,24]], '#ff493b');
  ellipse(ctx, 22, 33, 14, 14, ink);
  roundRect(ctx, 10, 23, 24, 21, 5, leather);
  roundRect(ctx, 12, 24, 20, 18, 4, '#d85a23');
  roundRect(ctx, 12, 24, 20, 11, 3, '#ff9434');
  roundRect(ctx, 15, 36, 14, 5, 1, '#9d4023');
  roundRect(ctx, 16, 36, 12, 2, 1, '#f0802c');
  roundRect(ctx, 19, 26, 6, 10, 1, leather);
  roundRect(ctx, 20, 31, 4, 4, 1, '#ffdf76');
  roundRect(ctx, 8, 19, 28, 10, 4, ink);
  roundRect(ctx, 9, 20, 26, 7, 3, '#deb177');
  roundRect(ctx, 10, 20, 23, 4, 2, '#fff3ce');
  for (const x of [14, 27]) roundRect(ctx, x, 20, 3, 8, 1, leather);
  ellipse(ctx, 22, 17, 12, 4.5, '#c4242f');
  ellipse(ctx, 22, 15, 11, 4, '#ff5d34');
  ellipse(ctx, 22, 12, 10, 6, '#502d2c');
  // Широкие поля шляпы, медная лента и перо.
  ellipse(ctx, 22, 10, 14.5, 5.5, ink);
  ellipse(ctx, 22, 9, 13.5, 4.5, '#088184');
  ellipse(ctx, 22, 7.5, 10, 4, '#ffb338');
  roundRect(ctx, 12, 1, 20, 9, 4, '#104858');
  roundRect(ctx, 13, 1.5, 17, 6, 3, '#168887');
  ellipse(ctx, 20, 3.5, 6, 2, '#52c6ac');
  poly(ctx, [[14,9],[8,8],[4,2],[10,3],[9,5],[12,5]], '#ff7935');
}

// --- Враги ------------------------------------------------------------------------

interface CreatureColors {
  main: string;
  dark: string;
  light: string;
  extra: string;
}

const ENEMY_COLORS: Record<EnemyKind, CreatureColors> = {
  crab: { main: '#ff6f4f', dark: '#b8352f', light: '#ffa77f', extra: '#ffffff' },
  spitter: { main: '#b04fd0', dark: '#6a2a8a', light: '#e08aff', extra: '#4fae5a' },
  bat: { main: '#5a3a7a', dark: '#2f1f4a', light: '#8a6ab0', extra: '#ffd23f' },
  charger: { main: '#f0ece2', dark: '#a8a092', light: '#ffffff', extra: '#7a5a3a' },
  shooter: { main: '#3a3248', dark: '#1c1726', light: '#5f5478', extra: '#ff5fd0' },
  blob: { main: '#ff7a2f', dark: '#b8351f', light: '#ffcf5f', extra: '#2a1a1a' },
  gnat: { main: '#6aa83a', dark: '#2f5a1f', light: '#b8f07a', extra: '#ff3f3f' },
  turret: { main: '#8a8f9a', dark: '#565b66', light: '#c0c6d0', extra: '#5fe8ff' },
  bomber: { main: '#2a2430', dark: '#c0392b', light: '#5a5068', extra: '#ffb03f' },
  turtle: { main: '#4f9a5a', dark: '#2f6a3a', light: '#8fd08a', extra: '#c8b07a' },
  healer: { main: '#e0453f', dark: '#9a2a2a', light: '#ff8a7a', extra: '#f0e0c0' },
  sniper: { main: '#3f6a3a', dark: '#24401f', light: '#6a9a5a', extra: '#ffe03f' },
  mole: { main: '#7a5a48', dark: '#4a3428', light: '#e8a8a0', extra: '#ff8aa0' },
  dummy: { main: '#e8453c', dark: '#9a6a42', light: '#f8efe0', extra: '#c48f5c' },
  bud: { main: '#e0457b', dark: '#2f7d3a', light: '#ff9ac0', extra: '#5dbb63' },
  egg: { main: '#efe2c4', dark: '#b8a47a', light: '#ffffff', extra: '#8a5a7a' },
};

/** Основной цвет врага — для частиц при смерти. */
export function enemyTint(kind: EnemyKind | 'boss'): number {
  return kind === 'boss' ? 0xffd23f : toColor(ENEMY_COLORS[kind].main);
}

function eyes(ctx: Ctx, x: number, y: number, gap: number, r: number, pupil = '#1a1020'): void {
  for (const side of [-1, 1]) ellipse(ctx, x + gap * side, y, r + 0.85, r * 1.1 + 0.85, pupil);
  ellipse(ctx, x - gap, y, r, r * 1.1, '#ffffff');
  ellipse(ctx, x + gap, y, r, r * 1.1, '#ffffff');
  ellipse(ctx, x - gap, y + r * 0.25, r * 0.55, r * 0.6, pupil);
  ellipse(ctx, x + gap, y + r * 0.25, r * 0.55, r * 0.6, pupil);
  for (const side of [-1, 1]) ellipse(ctx, x + gap * side - r * 0.18, y, r * 0.22, r * 0.22, '#ffffff');
}

/** Рисует существо в квадрате 64x64 (босс использует ту же функцию в масштабе). */
function drawEnemy(ctx: Ctx, kind: EnemyKind, c: CreatureColors): void {
  ctx.lineCap = 'round';
  switch (kind) {
    case 'crab': {
      ctx.strokeStyle = c.dark;
      ctx.lineWidth = 3;
      for (const s of [-1, 1]) {
        for (let i = 0; i < 3; i++) {
          ctx.beginPath();
          ctx.moveTo(32 + s * 10, 40 + i * 3);
          ctx.lineTo(32 + s * 22, 44 + i * 5);
          ctx.stroke();
        }
      }
      ellipse(ctx, 32, 40, 18, 12, c.dark);
      ellipse(ctx, 32, 37, 17, 10, c.main);
      ellipse(ctx, 28, 34, 9, 4, c.light);
      ellipse(ctx, 26, 32, 4, 1.4, '#ffdfc5');
      poly(ctx, [[27,40],[32,42],[37,40],[33,45],[31,45]], '#642137');
      for (const s of [-1, 1]) {
        ellipse(ctx, 32 + s * 21, 28, 8, 7, c.dark);
        ellipse(ctx, 32 + s * 21, 27, 7, 6, c.main);
        poly(ctx, [[32 + s * 21, 22], [32 + s * 26, 18], [32 + s * 24, 27]], c.light);
        ctx.strokeStyle = c.dark;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(32 + s * 5, 30);
        ctx.lineTo(32 + s * 6, 22);
        ctx.stroke();
      }
      eyes(ctx, 32, 21, 6, 3.5);
      break;
    }
    case 'spitter': {
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.3;
        poly(ctx, [[32, 46], [32 + Math.cos(a - 0.3) * 14, 46 + Math.sin(a - 0.3) * 7], [32 + Math.cos(a) * 26, 46 + Math.sin(a) * 13]], i % 2 ? c.extra : mix(c.extra, '#000000', 0.25));
      }
      ctx.fillStyle = mix(c.extra, '#000000', 0.3);
      ctx.fillRect(29, 30, 6, 16);
      ellipse(ctx, 32, 26, 15, 14, c.dark);
      ellipse(ctx, 32, 24, 14, 12.5, c.main);
      ellipse(ctx, 27, 20, 5, 3.5, c.light);
      ellipse(ctx, 32, 18, 7, 5, c.dark);
      ellipse(ctx, 32, 18, 4.5, 3, '#2a0a3a');
      ellipse(ctx, 23, 21, 2, 1.3, '#fff8b6');
      ellipse(ctx, 26, 17, 1.3, 1.3, '#fff8b6');
      eyes(ctx, 32, 29, 6, 3);
      break;
    }
    case 'bat': {
      for (const s of [-1, 1]) {
        poly(ctx, [[32 + s * 6, 26], [32 + s * 30, 16], [32 + s * 26, 30], [32 + s * 20, 26], [32 + s * 14, 36]], c.dark);
        poly(ctx, [[32 + s * 6, 26], [32 + s * 30, 16], [32 + s * 22, 24]], c.main);
      }
      ellipse(ctx, 32, 30, 10, 11, c.main);
      ellipse(ctx, 30, 26, 5, 4, c.light);
      poly(ctx, [[25, 22], [27, 12], [31, 21]], c.main);
      poly(ctx, [[39, 22], [37, 12], [33, 21]], c.main);
      ellipse(ctx, 28, 29, 2.8, 2.8, c.extra);
      ellipse(ctx, 36, 29, 2.8, 2.8, c.extra);
      break;
    }
    case 'charger': {
      ellipse(ctx, 32, 40, 20, 14, c.dark);
      for (let i = 0; i < 7; i++) {
        ellipse(ctx, 18 + i * 4.6, 34 + (i % 2) * 3, 7, 7, i % 2 ? c.main : c.light);
      }
      ellipse(ctx, 32, 24, 9, 10, '#4a3a3a');
      ellipse(ctx, 32, 22, 7, 7, '#6a5050');
      ctx.strokeStyle = c.extra;
      ctx.lineWidth = 5;
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(32 + s * 10, 18, 7, s > 0 ? Math.PI : 0, s > 0 ? Math.PI * 2.6 : -Math.PI * 1.6, s < 0);
        ctx.stroke();
      }
      ellipse(ctx, 28, 24, 2, 2, '#ffde5f');
      ellipse(ctx, 36, 24, 2, 2, '#ffde5f');
      break;
    }
    case 'shooter': {
      ctx.strokeStyle = c.dark;
      ctx.lineWidth = 3;
      for (const s of [-1, 1]) {
        for (let i = 0; i < 3; i++) {
          ctx.beginPath();
          ctx.moveTo(32 + s * 8, 34 + i * 4);
          ctx.lineTo(32 + s * 20, 38 + i * 6);
          ctx.stroke();
        }
        ellipse(ctx, 32 + s * 16, 22, 6, 5, c.main);
        poly(ctx, [[32 + s * 14, 18], [32 + s * 22, 12], [32 + s * 20, 20]], c.light);
      }
      ellipse(ctx, 32, 38, 13, 11, c.dark);
      ellipse(ctx, 32, 36, 12, 9, c.main);
      ellipse(ctx, 29, 33, 5, 3, c.light);
      // Хвост над спиной.
      for (let i = 0; i < 4; i++) ellipse(ctx, 32, 48 - i * 1 - i * 0, 6 - i, 5 - i, i % 2 ? c.main : c.light);
      ctx.strokeStyle = c.main;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(32, 46);
      ctx.quadraticCurveTo(52, 44, 44, 26);
      ctx.stroke();
      ellipse(ctx, 43, 24, 4.5, 4.5, c.extra);
      eyes(ctx, 32, 27, 4, 2.5, '#ff5fd0');
      break;
    }
    case 'blob': {
      ellipse(ctx, 32, 40, 20, 15, c.dark);
      ellipse(ctx, 32, 37, 19, 15, c.main);
      ellipse(ctx, 26, 30, 8, 5, c.light);
      ctx.strokeStyle = mix(c.dark, '#000000', 0.3);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(18, 42);
      ctx.lineTo(24, 38);
      ctx.lineTo(22, 46);
      ctx.moveTo(44, 40);
      ctx.lineTo(40, 45);
      ctx.stroke();
      eyes(ctx, 32, 36, 6, 3.5, c.extra);
      break;
    }
    case 'gnat': {
      // Рисуем крупнее, чтобы мелкую мошкару было видно.
      ctx.translate(32, 32);
      ctx.scale(1.5, 1.5);
      ctx.translate(-32, -32);
      ctx.globalAlpha = 0.6;
      ellipse(ctx, 25, 27, 8, 4, '#ffffff');
      ellipse(ctx, 39, 27, 8, 4, '#ffffff');
      ctx.globalAlpha = 1;
      ellipse(ctx, 32, 33, 6, 7, c.dark);
      ellipse(ctx, 32, 31, 5, 5.5, c.main);
      ellipse(ctx, 30, 29, 2, 1.5, c.light);
      ellipse(ctx, 30, 33, 1.6, 1.6, c.extra);
      ellipse(ctx, 34, 33, 1.6, 1.6, c.extra);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      break;
    }
    case 'turret': {
      lowPoly(ctx, 32, 48, 16, 7, 7, 4, c.light, c.main, c.dark);
      roundRect(ctx, 21, 18, 22, 30, 4, c.dark);
      roundRect(ctx, 21, 18, 13, 30, 4, c.main);
      roundRect(ctx, 18, 12, 28, 10, 3, c.light);
      roundRect(ctx, 18, 16, 28, 6, 2, c.main);
      ctx.shadowColor = c.extra;
      ctx.shadowBlur = 6;
      ellipse(ctx, 27, 30, 3, 3, c.extra);
      ellipse(ctx, 37, 30, 3, 3, c.extra);
      ctx.shadowBlur = 0;
      roundRect(ctx, 26, 37, 12, 3, 1, mix(c.dark, '#000000', 0.4));
      break;
    }
    case 'bomber': {
      ellipse(ctx, 32, 40, 15, 12, mix(c.main, '#000000', 0.4));
      ellipse(ctx, 32, 38, 14, 11, c.main);
      ctx.strokeStyle = c.dark;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(32, 28);
      ctx.lineTo(32, 49);
      ctx.stroke();
      ellipse(ctx, 27, 34, 4, 3, c.light);
      ellipse(ctx, 32, 28, 7, 5, c.dark);
      ctx.strokeStyle = '#d8c8a8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(32, 24);
      ctx.quadraticCurveTo(36, 16, 40, 14);
      ctx.stroke();
      ctx.shadowColor = c.extra;
      ctx.shadowBlur = 8;
      ellipse(ctx, 40, 13, 3, 3, c.extra);
      ctx.shadowBlur = 0;
      ellipse(ctx, 29, 28, 1.6, 1.6, '#ffffff');
      ellipse(ctx, 35, 28, 1.6, 1.6, '#ffffff');
      break;
    }
    case 'turtle': {
      for (const [x, y] of [[16, 44], [48, 44], [18, 32], [46, 32]]) ellipse(ctx, x, y, 5, 4, c.extra);
      ellipse(ctx, 32, 22, 7, 7, c.extra);
      eyes(ctx, 32, 21, 3.5, 2);
      ellipse(ctx, 32, 41, 19, 13, c.dark);
      ellipse(ctx, 32, 38, 18, 13, c.main);
      for (const [x, y] of [[32, 36], [22, 39], [42, 39], [27, 45], [37, 45], [27, 30], [37, 30]]) {
        lowPoly(ctx, x, y, 5, 4, 6, 0, c.light, c.main, c.dark);
      }
      break;
    }
    case 'healer': {
      ctx.strokeStyle = '#6a4428';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(46, 50);
      ctx.lineTo(46, 18);
      ctx.stroke();
      ctx.shadowColor = '#7fff9f';
      ctx.shadowBlur = 10;
      ellipse(ctx, 46, 16, 4.5, 4.5, '#9fffb0');
      ctx.shadowBlur = 0;
      roundRect(ctx, 24, 32, 16, 18, 6, c.extra);
      roundRect(ctx, 24, 32, 8, 18, 5, mix(c.extra, '#ffffff', 0.3));
      ellipse(ctx, 32, 30, 17, 11, c.dark);
      ellipse(ctx, 32, 28, 16, 10, c.main);
      for (const [x, y] of [[25, 26], [36, 23], [40, 30], [30, 33]]) ellipse(ctx, x, y, 2.5, 2, '#ffffff');
      eyes(ctx, 32, 40, 3.5, 2);
      break;
    }
    case 'sniper': {
      ctx.strokeStyle = '#6a4428';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(46, 32, 13, -1.3, 1.3);
      ctx.stroke();
      ellipse(ctx, 32, 42, 12, 9, c.dark);
      ellipse(ctx, 32, 40, 11, 8, c.main);
      poly(ctx, [[20, 34], [32, 12], [44, 34]], c.dark);
      poly(ctx, [[20, 34], [32, 12], [32, 34]], c.main);
      ellipse(ctx, 32, 31, 7, 5, '#1a1020');
      ellipse(ctx, 29, 31, 1.8, 1.4, c.extra);
      ellipse(ctx, 35, 31, 1.8, 1.4, c.extra);
      break;
    }
    case 'dummy': {
      // Соломенная мишень на деревянном столбике.
      roundRect(ctx, 29, 30, 6, 26, 2, c.dark);
      roundRect(ctx, 29, 30, 3, 26, 2, c.extra);
      ellipse(ctx, 32, 56, 10, 3, c.dark);
      ellipse(ctx, 32, 27, 17, 17, c.dark);
      ellipse(ctx, 32, 26, 16, 16, c.light);
      ellipse(ctx, 32, 26, 11.5, 11.5, c.main);
      ellipse(ctx, 32, 26, 7.5, 7.5, c.light);
      ellipse(ctx, 32, 26, 3.5, 3.5, c.main);
      break;
    }
    case 'egg': {
      // Кожистое яйцо с пятнами.
      ellipse(ctx, 32, 54, 13, 4, 'rgba(40,30,30,0.35)');
      ellipse(ctx, 32, 38, 14, 18, c.dark);
      ellipse(ctx, 32, 37, 13, 17, c.main);
      ellipse(ctx, 27, 30, 4, 6, c.light);
      for (const [x, y, r] of [[37, 33, 3], [29, 44, 2.5], [38, 46, 2], [33, 25, 1.8]]) ellipse(ctx, x, y, r, r * 0.8, c.extra);
      break;
    }
    case 'bud': {
      // Бутон на стебле с двумя листьями.
      ellipse(ctx, 32, 55, 12, 4, mix(c.dark, '#000000', 0.3));
      ctx.strokeStyle = c.dark;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(32, 55);
      ctx.lineTo(32, 32);
      ctx.stroke();
      ellipse(ctx, 23, 46, 9, 4, c.extra);
      ellipse(ctx, 41, 43, 9, 4, c.extra);
      ellipse(ctx, 32, 27, 13, 15, mix(c.main, '#000000', 0.25));
      ellipse(ctx, 32, 26, 12, 14, c.main);
      ellipse(ctx, 28, 21, 4.5, 6, c.light);
      ctx.strokeStyle = mix(c.main, '#000000', 0.35);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(32, 13);
      ctx.lineTo(32, 38);
      ctx.stroke();
      break;
    }
    case 'mole': {
      for (const s of [-1, 1]) {
        ellipse(ctx, 32 + s * 15, 40, 6, 5, c.light);
        for (let i = -1; i <= 1; i++) ellipse(ctx, 32 + s * 17 + i * 3, 36, 1.4, 2.5, '#fff6e0');
      }
      ellipse(ctx, 32, 40, 15, 13, c.dark);
      ellipse(ctx, 32, 37, 14, 12, c.main);
      ellipse(ctx, 28, 32, 6, 4, mix(c.main, '#ffffff', 0.25));
      ellipse(ctx, 32, 33, 4.5, 3.5, c.extra);
      ellipse(ctx, 27, 29, 1.5, 1.2, '#1a1020');
      ellipse(ctx, 37, 29, 1.5, 1.2, '#1a1020');
      break;
    }
  }
}

// --- Текстуры биома ---------------------------------------------------------------

export function biomeKey(biome: Biome, name: string): string {
  return `${biome.id}-${name}`;
}

const GROUND_SIZE = 256;
const CLIFF_VARIANTS = 3;

export function cliffKey(b: Biome, y: number): string {
  return biomeKey(b, `cliff${Math.abs(y) % CLIFF_VARIANTS}`);
}

/** Бесшовная подложка. Цветные пятна переходят через края плитки. */
function drawGround(ctx: Ctx, b: Biome): void {
  const size = GROUND_SIZE;
  const rng = new Phaser.Math.RandomDataGenerator([b.id]);
  ctx.fillStyle = b.ground;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 32; i++) {
    const x = rng.between(0, size);
    const y = rng.between(0, size);
    const r = rng.between(22, 78);
    const color = i % 2 ? b.groundDark : b.groundLight;
    for (const dx of [-size, 0, size]) {
      for (const dy of [-size, 0, size]) {
        const cx = x + dx;
        const cy = y + dy;
        if (cx < -r || cx > size + r || cy < -r || cy > size + r) continue;
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        g.addColorStop(0, color + '77');
        g.addColorStop(1, color + '00');
        ctx.fillStyle = g;
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      }
    }
  }
  if (b.treeShape === 'palm' || b.treeShape === 'cactus') {
    for (let i = 0; i < 10; i++) {
      const x = rng.between(30, size - 30);
      const y = rng.between(12, size - 12);
      ctx.globalAlpha = 0.26;
      poly(ctx, [[x - 26, y], [x, y - 5], [x + 22, y - 1], [x + 3, y - 2]], b.groundDark);
      poly(ctx, [[x - 19, y + 1], [x + 3, y - 2], [x + 24, y], [x, y + 1]], b.groundLight);
    }
  }
  // Низкоконтрастные штрихи песка, травы, снега и пепла.
  const grass = b.treeShape === 'bush';
  for (let i = 0; i < 165; i++) {
    const x = rng.between(6, size - 6);
    const y = rng.between(4, size - 4);
    const w = rng.realInRange(1, 4);
    const slant = grass ? 3 : 0.6;
    ctx.globalAlpha = rng.realInRange(0.24, 0.66);
    poly(ctx, [[x - w, y], [x + w, y - slant], [x, y + 1]], i % 2 ? b.groundLight : b.groundDark);
  }
  ctx.globalAlpha = 1;
}

function drawPool(ctx: Ctx, b: Biome): void {
  ellipse(ctx, 85, 52, 84, 46, b.groundLight);
  ellipse(ctx, 85, 49, 83, 45, b.groundDark);
  ellipse(ctx, 85, 50, 80, 43, b.poolLight);
  const water = ctx.createLinearGradient(0, 8, 0, 92);
  water.addColorStop(0, mix(b.pool, '#18253a', 0.42));
  water.addColorStop(0.5, b.pool);
  water.addColorStop(1, b.poolLight);
  ctx.fillStyle = water;
  ctx.beginPath();
  ctx.ellipse(85, 49, 79, 41, 0, 0, Math.PI * 2);
  ctx.fill();
  for (const [x, y, w] of [[48, 31, 16], [65, 34, 8], [110, 51, 19], [32, 53, 8], [102, 74, 16], [128, 47, 5]]) {
    ellipse(ctx, x, y, w, 1.4, b.poolLight);
  }
  if (b.poolHurts) {
    // Раскалённые трещины помогают отличить опасную лаву от воды.
    poly(ctx, [[12, 52], [41, 19], [68, 16], [78, 36], [42, 60]], '#991f16');
    poly(ctx, [[52, 72], [92, 28], [128, 50], [94, 82]], '#c92d0c');
    poly(ctx, [[102, 20], [134, 24], [155, 46], [133, 46]], '#8b211b');
    return;
  }
  for (const [x, y] of [[39, 38], [128, 60], [111, 26]]) {
    poly(ctx, [[x - 4, y], [x - 1, y - 1], [x, y - 5], [x + 1, y - 1], [x + 4, y], [x + 1, y + 1], [x, y + 5], [x - 1, y + 1]], '#fffade');
  }
  for (const [x, y, w] of [[22, 72, 8], [34, 78, 5], [136, 17, 6]]) {
    lowPoly(ctx, x, y, w, w * 0.65, 6, 3, b.rockLight, b.rock, b.rockDark);
  }
}

function drawCliff(ctx: Ctx, b: Biome, variant: number): void {
  lowPoly(ctx, 74, 73, 72, 53, 8 + variant, 29, b.cliffLight, b.cliff, b.cliffDark);
  lowPoly(ctx, 56, 61, 43, 33, 7, 18, b.cliffLight, b.cliff, b.cliffDark);
  if (b.treeShape === 'pine') lowPoly(ctx, 67, 51, 43, 23, 8, 5, '#ffffff', '#eef4ff', '#c8d8ee');
  if (variant === 1) {
    lowPoly(ctx, 112, 82, 20, 13, 6, 10, b.rockLight, b.rock, b.rockDark);
  } else if (b.treeShape === 'bush' || b.treeShape === 'palm') {
    const x = variant === 0 ? 93 : 54;
    const y = variant === 0 ? 61 : 75;
    for (let j = 0; j < 8; j++) {
      const a = j * Math.PI / 4;
      const tip: Point = [x + 29 * Math.cos(a), y + 23 * Math.sin(a)];
      poly(ctx, [[x, y], tip, [x + 17 * Math.cos(a + 0.5), y + 15 * Math.sin(a + 0.5)]], b.foliageDark);
      poly(ctx, [[x, y], tip, [x + 15 * Math.cos(a - 0.4), y + 15 * Math.sin(a - 0.4)]], j > 3 ? b.foliageLight : b.foliage);
    }
    ellipse(ctx, x, y, 4, 3, b.accent);
  }
}

export function createBiomeTextures(scene: Phaser.Scene, biome: Biome, biomeIndex: number): void {
  const b = biome;
  make(scene, biomeKey(b, 'ground'), GROUND_SIZE, GROUND_SIZE, (ctx) => drawGround(ctx, b));
  for (let i = 0; i < 3; i++) {
    make(scene, biomeKey(b, `rock${i}`), 80, 70, (ctx) => {
      ellipse(ctx, 44, 49, 32, 15, '#1c18312b');
      lowPoly(ctx, 40, 32, 32 - i * 3, 20 - i * 2, 7 + i, 14, b.rockLight, b.rock, b.rockDark);
      if (b.treeShape === 'pine') lowPoly(ctx, 36, 24, 19, 10, 6, 3, '#ffffff', '#eef4ff', '#c8d8ee');
      if (i !== 1) lowPoly(ctx, 63, 51, 10, 6, 6, 4, b.rockLight, b.rock, b.rockDark);
    });
  }
  for (let i = 0; i < CLIFF_VARIANTS; i++) {
    make(scene, cliffKey(b, i), 150, 160, (ctx) => drawCliff(ctx, b, i));
  }
  make(scene, biomeKey(b, 'tree'), 110, 140, (ctx) => drawTree(ctx, b));
  make(scene, biomeKey(b, 'pool'), 170, 100, (ctx) => drawPool(ctx, b));

  for (let i = 0; i < 3; i++) {
    make(scene, biomeKey(b, `decal${i}`), 28, 24, (ctx) => drawDecal(ctx, b, i));
  }

  make(scene, biomeKey(b, 'boss'), 192, 192, (ctx) => {
    const kinds: EnemyKind[] = ['crab', 'spitter', 'charger', 'shooter', 'blob'];
    const kind = kinds[biomeIndex % kinds.length];
    ctx.scale(3, 3);
    drawEnemy(ctx, kind, {
      main: b.boss.color,
      dark: b.boss.colorDark,
      light: mix(b.boss.color, '#ffffff', 0.45),
      extra: kind === 'spitter' ? b.foliage : kind === 'blob' ? '#2a0a0a' : b.accent,
    });
    // Корона — чтобы босса нельзя было спутать с обычным врагом. Сидит прямо на макушке.
    const crownTop: Partial<Record<EnemyKind, number>> = { crab: 14, spitter: 8, charger: 8, shooter: 10, blob: 20 };
    const top = crownTop[kind] ?? 8;
    ctx.translate(0, top - 8);
    poly(ctx, [[24, 8], [26, 2], [29, 6], [32, 0], [35, 6], [38, 2], [40, 8]], '#ffd23f');
    poly(ctx, [[24, 8], [40, 8], [40, 10], [24, 10]], '#d8a21f');
  });
}

function drawTree(ctx: Ctx, b: Biome): void {
  const L = b.foliageLight;
  const M = b.foliage;
  const D = b.foliageDark;
  ellipse(ctx, 60, 127, 34, 10, '#22162725');
  switch (b.treeShape) {
    case 'palm': {
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(55, 130);
      ctx.quadraticCurveTo(41, 91, 56, 49);
      ctx.strokeStyle = mix(b.trunk, '#301633', 0.48);
      ctx.lineWidth = 13;
      ctx.stroke();
      ctx.strokeStyle = b.trunk;
      ctx.lineWidth = 9;
      ctx.stroke();
      for (let i = 0; i < 7; i++) {
        const x = 48 + (i - 3) ** 2 * 0.52;
        const y = 63 + i * 10;
        poly(ctx, [[x - 4, y - 2], [x + 4, y + 1], [x - 3, y + 1]], '#ffd593');
      }
      // Перистые листья с центральным сгибом.
      for (let i = 0; i < 9; i++) {
        ctx.save();
        ctx.translate(55, 52);
        ctx.scale(1, 0.78);
        ctx.rotate(i * 2 * Math.PI / 9 - 0.4);
        const length = i % 2 ? 49 : 42;
        poly(ctx, [[0, 0], [16, -11], [32, -10], [length, 6], [30, 0], [28, 4], [12, 6]], i % 2 ? M : L);
        poly(ctx, [[0, 0], [25, -4], [length, 6], [30, 5], [23, 1], [25, 7], [13, 7]], D);
        ctx.restore();
      }
      for (const x of [49, 60]) {
        ellipse(ctx, x, 58, 6, 6, '#773b29');
        ellipse(ctx, x - 1, 56, 4, 3, '#d88137');
      }
      break;
    }
    case 'bush': {
      ctx.fillStyle = b.trunk;
      ctx.fillRect(49, 80, 12, 54);
      lowPoly(ctx, 55, 74, 40, 30, 8, 10, L, M, D);
      lowPoly(ctx, 38, 56, 26, 20, 7, 6, L, M, D);
      lowPoly(ctx, 70, 50, 28, 22, 7, 6, L, M, D);
      for (let i = 0; i < 4; i++) ellipse(ctx, 30 + i * 16, 60 + (i % 2) * 18, 3, 3, b.accent);
      break;
    }
    case 'pine': {
      ctx.fillStyle = b.trunk;
      ctx.fillRect(50, 110, 10, 26);
      for (let i = 0; i < 4; i++) {
        const y = 116 - i * 25;
        const w = 46 - i * 9;
        poly(ctx, [[55 - w, y], [55, y - 40], [55 + w, y]], D);
        poly(ctx, [[55 - w, y], [55, y - 40], [55, y - 4]], M);
        poly(ctx, [[55-w,y-1],[55,y-40],[55+w,y-1],[55+w*0.4,y-9],[57,y-5],[49,y-12]], '#bbe1f4');
        poly(ctx, [[55-w,y-1],[55,y-40],[57,y-5],[49,y-12]], '#faffff');
      }
      break;
    }
    case 'cactus': {
      roundRect(ctx, 44, 30, 22, 106, 11, D);
      roundRect(ctx, 44, 30, 13, 106, 9, M);
      roundRect(ctx, 20, 60, 14, 40, 7, D);
      roundRect(ctx, 20, 92, 30, 12, 6, D);
      roundRect(ctx, 76, 46, 14, 40, 7, D);
      roundRect(ctx, 60, 78, 30, 12, 6, D);
      roundRect(ctx, 21, 60, 7, 40, 4, L);
      roundRect(ctx, 77, 46, 7, 40, 4, L);
      for (let y = 48; y < 130; y += 14) {
        poly(ctx, [[48,y],[41,y-5],[48,y-3]], L);
        poly(ctx, [[62,y+4],[68,y],[62,y+1]], L);
      }
      ellipse(ctx, 51, 30, 6, 4, b.accent);
      ellipse(ctx, 58, 27, 4, 6, b.accent);
      ellipse(ctx, 54, 29, 3, 3, '#fff0bd');
      break;
    }
    case 'spire': {
      poly(ctx, [[14, 131],[24, 68],[53, 131]], b.rockDark);
      poly(ctx, [[64, 130],[86, 51],[94, 130]], b.rock);
      poly(ctx, [[64, 130],[86, 51],[80, 108]], b.foliageDark);
      poly(ctx, [[30, 136], [52, 10], [82, 136]], b.rockDark);
      poly(ctx, [[30, 136], [52, 10], [58, 136]], b.rock);
      ctx.strokeStyle = L;
      ctx.lineWidth = 2.5;
      ctx.shadowColor = M;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.moveTo(52, 30);
      ctx.lineTo(58, 60);
      ctx.lineTo(50, 86);
      ctx.lineTo(62, 120);
      ctx.stroke();
      ctx.shadowBlur = 0;
      break;
    }
  }
}

function drawDecal(ctx: Ctx, b: Biome, variant: number): void {
  if (variant === 0) {
    ellipse(ctx, 14, 19, 12, 3, '#3c29352b');
    for (let i = 0; i < 5; i++) {
      const x = 2 + i * 6;
      const y = 5 + Math.abs(i - 2) * 4;
      poly(ctx, [[12, 20], [x, y], [18, 20]], b.foliageDark);
      poly(ctx, [[12, 20], [x, y], [14, 17]], i % 2 ? b.foliageLight : b.foliage);
    }
  } else if (variant === 1) {
    lowPoly(ctx, 10, 16, 7, 5, 5, 3, b.rockLight, b.rock, b.rockDark);
    lowPoly(ctx, 20, 18, 5, 3.5, 5, 2, b.rockLight, b.rock, b.rockDark);
  } else {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      ellipse(ctx, 14 + Math.cos(a) * 4, 12 + Math.sin(a) * 4, 3.5, 3.5, b.accent);
    }
    ellipse(ctx, 14, 12, 2.5, 2.5, '#fff6c0');
  }
}
