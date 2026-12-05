import type { DriveInput } from '../core/InputMap';
import { kmhToMs } from '../core/math';
import { type VehicleStats, engineForce } from './VehicleStats';

export type Gear = 'D' | 'R' | 'N';

export interface DriveCommand {
  /** Total longitudinal force in newtons (negative = reverse). */
  force: number;
  /** Service brake 0..1. */
  brake: number;
  handbrake: boolean;
  gear: Gear;
}

/** Below this speed (m/s) the brake pedal becomes reverse, and throttle while rolling back becomes drive. */
export const DIRECTION_SWITCH_SPEED = 1.0;
/** Light engine braking when no pedal is pressed, as a fraction of full brakes. */
export const COAST_BRAKE = 0.04;

/**
 * Turns pedal input into engine force and brake demand.
 * S brakes while moving forward and reverses once (nearly) stopped, like most driving games.
 */
export function resolveDrive(input: DriveInput, forwardSpeed: number, stats: VehicleStats, launchAccel: number): DriveCommand {
  const { throttle, brake, handbrake } = input;
  const v = forwardSpeed;
  const reverseForce = stats.massKg * launchAccel * 0.6;
  const reverseTop = kmhToMs(stats.reverseTopKmh);

  if (brake > 0 && v > DIRECTION_SWITCH_SPEED) {
    return { force: 0, brake, handbrake, gear: 'D' };
  }
  if (throttle > 0 && v < -DIRECTION_SWITCH_SPEED) {
    return { force: 0, brake: throttle, handbrake, gear: 'R' };
  }
  if (brake > 0 && throttle === 0) {
    const limit = v < -reverseTop ? 0 : 1;
    return { force: -reverseForce * brake * limit, brake: 0, handbrake, gear: 'R' };
  }
  if (throttle > 0) {
    return { force: engineForce(stats, launchAccel, v) * throttle, brake: 0, handbrake, gear: 'D' };
  }
  return { force: 0, brake: COAST_BRAKE, handbrake, gear: Math.abs(v) < 0.3 ? 'N' : v > 0 ? 'D' : 'R' };
}

/** Max steering angle (rad) at a given speed. Lock is halved at steerFalloffKmh. */
export function steerLimit(stats: VehicleStats, speedMs: number): number {
  const max = (stats.maxSteerDeg * Math.PI) / 180;
  return max / (1 + Math.abs(speedMs) / kmhToMs(stats.steerFalloffKmh));
}
