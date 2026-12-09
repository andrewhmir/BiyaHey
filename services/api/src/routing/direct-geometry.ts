/**
 * Direct street geometry for the /contribute route sketch.
 *
 * The BFF asks MOTIS for one direct path per consecutive waypoint pair (the
 * verified `transitModes=` + `directModes=CAR|WALK` query, see
 * `MotisClient.directRoute`) and the PWA draws the answer. This module only
 * extracts and validates that geometry; it never invents time or distance, and
 * it never promotes a transit shape into a street path.
 */
import { decodePolyline } from '@biyahey/shared';

/** MOTIS's pinned build reports `precision: 6`; the algorithm default is 5. */
const DEFAULT_POLYLINE_PRECISION = 5;

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

function asArray(value: unknown): unknown[] | undefined {
  return Array.isArray(value) ? value : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Decode the routed path from one direct-only MOTIS response.
 *
 * The shape is `direct[0].legs[0].legGeometry` (the same F1 payload the walk
 * fallback reads). A missing/malformed geometry, a non-finite vertex, or a leg
 * whose reported mode is not the requested one returns `undefined`, which sends
 * the caller to the next mode or the straight-line fallback instead of drawing
 * something that is not a path for that mode.
 */
export function mapDirectGeometry(
  payload: unknown,
  expectedMode: 'CAR' | 'WALK',
): Array<[number, number]> | undefined {
  const record = asRecord(payload);
  if (record === undefined) {
    return undefined;
  }
  const direct = asArray(record.direct);
  if (direct === undefined || direct.length === 0) {
    return undefined;
  }
  const itinerary = asRecord(direct[0]);
  if (itinerary === undefined) {
    return undefined;
  }
  const legs = asArray(itinerary.legs);
  if (legs === undefined || legs.length === 0) {
    return undefined;
  }
  const leg = asRecord(legs[0]);
  if (leg === undefined) {
    return undefined;
  }
  const mode = asString(leg.mode)?.toUpperCase();
  if (mode !== undefined && mode !== expectedMode) {
    return undefined;
  }

  const geometry = asRecord(leg.legGeometry);
  if (geometry === undefined) {
    return undefined;
  }
  const points = asString(geometry.points);
  if (points === undefined) {
    return undefined;
  }
  const reportedPrecision = asNumber(geometry.precision);
  const precision =
    reportedPrecision !== undefined &&
    Number.isInteger(reportedPrecision) &&
    reportedPrecision >= 0 &&
    reportedPrecision <= 9
      ? reportedPrecision
      : DEFAULT_POLYLINE_PRECISION;
  const decoded = decodePolyline(points, precision);
  if (decoded.length < 2) {
    return undefined;
  }
  if (
    !decoded.every(
      ([lat, lon]) =>
        Number.isFinite(lat) &&
        Number.isFinite(lon) &&
        lat >= -90 &&
        lat <= 90 &&
        lon >= -180 &&
        lon <= 180,
    )
  ) {
    return undefined;
  }
  return decoded;
}
