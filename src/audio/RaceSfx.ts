import { audioBus } from './AudioBus';

/**
 * Small synthesised race sounds (no audio files): countdown beeps, the start tone,
 * a lap chime, a hit thud and a victory fanfare. Silent until audio is unlocked.
 */
function tone(freq: number, start: number, dur: number, opts: { type?: OscillatorType; gain?: number; slideTo?: number } = {}): void {
  const bus = audioBus();
  if (!bus) return;
  const { ctx, master } = bus;
  const t0 = ctx.currentTime + start;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = opts.type ?? 'square';
  osc.frequency.setValueAtTime(freq, t0);
  if (opts.slideTo) osc.frequency.exponentialRampToValueAtTime(opts.slideTo, t0 + dur);
  const peak = opts.gain ?? 0.18;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

export const raceSfx = {
  countdown(): void { tone(660, 0, 0.18); },
  go(): void { tone(1320, 0, 0.5, { gain: 0.22 }); },
  lap(): void { tone(880, 0, 0.12, { type: 'triangle' }); tone(1175, 0.12, 0.22, { type: 'triangle' }); },
  boost(): void { tone(300, 0, 0.45, { type: 'sawtooth', gain: 0.08, slideTo: 1200 }); },
  hit(): void { tone(120, 0, 0.25, { type: 'triangle', gain: 0.3, slideTo: 50 }); },
  /** Rising arpeggio and a held chord. */
  fanfare(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => tone(f, i * 0.13, 0.22, { type: 'triangle', gain: 0.2 }));
    for (const f of [523.25, 659.25, 783.99, 1046.5]) tone(f, 0.6, 1.4, { type: 'triangle', gain: 0.1 });
    tone(1568, 0.6, 1.2, { type: 'sine', gain: 0.06 });
  },
  /** Gentle two-note result sound for other places. */
  finish(): void { tone(784, 0, 0.2, { type: 'triangle' }); tone(1046.5, 0.2, 0.5, { type: 'triangle' }); },
  firework(): void { tone(90 + Math.random() * 60, 0, 0.35, { type: 'sawtooth', gain: 0.05, slideTo: 40 }); },
};
