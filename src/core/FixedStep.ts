/**
 * Fixed-timestep accumulator. Physics always advances in `step`-sized slices so
 * handling is identical at 30, 60 or 144 FPS. Returns how many steps to run and
 * the interpolation factor (0..1) for rendering between the last two states.
 */
export class FixedStep {
  private acc = 0;

  constructor(
    readonly step = 1 / 60,
    /** Cap on steps per frame so a long stall doesn't cause a spiral of death. */
    readonly maxSteps = 5,
  ) {}

  advance(frameDt: number): { steps: number; alpha: number } {
    const dt = Number.isFinite(frameDt) && frameDt > 0 ? frameDt : 0;
    this.acc += Math.min(dt, this.step * this.maxSteps);
    let steps = 0;
    while (this.acc >= this.step - 1e-9 && steps < this.maxSteps) {
      this.acc -= this.step;
      steps++;
    }
    if (steps === this.maxSteps) this.acc = Math.min(this.acc, this.step);
    return { steps, alpha: Math.max(0, Math.min(1, this.acc / this.step)) };
  }

  reset(): void {
    this.acc = 0;
  }
}
