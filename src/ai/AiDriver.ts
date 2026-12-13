import type { DriveInput } from '../core/InputMap';
import { approach, clamp } from '../core/math';
import type { TrackPath } from '../race/TrackPath';
import { steerLimit } from '../vehicles/DriveLogic';
import type { VehicleStats } from '../vehicles/VehicleStats';

export type DriverStyle = 'aggressive' | 'balanced' | 'defensive' | 'competitive' | 'traffic' | 'cooldown';

/** What a driver can see of any car on track (itself included). */
export interface TrackAgent {
  id: number;
  /** Lap distance (m). */
  s: number;
  /** Total race progress (m); laps × length + s. */
  progress: number;
  lateral: number;
  /** Speed along the track (m/s). */
  speed: number;
  isPlayer: boolean;
  /** Not racing (traffic) or already finished: give way, don't fight. */
  passive: boolean;
  /** Out of the race and non-solid (a wreck): ignore it entirely. */
  ghost?: boolean;
}

/** A static thing on the road to steer around, or a pad to drive over. */
export interface TrackFeature { s: number; lateral: number; halfWidth: number; length: number }

export interface DriverContext {
  path: TrackPath;
  agents: readonly TrackAgent[];
  obstacles: readonly TrackFeature[];
  boosts: readonly TrackFeature[];
  /** False during the countdown. */
  racing: boolean;
}

export interface DriverTuning {
  style: DriverStyle;
  /** Fraction of the planned speed it actually drives at. */
  pace: number;
  /** Cornering acceleration it plans for (m/s²). */
  latAccel: number;
  /** Braking it plans for (m/s²). */
  brakeDecel: number;
  /** Personal offset from the racing line, so bots don't all queue nose-to-tail (m). */
  laneBias: number;
  /** Time gap it keeps to a car it can't pass (s). */
  followTime: number;
  /** How willing it is to dive past (0..1). */
  passEagerness: number;
  /** Lateral clearance it wants from other cars (m). */
  clearance: number;
  /** Steering wobble amplitude for less skilled drivers (rad). */
  sloppiness: number;
}

/** Car half width + a little: two cars closer than this laterally overlap. */
const CAR_SPAN = 2.3;

/**
 * Drives one car around the circuit: pure-pursuit steering toward a point on its chosen
 * lane, speed from a precomputed corner/brake profile, plus traffic awareness for following,
 * overtaking, blocking and dodging obstacles. It outputs the same DriveInput a player does,
 * so bots use exactly the same car physics.
 */
export class AiDriver {
  /** Current lateral target (m, + = left), eased toward the desired lane. */
  lane: number;
  private profile: Float32Array;
  private line: Float32Array;
  private stuckT = 0;
  private reverseT = 0;
  /** Phase of the steering wobble; seeded so races replay identically. */
  private wobble: number;
  /** Side chosen for each obstacle in range (+1 left / −1 right), so it doesn't flip-flop. */
  private dodge = new Map<number, number>();
  private input: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  /** Debug: what it is doing (shown nowhere in the UI). */
  intent = 'grid';

  constructor(
    readonly stats: VehicleStats,
    private path: TrackPath,
    public tuning: DriverTuning,
    launchAccel: number,
    seed = 0,
  ) {
    this.wobble = (seed * 37.13) % 100;
    const vmax = (stats.topSpeedKmh / 3.6) * 1.02;
    this.profile = path.speedProfile(tuning.latAccel, tuning.brakeDecel, Math.max(3, launchAccel * 0.55), vmax);
    this.line = path.racingLine(2.2);
    this.lane = 0;
  }

  /** Start fresh (new race, or after being put back on track). */
  reset(lateral: number): void {
    this.lane = lateral;
    this.stuckT = 0;
    this.reverseT = 0;
    this.dodge.clear();
  }

  /** Re-plan for new tuning (e.g. switching to a cool-down lap). */
  retune(tuning: DriverTuning, launchAccel: number): void {
    this.tuning = tuning;
    const vmax = (this.stats.topSpeedKmh / 3.6) * 1.02;
    this.profile = this.path.speedProfile(tuning.latAccel, tuning.brakeDecel, Math.max(3, launchAccel * 0.55), vmax);
  }

  /**
   * @param me this car's track state
   * @param pose car position, heading (unit forward x/z) and forward speed
   */
  update(dt: number, me: TrackAgent, pose: { x: number; z: number; fx: number; fz: number; v: number }, ctx: DriverContext): DriveInput {
    const { path } = ctx;
    const t = this.tuning;
    const inp = this.input;
    const v = pose.v;
    const hw = path.halfWidth;
    const limit = Math.max(0.5, hw - 1.25);

    if (!ctx.racing) {
      inp.throttle = 0; inp.brake = 0; inp.steer = 0; inp.handbrake = true;
      this.intent = 'grid';
      return inp;
    }
    inp.handbrake = false;

    // ---- Where to be across the road ----
    const aheadIdx = path.wrap(Math.round((me.s + 8 + v * 0.4) / path.ds));
    let desired = t.style === 'traffic'
      ? -hw * 0.5 // keep right, leave the left for racers
      : this.line[aheadIdx]! * (t.style === 'cooldown' ? 0.3 : 1) + t.laneBias;
    let targetV = this.plannedSpeed(me.s, v) * t.pace;
    this.intent = 'line';

    const look = 10 + v * 1.4;
    let sideRepel = 0;
    for (const o of ctx.agents) {
      if (o.id === me.id || o.ghost) continue;
      const gap = wrapDelta(o.s - me.s, path.length);
      const dLat = o.lateral - me.lateral;
      // Alongside: ease apart (defensive drivers give more room).
      if (Math.abs(gap) < 5.5 && Math.abs(dLat) < t.clearance + 0.6) {
        sideRepel -= Math.sign(dLat || 1) * (t.clearance + 0.6 - Math.abs(dLat)) * 0.8;
      }
      if (gap <= 0.5 || gap > look) continue;
      const closing = v - o.speed;
      const inMyLane = Math.abs(o.lateral - desired) < CAR_SPAN + (t.clearance - 1) * 0.5;
      if (!inMyLane) continue;
      if (closing > -1 || gap < 12) {
        const pass = this.passLane(o, me, desired, limit, ctx, path.length);
        // Traffic and cool-down drivers never race, but they will go round a car that's stopped.
        const eager = t.style === 'traffic' || t.style === 'cooldown' ? (o.speed < 2 ? 0.5 : 0) : t.passEagerness;
        if (pass !== null && (closing > 2 - eager * 2 || o.passive) && eager > 0) {
          desired = pass;
          this.intent = 'overtake';
        } else {
          // Can't get by: tuck in behind at a safe time gap.
          const safe = Math.max(0, gap - 6) / Math.max(0.3, t.followTime);
          targetV = Math.min(targetV, o.speed + safe);
          this.intent = 'follow';
        }
      }
    }

    // Competitive bots defend against the player when they're right behind.
    if (t.style === 'competitive') {
      const p = ctx.agents.find((a) => a.isPlayer && !a.passive && !a.ghost);
      if (p) {
        const gap = wrapDelta(p.s - me.s, path.length);
        if (gap < -2 && gap > -22 && this.intent === 'line') {
          desired = desired * 0.4 + p.lateral * 0.6;
          this.intent = 'block';
        } else if (gap > 0 && gap < 60) {
          targetV *= 1.03; // chase hard
        }
      }
    }

    // Aggressive and competitive bots go for boost pads that are reachable.
    if ((t.style === 'aggressive' || t.style === 'competitive') && this.intent === 'line') {
      for (const b of ctx.boosts) {
        const gap = wrapDelta(b.s - me.s, path.length);
        if (gap > 5 && gap < 70) { desired = b.lateral; this.intent = 'boost'; break; }
      }
    }

    // Obstacles beat everything: commit to a side early and aim for the middle of that gap.
    const obs = ctx.obstacles;
    /** Nosed up to an obstacle that isn't cleared yet (needs tight, slow steering). */
    let blockedClose = false;
    for (let k = 0; k < obs.length; k++) {
      const ob = obs[k]!;
      const gap = wrapDelta(ob.s - me.s, path.length);
      // Look far enough ahead to actually brake for the gap.
      const range = Math.max(20 + v * 2.2, (v * v) / (2 * 0.6 * t.brakeDecel) + 30);
      if (gap < -(ob.length / 2 + 3.5) || gap > range) { this.dodge.delete(k); continue; }
      const lo = ob.lateral - ob.halfWidth, hi = ob.lateral + ob.halfWidth;
      const roomL = hw - hi, roomR = lo + hw;
      let side = this.dodge.get(k);
      if (side === undefined) {
        const fitL = roomL >= 3.2, fitR = roomR >= 3.2;
        if (fitL && fitR) side = Math.abs(roomL - roomR) > 1.5 ? (roomL > roomR ? 1 : -1) : me.lateral >= ob.lateral ? 1 : -1;
        else side = fitL ? 1 : fitR ? -1 : roomL > roomR ? 1 : -1;
        this.dodge.set(k, side);
      }
      const edge = hw - 1.1;
      desired = side > 0 ? Math.min(edge, Math.max(hi + 2.3, (hi + hw) / 2)) : Math.max(-edge, Math.min(lo - 2.3, (lo - hw) / 2));
      this.intent = 'dodge';
      if (gap > -ob.length) {
        // Not lined up yet: slow down enough to make it.
        // Lined up = the car's flank (≈0.95 m from centre) clears the obstacle by ~0.8 m.
        const clear = side > 0 ? me.lateral > hi + 1.75 : me.lateral < lo - 1.75;
        // Speeds below are reachable with the brakes: v² = v_slot² + 2·a·distance.
        const a = 0.7 * t.brakeDecel;
        const reach = (vEnd: number, d: number) => Math.sqrt(vEnd * vEnd + 2 * a * Math.max(0, d));
        // Close and not lined up (e.g. after backing off it): crawl round it.
        if (!clear && gap > 0) targetV = Math.min(targetV, reach(2.5, gap - 6));
        if (!clear && gap > 0 && gap < 12) blockedClose = true;
        // Thread narrow gaps at a sane speed (about 110 km/h through a 4 m slot).
        const room = side > 0 ? roomL : roomR;
        targetV = Math.min(targetV, reach(14 + room * 4, gap - 8));
        // One car per gap: give way to whoever is already in it.
        for (const o of ctx.agents) {
          if (o.id === me.id || o.ghost) continue;
          const og = wrapDelta(o.s - me.s, path.length);
          const sameGap = side > 0 ? o.lateral > hi : o.lateral < lo;
          const obAhead = wrapDelta(ob.s - o.s, path.length) > -ob.length;
          if (sameGap && obAhead && og > -2 && og < 14) targetV = Math.min(targetV, Math.max(4, o.speed - (og < 6 ? 3 : 0)));
        }
      }
    }

    desired = clamp(desired + (this.intent === 'dodge' ? sideRepel * 0.3 : sideRepel), -limit, limit);
    const laneRate = t.style === 'aggressive' ? 5 : t.style === 'defensive' ? 3 : 4;
    this.lane = approach(this.lane, desired, laneRate * dt);

    // ---- Steering: pure pursuit ----
    // Shorter look-ahead when creeping round an obstacle, for a tighter line.
    const ld = clamp(6 + v * 0.42, blockedClose ? 3.5 : 8, 34);
    const target = path.pointAt(me.s + ld, this.lane, tmpPt);
    const dx = target.x - pose.x, dz = target.z - pose.z;
    const localX = dx * pose.fz - dz * pose.fx; // + = left
    const localZ = dx * pose.fx + dz * pose.fz;
    const alpha = Math.atan2(localX, localZ);
    const wb = this.stats.wheels.frontZ - this.stats.wheels.rearZ;
    let wheel = Math.atan((2 * wb * Math.sin(alpha)) / Math.hypot(dx, dz));
    this.wobble += dt;
    wheel += Math.sin(this.wobble * 1.7) * Math.sin(this.wobble * 0.53) * t.sloppiness;
    let steer = clamp(-wheel / steerLimit(this.stats, v), -1, 1);

    // ---- Pedals ----
    const err = targetV - v;
    let throttle = 0, brake = 0;
    if (err > 0) throttle = clamp(0.35 + err * 0.35, 0, 1);
    else if (err < -1.2) brake = clamp(-err * 0.22, 0.2, 1);
    else throttle = 0.15;
    // Feed-forward: brake as hard as the slowest corner ahead requires, not just when already too fast.
    const need = this.requiredDecel(me.s, v);
    if (need > t.brakeDecel * 0.55) {
      throttle = 0;
      brake = Math.max(brake, clamp((need / this.stats.brakeDecel) * 1.15, 0.15, 1));
    }
    // Traction: don't floor it while the wheels are still turned in hard.
    throttle *= 1 - 0.55 * Math.max(0, Math.abs(steer) - 0.35);
    // Pointing well off line at speed (after a spin or a shove): lift and straighten up.
    if (Math.abs(alpha) > 0.9 && v > 8) { throttle = 0; brake = 0.6; }

    // ---- Unsticking: reverse out when wedged against something ----
    if (this.reverseT > 0) {
      this.reverseT -= dt;
      // Lined up with the road again (after backing off a little): drive on.
      if (Math.abs(alpha) < 0.45 && v < -1.5) this.reverseT = 0;
      throttle = 0;
      // Back off gently (a few metres), not at full reverse speed.
      brake = v > -3.5 ? 1 : 0;
      // Reversing turns the nose opposite to the wheels: steer away from the target to swing the nose toward it.
      steer = Math.sign(alpha || 1);
      this.intent = 'unstick';
    } else if (throttle > 0.3 && Math.abs(v) < 1.2) {
      this.stuckT += dt;
      // Nose against an obstacle: back off sooner and further.
      // Nose into a track wall, pointing across the road: back off further so there's room to turn.
      const across = clamp((Math.abs(alpha) - 0.6) * 2, 0, 2);
      if (this.stuckT > (blockedClose ? 0.5 : 1.4)) { this.reverseT = (blockedClose ? 2 : 1.4) + across; this.stuckT = 0; }
    } else {
      this.stuckT = Math.max(0, this.stuckT - dt);
    }

    inp.throttle = throttle;
    inp.brake = brake;
    inp.steer = steer;
    return inp;
  }

  /** Hardest deceleration needed to be at planned speed for every point within braking range. */
  private requiredDecel(s: number, v: number): number {
    const path = this.path;
    const pace = this.tuning.pace;
    const range = (v * v) / (2 * this.tuning.brakeDecel * 0.6) + 10;
    const i0 = Math.round(s / path.ds);
    let need = 0;
    for (let k = 2; k * path.ds <= range; k++) {
      const vt = this.profile[path.wrap(i0 + k)]! * pace;
      if (vt >= v) continue;
      need = Math.max(need, (v * v - vt * vt) / (2 * k * path.ds));
    }
    return need;
  }

  /** Planned speed: the slowest point of the profile over the next ~0.35 s. */
  private plannedSpeed(s: number, v: number): number {
    const path = this.path;
    const i0 = Math.round(s / path.ds);
    const n = Math.max(1, Math.ceil((4 + v * 0.35) / path.ds));
    let m = Infinity;
    for (let k = 0; k <= n; k++) m = Math.min(m, this.profile[path.wrap(i0 + k)]!);
    return m;
  }

  /** A lane that clears car `o` and isn't already taken, or null. */
  private passLane(o: TrackAgent, me: TrackAgent, desired: number, limit: number, ctx: DriverContext, L: number): number | null {
    const off = CAR_SPAN + this.tuning.clearance * 0.6;
    const options = [o.lateral + off, o.lateral - off]
      .filter((x) => x <= limit && x >= -limit)
      .filter((x) => ctx.agents.every((a) => {
        if (a.id === me.id || a.id === o.id || a.ghost) return true;
        const g = wrapDelta(a.s - me.s, L);
        return g < -6 || g > 20 || Math.abs(a.lateral - x) > CAR_SPAN;
      }))
      .filter((x) => ctx.obstacles.every((ob) => {
        const g = wrapDelta(ob.s - me.s, L);
        return g < -4 || g > 40 || Math.abs(ob.lateral - x) > ob.halfWidth + 1.6;
      }));
    if (!options.length) return null;
    options.sort((a, b) => Math.abs(a - desired) - Math.abs(b - desired));
    return options[0]!;
  }
}

/** Signed shortest difference between two lap distances. */
export function wrapDelta(d: number, L: number): number {
  return ((((d + L / 2) % L) + L) % L) - L / 2;
}

const tmpPt = { x: 0, z: 0, tx: 0, tz: 1 };
