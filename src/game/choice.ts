import Phaser from 'phaser';
import { abilityIcon } from './abilityIcons';
import { DEPTH, FONT } from './constants';
import { sfx } from './sfx';
import type { AbilityId, Choice, UpgradeId } from './upgrades';
import { viewHeight, viewWidth } from './view';

const CARD_W = 276;
const CARD_H = 344;
const CARD_GAP = 22;
/** Защита от случайного выбора зажатым пробелом. */
const INPUT_DELAY_MS = 450;

/**
 * Экран выбора 1 из 3 (за чистую победу над боссом — из 4). Показывается поверх игры; игра на это время стоит.
 */
export function showChoice<T extends AbilityId | UpgradeId>(
  scene: Phaser.Scene,
  title: string,
  choices: Choice<T>[],
  onPick: (choice: Choice<T>) => void,
): void {
  const parts: Phaser.GameObjects.GameObject[] = [];
  const keep = <O extends Phaser.GameObjects.GameObject>(o: O): O => {
    parts.push(o);
    return o;
  };

  const width = viewWidth(scene);
  const height = viewHeight(scene);
  const dim = keep(scene.add.rectangle(width / 2, height / 2, width, height, 0x081d2b, 0.78));
  dim.setScrollFactor(0).setDepth(DEPTH.modal).setAlpha(0);
  scene.tweens.add({ targets: dim, alpha: 1, duration: 200 });

  // На узких экранах оставляем достаточно места для текста и касаний.
  const n = choices.length;
  const portrait = height > width;
  const cols = !portrait ? n : (n === 3 && height > width * 1.7 ? 1 : 2);
  const rows = Math.ceil(n / cols);
  const gridW = cols * CARD_W + (cols - 1) * CARD_GAP;
  const gridH = rows * CARD_H + (rows - 1) * CARD_GAP;
  const k = Math.min(portrait ? 1.6 : 1, (width - 40) / gridW, (height - 160) / gridH);
  const top = (height - gridH * k) / 2 + 38;
  const header = keep(
    scene.add.text(width / 2, top - 69, title, {
      fontFamily: FONT, fontSize: '34px', fontStyle: 'bold', color: '#fff3c4', stroke: '#1a1020', strokeThickness: 6,
    }),
  );
  header.setOrigin(0.5).setScrollFactor(0).setDepth(DEPTH.modal + 2).setScale(0.6);
  scene.tweens.add({ targets: header, scale: Math.min(1, (width - 40) / header.width), duration: 380, ease: 'Back.Out' });

  const cards = choices.map((choice, i) => {
    const row = Math.floor(i / cols);
    const rowSize = Math.min(cols, n - row * cols);
    const x = width / 2 + (i % cols - (rowSize - 1) / 2) * (CARD_W + CARD_GAP) * k;
    const y = top + (CARD_H / 2 + row * (CARD_H + CARD_GAP)) * k;
    return buildCard(scene, choice, x, y, keep, i, k);
  });

  let selected = -1;
  let done = false;
  const openedAt = scene.time.now;

  const highlight = (index: number) => {
    if (index === selected) return;
    selected = index;
    cards.forEach((card, i) => card.setHover(i === index));
    sfx.select();
  };

  const pick = (index: number) => {
    if (done || scene.time.now - openedAt < INPUT_DELAY_MS) return;
    done = true;
    sfx.pick();
    scene.input.keyboard?.off('keydown', onKey);
    cards.forEach((card, i) => card.leave(i === index));
    scene.tweens.add({
      targets: [dim, header],
      alpha: 0,
      delay: 250,
      duration: 220,
      onComplete: () => {
        parts.forEach((p) => p.destroy());
        onPick(choices[index]);
      },
    });
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.repeat) return;
    const n = Number(event.key);
    if (n >= 1 && n <= choices.length) return pick(n - 1);
    if (event.code === 'ArrowLeft' || event.code === 'KeyA') highlight(Math.max(0, selected - 1));
    if (event.code === 'ArrowRight' || event.code === 'KeyD') highlight(Math.min(choices.length - 1, selected + 1));
    if (rows > 1 && event.code === 'ArrowUp') highlight(Math.max(0, selected - cols));
    if (rows > 1 && event.code === 'ArrowDown') highlight(selected < 0 ? 0 : Math.min(choices.length - 1, selected + cols));
    if ((event.code === 'Space' || event.code === 'Enter') && selected >= 0) pick(selected);
  };
  scene.input.keyboard?.on('keydown', onKey);

  cards.forEach((card, i) => {
    card.zone.on('pointerover', () => highlight(i));
    card.zone.on('pointerdown', () => pick(i));
  });
}

interface Card {
  zone: Phaser.GameObjects.Zone;
  setHover(on: boolean): void;
  leave(chosen: boolean): void;
}

function buildCard<T extends AbilityId | UpgradeId>(
  scene: Phaser.Scene,
  choice: Choice<T>,
  x: number,
  y: number,
  keep: <O extends Phaser.GameObjects.GameObject>(o: O) => O,
  index: number,
  k: number,
): Card {
  const left = -CARD_W / 2;
  const top = -CARD_H / 2;
  const bg = scene.add.graphics();
  const icon = scene.add.image(0, top + 79, abilityIcon(scene, choice));
  const key = scene.add.text(left + 26, top + 26, String(index + 1), {
    fontFamily: FONT, fontSize: '18px', fontStyle: 'bold', color: '#fff3d4',
  }).setOrigin(0.5);
  const trigger = scene.add.text(0, -13, choice.trigger.toUpperCase(), {
    fontFamily: FONT, fontSize: '15px', fontStyle: 'bold', color: '#102c39',
  }).setOrigin(0.5);
  const title = scene.add.text(0, 38, choice.title, {
    fontFamily: FONT, fontSize: '23px', fontStyle: 'bold', color: '#102c39',
  }).setOrigin(0.5);
  title.setScale(Math.min(1, (CARD_W - 24) / title.width));
  const desc = scene.add.text(0, 105, choice.desc, {
    fontFamily: FONT, fontSize: '18px', color: '#254356', align: 'center', lineSpacing: 3,
    wordWrap: { width: CARD_W - 34 },
  }).setOrigin(0.5);

  const draw = (hover: boolean) => {
    bg.clear();
    bg.fillStyle(0x051621, 0.6).fillRoundedRect(left, top + 9, CARD_W, CARD_H, 22);
    bg.fillStyle(hover ? 0xfffcf1 : 0xfff3d9).fillRoundedRect(left, top, CARD_W, CARD_H, 22);
    bg.fillStyle(0x112f40).fillRoundedRect(left, top, CARD_W, 159, { tl: 22, tr: 22, bl: 0, br: 0 });
    bg.fillStyle(choice.color, hover ? 0.28 : 0.15);
    bg.fillRoundedRect(left, top, CARD_W, 159, { tl: 22, tr: 22, bl: 0, br: 0 });
    // Лучи расходятся от медальона, не заходя на подписи.
    for (let i = 0; i < 16; i++) {
      const a = i * Math.PI / 8;
      bg.fillTriangle(0, icon.y, 128 * Math.cos(a), icon.y + 76 * Math.sin(a),
        128 * Math.cos(a + 0.16), icon.y + 76 * Math.sin(a + 0.16));
    }
    bg.fillStyle(0x0b2031).fillRoundedRect(key.x - 15, key.y - 15, 30, 30, 9);
    const w = trigger.width + 30;
    bg.fillStyle(choice.color).fillRoundedRect(-w / 2, trigger.y - 17, w, 34, 17);
    bg.lineStyle(3, 0x112f40).strokeRoundedRect(-w / 2, trigger.y - 17, w, 34, 17);
    bg.lineStyle(hover ? 5 : 2, hover ? 0xffce60 : choice.color).strokeRoundedRect(left, top, CARD_W, CARD_H, 22);
  };
  draw(false);
  const holder = keep(scene.add.container(x, y + 60, [bg, icon, key, trigger, title, desc]))
    .setScrollFactor(0).setDepth(DEPTH.modal + 1).setScale(0.6 * k).setAlpha(0);
  scene.tweens.add({ targets: holder, y, scale: k, alpha: 1, duration: 420, delay: 120 + index * 90, ease: 'Back.Out' });

  const zone = keep(scene.add.zone(x, y, CARD_W * k, CARD_H * k).setScrollFactor(0).setDepth(DEPTH.modal + 3));
  zone.setInteractive({ useHandCursor: true });

  return {
    zone,
    setHover(on: boolean) {
      draw(on);
      scene.tweens.add({ targets: holder, y: on ? y - 12 : y, scale: (on ? 1.05 : 1) * k, duration: 140, ease: 'Quad.Out' });
    },
    leave(chosen: boolean) {
      zone.disableInteractive();
      scene.tweens.add({
        targets: holder,
        y: chosen ? y - 40 : y + 80,
        scale: (chosen ? 1.15 : 0.8) * k,
        alpha: 0,
        duration: chosen ? 420 : 220,
        ease: 'Quad.In',
      });
    },
  };
}
