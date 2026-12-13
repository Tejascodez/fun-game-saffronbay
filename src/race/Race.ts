import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { AiDriver, type DriverContext, type DriverStyle, type DriverTuning, type TrackAgent, type TrackFeature, wrapDelta } from '../ai/AiDriver';
import type { DriveInput } from '../core/InputMap';
import { Car } from '../vehicles/Car';
import { type VehicleStats, launchAccelFor } from '../vehicles/VehicleStats';
import { BOT_COLORS, BOT_NAMES, type LevelDef, type Personality, RIVAL_NAME } from './Levels';
import type { Obstacle } from './TrackFeatures';
import type { TrackPath } from './TrackPath';

export type RacePhase = 'countdown' | 'racing' | 'done';

/** Everything needed to build one bot (or traffic) car before the race exists. */
export interface CarSpec {
  name: string;
  color: string;
  /** Model/chassis comes from this vehicle; performance from `stats`. */
  stats: VehicleStats;
  tuning: DriverTuning;
  traffic: boolean;
  rival: boolean;
}

export interface Racer {
  id: number;
  name: string;
  color: string;
  car: Car;
  isPlayer: boolean;
  traffic: boolean;
  rival: boolean;
  style: DriverStyle | 'player';
  driver: AiDriver | null;
  agent: TrackAgent;
  idx: number;
  /** Total race progress in metres (negative on the grid, behind the line). */
  progress: number;
  finished: boolean;
  finishTime: number;
  place: number;
  /** Metres actually driven. */
  distance: number;
  collisions: number;
  boostT: number;
  // Recovery timers
  stuckT: number;
  offT: number;
  flipT: number;
  wrongT: number;
  offTrack: boolean;
  /** Grid slot (lap distance, lateral). */
  grid: { s: number; lateral: number };
  /** Last spot safely on the asphalt (for resets). */
  safeS: number;
  /** Lap metres covered, never frozen (finished cars keep driving). */
  odo: number;
  /** Lap distance up to which progress has been credited, and metres driven since. */
  progS: number;
  travel: number;
  /** Progress watchdog: odometer at the last checkpoint and time since. */
  checkP: number;
  checkT: number;
}

export interface Standing {
  place: number;
  name: string;
  color: string;
  isPlayer: boolean;
  finished: boolean;
  time: number | null;
  /** 0..1 of the whole race. */
  fraction: number;
  lap: number;
  rival: boolean;
}

export interface RaceResult {
  level: number;
  place: number;
  field: number;
  finished: boolean;
  wrecked: boolean;
  time: number;
  distance: number;
  overtakes: number;
  collisions: number;
  bestLap: number | null;
  standings: Standing[];
}

export interface RaceEvents {
  onCountdown?(n: number): void;
  onGo?(): void;
  onLap?(lap: number, total: number, lapTime: number): void;
  onPlayerFinish?(result: RaceResult): void;
  onCollision?(mistakes: number, max: number | null): void;
  onBoost?(): void;
  onOvertake?(name: string): void;
  onOvertaken?(name: string): void;
}

const COUNTDOWN = 3.6;
/** Collisions between the same pair inside this window count once (s). */
const HIT_COOLDOWN = 1.1;
/** Contact force (in g of the player's weight) that counts as a damaging hit. */
const IMPACT_G = 2.5;
const BOOST_TIME = 1.5;
const BOOST_ACCEL = 7.5;
const PERSONALITY: Record<Personality, { pace: number; lat: number; eager: number; follow: number; clearance: number; brake: number }> = {
  aggressive: { pace: 0.03, lat: 1.05, eager: 1, follow: 0.45, clearance: 0.7, brake: 1.08 },
  balanced: { pace: 0, lat: 1, eager: 0.6, follow: 0.9, clearance: 1, brake: 1 },
  defensive: { pace: -0.02, lat: 0.94, eager: 0.3, follow: 1.4, clearance: 1.5, brake: 0.92 },
  competitive: { pace: 0.015, lat: 1.02, eager: 0.85, follow: 0.7, clearance: 0.9, brake: 1.03 },
};

/**
 * Cornering acceleration (m/s²) an AI can plan for on this physics model, measured in headless laps:
 * about 10.5 × grip × side grip, but a narrow, tall body runs out of stability first.
 */
export function cornerLimit(stats: VehicleStats): number {
  const tyres = 10.5 * stats.grip * stats.sideGrip;
  const body = (19 * stats.wheels.halfTrack) / stats.chassis.comY;
  return Math.min(tyres, body);
}

/** Applies a level's grip multiplier (wet roads) to any vehicle. */
export function withGrip(stats: VehicleStats, grip: number): VehicleStats {
  if (grip === 1) return stats;
  return { ...stats, id: `${stats.id}@g${grip}`, grip: stats.grip * grip, sideGrip: stats.sideGrip * (0.6 + 0.4 * grip) };
}

/**
 * Bodies for the field: everything on the road matches the player's vehicle type. Bikes race bikes
 * (and weave through bike traffic); cars race cars (traffic is a plain hatchback).
 */
export function fieldModels(playerBase: VehicleStats, table: Map<string, VehicleStats>): { bots: VehicleStats[]; traffic: VehicleStats } {
  if (playerBase.kind === 'bike') {
    const bikes = [...table.values()].filter((v) => v.kind === 'bike');
    // Start with the player's own model so the field looks like a one-make race, then the rest.
    const bots = [playerBase, ...bikes.filter((v) => v.id !== playerBase.id)];
    // Traffic: the Dune (in sims it caused no more spills than car traffic; others caused more).
    return { bots, traffic: table.get('dune') ?? playerBase };
  }
  return { bots: [table.get('sparrow')!, table.get('vanta')!], traffic: table.get('sparrow')! };
}

/**
 * Plans the field for a level. Bots drive the bodies in `models` (alternating) with performance
 * taken from the player's *unupgraded* vehicle, so they're a fair match whatever the player drives
 * and garage upgrades give the player a real edge. Skill scales pace, corner speed and braking.
 */
export function planField(level: LevelDef, playerBase: VehicleStats, models: VehicleStats[], trafficModel: VehicleStats = models[0]!): CarSpec[] {
  const specs: CarSpec[] = [];
  const grip = level.grip ?? 1;
  const perf = (model: VehicleStats, tag: string): VehicleStats => withGrip({
    ...model,
    id: `${model.id}~${tag}`,
    topSpeedKmh: playerBase.topSpeedKmh,
    zeroTo100s: playerBase.zeroTo100s,
    brakeDecel: playerBase.brakeDecel,
    grip: playerBase.grip,
    sideGrip: playerBase.sideGrip,
    // Cars: all-wheel drive so a powerful engine in the light hatch body doesn't just spin its
    // fronts. Bikes keep their own (rear) drive.
    drive: model.kind === 'bike' ? model.drive : 'awd',
    // Aero stays the body's own. (Top speed still matches: the engine curve is solved for it.)
  }, grip);
  const hw = level.width / 2;
  const biases = [-1.2, 1.2, 0, -2.2, 2.2];
  const sk = level.skill;
  level.bots.forEach((style, i) => {
    const rival = !!level.rival && i === 0;
    const p = PERSONALITY[style];
    const stats = perf(models[i % models.length]!, `bot${level.id}-${i}`);
    const limit = cornerLimit(stats);
    specs.push({
      name: rival ? RIVAL_NAME : BOT_NAMES[i % BOT_NAMES.length]!,
      color: BOT_COLORS[i % BOT_COLORS.length]!,
      stats,
      traffic: false,
      rival,
      tuning: {
        style,
        pace: 0.8 + 0.17 * sk + p.pace + (rival ? 0.025 : 0),
        // Never plan past ~97% of what the car can actually hold.
        latAccel: Math.min(limit * 0.97, limit * (0.58 + 0.36 * sk) * p.lat * (rival ? 1.05 : 1)),
        brakeDecel: stats.brakeDecel * (0.6 + 0.25 * sk) * p.brake,
        laneBias: (biases[i % biases.length]! * Math.min(hw, 7)) / 7,
        followTime: p.follow,
        passEagerness: p.eager,
        clearance: p.clearance,
        // Steering wobble makes a bike wash out on wet asphalt (level 7 sims: several falls each).
        sloppiness: stats.kind === 'bike' && grip < 1 ? 0 : 0.05 * (1 - sk),
      },
    });
  });
  for (let i = 0; i < (level.traffic ?? 0); i++) {
    const stats = perf(trafficModel, `traffic${level.id}-${i}`);
    specs.push({
      name: 'Traffic',
      color: ['#d9dde3', '#8b929c', '#c9b48a', '#6d7f94'][i % 4]!,
      stats,
      traffic: true,
      rival: false,
      tuning: {
        style: 'traffic', pace: 0.42 + 0.06 * (i % 3), latAccel: cornerLimit(stats) * 0.45,
        brakeDecel: stats.brakeDecel * 0.6, laneBias: 0, followTime: 1.6, passEagerness: 0, clearance: 1.2, sloppiness: 0.02,
      },
    });
  }
  return specs;
}

/**
 * Runs a race on the circuit: grid and countdown, live progress for every car (laps, positions),
 * finish detection, collisions, boost pads, AI recovery and the player's stats.
 */
export class Race {
  readonly racers: Racer[] = [];
  readonly player: Racer;
  phase: RacePhase = 'countdown';
  /** Race clock (s), starts at GO. */
  time = 0;
  countdown = COUNTDOWN;
  overtakes = 0;
  mistakes = 0;
  wrecked = false;
  result: RaceResult | null = null;
  bestLap: number | null = null;
  lapStart = 0;
  private lastCount = 4;
  private ahead = new Map<number, boolean>();
  private hitTimes = new Map<string, number>();
  private colliderOwner = new Map<number, Racer>();
  private ctx: DriverContext;
  private agents: TrackAgent[] = [];
  private eventQueue = new RAPIER.EventQueue(true);
  private tmpF = new THREE.Vector3();
  private tmpU = new THREE.Vector3();
  private finishOrder = 0;
  readonly totalLength: number;

  constructor(
    readonly level: LevelDef,
    readonly path: TrackPath,
    playerCar: Car,
    playerColor: string,
    bots: { spec: CarSpec; car: Car }[],
    readonly obstacles: readonly Obstacle[],
    readonly boosts: readonly TrackFeature[],
    private groundCollider: number,
    private events: RaceEvents = {},
  ) {
    this.totalLength = level.laps * path.length;
    let id = 0;
    const make = (car: Car, o: Partial<Racer> & Pick<Racer, 'name' | 'color' | 'isPlayer' | 'traffic' | 'rival' | 'style' | 'driver'>): Racer => {
      const r: Racer = {
        id: id++, car, idx: -1, progress: 0, finished: false, finishTime: 0, place: 0, distance: 0, collisions: 0,
        boostT: 0, stuckT: 0, offT: 0, flipT: 0, wrongT: 0, offTrack: false, grid: { s: 0, lateral: 0 }, safeS: 0, odo: 0, progS: 0, travel: 0, checkP: 0, checkT: 0,
        agent: { id: 0, s: 0, progress: 0, lateral: 0, speed: 0, isPlayer: o.isPlayer, passive: o.traffic },
        ...o,
      };
      r.agent.id = r.id;
      const collider = car.body.collider(0);
      collider.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS | (o.isPlayer ? RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS : 0));
      if (o.isPlayer) collider.setContactForceEventThreshold(car.stats.massKg * 9.81 * IMPACT_G);
      this.colliderOwner.set(collider.handle, r);
      this.racers.push(r);
      return r;
    };
    // Rival on pole, then the bots, player at the back of the grid.
    for (const b of bots.filter((x) => !x.spec.traffic)) {
      make(b.car, {
        name: b.spec.name, color: b.spec.color, isPlayer: false, traffic: false, rival: b.spec.rival, style: b.spec.tuning.style,
        driver: new AiDriver(b.car.stats, path, b.spec.tuning, b.car.launchAccel, id + 1),
      });
    }
    this.player = make(playerCar, { name: 'You', color: playerColor, isPlayer: true, traffic: false, rival: false, style: 'player', driver: null });
    for (const b of bots.filter((x) => x.spec.traffic)) {
      make(b.car, {
        name: b.spec.name, color: b.spec.color, isPlayer: false, traffic: true, rival: false, style: 'traffic',
        driver: new AiDriver(b.car.stats, path, b.spec.tuning, b.car.launchAccel, id + 1),
      });
    }
    this.agents = this.racers.map((r) => r.agent);
    this.ctx = { path, agents: this.agents, obstacles, boosts, racing: false };
    this.assignGrid();
    this.restart();
  }

  /** Cars that take part in the standings. */
  get field(): Racer[] {
    return this.racers.filter((r) => !r.traffic);
  }

  private assignGrid(): void {
    const hw = this.path.halfWidth;
    const col = Math.min(2.8, hw - 1.6);
    const L = this.path.length;
    // Staggered grid: two columns, each car 5 m behind the one before, so the order is never a tie.
    this.field.forEach((r, i) => {
      r.grid = { s: L - 9 - i * 5, lateral: i % 2 === 0 ? col : -col };
    });
    const traffic = this.racers.filter((r) => r.traffic);
    traffic.forEach((r, i) => {
      r.grid = { s: (L * (i + 1)) / (traffic.length + 1), lateral: -hw * 0.5 };
    });
  }

  /** Back to the grid for a fresh start (also used by Retry). */
  restart(): void {
    const L = this.path.length;
    for (const r of this.racers) {
      this.place(r, r.grid.s, r.grid.lateral);
      r.progress = r.traffic ? r.grid.s : r.grid.s - L;
      r.finished = false;
      r.finishTime = 0;
      r.place = 0;
      r.distance = 0;
      r.collisions = 0;
      r.boostT = r.stuckT = r.offT = r.flipT = r.wrongT = r.checkT = 0;
      r.odo = r.checkP = 0;
      r.agent.passive = r.traffic;
      r.agent.ghost = false;
      r.car.body.collider(0).setSensor(false);
      if (r.driver && r.isPlayer) r.driver = null;
    }
    // Restore original tuning for bots that switched to a cool-down lap.
    for (const r of this.racers) if (r.driver && r.style !== r.driver.tuning.style) {
      r.driver.retune(this.originalTuning.get(r.id) ?? r.driver.tuning, r.car.launchAccel);
    }
    this.phase = 'countdown';
    this.countdown = COUNTDOWN;
    this.lastCount = 4;
    this.time = 0;
    this.lapStart = 0;
    this.overtakes = 0;
    this.mistakes = 0;
    this.wrecked = false;
    this.result = null;
    this.bestLap = null;
    this.finishOrder = 0;
    this.lapsSeen = 0;
    this.ahead.clear();
    this.hitTimes.clear();
    this.rank();
  }

  private originalTuning = new Map<number, DriverTuning>();

  /** Puts a car on the track at lap distance s, facing the right way, at rest. */
  private place(r: Racer, s: number, lateral: number): void {
    const p = this.path.pointAt(s, lateral);
    r.car.reset({ position: new THREE.Vector3(p.x, 0.65, p.z), yaw: Math.atan2(p.tx, p.tz) });
    const pr = this.path.project(p.x, p.z);
    r.idx = pr.idx;
    r.agent.s = pr.s;
    r.agent.lateral = pr.lateral;
    r.agent.speed = 0;
    r.safeS = pr.s;
    r.progS = pr.s;
    r.travel = 0;
    r.driver?.reset(lateral);
    if (r.driver && !this.originalTuning.has(r.id)) this.originalTuning.set(r.id, r.driver.tuning);
  }

  /** Puts a car back on the road near where it left it, clear of other cars (R key / auto-recovery). */
  respawn(r: Racer): void {
    const hw = this.path.halfWidth;
    const base = r.safeS - 6;
    const lanes = [0, hw * 0.5, -hw * 0.5];
    for (let back = 0; back < 60; back += 8) {
      for (const lat of lanes) {
        const s = this.path.wrapS(base - back);
        const p = this.path.pointAt(s, lat);
        const clear = this.racers.every((o) => {
          if (o === r) return true;
          const t = o.car.body.translation();
          return Math.hypot(t.x - p.x, t.z - p.z) > 7;
        }) && this.obstacles.every((ob) =>
          Math.abs(wrapDelta(ob.s - s, this.path.length)) > 14 || Math.abs(ob.lateral - lat) > ob.halfWidth + 2.2);
        if (clear) {
          const before = r.progS;
          this.place(r, s, lat);
          r.progress += wrapDelta(r.progS - before, this.path.length);
          r.stuckT = r.offT = r.flipT = r.wrongT = r.checkT = 0;
          r.checkP = r.odo;
          return;
        }
      }
    }
    this.place(r, this.path.wrapS(base), 0);
  }

  /** One fixed physics step for every car. Call before world.step(). */
  fixedUpdate(dt: number, playerInput: DriveInput): void {
    if (this.phase === 'countdown') {
      this.countdown -= dt;
      const n = Math.ceil(this.countdown);
      if (n < this.lastCount && n > 0) { this.lastCount = n; this.events.onCountdown?.(n); }
      if (this.countdown <= 0) {
        this.phase = 'racing';
        this.ctx.racing = true;
        this.events.onGo?.();
      }
    } else {
      this.time += dt;
    }
    this.ctx.racing = this.phase !== 'countdown';

    for (const r of this.racers) {
      const car = r.car;
      const f = car.forward(this.tmpF);
      const t = car.body.translation();
      const v = car.forwardSpeed();
      let input: DriveInput;
      if (r.driver) {
        input = r.driver.update(dt, r.agent, { x: t.x, z: t.z, fx: f.x, fz: f.z, v }, this.ctx);
      } else if (this.phase === 'countdown' || this.wrecked) {
        input = HOLD;
      } else {
        input = playerInput;
      }
      // Hold everyone on the grid, but let the player rev.
      car.fixedUpdate(dt, this.phase === 'countdown' ? HOLD : input);
      if (r.boostT > 0) {
        r.boostT -= dt;
        // Boost adds to the engine, so it only pushes while on the throttle.
        if (car.wheelsOnGround() > 0 && car.command.force > 0) {
          const imp = car.stats.massKg * BOOST_ACCEL * dt;
          car.body.applyImpulse({ x: f.x * imp, y: 0, z: f.z * imp }, true);
        }
      }
    }
  }

  /** Steps the physics world, collecting contact events. */
  stepWorld(world: RAPIER.World): void {
    world.step(this.eventQueue);
    this.eventQueue.drainCollisionEvents((h1, h2, started) => {
      if (started) this.onContact(h1, h2);
    });
    // Hard impacts only (the threshold is set on the player's collider): these cost "damage".
    this.eventQueue.drainContactForceEvents((e) => {
      const h1 = e.collider1(), h2 = e.collider2();
      const a = this.colliderOwner.get(h1), b = this.colliderOwner.get(h2);
      if (a?.isPlayer) this.onImpact(h2, b);
      else if (b?.isPlayer) this.onImpact(h1, a);
    });
  }

  /** After world.step(): progress, laps, finishes, recovery, ranking. */
  postStep(dt: number): void {
    const L = this.path.length;
    const hw = this.path.halfWidth;
    for (const r of this.racers) {
      const car = r.car;
      const t = car.body.translation();
      const v = car.forwardSpeed();
      const sp = car.speed();
      if (this.phase !== 'countdown') r.distance += sp * dt;
      const pr = this.path.project(t.x, t.z, r.idx, tmpProj);
      // Where the car is (for steering) is always tracked...
      r.idx = pr.idx;
      r.agent.s = pr.s;
      r.agent.lateral = pr.lateral;
      // ...but race progress is only credited near the road, and never more than the metres
      // actually driven since the last credit, so cutting across the infield gains nothing.
      r.travel += sp * dt;
      if (Math.abs(pr.lateral) <= hw + 18) {
        const lim = r.travel + 1;
        const ds = Math.max(-lim, Math.min(lim, wrapDelta(pr.s - r.progS, L)));
        r.progS = this.path.wrapS(r.progS + ds);
        r.travel = 0;
        if (!r.finished || r.traffic) r.progress += ds;
        r.odo += ds;
        if (Math.abs(pr.lateral) < hw) r.safeS = pr.s;
      }
      r.offTrack = Math.abs(pr.lateral) > hw + 1.2 + 1.0;
      const i = r.idx;
      const dot = this.tmpF.copy(car.forward(this.tmpF)).x * this.path.tx[i]! + this.tmpF.z * this.path.tz[i]!;
      r.agent.speed = v * dot;
      r.agent.progress = r.progress;

      if (this.phase === 'countdown') continue;

      // Boost pads
      if (r.boostT <= 0) {
        for (const b of this.boosts) {
          const d = wrapDelta(r.agent.s - b.s, L);
          if (d >= 0 && d <= b.length && Math.abs(r.agent.lateral - b.lateral) < b.halfWidth + 0.6) {
            r.boostT = BOOST_TIME;
            if (r.isPlayer) this.events.onBoost?.();
            break;
          }
        }
      }

      // Lap and finish
      if (!r.traffic && !r.finished) {
        const lapsDone = Math.floor(r.progress / L);
        if (r.isPlayer && lapsDone >= 1 && lapsDone > this.lapsSeen) {
          const lapTime = this.time - this.lapStart;
          this.lapStart = this.time;
          this.lapsSeen = lapsDone;
          this.bestLap = this.bestLap === null ? lapTime : Math.min(this.bestLap, lapTime);
          if (lapsDone < this.level.laps) this.events.onLap?.(lapsDone + 1, this.level.laps, lapTime);
        }
        if (r.progress >= this.totalLength) this.finish(r);
      }

      // Recovery for AI cars: flipped, wedged, or lost off the road.
      const up = this.tmpU.set(0, 1, 0).applyQuaternion(car.object.quaternion).y;
      // Upside down, or resting on its side / beached with no wheel touching the ground.
      const beached = car.wheelsOnGround() === 0 && sp < 1;
      r.flipT = up < 0.45 || beached ? r.flipT + dt : 0;
      r.stuckT = Math.abs(v) < 1 ? r.stuckT + dt : 0;
      // Watchdog: an AI car that hasn't gained 10 m of lap in 6 s is stuck, whatever its wheels say.
      // Backing out after a wall or obstacle hit is progress of a kind: pause the clock meanwhile.
      if (r.odo > r.checkP + 10) { r.checkP = r.odo; r.checkT = 0; } else if (r.driver?.intent !== 'unstick') r.checkT += dt;
      r.offT = Math.abs(pr.lateral) > hw + 7 ? r.offT + dt : 0;
      if (r.isPlayer) {
        // Driving forwards while pointing against the direction of the lap.
        r.wrongT = dot < -0.3 && v > 3 ? r.wrongT + dt : 0;
        // A player who is lost far off the road (or upside down) gets put back automatically.
        if (!r.finished && (r.flipT > 2.5 || r.offT > 8)) this.respawn(r);
      } else if (r.flipT > 1.5 || r.stuckT > 5 || r.offT > 3.5 || r.checkT > 6) {
        this.respawn(r);
      }
    }

    if (this.phase !== 'countdown') this.trackOvertakes();
    this.rank();
  }

  private lapsSeen = 0;
  /** Track-side wall segments: contact with any of them counts as hitting one "wall". */
  wallColliders: ReadonlySet<number> = new Set();

  private finish(r: Racer): void {
    r.finished = true;
    r.finishTime = this.time;
    r.place = ++this.finishOrder;
    r.agent.passive = true;
    // Cool-down lap at an easy pace.
    const cool: DriverTuning = {
      style: 'cooldown', pace: 0.5, latAccel: cornerLimit(r.car.stats) * 0.45, brakeDecel: r.car.stats.brakeDecel * 0.6,
      laneBias: 0, followTime: 1.6, passEagerness: 0, clearance: 1.4, sloppiness: 0,
    };
    if (r.isPlayer) {
      r.driver = new AiDriver(r.car.stats, this.path, cool, r.car.launchAccel);
      r.driver.reset(r.agent.lateral);
      if (!this.result) {
        this.phase = 'done';
        this.result = this.buildResult(false);
        this.events.onPlayerFinish?.(this.result);
      }
    } else if (r.driver) {
      r.driver.retune(cool, r.car.launchAccel);
    }
  }

  /** Any contact with a car, obstacle or wall: counted for the stats. */
  private onContact(h1: number, h2: number): void {
    if (this.phase === 'countdown') return;
    const a = this.colliderOwner.get(h1), b = this.colliderOwner.get(h2);
    if (a) this.countHit('c', a, h2, b);
    if (b) this.countHit('c', b, h1, a);
  }

  /** A hard hit on the player: costs damage (and wrecks the car in survival races). */
  private onImpact(other: number, otherRacer: Racer | undefined): void {
    const p = this.player;
    if (this.phase !== 'racing' || p.finished || !this.countHit('i', p, other, otherRacer)) return;
    this.mistakes++;
    const max = this.level.maxMistakes ?? null;
    this.events.onCollision?.(this.mistakes, max);
    if (max !== null && this.mistakes >= max) this.wreck();
  }

  /** Debounces repeated contact between the same pair; returns whether this one counts. */
  private countHit(kind: 'c' | 'i', r: Racer, other: number, otherRacer: Racer | undefined): boolean {
    if (other === this.groundCollider) return false;
    const what = otherRacer ? `r${otherRacer.id}` : this.wallColliders.has(other) ? 'wall' : other;
    const key = `${kind}${r.id}:${what}`;
    const last = this.hitTimes.get(key) ?? -Infinity;
    if (this.time - last < HIT_COOLDOWN) return false;
    this.hitTimes.set(key, this.time);
    if (kind === 'c') r.collisions++;
    return true;
  }

  /** Survival rules: too many hits ends the race. */
  private wreck(): void {
    if (this.result) return;
    this.wrecked = true;
    // The wreck stays visible but stops being solid, so it can't block the field for the rest of the race.
    const p = this.player;
    p.agent.ghost = true;
    p.agent.passive = true;
    p.car.body.collider(0).setSensor(true);
    this.phase = 'done';
    this.result = this.buildResult(true);
    this.events.onPlayerFinish?.(this.result);
  }

  /** Player passes (and being passed): crossing another racer's progress by a clear margin. */
  private trackOvertakes(): void {
    const me = this.player;
    if (me.finished || this.wrecked) return;
    for (const o of this.field) {
      if (o === me || o.finished) continue;
      const d = me.progress - o.progress;
      const was = this.ahead.get(o.id);
      if (was === undefined) { this.ahead.set(o.id, d > 0); continue; }
      if (!was && d > 2) {
        this.ahead.set(o.id, true);
        this.overtakes++;
        this.events.onOvertake?.(o.name);
      } else if (was && d < -2) {
        this.ahead.set(o.id, false);
        this.events.onOvertaken?.(o.name);
      }
    }
  }

  /** Live positions: finishers by finish order, then everyone else by distance covered. */
  private rank(): void {
    const field = this.field;
    field.sort((a, b) => {
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.finished) return a.finishTime - b.finishTime;
      return b.progress - a.progress;
    });
    field.forEach((r, i) => { if (!r.finished) r.place = i + 1; });
    this.sortedField = field;
  }

  private sortedField: Racer[] = [];

  /** Standings in race order. */
  standings(): Standing[] {
    const L = this.path.length;
    return this.sortedField.map((r) => ({
      place: r.place,
      name: r.name,
      color: r.color,
      isPlayer: r.isPlayer,
      finished: r.finished,
      time: r.finished ? r.finishTime : null,
      fraction: Math.max(0, Math.min(1, r.finished ? 1 : r.progress / this.totalLength)),
      lap: Math.max(1, Math.min(this.level.laps, Math.floor(r.progress / L) + 1)),
      rival: r.rival,
    }));
  }

  /** The player's current lap (1-based, capped at the lap count). */
  playerLap(): number {
    return Math.max(1, Math.min(this.level.laps, Math.floor(this.player.progress / this.path.length) + 1));
  }

  private buildResult(wrecked: boolean): RaceResult {
    const p = this.player;
    return {
      level: this.level.id,
      place: wrecked ? this.field.length : p.place,
      field: this.field.length,
      finished: !wrecked,
      wrecked,
      time: this.time,
      distance: p.distance,
      overtakes: this.overtakes,
      collisions: p.collisions,
      bestLap: this.bestLap,
      standings: this.standings(),
    };
  }

  /** Visual interpolation for every AI car (the player car is rendered by the game). */
  render(alpha: number): void {
    for (const r of this.racers) if (!r.isPlayer) r.car.render(alpha);
  }

  snapshot(): void {
    for (const r of this.racers) r.car.snapshot();
  }

  dispose(): void {
    this.eventQueue.free();
  }
}

const HOLD: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: true };
const tmpProj = { idx: 0, s: 0, lateral: 0 };
