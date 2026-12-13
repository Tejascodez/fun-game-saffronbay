import { unlockAudio } from '../audio/AudioBus';
import { profile } from '../game/Profile';
import { LEVEL_COUNT, isUnlocked } from '../game/RaceProgress';
import { LEVELS } from '../race/Levels';
import { LAYOUTS } from '../world/TrackLayouts';
import { formatTime } from './RaceHud';

const STAR = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"/></svg>`;
const LOCK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10V7a5 5 0 0 1 10 0v3h1.5c.8 0 1.5.7 1.5 1.5v9c0 .8-.7 1.5-1.5 1.5h-13C4.7 22 4 21.3 4 20.5v-9c0-.8.7-1.5 1.5-1.5zm2.5 0h5V7a2.5 2.5 0 0 0-5 0z" fill="currentColor"/></svg>`;

const DIFF_LABEL = (d: number) => (d <= 2 ? 'Easy' : d <= 4 ? 'Medium' : d <= 6 ? 'Hard' : d <= 8 ? 'Expert' : 'Elite');

/**
 * Career screen: the 10 race levels in order. Locked levels show a padlock; each card shows
 * its challenge, difficulty and best stars. Resolves with a level id, or null for Back.
 */
export function showLevelSelect(root: HTMLElement, vehicleName: string): Promise<number | null> {
  const prog = profile().data.race;
  const totalStars = LEVELS.reduce((n, l) => n + (prog.stars[String(l.id)] ?? 0), 0);
  // Start on the newest unlocked level.
  let index = Math.min(LEVEL_COUNT, prog.unlocked) - 1;

  root.className = 'levels';
  root.innerHTML = `
    <header class="lv-top">
      <button class="lv-back" aria-label="Back to garage">‹ Garage</button>
      <div class="lv-title">RACE <span>CAREER</span></div>
      <div class="lv-total" title="Stars earned">${STAR}<b>${totalStars}</b>/${LEVEL_COUNT * 3}</div>
    </header>
    <div class="lv-sub">Driving: <b></b> · finish a race to unlock the next level · ★ finish · ★★ top 3 · ★★★ win</div>
    <div class="lv-grid">
      ${LEVELS.map((l, i) => {
        const open = isUnlocked(prog, l.id);
        const stars = prog.stars[String(l.id)] ?? 0;
        const best = prog.best[String(l.id)];
        return `
        <button class="lv-card ${open ? '' : 'locked'} ${stars ? 'done' : ''}" data-i="${i}" ${open ? '' : 'aria-disabled="true"'}
          aria-label="Level ${l.id}: ${l.name}${open ? '' : ' (locked)'}">
          <div class="lv-num">${l.id}</div>
          <div class="lv-name">${l.name}</div>
          <div class="lv-ch">${l.challenge}</div>
          <div class="lv-meta">${LAYOUTS[l.layout].name} · ${l.laps} laps · ${l.bots.length} bots${l.traffic ? ` + ${l.traffic} traffic` : ''}</div>
          <div class="lv-diff" title="Difficulty ${l.difficulty}/10"><span>${DIFF_LABEL(l.difficulty)}</span>
            <span class="lv-pips">${Array.from({ length: 10 }, (_, k) => `<i class="${k < l.difficulty ? 'on' : ''}"></i>`).join('')}</span></div>
          <div class="lv-foot">
            <span class="lv-stars">${[1, 2, 3].map((k) => `<span class="${k <= stars ? 'on' : ''}">${STAR}</span>`).join('')}</span>
            <span class="lv-best">${best ? formatTime(best) : ''}</span>
          </div>
          ${open ? '' : `<div class="lv-lock">${LOCK}<span>Finish level ${l.id - 1}</span></div>`}
        </button>`;
      }).join('')}
    </div>
    <button class="lv-go">Race</button>
    <div class="lv-hint"><kbd>←</kbd><kbd>→</kbd><kbd>↑</kbd><kbd>↓</kbd> choose · <kbd>Enter</kbd> race · <kbd>Esc</kbd> back</div>`;
  root.querySelector('.lv-sub b')!.textContent = vehicleName;

  const cards = [...root.querySelectorAll<HTMLButtonElement>('.lv-card')];
  const select = (i: number) => {
    index = Math.max(0, Math.min(LEVELS.length - 1, i));
    cards.forEach((c, j) => c.classList.toggle('on', j === index));
    cards[index]!.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const open = isUnlocked(prog, LEVELS[index]!.id);
    const go = root.querySelector<HTMLButtonElement>('.lv-go')!;
    go.disabled = !open;
    go.textContent = open ? `Race · Level ${LEVELS[index]!.id}` : 'Locked';
  };
  select(index);

  return new Promise((resolve) => {
    const done = (v: number | null) => {
      window.removeEventListener('keydown', onKey);
      unlockAudio();
      resolve(v);
    };
    const start = () => { if (isUnlocked(prog, LEVELS[index]!.id)) done(LEVELS[index]!.id); };
    const cols = () => (window.innerWidth > 1100 ? 5 : window.innerWidth > 700 ? 3 : 2);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') select(index + 1);
      else if (e.key === 'ArrowLeft') select(index - 1);
      else if (e.key === 'ArrowDown') { e.preventDefault(); select(index + cols()); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); select(index - cols()); }
      else if (e.key === 'Enter') { e.preventDefault(); start(); }
      else if (e.key === 'Escape') done(null);
    };
    window.addEventListener('keydown', onKey);
    cards.forEach((c, i) => {
      c.addEventListener('click', () => select(i));
      c.addEventListener('dblclick', () => { select(i); start(); });
    });
    root.querySelector('.lv-go')!.addEventListener('click', start);
    root.querySelector('.lv-back')!.addEventListener('click', () => done(null));
  });
}
