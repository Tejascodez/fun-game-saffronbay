import type * as THREE from 'three';
import type { VehicleStats } from '../VehicleStats';
import { buildWedgeSupercar } from './WedgeSupercar';

/** Builds a code-generated vehicle model named by `procedural:<name>` in vehicles.json. */
export function buildProcedural(stats: VehicleStats): THREE.Group {
  const name = stats.model.url.slice('procedural:'.length);
  switch (name) {
    case 'wedge':
      return buildWedgeSupercar({
        paint: stats.model.paint ?? '#ff5a00',
        wheelRadius: stats.wheels.radius,
        halfTrack: stats.wheels.halfTrack,
        frontZ: stats.wheels.frontZ,
        rearZ: stats.wheels.rearZ,
      });
    default:
      throw new Error(`Unknown procedural model "${name}" for ${stats.id}`);
  }
}
