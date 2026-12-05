import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { Hud } from '../ui/Hud';
import { Minimap } from '../ui/Minimap';
import { Car } from '../vehicles/Car';
import { applyCarPaint } from '../vehicles/CarPaint';
import { buildProcedural } from '../vehicles/models';
import { loadVehicleTable } from '../vehicles/VehicleStats';
import { crowdUniforms } from '../world/Crowd';
import { Lighting } from '../world/Lighting';
import { TestTrack } from '../world/TestTrack';
import { Assets } from './Assets';
import { ChaseCamera } from './ChaseCamera';
import { FixedStep } from './FixedStep';
import { Input } from './Input';
import { msToKmh } from './math';
import type { QualitySettings } from './Quality';
import { Renderer } from './Renderer';

const tmpFwd = new THREE.Vector3();
const CAMERA_LABELS = { chase: 'Chase cam', far: 'Far chase', hood: 'Hood cam' } as const;

/** Debug/testing hook exposed on window for the Playwright smoke test. */
export interface DebugHook {
  ready: boolean;
  simTime: number;
  fps: number;
  speedKmh(): number;
  position(): { x: number; y: number; z: number };
  wheelsOnGround(): number;
  cameraMode(): string;
  upY(): number;
  yaw(): number;
  wheelSpin(): number;
  mapOpen(): boolean;
  spectators(): number;
  /** Free camera for screenshots (null restores). */
  freeCam(cam: { pos: [number, number, number]; look: [number, number, number] } | null): void;
  /** Force crowd hype 0..1 (null = from player speed). */
  hype(v: number | null): void;
  standCenter(i: number): [number, number, number] | null;
  /** Orbit the camera around the car for screenshots; pass null to return to the chase cam. */
  inspect(view: { angleDeg: number; distance: number; height: number } | null): void;
}

export class Game {
  readonly scene = new THREE.Scene();
  readonly renderer: Renderer;
  readonly input = new Input();
  readonly world: RAPIER.World;
  readonly step = new FixedStep(1 / 60, 5);
  private assets: Assets;
  private lighting: Lighting;
  private chase: ChaseCamera;
  private hud!: Hud;
  private minimap!: Minimap;
  private track!: TestTrack;
  private car!: Car;
  private clock = new THREE.Timer();
  private simTime = 0;
  private fps = 0;
  private fpsFrames = 0;
  private fpsTime = 0;
  inspectView: { angleDeg: number; distance: number; height: number } | null = null;
  freeCamView: { pos: [number, number, number]; look: [number, number, number] } | null = null;
  hypeOverride: number | null = null;

  constructor(canvas: HTMLCanvasElement, private hudRoot: HTMLElement, quality: QualitySettings, onProgress: (f: number, label: string) => void) {
    this.renderer = new Renderer(canvas, this.scene, quality);
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = this.step.step;
    this.lighting = new Lighting(this.scene, quality);
    this.chase = new ChaseCamera(this.renderer.camera);
    this.assets = new Assets((loaded, total, url) => onProgress(total ? loaded / total : 0, url.split('/').pop() ?? ''));
  }

  async load(): Promise<void> {
    const table = loadVehicleTable();
    // Test-track phase: pick any car with ?car=<id>. Defaults to the Vanta V12.
    const carId = new URLSearchParams(location.search).get('car') ?? 'vanta';
    const stats = table.get(carId) ?? table.get('vanta');
    if (!stats) throw new Error(`Vehicle "${carId}" missing from vehicles.json`);

    this.track = new TestTrack(this.world);
    const [hdr, carModel] = await Promise.all([
      this.assets.hdri('assets/hdri/kloofendal_48d_partly_cloudy_puresky_2k.hdr'),
      stats.model.url.startsWith('procedural:') ? Promise.resolve(buildProcedural(stats)) : this.assets.model(stats.model.url),
      this.track.build(this.assets, this.renderer.maxAnisotropy),
    ]);
    this.lighting.applyEnvironment(this.renderer.renderer, hdr);
    this.scene.add(this.track.group);

    if (!stats.model.url.startsWith('procedural:')) applyCarPaint(carModel, stats.model.wheelNodes);
    if (stats.model.hoodCam) this.chase.hoodOffset.fromArray(stats.model.hoodCam);
    this.car = new Car(this.world, stats, carModel, this.track.spawn);
    this.scene.add(this.car.object);

    this.hud = new Hud(this.hudRoot, stats.topSpeedKmh + 20);
    this.minimap = new Minimap(this.hudRoot, this.track.mapData());
    this.exposeDebug();
    // Compile shaders up front to avoid a hitch on the first frame.
    this.renderer.renderer.compile(this.scene, this.renderer.camera);
  }

  start(): void {
    this.clock.reset();
    const loop = (t: number) => {
      requestAnimationFrame(loop);
      this.frame(t);
    };
    requestAnimationFrame(loop);
  }

  private frame(time: number): void {
    this.clock.update(time);
    const dt = Math.min(this.clock.getDelta(), 0.1);
    this.input.poll();

    if (this.input.pressed('camera')) this.hud.toast(CAMERA_LABELS[this.chase.cycle()]);
    if (this.input.pressed('reset')) {
      this.car.reset();
      this.chase.snap();
      this.hud.toast('Reset');
    }
    if (this.input.pressed('map')) this.minimap.toggle();
    if (this.input.pressed('enterExit')) this.hud.toast('On-foot arrives in phase 6');

    const { steps, alpha } = this.step.advance(dt);
    for (let i = 0; i < steps; i++) {
      this.car.fixedUpdate(this.step.step, this.input.drive);
      this.world.step();
      this.car.snapshot();
      this.simTime += this.step.step;
    }

    this.car.render(alpha);
    this.track.syncCones();
    crowdUniforms.uTime.value = this.simTime;
    crowdUniforms.uPlayer.value.copy(this.car.object.position);
    crowdUniforms.uHype.value = this.hypeOverride ?? Math.min(1, this.car.speed() / 33); // full hype from ~120 km/h
    if (this.freeCamView) {
      this.renderer.camera.position.fromArray(this.freeCamView.pos);
      this.renderer.camera.lookAt(...this.freeCamView.look);
    } else if (this.inspectView) {
      const v = this.inspectView, o = this.car.object;
      const f = this.car.forward(tmpFwd);
      const a = Math.atan2(f.x, f.z) + (v.angleDeg * Math.PI) / 180; // relative to the car's nose
      const cam = this.renderer.camera;
      cam.position.set(o.position.x + Math.sin(a) * v.distance, o.position.y + v.height, o.position.z + Math.cos(a) * v.distance);
      cam.lookAt(o.position.x, o.position.y + 0.6, o.position.z);
    } else {
      this.chase.update(dt, this.car.object, this.car.speed());
    }
    this.lighting.follow(this.car.object.position);
    this.track.stands?.updateLod(this.renderer.camera.position);

    const fwd = this.car.forwardSpeed();
    this.hud.update(dt, msToKmh(fwd), this.car.command.gear);
    const p = this.car.object.position;
    const f = this.car.forward(tmpFwd);
    this.minimap.update(p.x, p.z, Math.atan2(f.x, f.z), msToKmh(fwd));
    this.updateFps(dt);
    this.renderer.render();
  }

  private updateFps(dt: number): void {
    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      this.fps = this.fpsFrames / this.fpsTime;
      this.fpsFrames = 0;
      this.fpsTime = 0;
      const info = this.renderer.renderer.info.render;
      this.hud.setStats(
        `${this.fps.toFixed(0)} fps · ${info.calls} draws · ${(info.triangles / 1000).toFixed(0)}k tris · ${this.renderer.quality.preset}` +
          (this.input.gamepadConnected ? ' · 🎮' : ''),
      );
    }
  }

  private exposeDebug(): void {
    const g = this;
    const hook: DebugHook = {
      ready: true,
      get simTime() { return g.simTime; },
      get fps() { return g.fps; },
      speedKmh: () => msToKmh(g.car.forwardSpeed()),
      position: () => { const t = g.car.body.translation(); return { x: t.x, y: t.y, z: t.z }; },
      wheelsOnGround: () => g.car.wheelsOnGround(),
      cameraMode: () => g.chase.mode,
      upY: () => new THREE.Vector3(0, 1, 0).applyQuaternion(g.car.object.quaternion).y,
      yaw: () => { const f = g.car.forward(new THREE.Vector3()); return Math.atan2(f.x, f.z); },
      wheelSpin: () => g.car.controller.wheelRotation(0) ?? 0,
      mapOpen: () => g.minimap.open,
      spectators: () => g.track.stands?.spectatorCount ?? 0,
      freeCam: (c) => { g.freeCamView = c; },
      hype: (v) => { g.hypeOverride = v; },
      standCenter: (i) => { const s = g.track.stands?.placed[i]; return s ? [s.center.x, s.center.y, s.center.z] : null; },
      inspect: (view) => { g.inspectView = view; g.chase.snap(); },
    };
    (window as unknown as { __saffron: DebugHook }).__saffron = hook;
  }
}
