/**
 * The `/contribute` route line: an explicit start, ordered intermediate stops
 * and an explicit end, plus the pure transformations the wizard applies to it
 * and the mapping from a draft validation error to the wizard step that owns
 * it.
 *
 * The line is deliberately not a positional list: a rider who places the
 * destination first must not have it silently become the origin, and a
 * half-built route must still know which terminal is missing. Coordinates are
 * display-only. Nothing here feeds the submission payload: `lib/community.ts`
 * writes only stop *names* into the registry row, because
 * `data/community/route-submissions.yaml` has no coordinate fields and a route
 * must resolve its landmarks to OSM stops rather than invent a location.
 */
import type { PinnedPlaceDto, SearchResultDto } from '@biyahey/shared';
import type { MapEndpoint } from '../map/store';
import {
  validateCommunityDraft,
  type CommunityDraft,
  type CommunityDraftError,
  type CommunityKind,
} from './community';

/** A rider will not list more than this many stops on one route. */
export const MAX_COMMUNITY_STOPS = 20;

/** One stop in the rider's route line. */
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

/** A position in the line, as the screen addresses it when it places or clears a stop. */
export type SlotRef = { kind: 'start' } | { kind: 'end' } | { kind: 'stop'; index: number };

/** The rider's route as travel order: origin, intermediate stops, destination. */
export interface RouteLine {
  start: DraftStop | null;
  stops: readonly DraftStop[];
  end: DraftStop | null;
}

/** A route with nothing placed yet; the shape the screen starts from. */
export const EMPTY_LINE: RouteLine = { start: null, stops: [], end: null };

/** Folded stop name, for duplicate detection only; the submitted name is never changed. */
function foldName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Turn a typeahead stop hit into a line stop. */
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
 * Turn a map pin into a named line stop.
 *
 * The pin is the rider's explicit "this point" tap, so it always has
 * coordinates; the name falls back to the coordinates rather than inventing a
 * landmark, which keeps the pin honest on the sketch.
 */
export function stopFromPin(pin: PinnedPlaceDto): DraftStop {
  const name = pin.name ?? `Pin ${pin.lat.toFixed(4)}, ${pin.lon.toFixed(4)}`;
  return {
    id: '',
    name,
    label: pin.locality ? `${name}, ${pin.locality}` : name,
    lat: pin.lat,
    lon: pin.lon,
  };
}

/** The stop currently occupying a slot, or `null`; an out-of-range index has no stop. */
export function slotStop(line: RouteLine, slot: SlotRef): DraftStop | null {
  if (slot.kind === 'start') return line.start;
  if (slot.kind === 'end') return line.end;
  return line.stops[slot.index] ?? null;
}

/**
 * Set or replace the stop in a slot.
 *
 * Intermediate indices address the existing list, so `stops.length` appends and
 * anything further out appends too: a stale row index after a removal must add
 * the stop rather than drop it.
 */
export function placeAt(line: RouteLine, slot: SlotRef, stop: DraftStop): RouteLine {
  if (slot.kind === 'start') return { ...line, start: stop };
  if (slot.kind === 'end') return { ...line, end: stop };
  if (!Number.isInteger(slot.index) || slot.index < 0 || slot.index > line.stops.length) {
    return appendStop(line, stop);
  }
  const stops = [...line.stops];
  stops[slot.index] = stop;
  return { ...line, stops };
}

/** Empty one slot, leaving the other terminals and the intermediate order untouched. */
export function clearSlot(line: RouteLine, slot: SlotRef): RouteLine {
  if (slot.kind === 'start') return line.start === null ? line : { ...line, start: null };
  if (slot.kind === 'end') return line.end === null ? line : { ...line, end: null };
  if (!Number.isInteger(slot.index) || slot.index < 0 || slot.index >= line.stops.length) {
    return line;
  }
  return { ...line, stops: line.stops.filter((_stop, current) => current !== slot.index) };
}

/** Append an intermediate stop, capped so the line cannot grow without bound. */
export function appendStop(line: RouteLine, stop: DraftStop): RouteLine {
  if (line.stops.length >= MAX_COMMUNITY_STOPS) return line;
  return { ...line, stops: [...line.stops, stop] };
}

/** Remove the intermediate stop at `index`; an out-of-range index is a no-op. */
export function removeStopAt(line: RouteLine, index: number): RouteLine {
  if (!Number.isInteger(index) || index < 0 || index >= line.stops.length) return line;
  return { ...line, stops: line.stops.filter((_stop, current) => current !== index) };
}

/** Move an intermediate stop by `delta` (−1 up, +1 down); a move off either edge is a no-op. */
export function moveStopAt(line: RouteLine, index: number, delta: -1 | 1): RouteLine {
  const target = index + delta;
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= line.stops.length ||
    target < 0 ||
    target >= line.stops.length
  ) {
    return line;
  }
  const stops = [...line.stops];
  const moved = stops[index]!;
  stops[index] = stops[target]!;
  stops[target] = moved;
  return { ...line, stops };
}

/** The placed stops only, in travel order: start, intermediate stops, end. */
export function lineStops(line: RouteLine): DraftStop[] {
  const stops: DraftStop[] = [];
  if (line.start !== null) stops.push(line.start);
  stops.push(...line.stops);
  if (line.end !== null) stops.push(line.end);
  return stops;
}

/** The stop names in travel order — exactly what `stop_landmarks` receives. */
export function lineToLandmarks(line: RouteLine): string[] {
  return lineStops(line).map((stop) => stop.name);
}

/**
 * The placed stops as ordered map pins: first is the origin, last the
 * destination, the ones between are plain stops. Typed, unplaced stops are
 * skipped, so no pin claims a location the rider never gave; numbering keeps
 * the line position so an unplaced stop leaves a gap instead of renumbering.
 */
export function lineToSketchPins(line: RouteLine): MapEndpoint[] {
  const stops = lineStops(line);
  const pins: MapEndpoint[] = [];
  stops.forEach((stop, index) => {
    if (stop.lat === null || stop.lon === null) return;
    const kind = index === 0 ? 'origin' : index === stops.length - 1 ? 'destination' : 'stop';
    pins.push({ lat: stop.lat, lon: stop.lon, label: stop.name, kind, number: index + 1 });
  });
  return pins;
}

/** True when both terminals are placed; the intermediate stops are optional. */
export function lineComplete(line: RouteLine): boolean {
  return line.start !== null && line.end !== null;
}

/**
 * Where the next pick goes: the missing origin, then the missing destination,
 * then a new intermediate stop.
 *
 * A known destination with an unknown origin must take the origin first, or a
 * rider who picked the far terminal would watch the next tap overwrite it.
 */
export function firstEmptySlot(line: RouteLine): SlotRef {
  if (line.start === null) return { kind: 'start' };
  if (line.end === null) return { kind: 'end' };
  return { kind: 'stop', index: line.stops.length };
}

/**
 * True when `stop` already appears on the line.
 *
 * Two different OSM stops may share a name (e.g. two "Cubao" stops), so a match
 * by id needs both ids; a name match only counts while either side has no id,
 * because a typed name can only be checked against the text it shares.
 */
export function isDuplicateStop(line: RouteLine, stop: DraftStop): boolean {
  const folded = foldName(stop.name);
  return lineStops(line).some((entry) => {
    if (stop.id.length > 0 && entry.id === stop.id) return true;
    const oneUnplaced = stop.id === '' || entry.id === '';
    return oneUnplaced && foldName(entry.name) === folded;
  });
}

/** The wizard steps: an add sketches a line, a correction finds and then fixes a route. */
export type ContributeStep = 'sketch' | 'details' | 'send' | 'find' | 'fix';

const ADD_STEPS: readonly ContributeStep[] = ['sketch', 'details', 'send'];
const CORRECTION_STEPS: readonly ContributeStep[] = ['find', 'fix', 'send'];

/** The ordered steps for one submission kind. */
export function contributeSteps(kind: CommunityKind): readonly ContributeStep[] {
  return kind === 'route-add' ? ADD_STEPS : CORRECTION_STEPS;
}

/** Which wizard step owns a draft validation error. */
export function fieldStep(kind: CommunityKind, field: string): ContributeStep {
  if (field === 'stopLandmarks') return kind === 'route-add' ? 'sketch' : 'fix';
  if (field === 'contributor' || field === 'evidenceUrl' || field === 'licenceAccepted') {
    return 'send';
  }
  // Every other field (name, endpoints, via, service, code, mode) is corrected
  // on the fix step; the code is only *findable* on `find`, which canOpenStep
  // gates on the rider having picked an existing route.
  return kind === 'route-add' ? 'details' : 'fix';
}

/** The full-draft errors that belong to one step. */
export function stepErrors(
  kind: CommunityKind,
  draft: CommunityDraft,
  step: ContributeStep,
): CommunityDraftError[] {
  return validateCommunityDraft(draft).filter((error) => fieldStep(kind, error.field) === step);
}

/**
 * True when the step may be opened.
 *
 * Every earlier step must be clean, so a rider cannot leave a broken sketch for
 * the details form. A correction additionally cannot move past `find` without a
 * picked route: there is nothing to fix until an existing route is chosen, and
 * `find` itself is always open.
 */
export function canOpenStep(
  kind: CommunityKind,
  draft: CommunityDraft,
  step: ContributeStep,
  picked: boolean,
): boolean {
  const steps = contributeSteps(kind);
  const target = steps.indexOf(step);
  if (target < 0) return false;
  if (kind === 'route-correction' && (step === 'fix' || step === 'send') && !picked) {
    return false;
  }
  return steps.slice(0, target).every((earlier) => stepErrors(kind, draft, earlier).length === 0);
}

/** The earliest step with an error, for a submit that must jump back; `null` when valid. */
export function firstInvalidStep(
  kind: CommunityKind,
  draft: CommunityDraft,
): ContributeStep | null {
  for (const step of contributeSteps(kind)) {
    if (stepErrors(kind, draft, step).length > 0) return step;
  }
  return null;
}
