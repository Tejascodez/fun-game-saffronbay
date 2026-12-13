import * as THREE from 'three';
import type { QualitySettings } from '../core/Quality';

/**
 * HDRI image-based lighting plus a shadow-casting sun that follows the player.
 * Phase 3 will drive sun angle/colour from the day/night cycle.
 */
export class Lighting {
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  private sunDir = new THREE.Vector3(-0.45, 0.72, 0.52).normalize();
  private texel = 1;

  constructor(private scene: THREE.Scene, private quality: QualitySettings) {
    this.sun = new THREE.DirectionalLight(0xffecd2, 3.4);
    this.sun.castShadow = true;
    const d = quality.shadowDistance;
    const cam = this.sun.shadow.camera;
    cam.left = -d; cam.right = d; cam.top = d; cam.bottom = -d;
    cam.near = 1; cam.far = 400;
    this.sun.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 3;
    this.texel = (2 * d) / quality.shadowMapSize;
    scene.add(this.sun, this.sun.target);

    this.hemi = new THREE.HemisphereLight(0xcfe3ff, 0x5a5440, 0.1);
    scene.add(this.hemi);

    // Aerial perspective: distant hills and woods fade toward the horizon colour.
    scene.fog = new THREE.Fog(0xbfd0de, 150, 1900);
  }

  applyEnvironment(renderer: THREE.WebGLRenderer, hdr: THREE.Texture): void {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromEquirectangular(hdr).texture;
    pmrem.dispose();
    this.scene.environment = env;
    this.scene.environmentIntensity = 0.7;
    this.scene.background = hdr;
    this.scene.backgroundIntensity = 1.0;
  }

  /** Grey, rainy sky: weaker sun, closer grey haze, dimmer sky. Call after applyEnvironment. */
  setOvercast(): void {
    this.sun.intensity = 1.3;
    this.sun.color.set(0xdfe6ee);
    this.hemi.intensity = 0.45;
    this.scene.fog = new THREE.Fog(0x8d97a3, 60, 900);
    this.scene.environmentIntensity = 0.55;
    this.scene.backgroundIntensity = 0.42;
  }

  /** Keep the shadow frustum centred on the player, snapped to shadow-map texels to stop shimmering. */
  follow(focus: THREE.Vector3): void {
    const snap = (v: number) => Math.round(v / this.texel) * this.texel;
    const fx = snap(focus.x), fz = snap(focus.z);
    this.sun.target.position.set(fx, 0, fz);
    this.sun.position.set(fx + this.sunDir.x * 150, this.sunDir.y * 150, fz + this.sunDir.z * 150);
    this.sun.target.updateMatrixWorld();
  }
}
