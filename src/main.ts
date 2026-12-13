import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from './core/Game';
import { defaultQuality } from './core/Quality';
import { profile } from './game/Profile';
import { isUnlocked } from './game/RaceProgress';
import { type LevelDef, levelById } from './race/Levels';
import { loadVehicleTable } from './vehicles/VehicleStats';
import { showGarage } from './ui/Garage';
import { showLevelSelect } from './ui/LevelSelect';
import { unlockAudioOnFirstGesture } from './audio/AudioBus';

/** A fresh full-screen menu container (each screen removes its own when done). */
function menuRoot(): HTMLElement {
  const el = document.createElement('div');
  el.id = 'menu';
  document.body.appendChild(el);
  return el;
}

async function boot(): Promise<void> {
  const loading = document.getElementById('loading')!;
  const fill = document.getElementById('loading-fill')!;
  const text = document.getElementById('loading-text')!;
  // Browsers start audio only after a click or key press.
  unlockAudioOnFirstGesture();
  try {
    // Physics warms up while the player is picking a car.
    const physics = RAPIER.init();
    const params = new URLSearchParams(location.search);
    const quality = defaultQuality(params.get('quality'));
    const table = loadVehicleTable();
    const cars = [...table.values()];
    const race = profile().data.race;
    document.getElementById('menu')?.remove();

    // ?car=<id> skips the garage (used by the test scripts and by "Next level").
    let carId = params.get('car');
    let paint = params.get('paint') ?? undefined; // e.g. ?car=vanta&paint=%231f6bff
    // ?race=<n> starts that level (if unlocked); ?levels=1 opens the level select.
    const asked = params.get('race') ? levelById(Number(params.get('race'))) : undefined;
    let level: LevelDef | undefined = asked && isUnlocked(race, asked.id) ? asked : undefined;
    let wantLevels = params.get('levels') === '1' || (!!asked && !level);
    let wantGarage = !carId && !level && !wantLevels;
    if ((level || wantLevels) && !carId) carId = profile().data.car;

    loading.classList.add('hidden-for-menu');
    while (wantGarage || wantLevels) {
      if (wantGarage) {
        const choice = await showGarage(menuRoot(), cars);
        carId = choice.carId;
        paint = choice.paint;
        wantGarage = false;
        wantLevels = choice.mode === 'race';
        continue;
      }
      const root = menuRoot();
      const picked = await showLevelSelect(root, table.get(carId!)?.name ?? carId!);
      root.remove();
      wantLevels = false;
      if (picked === null) wantGarage = true;
      else level = levelById(picked);
    }
    loading.classList.remove('hidden-for-menu');

    text.textContent = 'Starting physics…';
    await physics;
    const game = new Game(
      document.getElementById('game') as HTMLCanvasElement,
      document.getElementById('hud')!,
      quality,
      (f, label) => {
        fill.style.width = `${Math.round(f * 100)}%`;
        text.textContent = `Loading ${label}`;
      },
      carId ?? 'vanta',
      paint,
      level,
    );
    await game.load();
    loading.classList.add('done');
    game.start();
  } catch (err) {
    console.error(err);
    loading.classList.remove('hidden-for-menu');
    loading.classList.add('error');
    text.textContent = `Failed to start:\n${err instanceof Error ? err.message : String(err)}`;
  }
}

void boot();
