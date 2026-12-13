import { describe, expect, it } from 'vitest';
import { LEVELS } from '../src/race/Levels';
import { fieldModels, planField } from '../src/race/Race';
import { planFeatures } from '../src/race/TrackFeatures';
import { TrackPath, layoutCurve } from '../src/race/TrackPath';
import { WALL } from '../src/race/TrackWalls';
import { loadVehicleTable } from '../src/vehicles/VehicleStats';
import { LAYOUTS } from '../src/world/TrackLayouts';
import { simulateRace } from './raceSim';

describe('levels', () => {
  it('has 10 levels with 3–5 bots and rising difficulty', () => {
    expect(LEVELS.map((l) => l.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (const l of LEVELS) {
      expect(l.bots.length).toBeGreaterThanOrEqual(3);
      expect(l.bots.length).toBeLessThanOrEqual(5);
    }
    for (let i = 1; i < LEVELS.length; i++) {
      expect(LEVELS[i]!.skill).toBeGreaterThanOrEqual(LEVELS[i - 1]!.skill);
      expect(LEVELS[i]!.difficulty).toBeGreaterThan(LEVELS[i - 1]!.difficulty);
    }
  });

  it('bots get faster and sharper with the level', () => {
    const table = loadVehicleTable();
    const models = [table.get('sparrow')!, table.get('vanta')!];
    const avg = (id: number, k: 'pace' | 'latAccel') => {
      const level = { ...LEVELS[id - 1]!, grip: 1, bots: ['balanced' as const] };
      return planField(level, table.get('sparrow')!, models)[0]!.tuning[k];
    };
    expect(avg(10, 'pace')).toBeGreaterThan(avg(1, 'pace'));
    expect(avg(10, 'latAccel')).toBeGreaterThan(avg(1, 'latAccel'));
  });

  it('bikes race bikes, cars race cars (traffic matches too)', () => {
    const table = loadVehicleTable();
    const level = LEVELS[2]!; // has traffic
    for (const v of table.values()) {
      const m = fieldModels(v, table);
      const specs = planField(level, v, m.bots, m.traffic);
      for (const s of specs) expect(s.stats.kind).toBe(v.kind);
    }
    const bikeBots = planField(level, table.get('tempest')!, fieldModels(table.get('tempest')!, table).bots).filter((s) => !s.traffic);
    expect(bikeBots[0]!.stats.model.url).toBe(table.get('tempest')!.model.url);
    expect(new Set(bikeBots.map((s) => s.stats.model.url)).size).toBeGreaterThan(1);
  });

  it('obstacles always leave a car-wide gap and stay off the start straight', () => {
    for (const l of LEVELS.filter((x) => x.obstacles)) {
      const path = new TrackPath(layoutCurve(LAYOUTS[l.layout].points), l.width / 2);
      const { obstacles } = planFeatures(path, { obstaclesPerKm: l.obstacles!, boosts: l.boosts ?? 0, seed: l.id * 977 });
      expect(obstacles.length).toBeGreaterThan(0);
      for (const o of obstacles) {
        const left = path.halfWidth - (o.lateral + o.halfWidth);
        const right = o.lateral - o.halfWidth + path.halfWidth;
        expect(Math.max(left, right)).toBeGreaterThanOrEqual(4.5);
        expect(o.s).toBeGreaterThan(100);
        expect(o.s).toBeLessThan(path.length - 60);
      }
    }
  });
});

describe('races (headless physics)', () => {
  // A representative spread: plain, narrow hairpins, obstacles, wet, boosts + 3 laps.
  for (const id of [1, 4, 5, 7, 10]) {
    it(`level ${id}: every car finishes, results add up`, async () => {
      const level = LEVELS[id - 1]!;
      const o = await simulateRace(level, { playerPace: 0.9 });
      expect(o.result).not.toBeNull();
      const r = o.result!;
      expect(r.finished).toBe(true);
      // All bots finish within a sane time, without spending the race being rescued.
      expect(o.finishTimes.every((t) => t !== null)).toBe(true);
      expect(o.respawns).toBeLessThanOrEqual(6);
      // Track walls keep every car on the circuit (centre within the run-off, never past the wall).
      expect(o.maxOffTrack).toBeLessThan(WALL.gap);
      // Placings are unique and the player's place matches the finish order.
      const order = o.finishTimes.map((t, i) => ({ t: t!, i })).sort((a, b) => a.t - b.t);
      expect(r.place).toBe(order.findIndex((x) => x.t === r.time) + 1);
      expect(r.field).toBe(level.bots.length + 1);
      // Distance driven is at least the race length.
      const path = new TrackPath(layoutCurve(LAYOUTS[level.layout].points), level.width / 2);
      expect(r.distance).toBeGreaterThan(level.laps * path.length * 0.97);
    }, 60_000);
  }
});
