import Phaser from 'phaser';
import { abilityIcon } from './abilityIcons';
import { DEPTH, FONT, LEVELS_PER_SEASON, ROLL_COST } from './constants';
import { ABILITIES, type RunState } from './upgrades';
import { viewHeight, viewWidth } from './view';

const BAR_X = 50;
const PANEL = 0x102c39;
const GOLD = 0xffce60;
const HP_BAR_W = 210;
const STAMINA_BAR_SCALE = 1.4;
const STAMINA_BAR_MAX_W = 330;
const ABILITY_ICON_SIZE = 32;
const ABILITY_ICON_STEP = ABILITY_ICON_SIZE + 4;
const ABILITIES_PER_ROW = Math.floor((BAR_X + HP_BAR_W) / ABILITY_ICON_STEP);

export interface HudInfo {
  run: RunState;
  stamina: number;
  progress: number;
  boss: { name: string; hp: number; maxHp: number; stunned: boolean } | null;
  /** Серия убийств: сколько, множитель и сколько осталось до обрыва (0..1). */
  combo: { count: number; mul: number; left: number };
}

/** Интерфейс поверх игры: здоровье, выносливость, опыт, прогресс уровня, босс. */
export class Hud {
  private g: Phaser.GameObjects.Graphics;
  private hpText: Phaser.GameObjects.Text;
  private levelText: Phaser.GameObjects.Text;
  private bossText: Phaser.GameObjects.Text;
  private abilityIcons: Phaser.GameObjects.Container;
  private scoreText: Phaser.GameObjects.Text;
  private comboText: Phaser.GameObjects.Text;
  private shownScore = -1;
  private scorePulse = 0;
  private shownCombo = -1;
  private shownHp = -1;
  private shownMaxHp = -1;
  private hpGhost = 1;
  private xpPulse = 0;
  private abilityCount = -1;
  private scene: Phaser.Scene;

  constructor(scene: Phaser.Scene, biomeName: string, level: number) {
    this.scene = scene;
    const text = (x: number, y: number, size: number, color = '#ffffff') =>
      scene.add
        .text(x, y, '', { fontFamily: FONT, fontSize: `${size}px`, fontStyle: 'bold', color, stroke: '#102533', strokeThickness: 3 })
        .setScrollFactor(0)
        .setDepth(DEPTH.hud + 1);

    this.g = scene.add.graphics().setScrollFactor(0).setDepth(DEPTH.hud);
    scene.add
      .text(28, 24, '♥', { fontFamily: FONT, fontSize: '23px', color: '#ff6870' })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(DEPTH.hud + 1);
    this.hpText = text(BAR_X + HP_BAR_W / 2, 24, 14).setOrigin(0.5);
    this.levelText = text(0, 12, 17, '#fff3d4').setOrigin(1, 0);
    this.levelText.setText(level === 0 ? 'Обучение' : `${biomeName} · ${level}/${LEVELS_PER_SEASON}`);
    this.bossText = text(0, 50, 18, '#ffe0a0').setOrigin(0.5, 0).setVisible(false);
    this.abilityIcons = scene.add.container(12, 63).setScrollFactor(0).setDepth(DEPTH.hud + 1);
    this.scoreText = text(0, 82, 20, '#fff3c4').setOrigin(1, 0);
    this.comboText = text(0, 108, 18, '#ffd23f').setOrigin(1, 0);
  }

  pulseScore(): void {
    this.scorePulse = 1;
  }

  pulseXp(): void {
    this.xpPulse = 1;
  }

  update(info: HudInfo, dt: number): void {
    const { run } = info;
    const g = this.g;
    // Размер экрана берём каждый кадр — окно могли растянуть.
    const width = viewWidth(this.scene);
    const height = viewHeight(this.scene);
    g.clear();
    this.levelText.setX(width - 27);
    this.bossText.setX(width / 2);

    const staminaWidth = Math.min(run.maxStamina * STAMINA_BAR_SCALE, STAMINA_BAR_MAX_W);
    const panelWidth = BAR_X + Math.max(HP_BAR_W, staminaWidth) + 2;
    g.fillStyle(PANEL, 0.93).fillRoundedRect(10, 7, panelWidth, 51, 14);
    g.fillStyle(GOLD).fillTriangle(29, 37, 22, 46, 29, 46).fillTriangle(27, 43, 34, 43, 26, 53);

    // Здоровье с "призраком" потерянного урона.
    const hpFrac = Phaser.Math.Clamp(run.hp / run.maxHp, 0, 1);
    this.hpGhost = this.hpGhost > hpFrac ? Math.max(hpFrac, this.hpGhost - dt * 0.6) : hpFrac;
    this.bar(BAR_X, 15, HP_BAR_W, 18, hpFrac, 0xf34c59, this.hpGhost);
    const hpRounded = Math.ceil(run.hp);
    if (hpRounded !== this.shownHp || run.maxHp !== this.shownMaxHp) {
      this.shownMaxHp = run.maxHp;
      this.shownHp = hpRounded;
      this.hpText.setText(`${Math.max(0, hpRounded)} / ${run.maxHp}`);
    }

    // Оранжевая шкала, если на перекат не хватает выносливости.
    const staminaColor = info.stamina < ROLL_COST ? 0xff943b : GOLD;
    this.bar(BAR_X, 40, staminaWidth, 11, info.stamina / run.maxStamina, staminaColor);
    const costX = BAR_X + (ROLL_COST / run.maxStamina) * staminaWidth;
    g.fillStyle(0x1a1020, 0.6).fillRect(costX, 40, 2, 11);

    // Опыт внизу.
    this.xpPulse = Math.max(0, this.xpPulse - dt * 3);
    const xpH = 8 + this.xpPulse * 4;
    this.bar(16, height - 14 - xpH / 2, width - 32, xpH, run.xp / Math.max(1, run.xpNeeded), 0x3fe0a8);

    // Прогресс восхождения: путь к флагу.
    const routeWidth = Math.max(206, this.levelText.width + 34);
    const px = width - routeWidth + 3;
    const length = routeWidth - 46;
    g.fillStyle(PANEL, 0.93).fillRoundedRect(width - routeWidth - 10, 7, routeWidth, 51, 14);
    g.fillStyle(0x476171).fillRoundedRect(px, 40, length, 7, 3);
    const progress = length * Phaser.Math.Clamp(info.progress, 0, 1);
    g.fillStyle(GOLD).fillRoundedRect(px, 40, Math.max(7, progress), 7, 3);
    g.fillStyle(0xfff6cf).fillCircle(px + Math.max(4, progress), 43.5, 4);
    g.fillStyle(0xff6452).fillTriangle(width - 37, 36, width - 21, 40, width - 37, 45);
    g.fillStyle(0xffedc4).fillRect(width - 39, 35, 2, 16);

    this.drawBoss(info, width);
    this.drawAbilities(run);
    this.drawScore(info, width, dt);
  }

  /** Счёт справа сверху и под ним серия убийств с убывающей полоской. */
  private drawScore(info: HudInfo, width: number, dt: number): void {
    const score = Math.round(info.run.score);
    if (score !== this.shownScore) {
      this.shownScore = score;
      this.scoreText.setText(score.toLocaleString('ru-RU'));
    }
    this.scorePulse = Math.max(0, this.scorePulse - dt * 4);
    this.scoreText.setX(width - 16).setScale(1 + this.scorePulse * 0.15);

    const { count, mul, left } = info.combo;
    this.comboText.setX(width - 16).setVisible(count >= 2);
    if (count < 2) return;
    if (count !== this.shownCombo) {
      this.shownCombo = count;
      this.comboText.setText(mul > 1 ? `серия ${count} · ×${mul}` : `серия ${count}`);
      this.comboText.setColor(mul >= 3 ? '#ff6a5a' : mul >= 2 ? '#ffb03f' : mul > 1 ? '#ffd23f' : '#fff6d0');
    }
    this.bar(width - 136, 134, 120, 5, left, mul >= 2 ? 0xffb03f : 0xffd23f);
  }

  private drawBoss(info: HudInfo, screenW: number): void {
    if (!info.boss) {
      this.bossText.setVisible(false);
      return;
    }
    this.bossText.setVisible(true).setText(info.boss.name);
    const w = 440;
    // Оглушённый босс — полоска вспыхивает жёлтым: самое время бить.
    const flash = info.boss.stunned && Math.floor(this.scene.time.now / 120) % 2 === 0;
    this.bar(screenW / 2 - w / 2, 76, w, 14, info.boss.hp / info.boss.maxHp, flash ? 0xfff066 : 0xffb03f);
  }

  private drawAbilities(run: RunState): void {
    if (run.abilities.length === this.abilityCount) return;
    this.abilityCount = run.abilities.length;
    this.abilityIcons.removeAll(true);
    run.abilities.forEach((id, i) => {
      const ability = ABILITIES.find((a) => a.id === id);
      if (!ability) return;
      const x = (i % ABILITIES_PER_ROW) * ABILITY_ICON_STEP;
      const y = Math.floor(i / ABILITIES_PER_ROW) * ABILITY_ICON_STEP;
      const icon = this.scene.add.image(x, y, abilityIcon(this.scene, ability));
      this.abilityIcons.add(icon.setOrigin(0).setDisplaySize(ABILITY_ICON_SIZE, ABILITY_ICON_SIZE));
    });
  }

  private bar(x: number, y: number, w: number, h: number, frac: number, color: number, ghost = 0): void {
    const g = this.g;
    const r = Math.min(h / 2, 6);
    const f = Phaser.Math.Clamp(frac, 0, 1);
    g.fillStyle(0x0b2132, 0.82).fillRoundedRect(x - 2, y - 2, w + 4, h + 4, r + 2);
    if (ghost > f) g.fillStyle(0xffffff, 0.7).fillRoundedRect(x, y, w * ghost, h, r);
    if (f > 0.01) {
      g.fillStyle(color, 1).fillRoundedRect(x, y, Math.max(h, w * f), h, r);
      g.fillStyle(0xffffff, 0.24).fillRoundedRect(x + 2, y + 1, Math.max(h, w * f) - 4, h * 0.3, r / 2);
    }
  }
}
