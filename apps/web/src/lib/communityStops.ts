/**
 * The `/contribute` stop sketch: the rider's ordered stop picks, the pure
 * transformations the wizard applies to them, and the mapping from a draft
 * validation error to the wizard step that owns it.
 *
 * Coordinates are display-only. Nothing here feeds the submission payload:
 * `lib/community.ts` writes only stop *names* into the registry row, because
 * `data/community/route-submissions.yaml` has no coordinate fields and a route
 * must resolve its landmarks to OSM stops rather than invent a location.
 */
import type { SearchResultDto } from '@biyahey/shared';
import type { MapEndpoint } from '../map/store';
import {
  validateCommunityDraft,
  type CommunityDraft,
  type CommunityDraftError,
} from './community';

/** A rider will not list more than this many stops on one route. */
export const MAX_COMMUNITY_STOPS = 20;

/** One stop in the rider's ordered route sketch. */
export interface DraftStop {
  /** Search stop id; empty for a typed name the map could not place. */
  id: string;
  /** Exact name submitted as a `stop_landmarks` entry (trimmed). */
  name: string;
  /** Display label from search (name + locality), or the name for a typed stop. */
  label: string;
  /** Search coordinates; `null` for a typed name (drawn without a pin). */
  lat: number | null;
  lon: number | null;
}

/** The wizard's three steps, in order. */
export type ContributeStep = 'sketch' | 'details' | 'send';

/** The step order, for gating and for picking the earliest invalid step. */
export const CONTRIBUTE_STEPS: readonly ContributeStep[] = ['sketch', 'details', 'send'];

const STEP_ORDER: Record<ContributeStep, number> = { sketch: 0, details: 1, send: 2 };

/** Folded stop name, for duplicate detection only; the submitted name is never changed. */
function foldName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Turn a typeahead stop hit into a sketch stop. */
export function stopFromSearch(result: SearchResultDto): DraftStop {
  const label = result.label.trim();
  return {
    id: result.id,
    name: result.name.trim(),
    label: label.length > 0 ? label : result.name.trim(),
    lat: result.lat,
    lon: result.lon,
  };
}

/**
 * Turn a typed name into a stop with no coordinates.
 *
 * This is the honest fallback for a terminal the stop search cannot return: the
 * name still travels in `stop_landmarks`, but the sketch has no pin for it, so
 * the rider can see that it was not placed on the map.
 */
export function stopFromName(name: string): DraftStop | null {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  if (trimmed.length === 0) return null;
  return { id: '', name: trimmed, label: trimmed, lat: null, lon: null };
}

/**
 * Append a stop unless it is already in the list (by stop id or by name) or the
 * list is full. `added` lets the screen announce a deduplicated tap honestly.
 */
export function addStop(
  stops: readonly DraftStop[],
  stop: DraftStop,
): { stops: DraftStop[]; added: boolean } {
  if (stops.length >= MAX_COMMUNITY_STOPS) return { stops: [...stops], added: false };
  const folded = foldName(stop.name);
  // Two different OSM stops may share a name (e.g. two "Cubao" stops). Only an
  // identical stop id, or a typed name matching a placed stop, is a duplicate.
  const duplicate = stops.some((entry) => {
    if (stop.id.length > 0 && entry.id === stop.id) return true;
    const oneUnplaced = stop.id === '' || entry.id === '';
    return oneUnplaced && foldName(entry.name) === folded;
  });
  return duplicate ? { stops: [...stops], added: false } : { stops: [...stops, stop], added: true };
}

/** Remove the stop at `index`; an out-of-range index leaves the list untouched. */
export function removeStop(stops: readonly DraftStop[], index: number): DraftStop[] {
  if (!Number.isInteger(index) || index < 0 || index >= stops.length) return stops as DraftStop[];
  return stops.filter((_stop, current) => current !== index);
}

/** Move the stop at `index` by `delta` (−1 up, +1 down), clamped at the edges. */
export function moveStop(stops: readonly DraftStop[], index: number, delta: -1 | 1): DraftStop[] {
  const target = index + delta;
  if (!Number.isInteger(index) || index < 0 || index >= stops.length || target < 0 || target >= stops.length) {
    return stops as DraftStop[];
  }
  const next = [...stops];
  const moved = next[index]!;
  next[index] = next[target]!;
  next[target] = moved;
  return next;
}

/** The stop names in travel order — exactly what `stop_landmarks` receives. */
export function stopsToLandmarks(stops: readonly DraftStop[]): string[] {
  return stops.map((stop) => stop.name);
}

/** The first and last stop names, or `null` until the route has two stops. */
export function endpointsFromStops(stops: readonly DraftStop[]): [string, string] | null {
  const first = stops[0]?.name;
  const last = stops[stops.length - 1]?.name;
  if (first === undefined || last === undefined || stops.length < 2) return null;
  return [first, last];
}

/** True when the current endpoint fields still hold the auto-filled values. */
export function sameEndpoints(a: [string, string], b: [string, string] | null): boolean {
  if (b === null) return false;
  return a[0].trim() === b[0].trim() && a[1].trim() === b[1].trim();
}

/**
 * The endpoint fields after a stop-list change.
 *
 * The auto-fill follows the first/last stop only while the fields still hold
 * the value this function last wrote (`previousAuto`), or are both blank before
 * the first fill. Once the rider edits either endpoint, that text is preserved
 * and `follows` is `false` so the caller stops tracking it.
 */
export function endpointAutofill(
  current: [string, string],
  previousAuto: [string, string] | null,
  stops: readonly DraftStop[],
): { endpoints: [string, string]; follows: boolean; auto: [string, string] | null } {
  const follows =
    previousAuto === null
      ? current[0].trim() === '' && current[1].trim() === ''
      : sameEndpoints(current, previousAuto);
  if (!follows) return { endpoints: current, follows: false, auto: previousAuto };
  const nextAuto = endpointsFromStops(stops);
  return { endpoints: nextAuto ?? ['', ''], follows: true, auto: nextAuto };
}

/**
 * The placed stops as ordered map pins: first is the origin, last the
 * destination, the ones between are plain stops. Typed, unplaced stops are
 * skipped, so no pin claims a location the rider never gave.
 */
export function sketchEndpoints(stops: readonly DraftStop[]): MapEndpoint[] {
  const endpoints: MapEndpoint[] = [];
  stops.forEach((stop, index) => {
    if (stop.lat === null || stop.lon === null) return;
    const kind = index === 0 ? 'origin' : index === stops.length - 1 ? 'destination' : 'stop';
    endpoints.push({ lat: stop.lat, lon: stop.lon, label: stop.name, kind, number: index + 1 });
  });
  return endpoints;
}

/** Which wizard step owns a draft validation error. */
export function fieldStep(field: string): ContributeStep {
  if (field === 'stopLandmarks') return 'sketch';
  if (field === 'contributor' || field === 'evidenceUrl' || field === 'licenceAccepted') {
    return 'send';
  }
  return 'details';
}

/** The full-draft errors that belong to one step. */
export function stepErrors(draft: CommunityDraft, step: ContributeStep): CommunityDraftError[] {
  return validateCommunityDraft(draft).filter((error) => fieldStep(error.field) === step);
}

/** True when the step has no errors of its own. */
export function isStepClean(draft: CommunityDraft, step: ContributeStep): boolean {
  return stepErrors(draft, step).length === 0;
}

/** The earliest step with an error, for a submit that must jump back; `null` when valid. */
export function firstInvalidStep(draft: CommunityDraft): ContributeStep | null {
  const steps = validateCommunityDraft(draft).map((error) => fieldStep(error.field));
  if (steps.length === 0) return null;
  return steps.reduce((earliest, step) => (STEP_ORDER[step] < STEP_ORDER[earliest] ? step : earliest));
}

/** True when every step before `target` is clean (the target itself may be dirty). */
export function canOpenStep(draft: CommunityDraft, target: ContributeStep): boolean {
  const targetIndex = STEP_ORDER[target];
  return CONTRIBUTE_STEPS.slice(0, targetIndex).every((step) => isStepClean(draft, step));
}
