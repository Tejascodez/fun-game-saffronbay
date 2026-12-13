import * as THREE from 'three';

/**
 * Procedural PBR texture sets, generated once and shared. Everything is computed into
 * DataTextures (no image files, no DOM), tiles seamlessly, and follows glTF conventions:
 * albedo in sRGB, roughness in G and metalness in B of a linear "ORM" texture, and
 * OpenGL-style tangent-space normal maps.
 */
export interface PbrSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  /** G = roughness, B = metalness (use for both roughnessMap and metalnessMap). */
  orm: THREE.Texture;
}

const cache = new Map<string, unknown>();
function once<T>(key: string, make: () => T): T {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key) as T;
}

function texture(data: Uint8Array, w: number, h: number, srgb: boolean, repeat = true): THREE.DataTexture {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Integer hash → [0, 1). */
function hash(x: number, y: number, seed = 0): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Tileable value noise with integer period `p`. */
function noise(x: number, y: number, p: number, seed = 0): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const m = (v: number) => ((v % p) + p) % p;
  const a = hash(m(xi), m(yi), seed), b = hash(m(xi + 1), m(yi), seed);
  const c = hash(m(xi), m(yi + 1), seed), d = hash(m(xi + 1), m(yi + 1), seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

const toByte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));

/** Write a normal from height gradients (dh/du, dh/dv) into an RGBA buffer. */
function putNormal(out: Uint8Array, i: number, dx: number, dy: number): void {
  const len = Math.hypot(dx, dy, 1);
  out[i] = toByte((-dx / len) * 0.5 + 0.5);
  out[i + 1] = toByte((-dy / len) * 0.5 + 0.5);
  out[i + 2] = toByte((1 / len) * 0.5 + 0.5);
  out[i + 3] = 255;
}

/**
 * 2×2 twill carbon fibre: 8×8 tows per tile. Warp and weft tows get different brightness
 * (faking the anisotropic sheen), each tow is a rounded bump with fibre striations, and
 * the resin gaps between tows are darker and rougher.
 */
export function carbonFibre(): PbrSet {
  return once('carbon', () => {
    const S = 512, TOWS = 8, C = S / TOWS;
    const map = new Uint8Array(S * S * 4), nrm = new Uint8Array(S * S * 4), orm = new Uint8Array(S * S * 4);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = (y * S + x) * 4;
        const ci = Math.floor(x / C), cj = Math.floor(y / C);
        const fx = (x % C) / C, fy = (y % C) / C;
        const warp = ((ci + cj) & 3) < 2;
        const across = warp ? fy : fx; // position across the tow
        const along = warp ? x : y; // position along the fibres
        const bump = Math.sin(Math.PI * across);
        const gap = Math.max(0, 1 - Math.min(across, 1 - across) / 0.06); // resin line
        const fibre = 0.88 + 0.12 * noise(along / 3, (warp ? y : x) * 1.7, S / 3 | 0, 7) + 0.05 * Math.sin((warp ? y : x) * 2.1);
        const base = (warp ? 0.105 : 0.07) * (0.72 + 0.28 * bump) * fibre * (1 - 0.6 * gap);
        const tint = 1 + 0.04 * (noise(x / 64, y / 64, S / 64, 3) - 0.5);
        map[i] = toByte(base * tint);
        map[i + 1] = toByte(base * 1.02 * tint);
        map[i + 2] = toByte(base * 1.1 * tint);
        map[i + 3] = 255;
        const slope = 0.55 * Math.PI * Math.cos(Math.PI * across);
        putNormal(nrm, i, warp ? 0 : slope, warp ? slope : 0);
        orm[i] = 255;
        orm[i + 1] = toByte(0.28 + 0.14 * (1 - bump) + 0.35 * gap);
        orm[i + 2] = 0;
        orm[i + 3] = 255;
      }
    }
    return { map: texture(map, S, S, true), normalMap: texture(nrm, S, S, false), orm: texture(orm, S, S, false) };
  });
}

/**
 * Racing leather: pebbled grain plus a grid of perforations. Albedo is near-white so the
 * material colour tints it per suit panel.
 */
export function leather(): PbrSet {
  return once('leather', () => {
    const S = 256, HOLE = 16;
    const map = new Uint8Array(S * S * 4), nrm = new Uint8Array(S * S * 4), orm = new Uint8Array(S * S * 4);
    const height = (x: number, y: number) => {
      const g = noise(x / 3, y / 3, S / 3 | 0, 11) * 0.6 + noise(x / 7, y / 7, S / 7 | 0, 5) * 0.4;
      const hx = ((x % HOLE) + HOLE) % HOLE - HOLE / 2, hy = (((y + (Math.floor(x / HOLE) % 2) * HOLE / 2) % HOLE) + HOLE) % HOLE - HOLE / 2;
      const hole = Math.max(0, 1 - Math.hypot(hx, hy) / 2.2);
      return { h: g * 0.6 - hole * 1.6, hole };
    };
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = (y * S + x) * 4;
        const { h, hole } = height(x, y);
        const v = (0.9 + 0.1 * h) * (1 - 0.75 * hole);
        map[i] = map[i + 1] = map[i + 2] = toByte(v);
        map[i + 3] = 255;
        putNormal(nrm, i, (height(x + 1, y).h - height(x - 1, y).h) * 0.9, (height(x, y + 1).h - height(x, y - 1).h) * 0.9);
        orm[i] = 255;
        orm[i + 1] = toByte(0.5 + 0.18 * (1 - h) + 0.3 * hole);
        orm[i + 2] = 0;
        orm[i + 3] = 255;
      }
    }
    return { map: texture(map, S, S, true), normalMap: texture(nrm, S, S, false), orm: texture(orm, S, S, false) };
  });
}

/**
 * Heat-tinted titanium along an exhaust tube's length (u = 0 at the port, 1 at the end):
 * straw gold near the ports, then purple-blue, then grey. Brushed streaks in the normal map.
 */
export function heatTintedTitanium(): PbrSet {
  return once('titanium', () => {
    const W = 256, H = 64;
    const map = new Uint8Array(W * H * 4), nrm = new Uint8Array(W * H * 4), orm = new Uint8Array(W * H * 4);
    const stops: [number, [number, number, number]][] = [
      [0, [0.62, 0.6, 0.58]], [0.08, [0.85, 0.66, 0.34]], [0.22, [0.62, 0.38, 0.5]], [0.36, [0.3, 0.36, 0.72]],
      [0.55, [0.42, 0.55, 0.72]], [0.75, [0.64, 0.64, 0.66]], [1, [0.6, 0.6, 0.62]],
    ];
    const at = (u: number) => {
      for (let k = 1; k < stops.length; k++) {
        const [u1, c1] = stops[k]!, [u0, c0] = stops[k - 1]!;
        if (u <= u1) { const t = (u - u0) / (u1 - u0); return c0.map((c, j) => c + (c1[j]! - c) * t); }
      }
      return stops[stops.length - 1]![1];
    };
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const u = x / (W - 1);
        const streak = noise(x / 40, y * 1.5, 1000, 9);
        const c = at(Math.min(1, Math.max(0, u + (noise(x / 12, y / 4, 1000, 4) - 0.5) * 0.06)));
        for (let j = 0; j < 3; j++) map[i + j] = toByte(c[j]! * (0.92 + 0.08 * streak));
        map[i + 3] = 255;
        putNormal(nrm, i, 0, (noise(x / 40, (y + 1) * 1.5, 1000, 9) - streak) * 0.6);
        orm[i] = 255;
        orm[i + 1] = toByte(0.24 + 0.12 * streak + (u > 0.92 ? 0.3 : 0)); // sooty tip
        orm[i + 2] = 255;
        orm[i + 3] = 255;
      }
    }
    return {
      map: texture(map, W, H, true, false), normalMap: texture(nrm, W, H, false, false), orm: texture(orm, W, H, false, false),
    };
  });
}

/**
 * Alpha mask for a drilled/ventilated brake disc, laid out for THREE.RingGeometry's planar
 * UVs (u, v = position / outerR mapped to [0, 1]). Two staggered rows of holes.
 */
export function discHoles(innerR: number, outerR: number): THREE.Texture {
  return once(`disc-${innerR}-${outerR}`, () => {
    const S = 512;
    const data = new Uint8Array(S * S * 4);
    const rows = [innerR + (outerR - innerR) * 0.36, innerR + (outerR - innerR) * 0.68];
    const count = 30, holeR = (outerR - innerR) * 0.1;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const px = ((x + 0.5) / S * 2 - 1) * outerR, py = ((y + 0.5) / S * 2 - 1) * outerR;
        const r = Math.hypot(px, py), a = Math.atan2(py, px);
        let alpha = 1;
        rows.forEach((rr, k) => {
          const step = (Math.PI * 2) / count;
          const aa = a - (k * step) / 2 - (rr - rows[0]!) * 1.4; // stagger + slight spiral
          const near = Math.round(aa / step) * step;
          const dx = rr * Math.cos(near) - r * Math.cos(aa), dy = rr * Math.sin(near) - r * Math.sin(aa);
          if (Math.hypot(dx, dy) < holeR) alpha = 0;
        });
        const i = (y * S + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = alpha * 255;
        data[i + 3] = 255;
      }
    }
    return texture(data, S, S, false, false);
  });
}

/**
 * Box-projected UVs from each vertex normal (dominant axis), `scale` repeats per metre.
 * Good enough for tiling materials like carbon and leather on procedural meshes.
 */
export function boxUV(geo: THREE.BufferGeometry, scale: number): THREE.BufferGeometry {
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  const p = geo.getAttribute('position') as THREE.BufferAttribute;
  const n = geo.getAttribute('normal') as THREE.BufferAttribute;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u: number, v: number;
    if (ax >= ay && ax >= az) { u = p.getZ(i); v = p.getY(i); }
    else if (ay >= az) { u = p.getX(i); v = p.getZ(i); }
    else { u = p.getX(i); v = p.getY(i); }
    uv[i * 2] = u * scale;
    uv[i * 2 + 1] = v * scale;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}
