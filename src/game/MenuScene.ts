import Phaser from 'phaser';
import { DEPTH, FONT, GAME_TITLE, LEVELS_PER_SEASON } from './constants';
import { getSeason, planLevel } from './season';
import { sfx } from './sfx';
import { isTouchDevice, openTouchEditor } from './touch';
import { createCommonTextures, createPanorama } from './textures';
import { loadBestScore, loadRun, newRun, type RunState } from './upgrades';
import { music } from './music';
import { setupView, viewHeight, viewWidth } from './view';

/** Титульный экран с видом на вершину. */
export class MenuScene extends Phaser.Scene {
  private scout!: Phaser.GameObjects.Image;
  private buttonScale = 1;

  constructor() {
    super('MenuScene');
  }

  create(): void {
    setupView(this);

    // Окно изменило размер — пересобираем экран под новые пропорции.
    const onResize = () => this.scene.restart();
    this.scale.once(Phaser.Scale.Events.RESIZE, onResize);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.scale.off(Phaser.Scale.Events.RESIZE, onResize));
    const saved = loadRun();
    const season = saved?.season ?? 0;
    const w = viewWidth(this);
    const h = viewHeight(this);
    const cx = w / 2;
    const touch = isTouchDevice();
    const portrait = h > w;
    const crowded = touch && saved && h < 760;
    this.buttonScale = crowded ? 0.9 : Phaser.Math.Clamp(h / 800, 1, 1.65);
    const scoutScale = crowded ? 0.76 : this.buttonScale;
    createCommonTextures(this);
    createPanorama(this);
    this.add.image(cx, 0, 'summit').setOrigin(0.5, 0).setDisplaySize(Math.max(w, h * 1.65), h);
    this.add.image(cx, h * 0.837, 'shadow').setScale(1.7 * scoutScale, 0.8 * scoutScale);
    this.scout = this.add.image(cx, h * 0.837, 'scoutMenu').setOrigin(0.5, 0.94).setScale(scoutScale);
    this.add.particles(0, 0, 'soft', {
      x: { min: 0, max: w }, y: { min: h * 0.6, max: h }, lifespan: 4900,
      speedX: { min: 10, max: 35 }, speedY: { min: -38, max: -14 },
      scale: { start: 0.28, end: 0 }, alpha: { start: 0.8, end: 0 }, tint: 0xffc64a,
      blendMode: 'ADD', frequency: 95,
    });
    const titleScale = portrait ? 1.23 : 1;
    const title = this.add.text(cx, h * 0.22, GAME_TITLE, {
      fontFamily: FONT, fontSize: '76px', fontStyle: 'bold', color: '#fff7d9',
      stroke: '#132c3b', strokeThickness: 11,
      shadow: { offsetY: 6, color: '#102432', stroke: true, fill: true },
    }).setOrigin(0.5).setScale(0.85).setAlpha(0).setDepth(DEPTH.hud);
    this.tweens.add({ targets: title, scale: titleScale, alpha: 1, duration: 650, ease: 'Back.Out' });
    this.add.text(cx, h * 0.22 + 63 * titleScale, `Сезон ${season + 1}  ·  ${getSeason(season).name}`, {
      fontFamily: FONT, fontSize: portrait ? '32px' : '21px', fontStyle: 'bold', color: '#ffe6ad', stroke: '#193446', strokeThickness: 5,
    }).setOrigin(0.5).setDepth(DEPTH.hud);

    const best = loadBestScore();
    if (best > 0) {
      this.add.text(cx, h * 0.22 + 96 * titleScale, `Рекорд: ${best.toLocaleString('ru-RU')}`, {
        fontFamily: FONT, fontSize: portrait ? '24px' : '18px', fontStyle: 'bold', color: '#fff3c4', stroke: '#1a1020', strokeThickness: 4,
      }).setOrigin(0.5).setDepth(DEPTH.hud);
    }

    const spacing = 72 * this.buttonScale;
    let y = h * 0.44;
    if (saved) {
      const plan = planLevel(saved.season, saved.level, saved.seed);
      this.button(y, `Продолжить · ${plan.biome.name} ${saved.level}/${LEVELS_PER_SEASON}`, () => this.start(saved));
      y += spacing;
    }
    this.button(y, 'Новый забег', () => this.start(newRun(season)), !saved);
    if (touch) this.button(y + spacing, 'Настроить управление', () => openTouchEditor(this, () => undefined), false);
  }

  private button(y: number, label: string, onClick: () => void, primary = true): void {
    const text = this.add.text(0, 0, label, {
      fontFamily: FONT, fontSize: '23px', fontStyle: 'bold', color: primary ? '#342733' : '#fff3d4',
    }).setOrigin(0.5);
    const w = Math.max(292, text.width + 78);
    const plate = this.add.graphics();
    plate.fillStyle(0x102535).fillRoundedRect(-w / 2 - 3, -30, w + 6, 65, 16);
    plate.fillStyle(primary ? 0xd78033 : 0x173344).fillRoundedRect(-w / 2, -27, w, 59, 13);
    plate.fillStyle(primary ? 0xffcf60 : 0x285365).fillRoundedRect(-w / 2, -27, w, 53, 13);
    plate.lineStyle(2, primary ? 0xffedac : 0x679092).strokeRoundedRect(-w / 2 + 2, -25, w - 4, 49, 11);
    for (const x of [24 - w / 2, w / 2 - 24]) {
      plate.fillStyle(primary ? 0xab6124 : 0xffd675).fillTriangle(x - 4, -6, x + 3, 0, x - 4, 6);
    }
    const button = this.add.container(viewWidth(this) / 2, y, [plate, text])
      .setSize(w, 60).setScale(this.buttonScale).setDepth(DEPTH.hud).setInteractive({ useHandCursor: true });
    button.on('pointerover', () => {
      sfx.unlock();
      sfx.select();
      this.tweens.add({ targets: button, scale: this.buttonScale * 1.04, duration: 120 });
    });
    button.on('pointerout', () => this.tweens.add({ targets: button, scale: this.buttonScale, duration: 120 }));
    button.on('pointerdown', onClick);
  }

  private start(run: RunState): void {
    sfx.unlock();
    sfx.pick();
    this.cameras.main.fadeOut(350, 20, 10, 30);
    this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => this.scene.start('GameScene', { run }));
  }

  update(time: number): void {
    // Тихая музыка Берега в меню (заиграет после первого действия игрока — так требует браузер).
    music.set({ biome: 0, intensity: 1, boss: false, enraged: false, sparkle: false, ducked: false });
    this.scout.setRotation(Math.sin(time / 740) * 0.025);
    this.scout.scaleY = this.scout.scaleX * (1 + Math.sin(time / 520) * 0.02);
  }
}
