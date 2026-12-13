import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Assets } from '../core/Assets';
import { Grandstands, type StandSpec } from './Grandstands';
import type { MapData } from './MapData';
import { addMacroVariation, terrainGeometry } from './Terrain';
import { Trees } from './Trees';
import { LAYOUTS } from './TrackLayouts';
import { TrackPath, layoutCurve } from '../race/TrackPath';

const DEFAULT_WIDTH = 14;
const CURB_WIDTH = 1.2;
const WORLD_HALF = 600;

export interface TrackOptions {
  /** Circuit control points; defaults to the original Bay Circuit. */
  points?: [number, number][];
  /** Asphalt width in metres (default 14). */
  width?: number;
  /** Free-drive extras: skid pad, jump ramps and cones (default true). Races leave them out. */
  freeDrive?: boolean;
  /** Wet, shiny asphalt for low-grip races. */
  wet?: boolean;
}

export interface Spawn { position: THREE.Vector3; yaw: number }

interface Cone { body: RAPIER.RigidBody; index: number }

/**
 * Phase-1 test area: grass ground, an asphalt circuit with curbs, and a skid pad
 * with a jump and a cone slalom. Purely flat physics ground; the road is visual.
 */
export class TestTrack {
  readonly group = new THREE.Group();
  readonly curve: THREE.CatmullRomCurve3;
  readonly spawn: Spawn;
  /** Sampled centre line for race progress and AI. */
  readonly path: TrackPath;
  readonly width: number;
  readonly freeDrive: boolean;
  readonly wet: boolean;
  /** The flat ground's collider (so contacts with it aren't counted as crashes). */
  groundCollider = -1;
  private cones: Cone[] = [];
  private coneMesh: THREE.InstancedMesh | null = null;
  private coneScale = 1.5;
  stands: Grandstands | null = null;
  trees: Trees | null = null;
  /** How many trees to plant; set lower on weak devices before build(). */
  treeBudget = 3000;

  constructor(private world: RAPIER.World, opts: TrackOptions = {}) {
    this.width = opts.width ?? DEFAULT_WIDTH;
    this.freeDrive = opts.freeDrive ?? true;
    this.wet = opts.wet ?? false;
    this.curve = layoutCurve(opts.points ?? LAYOUTS.bay.points);
    this.path = new TrackPath(this.curve, this.width / 2);
    const p0 = this.curve.getPointAt(0);
    const t0 = this.curve.getTangentAt(0);
    this.spawn = { position: new THREE.Vector3(p0.x, 0.6, p0.z).addScaledVector(t0, 12), yaw: Math.atan2(t0.x, t0.z) };
  }

  mapData(): MapData {
    const pts: [number, number][] = this.curve.getSpacedPoints(Math.ceil(this.lengthMeters / 4)).map((p) => [p.x, p.z]);
    const { x, z, size } = TestTrack.PAD;
    const p0 = this.curve.getPointAt(0);
    const pad = this.freeDrive;
    return {
      halfSize: WORLD_HALF,
      roads: [{ points: pts, width: this.width, closed: true, curb: CURB_WIDTH }],
      areas: pad ? [
        { x, z, w: size, h: size, kind: 'asphalt' },
        { x: x + 30, z: z - 35.5, w: 7, h: 9, kind: 'ramp' },
        { x: x + 30, z: z - 6, w: 7, h: 16, kind: 'ramp' },
      ] : [],
      markers: [
        { x: p0.x, z: p0.z, label: pad ? 'START' : 'START / FINISH', color: '#ffffff' },
        ...(pad ? [{ x, z: z + 25, label: 'SKID PAD', color: '#f2a93b' }] : []),
      ],
      polys: (this.stands?.placed ?? []).map((s) => ({ points: s.footprint, kind: 'stand' as const })),
    };
  }

  get lengthMeters(): number {
    return this.curve.getLength();
  }

  async build(assets: Assets, anisotropy: number): Promise<void> {
    const [grass, asphalt, coneModel] = await Promise.all([
      assets.pbr('assets/textures/aerial_grass_rock', 'aerial_grass_rock', 1, anisotropy),
      assets.pbr('assets/textures/asphalt_02', 'asphalt_02', 1, anisotropy),
      this.freeDrive ? assets.model('assets/models/kenney-car-kit/cone.glb') : Promise.resolve(null),
    ]);

    this.buildGround(grass);
    // Wet: darker, glossier asphalt that picks up the sky in reflections.
    const asphaltOpts = {
      ...asphalt, roughnessMap: this.wet ? null : asphalt.roughnessMap,
      color: this.wet ? 0x5c5f63 : 0x8e8e8e, roughness: this.wet ? 0.38 : 1,
      metalness: this.wet ? 0.12 : 0, envMapIntensity: this.wet ? 1.4 : 1,
      normalScale: new THREE.Vector2(0.8, 0.8),
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
    };
    const asphaltMat = new THREE.MeshStandardMaterial(asphaltOpts);
    // Patchy repairs and a darker rubbered-in line down the middle of the circuit.
    addMacroVariation(asphaltMat, { patch: 45, dark: 0x8a8a8a, light: 0xb2b0ab, detile: 0.35, band: [0.55, 1.75] });
    const padMat = new THREE.MeshStandardMaterial(asphaltOpts);
    addMacroVariation(padMat, { patch: 25, dark: 0x8a8a8a, light: 0xb2b0ab, detile: 0.35 });
    this.buildRoad(asphaltMat);
    if (this.freeDrive && coneModel) {
      this.buildSkidPad(padMat);
      this.buildRamps();
      this.buildCones(coneModel);
    }
    this.buildBounds();
    this.buildStands();
    this.buildTrees();
  }

  private buildGround(tex: { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture }): void {
    // Visual ground extends well past the drivable area so its edge hides in the fog.
    const visualSize = 4000;
    const repeat = visualSize / 10;
    for (const t of [tex.map, tex.normalMap, tex.roughnessMap]) t.repeat.set(repeat, repeat);
    const groundMat = new THREE.MeshStandardMaterial({ ...tex, color: 0xa7b884, roughness: 1 });
    // Lush and dry patches across the field, and a second texture scale to hide tiling.
    addMacroVariation(groundMat, { patch: 70, dark: 0x6f8a4a, light: 0xd0c48e, detile: 0.45 });
    // Flat where you drive, rolling hills from ~700 m out that fade into the haze.
    const ground = new THREE.Mesh(terrainGeometry(visualSize, 200), groundMat);
    ground.receiveShadow = true;
    ground.name = 'ground';
    this.group.add(ground);

    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -1, 0));
    this.groundCollider = this.world.createCollider(RAPIER.ColliderDesc.cuboid(WORLD_HALF, 1, WORLD_HALF).setFriction(1.0), body).handle;
  }

  private buildRoad(mat: THREE.Material): void {
    const len = this.lengthMeters;
    const samples = Math.ceil(len / 2);
    const road = this.ribbon(samples, -this.width / 2, this.width / 2, 0.015, 6);
    const roadMesh = new THREE.Mesh(road, mat);
    roadMesh.receiveShadow = true;
    roadMesh.name = 'road';
    this.group.add(roadMesh);

    const curbMat = new THREE.MeshStandardMaterial({
      map: stripeTexture(), color: 0xb0b0b0, roughness: 0.7,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
    });
    for (const side of [-1, 1]) {
      const inner = side * (this.width / 2);
      const outer = side * (this.width / 2 + CURB_WIDTH);
      const geo = this.ribbon(samples, Math.min(inner, outer), Math.max(inner, outer), 0.03, 3);
      const m = new THREE.Mesh(geo, curbMat);
      m.receiveShadow = true;
      this.group.add(m);
    }

    // White track-limit lines just inside each curb.
    const lineMat = new THREE.MeshStandardMaterial({
      color: 0xe8e8e4, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
    });
    for (const side of [-1, 1]) {
      const a = side * (this.width / 2 - 0.15), b = side * (this.width / 2 - 0.4);
      const m = new THREE.Mesh(this.ribbon(samples, Math.min(a, b), Math.max(a, b), 0.02, 3), lineMat);
      m.receiveShadow = true;
      this.group.add(m);
    }

    // Chequered start line
    const p0 = this.curve.getPointAt(0);
    const t0 = this.curve.getTangentAt(0);
    const line = new THREE.Mesh(
      new THREE.PlaneGeometry(this.width, 2).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({
        map: checkerTexture(), roughness: 0.6,
        polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -12,
      }),
    );
    line.position.set(p0.x, 0.04, p0.z);
    line.rotation.y = Math.atan2(t0.x, t0.z);
    this.group.add(line);
  }

  /** Strip following the curve between lateral offsets a..b (left-positive). */
  private ribbon(samples: number, a: number, b: number, y: number, metersPerTile: number): THREE.BufferGeometry {
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    const len = this.lengthMeters;
    const p = new THREE.Vector3(), t = new THREE.Vector3(), left = new THREE.Vector3();
    for (let i = 0; i <= samples; i++) {
      const u = i / samples;
      this.curve.getPointAt(u % 1, p);
      this.curve.getTangentAt(u % 1, t);
      left.set(t.z, 0, -t.x).normalize();
      pos.push(p.x + left.x * a, y, p.z + left.z * a, p.x + left.x * b, y, p.z + left.z * b);
      const v = (u * len) / metersPerTile;
      uv.push(0, v, (b - a) / metersPerTile, v);
      if (i < samples) {
        const k = i * 2;
        idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    // Ribbon winding can face down depending on curve direction; force normals up.
    const n = g.getAttribute('normal') as THREE.BufferAttribute;
    for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
    // Make sure triangles face +Y
    const ia = g.getIndex();
    if (ia) {
      const v0 = new THREE.Vector3().fromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute, ia.getX(0));
      const v1 = new THREE.Vector3().fromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute, ia.getX(1));
      const v2 = new THREE.Vector3().fromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute, ia.getX(2));
      const face = new THREE.Vector3().crossVectors(v1.clone().sub(v0), v2.clone().sub(v0));
      if (face.y < 0) {
        const arr = ia.array as Uint16Array | Uint32Array;
        for (let i = 0; i < arr.length; i += 3) {
          const tmp = arr[i + 1]!;
          arr[i + 1] = arr[i + 2]!;
          arr[i + 2] = tmp;
        }
      }
    }
    return g;
  }

  /** Skid pad is in the infield, clear of the circuit. */
  static readonly PAD = { x: -20, z: -60, size: 100 };

  private buildSkidPad(mat: THREE.MeshStandardMaterial): void {
    const { x, z, size } = TestTrack.PAD;
    const geo = new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2);
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (size / 6), uv.getY(i) * (size / 6));
    const pad = new THREE.Mesh(geo, mat);
    pad.position.set(x, 0.012, z);
    pad.receiveShadow = true;
    pad.name = 'skidpad';
    this.group.add(pad);
  }

  private buildRamps(): void {
    const { x, z } = TestTrack.PAD;
    const mat = new THREE.MeshStandardMaterial({ color: 0xd9a441, roughness: 0.55, metalness: 0.1, side: THREE.DoubleSide });
    // Kicker, gap, then a longer landing ramp facing the other way.
    this.addRamp(new THREE.Vector3(x + 30, 0, z - 40), 0, 7, 9, 1.5, mat);
    this.addRamp(new THREE.Vector3(x + 30, 0, z + 2), Math.PI, 7, 16, 1.5, mat);
  }

  private addRamp(at: THREE.Vector3, yaw: number, width: number, length: number, height: number, mat: THREE.Material): void {
    const w = width / 2;
    // Wedge rising along +Z
    const v = [
      [-w, 0, 0], [w, 0, 0], [-w, 0, length], [w, 0, length], [-w, height, length], [w, height, length],
    ] as const;
    const faces: [number, number, number][] = [
      [0, 4, 1], [1, 4, 5], // slope
      [2, 3, 4], [3, 5, 4], // back wall
      [0, 2, 4], // left side
      [1, 5, 3], // right side
      [0, 1, 2], [1, 3, 2], // bottom
    ];
    const pos: number[] = [];
    for (const f of faces) for (const i of f) pos.push(...v[i]!);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(at);
    mesh.rotation.y = yaw;
    mesh.castShadow = mesh.receiveShadow = true;
    this.group.add(mesh);

    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(at.x, at.y, at.z).setRotation(q));
    const hull = RAPIER.ColliderDesc.convexHull(new Float32Array(v.flat()));
    if (hull) this.world.createCollider(hull.setFriction(1.0), body);
  }

  private buildCones(model: THREE.Group): void {
    let src: THREE.Mesh | null = null;
    model.traverse((o) => { if (!src && (o as THREE.Mesh).isMesh) src = o as THREE.Mesh; });
    if (!src) return;
    const mesh = src as THREE.Mesh;

    const { x, z } = TestTrack.PAD;
    const spots: [number, number][] = [];
    for (let i = 0; i < 10; i++) spots.push([x - 25, z - 40 + i * 9]); // slalom line
    for (let i = 0; i < 16; i++) { // circle for donuts
      const a = (i / 16) * Math.PI * 2;
      spots.push([x - 5 + Math.cos(a) * 9, z + 25 + Math.sin(a) * 9]);
    }
    for (let i = 0; i < 12; i++) spots.push([x + 25 + (i % 2) * 7, z + 30 + Math.floor(i / 2) * 3]); // gate

    const s = this.coneScale;
    this.coneMesh = new THREE.InstancedMesh(mesh.geometry, mesh.material, spots.length);
    this.coneMesh.castShadow = true;
    this.coneMesh.receiveShadow = true;
    this.coneMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.coneMesh.frustumCulled = false;
    const halfH = 0.2976 * s, radius = 0.238 * s;
    spots.forEach(([cx, cz], index) => {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(cx, 0, cz).setLinearDamping(0.3).setAngularDamping(0.5),
      );
      this.world.createCollider(
        RAPIER.ColliderDesc.cone(halfH, radius).setTranslation(0, halfH, 0).setDensity(25).setFriction(0.7),
        body,
      );
      this.cones.push({ body, index });
    });
    this.group.add(this.coneMesh);
    this.syncCones(true);
  }

  /** Side (+1 left / −1 right) on the outside of the bend at u. */
  private outsideSide(u: number): 1 | -1 {
    const a = this.curve.getTangentAt((u + 0.99) % 1);
    const b = this.curve.getTangentAt((u + 0.01) % 1);
    const t = this.curve.getTangentAt(u);
    const left = new THREE.Vector3(t.z, 0, -t.x);
    const bend = b.sub(a); // points toward the centre of curvature
    return left.dot(bend) > 0 ? -1 : 1;
  }

  private buildStands(): void {
    const specs: StandSpec[] = [
      { u: 0.012, side: 1, length: 76, tiers: 9, roof: true },
      { u: 0.012, side: -1, length: 76, tiers: 9, roof: true },
    ];
    for (const u of [0.13, 0.27, 0.42, 0.57, 0.7, 0.85]) {
      specs.push({ u, side: this.outsideSide(u), length: 40, tiers: 5, roof: u === 0.42 });
    }
    const { x, z, size } = TestTrack.PAD;
    this.stands = new Grandstands(this.world, this.curve, this.width / 2, this.freeDrive ? [{ x, z, half: size / 2 }] : []);
    this.stands.build(specs);
    this.group.add(this.stands.group);
  }

  private buildTrees(): void {
    const { x, z, size } = TestTrack.PAD;
    const rects: [number, number, number, number][] = this.freeDrive ? [[x - size / 2 - 15, z - size / 2 - 15, x + size / 2 + 15, z + size / 2 + 15]] : [];
    for (const st of this.stands?.placed ?? []) {
      const xs = st.footprint.map((p) => p[0]), zs = st.footprint.map((p) => p[1]);
      rects.push([Math.min(...xs) - 18, Math.min(...zs) - 18, Math.max(...xs) + 18, Math.max(...zs) + 18]);
    }
    this.trees = new Trees(this.world, {
      track: this.curve.getSpacedPoints(Math.ceil(this.lengthMeters / 5)),
      trackClear: this.width / 2 + CURB_WIDTH + 24,
      rects,
      boundsHalf: WORLD_HALF,
      maxTrees: this.treeBudget,
    });
    this.trees.build();
    this.group.add(this.trees.group);
  }

  private buildBounds(): void {
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const h = WORLD_HALF;
    for (const [x, z, hx, hz] of [[h, 0, 1, h], [-h, 0, 1, h], [0, h, h, 1], [0, -h, h, 1]] as const) {
      this.world.createCollider(RAPIER.ColliderDesc.cuboid(hx, 10, hz).setTranslation(x, 10, z), body);
    }
  }

  syncCones(force = false): void {
    if (!this.coneMesh) return;
    let dirty = false;
    const s = this.coneScale;
    for (const c of this.cones) {
      if (!force && c.body.isSleeping()) continue;
      const t = c.body.translation(), r = c.body.rotation();
      m4.compose(tv.set(t.x, t.y, t.z), tq.set(r.x, r.y, r.z, r.w), ts.set(s, s, s));
      this.coneMesh.setMatrixAt(c.index, m4);
      dirty = true;
    }
    if (dirty) this.coneMesh.instanceMatrix.needsUpdate = true;
  }
}

const m4 = new THREE.Matrix4();
const tv = new THREE.Vector3();
const tq = new THREE.Quaternion();
const ts = new THREE.Vector3();

function stripeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#c8202a'; g.fillRect(0, 0, 4, 32);
  g.fillStyle = '#eeeeee'; g.fillRect(0, 32, 4, 32);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  return t;
}

function checkerTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 112; c.height = 16;
  const g = c.getContext('2d')!;
  for (let x = 0; x < 14; x++) for (let y = 0; y < 2; y++) {
    g.fillStyle = (x + y) % 2 ? '#111' : '#eee';
    g.fillRect(x * 8, y * 8, 8, 8);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  return t;
}
