/** Flat 2-D description of the world used by the minimap and full map. Units are metres (x, z). */
export interface MapData {
  halfSize: number;
  roads: { points: [number, number][]; width: number; closed: boolean; curb?: number }[];
  areas: { x: number; z: number; w: number; h: number; kind: 'asphalt' | 'ramp' }[];
  markers: { x: number; z: number; label: string; color: string }[];
  /** Rotated shapes such as grandstands. */
  polys: { points: [number, number][]; kind: 'stand' }[];
}

/**
 * Map image coordinates. +Z is "north" (up) and the map is mirrored on X so that the
 * car's left (+X) appears on screen-left when facing north.
 */
export function worldToMap(x: number, z: number, halfSize: number, sizePx: number): [number, number] {
  const k = sizePx / (2 * halfSize);
  return [(halfSize - x) * k, (halfSize - z) * k];
}

/** Screen offset of the north marker on a heading-up minimap (unit circle, y down). */
export function northMarker(yaw: number): [number, number] {
  return [Math.sin(yaw), -Math.cos(yaw)];
}
