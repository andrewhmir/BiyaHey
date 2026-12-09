import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { PlanPlaceInput, RouteSketchRequest, RouteSketchResponse } from '@biyahey/shared';
import { haversineM } from '../domain/geo.js';
import { InvalidBodyError } from '../errors.js';
import { mapDirectGeometry } from '../routing/direct-geometry.js';
import { createMotisClient, type MotisClient } from '../routing/motis-client.js';
import { walkRouteMaxDirectTime } from '../routing/walk-fallback.js';

/**
 * `POST /route-sketch` — the street path behind a /contribute route draft.
 *
 * The wizard collects an ordered stop list; this endpoint answers the shape the
 * map should draw between consecutive placed stops. It is display-only: the
 * community submission stays names-only, and the PWA labels the line as a
 * sketch rather than an official alignment.
 *
 * One MOTIS direct request is made per waypoint pair, first on the driving
 * graph (a contributed route is a road-vehicle route) and then on the walking
 * graph when the car graph has no connection (a stop inside a pedestrian zone
 * is common in Metro Manila). A pair the router cannot trace at all is joined
 * by its two waypoints, so the response is always a connected path and the map
 * never shows a broken sketch. A downed router therefore degrades to the
 * straight-line sketch instead of failing the wizard; that is deliberate for
 * this decorative endpoint (`/plan` and `/search` own the real error paths).
 */

/** The wizard's stop list is capped at 20 stops, so a sketch has at most 20 waypoints. */
export const MAX_SKETCH_POINTS = 20;

/** Two waypoints are the minimum that defines a line. */
export const MIN_SKETCH_POINTS = 2;

/**
 * Implied car speed used only to SIZE the driving request, in m/s (~25 km/h of
 * mixed Metro Manila traffic). It is deliberately slower than the router's own
 * profile so the search budget always covers a real path.
 */
const CAR_ROUTING_SPEED_MPS = 6.9;

/** Multiplier over the haversine-implied car time for the request budget. */
const CAR_ROUTING_SAFETY_FACTOR = 2.5;

/** Fifteen minutes keeps a short-pair request useful without a tiny budget. */
const MIN_CAR_MAX_DIRECT_TIME_SECONDS = 900;

/** Two hours: beyond that a pair is not a realistic single-street sketch. */
const MAX_CAR_MAX_DIRECT_TIME_SECONDS = 7_200;

const latitude = z
  .number()
  .refine(Number.isFinite, { message: 'must be a finite number' })
  .refine((value) => value >= -90 && value <= 90, { message: 'must be between -90 and 90' });

const longitude = z
  .number()
  .refine(Number.isFinite, { message: 'must be a finite number' })
  .refine((value) => value >= -180 && value <= 180, { message: 'must be between -180 and 180' });

const placeSchema = z.object({ lat: latitude, lon: longitude });

const requestSchema = z.object({
  points: z.array(placeSchema).min(MIN_SKETCH_POINTS).max(MAX_SKETCH_POINTS),
});

/**
 * Validate a `POST /route-sketch` body.
 *
 * @throws InvalidBodyError with a field-level detail list; the centralized
 *   error handler turns it into 400 INVALID_BODY.
 */
export function parseRouteSketchRequest(body: unknown): RouteSketchRequest {
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`)
      .join('; ');
    throw new InvalidBodyError(`Invalid request body: ${detail}`);
  }
  return parsed.data;
}

/**
 * Budget for the driving request, in SECONDS, from the straight-line distance.
 *
 * MOTIS caps the search by time, so a too-small budget silently returns no
 * path; a too-large one costs search work. The straight-line time at a slow
 * city speed with a safety factor, clamped at both ends, covers a road path
 * without asking the router to search a continent.
 */
function carRouteMaxDirectTime(origin: PlanPlaceInput, destination: PlanPlaceInput): number {
  const distanceM = haversineM([origin.lat, origin.lon], [destination.lat, destination.lon]);
  const impliedSeconds = (distanceM / CAR_ROUTING_SPEED_MPS) * CAR_ROUTING_SAFETY_FACTOR;
  return Math.min(
    MAX_CAR_MAX_DIRECT_TIME_SECONDS,
    Math.max(MIN_CAR_MAX_DIRECT_TIME_SECONDS, Math.ceil(impliedSeconds)),
  );
}

/** One direct-mode attempt; `undefined` when the router has no usable path. */
async function tryDirectRoute(
  client: MotisClient,
  origin: PlanPlaceInput,
  destination: PlanPlaceInput,
  time: string,
  mode: 'CAR' | 'WALK',
  maxDirectTime: number,
): Promise<PlanPlaceInput[] | undefined> {
  try {
    const payload = await client.directRoute({
      origin,
      destination,
      time,
      mode,
      maxDirectTime,
    });
    const geometry = mapDirectGeometry(payload, mode);
    return geometry?.map(([lat, lon]) => ({ lat, lon }));
  } catch {
    // A transport failure or a rejected query: the caller tries the next mode,
    // then falls back to the straight pair. Never fail the whole sketch on one
    // waypoint pair.
    return undefined;
  }
}

/** The street path between two waypoints, or the straight pair as last resort. */
async function routeSegment(
  client: MotisClient,
  origin: PlanPlaceInput,
  destination: PlanPlaceInput,
  time: string,
): Promise<PlanPlaceInput[]> {
  const carPath = await tryDirectRoute(
    client,
    origin,
    destination,
    time,
    'CAR',
    carRouteMaxDirectTime(origin, destination),
  );
  if (carPath !== undefined) {
    return carPath;
  }
  // The walking budget uses the verified walk-fallback sizing (seconds, capped
  // below the router's six-hour ceiling); undefined means the pair is too far
  // for a walking route, so the straight pair is the honest answer.
  const walkBudget = walkRouteMaxDirectTime(origin, destination);
  if (walkBudget !== undefined) {
    const walkPath = await tryDirectRoute(
      client,
      origin,
      destination,
      time,
      'WALK',
      walkBudget,
    );
    if (walkPath !== undefined) {
      return walkPath;
    }
  }
  return [origin, destination];
}

/** Join the per-pair paths, dropping the duplicated waypoint between them. */
function joinSegments(segments: readonly PlanPlaceInput[][]): PlanPlaceInput[] {
  const path: PlanPlaceInput[] = [];
  for (const segment of segments) {
    for (const point of segment) {
      const last = path[path.length - 1];
      if (last !== undefined && last.lat === point.lat && last.lon === point.lon) {
        continue;
      }
      path.push(point);
    }
  }
  return path;
}

/** Register `POST /route-sketch` (see the module doc for the degradation rule). */
export function registerRouteSketchRoutes(app: FastifyInstance): void {
  const client = createMotisClient({ fetch: app.motisFetch });

  app.post('/route-sketch', async (request): Promise<RouteSketchResponse> => {
    const { points } = parseRouteSketchRequest(request.body);
    // Direct routing is time-independent on this graph, but the parameter is
    // required; one timestamp keeps every pair in the same request consistent.
    const time = new Date().toISOString();
    const segments = await Promise.all(
      points
        .slice(1)
        .map((destination, index) => routeSegment(client, points[index]!, destination, time)),
    );
    return { path: joinSegments(segments) };
  });
}
