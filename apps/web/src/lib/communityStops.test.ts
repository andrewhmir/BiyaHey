import type { PinnedPlaceDto, SearchResultDto } from '@biyahey/shared';
import { describe, expect, it } from 'vitest';
import type { CommunityDraft } from './community';
import {
  EMPTY_LINE,
  MAX_COMMUNITY_STOPS,
  appendStop,
  canOpenStep,
  clearSlot,
  contributeSteps,
  fieldStep,
  firstEmptySlot,
  firstInvalidStep,
  isDuplicateStop,
  lineComplete,
  lineStops,
  lineToLandmarks,
  lineToSketchPins,
  moveStopAt,
  placeAt,
  removeStopAt,
  slotStop,
  stepErrors,
  stopFromName,
  stopFromPin,
  stopFromSearch,
  type DraftStop,
  type RouteLine,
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

function pin(overrides: Partial<PinnedPlaceDto> = {}): PinnedPlaceDto {
  return { lat: 14.5995, lon: 120.9842, name: 'Quiapo Church', locality: 'Quiapo', ...overrides };
}

function placed(id: string, name: string, lat = 14.6, lon = 121): DraftStop {
  return { id, name, label: name, lat, lon };
}

function unplaced(name: string): DraftStop {
  return { id: '', name, label: name, lat: null, lon: null };
}

function line(overrides: Partial<RouteLine> = {}): RouteLine {
  return { ...EMPTY_LINE, ...overrides };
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

function correctionDraft(overrides: Partial<CommunityDraft> = {}): CommunityDraft {
  return {
    ...addDraft(),
    kind: 'route-correction',
    code: 'T101',
    name: 'Bagong Silang - Novaliches via Quirino Highway (corrected)',
    evidenceUrl: 'https://example.org/operator-notice/t101',
    ...overrides,
  };
}

/** A correction carrying no changes at all, for the `fields/unchanged` path. */
function unchangedCorrection(): CommunityDraft {
  return correctionDraft({
    name: '',
    endpoints: ['', ''],
    viaRoads: [],
    stopLandmarks: [],
    operator: null,
  });
}

describe('stopFromSearch', () => {
  it('copies the search hit id, name, label and coordinates', () => {
    expect(stopFromSearch(searchResult())).toEqual({
      id: 'stop-cubao',
      name: 'Cubao',
      label: 'Cubao, Quezon City',
      lat: 14.6195,
      lon: 121.051,
    });
  });

  it('falls back to the name as the label when search gives no locality', () => {
    expect(stopFromSearch(searchResult({ label: 'Cubao' })).label).toBe('Cubao');
  });
});

describe('stopFromName', () => {
  it('builds an unplaced stop from a trimmed typed name', () => {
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

describe('stopFromPin', () => {
  it('stopFromPin names the point from the suggestion and falls back to coordinates', () => {
    expect(stopFromPin(pin({ locality: null }))).toEqual({
      id: '',
      name: 'Quiapo Church',
      label: 'Quiapo Church',
      lat: 14.5995,
      lon: 120.9842,
    });
    const fallback = stopFromPin(pin({ name: null, locality: null }));
    expect(fallback.name).toBe('Pin 14.5995, 120.9842');
    expect(fallback.label).toBe('Pin 14.5995, 120.9842');
  });

  it('stopFromPin appends the locality to the label', () => {
    expect(stopFromPin(pin()).label).toBe('Quiapo Church, Quiapo');
    expect(stopFromPin(pin({ name: null })).label).toBe('Pin 14.5995, 120.9842, Quiapo');
  });
});

describe('slotStop', () => {
  it('reads the stop in the addressed slot', () => {
    const target = line({
      start: placed('a', 'A'),
      stops: [placed('b', 'B')],
      end: placed('c', 'C'),
    });

    expect(slotStop(target, { kind: 'start' })?.name).toBe('A');
    expect(slotStop(target, { kind: 'stop', index: 0 })?.name).toBe('B');
    expect(slotStop(target, { kind: 'end' })?.name).toBe('C');
    expect(slotStop(target, { kind: 'stop', index: 9 })).toBeNull();
  });
});

describe('placeAt', () => {
  it('places start and end independently of intermediate stops', () => {
    const originOnly = placeAt(EMPTY_LINE, { kind: 'start' }, placed('a', 'A'));

    expect(originOnly.start?.name).toBe('A');
    expect(originOnly.end).toBeNull();
    expect(originOnly.stops).toEqual([]);

    const withMiddle = placeAt(originOnly, { kind: 'stop', index: 0 }, placed('m', 'M'));
    expect(lineToLandmarks(withMiddle)).toEqual(['A', 'M']);

    const complete = placeAt(withMiddle, { kind: 'end' }, placed('z', 'Z'));
    expect(complete.start?.name).toBe('A');
    expect(complete.stops.map((stop) => stop.name)).toEqual(['M']);
    expect(complete.end?.name).toBe('Z');

    const replaced = placeAt(complete, { kind: 'start' }, placed('b', 'B'));
    expect(replaced.start?.name).toBe('B');
    expect(replaced.end?.name).toBe('Z');
    expect(replaced.stops.map((stop) => stop.name)).toEqual(['M']);
  });

  it('appends when placeAt gets an out-of-range stop index', () => {
    const base = line({ start: placed('a', 'A'), stops: [placed('b', 'B')] });

    expect(
      placeAt(base, { kind: 'stop', index: 7 }, placed('c', 'C')).stops.map((stop) => stop.name),
    ).toEqual(['B', 'C']);
    expect(
      placeAt(base, { kind: 'stop', index: 1 }, placed('d', 'D')).stops.map((stop) => stop.name),
    ).toEqual(['B', 'D']);
  });
});

describe('clearSlot', () => {
  it('clears one slot without touching the others', () => {
    const target = line({
      start: placed('a', 'A'),
      stops: [placed('b', 'B'), placed('c', 'C')],
      end: placed('d', 'D'),
    });

    const clearedStart = clearSlot(target, { kind: 'start' });
    expect(clearedStart.start).toBeNull();
    expect(clearedStart.stops.map((stop) => stop.name)).toEqual(['B', 'C']);
    expect(clearedStart.end?.name).toBe('D');

    const clearedStop = clearSlot(target, { kind: 'stop', index: 0 });
    expect(clearedStop.stops.map((stop) => stop.name)).toEqual(['C']);
    expect(clearedStop.start?.name).toBe('A');

    expect(clearSlot(target, { kind: 'end' }).end).toBeNull();
    expect(clearSlot(target, { kind: 'stop', index: 9 })).toBe(target);
  });
});

describe('appendStop', () => {
  it('appends an intermediate stop until the line is full', () => {
    const built = appendStop(EMPTY_LINE, placed('a', 'A'));
    expect(built.stops.map((stop) => stop.name)).toEqual(['A']);

    const full = line({
      stops: Array.from({ length: MAX_COMMUNITY_STOPS }, (_entry, index) =>
        placed(`stop-${index}`, `Stop ${index}`),
      ),
    });
    expect(appendStop(full, placed('extra', 'Extra'))).toBe(full);
  });
});

describe('removeStopAt / moveStopAt', () => {
  it('removes one intermediate stop and ignores an out-of-range index', () => {
    const target = line({ stops: [placed('a', 'A'), placed('b', 'B'), placed('c', 'C')] });

    expect(removeStopAt(target, 1).stops.map((stop) => stop.name)).toEqual(['A', 'C']);
    expect(removeStopAt(target, 9)).toBe(target);
  });

  it('moves an intermediate stop by one position and clamps at the edges', () => {
    const target = line({ stops: [placed('a', 'A'), placed('b', 'B'), placed('c', 'C')] });

    expect(moveStopAt(target, 2, -1).stops.map((stop) => stop.name)).toEqual(['A', 'C', 'B']);
    expect(moveStopAt(target, 0, 1).stops.map((stop) => stop.name)).toEqual(['B', 'A', 'C']);
    expect(moveStopAt(target, 0, -1)).toBe(target);
    expect(moveStopAt(target, 2, 1)).toBe(target);
  });
});

describe('lineStops / lineToLandmarks', () => {
  it('lists only the placed stops in travel order', () => {
    const target = line({
      start: null,
      stops: [placed('m', 'M'), unplaced('N')],
      end: placed('z', 'Z'),
    });

    expect(lineStops(target).map((stop) => stop.name)).toEqual(['M', 'N', 'Z']);
    expect(lineStops(EMPTY_LINE)).toEqual([]);
  });

  it('keeps travel order in landmarks: start, stops, end', () => {
    const target = line({
      start: placed('a', 'A'),
      stops: [unplaced('M1'), placed('b', 'B')],
      end: placed('z', 'Z'),
    });

    expect(lineToLandmarks(target)).toEqual(['A', 'M1', 'B', 'Z']);
    expect(lineToLandmarks(line({ start: placed('a', 'A'), end: placed('z', 'Z') }))).toEqual([
      'A',
      'Z',
    ]);
  });
});

describe('lineToSketchPins', () => {
  it('numbers sketch pins by position and skips unplaced stops', () => {
    const target = line({
      start: placed('a', 'Cubao', 14.61, 121.05),
      stops: [unplaced('Bagong Silang'), placed('b', 'Monumento', 14.65, 120.98)],
      end: placed('z', 'Balintawak', 14.66, 121.0),
    });

    expect(lineToSketchPins(target)).toEqual([
      { lat: 14.61, lon: 121.05, label: 'Cubao', kind: 'origin', number: 1 },
      { lat: 14.65, lon: 120.98, label: 'Monumento', kind: 'stop', number: 3 },
      { lat: 14.66, lon: 121.0, label: 'Balintawak', kind: 'destination', number: 4 },
    ]);
  });

  it('makes a lone placed stop the origin', () => {
    expect(lineToSketchPins(line({ start: placed('a', 'Cubao') }))).toEqual([
      { lat: 14.6, lon: 121, label: 'Cubao', kind: 'origin', number: 1 },
    ]);
  });
});

describe('lineComplete', () => {
  it('requires both terminals to call a line complete', () => {
    expect(lineComplete(EMPTY_LINE)).toBe(false);
    expect(lineComplete(line({ start: placed('a', 'A') }))).toBe(false);
    expect(lineComplete(line({ end: placed('z', 'Z') }))).toBe(false);
    expect(lineComplete(line({ start: placed('a', 'A'), end: placed('z', 'Z') }))).toBe(true);
  });
});

describe('firstEmptySlot', () => {
  it('offers the start, then the end, then an appended stop', () => {
    expect(firstEmptySlot(EMPTY_LINE)).toEqual({ kind: 'start' });
    expect(firstEmptySlot(line({ start: placed('a', 'A') }))).toEqual({ kind: 'end' });
    expect(firstEmptySlot(line({ start: placed('a', 'A'), end: placed('z', 'Z') }))).toEqual({
      kind: 'stop',
      index: 0,
    });
    expect(
      firstEmptySlot(
        line({ start: placed('a', 'A'), stops: [placed('b', 'B')], end: placed('z', 'Z') }),
      ),
    ).toEqual({ kind: 'stop', index: 1 });
  });
});

describe('isDuplicateStop', () => {
  it('isDuplicateStop only treats a typed name as duplicate of a typed stop', () => {
    const target = line({
      start: placed('stop-cubao', 'Cubao'),
      stops: [unplaced('Bagong Silang')],
      end: placed('stop-monumento', 'Monumento'),
    });

    // Two distinct OSM stops may share a name; only the same non-empty id matches.
    expect(isDuplicateStop(target, placed('stop-cubao-2', 'Cubao'))).toBe(false);
    expect(isDuplicateStop(target, placed('stop-cubao', 'Other label'))).toBe(true);
    // A typed name has no id, so it is compared to every stop by folded name.
    expect(isDuplicateStop(target, unplaced('  cubao '))).toBe(true);
    expect(isDuplicateStop(target, unplaced(' bagong   silang '))).toBe(true);
    expect(isDuplicateStop(target, unplaced('Novaliches'))).toBe(false);
  });
});

describe('contributeSteps', () => {
  it('corrective steps are find/fix/send and additive steps are sketch/details/send', () => {
    expect(contributeSteps('route-add')).toEqual(['sketch', 'details', 'send']);
    expect(contributeSteps('route-correction')).toEqual(['find', 'fix', 'send']);
  });
});

describe('fieldStep', () => {
  it('routes each field to the step that owns it for both submission kinds', () => {
    expect(fieldStep('route-add', 'stopLandmarks')).toBe('sketch');
    expect(fieldStep('route-correction', 'stopLandmarks')).toBe('fix');

    for (const field of [
      'name',
      'endpoints',
      'viaRoads',
      'headwayPeakMin',
      'headwayOffpeakMin',
      'typicalLengthKm',
      'operator',
      'code',
      'mode',
      'fields',
    ]) {
      expect(fieldStep('route-add', field)).toBe('details');
      expect(fieldStep('route-correction', field)).toBe('fix');
    }

    for (const field of ['contributor', 'evidenceUrl', 'licenceAccepted']) {
      expect(fieldStep('route-add', field)).toBe('send');
      expect(fieldStep('route-correction', field)).toBe('send');
    }
  });
});

describe('stepErrors', () => {
  it('reports only the errors that belong to one step', () => {
    const add = addDraft({ stopLandmarks: ['Only one'], code: '' });

    expect(stepErrors('route-add', add, 'sketch').map((error) => error.field)).toEqual([
      'stopLandmarks',
    ]);
    expect(stepErrors('route-add', add, 'details').map((error) => error.field)).toEqual(['code']);
    expect(stepErrors('route-add', add, 'send')).toEqual([]);

    expect(stepErrors('route-correction', unchangedCorrection(), 'fix')).toEqual([
      { field: 'fields', code: 'unchanged' },
    ]);
    expect(stepErrors('route-correction', unchangedCorrection(), 'find')).toEqual([]);
    expect(stepErrors('route-correction', unchangedCorrection(), 'send')).toEqual([]);
  });
});

describe('canOpenStep', () => {
  it('blocks a later additive step while an earlier one is dirty', () => {
    const dirtySketch = addDraft({ stopLandmarks: ['Only one'] });

    expect(canOpenStep('route-add', dirtySketch, 'sketch', false)).toBe(true);
    expect(canOpenStep('route-add', dirtySketch, 'details', false)).toBe(false);
    // The details step is where the code is fixed, so opening it is allowed;
    // advancing past it is not.
    expect(canOpenStep('route-add', addDraft({ code: '' }), 'details', false)).toBe(true);
    expect(canOpenStep('route-add', addDraft({ code: '' }), 'send', false)).toBe(false);
    expect(canOpenStep('route-add', addDraft(), 'send', false)).toBe(true);
  });

  it('a correction cannot leave find without a picked route', () => {
    const clean = correctionDraft();

    expect(canOpenStep('route-correction', clean, 'find', false)).toBe(true);
    expect(canOpenStep('route-correction', unchangedCorrection(), 'find', false)).toBe(true);
    expect(canOpenStep('route-correction', clean, 'fix', false)).toBe(false);
    expect(canOpenStep('route-correction', clean, 'fix', true)).toBe(true);
    expect(canOpenStep('route-correction', clean, 'send', false)).toBe(false);
    expect(canOpenStep('route-correction', clean, 'send', true)).toBe(true);
    // A pick is not enough to leave a dirty fix step.
    expect(canOpenStep('route-correction', unchangedCorrection(), 'send', true)).toBe(false);
  });
});

describe('firstInvalidStep', () => {
  it('finds the earliest invalid step for either kind', () => {
    expect(firstInvalidStep('route-add', addDraft({ stopLandmarks: ['Only one'], code: '' }))).toBe(
      'sketch',
    );
    expect(firstInvalidStep('route-add', addDraft({ code: '', contributor: '' }))).toBe('details');
    expect(firstInvalidStep('route-add', addDraft())).toBeNull();

    expect(firstInvalidStep('route-correction', unchangedCorrection())).toBe('fix');
    expect(firstInvalidStep('route-correction', correctionDraft({ code: '' }))).toBe('fix');
    expect(firstInvalidStep('route-correction', correctionDraft())).toBeNull();
  });
});
