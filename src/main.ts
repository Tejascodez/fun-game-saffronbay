import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from './core/Game';
import { defaultQuality } from './core/Quality';
import { loadVehicleTable } from './vehicles/VehicleStats';
import { showGarage } from './ui/Garage';
import { unlockAudioOnFirstGesture } from './audio/AudioBus';

async function boot(): Promise<void> {
  const loading = document.getElementById('loading')!;
  const fill = document.getElementById('loading-fill')!;
  const text = document.getElementById('loading-text')!;
  const menu = document.getElementById('menu')!;
  // Browsers start audio only after a click or key press.
  unlockAudioOnFirstGesture();
  try {
    // Physics warms up while the player is picking a car.
    const physics = RAPIER.init();
    const params = new URLSearchParams(location.search);
    const quality = defaultQuality(params.get('quality'));

    // ?car=<id> skips the start screen (used by the screenshot and smoke-test scripts).
    let carId = params.get('car');
    let paint = params.get('paint') ?? undefined; // e.g. ?car=vanta&paint=%231f6bff
    if (!carId) {
      const cars = [...loadVehicleTable().values()];
      loading.classList.add('hidden-for-menu');
      ({ carId, paint } = await showGarage(menu, cars));
      loading.classList.remove('hidden-for-menu');
    } else {
      menu.remove();
    }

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
      carId,
      paint,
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
