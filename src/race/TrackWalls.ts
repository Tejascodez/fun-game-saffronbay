import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TrackPath } from './TrackPath';

/**
 * Concrete barriers along both edges of a race circuit, so cars stay on the road.
 * The inner face sits a short run-off past the curb (curb 1.2 m + 1.0 m of grass).
 */
export const WALL = {
  /** Distance from the asphalt edge to the wall's inner face (m). */
  gap: 2.2,
  thickness: 0.6,
  height: 1.1,
  /** The inner face leans back this much over its height (Jersey-barrier batter). */
  batter: 0.15,
};

/** Lateral offset (+ = left) of the wall's inner face on one side. */
function innerLateral(path: TrackPath, side: 1 | -1): number {
  return side * (path.halfWidth + WALL.gap);
}

/**
 * Fixed colliders for both walls: one thin box per path sample, slightly overlapping so there
 * are no seams to snag on. Returns their handles, so a race can treat them as one "wall".
 */
export function addWallColliders(world: RAPIER.World, path: TrackPath): Set<number> {
  const handles = new Set<number>();
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const a = { x: 0, z: 0, tx: 0, tz: 1 }, b = { x: 0, z: 0, tx: 0, tz: 1 };
  const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const half = WALL.thickness / 2;
  for (const side of [1, -1] as const) {
    // Collider centre line runs half a thickness outside the inner face.
    const lat = innerLateral(path, side) + side * half;
    for (let i = 0; i < path.count; i++) {
      path.pointAt(i * path.ds, lat, a);
      path.pointAt((i + 1) * path.ds, lat, b);
      const dx = b.x - a.x, dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 1e-3) continue;
      q.setFromAxisAngle(up, Math.atan2(dx, dz));
      const c = world.createCollider(
        RAPIER.ColliderDesc.cuboid(half, WALL.height / 2, len / 2 + 0.2)
          .setTranslation((a.x + b.x) / 2, WALL.height / 2, (a.z + b.z) / 2)
          .setRotation(q)
          // Low friction and bounce: a car that touches the wall slides along it rather than spinning.
          .setFriction(0.15)
          .setRestitution(0.05),
        body,
      );
      handles.add(c.handle);
    }
  }
  return handles;
}

/** Visual barriers: painted red/white inner face, plain concrete top and back. */
export class TrackWallView {
  readonly group = new THREE.Group();

  constructor(path: TrackPath) {
    const faces: THREE.BufferGeometry[] = [], rest: THREE.BufferGeometry[] = [];
    const { height: H, thickness: T, batter } = WALL;
    for (const side of [1, -1] as const) {
      const inner = innerLateral(path, side);
      const s = side;
      // Cross-section points (lateral, y), walking from the inner foot over the top to the outer foot.
      const innerFoot: [number, number] = [inner, 0];
      const innerTop: [number, number] = [inner + s * batter, H];
      const outerTop: [number, number] = [inner + s * T, H];
      const outerFoot: [number, number] = [inner + s * T, 0];
      faces.push(strip(path, innerFoot, innerTop, 4));
      rest.push(strip(path, innerTop, outerTop, 4), strip(path, outerTop, outerFoot, 4));
    }
    const face = new THREE.Mesh(mergeGeometries(faces, false)!, new THREE.MeshStandardMaterial({
      map: barrierTexture(), roughness: 0.8, side: THREE.DoubleSide,
    }));
    const body = new THREE.Mesh(mergeGeometries(rest, false)!, new THREE.MeshStandardMaterial({
      color: 0xc9c6bd, roughness: 0.9, side: THREE.DoubleSide,
    }));
    for (const m of [face, body]) {
      m.castShadow = m.receiveShadow = true;
      m.name = 'track-wall';
      this.group.add(m);
    }
  }
}

/** A surface swept along the whole lap between two cross-section points (lateral, y). */
function strip(path: TrackPath, p0: [number, number], p1: [number, number], metersPerTile: number): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const a = { x: 0, z: 0, tx: 0, tz: 1 };
  const n = path.count;
  for (let i = 0; i <= n; i++) {
    const s = i * path.ds;
    for (const [lat, y] of [p0, p1]) {
      path.pointAt(s, lat, a);
      pos.push(a.x, y, a.z);
    }
    const u = s / metersPerTile;
    uv.push(u, 0, u, 1);
    if (i < n) {
      const k = i * 2;
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Concrete with a red/white painted band along the top, repeating every tile. */
function barrierTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#c9c6bd'; g.fillRect(0, 0, 128, 64);
  // Canvas y runs down, texture v runs up: the band at the top of the canvas is the top of the wall.
  g.fillStyle = '#d7261e'; g.fillRect(0, 0, 64, 22);
  g.fillStyle = '#f2f2ee'; g.fillRect(64, 0, 64, 22);
  // Grimy foot where the tyres rub.
  g.fillStyle = 'rgba(40,40,40,0.35)'; g.fillRect(0, 54, 128, 10);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
