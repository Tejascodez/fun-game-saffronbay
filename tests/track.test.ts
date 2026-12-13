import { describe, expect, it } from 'vitest';
import { TrackPath, layoutCurve } from '../src/race/TrackPath';
import { LAYOUTS } from '../src/world/TrackLayouts';

describe('track layouts', () => {
  for (const layout of Object.values(LAYOUTS)) {
    const path = new TrackPath(layoutCurve(layout.points), 7);

    it(`${layout.id}: stays inside the world`, () => {
      for (let i = 0; i < path.count; i++) {
        expect(Math.abs(path.x[i]!)).toBeLessThan(540);
        expect(Math.abs(path.z[i]!)).toBeLessThan(540);
      }
    });

    it(`${layout.id}: sections that are far apart along the lap are far apart on the ground`, () => {
      let worst = Infinity;
      for (let i = 0; i < path.count; i += 2) {
        for (let j = 0; j < path.count; j += 2) {
          let gap = Math.abs(i - j) * path.ds;
          gap = Math.min(gap, path.length - gap);
          if (gap < 120) continue;
          worst = Math.min(worst, Math.hypot(path.x[i]! - path.x[j]!, path.z[i]! - path.z[j]!));
        }
      }
      expect(worst).toBeGreaterThan(34);
    });

    it(`${layout.id}: no corner tighter than ~14 m radius`, () => {
      let k = 0;
      for (let i = 0; i < path.count; i++) k = Math.max(k, Math.abs(path.curvature[i]!));
      expect(1 / k).toBeGreaterThan(14);
    });
  }

  it('projects points back onto the lap', () => {
    const path = new TrackPath(layoutCurve(LAYOUTS.bay.points), 7);
    const p = path.pointAt(400, 3);
    const pr = path.project(p.x, p.z);
    expect(pr.s).toBeCloseTo(400, 0);
    expect(pr.lateral).toBeCloseTo(3, 0);
    // Local search from a nearby hint finds the same spot.
    expect(path.project(p.x, p.z, pr.idx + 10).idx).toBe(pr.idx);
  });

  it('speed profile brakes before slow corners', () => {
    const path = new TrackPath(layoutCurve(LAYOUTS.needle.points), 5);
    const v = path.speedProfile(12, 9, 5, 80);
    let lo = Infinity, hi = 0;
    for (const s of v) { lo = Math.min(lo, s); hi = Math.max(hi, s); }
    expect(lo).toBeLessThan(25);
    expect(hi).toBeGreaterThan(50);
    // Never asks for more than the brakes can do between neighbouring samples.
    for (let i = 0; i < path.count; i++) {
      const next = v[path.wrap(i + 1)]!;
      expect(v[i]! ** 2 - next ** 2).toBeLessThanOrEqual(2 * 9 * path.ds + 1e-3);
    }
  });
});
