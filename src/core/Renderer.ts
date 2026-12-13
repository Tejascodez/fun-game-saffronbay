import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { GradeShader, SpeedBlurShader } from './PostFx';
import type { QualitySettings } from './Quality';

/**
 * WebGL renderer + post chain: HDR render target (MSAA) → ambient occlusion (GTAO) →
 * speed blur → bloom → ACES tone map / sRGB output → colour grade, vignette and grain.
 */
export class Renderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly composer: EffectComposer;
  readonly camera: THREE.PerspectiveCamera;
  private bloom: UnrealBloomPass;
  private ao: GTAOPass | null = null;
  private speedBlur: ShaderPass;
  private grade: ShaderPass;
  /** Dynamic resolution: share of the preset pixel ratio in use (drops when frames run slow). */
  private resScale = 1;
  private frameAcc = 0;
  private frameCount = 0;

  constructor(canvas: HTMLCanvasElement, readonly scene: THREE.Scene, public quality: QualitySettings) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    const r = this.renderer;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    // Count the whole frame (scene + post passes) instead of only the last pass.
    r.info.autoReset = false;

    this.camera = new THREE.PerspectiveCamera(62, 1, 0.1, 2000);

    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: quality.msaaSamples });
    this.composer = new EffectComposer(r, target);
    this.composer.addPass(new RenderPass(scene, this.camera));
    if (quality.ao) {
      this.ao = new GTAOPass(scene, this.camera, 1, 1);
      this.ao.blendIntensity = 0.85;
      this.ao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.4, thickness: 1.5, scale: 1.1, samples: 12 });
      this.ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
      this.composer.addPass(this.ao);
    }
    this.speedBlur = new ShaderPass(SpeedBlurShader);
    this.composer.addPass(this.speedBlur);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.25, 0.45, 2.4);
    this.bloom.enabled = quality.bloom;
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  get maxAnisotropy(): number {
    return Math.min(this.quality.anisotropy, this.renderer.capabilities.getMaxAnisotropy());
  }

  resize(): void {
    const w = window.innerWidth, h = window.innerHeight;
    const pr = Math.min(window.devicePixelRatio || 1, this.quality.maxPixelRatio) * this.resScale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Keep the frame rate up: once a second, lower the render resolution if frames average
   * under ~50 fps, and raise it back when there is headroom. Call every frame.
   */
  adapt(dt: number): void {
    this.frameAcc += dt;
    this.frameCount++;
    if (this.frameAcc < 1) return;
    const fps = this.frameCount / this.frameAcc;
    this.frameAcc = 0;
    this.frameCount = 0;
    const prev = this.resScale;
    // Never go below ~0.8 device pixels per CSS pixel: past that the image turns to mush.
    const base = Math.min(window.devicePixelRatio || 1, this.quality.maxPixelRatio);
    const floor = Math.min(1, 0.8 / base);
    if (fps < 50) this.resScale = Math.max(floor, this.resScale - (fps < 35 ? 0.15 : 0.08));
    else if (fps > 58) this.resScale = Math.min(1, this.resScale + 0.05);
    if (this.resScale !== prev) this.resize();
  }

  get resolutionScale(): number {
    return this.resScale;
  }

  /** Radial motion blur amount, 0 (off) .. 1 (full). */
  set motionBlur(v: number) {
    this.speedBlur.uniforms.uStrength!.value = v;
    this.speedBlur.enabled = v > 0.001;
  }

  render(time = 0): void {
    this.grade.uniforms.uTime!.value = time % 100;
    this.renderer.info.reset();
    this.composer.render();
  }
}
