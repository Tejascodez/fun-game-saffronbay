import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Procedural "Vanta V12": an original mid-engine wedge supercar, no badges or brand cues.
 * The body is lofted from superellipse cross-sections so it has rounded sides, raised
 * fenders over a dipped bonnet, and real wheel arches. Origin at ground, +Z forward,
 * +X = car's left. Wheel groups are named like the GLB cars so `Car` drives them.
 */
export interface WedgeOptions {
  paint: THREE.ColorRepresentation;
  wheelRadius: number;
  halfTrack: number;
  frontZ: number;
  rearZ: number;
}

type Key = [number, number];

/** Cosine-smoothed interpolation through (z, value) keys sorted by z. */
function interp(keys: Key[], z: number): number {
  if (z <= keys[0]![0]) return keys[0]![1];
  for (let i = 1; i < keys.length; i++) {
    const [z1, v1] = keys[i]!;
    if (z <= z1) {
      const [z0, v0] = keys[i - 1]!;
      const t = (1 - Math.cos(((z - z0) / (z1 - z0)) * Math.PI)) / 2;
      return v0 + (v1 - v0) * t;
    }
  }
  return keys[keys.length - 1]![1];
}
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Body profile keys (z ascending: tail → nose)
const BODY_TOP: Key[] = [[-2.34, 0.66], [-2.22, 0.84], [-1.9, 0.9], [-1.0, 0.88], [0.0, 0.84], [0.9, 0.76], [1.6, 0.64], [2.15, 0.52], [2.36, 0.36]];
const BODY_BOTTOM: Key[] = [[-2.34, 0.36], [-2.1, 0.2], [2.05, 0.17], [2.36, 0.26]];
const BODY_HALF_W: Key[] = [[-2.34, 0.84], [-2.0, 0.97], [-1.3, 1.0], [0.4, 0.97], [1.6, 0.97], [2.15, 0.86], [2.36, 0.6]];
// Canopy keys
const CAB_TOP: Key[] = [[-1.78, 0.86], [-1.2, 0.98], [-0.55, 1.12], [0.0, 1.13], [0.35, 1.04], [0.98, 0.78]];
const CAB_HALF_W: Key[] = [[-1.78, 0.52], [-0.8, 0.68], [0.0, 0.72], [0.6, 0.76], [0.98, 0.82]];

/**
 * Generic loft: rings of `ringN` points at each z. `ring(z, u)` returns (x, y) for u in [0, 1),
 * counter-clockwise viewed from +Z, so normals face outward. Ends are capped.
 */
function loft(zs: number[], ringN: number, ring: (z: number, u: number) => [number, number]): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const z of zs) for (let j = 0; j < ringN; j++) { const [x, y] = ring(z, j / ringN); pos.push(x, y, z); }
  for (let i = 0; i < zs.length - 1; i++) {
    for (let j = 0; j < ringN; j++) {
      const a = i * ringN + j, b = i * ringN + ((j + 1) % ringN), c = (i + 1) * ringN + j, d = (i + 1) * ringN + ((j + 1) % ringN);
      idx.push(a, b, c, b, d, c);
    }
  }
  const cap = (i: number, flip: boolean) => {
    let cx = 0, cy = 0;
    for (let j = 0; j < ringN; j++) { cx += pos[(i * ringN + j) * 3]!; cy += pos[(i * ringN + j) * 3 + 1]!; }
    const ci = pos.length / 3;
    pos.push(cx / ringN, cy / ringN, zs[i]!);
    for (let j = 0; j < ringN; j++) {
      const a = i * ringN + j, b = i * ringN + ((j + 1) % ringN);
      if (flip) idx.push(ci, a, b); else idx.push(ci, b, a);
    }
  };
  cap(0, false);
  cap(zs.length - 1, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Superellipse ring point: exponent n (2 = ellipse, higher = boxier); separate top/bottom heights. */
function superellipse(u: number, w: number, top: number, bottom: number, n: number, mid: number): [number, number] {
  const a = u * Math.PI * 2;
  const c = Math.cos(a), s = Math.sin(a);
  const e = 2 / n;
  const x = w * Math.sign(c) * Math.pow(Math.abs(c), e);
  const h = s >= 0 ? top - mid : mid - bottom;
  return [x, mid + h * Math.sign(s) * Math.pow(Math.abs(s), e)];
}

export function buildWedgeSupercar(opts: WedgeOptions): THREE.Group {
  const root = new THREE.Group();
  root.name = 'vanta-v12';
  const r = opts.wheelRadius;

  const mats = {
    // Matte paint: soft highlight, faint satin clearcoat.
    paint: new THREE.MeshPhysicalMaterial({ color: opts.paint, metalness: 0.0, roughness: 0.48, clearcoat: 0.3, clearcoatRoughness: 0.45 }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x07090c, metalness: 0.0, roughness: 0.22, specularIntensity: 0.35, envMapIntensity: 1.4 }),
    gloss: new THREE.MeshPhysicalMaterial({ color: 0x0a0a0c, metalness: 0.3, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 }),
    carbon: new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.5, metalness: 0.25 }),
    black: new THREE.MeshStandardMaterial({ color: 0x040405, roughness: 0.85, side: THREE.DoubleSide }),
    headlight: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xe8f2ff, emissiveIntensity: 4 }),
    taillight: new THREE.MeshStandardMaterial({ color: 0x300000, emissive: 0xff1a10, emissiveIntensity: 4 }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xcfd3d8, metalness: 1, roughness: 0.18 }),
  };
  type MatKey = keyof typeof mats;
  const parts = new Map<MatKey, THREE.BufferGeometry[]>();
  const add = (mat: MatKey, geo: THREE.BufferGeometry, pos?: [number, number, number], rot?: [number, number, number]) => {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(new THREE.Matrix4().compose(
      new THREE.Vector3(...(pos ?? [0, 0, 0])),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...(rot ?? [0, 0, 0]), 'YXZ')),
      new THREE.Vector3(1, 1, 1),
    ));
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const list = parts.get(mat) ?? [];
    list.push(g);
    parts.set(mat, list);
  };
  const mirror = (fn: (sd: 1 | -1) => void) => { fn(1); fn(-1); };
  const flat = (pts: [number, number][], depth: number, flipX: boolean) => {
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(flipX ? -x : x, y))), { depth, bevelEnabled: false });
    return g;
  };

  // ---------------------------------------------------------------- body
  const wheelZs = [opts.frontZ, opts.rearZ];
  const archR = r + 0.07;
  /** Top surface height at (z, normalised x): dipped bonnet, raised fender crowns and rear haunches. */
  const topAt = (z: number, xn: number) => {
    const base = interp(BODY_TOP, z);
    const bonnetDip = 0.07 * smooth(0.7, 1.4, z) * (1 - smooth(2.1, 2.36, z)) * (1 - xn * xn);
    const rearHaunch = 0.05 * smooth(-0.6, -1.3, z) * (1 - smooth(-1.9, -2.3, z)) * xn * xn;
    const frontFender = 0.05 * smooth(0.9, 1.3, z) * (1 - smooth(1.7, 2.2, z)) * xn * xn;
    return base - bonnetDip + rearHaunch + frontFender;
  };
  const zs: number[] = [];
  for (let i = 0; i <= 96; i++) zs.push(-2.34 + 4.7 * (0.5 - 0.5 * Math.cos((i / 96) * Math.PI))); // denser at the ends
  const body = loft(zs, 56, (z, u) => {
    const w = interp(BODY_HALF_W, z);
    const bottom = interp(BODY_BOTTOM, z);
    const topC = interp(BODY_TOP, z);
    const mid = bottom + (topC - bottom) * 0.42;
    let [x, y] = superellipse(u, w, topC, bottom, 3.6, mid);
    const xn = x / w;
    if (y > mid) y = mid + (y - mid) * ((topAt(z, xn) - mid) / (topC - mid));
    // Wheel arches: lift the outer lower surface over each wheel.
    for (const zw of wheelZs) {
      const dz = z - zw;
      if (Math.abs(dz) < archR) {
        const arch = Math.min(r + Math.sqrt(archR * archR - dz * dz), topAt(z, xn) - 0.08);
        const k = smooth(0.62, 0.85, Math.abs(xn));
        if (y < arch) y += (arch - y) * k;
      }
    }
    return [x, y];
  });
  // Split the body skin into orange paint and black trim (jaw, sills, side scoops, rear valance).
  const [trim, painted] = splitTriangles(body, (x, y, z) => {
    const xn = Math.abs(x) / interp(BODY_HALF_W, z);
    const jaw = z > 2.0 && y < 0.3 + 0.17 * smooth(0.42, 0.78, xn) && !(xn > 0.5 && xn < 0.6 && y > 0.27);
    const sill = y < 0.26 && xn > 0.8 && z > -1.95 && z < 1.95;
    const scoop = xn > 0.86 && z > -1.0 && z < -0.32 && y > 0.24 && y < 0.64 - 0.55 * ((z + 1.0) / 0.68);
    const valance = z < -2.12 && y < 0.5;
    return jaw || sill || scoop || valance;
  });
  add('paint', painted);
  add('gloss', trim);

  // ---------------------------------------------------------------- canopy
  const czs: number[] = [];
  for (let i = 0; i <= 40; i++) czs.push(-1.78 + (2.76 * i) / 40);
  add('glass', loft(czs, 40, (z, u) => {
    const w = interp(CAB_HALF_W, z);
    const top = interp(CAB_TOP, z);
    const bottom = interp(BODY_TOP, z) - 0.12;
    const [x, y] = superellipse(u, w, top, bottom, 2.6, bottom + 0.02);
    return [x, Math.max(y, bottom)];
  }));
  // Body-colour roof panel
  add('paint', loft(czs.filter((z) => z > -0.85 && z < 0.28), 40, (z, u) => {
    const top = interp(CAB_TOP, z) + 0.008;
    return superellipse(u, interp(CAB_HALF_W, z) * 0.8, top, top - 0.05, 2.6, top - 0.04);
  }));

  // ---------------------------------------------------------------- front
  add('carbon', new THREE.BoxGeometry(1.7, 0.035, 0.32), [0, 0.165, 2.2]);
  mirror((sd) => add('carbon', new THREE.BoxGeometry(0.04, 0.12, 0.3), [sd * 0.84, 0.2, 2.12]));

  // Headlights: slim angular dark housings with an LED blade, laid on the bonnet slope.
  mirror((sd) => {
    const hz = 1.98;
    const hy = topAt(hz, 0.7) + 0.004;
    const slope = Math.atan2(interp(BODY_TOP, hz - 0.1) - interp(BODY_TOP, hz + 0.1), 0.2);
    const housing = flat([[0, 0], [0.42, -0.05], [0.4, 0.06], [0.06, 0.09]], 0.015, sd < 0);
    housing.rotateX(Math.PI / 2); // shape plane → lying flat, facing up
    add('gloss', housing, [sd * 0.46, hy, hz], [slope, sd * 0.25, 0]);
    add('headlight', new THREE.BoxGeometry(0.34, 0.01, 0.022), [sd * 0.66, hy + 0.012, hz - 0.01], [slope, sd * 0.25, 0]);
  });

  // ---------------------------------------------------------------- sides
  mirror((sd) => {
    // Mirror on a stalk
    add('gloss', new THREE.BoxGeometry(0.2, 0.09, 0.13), [sd * 1.04, 0.95, 0.62]);
    add('gloss', new THREE.BoxGeometry(0.14, 0.03, 0.05), [sd * 0.93, 0.92, 0.62]);
  });

  // ---------------------------------------------------------------- rear
  add('carbon', new THREE.BoxGeometry(1.86, 0.035, 0.36), [0, 1.13, -2.08], [0.1, 0, 0]); // wing
  mirror((sd) => add('carbon', new THREE.BoxGeometry(0.035, 0.24, 0.18), [sd * 0.55, 1.0, -2.04]));
  mirror((sd) => add('carbon', new THREE.BoxGeometry(0.02, 0.16, 0.42), [sd * 0.93, 1.14, -2.08]));
  add('carbon', new THREE.BoxGeometry(1.6, 0.16, 0.36), [0, 0.28, -2.2]); // diffuser
  for (let i = -3; i <= 3; i++) add('black', new THREE.BoxGeometry(0.02, 0.14, 0.32), [i * 0.22, 0.29, -2.24]);
  add('black', new THREE.BoxGeometry(1.4, 0.22, 0.05), [0, 0.56, -2.3]); // rear mesh
  add('taillight', new THREE.BoxGeometry(1.5, 0.035, 0.04), [0, 0.76, -2.29]);
  mirror((sd) => add('taillight', new THREE.BoxGeometry(0.3, 0.04, 0.04), [sd * 0.62, 0.7, -2.29], [0, 0, sd * 0.45]));
  mirror((sd) => add('chrome', new THREE.CylinderGeometry(0.065, 0.065, 0.14, 8).rotateX(Math.PI / 2), [sd * 0.12, 0.44, -2.33]));
  add('black', new THREE.BoxGeometry(1.8, 0.03, 4.2), [0, 0.17, 0]); // underbody

  for (const [key, list] of parts) {
    const merged = mergeGeometries(list, false);
    if (!merged) throw new Error(`Vanta: could not merge ${key} parts`);
    const mesh = new THREE.Mesh(merged, mats[key]);
    mesh.name = `body-${key}`;
    mesh.castShadow = key !== 'headlight' && key !== 'taillight';
    mesh.receiveShadow = true;
    root.add(mesh);
  }

  // ---------------------------------------------------------------- wheels
  const wheelMats = {
    tyre: new THREE.MeshStandardMaterial({ color: 0x131313, roughness: 0.9 }),
    rim: new THREE.MeshStandardMaterial({ color: 0x8c6a3c, metalness: 1, roughness: 0.32 }), // bronze
    disc: new THREE.MeshStandardMaterial({ color: 0x8a8d92, metalness: 1, roughness: 0.4 }),
    caliper: new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 0.4, metalness: 0.4 }),
  };
  const spots: [string, number, number][] = [
    ['wheel-front-left', opts.halfTrack, opts.frontZ],
    ['wheel-front-right', -opts.halfTrack, opts.frontZ],
    ['wheel-back-left', opts.halfTrack, opts.rearZ],
    ['wheel-back-right', -opts.halfTrack, opts.rearZ],
  ];
  for (const [name, x, z] of spots) root.add(buildWheel(name, x, z, r, x > 0 ? 1 : -1, wheelMats));
  return root;
}

function buildWheel(
  name: string, x: number, z: number, r: number, side: 1 | -1,
  m: { tyre: THREE.Material; rim: THREE.Material; disc: THREE.Material; caliper: THREE.Material },
): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  g.position.set(x, r, z);
  const w = 0.3;
  const rimR = r * 0.8; // low-profile tyre
  const face = side * (w / 2 - 0.02);
  const spin = new THREE.Group();

  const tyre = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 40, 1, true).rotateZ(Math.PI / 2), m.tyre);
  const wall = new THREE.Mesh(new THREE.RingGeometry(rimR, r, 40).rotateY(side * Math.PI / 2), m.tyre);
  wall.position.x = side * (w / 2);
  const inner = new THREE.Mesh(new THREE.CircleGeometry(r, 40).rotateY(-side * Math.PI / 2), m.tyre);
  inner.position.x = -side * (w / 2);
  const barrel = new THREE.Mesh(new THREE.CircleGeometry(rimR, 32).rotateY(side * Math.PI / 2), m.tyre);
  barrel.position.x = face - side * 0.17;
  const lip = new THREE.Mesh(new THREE.TorusGeometry(rimR - 0.012, 0.014, 8, 48).rotateY(Math.PI / 2), m.rim);
  lip.position.x = face;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.05, 12).rotateZ(Math.PI / 2), m.rim);
  hub.position.x = face;
  spin.add(tyre, wall, inner, barrel, lip, hub);

  // Ten forged spokes in Y-pairs.
  const spokes: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) {
    for (const off of [-0.17, 0.17]) {
      const sg = new THREE.BoxGeometry(0.03, rimR * 0.92, 0.045);
      sg.translate(0, rimR * 0.46, 0);
      sg.rotateX((i / 5) * Math.PI * 2 + off);
      sg.translate(face - side * 0.015, 0, 0);
      spokes.push(sg);
    }
  }
  spin.add(new THREE.Mesh(mergeGeometries(spokes, false)!, m.rim));
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(rimR * 0.82, rimR * 0.82, 0.025, 28).rotateZ(Math.PI / 2), m.disc);
  disc.position.x = face - side * 0.11;
  spin.add(disc);
  spin.traverse((o) => { o.castShadow = true; o.receiveShadow = true; });
  g.add(spin);
  g.userData.spin = spin; // Car steers the group and spins this child, so the caliper stays put.

  const caliper = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.18, 0.13), m.caliper);
  caliper.position.set(face - side * 0.085, rimR * 0.55, -0.15);
  caliper.castShadow = true;
  g.add(caliper);
  return g;
}

/** Split a mesh's triangles by a predicate on each triangle's centroid → [matching, rest]. */
function splitTriangles(geo: THREE.BufferGeometry, pick: (x: number, y: number, z: number) => boolean): [THREE.BufferGeometry, THREE.BufferGeometry] {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nor = g.getAttribute('normal') as THREE.BufferAttribute;
  const out = [{ p: [] as number[], n: [] as number[] }, { p: [] as number[], n: [] as number[] }];
  for (let t = 0; t < pos.count; t += 3) {
    const cx = (pos.getX(t) + pos.getX(t + 1) + pos.getX(t + 2)) / 3;
    const cy = (pos.getY(t) + pos.getY(t + 1) + pos.getY(t + 2)) / 3;
    const cz = (pos.getZ(t) + pos.getZ(t + 1) + pos.getZ(t + 2)) / 3;
    const o = out[pick(cx, cy, cz) ? 0 : 1]!;
    for (let k = 0; k < 3; k++) {
      o.p.push(pos.getX(t + k), pos.getY(t + k), pos.getZ(t + k));
      o.n.push(nor.getX(t + k), nor.getY(t + k), nor.getZ(t + k));
    }
  }
  return out.map(({ p, n }) => {
    const b = new THREE.BufferGeometry();
    b.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    b.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    return b;
  }) as [THREE.BufferGeometry, THREE.BufferGeometry];
}
