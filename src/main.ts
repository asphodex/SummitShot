import './style.css';
import { createGame } from './game/config';
import { loadTuning } from './game/tuning';
import { startSession } from './game/metrics';
import { isTouchDevice } from './game/view';

let game: ReturnType<typeof createGame> | undefined;
const portrait = window.matchMedia('(orientation: portrait)');
const touch = isTouchDevice();
const prompt = document.getElementById('rotate')!;
const container = document.getElementById('game')!;
if (touch) container.classList.add('touch');

function syncOrientation(): void {
  const blocked = touch && portrait.matches;
  prompt.hidden = !blocked;
  if (blocked) {
    game?.pause();
  } else if (game) {
    game.resume();
  } else {
    startSession();
    game = createGame('game');
  }
}

void loadTuning().then(() => {
  if (touch) portrait.addEventListener('change', syncOrientation);
  syncOrientation();
});
