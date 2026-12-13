import raw from '../data/vehicles.json';
import { kmhToMs } from '../core/math';

export type VehicleKind = 'car' | 'bike';
export type DriveLayout = 'fwd' | 'rwd' | 'awd';

export interface VehicleStats {
  id: string;
  name: string;
  kind: VehicleKind;
  description: string;
  price: number;
  unlockAfterMission: number;
  drive: DriveLayout;
  massKg: number;
  topSpeedKmh: number;
  zeroTo100s: number;
  reverseTopKmh: number;
  /** Peak braking deceleration in m/s². */
  brakeDecel: number;
  /** Longitudinal tyre grip (≈ friction coefficient). */
  grip: number;
  /** Lateral grip multiplier. */
  sideGrip: number;
  /** Rear grip multiplier while the handbrake is held. */
  handbrakeGripScale: number;
  maxSteerDeg: number;
  /** Speed at which steering lock is halved. */
  steerFalloffKmh: number;
  /** How fast the wheels reach the target angle (rad/s). */
  steerRate: number;
  /** Downforce in N per (m/s)². */
  downforce: number;
  /** Aero drag in N per (m/s)². */
  dragCoeff: number;
  model: {
    /** GLB path, or `procedural:<name>` for models built in code. */
    url: string;
    scale: number;
    wheelNodes: [string, string, string, string];
    /** Hood-camera offset in body space. */
    hoodCam?: [number, number, number];
    /** Default paint colour for procedural models. */
    paint?: string;
    /** For textured models: the palette-texture rectangle [x, y, w, h] (0–1) holding the body paint, recoloured to the chosen colour. */
    paintRegion?: [number, number, number, number];
  };
  /** Factory colours offered on the start screen; the first is the default. */
  colors?: { name: string; hex: string }[];
  chassis: { halfExtents: [number, number, number]; centerY: number; comY: number };
  wheels: {
    radius: number; halfTrack: number; frontZ: number; rearZ: number;
    restLength: number; stiffness: number; compression: number; relaxation: number; maxTravel: number;
  };
  sound: { engine: string };
}

const POSITIVE: (keyof VehicleStats)[] = [
  'massKg', 'topSpeedKmh', 'zeroTo100s', 'reverseTopKmh', 'brakeDecel', 'grip', 'sideGrip',
  'maxSteerDeg', 'steerFalloffKmh', 'steerRate', 'dragCoeff',
];

/** Returns a list of problems; empty means valid. */
export function validateVehicle(v: Partial<VehicleStats>): string[] {
  const errors: string[] = [];
  const id = v.id ?? '<missing id>';
  if (!v.id) errors.push('missing id');
  if (!v.name) errors.push(`${id}: missing name`);
  if (v.kind !== 'car' && v.kind !== 'bike') errors.push(`${id}: kind must be car or bike`);
  if (v.drive !== 'fwd' && v.drive !== 'rwd' && v.drive !== 'awd') errors.push(`${id}: bad drive layout`);
  for (const k of POSITIVE) {
    const n = v[k];
    if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) errors.push(`${id}: ${String(k)} must be > 0`);
  }
  if (typeof v.price !== 'number' || v.price < 0) errors.push(`${id}: price must be >= 0`);
  if (typeof v.handbrakeGripScale !== 'number' || v.handbrakeGripScale <= 0 || v.handbrakeGripScale > 1) {
    errors.push(`${id}: handbrakeGripScale must be in (0, 1]`);
  }
  if (!v.model?.url || v.model.wheelNodes?.length !== 4) errors.push(`${id}: model needs url and 4 wheel nodes`);
  for (const c of v.colors ?? []) if (!/^#[0-9a-f]{6}$/i.test(c.hex)) errors.push(`${id}: colour ${c.name} needs a #rrggbb hex`);
  if (v.wheels && v.wheels.frontZ <= v.wheels.rearZ) errors.push(`${id}: frontZ must be ahead of rearZ`);
  return errors;
}

export function loadVehicleTable(data: { vehicles: unknown[] } = raw as { vehicles: unknown[] }): Map<string, VehicleStats> {
  const table = new Map<string, VehicleStats>();
  for (const entry of data.vehicles) {
    const v = entry as VehicleStats;
    const errors = validateVehicle(v);
    if (errors.length) throw new Error(`Invalid vehicle data:\n${errors.join('\n')}`);
    if (table.has(v.id)) throw new Error(`Duplicate vehicle id ${v.id}`);
    table.set(v.id, v);
  }
  return table;
}

// ---------------------------------------------------------------------------
// Engine model. Force blends from launch force to "just enough to beat drag at vmax":
//   F(v) = m·a0·(1 − r^P) + R(vmax)·r^P,   r = min(v / vmax, 1)
// so net force reaches zero exactly at the listed top speed.
// a0 is solved so a simple 1-D simulation hits the 0–100 km/h figure in the JSON.

const FALLOFF_POWER = 2.2;
const ROLLING_RESIST = 0.012;
const G = 9.81;

export function engineForce(stats: VehicleStats, launchAccel: number, speedMs: number): number {
  const vmax = kmhToMs(stats.topSpeedKmh);
  const rp = Math.pow(Math.min(1, Math.max(0, speedMs) / vmax), FALLOFF_POWER);
  return stats.massKg * launchAccel * (1 - rp) + resistForce(stats, vmax) * rp;
}

export function resistForce(stats: VehicleStats, speedMs: number): number {
  return stats.dragCoeff * speedMs * speedMs + ROLLING_RESIST * stats.massKg * G;
}

/** Time to reach `targetKmh` from rest using the 1-D model (Infinity if never). */
export function simulateAccelTime(stats: VehicleStats, launchAccel: number, targetKmh = 100, dt = 1 / 120): number {
  const target = kmhToMs(targetKmh);
  let v = 0;
  for (let t = 0; t < 120; t += dt) {
    if (v >= target) return t;
    const a = (engineForce(stats, launchAccel, v) - resistForce(stats, v)) / stats.massKg;
    if (a <= 0) return Infinity;
    v += a * dt;
  }
  return Infinity;
}

const launchCache = new Map<string, number>();

/** Bisection on a0 so the 1-D model matches the JSON 0–100 time. */
export function launchAccelFor(stats: VehicleStats): number {
  const cached = launchCache.get(stats.id);
  if (cached !== undefined) return cached;
  let lo = 0.5, hi = 40;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (simulateAccelTime(stats, mid) > stats.zeroTo100s) lo = mid; else hi = mid;
  }
  const a0 = (lo + hi) / 2;
  launchCache.set(stats.id, a0);
  return a0;
}
