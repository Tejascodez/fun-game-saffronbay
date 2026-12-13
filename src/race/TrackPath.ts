import * as THREE from 'three';

/** Where a point sits relative to the track. */
export interface TrackProjection {
  /** Nearest sample index. */
  idx: number;
  /** Distance along the lap (m), 0 at the start line. */
  s: number;
  /** Signed offset from the centre line (m), + = left of the driving direction. */
  lateral: number;
}

/** Spline through a layout's control points, the same curve the road mesh is built from. */
export function layoutCurve(points: readonly [number, number][]): THREE.CatmullRomCurve3 {
  return new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, 'centripetal');
}

/**
 * The circuit's centre line sampled every ~2 m, with tangents and signed curvature.
 * Used for race progress (laps, positions), AI steering and speed planning.
 */
export class TrackPath {
  readonly length: number;
  readonly count: number;
  readonly ds: number;
  readonly x: Float32Array;
  readonly z: Float32Array;
  readonly tx: Float32Array;
  readonly tz: Float32Array;
  /** Signed curvature (1/m), + = turning left. Lightly smoothed. */
  readonly curvature: Float32Array;

  constructor(curve: THREE.CatmullRomCurve3, readonly halfWidth: number, spacing = 2) {
    this.length = curve.getLength();
    const n = (this.count = Math.max(16, Math.round(this.length / spacing)));
    this.ds = this.length / n;
    this.x = new Float32Array(n);
    this.z = new Float32Array(n);
    this.tx = new Float32Array(n);
    this.tz = new Float32Array(n);
    const p = new THREE.Vector3(), t = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      curve.getPointAt(i / n, p);
      curve.getTangentAt(i / n, t);
      const l = Math.hypot(t.x, t.z) || 1;
      this.x[i] = p.x;
      this.z[i] = p.z;
      this.tx[i] = t.x / l;
      this.tz[i] = t.z / l;
    }
    const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = this.wrap(i - 1), b = this.wrap(i + 1);
      // Rate of turn of the tangent toward the left normal (tz, -tx).
      const dtx = this.tx[b]! - this.tx[a]!, dtz = this.tz[b]! - this.tz[a]!;
      raw[i] = (dtx * this.tz[i]! - dtz * this.tx[i]!) / (2 * this.ds);
    }
    this.curvature = smooth(raw, 3);
  }

  wrap(i: number): number {
    const n = this.count;
    return ((i % n) + n) % n;
  }

  /** Wraps a lap distance into [0, length). */
  wrapS(s: number): number {
    const L = this.length;
    return ((s % L) + L) % L;
  }

  /** Point at lap distance `s` plus a lateral offset (+ = left), with the heading there. */
  pointAt(s: number, lateral = 0, out = { x: 0, z: 0, tx: 0, tz: 1 }): { x: number; z: number; tx: number; tz: number } {
    const f = this.wrapS(s) / this.ds;
    const i = Math.floor(f) % this.count, j = this.wrap(i + 1), u = f - Math.floor(f);
    const tx = this.tx[i]! + (this.tx[j]! - this.tx[i]!) * u;
    const tz = this.tz[i]! + (this.tz[j]! - this.tz[i]!) * u;
    const l = Math.hypot(tx, tz) || 1;
    out.tx = tx / l;
    out.tz = tz / l;
    out.x = this.x[i]! + (this.x[j]! - this.x[i]!) * u + out.tz * lateral;
    out.z = this.z[i]! + (this.z[j]! - this.z[i]!) * u - out.tx * lateral;
    return out;
  }

  /**
   * Nearest point on the centre line. With a hint (the last known index) only nearby samples
   * are searched, so a car can't "teleport" to a different part of the lap that happens to be
   * close by; pass -1 for a full search.
   */
  project(x: number, z: number, hint = -1, out: TrackProjection = { idx: 0, s: 0, lateral: 0 }): TrackProjection {
    let best = -1, bestD = Infinity;
    if (hint >= 0) {
      const w = 40; // ±80 m
      for (let k = -w; k <= w; k++) {
        const i = this.wrap(hint + k);
        const d = (this.x[i]! - x) ** 2 + (this.z[i]! - z) ** 2;
        if (d < bestD) { bestD = d; best = i; }
      }
    } else {
      for (let i = 0; i < this.count; i++) {
        const d = (this.x[i]! - x) ** 2 + (this.z[i]! - z) ** 2;
        if (d < bestD) { bestD = d; best = i; }
      }
    }
    // Refine between the two neighbouring samples.
    const i = best;
    const dx = x - this.x[i]!, dz = z - this.z[i]!;
    const along = Math.max(-this.ds, Math.min(this.ds, dx * this.tx[i]! + dz * this.tz[i]!));
    out.idx = i;
    out.s = this.wrapS(i * this.ds + along);
    out.lateral = dx * this.tz[i]! - dz * this.tx[i]!;
    return out;
  }

  /** Largest |curvature| over the next `distance` metres from sample i. */
  maxCurvatureAhead(i: number, distance: number): number {
    let k = 0;
    const steps = Math.ceil(distance / this.ds);
    for (let j = 0; j <= steps; j++) k = Math.max(k, Math.abs(this.curvature[this.wrap(i + j)]!));
    return k;
  }

  /**
   * Fastest speed (m/s) at every sample for a car that can corner at `latAccel` m/s²,
   * brake at `brakeDecel` and accelerate at `accel`, capped at `vmax`.
   */
  speedProfile(latAccel: number, brakeDecel: number, accel: number, vmax: number): Float32Array {
    const n = this.count;
    const v = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const k = Math.abs(this.curvature[i]!);
      v[i] = Math.min(vmax, k > 1e-5 ? Math.sqrt(latAccel / k) : vmax);
    }
    // Closed loop: two passes each way settle the wrap-around.
    for (let pass = 0; pass < 2; pass++) {
      for (let j = 2 * n; j > 0; j--) { // backward: brake in time for slower samples ahead
        const i = this.wrap(j - 1), next = this.wrap(j);
        v[i] = Math.min(v[i]!, Math.sqrt(v[next]! ** 2 + 2 * brakeDecel * this.ds));
      }
      for (let j = 0; j < 2 * n; j++) { // forward: can only gain so much speed per metre
        const i = this.wrap(j + 1), prev = this.wrap(j);
        v[i] = Math.min(v[i]!, Math.sqrt(v[prev]! ** 2 + 2 * accel * this.ds));
      }
    }
    return v;
  }

  /**
   * A simple racing line: lateral offset (+ = left) that drifts to the inside of each bend,
   * scaled to stay `margin` metres inside the track edge.
   */
  racingLine(margin: number): Float32Array {
    const n = this.count;
    const room = Math.max(0, this.halfWidth - margin);
    const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const k = this.curvature[i]!;
      // Full inside at ~1/60 m⁻¹, nothing on straights.
      raw[i] = Math.max(-1, Math.min(1, k * 60)) * room;
    }
    // Wide smoothing gives outside → inside → outside through each bend.
    return smooth(raw, Math.round(18 / this.ds));
  }
}

/** Circular box-blur, repeated twice (≈ Gaussian). */
function smooth(src: Float32Array, radius: number): Float32Array {
  const n = src.length;
  let a = src, b = new Float32Array(n);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += a[(((i + k) % n) + n) % n]!;
      b[i] = sum / (2 * radius + 1);
    }
    [a, b] = [b, new Float32Array(n)];
  }
  return a;
}
