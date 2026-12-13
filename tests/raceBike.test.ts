import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildRaceBike } from '../src/vehicles/models/RaceBike';

const bike = buildRaceBike({ paint: '#1a2e9c', wheelRadius: 0.31, frontZ: 0.72, rearZ: -0.72 });

function triangles(o: THREE.Object3D): number {
  let n = 0;
  o.traverse((c) => {
    const g = (c as THREE.Mesh).geometry;
    if (g) n += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
  });
  return n;
}

describe('GP race bike model', () => {
  it('has the nodes Car drives', () => {
    for (const name of ['lean', 'wheel-front', 'wheel-rear', 'rider']) expect(bike.getObjectByName(name)).toBeTruthy();
    expect(bike.getObjectByName('wheel-front')!.userData.spin).toBeInstanceOf(THREE.Object3D);
    expect(typeof bike.getObjectByName('lean')!.userData.pose).toBe('function');
  });

  it('stays within a game-ready triangle budget', () => {
    expect(triangles(bike)).toBeLessThan(120_000);
  });

  it('hangs the rider off the inside and puts the inside knee near the ground at full lean', () => {
    const lean = bike.getObjectByName('lean')!;
    const rider = bike.getObjectByName('rider')!;
    for (const angle of [0.85, -0.85]) { // Car's BIKE_MAX_LEAN
      lean.rotation.z = -angle;
      (lean.userData.pose as (a: number) => void)(angle);
      bike.updateMatrixWorld(true);
      // Lowest rider point: the inside knee, at (not through) the tarmac.
      const box = new THREE.Box3().setFromObject(rider);
      expect(box.min.y).toBeGreaterThan(-0.03);
      expect(box.min.y).toBeLessThan(0.15);
      // Hips moved to the inside of the turn (+X = left).
      const centre = box.getCenter(new THREE.Vector3());
      expect(Math.sign(centre.x)).toBe(Math.sign(angle));
    }
  });
});
