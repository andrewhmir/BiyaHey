import { describe, expect, it } from 'vitest';
import type { RouteSketchResponse } from '@biyahey/shared';
import { buildApp } from '../src/app.js';
import { MAX_SKETCH_POINTS } from '../src/routes/route-sketch.js';

/**
 * `POST /route-sketch` is the /contribute map preview: each consecutive
 * waypoint pair is routed directly on the street graph (driving first, walking
 * as fallback) and joined into one path. It is display-only, so a pair the
 * router cannot trace degrades to a straight joint instead of failing the
 * wizard; these tests pin that contract and the request shape the BFF sends.
 */

/** One polyline vertex, `[lat, lon]`. */
type Vertex = [number, number];

/** Encode signed polyline values the way MOTIS does (precision 6 by default). */
function encodePolyline(points: readonly Vertex[], precision = 6): string {
  const factor = 10 ** precision;
  let lastLat = 0;
  let lastLon = 0;
  let encoded = '';
  for (const [lat, lon] of points) {
    const latE6 = Math.round(lat * factor);
    const lonE6 = Math.round(lon * factor);
    for (const delta of [latE6 - lastLat, lonE6 - lastLon]) {
      let value = delta < 0 ? ~(delta << 1) : delta << 1;
      while (value >= 0x20) {
        encoded += String.fromCharCode((0x20 | (value & 0x1f)) + 63);
        value >>= 5;
      }
      encoded += String.fromCharCode(value + 63);
    }
    lastLat = latE6;
    lastLon = lonE6;
  }
  return encoded;
}

/** A direct-only MOTIS response with one leg of the given mode. */
function directPayload(mode: string, points: readonly Vertex[]): unknown {
  return {
    direct: [
      {
        legs: [{ mode, legGeometry: { points: encodePolyline(points), precision: 6 } }],
      },
    ],
  };
}

const A = { lat: 14.619, lon: 121.053 };
const B = { lat: 14.627, lon: 121.064 };
const C = { lat: 14.631, lon: 121.072 };

const AB_DRIVE: Vertex[] = [
  [14.619, 121.053],
  [14.621, 121.056],
  [14.627, 121.064],
];
const BC_DRIVE: Vertex[] = [
  [14.627, 121.064],
  [14.629, 121.068],
  [14.631, 121.072],
];
const AB_WALK: Vertex[] = [
  [14.619, 121.053],
  [14.623, 121.062],
  [14.627, 121.064],
];

interface SketchResponseBody extends RouteSketchResponse {
  error?: { code: string; message: string };
}

async function postSketch(
  app: ReturnType<typeof buildApp>,
  payload: Record<string, unknown>,
): Promise<{ statusCode: number; body: SketchResponseBody }> {
  const res = await app.inject({ method: 'POST', url: '/route-sketch', payload });
  return { statusCode: res.statusCode, body: res.json() as SketchResponseBody };
}

/** The decoded path as plain lat/lon objects, for readable assertions. */
function pointsOf(body: SketchResponseBody): Array<{ lat: number; lon: number }> {
  return body.path;
}

describe('POST /route-sketch', () => {
  it('routes every consecutive pair on the driving graph and joins them', async () => {
    const urls: string[] = [];
    const app = buildApp({
      motisFetch: async (url) => {
        urls.push(url);
        const params = new URL(url).searchParams;
        // No transit: the sketch is a street path, not an itinerary.
        expect(params.get('transitModes')).toBe('');
        expect(params.get('directModes')).toBe('CAR');
        expect(params.get('maxDirectTime')).not.toBeNull();
        return params.get('fromPlace')?.startsWith('14.619')
          ? directPayload('CAR', AB_DRIVE)
          : directPayload('CAR', BC_DRIVE);
      },
    });

    const res = await postSketch(app, { points: [A, B, C] });

    expect(res.statusCode).toBe(200);
    // One request per pair, both on the driving graph; the shared waypoint B
    // is not duplicated in the joined path.
    expect(urls).toHaveLength(2);
    const expected = [...AB_DRIVE, ...BC_DRIVE.slice(1)].map(([lat, lon]) => ({ lat, lon }));
    expect(pointsOf(res.body)).toEqual(expected);
  });

  it('falls back to the walking graph when the driving graph has no path', async () => {
    const modes: string[] = [];
    const app = buildApp({
      motisFetch: async (url) => {
        const mode = new URL(url).searchParams.get('directModes') ?? '';
        modes.push(mode);
        return mode === 'CAR' ? { direct: [] } : directPayload('WALK', AB_WALK);
      },
    });

    const res = await postSketch(app, { points: [A, B] });

    expect(res.statusCode).toBe(200);
    expect(modes).toEqual(['CAR', 'WALK']);
    expect(pointsOf(res.body)).toEqual(AB_WALK.map(([lat, lon]) => ({ lat, lon })));
  });

  it('refuses geometry whose leg mode is not the requested mode', async () => {
    // The driving request answers with a walking leg: that shape must not be
    // accepted as the car path. The walking request answers with its own shape.
    const app = buildApp({
      motisFetch: async (url) => {
        const mode = new URL(url).searchParams.get('directModes');
        return mode === 'CAR'
          ? directPayload('WALK', AB_DRIVE)
          : directPayload('WALK', AB_WALK);
      },
    });

    const res = await postSketch(app, { points: [A, B] });

    expect(pointsOf(res.body)).toEqual(AB_WALK.map(([lat, lon]) => ({ lat, lon })));
  });

  it('joins a pair the router cannot trace with the straight pair', async () => {
    const empty = buildApp({ motisFetch: async () => ({}) });
    const emptyRes = await postSketch(empty, { points: [A, B] });
    expect(emptyRes.statusCode).toBe(200);
    expect(pointsOf(emptyRes.body)).toEqual([
      { lat: A.lat, lon: A.lon },
      { lat: B.lat, lon: B.lon },
    ]);

    const down = buildApp({
      motisFetch: async () => {
        throw new Error('router down');
      },
    });
    const downRes = await postSketch(down, { points: [A, B] });
    expect(downRes.statusCode).toBe(200);
    expect(pointsOf(downRes.body)).toEqual([
      { lat: A.lat, lon: A.lon },
      { lat: B.lat, lon: B.lon },
    ]);
  });

  it('accepts the full 20-waypoint list and rejects a 21st', async () => {
    const app = buildApp({ motisFetch: async () => ({}) });
    const points = Array.from({ length: MAX_SKETCH_POINTS }, (_unused, index) => ({
      lat: 14.6 + index * 0.001,
      lon: 121.05 + index * 0.001,
    }));

    const full = await postSketch(app, { points });
    expect(full.statusCode).toBe(200);
    expect(full.body.path).toHaveLength(MAX_SKETCH_POINTS);

    const tooMany = await postSketch(app, {
      points: [...points, { lat: 14.7, lon: 121.1 }],
    });
    expect(tooMany.statusCode).toBe(400);
    expect(tooMany.body.error?.code).toBe('INVALID_BODY');
  });

  it('rejects a body with fewer than two waypoints or out-of-range coordinates', async () => {
    const app = buildApp({ motisFetch: async () => ({}) });

    const single = await postSketch(app, { points: [A] });
    expect(single.statusCode).toBe(400);
    expect(single.body.error?.code).toBe('INVALID_BODY');

    const badLat = await postSketch(app, { points: [A, { lat: 91, lon: 121 }] });
    expect(badLat.statusCode).toBe(400);
    expect(badLat.body.error?.code).toBe('INVALID_BODY');

    const missing = await postSketch(app, {});
    expect(missing.statusCode).toBe(400);
    expect(missing.body.error?.code).toBe('INVALID_BODY');
  });
});
