// Headless race harness: a real Rapier world with every car of a level, the player seat driven
// by an AI stand-in. Used by tests/race.test.ts to check that races actually play out.
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { AiDriver, type DriverTuning } from '../src/ai/AiDriver';
import { type LevelDef } from '../src/race/Levels';
import { Race, type RaceResult, cornerLimit, fieldModels, planField, withGrip } from '../src/race/Race';
import { addObstacleColliders, planFeatures } from '../src/race/TrackFeatures';
import { addWallColliders } from '../src/race/TrackWalls';
import { TrackPath, layoutCurve } from '../src/race/TrackPath';
import { Car } from '../src/vehicles/Car';
import { loadVehicleTable } from '../src/vehicles/VehicleStats';
import { LAYOUTS } from '../src/world/TrackLayouts';

function dummyModel(names: readonly string[]): THREE.Group {
  const g = new THREE.Group();
  for (const n of names) { const o = new THREE.Object3D(); o.name = n; g.add(o); }
  return g;
}

export interface SimOutcome {
  result: RaceResult | null;
  /** Finish times of all racers (null = didn't finish in time). */
  finishTimes: (number | null)[];
  respawns: number;
  simSeconds: number;
  maxOffTrack: number;
  positionChanges: number;
}

export interface SimOptions {
  /** Vehicle id the player seat drives (bots are matched to it). */
  playerCar?: string;
  /** Stand-in player's pace (fraction of its planned speed). */
  playerPace?: number;
  maxSeconds?: number;
  /** Called after every physics step (for diagnostics). */
  onStep?: (race: Race, t: number) => void;
}

export async function simulateRace(level: LevelDef, opts: SimOptions = {}): Promise<SimOutcome> {
  await RAPIER.init();
  const table = loadVehicleTable();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = 1 / 60;
  const ground = world.createCollider(RAPIER.ColliderDesc.cuboid(600, 1, 600).setTranslation(0, -1, 0).setFriction(1));
  const path = new TrackPath(layoutCurve(LAYOUTS[level.layout].points), level.width / 2);
  const { obstacles, boosts } = planFeatures(path, { obstaclesPerKm: level.obstacles ?? 0, boosts: level.boosts ?? 0, seed: level.id * 977 });
  addObstacleColliders(world, path, obstacles);
  const walls = addWallColliders(world, path);

  const base = table.get(opts.playerCar ?? 'sparrow')!;
  const playerStats = withGrip(base, level.grip ?? 1);
  const p0 = path.pointAt(0);
  const spawn = { position: new THREE.Vector3(p0.x, 0.6, p0.z), yaw: 0 };
  const playerCar = new Car(world, playerStats, dummyModel(playerStats.model.wheelNodes), spawn);
  const models = fieldModels(base, table);
  const specs = planField(level, base, models.bots, models.traffic);
  const bots = specs.map((spec, i) => ({
    spec,
    car: new Car(world, spec.stats, dummyModel(spec.stats.model.wheelNodes), { position: new THREE.Vector3(i * 10, 0.6, 400), yaw: 0 }),
  }));
  let respawns = 0;
  const race = new Race(level, path, playerCar, '#ff6a1a', bots, obstacles, boosts, ground.handle);
  race.wallColliders = walls;
  // Count rescues of cars still racing.
  const origRespawn = race.respawn.bind(race);
  race.respawn = (r) => { if (!r.finished) respawns++; origRespawn(r); };

  // The stand-in "player": a balanced driver at a chosen pace.
  const pace = opts.playerPace ?? 0.9;
  const tuning: DriverTuning = {
    style: 'balanced', pace, latAccel: cornerLimit(playerStats) * 0.75, brakeDecel: playerStats.brakeDecel * 0.75,
    laneBias: 0, followTime: 0.8, passEagerness: 0.7, clearance: 1, sloppiness: 0,
  };
  const stand = new AiDriver(playerStats, path, tuning, playerCar.launchAccel);
  const f = new THREE.Vector3();
  const dt = 1 / 60;
  const maxT = opts.maxSeconds ?? level.laps * path.length / 15 + 30;
  let t = 0, maxOff = 0, changes = 0, lastPlace = 0;
  while (t < maxT) {
    const pc = race.player.car;
    const tr = pc.body.translation();
    pc.forward(f);
    const input = stand.update(dt, race.player.agent, { x: tr.x, z: tr.z, fx: f.x, fz: f.z, v: pc.forwardSpeed() }, {
      path, agents: race.racers.map((r) => r.agent), obstacles, boosts, racing: race.phase !== 'countdown',
    });
    race.fixedUpdate(dt, { ...input });
    race.stepWorld(world);
    race.postStep(dt);
    t += dt;
    opts.onStep?.(race, t);
    if (race.phase === 'racing') {
      for (const r of race.racers) if (!r.finished) maxOff = Math.max(maxOff, Math.abs(r.agent.lateral) - path.halfWidth);
      if (race.player.place !== lastPlace) { changes++; lastPlace = race.player.place; }
    }
    if (race.field.every((r) => r.finished)) break;
  }
  return {
    result: race.result,
    finishTimes: race.field.map((r) => (r.finished ? r.finishTime : null)),
    respawns,
    simSeconds: t,
    maxOffTrack: maxOff,
    positionChanges: changes,
  };
}
