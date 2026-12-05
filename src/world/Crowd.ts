import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Instanced, shader-animated spectators.
 * One rounded low-poly person (head, hair/cap, tapered torso, two-part arms with elbows,
 * hands, legs, shoes, optional phone) is drawn thousands of times. Each instance has an
 * action — idle, filming on a phone, clapping, fist-pumping, waving or arms-up cheering —
 * animated entirely in the vertex shader. Everyone gets louder (bigger moves, jumping)
 * as the player passes close and fast.
 */

// Part ids → colour source
const P_SHIRT = 0, P_SKIN = 1, P_PANTS = 2, P_HAIR = 3, P_SHOE = 4, P_PHONE = 5, P_SCREEN = 6, P_HAT = 7;
// Segment ids for arm skinning
const SEG_BODY = 0, SEG_UPPER = 1, SEG_FORE = 2;
export const ACTIONS = ['idle', 'phone', 'clap', 'pump', 'wave', 'cheer'] as const;

const SHOULDER_Y = 1.38, SHOULDER_X = 0.205, UPPER_LEN = 0.29, FORE_LEN = 0.27;

export interface Spectator { position: THREE.Vector3; yaw: number; scale: number }

const SHIRTS = [0xff6a1a, 0xf4f4f4, 0x1f5fbf, 0xc8202a, 0xf2c230, 0x161616, 0x2e9e5b, 0x7d4bb3, 0xff8fb1, 0x00a3c4, 0x8a9199, 0x5b3a29];
const SKINS = [0xf3cfb3, 0xe3b08e, 0xcc9670, 0xa86f4c, 0x7d5034, 0x553524];
const PANTS = [0x2b3a55, 0x1c1c1c, 0x6b5b45, 0x3d4a5c, 0xb5a98f, 0x45474d];
const HAIR = [0x1a120c, 0x2b1d14, 0x4a3220, 0x6e4a2a, 0xb08a55, 0x0d0d0d, 0x8c8c8c];
const HATS = [0x111111, 0xf2a93b, 0xc8202a, 0xf4f4f4, 0x1f5fbf];

let baseGeometry: THREE.BufferGeometry | null = null;
let lowGeometry: THREE.BufferGeometry | null = null;

function partPusher(parts: THREE.BufferGeometry[]) {
  return (geo: THREE.BufferGeometry, part: number, seg = SEG_BODY, arm = 0) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    const n = g.getAttribute('position').count;
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(new Float32Array(n).fill(part), 1));
    g.setAttribute('aSeg', new THREE.Float32BufferAttribute(new Float32Array(n).fill(seg), 1));
    g.setAttribute('aArm', new THREE.Float32BufferAttribute(new Float32Array(n).fill(arm), 1));
    parts.push(g);
  };
}

/** Far LOD: same skeleton and colours from boxes (~110 triangles). */
function lowFigureGeometry(): THREE.BufferGeometry {
  if (lowGeometry) return lowGeometry;
  const parts: THREE.BufferGeometry[] = [];
  const push = partPusher(parts);
  for (const sx of [-1, 1]) push(new THREE.BoxGeometry(0.13, 0.86, 0.15).translate(sx * 0.09, 0.43, 0), P_PANTS);
  push(new THREE.BoxGeometry(0.38, 0.62, 0.24).translate(0, 1.2, 0), P_SHIRT);
  push(new THREE.BoxGeometry(0.19, 0.24, 0.21).translate(0, 1.68, 0), P_SKIN);
  push(new THREE.BoxGeometry(0.2, 0.07, 0.22).translate(0, 1.82, -0.01), P_HAIR);
  for (const side of [1, -1]) {
    const x = side * SHOULDER_X;
    push(new THREE.BoxGeometry(0.1, UPPER_LEN, 0.11).translate(x, SHOULDER_Y - UPPER_LEN / 2, 0), P_SHIRT, SEG_UPPER, side);
    const ey = SHOULDER_Y - UPPER_LEN;
    push(new THREE.BoxGeometry(0.08, FORE_LEN + 0.08, 0.09).translate(x, ey - (FORE_LEN + 0.08) / 2, 0), P_SKIN, SEG_FORE, side);
  }
  lowGeometry = mergeGeometries(parts, false)!;
  return lowGeometry;
}

function figureGeometry(): THREE.BufferGeometry {
  if (baseGeometry) return baseGeometry;
  const parts: THREE.BufferGeometry[] = [];
  const push = partPusher(parts);

  // Legs and shoes
  for (const sx of [-1, 1]) {
    push(new THREE.CylinderGeometry(0.068, 0.055, 0.8, 7).translate(sx * 0.09, 0.47, 0), P_PANTS);
    push(new THREE.BoxGeometry(0.1, 0.07, 0.24).translate(sx * 0.09, 0.035, 0.04), P_SHOE);
  }
  // Hips and torso (tapered, slightly flattened front-to-back)
  push(new THREE.CylinderGeometry(0.155, 0.15, 0.16, 10).scale(1, 1, 0.68).translate(0, 0.93, 0), P_PANTS);
  push(new THREE.CylinderGeometry(0.205, 0.155, 0.5, 10).scale(1, 1, 0.62).translate(0, 1.25, 0), P_SHIRT);
  push(new THREE.SphereGeometry(0.205, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.32, 0.62).translate(0, 1.5, 0), P_SHIRT);
  // Neck, head, hair
  push(new THREE.CylinderGeometry(0.048, 0.055, 0.1, 6).translate(0, 1.56, 0), P_SKIN);
  push(new THREE.SphereGeometry(0.105, 8, 6).scale(0.92, 1.15, 1).translate(0, 1.7, 0.005), P_SKIN);
  push(new THREE.SphereGeometry(0.112, 8, 4, 0, Math.PI * 2, 0, Math.PI * 0.55).scale(0.95, 1.1, 1.05).translate(0, 1.715, -0.012), P_HAIR);
  // Baseball cap (hidden per instance unless the fan wears one)
  push(new THREE.SphereGeometry(0.116, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.97, 0.75, 1.04).translate(0, 1.75, -0.005), P_HAT);
  push(new THREE.CylinderGeometry(0.085, 0.085, 0.012, 10, 1, false, -Math.PI / 2, Math.PI).scale(1, 1, 1.15).translate(0, 1.755, 0.07), P_HAT);

  // Arms: upper arm (sleeve), forearm and hand, hanging straight down from the shoulder.
  for (const side of [1, -1]) {
    const x = side * SHOULDER_X;
    push(new THREE.CylinderGeometry(0.052, 0.046, UPPER_LEN, 7).translate(x, SHOULDER_Y - UPPER_LEN / 2, 0), P_SHIRT, SEG_UPPER, side);
    push(new THREE.SphereGeometry(0.056, 6, 3).translate(x, SHOULDER_Y - 0.01, 0), P_SHIRT, SEG_UPPER, side);
    const ey = SHOULDER_Y - UPPER_LEN;
    push(new THREE.CylinderGeometry(0.042, 0.036, FORE_LEN, 7).translate(x, ey - FORE_LEN / 2, 0), P_SKIN, SEG_FORE, side);
    push(new THREE.SphereGeometry(0.045, 6, 4).scale(0.8, 1.15, 1).translate(x, ey - FORE_LEN - 0.04, 0), P_SKIN, SEG_FORE, side);
    if (side === 1) {
      // Phone in the right hand. Modelled flat (screen up, long axis forward) in the hanging
      // pose so that when the arm lifts forward it stands upright with the screen toward its owner.
      const hy = ey - FORE_LEN - 0.07;
      push(new THREE.BoxGeometry(0.075, 0.012, 0.15).translate(x, hy, 0.02), P_PHONE, SEG_FORE, side);
      push(new THREE.PlaneGeometry(0.066, 0.135).rotateX(-Math.PI / 2).translate(x, hy + 0.007, 0.02), P_SCREEN, SEG_FORE, side);
    }
  }
  baseGeometry = mergeGeometries(parts, false)!;
  return baseGeometry;
}

/** Shared uniforms so every stand reacts to the same player state. */
export const crowdUniforms = {
  uTime: { value: 0 },
  uPlayer: { value: new THREE.Vector3() },
  uHype: { value: 0 }, // 0..1, from player speed
};

let sharedMaterial: THREE.MeshStandardMaterial | null = null;

const GLSL_HEAD = /* glsl */ `
  uniform float uTime;
  uniform vec3 uPlayer;
  uniform float uHype;
  attribute float aPart;
  attribute float aSeg;
  attribute float aArm;
  attribute vec3 aShirt;
  attribute vec3 aSkin;
  attribute vec3 aPants;
  attribute vec3 aHair;
  attribute vec4 aStyle; // x: time offset, y: base mood, z: action id, w: has cap
  varying vec3 vCrowdColor;
  varying vec3 vCrowdEmissive;

  mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
  mat3 rotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }

  float crowdExcite() {
    vec3 origin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    float near = 1.0 - smoothstep(12.0, 80.0, distance(origin.xz, uPlayer.xz));
    return clamp(aStyle.y + near * uHype, 0.0, 1.0);
  }

  // Pose for one arm: x = forward pitch at shoulder, y = sideways raise, z = elbow bend.
  vec3 armPose(float action, float side, float ex, float t) {
    float right = step(0.0, side);
    vec3 rest = vec3(0.05 + 0.04 * sin(t * 1.3), 0.08, 0.15);
    vec3 pose = rest;
    if (action < 0.5) {                       // idle: arms folded-ish or hanging, occasional clap when hyped
      pose = mix(rest, vec3(1.15, -0.25 + 0.2 * sin(t * 14.0), 1.35), smoothstep(0.55, 0.85, ex));
    } else if (action < 1.5) {                // phone: right hand up filming, left hanging
      vec3 film = vec3(1.55 + 0.35 * ex, -0.1, 0.35);
      pose = mix(rest, film, right);
    } else if (action < 2.5) {                // clap: hands meet in front of the chest
      float c = 0.5 + 0.5 * sin(t * (10.0 + 6.0 * ex));
      pose = vec3(1.05, -0.12 - 0.22 * c, 1.45);
    } else if (action < 3.5) {                // fist pump with the right arm
      float p = 0.5 + 0.5 * sin(t * 8.0);
      pose = mix(rest, vec3(0.2, 2.2 + 0.4 * p, 1.6 - 1.2 * p), right);
    } else if (action < 4.5) {                // wave with the right arm
      pose = mix(rest, vec3(0.15, 2.3 + 0.35 * sin(t * 9.0), 0.45), right);
    } else {                                  // both arms up, shaking
      pose = vec3(0.3, 2.65 + 0.2 * sin(t * 11.0), 0.25);
    }
    // Calm fans keep it small; hyped fans go all in (phones stay up regardless).
    float amount = action > 0.5 && action < 1.5 ? 1.0 : mix(0.35, 1.0, smoothstep(0.1, 0.6, ex));
    return mix(rest, pose, amount);
  }
`;

function crowdMaterial(): THREE.MeshStandardMaterial {
  if (sharedMaterial) return sharedMaterial;
  const m = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, crowdUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${GLSL_HEAD}`)
      .replace('#include <beginnormal_vertex>', /* glsl */ `#include <beginnormal_vertex>
        float cT = uTime + aStyle.x * 23.0;
        float cEx = crowdExcite();
        mat3 cShoulder = mat3(1.0);
        mat3 cElbow = mat3(1.0);
        if (aArm != 0.0) {
          vec3 pose = armPose(aStyle.z, aArm, cEx, cT);
          // Forward pitch (about −X) first, then raise sideways (about Z, mirrored per side).
          cShoulder = rotZ(aArm * pose.y) * rotX(-pose.x);
          cElbow = rotX(-pose.z);
          mat3 nrm = aSeg > 1.5 ? cShoulder * cElbow : cShoulder;
          objectNormal = nrm * objectNormal;
        }
      `)
      .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
        if (aArm != 0.0) {
          vec3 shoulder = vec3(aArm * ${SHOULDER_X.toFixed(3)}, ${SHOULDER_Y.toFixed(3)}, 0.0);
          vec3 elbow = shoulder - vec3(0.0, ${UPPER_LEN.toFixed(3)}, 0.0);
          vec3 p = transformed;
          if (aSeg > 1.5) p = cElbow * (p - elbow) + elbow;
          transformed = cShoulder * (p - shoulder) + shoulder;
        }
        // Only phone-holders show a phone; only cap-wearers show a cap (others collapse to nothing).
        bool hidden = (aPart > 4.5 && aPart < 6.5 && abs(aStyle.z - 1.0) > 0.5) || (aPart > 6.5 && aStyle.w < 0.5);
        if (hidden) transformed = vec3(0.0, 1.0, 0.0);
        // Jump when hyped, gentle weight shift when calm.
        transformed.y += cEx * cEx * max(0.0, sin(cT * 6.5)) * 0.3;
        transformed.x += sin(cT * 1.1) * 0.03 * (transformed.y / 1.7);
        vCrowdEmissive = vec3(0.0);
        if (aPart < 0.5) vCrowdColor = aShirt;
        else if (aPart < 1.5) vCrowdColor = aSkin;
        else if (aPart < 2.5) vCrowdColor = aPants;
        else if (aPart < 3.5) vCrowdColor = aHair;
        else if (aPart < 4.5) vCrowdColor = vec3(0.03);
        else if (aPart < 5.5) vCrowdColor = vec3(0.02);
        else if (aPart < 6.5) { vCrowdColor = vec3(0.1); vCrowdEmissive = vec3(0.55, 0.7, 1.0) * 1.6; }
        else vCrowdColor = aShirt * 0.5 + aHair * 0.5;
      `);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCrowdColor;\nvarying vec3 vCrowdEmissive;')
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( vCrowdColor, opacity );')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vCrowdEmissive;');
  };
  sharedMaterial = m;
  return m;
}

/** Deterministic PRNG so the crowd is the same every load. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Weighted action mix: lots of phones and clapping, fewer wavers, like a real race crowd. */
const ACTION_WEIGHTS: [number, number][] = [[0, 0.24], [1, 0.22], [2, 0.18], [3, 0.12], [4, 0.1], [5, 0.14]];

export function pickAction(r: number): number {
  let acc = 0;
  for (const [id, w] of ACTION_WEIGHTS) { acc += w; if (r < acc) return id; }
  return 0;
}

/** Near/far pair for one stand; `update` picks which to draw from the camera distance. */
export class CrowdLod {
  constructor(readonly near: THREE.InstancedMesh, readonly far: THREE.InstancedMesh, private switchDistance = 45) {}
  update(camera: THREE.Vector3): void {
    const bs = this.near.boundingSphere;
    const d = bs ? Math.max(0, camera.distanceTo(bs.center) - bs.radius * 0.5) : 0;
    this.near.visible = d < this.switchDistance;
    this.far.visible = !this.near.visible;
  }
}

export function buildCrowd(spectators: Spectator[], rand: () => number): CrowdLod {
  const geo = figureGeometry().clone();
  const n = spectators.length;
  const shirt = new Float32Array(n * 3), skin = new Float32Array(n * 3), pants = new Float32Array(n * 3), hair = new Float32Array(n * 3);
  const style = new Float32Array(n * 4);
  const c = new THREE.Color();
  const pick = (arr: number[]) => arr[Math.floor(rand() * arr.length)] ?? arr[0]!;
  for (let i = 0; i < n; i++) {
    // Slight per-person tint so identical palette picks don't look cloned.
    const jitter = () => 0.9 + rand() * 0.2;
    c.setHex(pick(SHIRTS)).multiplyScalar(jitter()).toArray(shirt, i * 3);
    const skinHex = pick(SKINS);
    c.setHex(skinHex).toArray(skin, i * 3);
    c.setHex(pick(PANTS)).multiplyScalar(jitter()).toArray(pants, i * 3);
    const cap = rand() < 0.22;
    c.setHex(cap ? pick(HATS) : rand() < 0.07 ? skinHex : pick(HAIR)).toArray(hair, i * 3); // a few shaved heads
    style[i * 4] = rand();
    style[i * 4 + 1] = rand() < 0.1 ? 0.4 + rand() * 0.3 : rand() * 0.12; // a few superfans always going
    style[i * 4 + 2] = pickAction(rand());
    style[i * 4 + 3] = cap ? 1 : 0;
  }
  geo.setAttribute('aShirt', new THREE.InstancedBufferAttribute(shirt, 3));
  geo.setAttribute('aSkin', new THREE.InstancedBufferAttribute(skin, 3));
  geo.setAttribute('aPants', new THREE.InstancedBufferAttribute(pants, 3));
  geo.setAttribute('aHair', new THREE.InstancedBufferAttribute(hair, 3));
  geo.setAttribute('aStyle', new THREE.InstancedBufferAttribute(style, 4));
  const low = lowFigureGeometry().clone();
  for (const k of ['aShirt', 'aSkin', 'aPants', 'aHair', 'aStyle']) low.setAttribute(k, geo.getAttribute(k));

  const near = makeInstanced(geo, spectators, 'crowd-near');
  const far = makeInstanced(low, spectators, 'crowd-far');
  far.visible = false;
  return new CrowdLod(near, far);
}

function makeInstanced(geo: THREE.BufferGeometry, spectators: Spectator[], name: string): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, crowdMaterial(), spectators.length);
  mesh.name = name;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  spectators.forEach((p, i) => {
    q.setFromAxisAngle(up, p.yaw);
    s.setScalar(p.scale);
    mesh.setMatrixAt(i, m.compose(p.position, q, s));
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.castShadow = false; // thousands of tiny shadows cost more than they add
  mesh.receiveShadow = true;
  return mesh;
}
