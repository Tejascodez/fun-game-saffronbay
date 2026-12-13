import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fbm, terrainHeight, valueNoise } from './Terrain';

/**
 * Procedural forests: conifers and broadleaf trees scattered in noise-shaped woods and
 * loose singles around the circuit and over the hills. Instanced per chunk with two levels
 * of detail: full trees (and shadows) only near the camera, ~50-triangle stand-ins beyond,
 * so thousands of trees cost about as much as a few hundred. Trees inside the drivable
 * area get trunk colliders.
 */
export interface TreeAvoid {
  /** Points along the track centreline, with the clear distance to keep from them. */
  track: THREE.Vector3[];
  trackClear: number;
  /** Axis-aligned rectangles to keep clear: [minX, minZ, maxX, maxZ]. */
  rects: [number, number, number, number][];
  /** Physics bounds half-size: trees inside get colliders. */
  boundsHalf: number;
  /** Tree budget (lower on weak devices). */
  maxTrees: number;
}

const CHUNK = 350;
/** Chunks closer than this (m) draw full-detail trees; nearer than SHADOW_DIST they cast shadows. */
const NEAR_DIST = 280;
const SHADOW_DIST = 190;
const EXTENT = 1750;

function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Paint a geometry with a vertex colour from `fn(x, y, z)`. */
function paint(g: THREE.BufferGeometry, fn: (x: number, y: number, z: number) => [number, number, number]): THREE.BufferGeometry {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) c.set(fn(p.getX(i), p.getY(i), p.getZ(i)), i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

/** Push vertices in/out by smooth noise so foliage isn't a perfect primitive. */
function lumpy(g: THREE.BufferGeometry, centre: THREE.Vector3, amount: number, freq: number): THREE.BufferGeometry {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const d = v.clone().sub(centre);
    const n = valueNoise(v.x * freq + 3.1, v.y * freq + v.z * freq * 0.7) - 0.5;
    d.multiplyScalar(1 + n * amount);
    p.setXYZ(i, centre.x + d.x, centre.y + d.y, centre.z + d.z);
  }
  g.computeVertexNormals();
  return g;
}

const bark = (): [number, number, number] => [0.16, 0.11, 0.07];

function conifer(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(new THREE.CylinderGeometry(0.12, 0.3, 3.2, 7).translate(0, 1.6, 0).toNonIndexed(), bark));
  const tiers = 5;
  for (let k = 0; k < tiers; k++) {
    const r = 2.5 * (1 - k * 0.17), h = 3.4 - k * 0.2, y = 1.8 + k * 1.75;
    const cone = new THREE.ConeGeometry(r, h, 9, 2, true).translate(0, y + h / 2, 0);
    // Droop the tier edge and jitter it so the silhouette is ragged.
    const p = cone.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), rr = Math.hypot(x, z) / r;
      const n = valueNoise(x * 2.3 + k * 5, z * 2.3) - 0.5;
      p.setXYZ(i, x * (1 + n * 0.35), p.getY(i) - rr * rr * 0.45 + n * 0.3, z * (1 + n * 0.35));
    }
    cone.computeVertexNormals();
    parts.push(paint(cone.toNonIndexed(), (x, yy, z) => {
      const inner = 1 - Math.min(1, Math.hypot(x, z) / r); // darker toward the trunk (self-shadow)
      const top = (yy - 1.8) / (tiers * 1.75 + 3);
      const n = valueNoise(x * 3, z * 3 + yy) * 0.25;
      const k2 = (0.75 + top * 0.45 + n) * (1 - inner * 0.55);
      return [0.075 * k2, 0.15 * k2, 0.075 * k2];
    }));
  }
  return mergeGeometries(parts, false)!;
}

function broadleaf(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(new THREE.CylinderGeometry(0.2, 0.36, 4.4, 7).translate(0, 2.2, 0).toNonIndexed(), bark));
  for (const [a, tilt] of [[0.3, 0.6], [2.4, 0.5], [4.3, 0.65]] as const) {
    const branch = new THREE.CylinderGeometry(0.07, 0.14, 2.2, 5).translate(0, 1.1, 0).rotateZ(tilt).rotateY(a).translate(0, 3.6, 0);
    parts.push(paint(branch.toNonIndexed(), bark));
  }
  const blobs: [number, number, number, number][] = [
    [0, 6.4, 0, 2.7], [1.7, 5.4, 0.6, 2.0], [-1.6, 5.6, -0.4, 2.1], [0.4, 5.3, -1.7, 1.9], [-0.5, 5.2, 1.7, 2.0],
  ];
  for (const [x, y, z, r] of blobs) {
    const g = lumpy(new THREE.IcosahedronGeometry(r, 1).translate(x, y, z), new THREE.Vector3(x, y, z), 0.45, 1.3);
    parts.push(paint(g.toNonIndexed(), (vx, vy, vz) => {
      const under = Math.min(1, Math.max(0, (vy - 4.0) / 3.8)); // darker underneath the canopy
      const n = valueNoise(vx * 2.1, vz * 2.1 + vy) * 0.3;
      const k = (0.55 + under * 0.6 + n);
      return [0.11 * k, 0.19 * k, 0.06 * k];
    }));
  }
  return mergeGeometries(parts, false)!;
}

/** Distant stand-ins: same silhouette and colours, a few dozen triangles. */
function coniferFar(): THREE.BufferGeometry {
  const trunk = paint(new THREE.CylinderGeometry(0.15, 0.3, 2.4, 5).translate(0, 1.2, 0).toNonIndexed(), bark);
  const crown = paint(new THREE.ConeGeometry(2.6, 10.5, 7, 1).translate(0, 1.8 + 5.25, 0).toNonIndexed(), (_x, y) => {
    const k = 0.6 + ((y - 1.8) / 10.5) * 0.5;
    return [0.075 * k, 0.15 * k, 0.075 * k];
  });
  return mergeGeometries([trunk, crown], false)!;
}

function broadleafFar(): THREE.BufferGeometry {
  const trunk = paint(new THREE.CylinderGeometry(0.2, 0.36, 4.4, 5).translate(0, 2.2, 0).toNonIndexed(), bark);
  const crown = lumpy(new THREE.IcosahedronGeometry(1, 1).scale(3.3, 2.7, 3.3).translate(0, 6, 0), new THREE.Vector3(0, 6, 0), 0.3, 0.6);
  return mergeGeometries([trunk, paint(crown.toNonIndexed(), (_x, y) => {
    const k = 0.55 + Math.min(1, Math.max(0, (y - 4) / 4.5)) * 0.55;
    return [0.11 * k, 0.19 * k, 0.06 * k];
  })], false)!;
}

interface Chunk { centre: THREE.Vector2; near: THREE.InstancedMesh[]; far: THREE.InstancedMesh[]; lod: 'near' | 'far' | '' ; shadow: boolean }

export class Trees {
  readonly group = new THREE.Group();
  count = 0;
  private chunks: Chunk[] = [];

  constructor(private world: RAPIER.World, private avoid: TreeAvoid) {
    this.group.name = 'trees';
  }

  build(): void {
    const kinds = [conifer(), broadleaf()];
    const farKinds = [coniferFar(), broadleafFar()];
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0, side: THREE.DoubleSide });
    const rand = mulberry32(1337);

    // Spatial hash of track points for the clearance test.
    const cell = 40;
    const grid = new Map<string, THREE.Vector3[]>();
    for (const p of this.avoid.track) {
      const k = `${Math.floor(p.x / cell)},${Math.floor(p.z / cell)}`;
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(p);
    }
    const clear2 = this.avoid.trackClear ** 2;
    const nearTrack = (x: number, z: number) => {
      const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        for (const p of grid.get(`${cx + i},${cz + j}`) ?? []) if ((p.x - x) ** 2 + (p.z - z) ** 2 < clear2) return true;
      }
      return false;
    };

    type Inst = { m: THREE.Matrix4; c: THREE.Color };
    const chunks = new Map<string, Inst[][]>();
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const q = new THREE.Quaternion(), s = new THREE.Vector3(), pos = new THREE.Vector3();

    for (let i = 0; i < 60000 && this.count < this.avoid.maxTrees; i++) {
      const x = (rand() * 2 - 1) * EXTENT, z = (rand() * 2 - 1) * EXTENT;
      const d = Math.hypot(x, z);
      if (d > EXTENT) continue;
      const wood = fbm(x / 230 + 11, z / 230 - 4, 4);
      const pAccept = Math.min(1, Math.max(0, (wood - 0.47) / 0.1)) * 0.95 + 0.012;
      if (rand() > pAccept) continue;
      if (nearTrack(x, z)) continue;
      if (this.avoid.rects.some(([a, b, c, e]) => x > a && x < c && z > b && z < e)) continue;

      const kind = wood + (rand() - 0.5) * 0.2 > 0.56 ? 0 : 1; // conifers in the denser woods
      const sc = 0.75 + rand() * 0.7;
      pos.set(x, terrainHeight(x, z) - 0.1, z);
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, rand() * Math.PI * 2);
      s.set(sc * (0.9 + rand() * 0.2), sc * (0.85 + rand() * 0.35), sc * (0.9 + rand() * 0.2));
      const hue = rand();
      const c = new THREE.Color().setRGB(0.85 + hue * 0.3, 0.9 + rand() * 0.2, 0.8 + (1 - hue) * 0.25);
      const key = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
      const lists = chunks.get(key) ?? chunks.set(key, [[], []]).get(key)!;
      lists[kind]!.push({ m: new THREE.Matrix4().compose(pos, q, s), c });
      this.count++;

      const h = this.avoid.boundsHalf;
      if (Math.abs(x) < h && Math.abs(z) < h) {
        const r = (kind === 0 ? 0.3 : 0.36) * sc;
        this.world.createCollider(RAPIER.ColliderDesc.cylinder(2, r).setTranslation(x, 2, z), body);
      }
    }

    for (const [key, lists] of chunks) {
      const [cx, cz] = key.split(',').map(Number) as [number, number];
      const chunk: Chunk = { centre: new THREE.Vector2((cx + 0.5) * CHUNK, (cz + 0.5) * CHUNK), near: [], far: [], lod: '', shadow: false };
      lists.forEach((list, kind) => {
        if (!list.length) return;
        for (const [geos, out] of [[kinds, chunk.near], [farKinds, chunk.far]] as const) {
          const mesh = new THREE.InstancedMesh(geos[kind]!, mat, list.length);
          list.forEach((inst, i) => { mesh.setMatrixAt(i, inst.m); mesh.setColorAt(i, inst.c); });
          mesh.receiveShadow = out === chunk.near;
          mesh.castShadow = false;
          mesh.visible = false;
          mesh.computeBoundingSphere();
          out.push(mesh);
          this.group.add(mesh);
        }
      });
      this.chunks.push(chunk);
    }
    this.update(new THREE.Vector3());
  }

  /** Pick each chunk's level of detail from the camera position (cheap: a few dozen chunks). */
  update(camera: THREE.Vector3): void {
    for (const c of this.chunks) {
      const d = Math.hypot(c.centre.x - camera.x, c.centre.y - camera.z) - CHUNK * 0.7;
      const lod = d < NEAR_DIST ? 'near' : 'far';
      if (lod !== c.lod) {
        c.lod = lod;
        for (const m of c.near) m.visible = lod === 'near';
        for (const m of c.far) m.visible = lod === 'far';
      }
      const shadow = d < SHADOW_DIST;
      if (shadow !== c.shadow) {
        c.shadow = shadow;
        for (const m of c.near) m.castShadow = shadow;
      }
    }
  }
}
