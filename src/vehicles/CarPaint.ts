import * as THREE from 'three';

/**
 * Upgrades the model's body material to clearcoat car paint while keeping its
 * texture (windows, lights and trim live in the same palette texture).
 * Wheels keep a rough rubber look.
 */
export function applyCarPaint(model: THREE.Object3D, wheelNodes: readonly string[]): void {
  const wheelSet = new Set(wheelNodes);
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
    mesh.material = new THREE.MeshPhysicalMaterial({
      map: src.map,
      metalness: 0.05,
      roughness: 0.42,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      envMapIntensity: 0.85,
    });
  });
}
