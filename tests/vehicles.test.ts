import { describe, expect, it } from 'vitest';
import { kmhToMs } from '../src/core/math';
import { COAST_BRAKE, resolveDrive, steerLimit } from '../src/vehicles/DriveLogic';
import {
  type VehicleStats, launchAccelFor, loadVehicleTable, resistForce, simulateAccelTime, validateVehicle,
} from '../src/vehicles/VehicleStats';

const table = loadVehicleTable();
const sparrow = table.get('sparrow') as VehicleStats;
const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false };

describe('vehicle data', () => {
  it('loads and validates every vehicle in vehicles.json', () => {
    expect(table.size).toBeGreaterThan(0);
    for (const v of table.values()) expect(validateVehicle(v)).toEqual([]);
  });

  it('starter car is free and unlocked from the start', () => {
    expect(sparrow.price).toBe(0);
    expect(sparrow.unlockAfterMission).toBe(0);
  });

  it('rejects bad data', () => {
    const bad = { ...sparrow, massKg: -5, kind: 'boat' } as unknown as VehicleStats;
    const errs = validateVehicle(bad);
    expect(errs.some((e) => e.includes('massKg'))).toBe(true);
    expect(errs.some((e) => e.includes('kind'))).toBe(true);
  });

  it('rejects duplicate ids', () => {
    expect(() => loadVehicleTable({ vehicles: [sparrow, sparrow] })).toThrow(/Duplicate/);
  });
});

describe('engine calibration', () => {
  for (const v of table.values()) {
    it(`${v.id}: 0-100 matches the JSON within 2%`, () => {
      const t = simulateAccelTime(v, launchAccelFor(v));
      expect(Math.abs(t - v.zeroTo100s) / v.zeroTo100s).toBeLessThan(0.02);
    });
    it(`${v.id}: reaches at least 90% of listed top speed`, () => {
      expect(simulateAccelTime(v, launchAccelFor(v), v.topSpeedKmh * 0.9)).toBeLessThan(60);
    });
  }
});

describe('resolveDrive', () => {
  const a0 = launchAccelFor(sparrow);
  it('accelerates forward on throttle', () => {
    const c = resolveDrive({ ...idle, throttle: 1 }, 0, sparrow, a0);
    expect(c.force).toBeGreaterThan(0);
    expect(c.gear).toBe('D');
  });
  it('brakes when S is held while moving forward', () => {
    const c = resolveDrive({ ...idle, brake: 1 }, 20, sparrow, a0);
    expect(c.force).toBe(0);
    expect(c.brake).toBe(1);
  });
  it('reverses when S is held at a standstill', () => {
    const c = resolveDrive({ ...idle, brake: 1 }, 0, sparrow, a0);
    expect(c.force).toBeLessThan(0);
    expect(c.gear).toBe('R');
  });
  it('limits reverse speed', () => {
    const c = resolveDrive({ ...idle, brake: 1 }, -kmhToMs(sparrow.reverseTopKmh) - 1, sparrow, a0);
    expect(c.force).toBeCloseTo(0);
  });
  it('throttle while rolling backwards brakes first', () => {
    const c = resolveDrive({ ...idle, throttle: 1 }, -5, sparrow, a0);
    expect(c.force).toBe(0);
    expect(c.brake).toBe(1);
  });
  it('coasts with light engine braking', () => {
    expect(resolveDrive(idle, 10, sparrow, a0).brake).toBe(COAST_BRAKE);
  });
  it('engine force only balances drag at top speed (net zero)', () => {
    const v = kmhToMs(sparrow.topSpeedKmh);
    const c = resolveDrive({ ...idle, throttle: 1 }, v, sparrow, a0);
    expect(c.force - resistForce(sparrow, v)).toBeCloseTo(0);
    const faster = resolveDrive({ ...idle, throttle: 1 }, v * 1.1, sparrow, a0);
    expect(faster.force - resistForce(sparrow, v * 1.1)).toBeLessThan(0);
  });
  it('steering lock shrinks with speed', () => {
    expect(steerLimit(sparrow, 30)).toBeLessThan(steerLimit(sparrow, 0));
    expect(steerLimit(sparrow, kmhToMs(sparrow.steerFalloffKmh))).toBeCloseTo(steerLimit(sparrow, 0) / 2);
  });
});
