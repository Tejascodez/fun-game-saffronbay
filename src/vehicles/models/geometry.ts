import * as THREE from 'three';

/** Shared shape helpers for procedural vehicle models. */

export type Key = [number, number];

/** Cosine-smoothed interpolation through (z, value) keys sorted by z. */
export function interp(keys: Key[], z: number): number {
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
export const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Generic loft: rings of `ringN` points at each z. `ring(z, u)` returns (x, y) for u in [0, 1),
 * counter-clockwise viewed from +Z, so normals face outward. Ends are capped.
 */
export function loft(zs: number[], ringN: number, ring: (z: number, u: number) => [number, number]): THREE.BufferGeometry {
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
export function superellipse(u: number, w: number, top: number, bottom: number, n: number, mid: number): [number, number] {
  const a = u * Math.PI * 2;
  const c = Math.cos(a), s = Math.sin(a);
  const e = 2 / n;
  const x = w * Math.sign(c) * Math.pow(Math.abs(c), e);
  const h = s >= 0 ? top - mid : mid - bottom;
  return [x, mid + h * Math.sign(s) * Math.pow(Math.abs(s), e)];
}

/** Split a mesh's triangles by a predicate on each triangle's centroid → [matching, rest]. */
export function splitTriangles(geo: THREE.BufferGeometry, pick: (x: number, y: number, z: number) => boolean): [THREE.BufferGeometry, THREE.BufferGeometry] {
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
