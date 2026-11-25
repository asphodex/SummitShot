import './style.css';
import { createGame } from './game/config';
import { loadTuning } from './game/tuning';
import { startSession } from './game/metrics';

// Сначала читаем настройки баланса из public/config.jsonc, затем запускаем игру.
startSession();
void loadTuning().then(() => createGame('game'));
