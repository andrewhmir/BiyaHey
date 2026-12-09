/**
 * Pure geometry for the /contribute sketch mode: the dashed line joining the
 * ordered stops. Kept out of `MapCanvas` so the geometry can be unit-tested
 * without a DOM or a map instance.
 */
import type { Feature, LineString } from 'geojson';

/** One point on the sketch, in the order the rider added it. */
export interface SketchPoint {
  lat: number;
  lon: number;
}

/** Dashed sketch line through the points, or null when fewer than two. */
export function sketchLine(points: readonly SketchPoint[] | null): Feature<LineString> | null {
  if (points === null || points.length < 2) return null;
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'LineString',
      coordinates: points.map(({ lat, lon }): [number, number] => [lon, lat]),
    },
  };
}
