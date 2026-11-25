import type Phaser from 'phaser';
import { makeTexture, mix } from './textures';
import type { AbilityId, Choice, UpgradeId } from './upgrades';

type IconId = AbilityId | UpgradeId;
const INK = '#0b2031';
const WHITE = '#fffbea';
const GOLD = '#ffcb54';

/** Один рисунок для карточки, HUD и итогов. Текстура создаётся при первом показе. */
export function abilityIcon(scene: Phaser.Scene, choice: Choice<IconId>): string {
  const key = 'ability-' + choice.id;
  const color = '#' + choice.color.toString(16).padStart(6, '0');
  makeTexture(scene, key, 112, 112, (ctx) => {
    ctx.translate(56, 56);
    ctx.lineJoin = ctx.lineCap = 'round';
    const glow = ctx.createLinearGradient(0, -50, 0, 50);
    glow.addColorStop(0, mix(INK, color, 0.48));
    glow.addColorStop(1, INK);
    ctx.beginPath();
    ctx.arc(0, 0, 51, 0, 2 * Math.PI);
    ctx.fillStyle = glow;
    ctx.fill();
    ctx.lineWidth = 9;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.lineWidth = 4;
    ctx.strokeStyle = color;
    ctx.stroke();
    drawSymbol(ctx, choice.id, color);
  });
  return key;
}

function drawSymbol(ctx: CanvasRenderingContext2D, id: IconId, color: string): void {
  // Координаты относительно центра медальона, рисунок помещается в радиус 48.
  const shape = (path: string, fill: string, outline = 3) => {
    const p = new Path2D(path);
    ctx.fillStyle = fill;
    ctx.fill(p);
    if (outline) {
      ctx.lineWidth = outline;
      ctx.strokeStyle = INK;
      ctx.stroke(p);
    }
  };
  const line = (path: string, stroke: string, width: number) => {
    ctx.lineWidth = width;
    ctx.strokeStyle = stroke;
    ctx.stroke(new Path2D(path));
  };
  const rotate = (angle: number, draw: () => void) => {
    ctx.save();
    ctx.rotate(angle * Math.PI / 180);
    draw();
    ctx.restore();
  };
  const arrow = (angle: number, x = 0, y = 0, scale = 1) => rotate(angle, () => {
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    shape('M-3 15V-14L-14 -9L0 -43L14 -9L3 -14V15L11 21V39L0 33L-11 39V21Z', WHITE);
    shape('M0 -39L11 -12L0 -17ZM-9 24L0 30L9 24V35L0 30L-9 35Z', color, 0);
  });
  const heart = () => {
    shape('M0 -13C-17 -41 -54 -14 0 25C54 -14 17 -41 0 -13Z', '#ff5268');
    line('M-16 -9Q-14 -15 -9 -14', WHITE, 4);
  };
  const bolt = 'M0 -39H26L6 -8H26L-17 39L-6 7H-25Z';
  const plus = 'M-8 -24H8V-8H24V8H8V24H-8V8H-24V-8H-8Z';
  const swirl = () => {
    shape('M-38 10A39 39 0 0 1 32 -22Q-6 -57 -38 10M38 -10A39 39 0 0 1 -32 22Q6 57 38 -10', color, 0);
  };
  switch (id) {
    case 'frostRoll':
      swirl();
      for (let a = 0; a < 360; a += 60) rotate(a, () => {
        line('M0 0V-26M-8 -21L0 -13L8 -21', WHITE, 4);
      });
      break;
    case 'shockRoll':
      shape('M10 -15L18 -35L22 -16L38 -21L29 -5L46 0L28 7L34 24L19 17L11 37L7 12Z', GOLD);
      shape('M-41 -17H-10L14 0L-10 17H-41L-17 0Z', color);
      shape('M-34 -14H-13L7 0H-12Z', WHITE, 0);
      break;
    case 'echoRoll':
      swirl();
      for (let a = 0; a < 360; a += 90) rotate(a, () => {
        shape('M0 -31L11 -9L0 -14L-11 -9Z', WHITE, 2);
      });
      break;
    case 'lightRoll':
      shape('M-23 23Q-32 -22 27 -32L26 -12L12 -3L23 -4Q14 19 -23 23Z', color);
      line('M-29 31Q-15 9 15 -19', WHITE, 5);
      break;
    case 'pierce':
      shape('M0 -35C22 -35 22 35 0 35C-22 35 -22 -35 0 -35Z', '#ff6257');
      line('M0 -23C-10 -23 -10 23 0 23', WHITE, 5);
      arrow(70);
      break;
    case 'ricochet':
      line('M-34 11L-6 -27L19 10', color, 8);
      line('M-17 -34H6', WHITE, 6);
      shape('M30 30L1 14L18 10L30 -6Z', WHITE);
      break;
    case 'poison':
      shape('M-14 -34H14V-24H10V-13C42 5 31 34 15 34H-15C-31 34 -42 5 -10 -13V-24H-14Z', WHITE);
      shape('M-21 -1Q-9 -7 0 -2T21 -1Q32 17 14 29H-14Q-32 17 -21 -1', color, 0);
      shape('M-7 24V19C-21 7 0 -4 10 7Q16 14 7 19V24Z', INK, 0);
      line('M-5 12V13M5 12V13', color, 5);
      line('M21 -18V-19M30 -9V-10', color, 6);
      break;
    case 'vampire':
      shape('M0 -38C-6 -19 -28 -6 -24 14C-17 43 23 40 24 11Q26 -3 0 -38', color);
      shape('M-18 2Q0 11 18 2L10 22L5 9H-5L-10 22Z', WHITE, 2);
      line('M-10 -6L-5 -13', '#ffb9bb', 5);
      break;
    case 'shelter':
      shape('M-39 14C-39 -45 39 -45 39 14H29C26 -26 -26 -26 -29 14Z', color);
      line('M-14 23H17M4 23L-6 10L8 7', WHITE, 8);
      line('M-4 -5H-3', WHITE, 14);
      break;
    case 'lightning':
      shape(bolt, GOLD);
      shape('M2 -35H17L-8 -1H7L-19 4Z', WHITE, 0);
      line('M-34 -19L-26 -14M25 14L34 19M23 24L26 30', color, 4);
      break;
    case 'explosive':
      shape('M-41 3L-20 -9L-30 -30L-7 -20L4 -43L12 -15L36 -24L23 -4L43 11L15 12L19 37L-2 22L-22 37L-17 15Z', color);
      shape('M-25 5L-9 -5L-13 -17L1 -8L17 -16L11 -1L24 6L5 8L1 25L-6 10Z', WHITE, 0);
      break;
    case 'frostArrows':
      shape('M-33 9L-25 -22L-17 1L-2 -34L6 -13L-18 7ZM-8 26L26 6L17 24L31 23L-3 33Z', color);
      arrow(45);
      break;
    case 'secondWind':
      for (const sign of [-1, 1]) {
        ctx.save();
        ctx.scale(sign, 1);
        shape('M9 -7L39 -22Q39 -9 29 -6H37Q33 5 25 6H32Q20 21 5 12Z', WHITE, 2);
        ctx.restore();
      }
      ctx.scale(0.78, 0.78);
      heart();
      break;
    case 'adrenaline':
      for (const y of [-12, 9]) {
        shape(`M-30 ${y}l30 -21l30 21v16l-30 -19l-30 19Z`, y < 0 ? WHITE : color);
      }
      line('M-17 32H17', color, 5);
      break;
    case 'burst':
      arrow(30, -13, 0, 0.85);
      arrow(30, 13, 0, 0.85);
      break;
    case 'spread':
      for (const a of [-48, 48, 0]) arrow(a, 0, -10, 0.77);
      break;
    case 'ring':
      for (let a = 0; a < 360; a += 45) arrow(a, 0, -28, 0.4);
      break;
    case 'orbit':
      line('M-30 5A30 30 0 1 1 5 30', color, 5);
      arrow(56, -16, 5, 0.8);
      line('M3 4H4', WHITE, 14);
      break;
    case 'shield':
      shape('M0 -36L32 -24Q32 21 0 37Q-32 21 -32 -24Z', WHITE);
      shape('M0 -28L24 -19Q24 14 0 29Q-24 14 -24 -19Z', color);
      shape('M0 -25L21 -17Q21 12 0 25Z', '#3684cf', 0);
      break;
    case 'thorns':
      shape('M-36 24L-38 -17L-17 -3L0 -38L16 -3L38 -17L36 24Z', color);
      shape('M0 -31V17L-13 0ZM-35 -11L-32 17L-20 1ZM34 -10L19 1L26 17Z', WHITE, 0);
      break;
    case 'crit':
      line('M0 -29A29 29 0 1 1 -0.1 -29Z', color, 8);
      line('M-39 0H-18M18 0H39M0 -39V-18M0 18V39', WHITE, 5);
      line('M0 0H1', '#ff5062', 20);
      break;
    case 'regen':
      swirl();
      shape(plus, WHITE);
      break;
    case 'magnet':
      rotate(35, () => {
        shape('M-27 -25H-10V5A10 10 0 0 0 10 5V-25H27V5A27 27 0 0 1 -27 5Z', '#ff635c');
        shape('M-27 -25H-10V-12H-27ZM10 -25H27V-12H10Z', WHITE);
        shape('M0 -42L8 -32L0 -22L-8 -32Z', color, 2);
      });
      break;
    case 'speed':
      shape('M-19 -22H13L9 4L32 10L35 23H-25L-19 4Z', color);
      line('M-34 -11H-7M-38 0H-14M-21 18H30', WHITE, 5);
      break;
    case 'health':
      ctx.scale(1.25, 1.25);
      heart();
      break;
    case 'stamina':
      shape('M-33 -17H29V-9H38V9H29V17H-33Z', color);
      ctx.scale(0.8, 0.8);
      shape(bolt, WHITE, 5);
      break;
    case 'damage':
      rotate(40, () => {
        shape('M0 -43L29 16L7 10V32H-7V10L-29 16Z', color);
        shape('M0 -36L-24 11L0 1Z', WHITE, 0);
        line('M-9 15H9M-9 24H9', GOLD, 5);
      });
      break;
    case 'firerate':
      line('M-12 -37L-33 0L-12 37', WHITE, 3);
      line('M-12 -37Q27 0 -12 37', GOLD, 8);
      arrow(90);
      break;
  }
}
