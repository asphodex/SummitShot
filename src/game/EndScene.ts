import Phaser from 'phaser';
import { abilityIcon } from './abilityIcons';
import { DEPTH, FONT, GAME_HEIGHT, GAME_TITLE, GAME_WIDTH, LEVELS_PER_SEASON } from './constants';

import type { EnemyKind } from './season';
import { getSeason } from './season';
import { sfx } from './sfx';
import { createCommonTextures, makeTexture } from './textures';
import { ABILITIES, UPGRADES, newRun, type RunState } from './upgrades';
import { setupView, viewHeight, viewWidth } from './view';

const ENEMY_NAMES: Record<EnemyKind, string> = {
  crab: 'Краб', spitter: 'Плевун', bat: 'Летучая мышь', turtle: 'Черепаха', charger: 'Горный козёл',
  mole: 'Крот', shooter: 'Скорпион', bomber: 'Жук-бомба', blob: 'Лава-слизень', turret: 'Тотем',
  gnat: 'Мошкара', healer: 'Шаман', sniper: 'Снайпер', dummy: 'Мишень', bud: 'Бутон росянки', egg: 'Яйцо скорпиона',
};

const TABS = ['Итоги', 'Враги', 'Усиления'];
const PANEL_TOP = 202;
const PANEL_H = 330;
const PANEL_W = 864;

type Fixed = Phaser.GameObjects.GameObject & Phaser.GameObjects.Components.Visible;

/**
 * Финальный экран после спасения на вертолёте: подробная статистика забега
 * по вкладкам и кнопка "Поделиться" (скриншот).
 */
export class EndScene extends Phaser.Scene {
  private run!: RunState;
  private tab = 0;
  private content: Phaser.GameObjects.GameObject[] = [];
  private tabButtons: Phaser.GameObjects.Text[] = [];
  private uiButtons: Phaser.GameObjects.Container[] = [];
  private tabHighlight!: Phaser.GameObjects.Graphics;

  private get top(): number {
    return PANEL_TOP + (viewHeight(this) - GAME_HEIGHT) / 2;
  }

  constructor() {
    super('EndScene');
  }

  init(data: { run: RunState; tab?: number }): void {
    this.run = data.run;
    this.tab = data.tab ?? 0;
    this.content = [];
    this.tabButtons = [];
    this.uiButtons = [];
  }

  create(): void {
    setupView(this);

    // Окно изменило размер — пересобираем экран под новые пропорции.
    const onResize = () => this.scene.restart({ run: this.run, tab: this.tab });
    this.scale.once(Phaser.Scale.Events.RESIZE, onResize);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.scale.off(Phaser.Scale.Events.RESIZE, onResize));
    createCommonTextures(this);
    this.createBackdrop();
    this.cameras.main.fadeIn(900, 255, 246, 225);

    const cx = viewWidth(this) / 2;
    const top = this.top;
    const season = getSeason(this.run.season);
    const title = this.add.text(cx, top - 125, 'Вершина покорена!', {
      fontFamily: FONT, fontSize: '50px', fontStyle: 'bold', color: '#fff6dc', stroke: '#102c39', strokeThickness: 9,
      shadow: { offsetY: 4, color: '#102c39', stroke: true, fill: true },
    }).setOrigin(0.5).setScale(0.8).setDepth(DEPTH.hud);
    this.tweens.add({ targets: title, scale: 1, duration: 700, ease: 'Back.Out' });
    this.add.text(cx, top - 81, `Сезон «${season.name}»  ·  Пройдено ${LEVELS_PER_SEASON} из ${LEVELS_PER_SEASON} уровней`, {
      fontFamily: FONT, fontSize: '21px', fontStyle: 'bold', color: '#ffde8a', stroke: '#102c39', strokeThickness: 5,
    }).setOrigin(0.5).setDepth(DEPTH.hud);

    const card = this.add.graphics().setDepth(DEPTH.world);
    const left = cx - PANEL_W / 2;
    card.fillStyle(0x081f2b).fillRoundedRect(left - 4, top - 59, PANEL_W + 8, PANEL_H + 70, 24);
    card.fillStyle(0x123343).fillRoundedRect(left, top - 55, PANEL_W, PANEL_H + 55, 20);
    card.lineStyle(3, 0xffce60).strokeRoundedRect(left, top - 55, PANEL_W, PANEL_H + 55, 20);
    card.lineStyle(2, 0x416473).lineBetween(left + 15, top, left + PANEL_W - 15, top);
    this.tabHighlight = this.add.graphics().setDepth(DEPTH.world + 1);
    const tabWidth = PANEL_W / TABS.length;
    this.tabHighlight.fillStyle(0xffce60).fillRoundedRect(-tabWidth / 2 + 9, -21, tabWidth - 18, 42, 13);
    TABS.forEach((name, i) => {
      const t = this.add.text(cx + (i - 1) * tabWidth, top - 27, name, {
        fontFamily: FONT, fontSize: '23px', fontStyle: 'bold', align: 'center',
        fixedWidth: tabWidth - 8, fixedHeight: 50, padding: { top: 10 },
      }).setOrigin(0.5).setDepth(DEPTH.hud).setInteractive({ useHandCursor: true });
      t.on('pointerdown', () => this.showTab(i));
      this.tabButtons.push(t);
    });
    this.uiButtons = [
      this.button(cx - 300, 'Поделиться', false, () => this.share()),
      this.button(cx, 'Новый сезон', true, () => this.scene.start('GameScene', { run: newRun(this.run.season + 1) })),
      this.button(cx + 300, 'В меню', false, () => this.scene.start('MenuScene')),
    ];
    this.add.text(16, viewHeight(this) - 22, GAME_TITLE, {
      fontFamily: FONT, fontSize: '14px', fontStyle: 'bold', color: '#ffffff', stroke: '#1a1020', strokeThickness: 3,
    }).setDepth(DEPTH.hud).setAlpha(0.8);

    this.input.keyboard?.on('keydown', (e: KeyboardEvent) => {
      const n = Number(e.key);
      if (n >= 1 && n <= TABS.length) this.showTab(n - 1);
      if (e.code === 'ArrowLeft') this.showTab((this.tab + TABS.length - 1) % TABS.length);
      if (e.code === 'ArrowRight') this.showTab((this.tab + 1) % TABS.length);
    });
    this.showTab(this.tab);
  }

  // --- Фон: рассвет над вулканом и улетающий вертолёт ----------------------------------

  private createBackdrop(): void {
    makeTexture(this, 'end-sky', GAME_WIDTH, GAME_HEIGHT, (ctx) => {
      {
        const g = ctx.createLinearGradient(0, 0, 0, GAME_HEIGHT);
        g.addColorStop(0, '#2a2a6a');
        g.addColorStop(0.45, '#c86a8a');
        g.addColorStop(0.75, '#ffb070');
        g.addColorStop(1, '#ffe0a0');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
        // Солнце и дальний хребет по краям карточки.
        const sun = ctx.createRadialGradient(65, 406, 21, 65, 406, 94);
        sun.addColorStop(0, '#fff3bb');
        sun.addColorStop(0.02, '#ffdc8980');
        sun.addColorStop(1, '#ffdc8900');
        ctx.fillStyle = sun;
        ctx.fillRect(0, 310, 165, 190);
        ctx.fillStyle = '#ad6177';
        ctx.beginPath();
        ctx.moveTo(0, 384);
        for (let x = 0; x <= GAME_WIDTH; x += 48) ctx.lineTo(x, 411 + 31 * Math.sin(x / 47) - 13 * Math.cos(x / 16));
        ctx.lineTo(GAME_WIDTH, GAME_HEIGHT);
        ctx.lineTo(0, GAME_HEIGHT);
        ctx.fill();
        // Дальние горы и вулкан.
        ctx.fillStyle = '#7a4a6a';
        ctx.beginPath();
        ctx.moveTo(0, 520);
        for (let x = 0; x <= GAME_WIDTH; x += 80) ctx.lineTo(x, 470 + Math.sin(x * 0.02) * 40);
        ctx.lineTo(GAME_WIDTH, GAME_HEIGHT);
        ctx.lineTo(0, GAME_HEIGHT);
        ctx.fill();
        ctx.fillStyle = '#3a2438';
        ctx.beginPath();
        ctx.moveTo(180, GAME_HEIGHT);
        ctx.lineTo(420, 420);
        ctx.lineTo(540, 420);
        ctx.lineTo(800, GAME_HEIGHT);
        ctx.fill();
        ctx.fillStyle = '#ff6a2b';
        ctx.fillRect(420, 416, 120, 6);
      }
    });
    this.add.image(0, 0, 'end-sky').setOrigin(0).setDisplaySize(viewWidth(this), viewHeight(this));

    // Небо растянуто на экран — дым ставим над жерлом с тем же масштабом.
    const sx = viewWidth(this) / GAME_WIDTH;
    const sy = viewHeight(this) / GAME_HEIGHT;
    const smoke = this.add.particles(0, 0, 'soft', {
      x: { min: 440 * sx, max: 520 * sx }, y: 412 * sy, lifespan: 5000, speedY: { min: -40, max: -20 }, speedX: { min: -5, max: 15 },
      scale: { start: 1, end: 4 }, alpha: { start: 0.35, end: 0 }, tint: 0x5a3a4a, frequency: 260,
    });
    smoke.setDepth(1);

    for (let i = 0; i < 5; i++) {
      const cloud = this.add.image(Phaser.Math.Between(0, viewWidth(this)), Phaser.Math.Between(150, 380), 'soft')
        .setScale(Phaser.Math.FloatBetween(4, 7), Phaser.Math.FloatBetween(1.2, 2)).setAlpha(0.35).setDepth(2);
      this.tweens.add({ targets: cloud, x: cloud.x + 200, duration: 20000 + i * 3000, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
    }

    // Вертолёт с героем улетает к горизонту.
    const body = this.add.image(0, 0, 'heli');
    const rotor = this.add.image(0, 0, 'rotor').setAlpha(0.8);
    // В профиль диск винта виден под острым углом. Втулка движется вместе с корпусом.
    const hub = this.add.container(-29, -39, [rotor]).setScale(1, 0.14);
    const heli = this.add.container(viewWidth(this) + 70, this.top - 165, [body, hub]).setScale(0.42).setDepth(3);
    this.tweens.add({ targets: heli, x: -70, y: this.top - 179, duration: 16000, repeat: -1 });
    const spin = (_t: number, delta: number) => { rotor.rotation += delta * 0.03; };
    this.events.on(Phaser.Scenes.Events.UPDATE, spin);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.events.off(Phaser.Scenes.Events.UPDATE, spin));
  }

  private button(x: number, label: string, primary: boolean, onClick: () => void): Phaser.GameObjects.Container {
    const w = primary ? 300 : 260;
    const plate = this.add.graphics();
    plate.fillStyle(0x102535).fillRoundedRect(-w / 2 - 3, -33, w + 6, 70, 17);
    plate.fillStyle(primary ? 0xd78033 : 0x173344).fillRoundedRect(-w / 2, -30, w, 64, 14);
    plate.fillStyle(primary ? 0xffcf60 : 0x285365).fillRoundedRect(-w / 2, -30, w, 58, 14);
    plate.lineStyle(2, primary ? 0xffedac : 0x679092).strokeRoundedRect(-w / 2 + 2, -28, w - 4, 54, 12);
    const text = this.add.text(0, -2, label, {
      fontFamily: FONT, fontSize: '24px', fontStyle: 'bold', color: primary ? '#342733' : '#fff3d4',
    }).setOrigin(0.5);
    const b = this.add.container(x, this.top + PANEL_H + 53, [plate, text])
      .setSize(w, 64).setDepth(DEPTH.hud).setInteractive({ useHandCursor: true });
    b.on('pointerover', () => { b.setScale(1.06); sfx.select(); });
    b.on('pointerout', () => b.setScale(1));
    b.on('pointerdown', () => { sfx.pick(); onClick(); });
    return b;
  }

  // --- Вкладки ---------------------------------------------------------------------

  private showTab(index: number): void {
    this.tab = index;
    this.content.forEach((o) => o.destroy());
    this.content = [];
    const active = this.tabButtons[index];
    this.tabHighlight.setPosition(active.x, active.y);
    this.tabButtons.forEach((t, i) => t.setColor(i === index ? '#342733' : '#fff3d4'));
    if (index === 0) this.drawSummary();
    if (index === 1) this.drawEnemies();
    if (index === 2) this.drawBuild();
  }

  private text(x: number, y: number, value: string, size: number, color = '#ffffff', originX = 0): Phaser.GameObjects.Text {
    const t = this.add.text(x, y, value, {
      fontFamily: FONT, fontSize: `${size}px`, fontStyle: 'bold', color,
    }).setOrigin(originX, 0).setDepth(DEPTH.hud);
    this.content.push(t);
    return t;
  }

  private keep<O extends Fixed>(o: O): O {
    this.content.push(o);
    return o;
  }

  private drawSummary(): void {
    const s = this.run.stats;
    const accuracy = s.arrows > 0 ? Math.round((s.hits / s.arrows) * 100) : 0;
    const cx = viewWidth(this) / 2;
    const left = cx - PANEL_W / 2;
    const top = this.top;
    const bg = this.keep(this.add.graphics().setDepth(DEPTH.world + 1));
    bg.fillStyle(0xfff3d9).fillRect(left + 2, top, PANEL_W - 4, 202);
    const tiles = [
      ['Счёт', Math.round(this.run.score).toLocaleString('ru-RU')],
      ['Время', formatTime(s.time)],
      ['Врагов побеждено', String(this.run.kills)],
      ['Точность', `${accuracy}%`],
      ['Лучшая серия', String(s.bestCombo ?? 0)],
      ['Нанесено урона', formatNumber(s.damageDealt)],
      ['Получено урона', formatNumber(s.damageTaken)],
      ['Перекаты', String(s.rolls)],
      ['Уклонения', String(s.dodges)],
      ['Возрождения', String(s.deaths ?? 0)],
    ];
    const w = PANEL_W / 5;
    bg.lineStyle(2, 0xe7d7b6).lineBetween(left + 18, top + 101, left + PANEL_W - 18, top + 101);
    tiles.forEach(([label, value], i) => {
      const x = left + w * (i % 5 + 0.5);
      const y = top + Math.floor(i / 5) * 101;
      if (i % 5) bg.lineBetween(x - w / 2, y + 18, x - w / 2, y + 83);
      const number = this.text(x, y + 12, value, 35, i === 0 ? '#b44a22' : '#123343', 0.5);
      number.setScale(Math.min(1, (w - 14) / number.width));
      const caption = this.text(x, y + 60, label, 17, '#385963', 0.5);
      caption.setScale(Math.min(1, (w - 10) / caption.width));
    });

    const biomes = getSeason(this.run.season).biomes;
    this.text(cx, top + 214, 'Время боя с боссами', 20, '#ffda80', 0.5);
    biomes.forEach(({ boss }, i) => {
      const x = left + w * (i + 0.5);
      const name = this.text(x, top + 250, boss.name, 16, '#d6e8ed', 0.5);
      name.setScale(Math.min(1, (w - 10) / name.width));
      const time = s.bossTimes[i];
      this.text(x, top + 277, time == null ? '—' : formatTime(time), 25, '#fff3d4', 0.5);
    });
  }

  private drawEnemies(): void {
    const kills = Object.entries(this.run.stats.killsByKind)
      .filter(([kind]) => kind !== 'boss')
      .sort((a, b) => b[1] - a[1]) as [EnemyKind, number][];
    if (kills.length === 0) {
      this.text(viewWidth(this) / 2, this.top + 140, 'Никого не победил — пацифист!', 20, '#e8dccc', 0.5);
      return;
    }
    const max = kills[0][1];
    const perCol = Math.max(7, Math.ceil(kills.length / 2));
    kills.forEach(([kind, count], i) => {
      const col = Math.floor(i / perCol);
      const x = viewWidth(this) / 2 - PANEL_W / 2 + 30 + col * (PANEL_W / 2);
      const y = this.top + 18 + (i % perCol) * (300 / perCol);
      if (this.textures.exists(kind)) this.keep(this.add.image(x + 16, y + 10, kind).setScale(0.55).setDepth(DEPTH.hud));
      this.text(x + 44, y, ENEMY_NAMES[kind] ?? kind, 16);
      const barW = 140 * (count / max);
      const bar = this.keep(this.add.rectangle(x + 190, y + 10, barW, 12, 0xffd23f).setOrigin(0, 0.5).setDepth(DEPTH.hud));
      bar.setScale(0, 1);
      this.tweens.add({ targets: bar, scaleX: 1, duration: 500, delay: i * 40, ease: 'Quad.Out' });
      this.text(x + 365, y, `${count}`, 17, '#fff3c4', 1);
    });
  }

  private drawBuild(): void {
    const counts = new Map<string, number>();
    for (const id of this.run.upgrades) counts.set(id, (counts.get(id) ?? 0) + 1);
    this.text(viewWidth(this) / 2 - PANEL_W / 2 + 30, this.top + 18, `Усиления (${this.run.upgrades.length})`, 18, '#ffd8a0');
    let i = 0;
    for (const u of UPGRADES) {
      const n = counts.get(u.id);
      if (!n) continue;
      const x = viewWidth(this) / 2 - PANEL_W / 2 + 30 + (i % 2) * 190;
      const y = this.top + 52 + Math.floor(i / 2) * 32;
      this.keep(this.add.image(x + 13, y + 10, abilityIcon(this, u)).setDisplaySize(26, 26).setDepth(DEPTH.hud));
      const name = this.text(x + 29, y, `${u.title}${n > 1 ? ` ×${n}` : ''}`, 15, `#${u.color.toString(16).padStart(6, '0')}`);
      name.setScale(Math.min(1, 158 / name.width));
      i++;
    }

    const ax = viewWidth(this) / 2 + 30;
    this.text(ax, this.top + 18, `Способности (${this.run.abilities.length})`, 18, '#ffd8a0');
    this.run.abilities.forEach((id, j) => {
      const a = ABILITIES.find((x) => x.id === id);
      if (!a) return;
      const y = this.top + 50 + j * 69;
      this.keep(this.add.image(ax + 23, y + 26, abilityIcon(this, a)).setDisplaySize(46, 46).setDepth(DEPTH.hud));
      this.text(ax + 52, y, a.title, 16, `#${a.color.toString(16).padStart(6, '0')}`);
      this.text(ax + 52, y + 22, `${a.trigger} — ${a.desc.charAt(0).toLowerCase()}${a.desc.slice(1)}`, 13, '#e8dccc')
        .setWordWrapWidth(310);
    });
  }

  // --- Поделиться ------------------------------------------------------------------

  private summaryText(): string {
    const s = this.run.stats;
    return `Я покорил вершину в ${GAME_TITLE}! ${LEVELS_PER_SEASON} уровней за ${formatTime(s.time)}, `
      + `врагов повержено: ${this.run.kills}, счёт: ${Math.round(this.run.score ?? 0)}.`;
  }

  /** Скриншот без кнопок: системное "Поделиться", а если его нет — скачивание PNG. */
  private share(): void {
    this.uiButtons.forEach((b) => b.setVisible(false));
    this.game.renderer.snapshot((image) => {
      this.uiButtons.forEach((b) => b.setVisible(true));
      if (!(image instanceof HTMLImageElement)) return;
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext('2d')?.drawImage(image, 0, 0);
      canvas.toBlob((blob) => {
        if (blob) void this.shareBlob(blob);
      }, 'image/png');
    });
  }

  private async shareBlob(blob: Blob): Promise<void> {
    const file = new File([blob], 'summit-shot.png', { type: 'image/png' });
    const text = this.summaryText();
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: GAME_TITLE, text });
      } catch {
        // Игрок закрыл окно "Поделиться" — ничего страшного.
      }
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'summit-shot.png';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    try {
      await navigator.clipboard.writeText(text);
      this.toast('Скриншот сохранён, итоги скопированы');
    } catch {
      this.toast('Скриншот сохранён');
    }
  }

  private toast(message: string): void {
    const t = this.add.text(viewWidth(this) / 2, viewHeight(this) - 110, message, {
      fontFamily: FONT, fontSize: '16px', fontStyle: 'bold', color: '#1a1020', backgroundColor: '#9cffd6', padding: { x: 14, y: 6 },
    }).setOrigin(0.5).setDepth(DEPTH.modal).setAlpha(0);
    this.tweens.add({ targets: t, alpha: 1, y: '-=10', duration: 200, yoyo: true, hold: 1800, onComplete: () => t.destroy() });
  }
}

function formatTime(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? `${m}`.padStart(2, '0') : `${m}`;
  return `${h > 0 ? `${h}:` : ''}${mm}:${`${s}`.padStart(2, '0')}`;
}

function formatNumber(n: number): string {
  return Math.round(n).toLocaleString('ru-RU');
}
