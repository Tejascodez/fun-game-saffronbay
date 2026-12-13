import type { EngineProfile } from './EngineProfiles';

/** Seconds of throttle cut during an upshift. */
const SHIFT_CUT = 0.16;
const UPSHIFT_AT = 0.95; // of redline, under power
const DOWNSHIFT_BELOW = 0.42; // of redline
const LAUNCH_RPM = 0.5; // of redline: clutch slip holds revs up when pulling away
const STOPPED = 0.6; // m/s

export interface EngineState { rpm: number; load: number; gearLabel: string; shifting: boolean }

/**
 * Sound-only gearbox: physics has no gears, so this works out a believable gear and rpm
 * from road speed and throttle. Each gear's top speed spreads the ratios like a real box
 * (tall gears are closer together).
 */
export class Gearbox {
  gear = 1;
  rpm: number;
  load = 0;
  private shiftTimer = 0;
  private limiterPhase = 0;
  private stopped = true;
  private reversing = false;

  constructor(private p: EngineProfile, private topSpeedMs: number, private reverseTopMs: number) {
    this.rpm = p.idleRpm;
  }

  /** Road speed (m/s) at redline in gear g (1-based). */
  gearTop(g: number): number {
    return this.topSpeedMs * 1.06 * Math.pow(g / this.p.gears, 0.7);
  }

  /** rpm the wheels would turn the engine at in gear g. */
  private wheelRpm(g: number, speed: number): number {
    return (speed / this.gearTop(g)) * this.p.redlineRpm;
  }

  /**
   * @param speed forward speed in m/s (negative when reversing)
   * @param throttle 0..1, @param reverse true while the drive logic is in reverse
   */
  update(dt: number, speed: number, throttle: number, reverse: boolean): EngineState {
    const { idleRpm: idle, redlineRpm: red } = this.p;
    dt = Math.min(0.1, Math.max(0, dt)); // the first frame after loading can report a negative step
    this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    this.reversing = reverse || speed < -STOPPED;
    this.stopped = Math.abs(speed) < STOPPED && throttle === 0;
    let target: number;

    if (this.reversing) {
      this.gear = 1;
      target = idle + Math.min(1, Math.abs(speed) / this.reverseTopMs) * (0.6 * red - idle);
    } else if (this.stopped) {
      this.gear = 1;
      target = idle;
    } else {
      const v = Math.max(0, speed);
      if (this.gear < this.p.gears) {
        const now = this.wheelRpm(this.gear, v);
        // Only shift up under power: lifting off holds the gear (engine braking, overrun pops).
        if (throttle > 0 && now > UPSHIFT_AT * red) {
          this.gear++;
          this.shiftTimer = SHIFT_CUT;
        }
      }
      while (this.gear > 1 && this.wheelRpm(this.gear, v) < DOWNSHIFT_BELOW * red && this.wheelRpm(this.gear - 1, v) < 0.88 * red) this.gear--;
      target = Math.max(idle, this.wheelRpm(this.gear, v));
      if (this.gear === 1 && throttle > 0) target = Math.max(target, idle + throttle * (LAUNCH_RPM * red - idle));
    }

    // Rev limiter: bounce off the cut when flat out at redline.
    let limiting = false;
    if (target >= red) {
      this.limiterPhase += dt * 22;
      limiting = true;
      target = red - (Math.sin(this.limiterPhase * Math.PI * 2) > 0 ? 0 : 0.035 * red);
    }

    const rate = target > this.rpm ? (this.shiftTimer > 0 ? 4 : 10) : this.shiftTimer > 0 ? 18 : 7;
    this.rpm += (target - this.rpm) * Math.min(1, rate * dt);
    this.rpm = Math.min(red, Math.max(idle * 0.9, this.rpm));

    const want = this.shiftTimer > 0 ? 0.15 : limiting ? throttle * 0.7 : throttle;
    this.load += (want - this.load) * Math.min(1, dt * 12);
    return { rpm: this.rpm, load: this.load, gearLabel: this.label(), shifting: this.shiftTimer > 0 };
  }

  label(): string {
    if (this.reversing) return 'R';
    if (this.stopped) return 'N';
    return String(this.gear);
  }
}
