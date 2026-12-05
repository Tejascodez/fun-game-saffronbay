import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type CrowdLod, type Spectator, buildCrowd, mulberry32 } from './Crowd';

export interface StandSpec {
  /** Position along the track, 0..1 */
  u: number;
  /** +1 = track's left side, −1 = right side */
  side: 1 | -1;
  length: number;
  tiers: number;
  roof: boolean;
}

export interface PlacedStand {
  spec: StandSpec;
  center: THREE.Vector3;
  yaw: number;
  /** Footprint corners (x, z) for the map, barrier included. */
  footprint: [number, number][];
}

const TIER_DEPTH = 1.0;
const TIER_RISE = 0.55;
const BASE_HEIGHT = 0.7;
const BARRIER_OFFSET = 2.2; // barrier sits this far in front of the stand

/**
 * Places grandstands beside the circuit, drops each one back from the road until
 * its whole footprint is clear of the track, then builds geometry, physics and a crowd.
 */
export class Grandstands {
  readonly group = new THREE.Group();
  readonly placed: PlacedStand[] = [];
  spectatorCount = 0;
  private lods: CrowdLod[] = [];

  /** Swap each stand's crowd between detailed and cheap models by camera distance. */
  updateLod(camera: THREE.Vector3): void {
    for (const l of this.lods) l.update(camera);
  }

  constructor(
    private world: RAPIER.World,
    private curve: THREE.CatmullRomCurve3,
    private roadHalfWidth: number,
    private avoid: { x: number; z: number; half: number }[],
  ) {}

  build(specs: StandSpec[]): void {
    const track = this.curve.getSpacedPoints(400);
    const rand = mulberry32(1337);
    const mats = {
      concrete: new THREE.MeshStandardMaterial({ color: 0x9c9890, roughness: 0.9 }),
      seats: new THREE.MeshStandardMaterial({ color: 0x2f4f7f, roughness: 0.7 }),
      steel: new THREE.MeshStandardMaterial({ color: 0xc9ccd1, metalness: 0.8, roughness: 0.35 }),
      roof: new THREE.MeshStandardMaterial({ color: 0xeeeeea, roughness: 0.6, side: THREE.DoubleSide }),
      barrier: new THREE.MeshStandardMaterial({ color: 0xdedbd2, roughness: 0.85 }),
      fence: new THREE.MeshStandardMaterial({ color: 0x222428, transparent: true, opacity: 0.22, roughness: 0.6, side: THREE.DoubleSide, depthWrite: false }),
      banner: new THREE.MeshStandardMaterial({ map: bannerTexture(), roughness: 0.6 }),
    };

    for (const spec of specs) {
      const placed = this.place(spec, track);
      if (!placed) continue;
      this.placed.push(placed);
      const { geometry, spectators } = this.standGeometry(spec, rand);
      const root = new THREE.Group();
      root.position.copy(placed.center);
      root.rotation.y = placed.yaw;
      for (const [key, list] of geometry) {
        if (!list.length) continue;
        const mesh = new THREE.Mesh(mergeGeometries(list, false)!, mats[key]);
        mesh.castShadow = key !== 'fence' && key !== 'banner';
        mesh.receiveShadow = true;
        root.add(mesh);
      }
      root.updateMatrixWorld(true);
      // Crowd instances live in world space so each stand frustum-culls on its own.
      const world = spectators.map((s) => ({
        position: s.position.clone().applyMatrix4(root.matrixWorld),
        yaw: s.yaw + placed.yaw,
        scale: s.scale,
      }));
      this.spectatorCount += world.length;
      this.group.add(root);
      // Chunk the crowd every ~20 m along the stand so LOD switches per section, not per stand.
      const chunks = new Map<number, Spectator[]>();
      spectators.forEach((sp, i) => {
        const key = Math.floor((sp.position.x + spec.length / 2) / 20);
        const list = chunks.get(key) ?? [];
        list.push(world[i]!);
        chunks.set(key, list);
      });
      for (const list of chunks.values()) {
        const lod = buildCrowd(list, rand);
        this.lods.push(lod);
        this.group.add(lod.near, lod.far);
      }
      this.addColliders(spec, placed);
    }
  }

  /** Try successively larger set-backs until the footprint clears the road and avoid-zones. */
  private place(spec: StandSpec, track: THREE.Vector3[]): PlacedStand | null {
    const p = this.curve.getPointAt(spec.u);
    const t = this.curve.getTangentAt(spec.u);
    const left = new THREE.Vector3(t.z, 0, -t.x).normalize();
    const outward = left.clone().multiplyScalar(spec.side);
    const depth = spec.tiers * TIER_DEPTH + 1;
    // Stand faces the track: local +Z points back toward the road.
    const yaw = Math.atan2(-outward.x, -outward.z);
    const clear = this.roadHalfWidth + 1.2 + 1.5;

    for (let back = clear + BARRIER_OFFSET + 0.5; back < 45; back += 1) {
      const center = p.clone().addScaledVector(outward, back + depth / 2);
      const fp = footprint(center, yaw, spec.length, depth + BARRIER_OFFSET * 2);
      const pts = sampleRect(fp, 6);
      const ok = pts.every(([x, z]) =>
        minDistance(track, x, z) > clear &&
        this.avoid.every((a) => Math.abs(x - a.x) > a.half + 4 || Math.abs(z - a.z) > a.half + 4));
      if (ok) return { spec, center, yaw, footprint: fp };
    }
    return null;
  }

  private standGeometry(spec: StandSpec, rand: () => number) {
    type Key = 'concrete' | 'seats' | 'steel' | 'roof' | 'barrier' | 'fence' | 'banner';
    const geometry = new Map<Key, THREE.BufferGeometry[]>();
    const add = (k: Key, g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0) => {
      const ng = g.index ? g.toNonIndexed() : g;
      if (rx) ng.rotateX(rx);
      ng.translate(x, y, z);
      const list = geometry.get(k) ?? [];
      list.push(ng);
      geometry.set(k, list);
    };
    const L = spec.length, n = spec.tiers;
    const depth = n * TIER_DEPTH + 1;
    const front = depth / 2; // local z of the stand's front edge
    const spectators: Spectator[] = [];

    // Tiers rise toward the back (−Z). Each is a solid step; seats are a thin coloured lip.
    for (let i = 0; i < n; i++) {
      const top = BASE_HEIGHT + TIER_RISE * i;
      const z = front - 0.5 - (i + 0.5) * TIER_DEPTH;
      add('concrete', new THREE.BoxGeometry(L, top, TIER_DEPTH), 0, top / 2, z);
      add('seats', new THREE.BoxGeometry(L, 0.06, 0.35), 0, top + 0.03, z + 0.3);
      for (let x = -L / 2 + 0.5; x < L / 2 - 0.3; x += 0.62 + rand() * 0.25) {
        if (rand() < 0.12) continue; // empty spots
        spectators.push({
          position: new THREE.Vector3(x + (rand() - 0.5) * 0.15, top, z - 0.05 + (rand() - 0.5) * 0.2),
          yaw: (rand() - 0.5) * 0.5,
          scale: 0.92 + rand() * 0.16,
        });
      }
    }
    const topY = BASE_HEIGHT + TIER_RISE * (n - 1);
    const backZ = front - 0.5 - n * TIER_DEPTH;
    add('concrete', new THREE.BoxGeometry(L + 0.4, topY + 2.2, 0.3), 0, (topY + 2.2) / 2, backZ - 0.15); // back wall
    // Front walkway / ledge
    add('concrete', new THREE.BoxGeometry(L, 0.35, 1), 0, 0.175, front - 0.5);

    if (spec.roof) {
      const roofY = topY + 4;
      const roofDepth = depth + 1.5;
      for (let x = -L / 2; x <= L / 2 + 0.01; x += L / Math.max(1, Math.round(L / 12))) {
        add('steel', new THREE.BoxGeometry(0.25, roofY, 0.25), x, roofY / 2, backZ + 0.2);
      }
      add('roof', new THREE.BoxGeometry(L + 1, 0.15, roofDepth), 0, roofY + 0.3, (front + backZ) / 2 + 0.5, -0.08);
    }

    // Track-side barrier with sponsor boards, plus a see-through catch fence.
    const bz = front + BARRIER_OFFSET;
    add('barrier', new THREE.BoxGeometry(L + 2, 1.0, 0.6), 0, 0.5, bz);
    const bannerGeo = new THREE.PlaneGeometry(L + 2, 0.7);
    // Repeat the banner image along the barrier via UVs.
    const uv = bannerGeo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * Math.max(1, Math.round((L + 2) / 14)));
    add('banner', bannerGeo, 0, 0.55, bz + 0.31);
    for (let x = -L / 2 - 1; x <= L / 2 + 1.01; x += 3) add('steel', new THREE.CylinderGeometry(0.05, 0.05, 3.2, 6), x, 2.6, bz - 0.1);
    add('fence', new THREE.PlaneGeometry(L + 2, 2.2), 0, 2.1, bz - 0.1);

    return { geometry, spectators };
  }

  private addColliders(spec: StandSpec, placed: PlacedStand): void {
    const depth = spec.tiers * TIER_DEPTH + 1;
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), placed.yaw);
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(placed.center.x, 0, placed.center.z).setRotation(q),
    );
    const topY = BASE_HEIGHT + TIER_RISE * (spec.tiers - 1);
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(spec.length / 2, (topY + 2) / 2, depth / 2).setTranslation(0, (topY + 2) / 2, 0), body);
    // Barrier + fence: tall enough that a car can't launch over it into the crowd.
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(spec.length / 2 + 1, 1.8, 0.3).setTranslation(0, 1.8, depth / 2 + BARRIER_OFFSET).setFriction(0.3).setRestitution(0.2),
      body,
    );
  }
}

function footprint(center: THREE.Vector3, yaw: number, length: number, depth: number): [number, number][] {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const corners: [number, number][] = [[-length / 2, -depth / 2], [length / 2, -depth / 2], [length / 2, depth / 2], [-length / 2, depth / 2]];
  // Rotation about Y by yaw: x' = x·cos + z·sin, z' = −x·sin + z·cos
  return corners.map(([x, z]) => [center.x + x * c + z * s, center.z - x * s + z * c]);
}

function sampleRect(fp: [number, number][], steps: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < 4; i++) {
    const [ax, az] = fp[i]!;
    const [bx, bz] = fp[(i + 1) % 4]!;
    for (let k = 0; k < steps; k++) out.push([ax + ((bx - ax) * k) / steps, az + ((bz - az) * k) / steps]);
  }
  return out;
}

function minDistance(track: THREE.Vector3[], x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < track.length; i++) {
    const a = track[i]!, b = track[(i + 1) % track.length]!;
    const abx = b.x - a.x, abz = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / (abx * abx + abz * abz || 1)));
    const d = Math.hypot(x - (a.x + abx * t), z - (a.z + abz * t));
    if (d < best) best = d;
  }
  return best;
}

/** Original in-world sponsor boards (fictional businesses from the game's cast). */
function bannerTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 64;
  const g = c.getContext('2d')!;
  const boards: [string, string, string][] = [
    ['SAFFRON BAY', '#f2a93b', '#14161c'],
    ["BRUNO'S GARAGE", '#ffffff', '#c8202a'],
    ['SOL CAPITAL', '#14161c', '#f2c230'],
    ['VARGA RACING', '#ffffff', '#1f5fbf'],
  ];
  const w = c.width / boards.length;
  boards.forEach(([text, fg, bg], i) => {
    g.fillStyle = bg;
    g.fillRect(i * w, 0, w, c.height);
    g.fillStyle = fg;
    g.font = '800 34px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, i * w + w / 2, c.height / 2 + 2);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
