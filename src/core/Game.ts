import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { Hud } from '../ui/Hud';
import { Minimap } from '../ui/Minimap';
import { TouchControls } from '../ui/TouchControls';
import { Car } from '../vehicles/Car';
import { buildCarModel } from '../vehicles/CarPaint';
import { EngineSound } from '../audio/EngineSound';
import { audioBus, isMuted, setMuted } from '../audio/AudioBus';
import { profile } from '../game/Profile';
import { applyUpgrades } from '../game/Upgrades';
import { loadVehicleTable } from '../vehicles/VehicleStats';
import { crowdUniforms } from '../world/Crowd';
import { Lighting } from '../world/Lighting';
import { TestTrack } from '../world/TestTrack';
import { Assets } from './Assets';
import { ChaseCamera } from './ChaseCamera';
import { FixedStep } from './FixedStep';
import { Input } from './Input';
import { msToKmh } from './math';
import { isMobileDevice, type QualitySettings } from './Quality';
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
  /** Sound-engine rpm and gear label. */
  engineRpm(): number;
  engineGear(): string;
  /** AudioContext state, or 'locked' before the first click/key. */
  audioState(): string;
  /** Bike lean angle in radians (+ = left); 0 for cars. */
  lean(): number;
  mapOpen(): boolean;
  spectators(): number;
  /** Free camera for screenshots (null restores). */
  freeCam(cam: { pos: [number, number, number]; look: [number, number, number] } | null): void;
  /** Force crowd hype 0..1 (null = from player speed). */
  hype(v: number | null): void;
  standCenter(i: number): [number, number, number] | null;
  /** Orbit the camera around the car for screenshots; pass null to return to the chase cam. */
  inspect(view: { angleDeg: number; distance: number; height: number } | null): void;
  /** Force the bike's visual lean (rad, + = left) for screenshots; null = from physics. */
  leanPreview(v: number | null): void;
  /** Current merged drive input (keyboard, gamepad, touch). */
  drive(): { throttle: number; brake: number; steer: number };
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
  private engine!: EngineSound;
  /** Seconds until the profile is next saved. */
  private saveIn = 3;
  private clock = new THREE.Timer();
  private simTime = 0;
  private fps = 0;
  private fpsFrames = 0;
  private fpsTime = 0;
  inspectView: { angleDeg: number; distance: number; height: number } | null = null;
  freeCamView: { pos: [number, number, number]; look: [number, number, number] } | null = null;
  hypeOverride: number | null = null;

  constructor(canvas: HTMLCanvasElement, private hudRoot: HTMLElement, quality: QualitySettings, onProgress: (f: number, label: string) => void, private carId = 'vanta', private paint?: string) {
    this.renderer = new Renderer(canvas, this.scene, quality);
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = this.step.step;
    this.lighting = new Lighting(this.scene, quality);
    this.chase = new ChaseCamera(this.renderer.camera);
    this.assets = new Assets((loaded, total, url) => onProgress(total ? loaded / total : 0, url.split('/').pop() ?? ''));
  }

  async load(): Promise<void> {
    const table = loadVehicleTable();
    const carId = this.carId;
    const base = table.get(carId) ?? table.get('vanta');
    if (!base) throw new Error(`Vehicle "${carId}" missing from vehicles.json`);
    // Garage upgrades change the physics stats this run drives with.
    const stats = applyUpgrades(base, profile().levels(base.id));

    this.track = new TestTrack(this.world);
    this.track.treeBudget = this.renderer.quality.trees;
    const [hdr, carModel] = await Promise.all([
      this.assets.hdri('assets/hdri/kloofendal_48d_partly_cloudy_puresky_2k.hdr'),
      buildCarModel(stats, this.assets, this.paint),
      this.track.build(this.assets, this.renderer.maxAnisotropy),
    ]);
    this.lighting.applyEnvironment(this.renderer.renderer, hdr);
    this.scene.add(this.track.group);

    if (stats.model.hoodCam) this.chase.hoodOffset.fromArray(stats.model.hoodCam);
    this.car = new Car(this.world, stats, carModel, this.track.spawn);
    this.scene.add(this.car.object);
    this.engine = new EngineSound(stats);

    this.hud = new Hud(this.hudRoot, stats.topSpeedKmh + 20);
    this.minimap = new Minimap(this.hudRoot, this.track.mapData());
    // On-screen controls on touch devices (or ?touch=1 to try them on a desktop).
    if (isMobileDevice() || new URLSearchParams(location.search).get('touch') === '1') {
      document.body.classList.add('is-touch');
      this.input.touch = new TouchControls(this.hudRoot, (a) => this.input.trigger(a)).drive;
    }
    this.exposeDebug();
    // Compile shaders up front to avoid a hitch on the first frame.
    this.renderer.renderer.compile(this.scene, this.renderer.camera);
  }

  start(): void {
    window.addEventListener('pagehide', () => profile().save());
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
    if (this.input.pressed('mute')) {
      setMuted(!isMuted());
      this.hud.toast(isMuted() ? 'Sound off' : 'Sound on');
    }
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
      this.chase.update(dt, this.car.object, this.car.speed(), 0, this.car.leanAngle);
    }
    this.lighting.follow(this.car.object.position);
    this.track.stands?.updateLod(this.renderer.camera.position);
    this.track.trees?.update(this.renderer.camera.position);

    const fwd = this.car.forwardSpeed();
    this.reward(dt, fwd);
    this.engine.update(dt, fwd, this.input.drive.throttle, this.car.command.gear === 'R');
    this.hud.update(dt, msToKmh(fwd), this.engine.gearLabel);
    const p = this.car.object.position;
    const f = this.car.forward(tmpFwd);
    this.minimap.update(p.x, p.z, Math.atan2(f.x, f.z), msToKmh(fwd));
    this.updateFps(dt);
    // Speed blur kicks in above ~90 km/h; off for screenshot cameras.
    const kmh = Math.abs(msToKmh(fwd));
    this.renderer.motionBlur = this.inspectView || this.freeCamView ? 0 : Math.min(1, Math.max(0, (kmh - 90) / 180));
    // Screenshot cameras keep full resolution so captures are comparable.
    if (!this.inspectView && !this.freeCamView) this.renderer.adapt(dt);
    this.renderer.render(this.simTime);
  }

  /** Coins and XP for distance driven on the ground; saved every few seconds and when leaving. */
  private reward(dt: number, forwardSpeed: number): void {
    const prof = profile();
    if (!this.inspectView && !this.freeCamView && this.car.wheelsOnGround() > 0) {
      const levels = prof.earn(Math.abs(forwardSpeed) * dt);
      if (levels > 0) this.hud.toast('Level up!', 2.2);
    }
    this.hud.setCoins(prof.data.coins);
    this.saveIn -= dt;
    if (this.saveIn <= 0) {
      this.saveIn = 3;
      prof.save();
    }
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
      lean: () => g.car.leanAngle,
      engineRpm: () => g.engine.rpm,
      engineGear: () => g.engine.gearLabel,
      audioState: () => audioBus()?.ctx.state ?? 'locked',
      mapOpen: () => g.minimap.open,
      spectators: () => g.track.stands?.spectatorCount ?? 0,
      freeCam: (c) => { g.freeCamView = c; },
      hype: (v) => { g.hypeOverride = v; },
      standCenter: (i) => { const s = g.track.stands?.placed[i]; return s ? [s.center.x, s.center.y, s.center.z] : null; },
      inspect: (view) => { g.inspectView = view; g.chase.snap(); },
      leanPreview: (v) => { g.car.leanPreview = v; },
      drive: () => ({ ...g.input.drive }),
    };
    (window as unknown as { __saffron: DebugHook }).__saffron = hook;
  }
}
