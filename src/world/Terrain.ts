import * as THREE from 'three';

/**
 * Landscape helpers: the height of the rolling hills that ring the circuit, and a shader
 * tweak that breaks up texture tiling on large surfaces.
 *
 * The drivable area (|x|, |z| < 600) is flat at y = 0; hills rise from ~700 m out and
 * fade into the fog, so the horizon isn't a flat green edge.
 */
const FLAT_RADIUS = 700;
const HILL_RADIUS = 1050;

function hash2(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function valueNoise(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

export function fbm(x: number, y: number, octaves = 4): number {
  let v = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < octaves; i++) { v += valueNoise(x * f, y * f) * amp; norm += amp; amp *= 0.5; f *= 2.03; }
  return v / norm;
}

const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Terrain height (m) at world (x, z). Exactly 0 inside the drivable area. */
export function terrainHeight(x: number, z: number): number {
  const d = Math.hypot(x, z);
  if (d <= FLAT_RADIUS) return 0;
  const ramp = smooth(FLAT_RADIUS, HILL_RADIUS, d);
  const ridges = fbm(x / 420 + 7.3, z / 420 - 2.1, 5);
  return ramp * (12 + ridges * ridges * 210 + fbm(x / 90, z / 90, 3) * 14);
}

/** Ground mesh: flat in the middle, hills around, `size` metres square. */
export function terrainGeometry(size: number, segments: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(size, size, segments, segments).rotateX(-Math.PI / 2);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setY(i, terrainHeight(p.getX(i), p.getZ(i)));
  g.computeVertexNormals();
  return g;
}

export interface MacroOptions {
  /** World-space scale of the large colour patches (m). */
  patch: number;
  /** Tint for the darker/lusher and the lighter/drier patches (multiplies albedo). */
  dark: THREE.ColorRepresentation;
  light: THREE.ColorRepresentation;
  /** Mix of a second, larger-scale texture sample to hide tiling (0..1). */
  detile: number;
  /** Optional darkening of a centred band in uv.x (rubbered racing line); u-range of the band. */
  band?: [number, number];
}

/**
 * Adds large-scale colour variation and de-tiling to a textured MeshStandardMaterial.
 * Works in world space, so neighbouring meshes (road, pad) blend consistently.
 */
export function addMacroVariation(mat: THREE.MeshStandardMaterial, o: MacroOptions): void {
  const dark = new THREE.Color(o.dark), light = new THREE.Color(o.light);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uMacroDark = { value: dark };
    shader.uniforms.uMacroLight = { value: light };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vMacroPos;\nvarying vec2 vMacroUv;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvMacroPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvMacroUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vMacroPos;
        varying vec2 vMacroUv;
        uniform vec3 uMacroDark, uMacroLight;
        float mHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float mNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(mHash(i), mHash(i + vec2(1, 0)), u.x), mix(mHash(i + vec2(0, 1)), mHash(i + vec2(1, 1)), u.x), u.y);
        }`)
      .replace('#include <map_fragment>', `
        #ifdef USE_MAP
          vec4 texA = texture2D(map, vMapUv);
          vec4 texB = texture2D(map, vMapUv * 0.137 + vec2(0.31, 0.77));
          vec4 sampledDiffuseColor = mix(texA, texB, ${o.detile.toFixed(3)});
          diffuseColor *= sampledDiffuseColor;
        #endif
        vec2 mp = vMacroPos.xz / ${o.patch.toFixed(1)};
        float macro = mNoise(mp) * 0.6 + mNoise(mp * 3.1) * 0.3 + mNoise(mp * 9.7) * 0.1;
        diffuseColor.rgb *= mix(uMacroDark, uMacroLight, smoothstep(0.25, 0.75, macro));
        ${o.band ? `float band = smoothstep(${o.band[0].toFixed(3)}, ${((o.band[0] + o.band[1]) / 2).toFixed(3)}, vMacroUv.x)
          * (1.0 - smoothstep(${((o.band[0] + o.band[1]) / 2).toFixed(3)}, ${o.band[1].toFixed(3)}, vMacroUv.x));
        diffuseColor.rgb *= 1.0 - 0.28 * band * (0.7 + 0.3 * mNoise(vMacroPos.xz * 0.3));` : ''}`);
  };
  mat.customProgramCacheKey = () => `macro-${o.patch}-${o.detile}-${o.band?.join(',') ?? ''}`;
}
