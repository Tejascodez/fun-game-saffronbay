import * as THREE from 'three';
import { damp } from './math';

export type CameraMode = 'chase' | 'far' | 'hood';
export const CAMERA_MODES: CameraMode[] = ['chase', 'far', 'hood'];

interface ModeConfig { distance: number; height: number; lookAhead: number; lookHeight: number; stiffness: number }
const CONFIG: Record<Exclude<CameraMode, 'hood'>, ModeConfig> = {
  chase: { distance: 6.2, height: 2.1, lookAhead: 3, lookHeight: 1.1, stiffness: 7 },
  far: { distance: 10, height: 3.6, lookAhead: 4, lookHeight: 1.2, stiffness: 5 },
};

/** Spring-follow chase camera with speed-based FOV. */
export class ChaseCamera {
  mode: CameraMode = 'chase';
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private initialised = false;
  /** Hood-camera offset in the car's body space; set per vehicle. */
  hoodOffset = new THREE.Vector3(0, 1.78, 0.75);

  constructor(readonly camera: THREE.PerspectiveCamera, private baseFov = 62) {}

  cycle(): CameraMode {
    const i = CAMERA_MODES.indexOf(this.mode);
    this.mode = CAMERA_MODES[(i + 1) % CAMERA_MODES.length] ?? 'chase';
    this.initialised = false;
    return this.mode;
  }

  snap(): void {
    this.initialised = false;
  }

  update(dt: number, target: THREE.Object3D, speedMs: number, groundHeight = 0): void {
    const fwd = tmpF.set(0, 0, 1).applyQuaternion(target.quaternion);
    const targetPos = target.position;

    if (this.mode === 'hood') {
      const p = tmpP.copy(this.hoodOffset).applyQuaternion(target.quaternion).add(targetPos);
      this.camera.position.copy(p);
      this.camera.lookAt(tmpL.copy(p).addScaledVector(fwd, 20).add(tmpUp.set(0, -0.35, 0)));
    } else {
      const c = CONFIG[this.mode];
      // Follow the car's flattened heading so the camera doesn't roll/pitch with the body.
      const flat = tmpFlat.set(fwd.x, 0, fwd.z);
      if (flat.lengthSq() < 1e-4) flat.set(0, 0, 1);
      flat.normalize();
      const desired = tmpP.copy(targetPos).addScaledVector(flat, -c.distance);
      desired.y = Math.max(targetPos.y + c.height, groundHeight + 0.6);
      const lookAt = tmpL.copy(targetPos).addScaledVector(flat, c.lookAhead);
      lookAt.y += c.lookHeight;

      if (!this.initialised) {
        this.pos.copy(desired);
        this.look.copy(lookAt);
      } else {
        const k = damp(c.stiffness + Math.min(speedMs, 40) * 0.08, dt);
        this.pos.lerp(desired, k);
        this.look.lerp(lookAt, damp(14, dt));
      }
      this.camera.position.copy(this.pos);
      this.camera.lookAt(this.look);
    }
    this.initialised = true;

    const fov = this.baseFov + Math.min(Math.abs(speedMs) * 3.6, 200) * 0.06;
    this.camera.fov += (fov - this.camera.fov) * damp(3, dt);
    this.camera.updateProjectionMatrix();
  }
}

const tmpF = new THREE.Vector3();
const tmpP = new THREE.Vector3();
const tmpL = new THREE.Vector3();
const tmpUp = new THREE.Vector3();
const tmpFlat = new THREE.Vector3();
