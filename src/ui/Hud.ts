
const ARC_START = 135, ARC_SWEEP = 270, R = 84;

function arcPath(fraction: number): string {
  const f = Math.max(0.0001, Math.min(1, fraction));
  const a0 = (ARC_START * Math.PI) / 180;
  const a1 = ((ARC_START + ARC_SWEEP * f) * Math.PI) / 180;
  const x0 = 100 + R * Math.cos(a0), y0 = 100 + R * Math.sin(a0);
  const x1 = 100 + R * Math.cos(a1), y1 = 100 + R * Math.sin(a1);
  const large = ARC_SWEEP * f > 180 ? 1 : 0;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${R} ${R} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

/** Phase-1 HUD: speedometer, gear, controls help, perf stats, toasts. */
export class Hud {
  private num: HTMLElement;
  private gear: HTMLElement;
  private coinsEl: HTMLElement;
  private arc: SVGPathElement;
  private stats: HTMLElement;
  private toastEl: HTMLElement;
  private help: HTMLElement;
  private toastTimer = 0;
  private lastSpeed = -1;

  constructor(root: HTMLElement, private maxKmh: number) {
    root.innerHTML = `
      <div class="title">SAFFRON <span>BAY</span> · test track</div>
      <div class="panel stats" id="hud-stats"></div>
      <div class="panel coins" id="hud-coins" title="Coins: 1 for every 10 m driven"></div>
      <div class="panel help" id="hud-help">
        <div><b>W / ↑</b>accelerate</div>
        <div><b>S / ↓</b>brake · reverse</div>
        <div><b>A D</b>steer</div>
        <div><b>Space</b>handbrake</div>
        <div><b>C</b>camera · <b style="min-width:0">R</b> reset</div>
        <div><b>M</b>full map</div>
        <div><b>V</b>engine sound on / off</div>
        <div><b>Esc / P</b>pause (races)</div>
        <div class="hint">H hides this · gamepad: RT/LT, stick, A, Y, Back, D-pad ↓</div>
      </div>
      <div class="toast" id="hud-toast"></div>
      <div class="speedo">
        <svg viewBox="0 0 200 200">
          <path d="${arcPath(1)}" stroke="rgba(255,255,255,.14)" stroke-width="10" fill="none" stroke-linecap="round"/>
          <path id="hud-arc" d="${arcPath(0)}" stroke="var(--hud-accent)" stroke-width="10" fill="none" stroke-linecap="round"/>
        </svg>
        <div class="value"><div class="num" id="hud-num">0</div><div class="unit">KM/H</div></div>
        <div class="gear" id="hud-gear">N</div>
      </div>`;
    const q = <T extends Element>(id: string) => root.querySelector<T>(`#${id}`)!;
    this.num = q('hud-num');
    this.gear = q('hud-gear');
    this.arc = q<SVGPathElement>('hud-arc');
    this.stats = q('hud-stats');
    this.coinsEl = q('hud-coins');
    this.toastEl = q('hud-toast');
    this.help = q('hud-help');
    window.addEventListener('keydown', (e) => { if (e.code === 'KeyH') this.help.classList.toggle('hidden'); });
  }

  /** @param gear label to show: N, R or a gear number. */
  update(dt: number, speedKmh: number, gear: string): void {
    const s = Math.round(Math.abs(speedKmh));
    if (s !== this.lastSpeed) {
      this.lastSpeed = s;
      this.num.textContent = String(s);
      this.arc.setAttribute('d', arcPath(s / this.maxKmh));
      this.arc.style.opacity = s === 0 ? '0' : '1';
    }
    if (this.gear.textContent !== gear) this.gear.textContent = gear;
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.remove('show');
    }
  }

  setCoins(coins: number): void {
    const text = `◉ ${Math.floor(coins).toLocaleString('en-US')}`;
    if (this.coinsEl.textContent !== text) this.coinsEl.textContent = text;
  }

  /** Top-left title (race mode shows the level). */
  setTitle(html: string): void {
    const el = this.help.parentElement?.querySelector('.title');
    if (el) el.innerHTML = html;
  }

  /** Race mode: start with the controls help tucked away (H shows it). */
  hideHelp(): void {
    this.help.classList.add('hidden');
  }

  setStats(text: string): void {
    this.stats.textContent = text;
  }

  toast(text: string, seconds = 1.4): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    this.toastTimer = seconds;
  }
}
