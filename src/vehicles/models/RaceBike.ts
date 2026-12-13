import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type Key, interp, loft, superellipse } from './geometry';
import { boxUV, carbonFibre, discHoles, heatTintedTitanium, leather } from './textures';

/**
 * Procedural GP-class prototype race bike with a tucked rider (an original design: no
 * team, brand or rider liveries).
 *
 * Bike: glossy metallic paint over carbon fibre lower fairing, nose and tail with a white
 * pinstripe; stacked front aero winglets, central ram-air duct, tinted bubble screen,
 * gold upside-down fork, twin ventilated front discs with radial calipers, wide slicks,
 * sculpted tank with knee cut-outs, braced swingarm, rearsets and an underbelly exhaust
 * in heat-tinted titanium.
 *
 * Rider: articulated (two-bone IK legs and arms) so the pose can follow the bike's lean:
 * at full lean the hips slide off the inside of the seat, the inside knee goes out with
 * its slider near the tarmac and the head stays near level. `lean.userData.pose(angle)`
 * sets it; `Car` calls it every frame.
 *
 * Layout matches the other models: origin at ground, +Z forward, +X = bike's left,
 * wheel groups `wheel-front` / `wheel-rear` with a `userData.spin` child.
 */
export interface RaceBikeOptions {
  paint: THREE.ColorRepresentation;
  wheelRadius: number;
  frontZ: number;
  rearZ: number;
}

type V = [number, number, number];

const HEAD: [number, number] = [0.85, 0.45]; // steering head (y, z)
const PIVOT: [number, number] = [0.45, -0.17]; // swingarm pivot (y, z)
const FRONT = { r: 0.305, width: 0.125 };
const REAR = { r: 0.315, width: 0.2 };
const RIM_R = 0.216; // 17"
const CARBON_REPEAT = 12.5; // tiles per metre: ~1 cm tows

const BODY = {
  z: [-0.96, 0.98] as [number, number],
  top: [[-0.96, 0.97], [-0.8, 0.99], [-0.64, 0.955], [-0.52, 0.875], [-0.36, 0.85], [-0.2, 0.9], [0.0, 0.975], [0.15, 1.0], [0.3, 0.975], [0.45, 0.95], [0.65, 0.93], [0.83, 0.885], [0.98, 0.82]] as Key[],
  bottom: [[-0.96, 0.94], [-0.75, 0.83], [-0.55, 0.74], [-0.42, 0.66], [-0.3, 0.5], [-0.15, 0.39], [0.32, 0.345], [0.44, 0.5], [0.56, 0.665], [0.98, 0.725]] as Key[],
  halfW: [[-0.96, 0.03], [-0.8, 0.075], [-0.6, 0.1], [-0.45, 0.11], [-0.3, 0.125], [-0.15, 0.145], [0.05, 0.19], [0.25, 0.2], [0.45, 0.195], [0.65, 0.165], [0.85, 0.09], [0.98, 0.034]] as Key[],
  n: 2.0,
};

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const v3 = (v: V) => new THREE.Vector3(...v);
const mirrorX = (v: V, side: number): V => [v[0] * side, v[1], v[2]];

/** Rotation that maps +Y onto a→b, keeping local +X as close to bike +X as possible. */
function basisAlong(dir: THREE.Vector3, out = new THREE.Matrix4()): THREE.Matrix4 {
  const y = dir.clone().normalize();
  const x = X_AXIS.clone().addScaledVector(y, -X_AXIS.dot(y));
  if (x.lengthSq() < 1e-6) x.set(0, 0, 1);
  x.normalize();
  const z = new THREE.Vector3().crossVectors(x, y);
  return out.makeBasis(x, y, z);
}

/** Put geometry built along +Y (from y = 0) between a and b. */
function alongY(geo: THREE.BufferGeometry, a: V, b: V): THREE.BufferGeometry {
  geo.applyMatrix4(basisAlong(v3(b).sub(v3(a))));
  return geo.translate(...a);
}

/** Tapered cylinder (or capsule when r1 is omitted and caps requested) from a to b. */
function tube(a: V, b: V, r0: number, r1 = r0, segs = 12): THREE.BufferGeometry {
  const len = Math.max(1e-3, v3(b).distanceTo(v3(a)));
  return alongY(new THREE.CylinderGeometry(r1, r0, len, segs).translate(0, len / 2, 0), a, b);
}

function capsule(a: V, b: V, r: number): THREE.BufferGeometry {
  const len = Math.max(1e-3, v3(b).distanceTo(v3(a)));
  return alongY(new THREE.CapsuleGeometry(r, len, 4, 10).translate(0, len / 2, 0), a, b);
}

/** Box of cross-section w (across, ~X) × h, running from a to b. */
function beam(a: V, b: V, w: number, h: number): THREE.BufferGeometry {
  const len = v3(b).distanceTo(v3(a));
  return alongY(new THREE.BoxGeometry(w, len, h).translate(0, len / 2, 0), a, b);
}

function box(w: number, h: number, d: number, pos: V, rotX = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rotX) g.rotateX(rotX);
  return g.translate(...pos);
}

/** Symmetric NACA-style aerofoil, chord running backward (−Z) from the leading edge, span along +X. */
function aerofoil(chord: number, thickness: number, span: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const N = 14;
  const yt = (t: number) => 5 * thickness * chord * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1036 * t ** 4);
  s.moveTo(0, 0);
  for (let i = 1; i <= N; i++) { const t = (i / N) ** 1.6; s.lineTo(t * chord, yt(t)); }
  for (let i = N - 1; i >= 1; i--) { const t = (i / N) ** 1.6; s.lineTo(t * chord, -yt(t)); }
  s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: span, bevelEnabled: false }).rotateY(Math.PI / 2);
}

/** Lathe a limb along +Y from 0 to len with rounded ends; `radii` are (t ∈ [0,1], r) keys. */
function limb(len: number, radii: Key[]): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const r0 = radii[0]![1], r1 = radii[radii.length - 1]![1];
  for (let k = 0; k <= 5; k++) { const a = -Math.PI / 2 + (k / 5) * (Math.PI / 2); pts.push(new THREE.Vector2(r0 * Math.cos(a) + 1e-4, r0 * Math.sin(a) * 0.8)); }
  for (let k = 1; k < 12; k++) { const t = k / 12; pts.push(new THREE.Vector2(interp(radii, t), t * len)); }
  for (let k = 0; k <= 5; k++) { const a = (k / 5) * (Math.PI / 2); pts.push(new THREE.Vector2(r1 * Math.cos(a) + 1e-4, len + r1 * Math.sin(a) * 0.8)); }
  return new THREE.LatheGeometry(pts, 18);
}

function materials(paint: THREE.ColorRepresentation) {
  const cf = carbonFibre(), lt = leather(), ti = heatTintedTitanium();
  const carbonOpts = {
    map: cf.map, normalMap: cf.normalMap, normalScale: new THREE.Vector2(0.5, 0.5), roughnessMap: cf.orm, metalnessMap: cf.orm,
    roughness: 1, metalness: 1, clearcoat: 1, clearcoatRoughness: 0.05,
  };
  const leatherMat = (color: THREE.ColorRepresentation) => new THREE.MeshPhysicalMaterial({
    color, map: lt.map, normalMap: lt.normalMap, normalScale: new THREE.Vector2(0.6, 0.6), roughnessMap: lt.orm,
    roughness: 1, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.35,
  });
  return {
    livery: livery(paint, carbonOpts),
    carbon: new THREE.MeshPhysicalMaterial({ ...carbonOpts, side: THREE.DoubleSide }),
    paint: new THREE.MeshPhysicalMaterial({ color: paint, roughness: 0.3, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.04 }),
    white: new THREE.MeshPhysicalMaterial({ color: 0xf2f3f5, roughness: 0.32, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.05 }),
    black: new THREE.MeshStandardMaterial({ color: 0x121316, roughness: 0.6, side: THREE.DoubleSide }),
    suede: leatherMat(0x1a1b1e),
    alloy: new THREE.MeshStandardMaterial({ color: 0xc3c7cd, roughness: 0.32, metalness: 1 }),
    darkMetal: new THREE.MeshStandardMaterial({ color: 0x2a2d32, roughness: 0.42, metalness: 0.75 }),
    forged: new THREE.MeshStandardMaterial({ color: 0x1b1d21, roughness: 0.32, metalness: 0.7 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xe0a83c, roughness: 0.2, metalness: 1 }),
    tin: new THREE.MeshStandardMaterial({ color: 0xa8792e, roughness: 0.1, metalness: 1 }),
    caliper: new THREE.MeshStandardMaterial({ color: 0x34373d, roughness: 0.3, metalness: 0.8 }),
    disc: new THREE.MeshStandardMaterial({
      color: 0x9da1a8, roughness: 0.28, metalness: 1, alphaMap: discHoles(0.12, 0.17), alphaTest: 0.5, side: THREE.DoubleSide,
    }),
    rearDisc: new THREE.MeshStandardMaterial({
      color: 0x9da1a8, roughness: 0.28, metalness: 1, alphaMap: discHoles(0.075, 0.11), alphaTest: 0.5, side: THREE.DoubleSide,
    }),
    titanium: new THREE.MeshStandardMaterial({ map: ti.map, normalMap: ti.normalMap, roughnessMap: ti.orm, metalnessMap: ti.orm, roughness: 1, metalness: 1 }),
    silencer: new THREE.MeshStandardMaterial({ color: 0x9a9ca2, roughness: 0.3, metalness: 1 }),
    soot: new THREE.MeshStandardMaterial({ color: 0x0a0a0b, roughness: 0.9, side: THREE.DoubleSide }),
    tyre: new THREE.MeshStandardMaterial({ color: 0x19191b, roughness: 0.78 }),
    glass: new THREE.MeshPhysicalMaterial({
      color: 0x1d2a38, roughness: 0.03, metalness: 0.1, clearcoat: 1, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide,
    }),
    dash: new THREE.MeshStandardMaterial({ color: 0x0b0d10, emissive: 0x3fa9ff, emissiveIntensity: 0.6, roughness: 0.4 }),
    taillight: new THREE.MeshStandardMaterial({ color: 0x300000, emissive: 0xff1a10, emissiveIntensity: 4 }),
    // Rider
    suit: leatherMat(paint),
    suitWhite: leatherMat(0xeef0f3),
    fluo: leatherMat(0xc8ec12),
    suitBlack: leatherMat(0x16171a),
    boot: new THREE.MeshPhysicalMaterial({ color: 0x0e0f11, roughness: 0.4, clearcoat: 0.6, clearcoatRoughness: 0.2 }),
    slider: new THREE.MeshStandardMaterial({ color: 0xdfe2e6, roughness: 0.55 }),
    helmet: new THREE.MeshPhysicalMaterial({ color: 0xc8ec12, roughness: 0.25, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.03 }),
    visor: new THREE.MeshPhysicalMaterial({ color: 0x050608, roughness: 0.04, metalness: 0.6, clearcoat: 1, clearcoatRoughness: 0.02 }),
  };
}
type Mats = ReturnType<typeof materials>;
type Mat = keyof Mats;

/** Collects geometry per material and merges it into one mesh per material. */
function batch(m: Mats) {
  const parts = new Map<Mat, THREE.BufferGeometry[]>();
  return {
    /** `uv: 'box'` (default) re-projects tiling UVs; 'keep' keeps the geometry's own. */
    add(mat: Mat, geo: THREE.BufferGeometry, uv: 'box' | 'keep' = 'box') {
      let g = geo.index ? geo.toNonIndexed() : geo;
      if (!g.getAttribute('normal')) g.computeVertexNormals();
      if (uv === 'box' || !g.getAttribute('uv')) g = boxUV(g, CARBON_REPEAT);
      for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
      const list = parts.get(mat) ?? [];
      list.push(g);
      parts.set(mat, list);
    },
    flush(parent: THREE.Object3D) {
      for (const [mat, geos] of parts) {
        const mesh = new THREE.Mesh(mergeGeometries(geos, false)!, m[mat]);
        mesh.name = mat;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        parent.add(mesh);
      }
      parts.clear();
    },
  };
}

export function buildRaceBike(opts: RaceBikeOptions): THREE.Group {
  const root = new THREE.Group();
  root.name = 'bike-gp';
  const lean = new THREE.Group();
  lean.name = 'lean';
  root.add(lean);
  const m = materials(opts.paint);
  const b = batch(m);

  // ---------------------------------------------------------------- bodywork shell
  const zs: number[] = [];
  const N = 140;
  for (let i = 0; i <= N; i++) zs.push(BODY.z[0] + (BODY.z[1] - BODY.z[0]) * (0.5 - 0.5 * Math.cos((i / N) * Math.PI)));
  const shellGeo = boxUV(loft(zs, 112, (z, u) => {
    const top = interp(BODY.top, z), bottom = interp(BODY.bottom, z);
    return superellipse(u, interp(BODY.halfW, z), top, bottom, BODY.n, (top + bottom) / 2);
  }), CARBON_REPEAT);
  const shell = new THREE.Mesh(shellGeo, m.livery);
  shell.name = 'bodywork';
  shell.castShadow = shell.receiveShadow = true;
  lean.add(shell);

  const topAt = (z: number) => interp(BODY.top, z);
  const wAt = (z: number) => interp(BODY.halfW, z);

  // Seat pad and chest pad: strips following the top line.
  const strip = (z0: number, z1: number, widthK: number, lift: number) => loft(
    Array.from({ length: 17 }, (_, i) => z0 + ((z1 - z0) * i) / 16), 28,
    (z, u) => { const t = topAt(z); return superellipse(u, wAt(z) * widthK, t + lift, t - 0.04, 3, t - 0.01); },
  );
  b.add('suede', strip(-0.58, -0.28, 0.85, 0.028));
  b.add('suede', strip(-0.12, 0.08, 0.55, 0.012));

  // Bubble screen: an open sheet rising off the nose, highest at its back edge.
  {
    const rows = 18, cols = 28, pos: number[] = [], idx: number[] = [];
    for (let i = 0; i <= rows; i++) {
      const z = 0.43 + (0.4 * i) / rows;
      const t = (z - 0.43) / 0.4; // 0 at the back edge, 1 at the nose
      const bub = 0.17 * (1 - t * t);
      const w = wAt(z) * 0.84;
      for (let j = 0; j <= cols; j++) {
        const v = j / cols;
        pos.push(w * Math.cos(Math.PI * v), topAt(z) - 0.012 + bub * Math.pow(Math.sin(Math.PI * v), 0.75), z);
      }
    }
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
      const a = i * (cols + 1) + j, c = a + cols + 1;
      idx.push(a, c, a + 1, a + 1, c, c + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    b.add('glass', g);
  }
  b.add('dash', box(0.13, 0.07, 0.012, [0, 0.975, 0.49], -0.9));

  // Central ram-air intake in the nose tip: carbon lip around a black duct.
  {
    const tipZ = BODY.z[1];
    const tTop = topAt(tipZ), tBot = interp(BODY.bottom, tipZ), mid = (tTop + tBot) / 2;
    const lipZs = [tipZ - 0.05, tipZ - 0.02, tipZ + 0.008, tipZ + 0.012];
    const lipW = [1.0, 1.03, 1.02, 0.9];
    b.add('carbon', loft(lipZs, 40, (z, u) => {
      const k = lipW[lipZs.indexOf(z)] ?? 1;
      return superellipse(u, (wAt(tipZ) + 0.004) * k, mid + ((tTop - tBot) / 2 + 0.006) * k, mid - ((tTop - tBot) / 2 + 0.006) * k, 2.4, mid);
    }));
    b.add('soot', new THREE.CircleGeometry(1, 32).scale(wAt(tipZ) * 0.7, (tTop - tBot) * 0.3, 1).translate(0, mid, tipZ + 0.013));
    for (let k = -1; k <= 1; k++) b.add('black', box(0.002, (tTop - tBot) * 0.5, 0.01, [k * 0.016, mid, tipZ + 0.008])); // grille vanes
  }

  // Stacked front aero winglets with end plates, both sides.
  for (const sd of [1, -1]) {
    const wings = [[0.725, 0.76, 0.14, 0.11], [0.785, 0.73, 0.12, 0.1]] as const;
    for (const [y, lead, chord, span] of wings) {
      const root0 = wAt(lead - chord / 2) - 0.02;
      b.add('carbon', aerofoil(chord, 0.07, span).rotateX(0.14).translate(sd > 0 ? root0 : -root0 - span, y, lead));
    }
    // End plate joining the two wing tips.
    const tipX = sd * (wAt(0.69) - 0.02 + 0.105);
    b.add('carbon', box(0.005, 0.1, 0.14, [tipX, 0.765, 0.685], 0.1));
  }

  // Side vents on the lower fairing.
  for (const sd of [1, -1]) {
    for (let k = 0; k < 4; k++) {
      const z = 0.24 + k * 0.05;
      b.add('soot', box(0.012, 0.07, 0.012, [sd * (wAt(z) - 0.004), 0.68 + 0.12 * z, z], 0.5));
    }
  }

  // Rain light under the tail tip.
  b.add('taillight', box(0.05, 0.022, 0.012, [0, 0.95, BODY.z[0] + 0.006]));

  // ---------------------------------------------------------------- chassis
  // Engine block (visible through the open belly) and front cylinders.
  b.add('darkMetal', box(0.27, 0.22, 0.48, [0, 0.47, 0.05]));
  b.add('darkMetal', box(0.3, 0.16, 0.2, [0, 0.57, 0.29], -0.5));

  // Steering head: top clamp, damper, clip-ons, grips and levers.
  const [headY, headZ] = HEAD;
  b.add('alloy', box(0.27, 0.03, 0.11, [0, headY + 0.015, headZ]));
  b.add('darkMetal', tube([-0.09, headY - 0.01, headZ - 0.09], [0.09, headY - 0.01, headZ - 0.09], 0.012));
  const grip: V = [0.235, 0.85, 0.37];
  for (const sd of [1, -1]) {
    const g = mirrorX(grip, sd);
    b.add('darkMetal', tube([0.12 * sd, headY - 0.05, headZ - 0.01], g, 0.011));
    b.add('suede', tube(mirrorX([grip[0] - 0.075, grip[1], grip[2]], sd), mirrorX([grip[0] + 0.03, grip[1] + 0.003, grip[2] - 0.01], sd), 0.017));
    b.add('alloy', tube(mirrorX([grip[0] - 0.06, grip[1] + 0.005, grip[2] + 0.03], sd), mirrorX([grip[0] + 0.03, grip[1] + 0.01, grip[2] + 0.055], sd), 0.005));
    b.add('carbon', box(0.008, 0.035, 0.09, mirrorX([grip[0] + 0.05, grip[1] + 0.005, grip[2] + 0.04], sd)));
  }

  // Braced swingarm, chain, sprockets.
  const [pivY, pivZ] = PIVOT;
  const rAxle: V = [0, REAR.r, opts.rearZ];
  for (const sd of [1, -1]) {
    b.add('alloy', beam([0.165 * sd, pivY, pivZ], [0.168 * sd, rAxle[1] + 0.01, rAxle[2]], 0.045, 0.1));
    b.add('alloy', beam([0.165 * sd, pivY - 0.06, pivZ - 0.05], [0.168 * sd, rAxle[1] - 0.025, rAxle[2] + 0.12], 0.03, 0.035));
    b.add('alloy', beam([0.165 * sd, pivY - 0.06, pivZ - 0.25], [0.165 * sd, pivY + 0.02, pivZ - 0.33], 0.026, 0.03)); // truss
    b.add('darkMetal', tube([0.14 * sd, rAxle[1], rAxle[2]], [0.2 * sd, rAxle[1], rAxle[2]], 0.022)); // axle block
  }
  b.add('alloy', beam([-0.165, pivY - 0.01, pivZ - 0.13], [0.165, pivY - 0.01, pivZ - 0.13], 0.06, 0.06));
  b.add('darkMetal', tube([-0.2, pivY, pivZ], [0.2, pivY, pivZ], 0.024));
  const fSpr: V = [0.12, pivY + 0.01, pivZ + 0.05];
  b.add('darkMetal', tube([0.105, fSpr[1], fSpr[2]], [0.13, fSpr[1], fSpr[2]], 0.045, 0.045, 18));
  const sprR = 0.1;
  b.add('darkMetal', beam([0.12, fSpr[1] + 0.045, fSpr[2]], [0.12, rAxle[1] + sprR, rAxle[2]], 0.012, 0.012));
  b.add('darkMetal', beam([0.12, fSpr[1] - 0.045, fSpr[2]], [0.12, rAxle[1] - sprR, rAxle[2]], 0.012, 0.012));

  // Rearsets: hanger plate, peg, heel guard and lever each side.
  const toe: V = [0.2, 0.47, -0.34];
  for (const sd of [1, -1]) {
    b.add('forged', beam([0.15 * sd, 0.6, -0.25], [0.165 * sd, 0.45, -0.39], 0.008, 0.06));
    b.add('alloy', capsule([0.15 * sd, toe[1] - 0.01, -0.36], [0.245 * sd, toe[1] - 0.01, -0.36], 0.011));
    b.add('carbon', box(0.006, 0.07, 0.09, [0.18 * sd, 0.5, -0.42]));
    b.add('forged', beam([0.19 * sd, toe[1] - 0.005, -0.33], [0.2 * sd, toe[1] + 0.01, -0.22], 0.01, 0.012));
  }

  // Underbelly exhaust: four headers from the front cylinders sweeping under the engine into
  // a collector and a stubby silencer that exits just ahead of the rear tyre.
  const collector: V = [-0.02, 0.2, 0.06];
  for (const x of [-0.105, -0.035, 0.035, 0.105]) {
    const curve = new THREE.CatmullRomCurve3([
      v3([x, 0.52, 0.34]), v3([x * 1.05, 0.41, 0.375]), v3([x * 0.9, 0.28, 0.33]),
      v3([x * 0.6, 0.215, 0.2]), v3([collector[0] + x * 0.25, collector[1] + 0.005, collector[2] + 0.02]),
    ], false, 'catmullrom', 0.4);
    b.add('titanium', new THREE.TubeGeometry(curve, 36, 0.018, 10), 'keep');
  }
  const silEnd: V = [-0.075, 0.235, -0.33];
  b.add('silencer', tube(collector, silEnd, 0.048, 0.06, 20));
  b.add('carbon', tube([collector[0] - 0.01, collector[1] + 0.012, collector[2] - 0.08], [silEnd[0] + 0.01, silEnd[1] + 0.015, silEnd[2] + 0.1], 0.054, 0.066, 20));
  {
    const dir = v3(silEnd).sub(v3(collector)).normalize();
    const cap = (geo: THREE.BufferGeometry, mat: Mat, off: number) => {
      geo.rotateX(-Math.PI / 2).applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir)));
      b.add(mat, geo.translate(silEnd[0] + dir.x * off, silEnd[1] + dir.y * off, silEnd[2] + dir.z * off));
    };
    cap(new THREE.TorusGeometry(0.052, 0.008, 8, 24).rotateX(Math.PI / 2), 'darkMetal', 0);
    cap(new THREE.CircleGeometry(0.05, 24).rotateX(Math.PI / 2), 'soot', -0.01);
  }

  b.flush(lean);

  // ---------------------------------------------------------------- wheels, fork, brakes
  const front = buildWheel('front', m, opts.wheelRadius);
  front.name = 'wheel-front';
  front.position.set(0, opts.wheelRadius, opts.frontZ);
  const fb = batch(m);
  const axle = new THREE.Vector3(0, FRONT.r - opts.wheelRadius, 0);
  const forkTop = new THREE.Vector3(0, headY - opts.wheelRadius + 0.02, headZ - opts.frontZ);
  const forkDir = forkTop.clone().sub(axle).normalize();
  const at = (t: number, x: number): V => { const p = axle.clone().addScaledVector(forkDir, t); return [x, p.y, p.z]; };
  const forkLen = forkTop.distanceTo(axle);
  for (const sd of [1, -1]) {
    const x = 0.112 * sd;
    fb.add('forged', box(0.05, 0.09, 0.07, [x, axle.y + 0.01, axle.z])); // axle clamp foot
    fb.add('tin', tube(at(0.03, x), at(0.3, x), 0.024)); // TiN-coated stanchion
    fb.add('gold', tube(at(0.28, x), at(forkLen, x), 0.033, 0.033, 16)); // gold outer tube
    fb.add('darkMetal', tube(at(forkLen, x), at(forkLen + 0.02, x), 0.02)); // preload cap
    fb.add('gold', tube(at(0.28, x), at(0.3, x), 0.036, 0.036, 16)); // seal collar
    // Radial caliper behind the fork leg, straddling the disc.
    const th = 2.35, cr = 0.145;
    const cx = 0.082 * sd;
    const cPos: V = [cx, axle.y + Math.sin(th) * cr, axle.z + Math.cos(th) * cr];
    fb.add('caliper', new THREE.BoxGeometry(0.046, 0.13, 0.05).rotateX(-th + Math.PI).translate(...cPos));
    for (const k of [-0.035, 0.035]) {
      const p: V = [cx + 0.024 * sd, cPos[1] + Math.cos(th) * k * -1, cPos[2] + Math.sin(th) * k];
      fb.add('alloy', new THREE.CylinderGeometry(0.011, 0.011, 0.006, 12).rotateZ(Math.PI / 2).translate(...p));
    }
    fb.add('caliper', beam([cx, cPos[1] + 0.05, cPos[2] + 0.02], [x, cPos[1] + 0.07, cPos[2] + 0.06], 0.02, 0.03)); // radial mount lug
  }
  fb.add('alloy', box(0.27, 0.045, 0.1, at(forkLen - 0.2, 0)));
  // Carbon front mudguard.
  fb.add('paint', new THREE.CylinderGeometry(FRONT.r + 0.02, FRONT.r + 0.02, FRONT.width * 0.85, 28, 1, true, 1.0, 1.05).rotateZ(Math.PI / 2).translate(0, axle.y, axle.z));
  fb.flush(front);
  lean.add(front);

  const rear = buildWheel('rear', m, opts.wheelRadius);
  rear.name = 'wheel-rear';
  rear.position.set(0, opts.wheelRadius, opts.rearZ);
  const rb = batch(m);
  const ry = REAR.r - opts.wheelRadius;
  rb.add('carbon', new THREE.CylinderGeometry(REAR.r + 0.03, REAR.r + 0.03, REAR.width + 0.02, 28, 1, true, 0.75, 1.1).rotateZ(Math.PI / 2).translate(0, ry, 0)); // hugger
  rb.add('caliper', new THREE.BoxGeometry(0.035, 0.1, 0.045).rotateX(-0.4).translate(-0.095, ry - 0.07, -0.04));
  rb.flush(rear);
  lean.add(rear);

  // ---------------------------------------------------------------- rider
  const rider = buildRider(m, grip, toe);
  lean.add(rider.group);
  rider.pose(0);
  lean.userData.pose = rider.pose;

  return root;
}

/**
 * The bodywork material: carbon fibre (albedo, normal, roughness) everywhere, painted
 * over per pixel except on the lower fairing and tail underside, with a white pinstripe
 * along the cut. Masking in the shader keeps the edges crisp whatever the triangulation.
 */
function livery(paint: THREE.ColorRepresentation, carbonOpts: THREE.MeshPhysicalMaterialParameters): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({ ...carbonOpts, color: 0xffffff });
  const paintCol = new THREE.Color(paint);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPaint = { value: paintCol };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBikePos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBikePos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBikePos;\nuniform vec3 uPaint;')
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', `vec4 diffuseColor = vec4( diffuse, opacity );
        float bikeAa = 0.0025;
        float bikeCut = 0.43 + 0.12 * vBikePos.z;
        float bikeLow = 1.0 - smoothstep(bikeCut - bikeAa, bikeCut + bikeAa, vBikePos.y);
        float bikeTail = (1.0 - smoothstep(0.868 - bikeAa, 0.868 + bikeAa, vBikePos.y)) * (1.0 - smoothstep(-0.47, -0.465, vBikePos.z));
        float bikeMask = 1.0 - max(bikeLow, bikeTail);
        float bikeD = vBikePos.y - bikeCut;
        float bikeStripe = smoothstep(0.012 - bikeAa, 0.012 + bikeAa, bikeD) * (1.0 - smoothstep(0.026 - bikeAa, 0.026 + bikeAa, bikeD))
          * smoothstep(-0.42, -0.4, vBikePos.z);
        bikeStripe = 0.0; // clean paint, no pinstripe
        vec3 bikePaint = uPaint;
        // Radiator cut-out: a forward-raked opening low in each side of the fairing.
        float bikeVz = vBikePos.z + 0.35 * (vBikePos.y - 0.55);
        float bikeVent = smoothstep(0.1 - bikeAa, 0.1 + bikeAa, bikeVz) * (1.0 - smoothstep(0.37 - bikeAa, 0.37 + bikeAa, bikeVz))
          * smoothstep(0.47 - bikeAa, 0.47 + bikeAa, vBikePos.y) * (1.0 - smoothstep(0.67 - bikeAa, 0.67 + bikeAa, vBikePos.y))
          * smoothstep(0.07, 0.09, abs(vBikePos.x));`)
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb = mix(mix(diffuseColor.rgb, bikePaint, bikeMask), vec3(0.008), bikeVent);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(mix(roughnessFactor, 0.3, bikeMask), 0.85, bikeVent);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(mix(metalnessFactor, 0.35, bikeMask), 0.0, bikeVent);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(mix(normal, nonPerturbedNormal, max(bikeMask, bikeVent)));');
  };
  mat.customProgramCacheKey = () => 'race-bike-livery';
  return mat;
}

/** Slick on a forged five-spoke rim; twin ventilated discs up front, one at the rear. */
function buildWheel(which: 'front' | 'rear', m: Mats, physicsRadius: number): THREE.Group {
  const { r, width } = which === 'front' ? FRONT : REAR;
  const g = new THREE.Group();
  const spin = new THREE.Group();
  spin.position.y = r - physicsRadius;
  g.add(spin);
  const b = batch(m);

  // Slick: elliptical section, fully round crown for lean.
  const h = (r - RIM_R) / 2;
  b.add('tyre', new THREE.TorusGeometry(r - h, h, 18, 72).rotateY(Math.PI / 2).scale((width / 2) / h, 1, 1), 'keep');
  for (const sd of [1, -1]) {
    b.add('white', new THREE.TorusGeometry(r - h * 0.9, 0.0022, 4, 72).rotateY(Math.PI / 2).translate(sd * width * 0.47, 0, 0)); // compound stripe
  }
  // Rim: barrel, lips, hub, five split spokes.
  const rimW = width * 0.82;
  b.add('forged', new THREE.CylinderGeometry(RIM_R - 0.006, RIM_R - 0.006, rimW, 48, 1, true).rotateZ(Math.PI / 2));
  for (const sd of [1, -1]) b.add('forged', new THREE.TorusGeometry(RIM_R, 0.007, 6, 48).rotateY(Math.PI / 2).translate((sd * rimW) / 2, 0, 0));
  b.add('alloy', new THREE.CylinderGeometry(0.048, 0.048, width * 0.75, 18).rotateZ(Math.PI / 2));
  for (let i = 0; i < 5; i++) {
    for (const off of [-0.09, 0.09]) {
      const s = new THREE.BoxGeometry(0.022, RIM_R - 0.05, 0.018).translate(0, (RIM_R - 0.05) / 2 + 0.04, 0);
      s.rotateZ(off * 0.4).rotateX((i / 5) * Math.PI * 2 + off);
      b.add('forged', s);
    }
  }
  b.flush(spin);

  // Brake discs keep their own planar UVs for the drilled-hole alpha mask.
  const db = batch(m);
  const disc = (x: number, inner: number, outer: number, mat: Mat, vented: boolean) => {
    const faces = vented ? [-0.0055, 0.0055] : [0];
    for (const off of faces) db.add(mat, new THREE.RingGeometry(inner, outer, 72, 1).rotateY(Math.PI / 2).translate(x + off, 0, 0), 'keep');
    const t = vented ? 0.011 : 0.005;
    db.add('caliper', new THREE.CylinderGeometry(outer, outer, t, 72, 1, true).rotateZ(Math.PI / 2).translate(x, 0, 0));
    // Floating carrier: spider arms and bobbins.
    for (let i = 0; i < 6; i++) {
      const arm = new THREE.BoxGeometry(0.008, inner - 0.04, 0.02).translate(0, (inner - 0.04) / 2 + 0.045, 0).rotateX((i / 6) * Math.PI * 2);
      db.add(which === 'front' ? 'gold' : 'forged', arm.translate(x, 0, 0));
    }
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      db.add('alloy', new THREE.CylinderGeometry(0.006, 0.006, t + 0.006, 8).rotateZ(Math.PI / 2).translate(x, Math.sin(a) * (inner + 0.002), Math.cos(a) * (inner + 0.002)));
    }
  };
  if (which === 'front') for (const x of [0.082, -0.082]) disc(x, 0.12, 0.17, 'disc', true);
  else {
    disc(-0.085, 0.075, 0.11, 'rearDisc', false);
    db.add('darkMetal', new THREE.CylinderGeometry(0.1, 0.1, 0.006, 40).rotateZ(Math.PI / 2).translate(0.12, 0, 0)); // sprocket
    for (let i = 0; i < 40; i++) db.add('darkMetal', new THREE.BoxGeometry(0.006, 0.012, 0.01).translate(0.12, 0.104, 0).rotateX((i / 40) * Math.PI * 2));
  }
  db.flush(spin);

  g.userData.spin = spin;
  return g;
}

// ---------------------------------------------------------------- rider

interface Segment { group: THREE.Group; len: number }

const tmpM = new THREE.Matrix4();
const tmpD = new THREE.Vector3();

function placeSegment(s: Segment, a: THREE.Vector3, b: THREE.Vector3): void {
  tmpD.subVectors(b, a);
  const L = Math.max(1e-4, tmpD.length());
  s.group.quaternion.setFromRotationMatrix(basisAlong(tmpD, tmpM));
  s.group.position.copy(a);
  s.group.scale.set(1, L / s.len, 1);
}

/** Two-bone IK: knee/elbow position for a limb from a to b bending toward `pole`. */
function solveTwoBone(a: THREE.Vector3, b: THREE.Vector3, l1: number, l2: number, pole: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const d = tmpD.subVectors(b, a);
  const dist = Math.min(Math.max(d.length(), 1e-4), l1 + l2 - 1e-4);
  const dir = d.normalize();
  const x = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const p = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize();
  return out.copy(a).addScaledVector(dir, x).addScaledVector(p, h);
}

function buildRider(m: Mats, grip: V, toe: V) {
  const group = new THREE.Group();
  group.name = 'rider';
  const mesh = (geo: THREE.BufferGeometry, mat: Mat, uv: 'box' | 'keep' = 'keep') => {
    const g = uv === 'box' ? boxUV(geo.index ? geo.toNonIndexed() : geo, 14) : geo;
    if (uv === 'keep' && g.getAttribute('uv')) { // tile leather grain
      const a = g.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < a.count; i++) a.setXY(i, a.getX(i) * 6, a.getY(i) * 4);
    }
    const ms = new THREE.Mesh(g, m[mat]);
    ms.castShadow = ms.receiveShadow = true;
    return ms;
  };
  const segment = (len: number, parts: [THREE.BufferGeometry, Mat][]): Segment => {
    const s = { group: new THREE.Group(), len };
    for (const [geo, mat] of parts) s.group.add(mesh(geo, mat));
    group.add(s.group);
    return s;
  };

  // Neutral tuck joints (bike space). Hang-off offsets are added in pose().
  const P0 = new THREE.Vector3(0, 0.965, -0.43), C0 = new THREE.Vector3(0, 1.08, 0.05), H0 = new THREE.Vector3(0, 1.12, 0.28);
  const THIGH = 0.42, SHIN = 0.4, UPPER = 0.27, FORE = 0.26;
  /** Inside-knee bend direction at full hang-off (x is mirrored per side). */
  const KNEE_OUT: V = [0.45, 0.45, 0.8];

  const torsoLen = C0.distanceTo(P0);
  const torso = segment(torsoLen, [
    [limb(torsoLen, [[0, 0.16], [0.3, 0.145], [0.7, 0.175], [1, 0.155]]).scale(1.25, 1, 0.78), 'suit'],
    [limb(torsoLen * 0.7, [[0, 0.1], [0.5, 0.15], [1, 0.12]]).scale(1.3, 1, 0.6).translate(0, torsoLen * 0.18, 0.05), 'suitBlack'], // side/chest panel
    [new THREE.SphereGeometry(0.08, 16, 10).scale(0.8, 1.4, 0.75).translate(0, torsoLen * 0.84, -0.1), 'suit'], // aero hump
  ]);
  const neck = segment(0.14, [[limb(0.14, [[0, 0.055], [1, 0.05]]), 'suitBlack']]);

  // Helmet: built facing +Z, centred on the head joint.
  const helmet = new THREE.Group();
  helmet.add(mesh(new THREE.SphereGeometry(0.145, 28, 18).scale(1, 0.95, 1.13), 'helmet'));
  helmet.add(mesh(new THREE.SphereGeometry(0.1465, 28, 10, 0, Math.PI * 2, Math.PI * 0.62, Math.PI * 0.2).scale(1, 0.95, 1.13), 'suit'));
  helmet.add(mesh(new THREE.SphereGeometry(0.149, 24, 8, Math.PI / 2 - 0.95, 1.9, Math.PI * 0.4, Math.PI * 0.19).scale(1, 0.95, 1.13), 'visor'));
  helmet.add(mesh(box(0.17, 0.02, 0.07, [0, 0.105, -0.13], 0.5), 'black')); // rear spoiler
  for (const sd of [1, -1]) helmet.add(mesh(box(0.025, 0.012, 0.05, [sd * 0.04, 0.138, 0.04], -0.2), 'black')); // top vents
  helmet.add(mesh(box(0.07, 0.03, 0.03, [0, -0.085, 0.15], 0.3), 'black')); // chin vent
  group.add(helmet);

  interface Side {
    sd: number; thigh: Segment; shin: Segment; boot: Segment; upper: Segment; fore: Segment;
    knee: THREE.Mesh; elbow: THREE.Mesh; shoulder: THREE.Mesh; glove: THREE.Mesh;
  }
  const sides: Side[] = [1, -1].map((sd) => {
    const knee = mesh(new THREE.CylinderGeometry(0.04, 0.042, 0.022, 20).rotateZ(Math.PI / 2), 'slider');
    const elbow = mesh(new THREE.SphereGeometry(0.04, 12, 8).scale(1, 0.8, 1.2), 'slider');
    const shoulder = mesh(new THREE.SphereGeometry(0.07, 16, 10).scale(1, 0.85, 1.1), 'suit');
    const glove = mesh(new THREE.SphereGeometry(0.048, 14, 10).scale(0.9, 0.75, 1.35), 'fluo');
    group.add(knee, elbow, shoulder, glove);
    return {
      sd, knee, elbow, shoulder, glove,
      thigh: segment(THIGH, [[limb(THIGH, [[0, 0.11], [0.4, 0.1], [1, 0.068]]), 'fluo']]),
      shin: segment(SHIN, [
        [limb(SHIN, [[0, 0.06], [0.3, 0.058], [1, 0.046]]), 'fluo'],
        [limb(SHIN * 0.58, [[0, 0.052], [1, 0.06]]).translate(0, SHIN * 0.42, 0), 'boot'], // boot shaft
      ]),
      boot: segment(0.15, [
        [limb(0.15, [[0, 0.055], [0.6, 0.045], [1, 0.033]]).scale(0.85, 1, 0.75), 'boot'],
        [new THREE.SphereGeometry(0.02, 10, 6).scale(1, 1.4, 0.5).translate(sd * 0.03, 0.13, 0), 'slider'], // toe slider
      ]),
      upper: segment(UPPER, [[limb(UPPER, [[0, 0.066], [1, 0.05]]), 'suit']]),
      fore: segment(FORE, [[limb(FORE, [[0, 0.052], [0.8, 0.044], [1, 0.04]]), 'suit']]),
    };
  });

  const P = new THREE.Vector3(), C = new THREE.Vector3(), H = new THREE.Vector3();
  const hip = new THREE.Vector3(), kneeP = new THREE.Vector3(), ankle = new THREE.Vector3(), toeP = new THREE.Vector3();
  const sh = new THREE.Vector3(), elbowP = new THREE.Vector3(), hand = new THREE.Vector3(), neckBase = new THREE.Vector3();
  const pole = new THREE.Vector3(), poleB = new THREE.Vector3();

  /** Pose for a lean angle in radians (+ = leaning left). */
  const pose = (leanAngle: number) => {
    const s = Math.max(-1, Math.min(1, leanAngle / 0.85)); // 0.85 rad = Car's deepest lean
    const a = Math.abs(s);
    P.copy(P0).add(tmpD.set(0.14 * s, -0.035 * a, 0.03 * a));
    C.copy(C0).add(tmpD.set(0.2 * s, -0.05 * a, 0.03 * a));
    H.copy(H0).add(tmpD.set(0.27 * s, -0.08 * a, 0.04 * a));
    placeSegment(torso, P, C);
    neckBase.copy(C).add(tmpD.set(0, 0.06, 0.04));
    placeSegment(neck, neckBase, H);
    helmet.position.copy(H);
    helmet.rotation.set(-0.12, 0.3 * leanAngle, 0.45 * leanAngle, 'YXZ'); // head stays near level, looks into the turn

    for (const side of sides) {
      const { sd } = side;
      const inside = Math.sign(s) === sd ? a : 0;
      // Legs: foot on the peg, knee forward against the tank, inside knee out toward the tarmac.
      hip.copy(P).add(tmpD.set(0.11 * sd, -0.02, 0));
      toeP.set(toe[0] * sd, toe[1], toe[2]);
      ankle.set(0.19 * sd, 0.555, -0.45);
      pole.set(0.5 * sd, 0.15, 1).lerp(poleB.set(KNEE_OUT[0] * sd, KNEE_OUT[1], KNEE_OUT[2]), inside).normalize();
      solveTwoBone(hip, ankle, THIGH, SHIN, pole, kneeP);
      placeSegment(side.thigh, hip, kneeP);
      placeSegment(side.shin, kneeP, ankle);
      placeSegment(side.boot, ankle, toeP);
      side.knee.position.copy(kneeP).add(tmpD.set(0.075 * sd, -0.012, 0.025));
      // Arms: hands on the clip-ons, elbows tucked; inside elbow drops.
      sh.copy(C).add(tmpD.set(0.17 * sd, 0.01, -0.02));
      hand.set(grip[0] * sd, grip[1] + 0.012, grip[2]);
      pole.set(0.8 * sd, -1, -0.25).lerp(poleB.set(0.55 * sd, -1.3, 0.15), inside).normalize();
      solveTwoBone(sh, hand, UPPER, FORE, pole, elbowP);
      placeSegment(side.upper, sh, elbowP);
      placeSegment(side.fore, elbowP, hand);
      side.shoulder.position.copy(sh);
      side.elbow.position.copy(elbowP).add(tmpD.set(0.035 * sd, -0.02, -0.01));
      side.glove.position.copy(hand).add(tmpD.set(-0.01 * sd, 0.012, 0.005));
    }
  };

  return { group, pose };
}
