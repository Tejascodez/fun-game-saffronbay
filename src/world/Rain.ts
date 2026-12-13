import * as THREE from 'three';

/** Falling rain streaks in a box that follows the camera (wet races). */
export class Rain {
  readonly object: THREE.LineSegments;
  private pos: Float32Array;
  private readonly count: number;
  private readonly box = { x: 70, y: 34, z: 70 };

  constructor(count = 2400) {
    this.count = count;
    this.pos = new Float32Array(count * 6);
    for (let i = 0; i < count; i++) this.seed(i, Math.random() * this.box.y);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.LineBasicMaterial({ color: 0xc8d4e2, transparent: true, opacity: 0.32, depthWrite: false });
    this.object = new THREE.LineSegments(geo, mat);
    this.object.frustumCulled = false;
  }

  private seed(i: number, y: number): void {
    const o = i * 6;
    const x = (Math.random() - 0.5) * this.box.x, z = (Math.random() - 0.5) * this.box.z;
    this.pos[o] = x; this.pos[o + 1] = y; this.pos[o + 2] = z;
    this.pos[o + 3] = x + 0.08; this.pos[o + 4] = y - 0.9; this.pos[o + 5] = z + 0.05;
  }

  update(dt: number, camera: THREE.Vector3): void {
    this.object.position.set(camera.x, camera.y - this.box.y / 2, camera.z);
    const fall = 26 * dt;
    for (let i = 0; i < this.count; i++) {
      const o = i * 6;
      this.pos[o + 1]! -= fall;
      this.pos[o + 4]! -= fall;
      if (this.pos[o + 4]! < 0) this.seed(i, this.box.y);
    }
    (this.object.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }
}
