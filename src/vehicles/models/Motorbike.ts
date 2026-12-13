import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type Key, interp, loft, superellipse } from './geometry';

/**
 * Procedural motorbikes: three original designs (no brand marks or factory liveries),
 * after the bike types in the user's reference image:
 *  - sport:     full-fairing supersport, tucked rider, cast wheels
 *  - adventure: tall adventure tourer, big screen, stacked lights, wire wheels
 *  - rally:     slim rally dual-sport, high beak fender, knobbly tyres, upswept exhaust
 *
 * Layout matches the cars: origin at ground, +Z forward, +X = bike's left.
 * Everything sits under a group named `lean`, which `Car` rolls into corners.
 * Wheel groups `wheel-front` / `wheel-rear` are steered/raised by `Car`; their
 * `userData.spin` child spins. The fork and front fender live in `wheel-front`
 * so they turn with the bars.
 */
export type BikeStyle = 'sport' | 'adventure' | 'rally';

export interface BikeOptions {
  style: BikeStyle;
  paint: THREE.ColorRepresentation;
  /** Physics wheel radius: where `Car` puts the wheel-group origin. */
  wheelRadius: number;
  frontZ: number;
  rearZ: number;
}

type V = [number, number, number];

interface Pose { hip: V; shoulder: V; head: V; grip: V; knee: V; foot: V }

interface Spec {
  body: { z: [number, number]; top: Key[]; bottom: Key[]; halfW: Key[]; n: number };
  seat: [number, number];
  accent: string;
  /** Bodywork below height y, or behind z, takes the accent colour: [y, z] (−99 = unused). Drawn in the shader for a crisp line. */
  accentCut: [number, number];
  front: { r: number; width: number };
  rear: { r: number; width: number };
  wheel: 'cast' | 'wire';
  knobs: [number, number, number] | null; // knob size, or slick
  head: [number, number]; // steering head (y, z)
  pivot: [number, number]; // swingarm pivot (y, z)
  forkUpper: 'gold' | 'black';
  helmet: 'paint' | 'accent';
  pose: Pose;
}

const SPECS: Record<BikeStyle, Spec> = {
  sport: {
    body: {
      z: [-0.98, 0.93],
      top: [[-0.98, 0.98], [-0.75, 0.97], [-0.52, 0.9], [-0.32, 0.86], [-0.14, 0.99], [0.12, 1.04], [0.36, 1.0], [0.55, 0.99], [0.75, 0.9], [0.93, 0.74]],
      bottom: [[-0.98, 0.92], [-0.7, 0.78], [-0.46, 0.7], [-0.36, 0.34], [0.34, 0.3], [0.45, 0.68], [0.7, 0.68], [0.93, 0.68]],
      halfW: [[-0.98, 0.04], [-0.7, 0.11], [-0.45, 0.15], [-0.3, 0.17], [-0.1, 0.21], [0.15, 0.21], [0.35, 0.2], [0.55, 0.2], [0.75, 0.14], [0.93, 0.04]],
      n: 2.4,
    },
    seat: [-0.5, -0.22],
    accent: '#f2f3f5',
    accentCut: [0.56, -99], // white lower fairing
    front: { r: 0.31, width: 0.12 },
    rear: { r: 0.31, width: 0.19 },
    wheel: 'cast',
    knobs: null,
    head: [0.98, 0.5],
    pivot: [0.45, -0.32],
    forkUpper: 'gold',
    helmet: 'paint',
    pose: { hip: [0, 0.97, -0.38], shoulder: [0, 1.27, 0.02], head: [0, 1.36, 0.2], grip: [0.3, 0.98, 0.4], knee: [0.25, 0.8, 0.0], foot: [0.19, 0.44, -0.42] },
  },
  adventure: {
    body: {
      z: [-1.02, 0.96],
      top: [[-1.02, 1.03], [-0.8, 1.04], [-0.56, 0.99], [-0.36, 0.96], [-0.16, 1.1], [0.15, 1.16], [0.4, 1.19], [0.62, 1.22], [0.82, 1.06], [0.96, 0.88]],
      bottom: [[-1.02, 0.95], [-0.75, 0.83], [-0.5, 0.79], [-0.2, 0.73], [0.2, 0.71], [0.45, 0.78], [0.75, 0.9], [0.96, 0.82]],
      halfW: [[-1.02, 0.1], [-0.8, 0.14], [-0.5, 0.17], [-0.2, 0.24], [0.1, 0.27], [0.4, 0.25], [0.62, 0.2], [0.82, 0.15], [0.96, 0.07]],
      n: 3.2,
    },
    seat: [-0.62, -0.18],
    accent: '#25282e',
    accentCut: [0.86, -0.7], // dark lower panels and tail; paint on tank and nose
    front: { r: 0.37, width: 0.11 },
    rear: { r: 0.34, width: 0.15 },
    wheel: 'wire',
    knobs: [0.035, 0.018, 0.04],
    head: [1.12, 0.56],
    pivot: [0.52, -0.3],
    forkUpper: 'gold',
    helmet: 'accent',
    pose: { hip: [0, 1.06, -0.38], shoulder: [0, 1.55, -0.2], head: [0, 1.78, -0.13], grip: [0.37, 1.27, 0.42], knee: [0.25, 0.98, 0.06], foot: [0.2, 0.5, -0.12] },
  },
  rally: {
    body: {
      z: [-1.04, 0.52],
      top: [[-1.04, 1.02], [-0.7, 1.0], [-0.3, 0.99], [0.0, 1.04], [0.2, 1.09], [0.38, 1.07], [0.52, 1.0]],
      bottom: [[-1.04, 0.96], [-0.75, 0.87], [-0.45, 0.83], [-0.1, 0.73], [0.2, 0.67], [0.42, 0.8], [0.52, 0.93]],
      halfW: [[-1.04, 0.06], [-0.7, 0.12], [-0.3, 0.13], [0.0, 0.16], [0.25, 0.24], [0.42, 0.2], [0.52, 0.08]],
      n: 2.8,
    },
    seat: [-0.78, 0.06],
    accent: '#f4f5f7',
    accentCut: [-99, -0.04], // white side panels and tail; paint on the radiator shrouds
    front: { r: 0.38, width: 0.1 },
    rear: { r: 0.35, width: 0.14 },
    wheel: 'wire',
    knobs: [0.045, 0.03, 0.045],
    head: [1.08, 0.52],
    pivot: [0.55, -0.3],
    forkUpper: 'gold',
    helmet: 'paint',
    pose: { hip: [0, 1.11, -0.26], shoulder: [0, 1.56, -0.06], head: [0, 1.79, 0.02], grip: [0.38, 1.21, 0.42], knee: [0.23, 1.0, 0.18], foot: [0.2, 0.5, -0.08] },
  },
};

const Y_AXIS = new THREE.Vector3(0, 1, 0);

/** Capsule (or cylinder) from a to b. */
function tube(a: V, b: V, r: number, capsule = true): THREE.BufferGeometry {
  const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
  const dir = vb.clone().sub(va);
  const len = Math.max(1e-3, dir.length());
  const g = capsule ? new THREE.CapsuleGeometry(r, len, 4, 10) : new THREE.CylinderGeometry(r, r, len, 12);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y_AXIS, dir.normalize()));
  g.translate((va.x + vb.x) / 2, (va.y + vb.y) / 2, (va.z + vb.z) / 2);
  return g;
}

function box(w: number, h: number, d: number, pos: V, rotX = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rotX) g.rotateX(rotX);
  return g.translate(...pos);
}

const mirrorX = (v: V, side: number): V => [v[0] * side, v[1], v[2]];

export function buildMotorbike(opts: BikeOptions): THREE.Group {
  const spec = SPECS[opts.style];
  const root = new THREE.Group();
  root.name = `bike-${opts.style}`;
  const lean = new THREE.Group();
  lean.name = 'lean';
  root.add(lean);

  const m = {
    body: twoTone(opts.paint, spec.accent, spec.accentCut),
    paint: new THREE.MeshPhysicalMaterial({ color: opts.paint, roughness: 0.32, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide }),
    accent: new THREE.MeshPhysicalMaterial({ color: spec.accent, roughness: 0.35, metalness: 0.05, clearcoat: 0.8, clearcoatRoughness: 0.1, side: THREE.DoubleSide }),
    plastic: new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.7, side: THREE.DoubleSide }),
    seat: new THREE.MeshStandardMaterial({ color: 0x101114, roughness: 0.9 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x3b3f46, roughness: 0.45, metalness: 0.8 }),
    alloy: new THREE.MeshStandardMaterial({ color: 0xb9bec6, roughness: 0.3, metalness: 1 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xd9a43a, roughness: 0.25, metalness: 1 }),
    exhaust: new THREE.MeshStandardMaterial({ color: 0x8d8f94, roughness: 0.22, metalness: 1 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.92 }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x2a3440, roughness: 0.05, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide }),
    visor: new THREE.MeshPhysicalMaterial({ color: 0x07080a, roughness: 0.08, metalness: 0.4, clearcoat: 1 }),
    headlight: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xe8f2ff, emissiveIntensity: 4 }),
    taillight: new THREE.MeshStandardMaterial({ color: 0x300000, emissive: 0xff1a10, emissiveIntensity: 4 }),
    suit: new THREE.MeshStandardMaterial({ color: 0x353a44, roughness: 0.72 }),
    suitPanel: new THREE.MeshStandardMaterial({ color: opts.paint, roughness: 0.6 }),
    boot: new THREE.MeshStandardMaterial({ color: 0x0c0c0e, roughness: 0.6 }),
  };
  type Mat = keyof typeof m;

  /** Collects geometry per material, then merges it into one mesh per material under `parent`. */
  const batch = () => {
    const parts = new Map<Mat, THREE.BufferGeometry[]>();
    return {
      add(mat: Mat, geo: THREE.BufferGeometry) {
        const g = geo.index ? geo.toNonIndexed() : geo;
        for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
        if (!g.getAttribute('normal')) g.computeVertexNormals();
        const list = parts.get(mat) ?? [];
        list.push(g);
        parts.set(mat, list);
      },
      flush(parent: THREE.Object3D) {
        for (const [mat, geos] of parts) {
          const mesh = new THREE.Mesh(mergeGeometries(geos, false)!, m[mat]);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          parent.add(mesh);
        }
      },
    };
  };
  const b = batch();

  // ---------------------------------------------------------------- bodywork
  const { body } = spec;
  const zs: number[] = [];
  const N = 120;
  for (let i = 0; i <= N; i++) zs.push(body.z[0] + (body.z[1] - body.z[0]) * (0.5 - 0.5 * Math.cos((i / N) * Math.PI)));
  const shell = loft(zs, 96, (z, u) => {
    const top = interp(body.top, z), bottom = interp(body.bottom, z);
    return superellipse(u, interp(body.halfW, z), top, bottom, body.n, (top + bottom) / 2);
  });
  b.add('body', shell);

  // Seat: a padded strip following the top line.
  const seatZs = Array.from({ length: 17 }, (_, i) => spec.seat[0] + ((spec.seat[1] - spec.seat[0]) * i) / 16);
  b.add('seat', loft(seatZs, 24, (z, u) => {
    const top = interp(body.top, z);
    return superellipse(u, interp(body.halfW, z) * 0.82, top + 0.035, top - 0.05, 3, top - 0.01);
  }));

  // Swingarm (both sides) from pivot to rear axle, plus footpegs.
  const [pivY, pivZ] = spec.pivot;
  for (const sd of [1, -1]) {
    b.add('metal', tube([0.12 * sd, pivY, pivZ], [0.11 * sd, spec.rear.r, opts.rearZ], 0.032, false));
    b.add('alloy', tube(mirrorX([0.12, spec.pose.foot[1] - 0.02, spec.pose.foot[2] + 0.02], sd), mirrorX([0.22, spec.pose.foot[1] - 0.02, spec.pose.foot[2] + 0.02], sd), 0.014));
  }
  b.add('metal', box(0.26, 0.08, 0.1, [0, pivY, pivZ]));

  // Steering head, top clamp and bars.
  const [headY, headZ] = spec.head;
  b.add('metal', box(0.24, 0.05, 0.12, [0, headY + 0.02, headZ]));
  const grip = spec.pose.grip;
  if (opts.style === 'sport') {
    for (const sd of [1, -1]) b.add('metal', tube([0.1 * sd, headY - 0.02, headZ - 0.02], mirrorX(grip, sd), 0.016));
  } else {
    b.add('metal', tube([-grip[0], grip[1], grip[2]], [grip[0], grip[1], grip[2]], 0.014, false));
    b.add('metal', tube([0, headY + 0.03, headZ], [0, grip[1], grip[2]], 0.02));
    for (const sd of [1, -1]) b.add('accent', box(0.05, 0.1, 0.13, mirrorX([grip[0] + 0.02, grip[1] + 0.02, grip[2] + 0.06], sd)));
  }
  for (const sd of [1, -1]) b.add('rubber', tube(mirrorX([grip[0] - 0.08, grip[1], grip[2]], sd), mirrorX([grip[0] + 0.01, grip[1], grip[2]], sd), 0.02));

  // ---------------------------------------------------------------- style details
  if (opts.style === 'sport') {
    // Smoked bubble screen on the nose.
    const screen = new THREE.SphereGeometry(1, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2);
    screen.scale(0.17, 0.13, 0.27).rotateX(0.32).translate(0, 0.98, 0.6);
    b.add('glass', screen);
    for (const sd of [1, -1]) {
      b.add('headlight', box(0.07, 0.026, 0.05, [0.055 * sd, 0.79, 0.895], -0.5));
      b.add('plastic', tube([0.17 * sd, 1.02, 0.56], [0.24 * sd, 1.08, 0.58], 0.008));
      b.add('plastic', box(0.08, 0.045, 0.02, [0.27 * sd, 1.09, 0.58]));
    }
    b.add('taillight', box(0.07, 0.03, 0.02, [0, 0.95, -0.975]));
    b.add('plastic', box(0.18, 0.02, 0.22, [0, 0.72, -0.86], -0.6)); // tail tidy
    // Short side-exit can on the right.
    b.add('metal', tube([-0.08, 0.32, 0.05], [-0.14, 0.36, -0.28], 0.03, false));
    b.add('exhaust', tube([-0.15, 0.38, -0.3], [-0.2, 0.52, -0.62], 0.055));
    b.add('metal', new THREE.CircleGeometry(0.04, 16).rotateY(Math.PI).rotateX(-0.42).translate(-0.2, 0.53, -0.64));
  } else if (opts.style === 'adventure') {
    // Tall screen and stacked headlights.
    b.add('glass', box(0.34, 0.34, 0.012, [0, 1.36, 0.74], -0.45));
    b.add('headlight', box(0.11, 0.05, 0.04, [0, 1.02, 0.94], -0.4));
    b.add('headlight', box(0.15, 0.045, 0.04, [0, 0.93, 0.965], -0.3));
    // High beak under the nose.
    b.add('paint', new THREE.ConeGeometry(0.12, 0.34, 4, 1).rotateY(Math.PI / 4).scale(1, 1, 0.35).rotateX(Math.PI / 2 + 0.25).translate(0, 0.86, 1.04));
    // Twin engine, crash bars and bash plate.
    b.add('metal', box(0.36, 0.34, 0.48, [0, 0.55, 0.05]));
    b.add('metal', box(0.3, 0.16, 0.22, [0, 0.76, 0.22], 0.35));
    b.add('alloy', box(0.32, 0.03, 0.56, [0, 0.33, 0.06], 0.1));
    for (const sd of [1, -1]) b.add('plastic', tube([0.2 * sd, 0.95, 0.42], [0.28 * sd, 0.55, 0.3], 0.016));
    // Luggage rack and tail light.
    b.add('plastic', box(0.26, 0.02, 0.3, [0, 1.07, -0.86]));
    b.add('taillight', box(0.09, 0.035, 0.02, [0, 0.98, -1.03]));
    // High exhaust can on the right.
    b.add('metal', tube([-0.12, 0.42, 0.2], [-0.18, 0.5, -0.4], 0.03, false));
    b.add('exhaust', tube([-0.19, 0.55, -0.44], [-0.22, 0.75, -0.86], 0.065));
  } else {
    // Rally tower: number board with headlight and a tiny screen.
    b.add('paint', box(0.24, 0.26, 0.05, [0, 1.12, 0.6], -0.35));
    b.add('headlight', box(0.1, 0.06, 0.03, [0, 1.1, 0.635], -0.35));
    b.add('glass', box(0.2, 0.12, 0.01, [0, 1.3, 0.58], -0.55));
    // Long high beak fender.
    b.add('accent', box(0.13, 0.025, 0.6, [0, 0.95, 0.86], 0.12));
    // Single-cylinder engine, frame rails, skid plate.
    b.add('metal', box(0.24, 0.34, 0.36, [0, 0.52, 0.04]));
    b.add('metal', box(0.18, 0.2, 0.16, [0, 0.74, 0.12], 0.3));
    b.add('alloy', box(0.26, 0.03, 0.44, [0, 0.33, 0.05], 0.12));
    for (const sd of [1, -1]) {
      b.add('alloy', tube([0.05 * sd, headY - 0.05, headZ - 0.03], [0.11 * sd, 0.4, -0.05], 0.018));
      b.add('alloy', tube([0.11 * sd, 0.4, -0.05], [0.1 * sd, pivY, pivZ], 0.018));
    }
    b.add('taillight', box(0.06, 0.03, 0.02, [0, 0.98, -1.04]));
    // Upswept exhaust to the tail on the right.
    b.add('metal', tube([-0.08, 0.6, 0.22], [-0.12, 0.38, -0.02], 0.026));
    b.add('metal', tube([-0.12, 0.38, -0.02], [-0.16, 0.74, -0.5], 0.026));
    b.add('exhaust', tube([-0.16, 0.76, -0.52], [-0.17, 0.92, -0.92], 0.055));
  }

  // ---------------------------------------------------------------- rider
  const p = spec.pose;
  // Torso: broad at the shoulders, with a paint-coloured panel down each side.
  b.add('suit', tube(p.hip, p.shoulder, 0.17).scale(1.2, 1, 1));
  b.add('suitPanel', tube([p.hip[0], p.hip[1] + 0.05, p.hip[2]], [p.shoulder[0], p.shoulder[1] - 0.05, p.shoulder[2]], 0.172).scale(1.22, 1, 0.45));
  b.add('suit', new THREE.SphereGeometry(0.2, 16, 10).scale(1.15, 0.7, 0.9).translate(p.shoulder[0], p.shoulder[1] - 0.02, p.shoulder[2]));
  b.add('suit', tube([0, p.shoulder[1] + 0.02, p.shoulder[2]], [p.head[0], p.head[1] - 0.06, p.head[2]], 0.06));
  const helmet = new THREE.SphereGeometry(0.15, 20, 14).scale(1, 0.95, 1.12).translate(...p.head);
  b.add(spec.helmet === 'paint' ? 'paint' : 'accent', helmet);
  b.add('visor', new THREE.SphereGeometry(0.152, 18, 8, Math.PI * 0.18, Math.PI * 0.64, Math.PI * 0.36, Math.PI * 0.2)
    .scale(1, 0.95, 1.12).translate(...p.head));
  for (const sd of [1, -1]) {
    const shoulder: V = [0.19 * sd, p.shoulder[1] - 0.02, p.shoulder[2]];
    const g = mirrorX(p.grip, sd);
    const elbow: V = [(shoulder[0] + g[0]) / 2 + 0.07 * sd, (shoulder[1] + g[1]) / 2 - 0.07, (shoulder[2] + g[2]) / 2 - 0.04];
    b.add('suitPanel', tube(shoulder, elbow, 0.064));
    b.add('suit', tube(elbow, g, 0.055));
    b.add('boot', new THREE.SphereGeometry(0.055, 10, 8).translate(...g));
    const hip: V = [0.12 * sd, p.hip[1] - 0.02, p.hip[2] + 0.02];
    const knee = mirrorX(p.knee, sd), foot = mirrorX(p.foot, sd);
    b.add('suit', tube(hip, knee, 0.09));
    b.add('suitPanel', new THREE.SphereGeometry(0.075, 10, 8).translate(...knee)); // knee armour
    b.add('suit', tube(knee, foot, 0.068));
    b.add('boot', tube([foot[0], foot[1] + 0.12, foot[2] - 0.01], [foot[0], foot[1] - 0.01, foot[2] + 0.02], 0.065));
    b.add('boot', box(0.1, 0.07, 0.22, [foot[0], foot[1] - 0.03, foot[2] + 0.06]));
  }

  b.flush(lean);

  // ---------------------------------------------------------------- wheels, fork, fender
  const front = buildWheel(spec, 'front', m, opts.wheelRadius);
  front.name = 'wheel-front';
  front.position.set(0, opts.wheelRadius, opts.frontZ);
  const fb = batch();
  const axle: V = [0, spec.front.r - opts.wheelRadius, 0];
  const forkTop: V = [0, headY - opts.wheelRadius - 0.02, headZ - opts.frontZ];
  const lowerEnd: V = [0, axle[1] + (forkTop[1] - axle[1]) * 0.45, axle[2] + (forkTop[2] - axle[2]) * 0.45];
  for (const sd of [1, -1]) {
    const x = 0.105 * sd;
    fb.add('metal', tube([x, axle[1], axle[2]], [x, lowerEnd[1], lowerEnd[2]], 0.03, false));
    fb.add(spec.forkUpper === 'gold' ? 'gold' : 'plastic', tube([x, lowerEnd[1], lowerEnd[2]], [x, forkTop[1], forkTop[2]], 0.026, false));
    fb.add('metal', box(0.03, 0.08, 0.1, [x - 0.03 * sd, axle[1] + 0.08, axle[2] - 0.1])); // caliper
  }
  fb.add('metal', box(0.25, 0.05, 0.1, [0, forkTop[1] - 0.12, forkTop[2] + 0.02])); // lower clamp
  if (opts.style === 'sport') {
    const r = spec.front.r + 0.03;
    fb.add('paint', new THREE.CylinderGeometry(r, r, 0.14, 20, 1, true, 0.35, 1.5).rotateZ(Math.PI / 2).translate(0, axle[1], 0));
  } else {
    const r = spec.front.r + 0.05;
    fb.add('plastic', new THREE.CylinderGeometry(r, r, 0.13, 20, 1, true, 0.5, 1.1).rotateZ(Math.PI / 2).translate(0, axle[1], 0));
  }
  fb.flush(front);
  lean.add(front);

  const rear = buildWheel(spec, 'rear', m, opts.wheelRadius);
  rear.name = 'wheel-rear';
  rear.position.set(0, opts.wheelRadius, opts.rearZ);
  const rb = batch();
  const ry = spec.rear.r - opts.wheelRadius;
  rb.add('plastic', new THREE.CylinderGeometry(spec.rear.r + 0.04, spec.rear.r + 0.04, 0.17, 20, 1, true, 0.6, 1.3).rotateZ(Math.PI / 2).translate(0, ry, 0));
  rb.add('metal', box(0.03, 0.07, 0.09, [-0.07, ry + 0.07, 0.1])); // caliper
  rb.flush(rear);
  lean.add(rear);

  return root;
}

/**
 * Glossy paint with a second colour below/behind a cut line, mixed per pixel so the
 * boundary is a crisp straight line however the body mesh is triangulated.
 */
function twoTone(paint: THREE.ColorRepresentation, accent: string, [cutY, cutZ]: [number, number]): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({ color: paint, roughness: 0.32, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uAccent = { value: new THREE.Color(accent) };
    shader.uniforms.uCut = { value: new THREE.Vector2(cutY, cutZ) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBikePos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBikePos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBikePos;\nuniform vec3 uAccent;\nuniform vec2 uCut;')
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', `vec4 diffuseColor = vec4( diffuse, opacity );
        float bikeAy = 1.0 - smoothstep(uCut.x - 0.003, uCut.x + 0.003, vBikePos.y);
        float bikeAz = 1.0 - smoothstep(uCut.y - 0.003, uCut.y + 0.003, vBikePos.z);
        diffuseColor.rgb = mix(diffuseColor.rgb, uAccent, max(bikeAy, bikeAz));`);
  };
  mat.customProgramCacheKey = () => 'bike-two-tone';
  return mat;
}

/** One road or off-road wheel: the group steers/rises, `userData.spin` rotates. */
function buildWheel(spec: Spec, which: 'front' | 'rear', m: Record<string, THREE.Material>, physicsRadius: number): THREE.Group {
  const { r, width } = spec[which];
  const g = new THREE.Group();
  const spin = new THREE.Group();
  // Car puts the group at the physics wheel radius; lift bigger visual wheels so they sit on the ground.
  spin.position.y = r - physicsRadius;
  g.add(spin);

  const parts: Record<string, THREE.BufferGeometry[]> = {};
  const add = (mat: string, geo: THREE.BufferGeometry) => {
    const n = geo.index ? geo.toNonIndexed() : geo;
    for (const name of Object.keys(n.attributes)) if (name !== 'position' && name !== 'normal') n.deleteAttribute(name);
    (parts[mat] ??= []).push(n);
  };

  const tyreR = width / 2;
  add('rubber', new THREE.TorusGeometry(r - tyreR, tyreR, 12, 48).rotateY(Math.PI / 2));
  const rimR = r - width * 0.95;
  add(spec.wheel === 'cast' ? 'plastic' : 'alloy', new THREE.TorusGeometry(rimR, 0.012, 6, 40).rotateY(Math.PI / 2));
  add('alloy', new THREE.CylinderGeometry(0.045, 0.045, width * 0.9, 14).rotateZ(Math.PI / 2));

  if (spec.wheel === 'cast') {
    for (let i = 0; i < 3; i++) {
      for (const off of [-0.16, 0.16]) {
        const s = new THREE.BoxGeometry(0.03, rimR - 0.03, 0.03).translate(0, (rimR - 0.03) / 2 + 0.02, 0);
        s.rotateX((i / 3) * Math.PI * 2 + off);
        add('plastic', s);
      }
    }
  } else {
    const count = 32;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2, a2 = a + 0.35;
      const side = i % 2 ? 1 : -1;
      const from: V = [side * 0.04, Math.sin(a) * 0.04, Math.cos(a) * 0.04];
      const to: V = [side * 0.012, Math.sin(a2) * rimR, Math.cos(a2) * rimR];
      const va = new THREE.Vector3(...from), vb = new THREE.Vector3(...to);
      const dir = vb.clone().sub(va);
      const c = new THREE.CylinderGeometry(0.0035, 0.0035, dir.length(), 4);
      c.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y_AXIS, dir.normalize()));
      c.translate((va.x + vb.x) / 2, (va.y + vb.y) / 2, (va.z + vb.z) / 2);
      add('alloy', c);
    }
  }

  if (spec.knobs) {
    const [kw, kh, kd] = spec.knobs;
    const count = Math.round((Math.PI * 2 * r) / (kd * 1.6));
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      for (const x of i % 2 ? [-tyreR * 0.55, tyreR * 0.55] : [0]) {
        add('rubber', new THREE.BoxGeometry(kw, kh, kd).translate(x, r - kh * 0.3, 0).rotateX(a));
      }
    }
  }

  // Brake discs: twin up front on road bikes, single elsewhere.
  const discR = which === 'front' ? r * (spec.wheel === 'cast' ? 0.66 : 0.5) : r * 0.42;
  const discXs = which === 'front' && twinFrontDisc(spec) ? [0.075, -0.075] : [-0.065];
  for (const x of discXs) add('exhaust', new THREE.CylinderGeometry(discR, discR, 0.006, 32).rotateZ(Math.PI / 2).translate(x, 0, 0));

  for (const [mat, geos] of Object.entries(parts)) {
    const mesh = new THREE.Mesh(mergeGeometries(geos, false)!, m[mat]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    spin.add(mesh);
  }
  g.userData.spin = spin;
  return g;
}

/** Road-biased bikes get twin front discs; the rally bike runs one. */
function twinFrontDisc(spec: Spec): boolean {
  return spec.wheel === 'cast' || spec.front.r < 0.38;
}
