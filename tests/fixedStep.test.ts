import { describe, expect, it } from 'vitest';
import { FixedStep } from '../src/core/FixedStep';

describe('FixedStep', () => {
  it('runs one step per 60 Hz frame', () => {
    const s = new FixedStep(1 / 60);
    expect(s.advance(1 / 60).steps).toBe(1);
  });

  it('accumulates small frames (144 Hz)', () => {
    const s = new FixedStep(1 / 60);
    let total = 0;
    for (let i = 0; i < 144; i++) total += s.advance(1 / 144).steps;
    expect(total).toBeGreaterThanOrEqual(59);
    expect(total).toBeLessThanOrEqual(60);
  });

  it('caps steps after a long stall', () => {
    const s = new FixedStep(1 / 60, 5);
    expect(s.advance(2).steps).toBe(5);
    expect(s.advance(0).steps).toBeLessThanOrEqual(1);
  });

  it('returns alpha in [0, 1] and ignores bad input', () => {
    const s = new FixedStep(1 / 60);
    const r = s.advance(0.025);
    expect(r.alpha).toBeGreaterThanOrEqual(0);
    expect(r.alpha).toBeLessThanOrEqual(1);
    expect(s.advance(Number.NaN).steps).toBe(0);
    expect(s.advance(-1).steps).toBe(0);
  });
});
