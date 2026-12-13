import type { Action, DriveInput } from '../core/InputMap';

/**
 * On-screen controls for phones and tablets (multi-touch):
 *  - left thumb: drag anywhere in the steering pad; steering follows the horizontal offset
 *    from where the thumb landed (analog, springs back to centre on release)
 *  - right thumb: GAS and BRAKE pedals (slide between them without lifting)
 *  - top-right: camera, reset, map and sound buttons
 *
 * Writes into `drive` and reports one-shot actions through `onAction`.
 */
export class TouchControls {
  readonly drive: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  private root: HTMLElement;
  private knob: HTMLElement;
  private steerId: number | null = null;
  private steerX0 = 0;
  /** Pointer id → pedal it is on. */
  private pedals = new Map<number, 'gas' | 'brake' | null>();

  constructor(parent: HTMLElement, private onAction: (a: Action) => void) {
    this.root = document.createElement('div');
    this.root.className = 'touch';
    this.root.innerHTML = `
      <div class="t-steer" id="t-steer"><div class="t-track"><span>◀</span><div class="t-knob" id="t-knob"></div><span>▶</span></div></div>
      <div class="t-pedals">
        <div class="t-pedal t-brake" data-pedal="brake">BRAKE</div>
        <div class="t-pedal t-gas" data-pedal="gas">GAS</div>
      </div>
      <div class="t-buttons">
        <button class="t-btn" data-action="camera" aria-label="Change camera">CAM</button>
        <button class="t-btn" data-action="reset" aria-label="Reset">↺</button>
        <button class="t-btn" data-action="map" aria-label="Map">MAP</button>
        <button class="t-btn" data-action="mute" aria-label="Sound on or off">♪</button>
      </div>`;
    parent.appendChild(this.root);
    this.knob = this.root.querySelector('#t-knob')!;

    const steer = this.root.querySelector<HTMLElement>('#t-steer')!;
    steer.addEventListener('pointerdown', (e) => {
      if (this.steerId !== null) return;
      this.steerId = e.pointerId;
      this.steerX0 = e.clientX;
      steer.setPointerCapture(e.pointerId);
      this.setSteer(0);
      e.preventDefault();
    });
    steer.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.steerId) return;
      const range = Math.min(90, window.innerWidth * 0.12);
      this.setSteer(Math.max(-1, Math.min(1, (e.clientX - this.steerX0) / range)));
    });
    const endSteer = (e: PointerEvent) => {
      if (e.pointerId !== this.steerId) return;
      this.steerId = null;
      this.setSteer(0);
    };
    steer.addEventListener('pointerup', endSteer);
    steer.addEventListener('pointercancel', endSteer);

    // Pedals: track every finger on the pedal area so sliding from GAS to BRAKE works.
    const pedalArea = this.root.querySelector<HTMLElement>('.t-pedals')!;
    const pedalAt = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      return (el?.dataset.pedal as 'gas' | 'brake' | undefined) ?? null;
    };
    pedalArea.addEventListener('pointerdown', (e) => {
      pedalArea.setPointerCapture(e.pointerId);
      this.pedals.set(e.pointerId, pedalAt(e.clientX, e.clientY));
      this.syncPedals();
      e.preventDefault();
    });
    pedalArea.addEventListener('pointermove', (e) => {
      if (!this.pedals.has(e.pointerId)) return;
      this.pedals.set(e.pointerId, pedalAt(e.clientX, e.clientY));
      this.syncPedals();
    });
    const endPedal = (e: PointerEvent) => { this.pedals.delete(e.pointerId); this.syncPedals(); };
    pedalArea.addEventListener('pointerup', endPedal);
    pedalArea.addEventListener('pointercancel', endPedal);

    for (const b of this.root.querySelectorAll<HTMLElement>('.t-btn')) {
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.onAction(b.dataset.action as Action);
      });
    }
    // Losing focus (call, notification) must not leave the throttle stuck on.
    window.addEventListener('blur', () => this.release());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.release(); });
  }

  private setSteer(v: number): void {
    this.drive.steer = v;
    this.knob.style.transform = `translate(calc(-50% + ${v * 62}px), -50%)`;
  }

  private syncPedals(): void {
    const on = new Set(this.pedals.values());
    this.drive.throttle = on.has('gas') ? 1 : 0;
    this.drive.brake = on.has('brake') ? 1 : 0;
    for (const el of this.root.querySelectorAll<HTMLElement>('.t-pedal')) {
      el.classList.toggle('on', on.has(el.dataset.pedal as 'gas' | 'brake'));
    }
  }

  private release(): void {
    this.pedals.clear();
    this.steerId = null;
    this.setSteer(0);
    this.syncPedals();
  }
}
