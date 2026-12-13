import { describe, expect, it } from 'vitest';
import { ENGINE_PROFILES, engineProfile } from '../src/audio/EngineProfiles';
import { Gearbox } from '../src/audio/Gearbox';
import { loadVehicleTable } from '../src/vehicles/VehicleStats';
import { kmhToMs } from '../src/core/math';

const DT = 1 / 60;

/** Accelerate from rest to top speed over `seconds`, recording the gearbox each frame. */
function sweep(id: string, topKmh: number, seconds = 20) {
  const p = engineProfile(id);
  const box = new Gearbox(p, kmhToMs(topKmh), kmhToMs(30));
  const frames: { v: number; rpm: number; gear: string }[] = [];
  for (let t = 0; t < seconds; t += DT) {
    const v = kmhToMs(topKmh) * Math.min(1, t / (seconds * 0.9));
    const s = box.update(DT, v, 1, false);
    frames.push({ v, rpm: s.rpm, gear: s.gearLabel });
  }
  return { p, frames };
}

describe('engine profiles', () => {
  it('every vehicle has a known engine sound', () => {
    for (const v of loadVehicleTable().values()) expect(ENGINE_PROFILES[v.sound.engine], v.id).toBeDefined();
  });
});

describe('sound gearbox', () => {
  it('idles in neutral when stopped', () => {
    const p = engineProfile('v12');
    const box = new Gearbox(p, kmhToMs(330), kmhToMs(40));
    let s = box.update(DT, 0, 0, false);
    for (let i = 0; i < 120; i++) s = box.update(DT, 0, 0, false);
    expect(s.gearLabel).toBe('N');
    expect(s.rpm).toBeCloseTo(p.idleRpm, -1);
  });

  it('revs up when throttle is pressed at a standstill', () => {
    const p = engineProfile('single_rally');
    const box = new Gearbox(p, kmhToMs(170), kmhToMs(8));
    let s = box.update(DT, 0, 1, false);
    for (let i = 0; i < 60; i++) s = box.update(DT, 0, 1, false);
    expect(s.rpm).toBeGreaterThan(p.idleRpm * 1.5);
    expect(s.gearLabel).toBe('1');
  });

  it.each(Object.keys(ENGINE_PROFILES))('%s shifts up through every gear and stays within idle..redline', (id) => {
    const { p, frames } = sweep(id, 250);
    const gears = new Set(frames.map((f) => f.gear));
    for (let g = 1; g <= p.gears; g++) expect(gears.has(String(g)), `gear ${g}`).toBe(true);
    for (const f of frames) {
      expect(f.rpm).toBeGreaterThanOrEqual(p.idleRpm * 0.9 - 1);
      expect(f.rpm).toBeLessThanOrEqual(p.redlineRpm + 1);
    }
    // Gears only go up during a steady full-throttle run.
    const seq = frames.map((f) => Number(f.gear));
    for (let i = 1; i < seq.length; i++) expect(seq[i]!).toBeGreaterThanOrEqual(seq[i - 1]!);
  });

  it('rpm drops after an upshift', () => {
    const { frames } = sweep('inline4_sport', 299);
    const i = frames.findIndex((f, k) => k > 0 && f.gear === '2' && frames[k - 1]!.gear === '1');
    expect(i).toBeGreaterThan(0);
    expect(frames[i + 20]!.rpm).toBeLessThan(frames[i - 1]!.rpm * 0.9);
  });

  it('shows R and moderate revs when reversing', () => {
    const p = engineProfile('inline4_small');
    const box = new Gearbox(p, kmhToMs(182), kmhToMs(32));
    let s = box.update(DT, -5, 0, true);
    for (let i = 0; i < 60; i++) s = box.update(DT, -5, 0, true);
    expect(s.gearLabel).toBe('R');
    expect(s.rpm).toBeGreaterThan(p.idleRpm);
    expect(s.rpm).toBeLessThan(p.redlineRpm * 0.7);
  });

  it('holds the gear when lifting off at speed', () => {
    const p = engineProfile('v12');
    const box = new Gearbox(p, kmhToMs(330), kmhToMs(40));
    for (let t = 0; t < 8; t += DT) box.update(DT, kmhToMs(200) * Math.min(1, t / 7), 1, false);
    const before = box.label();
    for (let t = 0; t < 0.5; t += DT) box.update(DT, kmhToMs(198), 0, false);
    expect(box.label()).toBe(before);
  });

  it('ignores a negative frame step', () => {
    const box = new Gearbox(engineProfile('v12'), kmhToMs(330), kmhToMs(40));
    const s = box.update(-5, 10, 1, false);
    expect(s.load).toBeGreaterThanOrEqual(0);
  });

  it('downshifts when slowing down', () => {
    const p = engineProfile('twin_adv');
    const box = new Gearbox(p, kmhToMs(215), kmhToMs(8));
    for (let t = 0; t < 12; t += DT) box.update(DT, kmhToMs(200) * Math.min(1, t / 10), 1, false);
    const high = Number(box.label());
    for (let t = 0; t < 6; t += DT) box.update(DT, kmhToMs(200) * Math.max(0.1, 1 - t / 5), 0, false);
    expect(Number(box.label())).toBeLessThan(high);
  });
});
