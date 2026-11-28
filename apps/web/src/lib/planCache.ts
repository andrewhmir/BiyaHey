/**
 * In-memory handoff from the plan request to the trip screens.
 *
 * `Results` caches every itinerary of one `POST /plan` response; opening an
 * option on `/trip/:id` (and `/trip/:id/live`) resolves from here instead of
 * refetching, while a reload falls back to the saved or recent snapshot. The
 * cache is memory-only, and one plan response replaces it wholesale.
 */
import type { DataSource, ItineraryDto, PlanResponse } from '@biyahey/shared';

/** A plan lives in memory only: a reload falls back to the saved snapshot. */
export interface CachedTrip {
  itinerary: ItineraryDto;
  sources: DataSource[];
}

const cache = new Map<string, CachedTrip>();

/** Replace the cache with one plan response; every itinerary shares its provenance rows. */
export function rememberPlan(response: PlanResponse): void {
  cache.clear();
  for (const itinerary of response.itineraries) {
    cache.set(itinerary.id, { itinerary, sources: response.sources });
  }
}

/** The itinerary cached for `id`; `undefined` before a plan loads or after another plan replaces it. */
export function cachedTrip(id: string): CachedTrip | undefined {
  return cache.get(id);
}

/** Forget every cached itinerary. */
export function clearPlanCache(): void {
  cache.clear();
}
