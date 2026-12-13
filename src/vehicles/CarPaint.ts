import * as THREE from 'three';
import type { Assets } from '../core/Assets';
import type { VehicleStats } from './VehicleStats';
import { buildProcedural } from './models';

/**
 * Upgrades the model's body material to clearcoat car paint while keeping its
 * texture (windows, lights and trim live in the same palette texture).
 * Wheels keep a rough rubber look. With `paint`, the body swatch of the
 * palette texture is recoloured to that colour first.
 */
export function applyCarPaint(
  model: THREE.Object3D,
  wheelNodes: readonly string[],
  paint?: { hex: string; region: readonly [number, number, number, number] },
): void {
  const wheelSet = new Set(wheelNodes);
  const recoloured = new Map<THREE.Texture, THREE.Texture>();
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const src = mesh.material as THREE.MeshStandardMaterial;
    let isWheel = false;
    for (let p: THREE.Object3D | null = mesh; p; p = p.parent) if (wheelSet.has(p.name)) isWheel = true;
    if (isWheel) {
      mesh.material = new THREE.MeshStandardMaterial({ map: src.map, roughness: 0.75, metalness: 0.15 });
      return;
    }
    let map = src.map;
    if (paint && map) {
      if (!recoloured.has(map)) recoloured.set(map, recolourRegion(map, paint.region, paint.hex));
      map = recoloured.get(map)!;
    }
    mesh.material = new THREE.MeshPhysicalMaterial({
      map,
      metalness: 0.05,
      roughness: 0.42,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      envMapIntensity: 0.85,
    });
  });
}

/**
 * Returns a copy of a palette texture with one rectangle re-tinted to `hex`.
 * Each pixel keeps its brightness relative to the swatch's brightest pixel,
 * so the swatch's built-in shading gradient survives the colour change.
 */
export function recolourRegion(tex: THREE.Texture, region: readonly [number, number, number, number], hex: string): THREE.Texture {
  const img = tex.image as CanvasImageSource & { width: number; height: number };
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);

  const [fx, fy, fw, fh] = region;
  const x = Math.round(fx * img.width), y = Math.round(fy * img.height);
  const w = Math.round(fw * img.width), h = Math.round(fh * img.height);
  const data = ctx.getImageData(x, y, w, h);
  const px = data.data;
  const lum = (i: number): number => 0.2126 * px[i]! + 0.7152 * px[i + 1]! + 0.0722 * px[i + 2]!;
  let maxL = 1;
  for (let i = 0; i < px.length; i += 4) maxL = Math.max(maxL, lum(i));

  const c = new THREE.Color(hex);
  const target = [c.r * 255, c.g * 255, c.b * 255];
  for (let i = 0; i < px.length; i += 4) {
    // 0.55 floor keeps the darker half of the gradient from going muddy.
    const k = 0.55 + 0.45 * (lum(i) / maxL);
    px[i] = Math.min(255, target[0]! * k);
    px[i + 1] = Math.min(255, target[1]! * k);
    px[i + 2] = Math.min(255, target[2]! * k);
  }
  ctx.putImageData(data, x, y);

  const out = tex.clone();
  out.source = new THREE.TextureSource(canvas);
  out.needsUpdate = true;
  return out;
}

/** The colour a car starts in when the player hasn't picked one. */
export function defaultPaint(stats: VehicleStats): string {
  return stats.colors?.[0]?.hex ?? stats.model.paint ?? '#ff5a00';
}

/** Loads (or builds) a vehicle's model with its materials and paint applied, unscaled. */
export async function buildCarModel(stats: VehicleStats, assets: Assets, paintHex?: string): Promise<THREE.Group> {
  const hex = paintHex ?? defaultPaint(stats);
  if (stats.model.url.startsWith('procedural:')) {
    return buildProcedural({ ...stats, model: { ...stats.model, paint: hex } });
  }
  const model = await assets.model(stats.model.url);
  const region = stats.model.paintRegion;
  applyCarPaint(model, stats.model.wheelNodes, region ? { hex, region } : undefined);
  return model;
}
