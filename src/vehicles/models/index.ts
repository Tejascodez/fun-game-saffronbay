import type * as THREE from 'three';
import type { VehicleStats } from '../VehicleStats';
import { type BikeStyle, buildMotorbike } from './Motorbike';
import { buildRaceBike } from './RaceBike';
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
    case 'bike-sport':
    case 'bike-adventure':
    case 'bike-rally':
      return buildMotorbike({
        style: name.slice('bike-'.length) as BikeStyle,
        paint: stats.model.paint ?? '#d5172b',
        wheelRadius: stats.wheels.radius,
        frontZ: stats.wheels.frontZ,
        rearZ: stats.wheels.rearZ,
      });
    case 'bike-gp':
      return buildRaceBike({
        paint: stats.model.paint ?? '#1a2e9c',
        wheelRadius: stats.wheels.radius,
        frontZ: stats.wheels.frontZ,
        rearZ: stats.wheels.rearZ,
      });
    default:
      throw new Error(`Unknown procedural model "${name}" for ${stats.id}`);
  }
}
