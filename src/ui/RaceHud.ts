import type { LevelDef } from '../race/Levels';
import type { Race } from '../race/Race';

/** 1 → 1st, 2 → 2nd, 11 → 11th, 23 → 23rd. */
export function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
}

export function formatTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export interface PauseActions { resume(): void; restart(): void; levels(): void; garage(): void }

/**
 * Race overlay on top of the driving HUD: position / lap / time box, a live leaderboard
 * built from real race progress, the start countdown, banners and the pause menu.
 */
export class RaceHud {
  private root: HTMLElement;
  private posEl: HTMLElement;
  private ofEl: HTMLElement;
  private lapEl: HTMLElement;
  private timeEl: HTMLElement;
  private bestEl: HTMLElement;
  private board: HTMLElement;
  private count: HTMLElement;
  private banner: HTMLElement;
  private damage: HTMLElement | null = null;
  private pause: HTMLElement;
  private boardT = 0;
  private bannerT = 0;
  private bannerSticky = '';
  private lastPlace = 0;

  constructor(hudRoot: HTMLElement, private level: LevelDef, trackName: string) {
    this.root = document.createElement('div');
    this.root.className = 'race-hud';
    const dmg = level.maxMistakes
      ? `<div class="r-damage" title="Hard hits left before your car is wrecked"><span>DAMAGE</span>${'<i></i>'.repeat(level.maxMistakes)}</div>` : '';
    this.root.innerHTML = `
      <div class="r-box">
        <div class="r-pos"><span class="r-label">POSITION</span><b class="r-pos-n">-</b><span class="r-of">/-</span></div>
        <div class="r-row"><span class="r-label">LAP</span><b class="r-lap">1/${level.laps}</b></div>
        <div class="r-row"><span class="r-label">TIME</span><b class="r-time">0:00.0</b></div>
        <div class="r-row r-best-row"><span class="r-label">BEST LAP</span><b class="r-best">–</b></div>
        ${dmg}
      </div>
      <div class="r-board"><div class="r-board-head">L${level.id} · ${esc(level.name)} <span>${esc(trackName)}</span></div><ol></ol></div>
      <div class="r-count"></div>
      <div class="r-banner"></div>
      <div class="r-pause hidden" role="dialog" aria-label="Paused">
        <div class="r-pause-card">
          <h2>Paused</h2>
          <button data-a="resume">Resume</button>
          <button data-a="restart">Restart race</button>
          <button data-a="levels">Level select</button>
          <button data-a="garage">Garage</button>
          <div class="r-pause-hint">Esc / P to resume</div>
        </div>
      </div>`;
    hudRoot.appendChild(this.root);
    const q = (s: string) => this.root.querySelector<HTMLElement>(s)!;
    this.posEl = q('.r-pos-n');
    this.ofEl = q('.r-of');
    this.lapEl = q('.r-lap');
    this.timeEl = q('.r-time');
    this.bestEl = q('.r-best');
    this.board = q('.r-board ol');
    this.count = q('.r-count');
    this.banner = q('.r-banner');
    this.pause = q('.r-pause');
    if (level.maxMistakes) this.damage = q('.r-damage');
  }

  update(race: Race, dt: number): void {
    const p = race.player;
    const field = race.field.length;
    if (p.place !== this.lastPlace) {
      this.lastPlace = p.place;
      this.posEl.textContent = String(p.place);
      this.posEl.classList.remove('bump');
      void this.posEl.offsetWidth;
      this.posEl.classList.add('bump');
    }
    this.ofEl.textContent = `/${field}`;
    this.lapEl.textContent = `${race.playerLap()}/${race.level.laps}`;
    this.timeEl.textContent = formatTime(race.phase === 'countdown' ? 0 : race.result ? race.result.time : race.time);
    this.bestEl.textContent = race.bestLap === null ? '–' : formatTime(race.bestLap);
    if (this.damage) {
      this.damage.querySelectorAll('i').forEach((el, i) => el.classList.toggle('lost', i < race.mistakes));
    }

    this.boardT -= dt;
    if (this.boardT <= 0) {
      this.boardT = 0.12;
      this.renderBoard(race);
    }

    // Persistent warnings beat timed banners.
    let sticky = '';
    if (race.phase === 'racing' && !p.finished) {
      if (p.wrongT > 1) sticky = 'WRONG WAY';
      else if (p.offT > 2) sticky = 'BACK TO THE TRACK · R to reset';
      else if (p.stuckT > 3) sticky = 'STUCK? Press R to reset';
    }
    if (sticky !== this.bannerSticky) {
      this.bannerSticky = sticky;
      if (sticky) this.showBanner(sticky, 'warn', 0);
      else if (this.bannerT <= 0) this.banner.classList.remove('show');
    }
    if (this.bannerT > 0) {
      this.bannerT -= dt;
      if (this.bannerT <= 0 && !this.bannerSticky) this.banner.classList.remove('show');
    }
  }

  private renderBoard(race: Race): void {
    const rows = race.standings().map((s) => {
      const right = s.finished && s.time !== null
        ? `<span class="r-fin">${formatTime(s.time)}</span>`
        : `<span class="r-prog"><i style="width:${(s.fraction * 100).toFixed(1)}%"></i></span><span class="r-pct">${Math.round(s.fraction * 100)}%</span>`;
      return `<li class="${s.isPlayer ? 'me' : ''}${s.finished ? ' done' : ''}">
        <span class="r-place">${s.place}</span>
        <span class="r-dot" style="--c:${s.color}"></span>
        <span class="r-name">${esc(s.name)}${s.rival ? '<em>RIVAL</em>' : ''}</span>
        <span class="r-lapc">L${s.lap}</span>${right}</li>`;
    }).join('');
    this.board.innerHTML = rows;
  }

  /** Big centred countdown number (or GO). */
  countdown(text: string): void {
    this.count.textContent = text;
    this.count.classList.remove('pop', 'go');
    void this.count.offsetWidth;
    this.count.classList.add('pop');
    if (text === 'GO!') this.count.classList.add('go');
  }

  showBanner(text: string, kind: 'info' | 'warn' | 'good' | 'boost' = 'info', seconds = 1.8): void {
    this.banner.textContent = text;
    this.banner.className = `r-banner show ${kind}`;
    this.bannerT = seconds;
  }

  flashDamage(): void {
    this.root.classList.remove('hit');
    void this.root.offsetWidth;
    this.root.classList.add('hit');
  }

  /** Hide the live race widgets once the results are up. */
  setFinished(on: boolean): void {
    this.root.classList.toggle('finished', on);
  }

  get paused(): boolean {
    return !this.pause.classList.contains('hidden');
  }

  showPause(actions: PauseActions): void {
    this.pause.classList.remove('hidden');
    this.pause.onclick = (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>('button')?.dataset.a as keyof PauseActions | undefined;
      if (a) actions[a]();
    };
    this.pause.querySelector<HTMLButtonElement>('button')?.focus();
  }

  hidePause(): void {
    this.pause.classList.add('hidden');
  }

  reset(): void {
    this.lastPlace = 0;
    this.count.className = 'r-count';
    this.count.textContent = '';
    this.banner.classList.remove('show');
    this.bannerT = 0;
    this.setFinished(false);
  }
}
