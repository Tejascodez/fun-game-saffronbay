import { describe, expect, it } from 'vitest';
import { PAD, applyDeadzone, keyboardDrive, mergeDrive, padDrive } from '../src/core/InputMap';

describe('keyboard mapping', () => {
  it('maps WASD and arrows', () => {
    expect(keyboardDrive(new Set(['KeyW', 'KeyD']))).toEqual({ throttle: 1, brake: 0, steer: 1, handbrake: false });
    expect(keyboardDrive(new Set(['ArrowDown', 'ArrowLeft', 'Space']))).toEqual({ throttle: 0, brake: 1, steer: -1, handbrake: true });
  });
  it('opposite steer keys cancel', () => {
    expect(keyboardDrive(new Set(['KeyA', 'KeyD'])).steer).toBe(0);
  });
});

describe('gamepad mapping', () => {
  it('applies deadzone and rescales', () => {
    expect(applyDeadzone(0.1)).toBe(0);
    expect(applyDeadzone(1)).toBe(1);
    expect(applyDeadzone(-1)).toBe(-1);
    expect(applyDeadzone(0.575)).toBeCloseTo(0.5, 5);
  });
  it('reads triggers, stick and A', () => {
    const buttons = new Array(17).fill(0);
    buttons[PAD.RT] = 0.8; buttons[PAD.LT] = 0.2; buttons[PAD.A] = 1;
    const d = padDrive({ axes: [-1, 0, 0, 0], buttons });
    expect(d).toEqual({ throttle: 0.8, brake: 0.2, steer: -1, handbrake: true });
  });
  it('merge keeps the strongest input', () => {
    const m = mergeDrive({ throttle: 1, brake: 0, steer: 0.2, handbrake: false }, { throttle: 0.5, brake: 0.3, steer: -0.9, handbrake: true });
    expect(m).toEqual({ throttle: 1, brake: 0.3, steer: -0.9, handbrake: true });
  });
});

import { northMarker, worldToMap } from '../src/world/MapData';

describe('map projection', () => {
  it('puts world origin at the image centre', () => {
    expect(worldToMap(0, 0, 600, 1200)).toEqual([600, 600]);
  });
  it('north (+Z) is up and the car-left side (+X) is screen-left', () => {
    const [, yNorth] = worldToMap(0, 100, 600, 1200);
    const [xLeft] = worldToMap(100, 0, 600, 1200);
    expect(yNorth).toBeLessThan(600);
    expect(xLeft).toBeLessThan(600);
  });
  it('north marker is at the top when facing north', () => {
    const [nx, ny] = northMarker(0);
    expect(nx).toBeCloseTo(0);
    expect(ny).toBeCloseTo(-1);
  });
  it('north marker is on the right when facing +X (north is then on the car\'s right)', () => {
    const [nx, ny] = northMarker(Math.PI / 2);
    expect(nx).toBeCloseTo(1);
    expect(ny).toBeCloseTo(0);
  });
});

import { ACTIONS, pickAction } from '../src/world/Crowd';

describe('crowd actions', () => {
  it('maps every random value to a valid action', () => {
    for (let r = 0; r < 1; r += 0.01) {
      const a = pickAction(r);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(ACTIONS.length);
    }
  });
  it('uses every action somewhere in the range', () => {
    const seen = new Set<number>();
    for (let r = 0; r < 1; r += 0.001) seen.add(pickAction(r));
    expect(seen.size).toBe(ACTIONS.length);
  });
});
