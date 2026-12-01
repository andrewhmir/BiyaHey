import type { SearchResultDto } from '@biyahey/shared';
import { describe, expect, it } from 'vitest';
import { validateCommunityDraft, type CommunityDraft, type CommunityDraftError } from './community';
import {
  MAX_COMMUNITY_STOPS,
  addStop,
  canOpenStep,
  endpointAutofill,
  endpointsFromStops,
  fieldStep,
  firstInvalidStep,
  isStepClean,
  moveStop,
  removeStop,
  sameEndpoints,
  sketchEndpoints,
  stepErrors,
  stopFromName,
  stopFromSearch,
  stopsToLandmarks,
  type DraftStop,
} from './communityStops';

function searchResult(overrides: Partial<SearchResultDto> = {}): SearchResultDto {
  return {
    id: 'stop-cubao',
    name: 'Cubao',
    label: 'Cubao, Quezon City',
    type: 'stop',
    lat: 14.6195,
    lon: 121.051,
    locality: 'Quezon City',
    source_id: 'osm',
    ...overrides,
  };
}

function placed(id: string, name: string, lat = 14.6, lon = 121): DraftStop {
  return { id, name, label: name, lat, lon };
}

function unplaced(name: string): DraftStop {
  return { id: '', name, label: name, lat: null, lon: null };
}

function addDraft(overrides: Partial<CommunityDraft> = {}): CommunityDraft {
  return {
    kind: 'route-add',
    mode: 'jeepney',
    code: 'T123',
    name: 'Bagong Silang - Novaliches via Quirino Highway',
    endpoints: ['Bagong Silang', 'Novaliches'],
    viaRoads: ['Quirino Highway'],
    stopLandmarks: ['Bagong Silang', 'Quirino Highway', 'Novaliches'],
    headwayPeakMin: null,
    headwayOffpeakMin: null,
    typicalLengthKm: null,
    operator: null,
    contributor: 'rider-one',
    evidenceUrl: 'https://example.org/route-notice/t123',
    notes: '',
    licenceAccepted: true,
    ...overrides,
  };
}

function fields(errors: CommunityDraftError[]): string[] {
  return errors.map((error) => error.field);
}

describe('stopFromSearch / stopFromName', () => {
  it('copies the search hit name, id, label and coordinates', () => {
    expect(stopFromSearch(searchResult())).toEqual({
      id: 'stop-cubao',
      name: 'Cubao',
      label: 'Cubao, Quezon City',
      lat: 14.6195,
      lon: 121.051,
    });
  });

  it('falls back to the name as the label when search gives no locality', () => {
    const stop = stopFromSearch(searchResult({ label: 'Cubao' }));

    expect(stop.label).toBe('Cubao');
  });

  it('builds an unplaced stop from a typed name, trimmed', () => {
    expect(stopFromName('  Bagong Silang  ')).toEqual({
      id: '',
      name: 'Bagong Silang',
      label: 'Bagong Silang',
      lat: null,
      lon: null,
    });
  });

  it('rejects a blank typed name', () => {
    expect(stopFromName('')).toBeNull();
    expect(stopFromName('   ')).toBeNull();
  });
});

describe('addStop', () => {
  it('appends a stop and reports the addition', () => {
    const result = addStop([placed('a', 'Cubao')], placed('b', 'Monumento'));

    expect(result.added).toBe(true);
    expect(result.stops.map((stop) => stop.name)).toEqual(['Cubao', 'Monumento']);
  });

  it('deduplicates by stop id', () => {
    const existing = [placed('stop-cubao', 'Cubao')];
    const result = addStop(existing, placed('stop-cubao', 'Cubao (other label)'));

    expect(result.added).toBe(false);
    expect(result.stops).toHaveLength(1);
  });

  it('deduplicates by folded name when a typed name repeats a picked stop', () => {
    const existing = [placed('stop-cubao', 'Cubao')];
    const result = addStop(existing, unplaced('  cubao '));

    expect(result.added).toBe(false);
    expect(result.stops).toHaveLength(1);
  });

  it('allows two different OSM stops that happen to share a name', () => {
    const existing = [placed('stop-cubao-1', 'Cubao')];
    const result = addStop(existing, placed('stop-cubao-2', 'Cubao', 14.63, 121.04));

    expect(result.added).toBe(true);
    expect(result.stops.map((stop) => stop.id)).toEqual(['stop-cubao-1', 'stop-cubao-2']);
  });

  it('stops at the maximum number of stops', () => {
    const full: DraftStop[] = Array.from({ length: MAX_COMMUNITY_STOPS }, (_entry, index) =>
      placed(`stop-${index}`, `Stop ${index}`),
    );

    const result = addStop(full, placed('one-more', 'One more'));

    expect(result.added).toBe(false);
    expect(result.stops).toHaveLength(MAX_COMMUNITY_STOPS);
  });
});

describe('removeStop / moveStop', () => {
  it('removes one stop by index and leaves the rest in order', () => {
    const stops = [placed('a', 'A'), placed('b', 'B'), placed('c', 'C')];

    expect(removeStop(stops, 1).map((stop) => stop.name)).toEqual(['A', 'C']);
  });

  it('ignores an out-of-range removal', () => {
    const stops = [placed('a', 'A')];

    expect(removeStop(stops, 5)).toBe(stops);
  });

  it('moves a stop up and down', () => {
    const stops = [placed('a', 'A'), placed('b', 'B'), placed('c', 'C')];

    expect(moveStop(stops, 2, -1).map((stop) => stop.name)).toEqual(['A', 'C', 'B']);
    expect(moveStop(stops, 0, 1).map((stop) => stop.name)).toEqual(['B', 'A', 'C']);
  });

  it('clamps a move at both edges', () => {
    const stops = [placed('a', 'A'), placed('b', 'B')];

    expect(moveStop(stops, 0, -1)).toBe(stops);
    expect(moveStop(stops, 1, 1)).toBe(stops);
  });
});

describe('stopsToLandmarks / endpointsFromStops / sameEndpoints', () => {
  it('keeps every stop name in travel order', () => {
    expect(stopsToLandmarks([placed('a', 'A'), unplaced('B'), placed('c', 'C')])).toEqual([
      'A',
      'B',
      'C',
    ]);
  });

  it('has no endpoints with fewer than two stops', () => {
    expect(endpointsFromStops([])).toBeNull();
    expect(endpointsFromStops([placed('a', 'A')])).toBeNull();
  });

  it('uses the first and last stop names as endpoints', () => {
    expect(endpointsFromStops([placed('a', 'A'), unplaced('B'), placed('c', 'C')])).toEqual([
      'A',
      'C',
    ]);
  });

  it('compares endpoints ignoring surrounding whitespace', () => {
    expect(sameEndpoints(['A', 'B'], [' A ', 'B'])).toBe(true);
    expect(sameEndpoints(['A', 'B'], ['A', 'C'])).toBe(false);
    expect(sameEndpoints(['A', 'B'], null)).toBe(false);
  });
});

describe('sketchEndpoints', () => {
  it('returns placed stops in list order with origin / stop / destination kinds', () => {
    const points = sketchEndpoints([
      placed('a', 'Cubao', 14.61, 121.05),
      placed('b', 'Monumento', 14.65, 120.98),
      placed('c', 'Balintawak', 14.66, 121.0),
    ]);

    expect(points).toEqual([
      { lat: 14.61, lon: 121.05, label: 'Cubao', kind: 'origin', number: 1 },
      { lat: 14.65, lon: 120.98, label: 'Monumento', kind: 'stop', number: 2 },
      { lat: 14.66, lon: 121.0, label: 'Balintawak', kind: 'destination', number: 3 },
    ]);
  });

  it('skips typed stops with no coordinates', () => {
    const points = sketchEndpoints([
      placed('a', 'Cubao'),
      unplaced('Bagong Silang'),
      placed('c', 'Monumento'),
    ]);

    expect(points.map((point) => point.label)).toEqual(['Cubao', 'Monumento']);
    expect(points[0]?.kind).toBe('origin');
    expect(points[1]?.kind).toBe('destination');
    // Numbers keep the list position so the map cannot say "1" for list row 2.
    expect(points.map((point) => point.number)).toEqual([1, 3]);
  });

  it('leaves the destination pin off when the last stop is unplaced', () => {
    const points = sketchEndpoints([
      placed('a', 'Cubao'),
      placed('b', 'Monumento'),
      unplaced('Bagong Silang'),
    ]);

    expect(points.map((point) => point.kind)).toEqual(['origin', 'stop']);
    expect(points.map((point) => point.number)).toEqual([1, 2]);
  });
});

describe('fieldStep', () => {
  it('routes stop landmarks to the sketch step', () => {
    expect(fieldStep('stopLandmarks')).toBe('sketch');
  });

  it('routes route details to the details step', () => {
    for (const field of [
      'code',
      'name',
      'endpoints',
      'viaRoads',
      'operator',
      'headwayPeakMin',
      'headwayOffpeakMin',
      'typicalLengthKm',
      'fields',
    ]) {
      expect(fieldStep(field)).toBe('details');
    }
  });

  it('routes evidence and consent to the send step', () => {
    for (const field of ['contributor', 'evidenceUrl', 'licenceAccepted']) {
      expect(fieldStep(field)).toBe('send');
    }
  });
});

describe('stepErrors / isStepClean / firstInvalidStep / canOpenStep', () => {
  it('reports no errors for a complete draft on any step', () => {
    const draft = addDraft();

    expect(stepErrors(draft, 'sketch')).toEqual([]);
    expect(stepErrors(draft, 'details')).toEqual([]);
    expect(stepErrors(draft, 'send')).toEqual([]);
    expect(firstInvalidStep(draft)).toBeNull();
    expect(canOpenStep(draft, 'send')).toBe(true);
  });

  it('reports a stop-landmarks error only on the sketch step', () => {
    const draft = addDraft({ stopLandmarks: ['Only one'] });

    expect(fields(stepErrors(draft, 'sketch'))).toEqual(['stopLandmarks']);
    expect(fields(stepErrors(draft, 'details'))).toEqual([]);
    expect(fields(stepErrors(draft, 'send'))).toEqual([]);
  });

  it('reports a missing code only on the details step', () => {
    const draft = addDraft({ code: '' });

    expect(fields(stepErrors(draft, 'sketch'))).toEqual([]);
    expect(fields(stepErrors(draft, 'details'))).toEqual(['code']);
    expect(fields(stepErrors(draft, 'send'))).toEqual([]);
  });

  it('reports the evidence fields only on the send step', () => {
    const draft = addDraft({ contributor: '', licenceAccepted: false });

    expect(fields(stepErrors(draft, 'sketch'))).toEqual([]);
    expect(fields(stepErrors(draft, 'details'))).toEqual([]);
    expect(fields(stepErrors(draft, 'send'))).toEqual(['contributor', 'licenceAccepted']);
  });

  it('knows when a single step is clean', () => {
    const draft = addDraft({ stopLandmarks: ['Only one'], code: '' });

    expect(isStepClean(draft, 'sketch')).toBe(false);
    expect(isStepClean(draft, 'details')).toBe(false);
    expect(isStepClean(draft, 'send')).toBe(true);
  });

  it('finds the earliest invalid step', () => {
    const draft = addDraft({ stopLandmarks: ['Only one'], code: '', contributor: '' });

    expect(firstInvalidStep(draft)).toBe('sketch');
    expect(firstInvalidStep(addDraft({ code: '', contributor: '' }))).toBe('details');
    expect(firstInvalidStep(addDraft({ contributor: '' }))).toBe('send');
  });

  it('blocks opening a later step while an earlier one is dirty', () => {
    const draft = addDraft({ code: '' });

    // The details step is where the code is fixed, so opening it is allowed;
    // advancing past it is not.
    expect(canOpenStep(draft, 'details')).toBe(true);
    expect(canOpenStep(draft, 'send')).toBe(false);
    expect(canOpenStep(addDraft({ stopLandmarks: ['Only one'] }), 'details')).toBe(false);
    expect(canOpenStep(addDraft({ stopLandmarks: ['Only one'] }), 'sketch')).toBe(true);
    expect(canOpenStep(addDraft(), 'send')).toBe(true);
  });

  it('matches the full validator for every error it can produce', () => {
    const draft = addDraft({ stopLandmarks: ['Only one'], viaRoads: [], headwayPeakMin: -2 });

    const all = [
      ...stepErrors(draft, 'sketch'),
      ...stepErrors(draft, 'details'),
      ...stepErrors(draft, 'send'),
    ];

    expect(all).toEqual(validateCommunityDraft(draft));
  });
});

describe('endpointAutofill', () => {
  it('fills blank endpoints from the first and last stop', () => {
    const stops = [placed('a', 'Cubao'), placed('b', 'Monumento')];

    expect(endpointAutofill(['', ''], null, stops)).toEqual({
      endpoints: ['Cubao', 'Monumento'],
      follows: true,
      auto: ['Cubao', 'Monumento'],
    });
  });

  it('keeps following the autofill while the fields still hold it', () => {
    const previous: [string, string] = ['Cubao', 'Cubao'];
    const stops = [placed('a', 'Cubao'), placed('b', 'Monumento')];

    expect(endpointAutofill(['Cubao', 'Cubao'], previous, stops)).toEqual({
      endpoints: ['Cubao', 'Monumento'],
      follows: true,
      auto: ['Cubao', 'Monumento'],
    });
  });

  it('never overwrites endpoint text the rider edited', () => {
    const previous: [string, string] = ['Cubao', 'Monumento'];
    const stops = [placed('a', 'Cubao'), placed('b', 'Balintawak')];

    expect(endpointAutofill(['Cubao', 'Monumento (edited)'], previous, stops)).toEqual({
      endpoints: ['Cubao', 'Monumento (edited)'],
      follows: false,
      auto: previous,
    });
  });

  it('treats a rider-cleared field as edited too', () => {
    const previous: [string, string] = ['Cubao', 'Monumento'];

    expect(endpointAutofill(['', 'Monumento'], previous, [placed('a', 'Cubao')])).toEqual({
      endpoints: ['', 'Monumento'],
      follows: false,
      auto: previous,
    });
  });

  it('clears the endpoints back to blank with fewer than two stops', () => {
    expect(endpointAutofill(['Cubao', 'Cubao'], ['Cubao', 'Cubao'], [placed('a', 'Cubao')])).toEqual({
      endpoints: ['', ''],
      follows: true,
      auto: null,
    });
    expect(endpointAutofill(['', ''], null, [])).toEqual({
      endpoints: ['', ''],
      follows: true,
      auto: null,
    });
  });
});
