/**
 * Все важные игровые параметры собраны здесь, чтобы их было легко крутить.
 */

export const GAME_WIDTH = 960;
export const GAME_HEIGHT = 640;
/** Максимальная детализация холста (x2 = 4x пикселей; выше — тяжело для слабых видеокарт). */
export const MAX_RENDER_SCALE = 2;

// --- Мир и уровни ---------------------------------------------------------

/** Ширина скал по краям коридора. */
export const SIDE_WALL = 70;
/** Сколько скал дорисовывать за краями поля — для широких экранов (до ~21:9). */
export const SIDE_EXTRA = 600;
/** Шаг рядов дальних скал за краями поля. */
export const OUTER_CLIFF_STEP = 110;
export const LEVELS_PER_SEASON = 20;
export const BOSS_EVERY = 4;
export const LEVEL_MIN_LENGTH = 1800;
export const LEVEL_MAX_LENGTH = 3200;
export const BOSS_LEVEL_LENGTH = 1700;
/** Высота арены босса (равна экрану — камера на арене замирает). */
export const BOSS_ARENA_HEIGHT = GAME_HEIGHT;
/** Пустая зона у старта и у выхода, где нет врагов и препятствий. */
export const SAFE_START = 460;
export const SAFE_EXIT = 380;
/** Y-координата флага-выхода (верх уровня). */
export const EXIT_Y = 150;
/** На какой доле высоты экрана держится игрок, пока камера едет вверх. */
export const CAMERA_ANCHOR = 0.62;
/** Враг просыпается, когда заходит на экран глубже чем на столько пикселей. */
export const WAKE_INSET = 30;
/** Первые секунды уровня враги не просыпаются — время оглядеться. */
export const START_GRACE = 1.6;

// --- Игрок ------------------------------------------------------------------

export const PLAYER_RADIUS = 13;
export const PLAYER_BASE_SPEED = 235;
export const PLAYER_ACCEL = 14;
export const PLAYER_BASE_HP = 100;
export const PLAYER_BASE_STAMINA = 100;
export const CROUCH_SPEED_MUL = 0.45;
export const CROUCH_RADIUS_MUL = 0.7;
export const STAMINA_REGEN = 30;
export const STAMINA_REGEN_CROUCH = 62;
export const STAMINA_REGEN_DELAY = 0.45;
export const ROLL_COST = 32;
export const ROLL_SPEED = 660;
export const ROLL_DURATION = 0.27;
export const HURT_INVULNERABILITY = 0.75;
export const POOL_SLOW_MUL = 0.55;
export const LAVA_DPS = 22;

// --- Лук --------------------------------------------------------------------

export const FIRE_INTERVAL = 0.4;
export const ARROW_SPEED = 800;
export const ARROW_DAMAGE = 10;
export const ARROW_LIFETIME = 0.8;
export const ARROW_RADIUS = 7;
/** Пауза между стрелами в очереди (апгрейд "1 → 3 стрелы"). */
export const BURST_DELAY = 0.075;
export const MAX_BURST = 3;
/** Угол веера \|/ в радианах. */
export const SPREAD_ANGLE = 0.26;
export const RING_ARROWS = 8;
/** Кольцо стрел выпускается раз в N залпов. */
export const RING_EVERY_VOLLEYS = 3;
export const RING_DAMAGE_MUL = 0.6;
export const AUTO_AIM_RANGE = 560;
/** Насколько лук вынесен от героя и как быстро доворачивается к цели. */
export const BOW_DISTANCE = 28;
/** Лук держится на уровне груди скаута (пикселей над ногами). */
export const BOW_CHEST_HEIGHT = 24;
export const BOW_TURN_SPEED = 22;
/** На сколько пикселей лук отскакивает назад при выстреле. */
export const BOW_KICK_BACK = 9;
/** Сколько секунд после выстрела стрела выглядит вытянутой (эффект скорости). */
export const ARROW_STRETCH_TIME = 0.12;
/**
 * С какого уровня можно получить 2-ю и 3-ю стрелу очереди, веер и стрелы по кругу.
 * По умолчанию; перекрываются public/config.jsonc (секция progression).
 */
export const BURST_UNLOCK_LEVELS = [2, 5];
export const SPREAD_UNLOCK_LEVEL = 4;
export const RING_UNLOCK_LEVEL = 7;

// --- Активная броня и пассивки ------------------------------------------------

export const MAX_ORBIT = 4;
export const ORBIT_RADIUS = 46;
export const ORBIT_SPEED = 3.2;
export const ORBIT_DAMAGE = 8;
/**
 * Стрелы-ласточки (усиление "orbit"): носятся от врага к врагу в этом радиусе от героя,
 * разгоняются с ускорением SWALLOW_ACCEL до SWALLOW_MAX_SPEED; инерция даёт виражи и петли.
 * Без врагов возвращаются на орбиту пружиной (жёсткость и затухание).
 */
export const SWALLOW_HUNT_RANGE = 460;
export const SWALLOW_ACCEL = 2300;
export const SWALLOW_MAX_SPEED = 620;
export const SWALLOW_RETURN_K = 38;
export const SWALLOW_RETURN_DAMP = 9;
/** Пауза между ударами одной орбитальной стрелы по одному врагу. */
export const ORBIT_HIT_COOLDOWN = 0.7;
/** Перезарядка щита в секундах по уровню щита (1, 2, 3). */
export const SHIELD_COOLDOWNS = [12, 9, 6];
export const THORNS_DAMAGE = 12;
export const LIGHTNING_INTERVAL = 2.2;
export const LIGHTNING_RANGE = 360;
export const LIGHTNING_DAMAGE = 26;
export const EXPLOSION_RADIUS = 80;
export const EXPLOSION_DAMAGE = 18;
export const FROST_ARROW_SLOW_TIME = 1.2;
export const SECOND_WIND_HEAL = 0.4;
export const ADRENALINE_STAMINA = 15;

// --- Опыт -------------------------------------------------------------------

export const XP_MAGNET_RADIUS = 140;
export const XP_PICKUP_RADIUS = 24;
/**
 * У флага опыт притягивается только с такого расстояния (× магнит), а не со всего уровня:
 * то, что осталось далеко позади, пропадает. Поэтому опыт стоит собирать по пути.
 */
export const XP_EXIT_PULL_RADIUS = 220;
/** Магнит: во сколько раз дальше притягивается опыт. */
export const MAGNET_MUL = 2.2;
/** В среднем одно усиление на столько уровней (если убивать всех). По умолчанию; перекрывается public/config.jsonc. */
export const LEVELS_PER_UPGRADE = 0.7;

// --- Рост силы врагов ---------------------------------------------------------
// HP врагов и боссов — значения по умолчанию; перекрываются public/config.jsonc (секция enemies).

/** HP врагов растёт на столько за каждый пройденный уровень сезона... */
export const ENEMY_HP_PER_LEVEL = 0.21;
/** ...но не быстрее, чем эта доля от роста атакующей силы героя. */
export const ENEMY_HP_TRACKING = 0.6;
/** Каждый новый сезон враги крепче (герой начинает заново). */
export const ENEMY_HP_PER_SEASON = 0.3;
/** Оценка вклада апгрейдов в силу атаки. */
export const SPREAD_POWER = 1.5;
export const RING_POWER = 1.25;

// --- Ощущения -----------------------------------------------------------------

export const HITSTOP_BOSS_KILL = 0.35;
/** Множитель тряски от босса и врагов (атаки, взрывы, появление, смерть босса). 0.1 = на 90% слабее. */
export const BOSS_SHAKE_MUL = 0.1;

// --- Боссы и враги --------------------------------------------------------------

export const BOSS_BASE_HP = 600;
/** Лавовый монстр на вершине вулкана (уровень 20) — крепче обычного босса. */
export const FINAL_BOSS_HP_MUL = 1.6;
/** Дополнительный множитель HP боссов: у первого босса и у последнего (между ними — плавно). */
export const BOSS_HP_BOOST_FIRST = 3;
export const BOSS_HP_BOOST_LAST = 5;
export const BOSS_PHASE2_AT = 0.5;
/**
 * Окно для наказания: обычно босс в обороне и получает только часть урона,
 * а оглушённый — повышенный. Так выгоднее пережить атаку и бить в окно, чем просто затыкивать.
 */
export const BOSS_GUARD_DAMAGE_MUL = 0.6;
export const BOSS_STUN_DAMAGE_MUL = 2;
/** После стольких атак подряд босс выдыхается и оглушён на BOSS_REST_TIME секунд. */
export const BOSS_ATTACKS_PER_REST = 3;
export const BOSS_REST_TIME = 2.2;
/** Таран в стену или камень оглушает босса на столько секунд. */
export const BOSS_WALL_STUN = 1.8;
/** Множитель HP каждого босса поверх общих правил (краб был слишком толстым для первого босса). */
export const CRAB_HP_MUL = 0.67;
/** Краб-отшельник: панцирь спереди отражает стрелы в секторе ±CRAB_SHELL_ARC радиан. */
export const CRAB_SHELL_ARC = 1.15;
/** Как быстро краб разворачивается к герою (радиан в секунду), во второй фазе — быстрее. */
export const CRAB_TURN_SPEED = [0.9, 1.3];
/** Таран в камень переворачивает краба на спину — долгое окно для урона. */
export const CRAB_FLIP_STUN = 3.6;
/** Хищная росянка: сколько бутонов вырастает за раз (1-я / 2-я фаза) и сколько их может быть сразу. */
export const ROSE_BUDS = [3, 4];
export const ROSE_MAX_BUDS = 5;
/** Каждый живой бутон раз в секунду лечит росянку на эту долю её здоровья. */
export const ROSE_BUD_HEAL = 0.006;
/** Во второй фазе бутоны стреляют раз в столько секунд. */
export const ROSE_BUD_SHOT_INTERVAL = 2.4;
/** Все бутоны сбиты — росянка оглушена. */
export const ROSE_BUDS_STUN = 3;
/** Снежный як: разбив тараном ледяную колонну, оглушён на столько секунд. */
export const YAK_PILLAR_STUN = 3;
/** Скорпион-матриарх: сколько секунд ползёт под землёй за героем (1-я / 2-я фаза) и с какой скоростью. */
export const SCORP_BURROW_TIME = [1.8, 1.4];
export const SCORP_BURROW_SPEED = 250;
/** Перед выныриванием — круг-предупреждение: радиус и время до удара. */
export const SCORP_EMERGE_RADIUS = 95;
export const SCORP_EMERGE_DELAY = 0.8;
/** Вынырнув, скорпион застревает в песке на столько секунд. */
export const SCORP_STUCK_STUN = 1.8;
/** Яйца: сколько за раз (1-я / 2-я фаза), сколько всего и через сколько секунд вылупляются. */
export const SCORP_EGGS = [3, 4];
export const SCORP_MAX_EGGS = 6;
export const SCORP_EGG_HATCH = 5;
/** Лавовый монстр, 2-я фаза: арену заливает лава, безопасны только острова. */
export const LAVA_RISE_TIME = 1.6;
export const LAVA_ISLANDS = 4;
/** Раз в столько секунд острова сменяются; старые тонут за LAVA_SINK_TIME. */
export const LAVA_SHIFT_TIME = 6.5;
export const LAVA_SINK_TIME = 1.8;
/** Ожог лавой: доля макс. здоровья за касание (повторяется после паузы неуязвимости). */
export const LAVA_FLOOD_HIT = 0.08;
/** Мастерство: босс побеждён без урона или быстрее стольких секунд — абилка на выбор из 4, а не из 3. */
export const BOSS_FAST_TIME = 50;
export const BOSS_BONUS_CHOICES = 4;
export const ENEMY_SHOT_RADIUS = 9;
export const HIGH_SHOT_HEIGHT = 26;

// --- Способности ----------------------------------------------------------------

export const FROST_ROLL_RADIUS = 130;
export const FROST_SLOW_TIME = 2.5;
export const FROST_SLOW_MUL = 0.35;
export const SHOCK_ROLL_DAMAGE = 30;
export const POISON_DPS = 4;
export const POISON_TIME = 3;
export const VAMPIRE_HEAL = 3;
export const SHELTER_DAMAGE_MUL = 0.5;
export const LIGHT_ROLL_COST_MUL = 0.6;

// --- Смена суток (условия меняются со временем игры) ------------------------------

/**
 * Значения по умолчанию: игра берёт их из public/config.jsonc (секция dayCycle),
 * а эти — если файла нет или значение в нём некорректно.
 */
/** Сколько секунд нужно, чтобы день полностью сменился ночью (и столько же — обратно). */
export const PHASE_DURATION = 60;
/** С какой "темноты" (0..1) начинается закат и ночь. */
export const DUSK_FROM = 1 / 3;
export const NIGHT_FROM = 2 / 3;
/** Множитель силы тёплых и ледяных врагов в каждой фазе: <1 — слабее, >1 — сильнее. */
export const PHASE_STRENGTH = {
  day: { warm: 1, cold: 1 },
  dusk: { warm: 0.8, cold: 1.2 },
  night: { warm: 0.6, cold: 1.4 },
};
/** Файл настроек рядом с index.html — его можно править без пересборки. */
export const CONFIG_URL = './config.jsonc';
/** Цвета, на которые умножается картинка: в разгар заката и глубокой ночью. */
export const SKY_DUSK = 0xffb48a;
export const SKY_NIGHT = 0x5a68b0;
/** Плотность тумана сверху экрана днём (к ночи он редеет). */
export const FOG_ALPHA = 0.4;

export const SAVE_KEY = 'summit-shot-save-v1';
/** Лучший счёт за все забеги. */
export const BEST_SCORE_KEY = 'summit-shot-best-score';
/** Отметка, что обучение пройдено — второй раз его не показываем. */
export const TUTORIAL_KEY = 'summit-shot-tutorial-done';
/** Где хранится раскладка сенсорного управления (позиции и размеры). */
export const TOUCH_LAYOUT_KEY = 'summit-shot-touch-layout';

// --- Уровень-погоня ---------------------------------------------------------------
//
// Снизу поднимается стихия биома (прилив, лавина, лава...). Она идёт по кругу фаз:
// 0 — затишье (ползёт медленно, можно спокойно драться), 1 — предупреждение (гул и
// мигание края), 2 — волна (резкий рывок вверх, нужно бежать). Потом снова затишье.

/** Какой по счёту уровень внутри биома — погоня (0 — первый; при BOSS_EVERY = 4 это уровни 2, 6, 10...). */
export const CHASE_SLOT = 1;
/** Длительность фаз в секундах: затишье (в начале сезона → в конце), предупреждение, волна (начало → конец). */
export const CHASE_CALM_TIME = [6, 4.5];
export const CHASE_WARN_TIME = 1.8;
export const CHASE_SURGE_TIME = [3.5, 4.5];
/** Затишье перед самой первой волной — пока висит баннер уровня. */
export const CHASE_FIRST_CALM = 5;
/** Скорость подъёма стихии (пикселей в секунду). Герой бежит со скоростью PLAYER_BASE_SPEED. */
export const CHASE_CREEP_SPEED = 22;
export const CHASE_WARN_SPEED = 45;
export const CHASE_SURGE_SPEED = [165, 205];
/** Стихия не отстаёт от нижнего края экрана больше чем на столько — убежать навсегда нельзя. */
export const CHASE_MAX_LAG = 90;
/** Удар стихии: доля макс. здоровья и толчок героя вверх. Повторяется, пока герой в ней (с паузой неуязвимости). */
export const CHASE_HIT_FRACTION = 0.12;
/** Награда за волну, которая героя не задела: доля опыта до усиления × серия чистых волн (до CHASE_MAX_STREAK). */
export const CHASE_REWARD_FRACTION = 0.12;
export const CHASE_MAX_STREAK = 3;
/** На уровне-погоне врагов меньше — чтобы бег не превращался в затор. */
export const CHASE_ENEMY_MUL = 0.75;
/** Уровень-погоня длиннее обычного — чтобы волн было больше. */
export const CHASE_LENGTH_MUL = 1.35;
/**
 * Профиль каждой стихии — множители к общим числам погони выше:
 * speedMul — скорость волны, surgeTimeMul — длина волны, calmTimeMul — длина затишья,
 * creepMul — как быстро ползёт в затишье, suction — замедление бега у кромки (1 — нет),
 * debris — сколько комьев в секунду стихия швыряет вперёд во время волны (0 — нет).
 */
export const CHASE_HAZARDS = {
  tide: { speedMul: 1, surgeTimeMul: 1, calmTimeMul: 1, creepMul: 1, suction: 1, debris: 0 },
  flood: { speedMul: 1.2, surgeTimeMul: 1.5, calmTimeMul: 0.75, creepMul: 1.6, suction: 0.7, debris: 0 },
  avalanche: { speedMul: 1.3, surgeTimeMul: 1.4, calmTimeMul: 0.7, creepMul: 1.8, suction: 1, debris: 1.8 },
  sandstorm: { speedMul: 1.15, surgeTimeMul: 1.2, calmTimeMul: 0.85, creepMul: 1.3, suction: 0.85, debris: 0.8 },
  lava: { speedMul: 1.2, surgeTimeMul: 1.3, calmTimeMul: 0.8, creepMul: 1.5, suction: 1, debris: 1.2 },
};
/** На каком расстоянии над кромкой действует засасывание (suction). */
export const CHASE_SUCTION_RANGE = 150;

// --- Музыка -----------------------------------------------------------------------

/** Громкость музыки (звуки — отдельно, в sfx.ts). */
export const MUSIC_VOLUME = 0.22;
/** Во сколько раз тише музыка на паузе и в меню выбора. */
export const MUSIC_DUCK = 0.35;
/** Музыка выключена клавишей M — запоминаем между запусками. */
export const MUSIC_MUTED_KEY = 'summit-shot-music-muted';
/** Через сколько секунд спокойствия музыка становится тише (громче — сразу). */
export const MUSIC_CALM_DELAY = 2.5;

// --- Счёт и комбо ------------------------------------------------------------------

/** Серия убийств: каждое убийство продлевает её на столько секунд; урон по герою её обрывает. */
export const COMBO_WINDOW = 3;
/** Пороги серии и множитель счёта на каждом пороге. */
export const COMBO_TIERS = [
  { at: 0, mul: 1 },
  { at: 5, mul: 1.5 },
  { at: 12, mul: 2 },
  { at: 25, mul: 3 },
];
/** Какая часть множителя идёт и в опыт: 0.5 — при ×3 опыта вдвое больше. */
export const COMBO_XP_SHARE = 0.5;
/** Очки: за единицу опыта врага, за босса, тайник, чистую волну (× серия волн). */
export const SCORE_PER_XP = 10;
export const SCORE_BOSS = 2000;
export const SCORE_CACHE = 250;
export const SCORE_WAVE = 150;
/** Итоги уровня: за прохождение, без урона и за скорость (очков за каждую секунду быстрее нормы). */
export const SCORE_LEVEL = 300;
export const SCORE_NO_HIT = 500;
export const SCORE_PER_SECOND = 15;
/** Норма времени уровня: длина / скорость героя × этот запас. */
export const PAR_TIME_MUL = 1.8;

// --- Местность "вылазки": уступы, ворота, карабканье ---------------------------------

/** Промежуток между участками местности (пикселей по высоте) — там обычные камни, деревья, озёра. */
export const TERRAIN_GAP = [260, 480];
/** Толщина скального уступа: в начале сезона → в конце (чем толще, тем дольше карабкаться). */
export const LEDGE_THICKNESS = [130, 175];
/** Ширина пологого подъёма в обход уступа, стены для карабканья и расщелины с бревном. */
export const RAMP_WIDTH = 130;
export const CLIMB_WIDTH = 150;
export const CREVICE_WIDTH = 80;
/** Крутая тропа в расщелине: доля обычной скорости и длина "шага" для покачивания и звука. */
export const GULLY_SPEED_MUL = 0.6;
export const GULLY_STEP = 26;
/** Ворота: толщина каменной стены и ширина проёма под бревном. */
export const GATE_THICKNESS = 44;
export const GATE_OPENING = 96;
/** Карабканье: доля обычной скорости и расход выносливости в секунду. */
export const CLIMB_SPEED_MUL = 0.45;
export const CLIMB_STAMINA_DRAIN = 30;
/** Ущелье: общая глубина участка (начало → конец сезона) и толщина дальней скальной стены. */
export const RAVINE_DEPTH = [240, 300];
export const RAVINE_WALL = 110;
/** Обрыв на ближнем краю ущелья: его толщина и сколько длится прыжок вниз. */
export const DROP_HEIGHT = 26;
export const JUMP_TIME = 0.32;
/** Развилка: длина хребта, который делит путь на две тропы, и его ширина. */
export const FORK_LENGTH = [600, 800];
export const RIDGE_WIDTH = 70;
/** Участок с ловушками: длина. */
export const TRAP_RUN_LENGTH = [420, 560];
/** Шипы: цикл (секунды): спрятаны → предупреждение → торчат. Урон — доля макс. HP героя / врага. */
export const SPIKE_DOWN = 1.2;
export const SPIKE_WARN = 0.5;
export const SPIKE_UP = 0.9;
export const SPIKE_HIT = 0.1;
export const SPIKE_ENEMY_HIT = 0.35;
/** Камнепад: пока герой в зоне, раз в столько секунд на него падает камень (круг-предупреждение). */
export const ROCKFALL_INTERVAL = 0.9;
export const ROCKFALL_RADIUS = 52;
export const ROCKFALL_DELAY = 1;
/** Гейзер: период извержения, радиус и время предупреждения. */
export const GEYSER_PERIOD = 3.2;
export const GEYSER_RADIUS = 60;
export const GEYSER_WARN = 0.9;
/** Тайник: опыт (доля опыта до усиления) и лечение (доля макс. HP). */
export const CACHE_XP = 0.4;
export const CACHE_HEAL = 0.15;
/** Лестница в обход уступа: доля обычной скорости и высота ступени (для покачивания и звука шагов). */
export const STAIRS_SPEED_MUL = 0.75;
export const STAIR_STEP = 18;
/** Выносливость кончилась на стене — герой срывается вниз и теряет эту долю здоровья. */
export const CLIMB_FALL_HIT = 0.06;

// --- Обучение (уровень 0) --------------------------------------------------------

export const TUTORIAL_LENGTH = 1500;
/** Бревно во всю ширину прохода — под ним нужно проползти в приседе. */
export const TUTORIAL_BEAM_Y = 620;
/** Второе бревно, выше первого, — его учат проскочить перекатом. */
export const TUTORIAL_ROLL_BEAM_Y = 420;
/** Здоровье мишени на шаге с пробелом: столько, чтобы удобнее было зажать, чем жать по разу. */
export const TUTORIAL_HOLD_DUMMY_HP = 80;
/** Как часто мишень-стрелок стреляет на шаге с перекатом. */
export const TUTORIAL_SHOT_INTERVAL = 1.3;
export const TUTORIAL_SHOT_SPEED = 230;
/** Сколько перекатов нужно сделать после первого выстрела мишени. */
export const TUTORIAL_ROLLS = 3;
/** Блок "Задание" слева, под полосками здоровья и выносливости. */
export const TUTORIAL_TASK_X = 16;
export const TUTORIAL_TASK_Y = 64;
export const TUTORIAL_TASK_WIDTH = 260;
export const GAME_TITLE = 'SUMMIT SHOT';

// --- Сенсорное управление (телефоны и планшеты) ------------------------------------

/**
 * На телефоне мир показывается крупнее: зум = WORLD_ZOOM_REF_SIDE / короткая сторона экрана (в CSS-пикселях),
 * но не больше MAX_WORLD_ZOOM. iPhone 12 (390) — ≈1.55; планшеты (768+) — без зума.
 */
export const WORLD_ZOOM_REF_SIDE = 600;
export const MAX_WORLD_ZOOM = 1.6;
/** На телефоне герой выше на экране (доля высоты), чтобы его не закрывал джойстик внизу. */
export const TOUCH_CAMERA_ANCHOR = 0.5;
/** ...поэтому камера может опуститься ниже края уровня; там дорисованы земля и скалы на столько пикселей. */
export const TOUCH_WORLD_BOTTOM_PAD = 700;

/**
 * Радиус основания джойстика и ручки — в CSS-пикселях экрана (при размере 1),
 * чтобы под пальцем они были одного размера на любом телефоне и при любом повороте.
 */
export const JOYSTICK_RADIUS = 56;
export const JOYSTICK_KNOB_RADIUS = 23;
/** Палец, коснувшийся экрана в пределах radius × это число от центра, берёт джойстик. */
export const JOYSTICK_GRAB_MUL = 1.8;
/** Мёртвая зона джойстика: малые отклонения не двигают героя (доля радиуса). */
export const JOYSTICK_DEAD_ZONE = 0.15;
/** Радиус кнопок рывка, приседа и паузы — тоже в CSS-пикселях. */
export const TOUCH_BUTTON_RADIUS = 40;
export const TOUCH_PAUSE_RADIUS = 20;
/** Размер подписей на кнопках (CSS-пиксели). */
export const TOUCH_LABEL_SIZE = 13;
/** Пределы размера элементов в настройках и шаг кнопок −/+. */
export const TOUCH_SIZE_MIN = 0.6;
export const TOUCH_SIZE_MAX = 1.8;
export const TOUCH_SIZE_STEP = 0.1;

export const DEPTH = {
  ground: 0,
  decal: 1,
  pool: 2,
  shadow: 3,
  world: 10,
  overlay: 90000,
  hud: 100000,
  modal: 110000,
} as const;

export const FONT = '"Trebuchet MS", "Segoe UI", system-ui, sans-serif';

/** Сколько цифр урона может висеть на экране одновременно. */
export const MAX_POPUPS = 40;
/** Запас за краями экрана, внутри которого объекты ещё рисуются. */
export const CULL_MARGIN = 220;

/** Метрики: номер счётчика Яндекс Метрики (тот же, что в index.html) и где хранятся анонимные id. */
export const METRIKA_ID = 114661724;
/** Версия игры в метриках (game_version): поднимай при заметных изменениях баланса. */
export const GAME_VERSION = '1.0.0';
export const PLAYER_ID_KEY = 'summit-shot-player-id';
/** Итог обучения этого игрока ('completed' | 'skipped') — группа для сравнения в метриках. */
export const TUTORIAL_RESULT_KEY = 'summit-shot-tutorial-result';
/** Нажатие пробела короче этого (с) — «тык», длиннее — «зажатие». */
export const SPACE_TAP_MAX = 0.25;
/** Сколько раз игрок начинал бой с каждым боссом (для метрики attempt). */
export const BOSS_ATTEMPTS_KEY = 'summit-shot-boss-attempts';
