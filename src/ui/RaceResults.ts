import { raceSfx } from '../audio/RaceSfx';
import type { RecordOutcome } from '../game/RaceProgress';
import type { LevelDef } from '../race/Levels';
import type { RaceResult, Standing } from '../race/Race';
import { formatTime, ordinal } from './RaceHud';

export interface ResultActions {
  next: (() => void) | null;
  retry(): void;
  levels(): void;
  garage(): void;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const STAR = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"/></svg>`;
const TROPHY = `<svg viewBox="0 0 120 140" aria-hidden="true">
  <defs><linearGradient id="tg" x1="0" x2="1"><stop offset="0" stop-color="#b8860b"/><stop offset=".45" stop-color="#ffe27a"/><stop offset=".6" stop-color="#ffd23f"/><stop offset="1" stop-color="#a87400"/></linearGradient></defs>
  <path d="M30 14h60v26c0 22-13 38-30 38S30 62 30 40z" fill="url(#tg)"/>
  <path d="M30 22H14c0 18 8 30 22 32M90 22h16c0 18-8 30-22 32" fill="none" stroke="url(#tg)" stroke-width="7" stroke-linecap="round"/>
  <rect x="53" y="76" width="14" height="22" fill="url(#tg)"/>
  <path d="M36 98h48l6 16H30z" fill="url(#tg)"/><rect x="26" y="114" width="68" height="14" rx="3" fill="#5a3b12"/>
  <path d="M60 28l4.5 9.2 10.1 1.5-7.3 7.1 1.7 10-9-4.7-9 4.7 1.7-10-7.3-7.1 10.1-1.5z" fill="#fff6c8" opacity=".9"/>
  <rect class="shine" x="34" y="14" width="10" height="60" fill="#fff" opacity=".35" transform="skewX(-15)"/>
</svg>`;

/**
 * End-of-race overlay. A win gets the full celebration (confetti, fireworks, trophy and
 * a big "1ST PLACE!") before the stats card; other results go straight to the card.
 */
export class RaceResults {
  private el: HTMLElement;
  private fx: Celebration | null = null;
  private standingsTimer = 0;
  private onKey: (e: KeyboardEvent) => void;

  constructor(
    level: LevelDef,
    result: RaceResult,
    outcome: RecordOutcome,
    actions: ResultActions,
    liveStandings: () => Standing[],
    nextUnlocked: boolean,
  ) {
    const won = result.finished && result.place === 1;
    const title = result.wrecked ? 'WRECKED' : won ? '1ST PLACE!' : result.place <= 3 ? `${ordinal(result.place).toUpperCase()} PLACE` : 'RACE FINISHED';
    const status = result.wrecked
      ? 'Too many hard hits. Finish the race to unlock the next level.'
      : outcome.unlockedLevel ? `Level ${outcome.unlockedLevel} unlocked!`
        : level.id === 10 ? 'Championship complete!' : 'Level complete';
    this.el = document.createElement('div');
    this.el.className = `race-results ${won ? 'won' : ''} ${result.wrecked ? 'wrecked' : ''}`;
    this.el.innerHTML = `
      <canvas class="rr-fx"></canvas>
      <div class="rr-hero">
        ${won ? `<div class="rr-trophy">${TROPHY}</div>` : ''}
        <div class="rr-title">${title}</div>
      </div>
      <div class="rr-card" role="dialog" aria-label="Race results">
        <div class="rr-head">
          <div><div class="rr-level">LEVEL ${level.id} · ${esc(level.name.toUpperCase())}</div>
          <div class="rr-place">${result.wrecked ? 'DNF' : ordinal(result.place)} <span>of ${result.field}</span></div></div>
          <div class="rr-stars">${[1, 2, 3].map((i) => `<span class="rr-star ${i <= outcome.stars ? 'on' : ''}" style="--d:${0.35 + i * 0.22}s">${STAR}</span>`).join('')}</div>
        </div>
        <div class="rr-status ${outcome.unlockedLevel ? 'unlock' : ''} ${result.wrecked ? 'bad' : ''}">${status}</div>
        <div class="rr-stats">
          <div><span>Time</span><b>${result.wrecked ? '–' : formatTime(result.time)}${outcome.newBest && !result.wrecked ? '<em>BEST</em>' : ''}</b></div>
          <div><span>Best lap</span><b>${result.bestLap === null ? '–' : formatTime(result.bestLap)}</b></div>
          <div><span>Distance</span><b>${(result.distance / 1000).toFixed(2)} km</b></div>
          <div><span>Overtakes</span><b>${result.overtakes}</b></div>
          <div><span>Collisions</span><b>${result.collisions}</b></div>
          <div><span>Prize</span><b class="rr-coins">◉ ${outcome.prize.toLocaleString('en-US')}</b></div>
        </div>
        <ol class="rr-standings"></ol>
        <div class="rr-actions">
          ${actions.next ? `<button class="rr-btn primary" data-a="next" ${nextUnlocked ? '' : 'disabled'}>Next level ▸</button>` : ''}
          <button class="rr-btn ${actions.next && nextUnlocked ? '' : 'primary'}" data-a="retry">Retry</button>
          <button class="rr-btn" data-a="levels">Level select</button>
          <button class="rr-btn ghost" data-a="garage">Garage</button>
        </div>
        <div class="rr-hint">Enter ${actions.next && nextUnlocked ? 'next level' : 'retry'} · R retry · L levels</div>
      </div>`;
    document.body.appendChild(this.el);

    const renderStandings = () => {
      this.el.querySelector('.rr-standings')!.innerHTML = liveStandings().map((s) => `
        <li class="${s.isPlayer ? 'me' : ''}"><span class="p">${s.place}</span><span class="d" style="--c:${s.color}"></span>
        <span class="n">${esc(s.name)}</span><span class="t">${s.finished && s.time !== null ? formatTime(s.time) : `racing · ${Math.round(s.fraction * 100)}%`}</span></li>`).join('');
    };
    renderStandings();
    // Bots still racing keep finishing behind the results card.
    this.standingsTimer = window.setInterval(renderStandings, 500);

    const run = (a: string | undefined) => {
      if (a === 'next' && actions.next && nextUnlocked) actions.next();
      else if (a === 'retry') actions.retry();
      else if (a === 'levels') actions.levels();
      else if (a === 'garage') actions.garage();
    };
    this.el.querySelector('.rr-actions')!.addEventListener('click', (e) => {
      run((e.target as HTMLElement).closest<HTMLElement>('button')?.dataset.a);
    });
    this.onKey = (e: KeyboardEvent) => {
      if (!this.el.classList.contains('show-card')) return;
      if (e.key === 'Enter') { e.preventDefault(); run(actions.next && nextUnlocked ? 'next' : 'retry'); }
      else if (e.code === 'KeyR') run('retry');
      else if (e.code === 'KeyL') run('levels');
    };
    window.addEventListener('keydown', this.onKey);

    // Sequence: hero text → (celebration) → card.
    requestAnimationFrame(() => this.el.classList.add('show-hero'));
    if (won) {
      raceSfx.fanfare();
      this.fx = new Celebration(this.el.querySelector<HTMLCanvasElement>('.rr-fx')!);
      this.fx.start();
      window.setTimeout(() => this.el.classList.add('show-card'), 3200);
    } else {
      if (!result.wrecked) raceSfx.finish();
      window.setTimeout(() => this.el.classList.add('show-card'), result.wrecked ? 1200 : 1500);
    }
  }

  dispose(): void {
    clearInterval(this.standingsTimer);
    window.removeEventListener('keydown', this.onKey);
    this.fx?.stop();
    this.el.remove();
  }
}

interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number; spin: number; rot: number; kind: 'confetti' | 'spark' }

const PALETTE = ['#ffd23f', '#ff4d6d', '#4dd0ff', '#7dff6a', '#ffffff', '#c58bff', '#ff9a3d'];

/** Confetti cannons and fireworks on a 2D canvas over the game. */
class Celebration {
  private ctx: CanvasRenderingContext2D;
  private parts: Particle[] = [];
  private raf = 0;
  private last = 0;
  private t = 0;
  private nextFirework = 0.3;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  start(): void {
    this.resize();
    // Two confetti cannons from the bottom corners.
    const w = this.canvas.width, h = this.canvas.height;
    for (let i = 0; i < 260; i++) {
      const left = i % 2 === 0;
      const a = (left ? -60 : -120) * (Math.PI / 180) + (Math.random() - 0.5) * 0.7;
      const sp = (0.7 + Math.random() * 0.6) * h * 1.3;
      this.parts.push({
        x: left ? w * 0.02 : w * 0.98, y: h, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: 4 + Math.random() * 2.5,
        color: PALETTE[i % PALETTE.length]!, size: 5 + Math.random() * 7, spin: (Math.random() - 0.5) * 14, rot: Math.random() * 6, kind: 'confetti',
      });
    }
    this.last = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.step(dt);
    };
    this.raf = requestAnimationFrame(loop);
    window.addEventListener('resize', this.resize);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resize);
  }

  private resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(window.innerWidth * dpr);
    this.canvas.height = Math.round(window.innerHeight * dpr);
  };

  private firework(): void {
    const w = this.canvas.width, h = this.canvas.height;
    const x = w * (0.15 + Math.random() * 0.7), y = h * (0.12 + Math.random() * 0.3);
    const color = PALETTE[Math.floor(Math.random() * PALETTE.length)]!;
    const n = 70;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const sp = (0.18 + Math.random() * 0.12) * h;
      this.parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: 1.3 + Math.random() * 0.5, color, size: 2.2, spin: 0, rot: 0, kind: 'spark' });
    }
    raceSfx.firework();
  }

  private step(dt: number): void {
    this.t += dt;
    // Fireworks for the first ~9 s, then a gentle trickle of confetti from the top.
    if (this.t < 9) {
      this.nextFirework -= dt;
      if (this.nextFirework <= 0) { this.firework(); this.nextFirework = 0.45 + Math.random() * 0.5; }
    }
    if (this.t > 2 && this.parts.length < 160 && Math.random() < 0.5) {
      const w = this.canvas.width;
      this.parts.push({
        x: Math.random() * w, y: -10, vx: (Math.random() - 0.5) * 60, vy: 60 + Math.random() * 80, life: 0, max: 8,
        color: PALETTE[Math.floor(Math.random() * PALETTE.length)]!, size: 5 + Math.random() * 6, spin: (Math.random() - 0.5) * 10, rot: 0, kind: 'confetti',
      });
    }
    const g = this.ctx, h = this.canvas.height;
    g.clearRect(0, 0, this.canvas.width, h);
    const alive: Particle[] = [];
    for (const p of this.parts) {
      p.life += dt;
      if (p.life > p.max || p.y > h + 40) continue;
      alive.push(p);
      if (p.kind === 'confetti') {
        p.vy += h * 0.55 * dt;
        p.vx *= 1 - 1.6 * dt;
        p.vy *= 1 - 1.1 * dt;
        p.rot += p.spin * dt;
      } else {
        p.vy += h * 0.12 * dt;
        p.vx *= 1 - 1.8 * dt;
        p.vy *= 1 - 1.8 * dt;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const fade = Math.min(1, (p.max - p.life) / 0.6);
      g.globalAlpha = fade;
      g.fillStyle = p.color;
      if (p.kind === 'confetti') {
        g.save();
        g.translate(p.x, p.y);
        g.rotate(p.rot);
        g.fillRect(-p.size / 2, -p.size / 4, p.size, (p.size / 2) * Math.abs(Math.cos(p.rot * 1.7)) + 1);
        g.restore();
      } else {
        g.beginPath();
        g.arc(p.x, p.y, p.size * (0.6 + fade), 0, Math.PI * 2);
        g.fill();
      }
    }
    g.globalAlpha = 1;
    this.parts = alive;
  }
}
