/**
 * The map store: one external, mutable state object shared by the persistent
 * map and the screens, read through `useSyncExternalStore`.
 *
 * Screens call {@link mapActions} to describe what the map should show (home,
 * route options, one trip, a contribution sketch) and to report panel insets
 * and loading; `MapCanvas` renders it and writes interactions back. Camera
 * re-fits are nonce-based, so a state update cannot re-fit the map twice.
 */
import type { DataSource, ItineraryDto } from '@biyahey/shared';
import { useSyncExternalStore } from 'react';
import type { TripDraft } from '../lib/trip';
import type { SketchPoint } from './sketch';

/**
 * What the map is showing: nothing yet, a set of route options, one trip, or
 * the ordered stops of a /contribute route sketch.
 */
export type MapMode = 'home' | 'options' | 'detail' | 'sketch';

/** One map pin: where to place it, its label, and which role it plays. */
export interface MapEndpoint {
  lat: number;
  lon: number;
  label: string;
  kind: 'origin' | 'destination' | 'stop';
  /**
   * 1-based position of the stop in the /contribute sketch list. The map prints
   * this number on the pin, so an unplaced stop in between leaves a gap instead
   * of renumbering the pins against the list.
   */
  number?: number;
}

/**
 * One point in the middle of being placed with the map's reticle.
 *
 * The crosshair stays fixed while the map pans under it, which is the accurate
 * way to pick a spot on a phone: the target is never under the thumb. The
 * screen owns the reverse-geocode call and writes the label back; the store only
 * carries the current centre, the suggested label and the one-shot result the
 * screen consumes after a confirm.
 */
export interface PickState {
  /** True while the map is in reticle mode and the panel is out of the way. */
  active: boolean;
  /** Where the reticle points; null until the map has reported a centre. */
  center: { lat: number; lon: number } | null;
  /** The reverse-geocoded suggestion for `center`; null while unknown. */
  label: { name: string | null; locality: string | null } | null;
  /**
   * A confirmed pick, consumed by the screen and then cleared. `seq` is bumped on
   * every confirm so a second confirm of the same coordinates still registers.
   */
  result: {
    lat: number;
    lon: number;
    name: string | null;
    locality: string | null;
    seq: number;
  } | null;
}

/** The framing a fit request asks for: every alternative, the selected one, its active leg, or the sketch. */
export type FitKind = 'all' | 'selected' | 'active-leg' | 'sketch';

/** Everything the map and the panel coordinate through one snapshot. */
export interface MapState {
  mode: MapMode;
  itineraries: ItineraryDto[];
  selectedId: string | null;
  /** Emphasised leg in detail mode (live walkthrough / timeline focus). */
  activeLegIndex: number | null;
  endpoints: MapEndpoint[];
  /** Ordered pins of the /contribute sketch; null outside sketch mode. */
  sketch: MapEndpoint[] | null;
  /**
   * Street-following path for the sketch when the BFF routed the placed stops.
   * `null` draws the straight pin-to-pin connector: the pre-routing fallback,
   * and what a failed or still-in-flight sketch request shows.
   */
  sketchPath: SketchPoint[] | null;
  sources: DataSource[];
  userLocation: { lat: number; lon: number } | null;
  /** Bumped whenever the camera must re-fit; the map handles each nonce once. */
  fit: { kind: FitKind; nonce: number };
  /** Space the screen chrome occupies over the map, in CSS pixels. */
  inset: { bottom: number; left: number };
  /** Reticle picking, used by the /contribute flow to drop a point by hand. */
  pick: PickState;
  /** True while a plan request the map is drawing is in flight. */
  loading: boolean;
}

const EMPTY_PICK: PickState = { active: false, center: null, label: null, result: null };

const INITIAL: MapState = {
  mode: 'home',
  itineraries: [],
  selectedId: null,
  activeLegIndex: null,
  endpoints: [],
  sketch: null,
  sketchPath: null,
  sources: [],
  userLocation: null,
  fit: { kind: 'all', nonce: 0 },
  inset: { bottom: 0, left: 0 },
  pick: EMPTY_PICK,
  loading: false,
};

let state: MapState = INITIAL;
let fitNonce = 0;
const listeners = new Set<() => void>();

function set(patch: Partial<MapState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function refit(kind: FitKind): Partial<MapState> {
  fitNonce += 1;
  return { fit: { kind, nonce: fitNonce } };
}

/**
 * The endpoint pins for a draft: origin, then via stops in travel order, then
 * destination — the order the markers read — even when some are missing.
 */
export function endpointsFromDraft(draft: TripDraft): MapEndpoint[] {
  const endpoints: MapEndpoint[] = [];
  if (draft.from !== null) {
    endpoints.push({
      lat: draft.from.lat,
      lon: draft.from.lon,
      label: draft.fromName ?? '',
      kind: 'origin',
    });
  }
  for (const stop of draft.stops) {
    endpoints.push({ lat: stop.lat, lon: stop.lon, label: stop.name, kind: 'stop' });
  }
  if (draft.dest !== null) {
    endpoints.push({
      lat: draft.dest.lat,
      lon: draft.dest.lon,
      label: draft.destName ?? '',
      kind: 'destination',
    });
  }
  return endpoints;
}

/**
 * Every allowed mutation of the map state: screens dispatch, the canvas renders.
 * An action that does not apply to the current mode is a no-op and does not
 * notify subscribers.
 */
export const mapActions = {
  /** Home: no route drawn, no pins; clears any sketch. */
  reset(): void {
    set({ ...INITIAL, inset: state.inset, fit: state.fit });
  },

  /** Route options: every alternative drawn, the first one selected. */
  showOptions(options: {
    itineraries: ItineraryDto[];
    endpoints: MapEndpoint[];
    sources: DataSource[];
  }): void {
    set({
      ...refit('selected'),
      mode: 'options',
      itineraries: options.itineraries,
      selectedId: options.itineraries[0]?.id ?? null,
      activeLegIndex: null,
      endpoints: options.endpoints,
      sketch: null,
      sketchPath: null,
      sources: options.sources,
    });
  },

  /** Select one alternative in options mode; ignored in other modes. */
  selectItinerary(id: string): void {
    if (state.mode === 'options') {
      set({ selectedId: id, ...refit('selected') });
    }
  },

  /** One trip: whole route drawn, optionally one leg emphasised. */
  showDetail(options: {
    itinerary: ItineraryDto;
    sources: DataSource[];
    endpoints: MapEndpoint[];
    activeLegIndex?: number | null;
  }): void {
    const activeLegIndex = options.activeLegIndex ?? null;
    set({
      ...refit(activeLegIndex === null ? 'selected' : 'active-leg'),
      mode: 'detail',
      itineraries: [options.itinerary],
      selectedId: options.itinerary.id,
      activeLegIndex,
      endpoints: options.endpoints,
      sketch: null,
      sketchPath: null,
      sources: options.sources,
    });
  },

  /**
   * Draw an ordered route sketch: pins 1..n and a dashed line, refit to it.
   *
   * `path` is the street-following shape the BFF routed; omitted or null while
   * the request is in flight and after it fails, which keeps the pin-to-pin
   * straight line as the honest fallback.
   */
  showSketch(endpoints: MapEndpoint[], path: SketchPoint[] | null = null): void {
    set({
      ...refit('sketch'),
      mode: 'sketch',
      itineraries: [],
      selectedId: null,
      activeLegIndex: null,
      endpoints,
      sketch: endpoints,
      sketchPath: path,
    });
  },

  /**
   * Replace the sketch line with the routed street path, without touching the
   * camera: the path always lies inside the pins the map already framed.
   * Ignored outside sketch mode, so a late response cannot paint over another
   * screen.
   */
  setSketchPath(path: SketchPoint[] | null): void {
    if (state.mode !== 'sketch') return;
    set({ sketchPath: path });
  },

  /** Emphasise one leg in detail mode (`null` clears it); ignored in other modes. */
  focusLeg(index: number | null): void {
    if (state.mode !== 'detail') return;
    set({ activeLegIndex: index, ...refit(index === null ? 'selected' : 'active-leg') });
  },

  /** Place (or clear) the rider's "you are here" dot. */
  setUserLocation(location: { lat: number; lon: number } | null): void {
    set({ userLocation: location });
  },

  /** Replace the provenance rows carried with the current route. */
  setSources(sources: DataSource[]): void {
    set({ sources });
  },

  /** Record whether a plan request the map is drawing is in flight. */
  setLoading(loading: boolean): void {
    set({ loading });
  },

  /** Report the screen chrome's measured inset over the map; no-op when unchanged. */
  setInset(inset: Partial<MapState['inset']>): void {
    const next = { ...state.inset, ...inset };
    if (next.bottom === state.inset.bottom && next.left === state.inset.left) return;
    set({ inset: next });
  },

  /** Enter reticle mode at `center` (the screen passes the last known map centre). */
  beginPick(center: { lat: number; lon: number }): void {
    set({ pick: { active: true, center, label: null, result: state.pick.result } });
  },

  /** The map moved; keep the reticle position in step. Ignored outside reticle mode. */
  setPickCenter(center: { lat: number; lon: number }): void {
    if (!state.pick.active) return;
    const previous = state.pick.center;
    if (previous !== null && previous.lat === center.lat && previous.lon === center.lon) return;
    set({ pick: { ...state.pick, center, label: null } });
  },

  /** The screen's reverse-geocode answer for the current centre. */
  setPickLabel(label: { name: string | null; locality: string | null } | null): void {
    if (!state.pick.active) return;
    set({ pick: { ...state.pick, label } });
  },

  /** Leave reticle mode without placing anything. */
  cancelPick(): void {
    if (!state.pick.active) return;
    set({ pick: { ...state.pick, active: false, center: null, label: null } });
  },

  /** Confirm the current reticle position; the screen consumes `result` once. */
  confirmPick(): void {
    const pick = state.pick;
    if (!pick.active || pick.center === null) return;
    const previousSeq = pick.result?.seq ?? 0;
    set({
      pick: {
        active: false,
        center: null,
        label: null,
        result: {
          lat: pick.center.lat,
          lon: pick.center.lon,
          name: pick.label?.name ?? null,
          locality: pick.label?.locality ?? null,
          seq: previousSeq + 1,
        },
      },
    });
  },

  /** The screen used the result; drop it so it cannot be consumed twice. */
  clearPickResult(): void {
    if (state.pick.result === null) return;
    set({ pick: { ...state.pick, result: null } });
  },
} as const;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Subscribe a component to the map state; any mutation re-renders it. */
export function useMapState(): MapState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

/** The current snapshot outside React (event handlers and the canvas). */
export function getMapState(): MapState {
  return state;
}

/** True while the map has been asked for a plan it has not received yet. */
export function useMapLoading(): boolean {
  return useMapState().loading;
}
