import { unlockAudio, isMuted, setMuted } from '../audio/AudioBus';
import { previewEngine, stopEnginePreview } from '../audio/EngineSound';
import { profile, levelFromXp } from '../game/Profile';
import { STAT_KEYS, STAT_LABELS, MAX_UPGRADE, type StatKey, applyUpgrades, statPercent } from '../game/Upgrades';
import { defaultPaint } from '../vehicles/CarPaint';
import type { VehicleStats } from '../vehicles/VehicleStats';
import { GarageScene } from './GarageScene';

export interface CarChoice { carId: string; paint: string; mode: 'free' | 'race' }

const SEGMENTS = 20;
const DRIVE: Record<VehicleStats['drive'], string> = { fwd: 'FWD', rwd: 'RWD', awd: 'AWD' };
const ENGINE: Record<string, string> = {
  inline4_small: 'Inline-4', v12: 'V12', inline4_sport: 'Inline-4 1000', twin_adv: 'Twin 890', single_rally: 'Single 450',
};

const fmt = (n: number) => Math.floor(n).toLocaleString('en-US');

function colorsOf(s: VehicleStats): { name: string; hex: string }[] {
  return s.colors?.length ? s.colors : [{ name: 'Factory', hex: defaultPaint(s) }];
}

const ICON = {
  // Generic racing helmet: the player's avatar.
  helmet: `<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M8 38c0-15 11-27 26-27 13 0 22 9 22 21v8c0 3-2 5-5 5H30l-6 7H14c-3 0-6-3-6-6z" fill="#14161c"/><path d="M12 38c0-12 9-23 22-23 11 0 18 7 18 17v3H30c-3 0-5 2-5 5v3H14c-1 0-2-1-2-2z" fill="var(--hud-accent)"/><path d="M30 26h22c1 3 1 6 0 9H30c-2 0-3-1-3-3v-3c0-2 1-3 3-3z" fill="#1c2230"/><path d="M33 28h17" stroke="#6fd3ff" stroke-width="2" stroke-linecap="round" opacity=".7"/><path d="M14 33c3-8 9-13 16-14" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round" opacity=".5"/></svg>`,
  star: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"/></svg>`,
  coin: `<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14" fill="#f2b33b"/><circle cx="16" cy="16" r="11" fill="#d48a1c"/><circle cx="16" cy="16" r="9.5" fill="#f6c656"/><path d="M16 9.5l1.9 4 4.3.5-3.2 2.9.9 4.3-3.9-2.2-3.9 2.2.9-4.3-3.2-2.9 4.3-.5z" fill="#b8730f"/></svg>`,
  soundOn: `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M5 12h5l7-6v20l-7-6H5z" fill="currentColor"/><path d="M21 11c2 1.4 3 3 3 5s-1 3.6-3 5M24 7c3.3 2.3 5 5.3 5 9s-1.7 6.7-5 9" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg>`,
  soundOff: `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M5 12h5l7-6v20l-7-6H5z" fill="currentColor"/><path d="M21 12l8 8M29 12l-8 8" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>`,
};

/**
 * The home screen: top bar with level and coins, vehicle list on the left, the selected
 * vehicle on a turntable in a night city, stats with upgrades on the right, and Play.
 * Resolves with the chosen vehicle and paint.
 */
export function showGarage(root: HTMLElement, cars: VehicleStats[]): Promise<CarChoice> {
  const prof = profile();
  const data = prof.data;
  let index = Math.max(0, cars.findIndex((c) => c.id === data.car));
  const paintOf = (c: VehicleStats) => colorsOf(c).find((k) => k.hex === data.paints[c.id]) ?? colorsOf(c)[0]!;

  root.classList.add('garage');
  root.innerHTML = `
    <canvas class="g-3d" title="Drag to spin"></canvas>
    <header class="g-top">
      <div class="g-player">
        <div class="g-avatar">${ICON.helmet}</div>
        <div class="g-xp">
          <span class="g-xp-text"></span>
          <div class="g-xp-bar"><i></i></div>
        </div>
        <div class="g-level" title="Level">${ICON.star}<b></b></div>
      </div>
      <div class="g-brand">SAFFRON <span>BAY</span></div>
      <div class="g-coins">
        <span class="g-coin-icon">${ICON.coin}</span><b class="g-coin-amount"></b>
        <button class="g-plus" aria-label="How to earn coins">+</button>
      </div>
    </header>
    <nav class="g-list" aria-label="Vehicles">
      ${cars.map((c, i) => `
        <button class="g-thumb" data-i="${i}" aria-label="${c.name}">
          <img alt="" />
          <span class="g-thumb-kind">${c.kind === 'bike' ? 'Bike' : 'Car'}</span>
        </button>`).join('')}
    </nav>
    <aside class="g-panel">
      <h2 class="g-name"></h2>
      <div class="g-sub"></div>
      <div class="g-stats">
        ${STAT_KEYS.map((k) => `
          <div class="g-stat" data-k="${k}">
            <div class="g-stat-head"><span>${STAT_LABELS[k]}</span><span class="g-pct"></span></div>
            <div class="g-bar">
              <span class="g-segs">${Array.from({ length: SEGMENTS }, () => '<i></i>').join('')}</span>
              <button class="g-up" aria-label="Upgrade ${STAT_LABELS[k]}">+</button>
            </div>
          </div>`).join('')}
      </div>
      <div class="g-paint">
        <div class="g-paint-head"><span>Paint</span><b class="g-paint-name"></b></div>
        <div class="g-swatches"></div>
      </div>
    </aside>
    <button class="g-sound"><span class="g-sound-icon"></span><span class="g-sound-label"></span></button>
    <button class="g-race" title="Race career: 10 levels against AI rivals (R)"><span>Race</span><small>10 levels</small></button>
    <button class="g-play" title="Free drive on the test track (Enter)">Play</button>
    <div class="g-tip" role="status"></div>
    <div class="g-hint"><kbd>↑</kbd><kbd>↓</kbd> vehicle · <kbd>←</kbd><kbd>→</kbd> paint · <kbd>Enter</kbd> free drive · <kbd>R</kbd> race · drag to spin</div>`;

  const $ = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const thumbs = [...root.querySelectorAll<HTMLButtonElement>('.g-thumb')];
  const tip = $('.g-tip');
  let tipTimer = 0;
  const showTip = (text: string) => {
    tip.textContent = text;
    tip.classList.add('show');
    clearTimeout(tipTimer);
    tipTimer = window.setTimeout(() => tip.classList.remove('show'), 2600);
  };

  // 3D scene; the UI still works if WebGL is unavailable.
  let scene: GarageScene | null = null;
  try {
    scene = new GarageScene($<HTMLCanvasElement>('.g-3d'));
    scene.start();
  } catch (err) {
    console.warn('Garage 3D view unavailable', err);
  }
  const updateFocus = () => {
    const list = $('.g-list').getBoundingClientRect();
    const panel = $('.g-panel').getBoundingClientRect();
    const wide = window.innerWidth > 760;
    scene?.setFocus(wide ? list.right : 0, wide ? window.innerWidth - panel.left : 0);
  };
  window.addEventListener('resize', updateFocus);
  requestAnimationFrame(updateFocus);

  const renderThumb = (i: number) => {
    const car = cars[i]!;
    void scene?.thumbnail(car, paintOf(car).hex).then((url) => { thumbs[i]!.querySelector('img')!.src = url; });
  };
  // One at a time so the first view isn't held up.
  void (async () => { for (let i = 0; i < cars.length; i++) { renderThumb(i); await new Promise((r) => setTimeout(r, 30)); } })();

  const renderTop = () => {
    const lv = levelFromXp(data.xp);
    $('.g-xp-text').textContent = `${fmt(lv.into)}/${fmt(lv.need)}`;
    $<HTMLElement>('.g-xp-bar i').style.width = `${(lv.into / lv.need) * 100}%`;
    $('.g-level b').textContent = String(lv.level);
    $('.g-coin-amount').textContent = fmt(data.coins);
  };

  const renderSound = () => {
    $('.g-sound-icon').innerHTML = isMuted() ? ICON.soundOff : ICON.soundOn;
    $('.g-sound-label').textContent = isMuted() ? 'Sound off' : 'Sound';
  };

  const renderPanel = () => {
    const car = cars[index]!;
    const levels = prof.levels(car.id);
    const tuned = applyUpgrades(car, levels);
    $('.g-name').textContent = car.name;
    $('.g-sub').textContent = `${ENGINE[car.sound.engine] ?? car.sound.engine} · ${car.kind === 'bike' ? 'Bike' : DRIVE[car.drive]} · ${fmt(car.massKg)} kg · ${tuned.topSpeedKmh} km/h`;
    for (const k of STAT_KEYS) {
      const row = root.querySelector<HTMLElement>(`.g-stat[data-k="${k}"]`)!;
      const pct = statPercent(tuned, k, cars); // against the base table, so upgrades show as gains
      row.querySelector('.g-pct')!.textContent = `${pct} %`;
      const lit = Math.round((pct / 100) * SEGMENTS);
      const lvl = levels[k] ?? 0;
      row.querySelectorAll('.g-segs i').forEach((seg, j) => seg.classList.toggle('on', j < lit));
      const btn = row.querySelector<HTMLButtonElement>('.g-up')!;
      const cost = prof.nextCost(car.id, k);
      btn.disabled = cost === null;
      btn.classList.toggle('poor', cost !== null && data.coins < cost);
      btn.title = cost === null ? 'Fully upgraded' : `Upgrade ${STAT_LABELS[k]} (level ${lvl + 1}/${MAX_UPGRADE}) — ${fmt(cost)} coins`;
      row.dataset.level = String(lvl);
    }
    const chosen = paintOf(car);
    $('.g-paint-name').textContent = chosen.name;
    $('.g-swatches').innerHTML = colorsOf(car).map((k) =>
      `<button class="g-swatch${k.hex === chosen.hex ? ' on' : ''}" data-hex="${k.hex}" title="${k.name}" aria-label="${k.name}" style="--sw:${k.hex}"></button>`).join('');
    root.style.setProperty('--paint', chosen.hex);
  };

  const select = (i: number, sound: boolean) => {
    const changed = i !== index;
    index = (i + cars.length) % cars.length;
    const car = cars[index]!;
    thumbs.forEach((t, j) => {
      t.classList.toggle('on', j === index);
      t.setAttribute('aria-pressed', String(j === index));
    });
    if (changed) thumbs[index]!.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    data.car = car.id;
    renderPanel();
    void scene?.showVehicle(car, paintOf(car).hex);
    if (sound && changed) { unlockAudio(); previewEngine(car); }
  };

  const setPaint = (hex: string) => {
    const car = cars[index]!;
    if (paintOf(car).hex === hex) return;
    data.paints[car.id] = hex;
    prof.save();
    renderPanel();
    void scene?.showVehicle(car, hex);
    renderThumb(index);
  };

  const stepPaint = (dir: number) => {
    const list = colorsOf(cars[index]!);
    const at = list.indexOf(paintOf(cars[index]!));
    setPaint(list[(at + dir + list.length) % list.length]!.hex);
  };

  const upgrade = (k: StatKey) => {
    const car = cars[index]!;
    const cost = prof.nextCost(car.id, k);
    if (cost === null) return;
    if (prof.buyUpgrade(car.id, k)) {
      renderTop();
      renderPanel();
      const row = root.querySelector<HTMLElement>(`.g-stat[data-k="${k}"]`)!;
      row.classList.remove('flash');
      void row.offsetWidth; // restart the animation
      row.classList.add('flash');
      showTip(`${STAT_LABELS[k]} upgraded to level ${prof.levels(car.id)[k]}!`);
    } else {
      showTip(`Need ${fmt(cost - data.coins)} more coins — drive to earn them`);
      root.querySelector('.g-coins')!.classList.remove('shake');
      void (root.querySelector('.g-coins') as HTMLElement).offsetWidth;
      root.querySelector('.g-coins')!.classList.add('shake');
    }
  };

  renderTop();
  renderSound();
  index = -1; // force the first select() to count as a change so it marks the list
  select(Math.max(0, cars.findIndex((c) => c.id === data.car)), false);

  return new Promise((resolve) => {
    const finish = (mode: CarChoice['mode'] = 'free') => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updateFocus);
      unlockAudio(); // Play is a click or Enter, so the game can start with sound
      stopEnginePreview();
      const car = cars[index]!;
      data.car = car.id;
      data.paints[car.id] = paintOf(car).hex;
      prof.save();
      root.classList.add('done');
      setTimeout(() => { scene?.dispose(); root.remove(); }, 450);
      resolve({ carId: car.id, paint: paintOf(car).hex, mode });
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowUp') { e.preventDefault(); select(index - 1, true); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); select(index + 1, true); }
      else if (e.key === 'ArrowLeft') stepPaint(-1);
      else if (e.key === 'ArrowRight') stepPaint(1);
      else if (e.key === 'Enter') { e.preventDefault(); finish(); }
      else if (e.code === 'KeyR') { e.preventDefault(); finish('race'); }
      else if (e.code === 'KeyV') { setMuted(!isMuted()); renderSound(); }
    };
    thumbs.forEach((t, i) => {
      t.addEventListener('click', () => select(i, true));
      t.addEventListener('dblclick', () => { select(i, false); finish(); });
    });
    root.querySelector('.g-stats')!.addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('.g-up')?.closest<HTMLElement>('.g-stat');
      if (row) upgrade(row.dataset.k as StatKey);
    });
    root.querySelector('.g-swatches')!.addEventListener('click', (e) => {
      const hex = (e.target as HTMLElement).closest<HTMLElement>('.g-swatch')?.dataset.hex;
      if (hex) setPaint(hex);
    });
    $('.g-plus').addEventListener('click', () => showTip('Earn coins and XP by driving: 1 coin every 10 m'));
    $('.g-sound').addEventListener('click', () => { unlockAudio(); setMuted(!isMuted()); renderSound(); });
    $('.g-play').addEventListener('click', () => finish('free'));
    $('.g-race').addEventListener('click', () => finish('race'));
    window.addEventListener('keydown', onKey);
  });
}
