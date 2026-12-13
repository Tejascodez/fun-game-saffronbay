import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { AiDriver } from '../ai/AiDriver';
import { raceSfx } from '../audio/RaceSfx';
import type { Assets } from '../core/Assets';
import type { DriveInput } from '../core/InputMap';
import { profile } from '../game/Profile';
import { isUnlocked } from '../game/RaceProgress';
import type { Hud } from '../ui/Hud';
import type { Minimap } from '../ui/Minimap';
import { RaceHud, ordinal } from '../ui/RaceHud';
import { RaceResults } from '../ui/RaceResults';
import { Car } from '../vehicles/Car';
import { buildCarModel } from '../vehicles/CarPaint';
import type { VehicleStats } from '../vehicles/VehicleStats';
import { Rain } from '../world/Rain';
import type { TestTrack } from '../world/TestTrack';
import { LAYOUTS } from '../world/TrackLayouts';
import { LEVELS, type LevelDef } from './Levels';
import { Race, type RaceResult, cornerLimit, fieldModels, planField } from './Race';
import { TrackFeatureView, addObstacleColliders, planFeatures } from './TrackFeatures';
import { TrackWallView, addWallColliders } from './TrackWalls';

export interface SessionDeps {
  world: RAPIER.World;
  scene: THREE.Scene;
  track: TestTrack;
  assets: Assets;
  hudRoot: HTMLElement;
  hud: Hud;
  minimap: Minimap;
  playerCar: Car;
  playerColor: string;
  /** The player's vehicle before upgrades: bots are matched to it. */
  playerBase: VehicleStats;
  table: Map<string, VehicleStats>;
  /** Navigate away (next level / level select / garage). */
  navigate(to: { race?: number; levels?: boolean; garage?: boolean }): void;
  /** Camera snap after a restart or respawn. */
  snapCamera(): void;
}

/** Slow-motion after a win: starting scale and how long (real seconds) it takes to recover. */
const SLOWMO = { scale: 0.22, hold: 1.4, ease: 1.6 };

/**
 * One race on the current track: builds the field and track features, runs the Race each
 * physics step, and owns the race HUD, results, pause, slow motion and name tags.
 */
export class RaceSession {
  race!: Race;
  readonly hud: RaceHud;
  paused = false;
  /** Physics time scale (slow motion on a win). */
  timeScale = 1;
  /** Extra physics steps per frame (debug/test fast-forward). */
  warp = 1;
  /** Debug: let the AI drive the player's car. */
  autopilot: AiDriver | null = null;
  /** Orbit camera angle once the results are up (null = normal chase cam). */
  orbit: number | null = null;
  private results: RaceResults | null = null;
  private view: TrackFeatureView | null = null;
  private walls: TrackWallView | null = null;
  private rain: Rain | null = null;
  private labels: { sprite: THREE.Sprite; car: Car }[] = [];
  private slowT = -1;
  private tmpF = new THREE.Vector3();

  private constructor(readonly level: LevelDef, private deps: SessionDeps) {
    this.hud = new RaceHud(deps.hudRoot, level, LAYOUTS[level.layout].name);
  }

  static async create(level: LevelDef, deps: SessionDeps): Promise<RaceSession> {
    const s = new RaceSession(level, deps);
    await s.build();
    return s;
  }

  private async build(): Promise<void> {
    const deps = this.deps;
    const { world, scene, track, assets, table } = deps;
    const level = this.level;
    const path = track.path;
    const { obstacles, boosts } = planFeatures(path, { obstaclesPerKm: level.obstacles ?? 0, boosts: level.boosts ?? 0, seed: level.id * 977 });
    addObstacleColliders(world, path, obstacles);
    // Barriers on both edges keep every car on the circuit.
    const walls = addWallColliders(world, path);
    this.walls = new TrackWallView(path);
    scene.add(this.walls.group);
    if (obstacles.length || boosts.length) {
      this.view = new TrackFeatureView(path, obstacles, boosts);
      scene.add(this.view.group);
    }

    // Bots ride bikes when the player does, otherwise drive cars (alternating models for variety).
    const models = fieldModels(deps.playerBase, table);
    const specs = planField(level, deps.playerBase, models.bots, models.traffic);
    const bots = await Promise.all(specs.map(async (spec, i) => {
      const model = await buildCarModel(spec.stats, assets, spec.color);
      const car = new Car(world, spec.stats, model, { position: new THREE.Vector3(i * 8, 0.6, 520), yaw: 0 });
      scene.add(car.object);
      if (!spec.traffic) this.labels.push({ sprite: nameTag(spec.name, spec.color, spec.rival), car });
      return { spec, car };
    }));
    for (const l of this.labels) scene.add(l.sprite);

    this.race = new Race(level, path, deps.playerCar, deps.playerColor, bots, obstacles, boosts, track.groundCollider, {
      onCountdown: (n) => { this.hud.countdown(String(n)); raceSfx.countdown(); },
      onGo: () => { this.hud.countdown('GO!'); raceSfx.go(); },
      onLap: (lap, total, lapTime) => {
        raceSfx.lap();
        const m = Math.floor(lapTime / 60), sec = (lapTime - m * 60).toFixed(1).padStart(4, '0');
        this.hud.showBanner(lap === total ? `FINAL LAP · ${m}:${sec}` : `LAP ${lap}/${total} · ${m}:${sec}`, 'info', 2.4);
      },
      onBoost: () => { raceSfx.boost(); this.hud.showBanner('BOOST!', 'boost', 1.1); },
      onCollision: (n, max) => {
        if (max === null) return;
        raceSfx.hit();
        this.hud.flashDamage();
        if (n < max) this.hud.showBanner(`HIT! ${max - n} left`, 'warn', 1.4);
      },
      onOvertake: (name) => { if (this.race.phase === 'racing') this.hud.showBanner(`Passed ${name} · ${ordinal(this.race.player.place)}`, 'good', 1.3); },
      onPlayerFinish: (result) => this.onFinish(result),
    });
    this.race.wallColliders = walls;

    if (level.wet) {
      this.rain = new Rain();
      scene.add(this.rain.object);
      document.body.classList.add('is-wet');
    }
    document.body.classList.add('is-race');
    this.deps.hud.hideHelp();
    this.deps.hud.setTitle(`SAFFRON <span>BAY</span> · race`);
  }

  /** Esc / P: pause or resume (not once the results are up). */
  handlePause(): void {
    if (this.results) return;
    if (this.paused) this.resume();
    else {
      this.paused = true;
      this.hud.showPause({
        resume: () => this.resume(),
        restart: () => { this.resume(); this.restart(); },
        levels: () => this.deps.navigate({ levels: true }),
        garage: () => this.deps.navigate({ garage: true }),
      });
    }
  }

  private resume(): void {
    this.paused = false;
    this.hud.hidePause();
  }

  /** R: put the player back on the road (only while racing). */
  resetPlayer(): boolean {
    if (this.race.phase !== 'racing' || this.race.player.finished) return false;
    this.race.respawn(this.race.player);
    this.deps.snapCamera();
    return true;
  }

  /** One physics step for the whole field. */
  fixedStep(step: number, drive: DriveInput): void {
    let input = drive;
    if (this.autopilot && this.race.phase === 'racing' && !this.race.player.finished) {
      const p = this.race.player, car = p.car, t = car.body.translation(), f = car.forward(this.tmpF);
      input = { ...this.autopilot.update(step, p.agent, { x: t.x, z: t.z, fx: f.x, fz: f.z, v: car.forwardSpeed() }, {
        path: this.race.path, agents: this.race.racers.map((r) => r.agent), obstacles: this.race.obstacles, boosts: this.race.boosts, racing: true,
      }) };
    }
    this.race.fixedUpdate(step, input);
    this.race.stepWorld(this.deps.world);
    this.race.snapshot();
    this.race.postStep(step);
  }

  /** Per-frame visuals and HUD. `realDt` is unscaled frame time. */
  frame(realDt: number, alpha: number, camera: THREE.Camera, simTime: number): void {
    this.race.render(alpha);
    this.hud.update(this.race, realDt);
    this.view?.update(simTime);
    this.rain?.update(realDt, camera.position);

    // Name tags above bots, hidden when far away.
    for (const l of this.labels) {
      const p = l.car.object.position;
      l.sprite.position.set(p.x, p.y + 2.3, p.z);
      const d = camera.position.distanceTo(p);
      l.sprite.visible = d < 140 && d > 4;
    }

    this.deps.minimap.others = this.race.racers.filter((r) => !r.isPlayer).map((r) => {
      const p = r.car.object.position;
      return { x: p.x, z: p.z, color: r.color, small: r.traffic };
    });

    // Slow motion after a win, easing back to normal.
    if (this.slowT >= 0) {
      this.slowT += realDt;
      const k = Math.max(0, Math.min(1, (this.slowT - SLOWMO.hold) / SLOWMO.ease));
      this.timeScale = SLOWMO.scale + (1 - SLOWMO.scale) * k * k;
      if (k >= 1) this.slowT = -1;
    }
    if (this.orbit !== null) this.orbit += realDt * 14;
  }

  private onFinish(result: RaceResult): void {
    const level = this.level;
    const outcome = profile().recordRace(level.id, result.place, result.finished, result.time);
    const won = result.finished && result.place === 1;
    if (won) { this.slowT = 0; this.timeScale = SLOWMO.scale; }
    this.hud.setFinished(true);
    const next = LEVELS.find((l) => l.id === level.id + 1);
    // Results arrive a beat after the line (in slow motion when you win).
    window.setTimeout(() => {
      this.orbit = 0;
      this.results = new RaceResults(level, result, outcome, {
        next: next ? () => this.deps.navigate({ race: next.id }) : null,
        retry: () => this.restart(),
        levels: () => this.deps.navigate({ levels: true }),
        garage: () => this.deps.navigate({ garage: true }),
      }, () => this.race.standings(), next ? isUnlocked(profile().data.race, next.id) : false);
    }, won ? 350 : 900);
  }

  /** Back to the grid with everything reset (Retry). */
  restart(): void {
    this.results?.dispose();
    this.results = null;
    this.orbit = null;
    this.slowT = -1;
    this.timeScale = 1;
    this.race.restart();
    this.hud.reset();
    this.deps.snapCamera();
  }

  /** Debug: hand the player's car to an AI driver (for automated tests). */
  setAutopilot(on: boolean): void {
    if (!on) { this.autopilot = null; return; }
    const car = this.race.player.car;
    this.autopilot = new AiDriver(car.stats, this.race.path, {
      style: 'balanced', pace: 0.97, latAccel: cornerLimit(car.stats) * 0.9, brakeDecel: car.stats.brakeDecel * 0.85,
      laneBias: 0, followTime: 0.6, passEagerness: 0.9, clearance: 0.9, sloppiness: 0,
    }, car.launchAccel);
    this.autopilot.reset(this.race.player.agent.lateral);
  }
}

/** Floating name label with the car's colour. */
function nameTag(name: string, color: string, rival: boolean): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d')!;
  g.font = '800 34px system-ui, sans-serif';
  const w = Math.min(240, g.measureText(name).width + 56);
  const x0 = (256 - w) / 2;
  g.fillStyle = 'rgba(12,14,20,0.72)';
  g.beginPath();
  g.roundRect(x0, 8, w, 48, 12);
  g.fill();
  g.fillStyle = color;
  g.beginPath();
  g.arc(x0 + 22, 32, 9, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = rival ? '#ff8a8a' : '#ffffff';
  g.textBaseline = 'middle';
  g.fillText(name, x0 + 40, 33);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }));
  sprite.scale.set(2.6, 0.65, 1);
  return sprite;
}
