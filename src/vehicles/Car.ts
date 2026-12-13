import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { DriveInput } from '../core/InputMap';
import { approach } from '../core/math';
import { type DriveCommand, resolveDrive, steerLimit } from './DriveLogic';
import { type VehicleStats, launchAccelFor } from './VehicleStats';

const FL = 0, FR = 1, RL = 2, RR = 3;
const FRONT_BRAKE_SHARE = 0.62;
const HANDBRAKE_LOCK = 0.35;
/** Bikes: roll stabiliser spring (1/s²) and damping (1/s), scaled by roll inertia. */
const BIKE_ROLL_K = 140;
const BIKE_ROLL_C = 24;
/** Bikes: deepest visual lean angle (rad) and how fast the lean follows the turn. */
const BIKE_MAX_LEAN = 0.85;
const BIKE_LEAN_RATE = 3.5;

/**
 * Four-wheel car built on Rapier's ray-cast vehicle controller.
 * Body space: +Z forward, +Y up, −X is the car's right side. Origin sits at ground level.
 *
 * Bikes use the same controller on four wheels in a narrow track (hidden), held upright by a
 * roll stabiliser; the model's `lean` group is rolled into turns for the look.
 */
export class Car {
  readonly body: RAPIER.RigidBody;
  readonly controller: RAPIER.DynamicRayCastVehicleController;
  readonly launchAccel: number;
  /** Visual root, interpolated between physics steps. */
  readonly object = new THREE.Group();

  command: DriveCommand = { force: 0, brake: 0, handbrake: false, gear: 'N' };
  /** Throttle pedal from the last fixedUpdate (player or AI), for engine sound. */
  throttle = 0;
  private steer = 0;
  private wheels: THREE.Object3D[] = [];
  private connectionY: number;
  private readonly rollInertia: number;
  /** Bike only: the model group that leans, and the current lean angle (rad, + = left). */
  private leanNode: THREE.Object3D | null = null;
  private lean = 0;
  /** Bike only: model hook that poses the rider for a lean angle (hang-off), if it has one. */
  private riderPose: ((lean: number) => void) | null = null;
  /** Debug: force the visual lean angle (rad) for screenshots; null = from physics. */
  leanPreview: number | null = null;

  // Interpolation state
  private prevPos = new THREE.Vector3();
  private currPos = new THREE.Vector3();
  private prevRot = new THREE.Quaternion();
  private currRot = new THREE.Quaternion();

  constructor(
    private world: RAPIER.World,
    readonly stats: VehicleStats,
    model: THREE.Object3D,
    spawn: { position: THREE.Vector3; yaw: number },
  ) {
    this.launchAccel = launchAccelFor(stats);
    const { chassis, wheels: w, massKg } = stats;
    const [hx, hy, hz] = chassis.halfExtents;

    const rot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), spawn.yaw);
    // Box inertia with extra roll/pitch inertia for stability.
    const ix = (massKg / 12) * (4 * hy * hy + 4 * hz * hz) * 1.3;
    const iy = (massKg / 12) * (4 * hx * hx + 4 * hz * hz);
    const iz = (massKg / 12) * (4 * hx * hx + 4 * hy * hy) * 1.6;
    this.rollInertia = iz;
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(spawn.position.x, spawn.position.y, spawn.position.z)
        .setRotation(rot)
        .setAdditionalMassProperties(massKg, { x: 0, y: chassis.comY, z: 0.05 }, { x: ix, y: iy, z: iz }, { x: 0, y: 0, z: 0, w: 1 })
        .setLinearDamping(0.02)
        .setAngularDamping(0.6)
        .setCanSleep(false)
        .setCcdEnabled(true),
    );
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setTranslation(0, chassis.centerY, 0)
        .setDensity(0)
        .setFriction(0.4)
        .setRestitution(0.1),
      this.body,
    );

    this.controller = world.createVehicleController(this.body);
    this.controller.indexUpAxis = 1;
    this.controller.setIndexForwardAxis = 2;

    // Static sag so the wheel rests at its radius: 4·k·x·m = m·g  →  x = g / 4k
    const sag = 9.81 / (4 * w.stiffness);
    this.connectionY = w.radius + w.restLength - sag;
    const positions: [number, number][] = [
      [w.halfTrack, w.frontZ], [-w.halfTrack, w.frontZ], [w.halfTrack, w.rearZ], [-w.halfTrack, w.rearZ],
    ];
    const weightPerWheel = (massKg * 9.81) / 4;
    positions.forEach(([x, z], i) => {
      this.controller.addWheel({ x, y: this.connectionY, z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, w.restLength, w.radius);
      this.controller.setWheelSuspensionStiffness(i, w.stiffness);
      this.controller.setWheelSuspensionCompression(i, w.compression);
      this.controller.setWheelSuspensionRelaxation(i, w.relaxation);
      this.controller.setWheelMaxSuspensionTravel(i, w.maxTravel);
      this.controller.setWheelMaxSuspensionForce(i, weightPerWheel * 6);
      this.controller.setWheelFrictionSlip(i, stats.grip);
      this.controller.setWheelSideFrictionStiffness(i, stats.sideGrip);
    });

    this.attachModel(model);
    this.snapshot();
    this.prevPos.copy(this.currPos);
    this.prevRot.copy(this.currRot);
  }

  private attachModel(model: THREE.Object3D): void {
    const s = this.stats.model.scale;
    model.scale.setScalar(s);
    this.object.add(model);
    for (const name of this.stats.model.wheelNodes) {
      const node = model.getObjectByName(name);
      if (!node) throw new Error(`Wheel node "${name}" not found in ${this.stats.model.url}`);
      this.wheels.push(node);
    }
    if (this.stats.kind === 'bike') {
      this.leanNode = model.getObjectByName('lean') ?? null;
      this.riderPose = (this.leanNode?.userData.pose as ((lean: number) => void) | undefined) ?? null;
    }
    model.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
  }

  /** Bike lean angle in radians (+ = left); always 0 for cars. */
  get leanAngle(): number {
    return this.lean;
  }

  /** Forward speed in m/s (negative when reversing). */
  forwardSpeed(): number {
    const v = this.body.linvel();
    const f = this.forward(tmpV);
    return v.x * f.x + v.y * f.y + v.z * f.z;
  }

  speed(): number {
    const v = this.body.linvel();
    return Math.hypot(v.x, v.y, v.z);
  }

  forward(target: THREE.Vector3): THREE.Vector3 {
    const r = this.body.rotation();
    return target.set(0, 0, 1).applyQuaternion(tmpQ.set(r.x, r.y, r.z, r.w));
  }

  wheelsOnGround(): number {
    let n = 0;
    for (let i = 0; i < 4; i++) if (this.controller.wheelIsInContact(i)) n++;
    return n;
  }

  /** One fixed physics step. Call before world.step(). */
  fixedUpdate(dt: number, input: DriveInput): void {
    const { stats } = this;
    const v = this.forwardSpeed();
    const cmd = (this.command = resolveDrive(input, v, stats, this.launchAccel));
    this.throttle = input.throttle;

    // Steering: rate-limited, speed-sensitive. Positive Rapier angle = left turn.
    const target = -input.steer * steerLimit(stats, v);
    const rate = input.steer === 0 ? stats.steerRate * 1.5 : stats.steerRate;
    this.steer = approach(this.steer, target, rate * dt);
    this.controller.setWheelSteering(FL, this.steer);
    this.controller.setWheelSteering(FR, this.steer);

    // Engine
    const driven = stats.drive === 'fwd' ? [FL, FR] : stats.drive === 'rwd' ? [RL, RR] : [FL, FR, RL, RR];
    for (let i = 0; i < 4; i++) {
      this.controller.setWheelEngineForce(i, driven.includes(i) ? cmd.force / driven.length : 0);
    }

    // Brakes: Rapier's brake value is an impulse cap per step.
    const totalBrakeImpulse = stats.massKg * stats.brakeDecel * dt * cmd.brake;
    const front = (totalBrakeImpulse * FRONT_BRAKE_SHARE) / 2;
    const rear = (totalBrakeImpulse * (1 - FRONT_BRAKE_SHARE)) / 2;
    // Handbrake only partly locks the rears so a tap starts a slide rather than a spin.
    const hb = cmd.handbrake ? (stats.massKg * stats.brakeDecel * dt * HANDBRAKE_LOCK) / 2 : 0;
    this.controller.setWheelBrake(FL, front);
    this.controller.setWheelBrake(FR, front);
    this.controller.setWheelBrake(RL, Math.max(rear, hb));
    this.controller.setWheelBrake(RR, Math.max(rear, hb));
    if (cmd.handbrake) {
      // Engine force on rear wheels would fight the lock-up.
      if (stats.drive !== 'fwd') {
        this.controller.setWheelEngineForce(RL, 0);
        this.controller.setWheelEngineForce(RR, 0);
      }
    }
    const rearGrip = cmd.handbrake ? stats.grip * stats.handbrakeGripScale : stats.grip;
    const rearSide = cmd.handbrake ? stats.sideGrip * Math.sqrt(stats.handbrakeGripScale) : stats.sideGrip;
    for (const i of [RL, RR]) {
      this.controller.setWheelFrictionSlip(i, rearGrip);
      this.controller.setWheelSideFrictionStiffness(i, rearSide);
    }

    // Aerodynamics: drag opposes velocity, downforce scales with speed².
    const lv = this.body.linvel();
    const sp = Math.hypot(lv.x, lv.y, lv.z);
    if (sp > 0.1) {
      const drag = stats.dragCoeff * sp * dt;
      this.body.applyImpulse({ x: -lv.x * drag, y: -lv.y * drag, z: -lv.z * drag }, true);
      if (this.wheelsOnGround() > 0) {
        const up = tmpV.set(0, 1, 0).applyQuaternion(tmpQ.copy(this.body.rotation() as THREE.Quaternion));
        const df = stats.downforce * sp * sp * dt;
        this.body.applyImpulse({ x: -up.x * df, y: -up.y * df, z: -up.z * df }, true);
      }
    }

    if (stats.kind === 'bike') this.bikeBalance(dt, v);

    this.controller.updateVehicle(dt);
  }

  /** Keeps a bike's (invisible) chassis upright and works out how far the rider leans. */
  private bikeBalance(dt: number, forwardSpeed: number): void {
    const rot = tmpQ.copy(this.body.rotation() as THREE.Quaternion);
    const fwd = tmpV.set(0, 0, 1).applyQuaternion(rot);
    const up = tmpV2.set(0, 1, 0).applyQuaternion(rot);
    // Roll error about the forward axis only, so the bike can still pitch over ramps.
    const err = tmpV3.crossVectors(up, WORLD_UP).dot(fwd);
    const w = this.body.angvel();
    const rollRate = w.x * fwd.x + w.y * fwd.y + w.z * fwd.z;
    const grounded = this.wheelsOnGround() > 0;
    const k = grounded ? 1 : 0.5;
    const torque = (BIKE_ROLL_K * err - BIKE_ROLL_C * rollRate) * this.rollInertia * k * dt;
    this.body.applyTorqueImpulse({ x: fwd.x * torque, y: fwd.y * torque, z: fwd.z * torque }, true);

    // Lean for the look: balance angle for the current turn, tan(lean) = v·ω / g.
    const target = grounded ? Math.atan((forwardSpeed * w.y) / 9.81) : this.lean * 0.98;
    const clamped = Math.max(-BIKE_MAX_LEAN, Math.min(BIKE_MAX_LEAN, target));
    this.lean += (clamped - this.lean) * Math.min(1, BIKE_LEAN_RATE * dt);
  }

  /** Record physics state after world.step() for render interpolation. */
  snapshot(): void {
    this.prevPos.copy(this.currPos);
    this.prevRot.copy(this.currRot);
    const t = this.body.translation();
    const r = this.body.rotation();
    this.currPos.set(t.x, t.y, t.z);
    this.currRot.set(r.x, r.y, r.z, r.w);
  }

  /** Update visuals; alpha blends between the last two physics states. */
  render(alpha: number): void {
    this.object.position.lerpVectors(this.prevPos, this.currPos, alpha);
    this.object.quaternion.slerpQuaternions(this.prevRot, this.currRot, alpha);
    // + lean = left; a left lean rolls the top of the bike toward +X, i.e. negative about +Z.
    const lean = this.leanPreview ?? this.lean;
    if (this.leanNode) this.leanNode.rotation.z = -lean;
    this.riderPose?.(lean);
    const s = this.stats.model.scale;
    for (let i = 0; i < 4; i++) {
      const node = this.wheels[i];
      if (!node) continue;
      const susp = this.controller.wheelSuspensionLength(i) ?? this.stats.wheels.restLength;
      node.position.y = (this.connectionY - susp) / s;
      const spin = this.controller.wheelRotation(i) ?? 0;
      const steer = i < 2 ? this.steer : 0;
      const spinner = node.userData.spin as THREE.Object3D | undefined;
      if (spinner) {
        node.rotation.set(0, steer, 0);
        spinner.rotation.x = spin;
      } else {
        node.rotation.set(spin, steer, 0, 'YXZ');
      }
    }
  }

  /** Put the car back on its wheels at the current spot (R). */
  reset(at?: { position: THREE.Vector3; yaw: number }): void {
    const t = this.body.translation();
    const f = this.forward(tmpV);
    const yaw = at ? at.yaw : Math.atan2(f.x, f.z);
    const pos = at ? at.position : new THREE.Vector3(t.x, Math.max(t.y, 0) + 1.2, t.z);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    this.body.setTranslation(pos, true);
    this.body.setRotation(q, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steer = 0;
    this.lean = 0;
    this.snapshot();
    this.prevPos.copy(this.currPos);
    this.prevRot.copy(this.currRot);
  }

  dispose(): void {
    this.world.removeVehicleController(this.controller);
    this.world.removeRigidBody(this.body);
    this.object.removeFromParent();
  }
}

const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpV3 = new THREE.Vector3();
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const tmpQ = new THREE.Quaternion();
