import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TrackFeature } from '../ai/AiDriver';
import { mulberry32 } from '../world/Crowd';
import type { TrackPath } from './TrackPath';

export type ObstacleKind = 'blocks' | 'tyres';
export interface Obstacle extends TrackFeature { kind: ObstacleKind }

const SIZE: Record<ObstacleKind, { halfWidth: number; length: number; height: number }> = {
  blocks: { halfWidth: 2.2, length: 1.0, height: 0.95 },
  tyres: { halfWidth: 1.25, length: 1.3, height: 1.1 },
};
const BOOST = { halfWidth: 1.9, length: 9 };
/** Keep the start/finish straight clear (m after and before the line). */
const CLEAR_AFTER_START = 160;
const CLEAR_BEFORE_START = 90;
/** Narrowest gap left beside an obstacle (m). */
const MIN_GAP = 4.6;

/**
 * Places obstacles and boost pads along the lap (deterministic per level), so AI and player
 * face the same layout every attempt.
 */
export function planFeatures(path: TrackPath, opts: { obstaclesPerKm: number; boosts: number; seed: number }): { obstacles: Obstacle[]; boosts: TrackFeature[] } {
  const rand = mulberry32(opts.seed);
  const L = path.length;
  const hw = path.halfWidth;
  const line = path.racingLine(2.2);
  const boosts: TrackFeature[] = [];

  for (let k = 0; k < opts.boosts; k++) {
    // Start of a straight-ish stretch near an even spacing.
    let s = Math.max(CLEAR_AFTER_START * 0.5, (L * (k + 0.35)) / opts.boosts);
    for (let tries = 0; tries < 80; tries++, s += 4) {
      const i = path.wrap(Math.round(s / path.ds));
      if (path.maxCurvatureAhead(i, 45) < 1 / 140) break;
    }
    if (s > L - CLEAR_BEFORE_START) continue;
    const i = path.wrap(Math.round(s / path.ds));
    const lateral = clampLat(line[i]! + (rand() - 0.5) * 3, BOOST.halfWidth + 0.4, hw);
    boosts.push({ s, lateral, ...BOOST });
  }

  const obstacles: Obstacle[] = [];
  if (opts.obstaclesPerKm > 0) {
    const step = 1000 / opts.obstaclesPerKm;
    let s = CLEAR_AFTER_START;
    while (s < L - CLEAR_BEFORE_START) {
      const i = path.wrap(Math.round(s / path.ds));
      // Not mid-hairpin, and not on a boost pad.
      const tight = path.maxCurvatureAhead(path.wrap(i - 15), 60) > 1 / 55;
      const onPad = boosts.some((b) => Math.abs(b.s - s) < 30);
      if (tight || onPad) { s += 12; continue; }
      const kind: ObstacleKind = rand() < 0.5 ? 'blocks' : 'tyres';
      const size = SIZE[kind];
      // On or near the racing line, which is what makes them bite.
      let lateral = clampLat(line[i]! + (rand() - 0.5) * 4, size.halfWidth + 0.3, hw);
      // Always leave a car-wide gap on one side.
      const left = hw - (lateral + size.halfWidth), right = lateral - size.halfWidth + hw;
      if (Math.max(left, right) < MIN_GAP) lateral = clampLat(lateral + (left > right ? -1 : 1) * (MIN_GAP - Math.max(left, right)), size.halfWidth, hw);
      obstacles.push({ s, lateral, halfWidth: size.halfWidth, length: size.length, kind });
      s += step * (0.75 + rand() * 0.5);
    }
  }
  return { obstacles, boosts };
}

function clampLat(v: number, half: number, hw: number): number {
  const m = Math.max(0, hw - half - 0.3);
  return Math.max(-m, Math.min(m, v));
}

/** Fixed colliders for obstacles (no rendering, so it also works in headless tests). */
export function addObstacleColliders(world: RAPIER.World, path: TrackPath, obstacles: readonly Obstacle[]): void {
  const p = { x: 0, z: 0, tx: 0, tz: 1 };
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  for (const ob of obstacles) {
    path.pointAt(ob.s, ob.lateral, p);
    q.setFromAxisAngle(up, Math.atan2(p.tx, p.tz));
    const size = SIZE[ob.kind];
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(size.halfWidth, size.height / 2, size.length / 2)
        .setTranslation(p.x, size.height / 2, p.z).setRotation(q).setFriction(0.6).setRestitution(0.2),
      body,
    );
  }
}

/** Visual meshes for the planned features (colliders come from addObstacleColliders). */
export class TrackFeatureView {
  readonly group = new THREE.Group();
  private boostMat: THREE.MeshBasicMaterial | null = null;

  constructor(path: TrackPath, obstacles: readonly Obstacle[], boosts: readonly TrackFeature[]) {
    const p = { x: 0, z: 0, tx: 0, tz: 1 };
    const blocks: THREE.BufferGeometry[] = [], tyres: THREE.BufferGeometry[] = [], rims: THREE.BufferGeometry[] = [];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);

    for (const ob of obstacles) {
      path.pointAt(ob.s, ob.lateral, p);
      q.setFromAxisAngle(up, Math.atan2(p.tx, p.tz));
      const size = SIZE[ob.kind];
      if (ob.kind === 'blocks') {
        // Two water-filled barriers side by side, slightly tapered.
        for (const off of [-size.halfWidth / 2, size.halfWidth / 2]) {
          const g = new THREE.BoxGeometry(size.halfWidth - 0.08, size.height, size.length);
          g.translate(off, size.height / 2, 0);
          blocks.push(g.applyMatrix4(m.compose(new THREE.Vector3(p.x, 0, p.z), q, ONE)));
        }
      } else {
        // Two stacks of three tyres.
        for (const off of [-0.62, 0.62]) {
          for (let h = 0; h < 3; h++) {
            const g = new THREE.TorusGeometry(0.42, 0.2, 8, 16).rotateX(Math.PI / 2);
            g.translate(off, 0.2 + h * 0.36, 0);
            tyres.push(g.applyMatrix4(m.compose(new THREE.Vector3(p.x, 0, p.z), q, ONE)));
          }
          const rim = new THREE.CylinderGeometry(0.25, 0.25, 1.05, 10);
          rim.translate(off, 0.52, 0);
          rims.push(rim.applyMatrix4(m.compose(new THREE.Vector3(p.x, 0, p.z), q, ONE)));
        }
      }
    }
    const add = (list: THREE.BufferGeometry[], mat: THREE.Material) => {
      if (!list.length) return;
      const mesh = new THREE.Mesh(mergeGeometries(list, false)!, mat);
      mesh.castShadow = mesh.receiveShadow = true;
      this.group.add(mesh);
    };
    add(blocks, new THREE.MeshStandardMaterial({ map: stripeTexture(), roughness: 0.6 }));
    add(tyres, new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.9 }));
    add(rims, new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.5 }));

    if (boosts.length) {
      const tex = chevronTexture();
      this.boostMat = new THREE.MeshBasicMaterial({
        map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16, toneMapped: false,
      });
      const geos: THREE.BufferGeometry[] = [];
      for (const b of boosts) {
        path.pointAt(b.s + b.length / 2, b.lateral, p);
        q.setFromAxisAngle(up, Math.atan2(p.tx, p.tz));
        const g = new THREE.PlaneGeometry(b.halfWidth * 2, b.length).rotateX(-Math.PI / 2);
        // Plane's +V runs toward -Z after the rotation; flip so chevrons point along travel.
        g.rotateY(Math.PI);
        geos.push(g.applyMatrix4(m.compose(new THREE.Vector3(p.x, 0.05, p.z), q, ONE)));
      }
      const mesh = new THREE.Mesh(mergeGeometries(geos, false)!, this.boostMat);
      mesh.renderOrder = 2;
      this.group.add(mesh);
    }
  }

  /** Scroll the chevrons. */
  update(time: number): void {
    if (this.boostMat?.map) this.boostMat.map.offset.y = -time * 1.6;
  }
}

const ONE = new THREE.Vector3(1, 1, 1);

function stripeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#eeeeee'; g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#d7261e';
  for (let i = -64; i < 128; i += 32) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 16, 0); g.lineTo(i + 16 + 64, 64); g.lineTo(i + 64, 64); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function chevronTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(20,200,255,0.25)';
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = 'rgba(120,240,255,0.95)';
  g.beginPath();
  g.moveTo(6, 44); g.lineTo(32, 18); g.lineTo(58, 44); g.lineTo(58, 56); g.lineTo(32, 30); g.lineTo(6, 56);
  g.closePath(); g.fill();
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1, 3);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
