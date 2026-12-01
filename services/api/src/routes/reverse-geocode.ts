import type { FastifyInstance } from 'fastify';
import type { PinnedPlaceDto } from '@biyahey/shared';
import { InvalidBodyError } from '../errors.js';
import { createMotisClient } from '../routing/motis-client.js';

/**
 * `GET /reverse-geocode?lat=&lon=` — the human label for a point pinned on the
 * /contribute map.
 *
 * The rider drops a reticle on the map and the wizard needs a starting name for
 * the terminal; MOTIS answers the nearest named feature and the area containing
 * it. This is a suggestion the rider edits, never an OSM identity, so a router
 * failure or an empty result degrades to null labels and the field stays
 * editable. A 5xx would break the pin for a purely cosmetic lookup, which is why
 * every upstream failure is a 200 with nulls.
 *
 * The answer depends only on the coordinates, so a one-minute public cache is
 * safe while the rider drags the reticle; the PWA rounds the query to six
 * decimals, so a still camera reuses the same entry.
 */

/** The response is a pure function of the query string, so cache it briefly. */
export const REVERSE_GEOCODE_CACHE_CONTROL = 'public, max-age=60';

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

/**
 * Read one required coordinate query parameter.
 *
 * The BFF validates before calling MOTIS: the upstream rejects a malformed
 * `place` with a 400, and answering it here keeps the standard error envelope
 * instead of misreporting our own bad query as an upstream failure.
 *
 * @throws InvalidBodyError; the centralized handler turns it into 400
 *   INVALID_BODY.
 */
function readCoordinate(value: unknown, name: 'lat' | 'lon', limit: number): number {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new InvalidBodyError(`Invalid query parameter ${name}: expected a number`);
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < -limit || parsed > limit) {
    throw new InvalidBodyError(
      `Invalid query parameter ${name}: "${value}" is not a number in [-${limit}, ${limit}]`,
    );
  }
  return parsed;
}

/**
 * Register `GET /reverse-geocode` (see the module doc for the null fallback).
 *
 * The response echoes the requested coordinates, not the feature's: the PWA
 * keeps the pin where the rider placed it, and the named feature is only the
 * label suggestion.
 */
export function registerReverseGeocodeRoutes(app: FastifyInstance): void {
  const client = createMotisClient({ fetch: app.motisFetch });

  app.get('/reverse-geocode', async (request, reply): Promise<PinnedPlaceDto> => {
    const query = asRecord(request.query);
    const lat = readCoordinate(query?.lat, 'lat', 90);
    const lon = readCoordinate(query?.lon, 'lon', 180);
    reply.header('cache-control', REVERSE_GEOCODE_CACHE_CONTROL);
    try {
      const { name, locality } = await client.reverseGeocode({ lat, lon });
      return { lat, lon, name, locality };
    } catch {
      return { lat, lon, name: null, locality: null };
    }
  });
}
