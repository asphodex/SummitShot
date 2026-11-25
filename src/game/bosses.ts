import Phaser from 'phaser';
import * as C from './constants';
import { TUNING } from './tuning';
import { angleTo, distTo, moveAt, type BossState, type Enemy, type EnemyWorld, type StunReason } from './enemies';
import type { BossPattern, EnemyKind } from './season';

/** Кто вылупляется из яйца скорпиона и сколько. */
const HATCH_KIND: EnemyKind = 'bomber';
const HATCH_COUNT = 2;

/**
 * ИИ боссов. Общий цикл: босс в обороне (получает часть урона) и атакует паттернами;
 * после серии атак или неудачного тарана он оглушён — это окно, когда его надо бить.
 */

/** Множитель HP босса из config.jsonc (секция bosses.<босс>.hpMul) по биому. */
export function bossHpMul(biomeId: string): number {
  const b = TUNING.bosses;
  const section = { shore: b.crab, tropics: b.sundew, alpine: b.yak, mesa: b.scorpion, caldera: b.lava }[biomeId];
  return section?.hpMul ?? 1;
}

export function isBossStunned(e: Enemy): boolean {
  return !!e.boss && e.boss.stun > 0;
}

/** Краб: стрела, прилетевшая спереди, отскакивает от панциря (кроме оглушения). */
export function bossDeflects(e: Enemy, fromX: number, fromY: number): boolean {
  const b = e.boss;
  if (!b || b.id !== 'shore' || b.stun > 0) return false;
  const a = Math.atan2(fromY - e.y, fromX - e.x);
  return Math.abs(Phaser.Math.Angle.Wrap(a - b.facing)) < TUNING.bosses.crab.shellArc;
}

/** Множитель урона по боссу: в обороне меньше, оглушённому — больше. */
export function bossDamageMul(e: Enemy): number {
  if (!e.boss) return 1;
  return e.boss.stun > 0 ? TUNING.bosses.stunDamageMul : TUNING.bosses.guardDamageMul;
}

export function stunBoss(e: Enemy, w: EnemyWorld, time: number, reason: StunReason): void {
  const b = e.boss;
  if (!b) return;
  b.pattern = null;
  b.attacks = 0;
  b.stun = Math.max(b.stun, time);
  b.flipped = reason === 'flip';
  e.state = 'stunned';
  e.vx = 0;
  e.vy = 0;
  e.squash = 0.35;
  w.bossStunned(e, reason);
}

function pickPattern(b: BossState): BossPattern {
  const options = b.patterns.filter((p) => p !== b.lastPattern);
  return options[Math.floor(Math.random() * options.length)] ?? b.patterns[0];
}

export function thinkBoss(e: Enemy, w: EnemyWorld, dt: number): void {
  const b = e.boss;
  if (!b) return;

  if (!b.phase2 && e.hp < e.maxHp * C.BOSS_PHASE2_AT) {
    b.phase2 = true;
    e.flash = 0.4;
    w.roar();
    w.shake(0.02, 500);
    // Рёв яка поднимает лёд: разбитые колонны вырастают снова.
    if (b.id === 'alpine') w.regrowPillars();
    if (b.id === 'caldera') w.startLavaFlood();
  }

  if (b.stun > 0) {
    b.stun -= dt;
    e.vx = 0;
    e.vy = 0;
    if (b.stun <= 0) {
      e.state = 'idle';
      b.flipped = false;
      b.cooldown = 0.5;
    }
    return;
  }

  updateFacing(e, b, w, dt);
  if (b.pattern !== 'charge' && b.pattern !== 'burrow') hover(e, w);

  if (!b.pattern) {
    b.cooldown -= dt;
    if (b.cooldown > 0) return;
    b.pattern = pickPattern(b);
    b.lastPattern = b.pattern;
    b.step = 0;
    b.stepTimer = b.pattern === 'charge' ? 0.7 : 0.3;
    if (b.pattern === 'charge') e.state = 'windup';
    e.squash = -0.15;
    return;
  }

  // Таран в стену арены: босс сам себя оглушает. Краб, врезавшись в камень, переворачивается.
  if (b.pattern === 'charge' && e.state === 'charge' && e.bumped) {
    w.shake(0.015, 220);
    if (b.id === 'alpine' && w.breakPillar(e.x, e.y, e.radius + 14)) {
      stunBoss(e, w, TUNING.bosses.yak.pillarStun, 'pillar');
      return;
    }
    const flip = b.id === 'shore' && w.rockNear(e.x, e.y, e.radius + 12);
    stunBoss(e, w, flip ? TUNING.bosses.crab.flipStun : TUNING.bosses.wallStun, flip ? 'flip' : 'wall');
    return;
  }

  b.stepTimer -= dt;
  if (b.stepTimer > 0) {
    if (b.pattern === 'charge' && e.state === 'windup') {
      e.squash = Math.sin(e.wobble * 50) * 0.06;
    }
    // Под землёй скорпион ползёт за героем.
    if (b.pattern === 'burrow' && e.state === 'under') moveAt(e, angleTo(e, w), TUNING.bosses.scorpion.burrowSpeed);
    return;
  }
  runPatternStep(e, b, w);
}

/** Краб медленно поворачивается панцирем к герою — его можно обойти. На таране смотрит по ходу. */
function updateFacing(e: Enemy, b: BossState, w: EnemyWorld, dt: number): void {
  if (b.id !== 'shore') return;
  if (e.state === 'charge') {
    b.facing = Math.atan2(e.vy, e.vx);
    return;
  }
  const diff = Phaser.Math.Angle.Wrap(angleTo(e, w) - b.facing);
  const max = TUNING.bosses.crab.turnSpeed[b.phase2 ? 1 : 0] * dt;
  b.facing += Phaser.Math.Clamp(diff, -max, max);
}

function hover(e: Enemy, w: EnemyWorld): void {
  // Росянка укоренилась — не двигается, только покачивается.
  if (e.boss?.id === 'tropics') {
    e.vx = 0;
    e.vy = 0;
    return;
  }
  const targetX = Phaser.Math.Clamp(w.playerX, w.minX + 90, w.maxX - 90);
  const targetY = w.arenaTop + 300 + Math.sin(e.wobble * 1.3) * 26;
  e.vx = Phaser.Math.Clamp((targetX - e.x) * 1.2, -e.speed, e.speed);
  e.vy = Phaser.Math.Clamp((targetY - e.y) * 1.2, -e.speed, e.speed);
}

/** Атака закончилась. После BOSS_ATTACKS_PER_REST атак подряд босс выдыхается. */
function endPattern(e: Enemy, b: BossState, w: EnemyWorld): void {
  b.pattern = null;
  b.cooldown = b.phase2 ? 0.75 : 1.25;
  b.attacks += 1;
  if (b.attacks >= TUNING.bosses.attacksPerRest) stunBoss(e, w, TUNING.bosses.restTime, 'rest');
}

function runPatternStep(e: Enemy, b: BossState, w: EnemyWorld): void {
  const p2 = b.phase2;
  const aim = angleTo(e, w);
  b.step += 1;

  switch (b.pattern) {
    case 'burst': {
      const n = p2 ? 22 : 16;
      const off = b.step % 2 ? 0 : Math.PI / n;
      for (let i = 0; i < n; i++) w.fireShot(e.x, e.y, off + (i / n) * Math.PI * 2, 175, false);
      e.squash = 0.3;
      w.shake(0.006, 120);
      b.stepTimer = 0.5;
      if (b.step >= (p2 ? 3 : 2)) endPattern(e, b, w);
      return;
    }
    case 'fan': {
      for (let i = -2; i <= 2; i++) w.fireShot(e.x, e.y, aim + i * 0.17, 270, false);
      e.squash = 0.2;
      b.stepTimer = 0.33;
      if (b.step >= (p2 ? 4 : 3)) endPattern(e, b, w);
      return;
    }
    case 'spiral': {
      const arms = p2 ? 3 : 2;
      b.spin += 0.33;
      for (let i = 0; i < arms; i++) w.fireShot(e.x, e.y, b.spin + (i / arms) * Math.PI * 2, 170, false);
      b.stepTimer = 0.085;
      if (b.step >= 28) endPattern(e, b, w);
      return;
    }
    case 'sweep': {
      // Стена высоких снарядов — от неё спасает только присед или перекат.
      for (let x = w.minX + 10; x <= w.maxX - 10; x += 38) {
        w.fireShot(x, e.y + 40, Math.PI / 2, 210, true);
      }
      e.squash = 0.35;
      w.shake(0.008, 150);
      b.stepTimer = 0.9;
      if (b.step >= (p2 ? 2 : 1)) endPattern(e, b, w);
      return;
    }
    case 'meteor': {
      const n = p2 ? 6 : 4;
      w.spawnBlast(w.playerX, w.playerY, 62, 1.1);
      for (let i = 1; i < n; i++) {
        w.spawnBlast(
          Phaser.Math.Clamp(w.playerX + (Math.random() - 0.5) * 360, w.minX + 40, w.maxX - 40),
          Phaser.Math.Clamp(w.playerY + (Math.random() - 0.5) * 260, w.arenaTop + 240, w.arenaBottom - 40),
          62,
          1.1 + i * 0.12,
        );
      }
      e.squash = 0.3;
      b.stepTimer = 1.4;
      endPattern(e, b, w);
      return;
    }
    case 'summon': {
      if (w.countMinions() < 6) {
        const n = p2 ? 3 : 2;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + Math.random();
          w.spawnMinion(b.minion, e.x + Math.cos(a) * 80, e.y + 40 + Math.sin(a) * 50);
        }
      }
      e.squash = 0.3;
      endPattern(e, b, w);
      return;
    }
    case 'charge': {
      runCharge(e, b, w);
      return;
    }
    case 'burrow': {
      runBurrow(e, b, w);
      return;
    }
    case 'eggs': {
      layEggs(e, b, w);
      e.squash = 0.35;
      b.stepTimer = 0.5;
      endPattern(e, b, w);
      return;
    }
    case 'bloom': {
      bloom(e, b, w);
      e.squash = 0.35;
      b.stepTimer = 0.6;
      endPattern(e, b, w);
      return;
    }
    default:
      endPattern(e, b, w);
  }
}

function runCharge(e: Enemy, b: BossState, w: EnemyWorld): void {
  const charges = b.phase2 ? 3 : 2;
  if (e.state !== 'charge') {
    e.state = 'charge';
    moveAt(e, angleTo(e, w), b.phase2 ? 600 : 520);
    b.stepTimer = 0.9;
    return;
  }
  e.state = 'windup';
  e.vx = 0;
  e.vy = 0;
  w.shake(0.012, 180);
  if (b.step >= charges * 2) {
    e.state = 'idle';
    endPattern(e, b, w);
    return;
  }
  b.stepTimer = 0.55;
}

// --- Хищная росянка: бутоны -----------------------------------------------------------

/** Росянка выращивает бутоны по арене — подальше от себя и от камней. */
function bloom(e: Enemy, b: BossState, w: EnemyWorld): void {
  const room = TUNING.bosses.sundew.maxBuds - w.countKind('bud');
  const n = Math.min(room, TUNING.bosses.sundew.buds[b.phase2 ? 1 : 0]);
  for (let i = 0; i < n; i++) {
    for (let attempt = 0; attempt < 12; attempt++) {
      const x = Phaser.Math.Between(w.minX + 80, w.maxX - 80);
      const y = Phaser.Math.Between(w.arenaTop + 260, w.arenaBottom - 90);
      if (Math.hypot(x - e.x, y - e.y) < 170 || w.rockNear(x, y, 40)) continue;
      w.spawnMinion('bud', x, y);
      break;
    }
  }
}

/** Бутон стоит на месте и лечит росянку; во второй фазе ещё и стреляет. */
export function thinkBud(e: Enemy, w: EnemyWorld, dt: number): void {
  e.vx = 0;
  e.vy = 0;
  if (e.timer <= 0) {
    e.timer = 1;
    e.squash = 0.18;
    w.healBoss(TUNING.bosses.sundew.budHeal, e);
  }
  if (!w.bossEnraged()) return;
  e.aim = Math.min(e.aim, TUNING.bosses.sundew.budShotInterval) - dt;
  if (e.aim <= 0 && distTo(e, w) < 520) {
    e.aim = TUNING.bosses.sundew.budShotInterval;
    w.fireShot(e.x, e.y - 20, angleTo(e, w), 180, false);
  }
}

// --- Скорпион-матриарх: подкоп и яйца --------------------------------------------------

/**
 * Подкоп: зарывается → ползёт за героем → останавливается, под ним круг-предупреждение →
 * выныривает с ударом. Во второй фазе ныряет дважды. Потом застревает в песке (окно для урона).
 */
function runBurrow(e: Enemy, b: BossState, w: EnemyWorld): void {
  const phase = (b.step - 1) % 3;
  if (phase === 0) {
    e.state = 'under';
    e.squash = 0.4;
    b.stepTimer = TUNING.bosses.scorpion.burrowTime[b.phase2 ? 1 : 0];
    return;
  }
  if (phase === 1) {
    e.state = 'rising';
    e.vx = 0;
    e.vy = 0;
    w.spawnBlast(e.x, e.y, TUNING.bosses.scorpion.emergeRadius, TUNING.bosses.scorpion.emergeDelay);
    b.stepTimer = TUNING.bosses.scorpion.emergeDelay;
    return;
  }
  e.state = 'idle';
  e.squash = 0.5;
  w.shake(0.015, 200);
  if (b.phase2 && b.step < 6) {
    b.stepTimer = 0.35;
    return;
  }
  stunBoss(e, w, TUNING.bosses.scorpion.stuckStun, 'stuck');
}

/** Яйца разлетаются вокруг скорпиона. */
function layEggs(e: Enemy, b: BossState, w: EnemyWorld): void {
  const room = TUNING.bosses.scorpion.maxEggs - w.countKind('egg');
  const n = Math.min(room, TUNING.bosses.scorpion.eggs[b.phase2 ? 1 : 0]);
  for (let i = 0; i < n; i++) {
    for (let attempt = 0; attempt < 10; attempt++) {
      const a = Math.random() * Math.PI * 2;
      const d = 110 + Math.random() * 70;
      const x = Phaser.Math.Clamp(e.x + Math.cos(a) * d, w.minX + 40, w.maxX - 40);
      const y = Phaser.Math.Clamp(e.y + Math.sin(a) * d, w.arenaTop + 240, w.arenaBottom - 60);
      if (w.rockNear(x, y, 30)) continue;
      w.spawnMinion('egg', x, y);
      break;
    }
  }
}

/** Яйцо лежит и вылупляется через SCORP_EGG_HATCH секунд; перед этим мигает красным. */
export function thinkEgg(e: Enemy, w: EnemyWorld): void {
  e.vx = 0;
  e.vy = 0;
  if (e.state === 'idle') {
    e.state = 'egg';
    e.timer = TUNING.bosses.scorpion.eggHatch;
  }
  if (e.timer < 1.2) {
    e.state = 'windup';
    e.squash = Math.sin(e.wobble * 40) * 0.12;
  }
  if (e.timer <= 0) w.hatchEgg(e, HATCH_KIND, HATCH_COUNT);
}
