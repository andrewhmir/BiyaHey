import type { RouteIndexEntryDto } from '@biyahey/shared';
import { describe, expect, it } from 'vitest';
import { canCorrect, foldText, isLtfrbCode, routeLabel, searchRoutes } from './routePicker';

function route(overrides: Partial<RouteIndexEntryDto> = {}): RouteIndexEntryDto {
  return {
    routeId: 'jeep-t2114',
    code: 'T2114',
    name: 'Bagong Silang - Novaliches via Quirino Highway',
    mode: 'jeepney',
    endpoints: ['Bagong Silang', 'Novaliches'],
    ...overrides,
  };
}

describe('foldText', () => {
  it('case-folds, strips diacritics and collapses whitespace', () => {
    expect(foldText('  Dasmariñas   -  Trece Martires ')).toBe('dasmarinas - trece martires');
    expect(foldText('T2114')).toBe('t2114');
  });
});

describe('isLtfrbCode', () => {
  it('accepts short codes and rejects full names', () => {
    expect(isLtfrbCode('T2114')).toBe(true);
    expect(isLtfrbCode('C85')).toBe(true);
    expect(isLtfrbCode(' t2114 ')).toBe(true);
    expect(isLtfrbCode('Jeepney Route: Bagong Silang - Novaliches')).toBe(false);
    expect(isLtfrbCode('T-1')).toBe(false);
    expect(isLtfrbCode('')).toBe(false);
  });
});

describe('searchRoutes', () => {
  it('returns the first rows in input order for an empty query, up to the limit', () => {
    const routes = [
      route({ routeId: 'jeep-a1', code: 'A1' }),
      route({ routeId: 'jeep-b2', code: 'B2' }),
      route({ routeId: 'jeep-c3', code: 'C3' }),
    ];

    expect(searchRoutes(routes, '').map((entry) => entry.routeId)).toEqual([
      'jeep-a1',
      'jeep-b2',
      'jeep-c3',
    ]);
    expect(searchRoutes(routes, '   ', 2).map((entry) => entry.routeId)).toEqual([
      'jeep-a1',
      'jeep-b2',
    ]);
  });

  it('ranks a code prefix above a name substring', () => {
    const prefix = route({ routeId: 'jeep-t2114', code: 'T2114', name: 'Alpha' });
    const nameHit = route({ routeId: 'jeep-c85', code: 'C85', name: 'T2114 Loop' });

    expect(searchRoutes([nameHit, prefix], 't21').map((entry) => entry.routeId)).toEqual([
      'jeep-t2114',
      'jeep-c85',
    ]);
  });

  it('matches diacritic-insensitively', () => {
    const accented = route({
      routeId: 'jeep-c85',
      code: 'C85',
      name: 'Dasmariñas - Trece Martires',
      endpoints: ['Dasmariñas', 'Trece Martires'],
    });

    expect(searchRoutes([accented], 'dasmariñas')).toEqual([accented]);
    expect(searchRoutes([accented], 'DASMARINAS')).toEqual([accented]);
  });

  it('matches a route through either endpoint', () => {
    const endpointHit = route({
      routeId: 'jeep-x1',
      code: 'X1',
      name: 'Alpha - Beta',
      endpoints: ['Cubao', 'Novaliches'],
    });

    expect(searchRoutes([endpointHit], 'novaliches')).toEqual([endpointHit]);
  });

  it('puts an exact code match first', () => {
    const exact = route({ routeId: 'jeep-c85', code: 'C85' });
    const prefix = route({ routeId: 'jeep-c850', code: 'C850' });
    const nameHit = route({ routeId: 'jeep-c1', code: 'C1', name: 'C85 Express' });

    expect(searchRoutes([nameHit, prefix, exact], 'c85').map((entry) => entry.routeId)).toEqual([
      'jeep-c85',
      'jeep-c850',
      'jeep-c1',
    ]);
  });

  it('breaks rank ties by route id so the order is stable', () => {
    const first = route({ routeId: 'jeep-b', code: 'B1', name: 'Novaliches Loop' });
    const second = route({ routeId: 'jeep-a', code: 'A1', name: 'Novaliches Express' });

    expect(searchRoutes([first, second], 'novaliches').map((entry) => entry.routeId)).toEqual([
      'jeep-a',
      'jeep-b',
    ]);
  });

  it('returns at most the limit', () => {
    const routes = [
      route({ routeId: 'jeep-a1', code: 'A1', name: 'Alpha One' }),
      route({ routeId: 'jeep-a2', code: 'A2', name: 'Alpha Two' }),
      route({ routeId: 'jeep-a3', code: 'A3', name: 'Alpha Three' }),
    ];

    expect(searchRoutes(routes, 'alpha', 2)).toHaveLength(2);
    expect(searchRoutes(routes, 'alpha', 0)).toEqual([]);
  });
});

describe('routeLabel / canCorrect', () => {
  it('routeLabel prefers the code only when it is one', () => {
    expect(routeLabel(route({ code: 'T2114', name: 'Bagong Silang' }))).toBe('T2114');
    expect(
      routeLabel(route({ code: 'Bagong Silang - Novaliches', name: 'Bagong Silang - Novaliches' })),
    ).toBe('Bagong Silang - Novaliches');
  });

  it('canCorrect is false for a full-name code', () => {
    expect(canCorrect(route({ code: 'T2114' }))).toBe(true);
    expect(canCorrect(route({ code: 'C85' }))).toBe(true);
    expect(canCorrect(route({ code: 'Jeepney Route: Bagong Silang' }))).toBe(false);
  });
});
