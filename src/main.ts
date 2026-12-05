import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from './core/Game';
import { qualityFromString } from './core/Quality';

async function boot(): Promise<void> {
  const loading = document.getElementById('loading')!;
  const fill = document.getElementById('loading-fill')!;
  const text = document.getElementById('loading-text')!;
  try {
    text.textContent = 'Starting physics…';
    await RAPIER.init();
    const params = new URLSearchParams(location.search);
    const quality = qualityFromString(params.get('quality'));
    const game = new Game(
      document.getElementById('game') as HTMLCanvasElement,
      document.getElementById('hud')!,
      quality,
      (f, label) => {
        fill.style.width = `${Math.round(f * 100)}%`;
        text.textContent = `Loading ${label}`;
      },
    );
    await game.load();
    loading.classList.add('done');
    game.start();
  } catch (err) {
    console.error(err);
    loading.classList.add('error');
    text.textContent = `Failed to start:\n${err instanceof Error ? err.message : String(err)}`;
  }
}

void boot();
