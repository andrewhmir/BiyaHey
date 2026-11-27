import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ItineraryDto, LegMode } from '@biyahey/shared';
import {
  MAX_TRANSIT_SPEED_KMH,
  decodePolyline,
  implausibleTransitLegs,
  isPlausibleItinerary,
  mapPlanItineraries,
  mapPlanItinerariesDetailed,
  modeFromRouteId,
  polylineLengthM,
  type MapContext,
} from '../src/routing/map-itinerary.js';

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

interface Geometry {
  points: string;
  precision?: number;
}

interface WalkLeg {
  mode: string;
  from: { lat: number; lon: number };
  to: { lat: number; lon: number };
  distance: number;
  legGeometry: Geometry;
}

interface FixturePlan {
  itineraries: { legs: WalkLeg[] }[];
}

const planFixture = JSON.parse(
  readFileSync(join(FIXTURE_DIR, 'motis-plan-cubao-ayala.json'), 'utf8'),
) as FixturePlan;

describe('modeFromRouteId', () => {
  it('maps both the current rail ids and the alternative rail-mrt3 aliases', () => {
    expect(modeFromRouteId('gtfs_rail-3')).toBe('mrt3');
    expect(modeFromRouteId('rail-mrt3')).toBe('mrt3');
    expect(modeFromRouteId('gtfs_rail-2')).toBe('lrt2');
    expect(modeFromRouteId('rail-lrt2')).toBe('lrt2');
    expect(modeFromRouteId('gtfs_rail-1')).toBe('lrt1');
    expect(modeFromRouteId('rail-lrt1')).toBe('lrt1');
  });

  it('uses the GTFS route-id prefix as the mode contract', () => {
    expect(modeFromRouteId('gtfs_bus-59')).toBe('bus');
    expect(modeFromRouteId('gtfs_jeep-t101')).toBe('jeepney');
    expect(modeFromRouteId('uv-c20')).toBe('uv-express');
    expect(modeFromRouteId('ferry-prfsguadelupeescolta')).toBe('ferry');
  });

  it('maps the trike- family to the tricycle mode, namespaced or bare', () => {
    expect(modeFromRouteId('gtfs_trike-wilsonetrike')).toBe('tricycle');
    expect(modeFromRouteId('trike-wilsonetrike')).toBe('tricycle');
    // MOTIS namespaces with `gtfs_`; the suffix is lowercased like every family.
    expect(modeFromRouteId('gtfs_trike-WilsonETrike')).toBe('tricycle');
  });

  it('returns undefined for rail lines v1 has no fare mode for', () => {
    expect(modeFromRouteId('gtfs_rail-ss')).toBeUndefined();
    expect(modeFromRouteId('rail-mnc')).toBeUndefined();
    expect(modeFromRouteId('rail-mrt9')).toBeUndefined();
    expect(modeFromRouteId('taxi-1')).toBeUndefined();
  });

  it('prices only the MMDA PRFS ferry family, not long-distance ferries', () => {
    expect(modeFromRouteId('gtfs_ferry-prfsescoltapinagbuhatan')).toBe('ferry');
    expect(modeFromRouteId('ferry-prfsguadelupeescolta')).toBe('ferry');
    expect(modeFromRouteId('gtfs_ferry-manilacoron')).toBeUndefined();
    expect(modeFromRouteId('ferry-maniladavaocitygeneralsantosiloilomanila')).toBeUndefined();
  });
});

describe('plausibility guard', () => {
  function transitItinerary(
    distanceM: number,
    durationMin: number,
    mode: LegMode = 'bus',
  ): ItineraryDto {
    const startTime = '2026-11-02T08:00:00+08:00';
    const endTime = '2026-11-02T09:30:00+08:00';
    return {
      id: 'it-test',
      durationMin,
      startTime,
      endTime,
      transfers: 0,
      walkDistanceM: 0,
      modes: [mode],
      fare: {
        amount: 0,
        currency: 'PHP',
        confidence: 'official',
        effective_from: '2026-09-28',
        source_id: null,
        breakdown: [],
      },
      sources: ['osm'],
      legs: [
        {
          mode,
          from: { name: 'A', lat: 14.6, lon: 121.0 },
          to: { name: 'B', lat: 14.7, lon: 121.1 },
          startTime,
          endTime,
          durationMin,
          landmarkHint: null,
          distanceM,
          sourceIds: ['osm'],
        },
      ],
    };
  }

  it('flags the live 70 km-in-2-min through-bus shape as impossible', () => {
    const impossible = transitItinerary(70_231, 2);
    expect(isPlausibleItinerary(impossible)).toBe(false);
    const flagged = implausibleTransitLegs(impossible);
    expect(flagged).toHaveLength(1);
    expect(flagged[0]?.impliedSpeedKmh).toBeGreaterThan(1_000);
  });

  it('does not prune a legitimate long-distance provincial bus', () => {
    expect(MAX_TRANSIT_SPEED_KMH).toBe(120);
    // 100 km in 90 min = 67 km/h: a real provincial run.
    expect(isPlausibleItinerary(transitItinerary(100_000, 90))).toBe(true);
    // The observed Cubao-Balayan shape: 40.6 km claimed in 2 min.
    expect(isPlausibleItinerary(transitItinerary(40_625, 2))).toBe(false);
  });

  it('evaluates a sub-minute leg with a 30-second floor, not a division by zero', () => {
    expect(isPlausibleItinerary(transitItinerary(400, 0))).toBe(true); // 48 km/h
    expect(isPlausibleItinerary(transitItinerary(1_400, 0))).toBe(false); // 168 km/h
  });

  it('never flags a walk leg', () => {
    expect(isPlausibleItinerary(transitItinerary(10_000, 1, 'walk'))).toBe(true);
  });
});

describe('plausibility guard raw durations', () => {
  const context = {
    freeRideRouteIds: new Set<string>(),
    curatedLandmarks: new Map<string, readonly string[]>(),
    curatedRouteIds: new Set<string>(),
    communityRouteIds: new Set<string>(),
    tricycleTerminals: [],
  };

  /** Map one synthetic 2.1 km bus leg that really takes `durationSeconds`. */
  function mappedPlan(durationSeconds: number): ItineraryDto | undefined {
    const startMs = Date.parse('2026-11-02T08:00:00+08:00');
    const startTime = new Date(startMs).toISOString();
    const endTime = new Date(startMs + durationSeconds * 1_000).toISOString();
    return mapPlanItineraries(
      {
        itineraries: [
          {
            duration: durationSeconds,
            legs: [
              {
                mode: 'BUS',
                routeId: 'gtfs_bus-61',
                from: { name: 'A', lat: 14.6, lon: 121.0 },
                to: { name: 'B', lat: 14.7, lon: 121.1 },
                startTime,
                endTime,
                duration: durationSeconds,
                distance: 2_100,
              },
            ],
          },
        ],
      },
      context,
    )[0];
  }

  it('judges the raw 84 s, not the rounded 1 min (90 km/h kept, not 126 dropped)', () => {
    const itinerary = mappedPlan(84);
    expect(itinerary).toBeDefined();
    // The served DTO carries only the rounded minute, which would read 126 km/h.
    expect(itinerary?.legs[0]?.durationMin).toBe(1);
    expect(isPlausibleItinerary(itinerary!)).toBe(true);
  });

  it('still drops the same 2.1 km claimed in 60 s (126 km/h)', () => {
    const itinerary = mappedPlan(60);
    expect(itinerary).toBeDefined();
    expect(isPlausibleItinerary(itinerary!)).toBe(false);
  });
});

describe('decodePolyline', () => {
  it('decodes MOTIS precision-6 geometry and matches its own walk distance', () => {
    const leg = planFixture.itineraries[0].legs[0];
    const points = decodePolyline(leg.legGeometry.points, leg.legGeometry.precision);

    expect(points.length).toBeGreaterThan(1);
    expect(points[0][0]).toBeCloseTo(leg.from.lat, 4);
    expect(points[0][1]).toBeCloseTo(leg.from.lon, 4);
    // MOTIS snaps the encoded geometry to the road, so the final vertex is near
    // the stop but not necessarily identical to it.
    expect(points[points.length - 1][0]).toBeCloseTo(leg.to.lat, 3);
    expect(points[points.length - 1][1]).toBeCloseTo(leg.to.lon, 3);

    const lengthM = polylineLengthM(points);
    expect(Math.abs(lengthM - leg.distance)).toBeLessThan(10);
  });
});

describe('unsupported-mode gate and informal transfers', () => {
  const emptyContext = {
    freeRideRouteIds: new Set<string>(),
    curatedLandmarks: new Map<string, readonly string[]>(),
    curatedRouteIds: new Set<string>(),
    communityRouteIds: new Set<string>(),
    tricycleTerminals: [],
  };
  const start = '2026-11-02T08:00:00Z';

  function busLeg(routeId: string, from: string, to: string, distance = 5_000) {
    return {
      mode: 'BUS',
      routeId,
      routeShortName: routeId.split('-').pop(),
      from: { name: from, lat: 14.62, lon: 121.05 },
      to: { name: to, lat: 14.63, lon: 121.06 },
      startTime: start,
      endTime: start,
      duration: 600,
      distance,
    };
  }

  it('reports an unsupported rail itinerary instead of mapping it', () => {
    const { itineraries, unsupportedKeys } = mapPlanItinerariesDetailed(
      { itineraries: [{ startTime: start, legs: [busLeg('gtfs_rail-ss', 'A', 'B')] }] },
      emptyContext,
    );
    expect(itineraries).toEqual([]);
    expect(unsupportedKeys).toHaveLength(1);
  });

  it('reports a non-PRFS ferry itinerary as unsupported', () => {
    const { itineraries, unsupportedKeys } = mapPlanItinerariesDetailed(
      {
        itineraries: [{ startTime: start, legs: [busLeg('gtfs_ferry-manilacoron', 'A', 'B')] }],
      },
      emptyContext,
    );
    expect(itineraries).toEqual([]);
    expect(unsupportedKeys).toHaveLength(1);
  });

  it('keeps a PRFS ferry itinerary and prices it free', () => {
    const { itineraries } = mapPlanItinerariesDetailed(
      {
        itineraries: [
          {
            startTime: start,
            legs: [busLeg('gtfs_ferry-prfsescoltapinagbuhatan', 'A', 'B', 12_000)],
          },
        ],
      },
      emptyContext,
    );
    expect(itineraries).toHaveLength(1);
    const leg = itineraries[0]?.legs[0];
    expect(leg?.mode).toBe('ferry');
    expect(itineraries[0]?.fare.amount).toBe(0);
    expect(itineraries[0]?.fare.source_id).toBe('mmda-ferry');
  });

  it('marks a walk between two transit legs as an informal transfer', () => {
    const payload = {
      itineraries: [
        {
          duration: 2_000,
          startTime: start,
          endTime: start,
          transfers: 1,
          legs: [
            {
              mode: 'WALK',
              from: { name: 'START', lat: 14.61, lon: 121.05 },
              to: { name: 'A', lat: 14.62, lon: 121.05 },
              startTime: start,
              endTime: start,
              duration: 240,
              distance: 300,
            },
            busLeg('gtfs_bus-1', 'A', 'B'),
            {
              mode: 'WALK',
              from: { name: 'B', lat: 14.63, lon: 121.06 },
              to: { name: 'C', lat: 14.631, lon: 121.061 },
              startTime: start,
              endTime: start,
              duration: 180,
              distance: 150,
            },
            busLeg('gtfs_bus-2', 'C', 'END'),
          ],
        },
      ],
    };
    const itinerary = mapPlanItineraries(payload, emptyContext)[0];
    expect(itinerary?.legs).toHaveLength(4);
    expect(itinerary?.legs[0]?.informalTransfer).toBeUndefined();
    expect(itinerary?.legs[2]?.informalTransfer).toBe(true);
  });

  it('does not label a walk-only trip as an informal transfer', () => {
    const itinerary = mapPlanItineraries(
      {
        itineraries: [
          {
            startTime: start,
            legs: [
              {
                mode: 'WALK',
                from: { name: 'START', lat: 14.61, lon: 121.05 },
                to: { name: 'END', lat: 14.62, lon: 121.05 },
                startTime: start,
                endTime: start,
                duration: 240,
                distance: 300,
              },
            ],
          },
        ],
      },
      emptyContext,
    )[0];
    expect(itinerary?.legs[0]?.informalTransfer).toBeUndefined();
  });
});

describe('transit stop lists (R61)', () => {
  const emptyContext = {
    freeRideRouteIds: new Set<string>(),
    curatedLandmarks: new Map<string, readonly string[]>(),
    curatedRouteIds: new Set<string>(),
    communityRouteIds: new Set<string>(),
    tricycleTerminals: [],
  };
  const start = '2026-11-02T08:00:00Z';
  const end = '2026-11-02T08:30:00Z';

  function transitLeg(overrides: Record<string, unknown> = {}) {
    return {
      mode: 'SUBWAY',
      routeId: 'gtfs_rail-3',
      routeShortName: '3',
      displayName: 'MRT-3',
      headsign: 'Ayala',
      from: {
        name: 'Cubao',
        stopId: 'gtfs_rail-3:node:board',
        lat: 14.6194,
        lon: 121.0531,
        departure: '2026-11-02T08:02:00Z',
      },
      to: {
        name: 'Ayala',
        stopId: 'gtfs_rail-3:node:alight',
        lat: 14.5487,
        lon: 121.0275,
        arrival: '2026-11-02T08:28:00Z',
      },
      startTime: start,
      endTime: end,
      duration: 1_800,
      distance: 9_260,
      intermediateStops: [
        {
          name: 'Santolan-Annapolis',
          stopId: 'gtfs_rail-3:node:santolan',
          lat: 14.6075,
          lon: 121.0566,
          arrival: '2026-11-02T08:10:00Z',
          departure: '2026-11-02T08:10:00Z',
        },
        {
          name: 'Ortigas',
          stopId: 'gtfs_rail-3:node:ortigas',
          lat: 14.5873,
          lon: 121.0565,
          arrival: '2026-11-02T08:17:00Z',
          departure: '2026-11-02T08:18:00Z',
        },
      ],
      ...overrides,
    };
  }

  it('maps board first, intermediates in order, alight last with times', () => {
    const itinerary = mapPlanItineraries(
      { itineraries: [{ startTime: start, legs: [transitLeg()] }] },
      emptyContext,
    )[0];
    const stops = itinerary?.legs[0]?.stops;

    expect(stops?.map((stop) => stop.name)).toEqual([
      'Cubao',
      'Santolan-Annapolis',
      'Ortigas',
      'Ayala',
    ]);
    expect(stops?.[0]).toMatchObject({
      stopId: 'gtfs_rail-3:node:board',
      departureTime: '2026-11-02T08:02:00Z',
    });
    expect(stops?.[0]?.arrivalTime).toBeUndefined();
    expect(stops?.[1]).toMatchObject({
      stopId: 'gtfs_rail-3:node:santolan',
      arrivalTime: '2026-11-02T08:10:00Z',
      departureTime: '2026-11-02T08:10:00Z',
    });
    expect(stops?.[3]).toMatchObject({
      name: 'Ayala',
      stopId: 'gtfs_rail-3:node:alight',
      arrivalTime: '2026-11-02T08:28:00Z',
    });
    expect(stops?.[3]?.departureTime).toBeUndefined();
  });

  it('deduplicates by stop id and keeps the alight stop pinned last', () => {
    const itinerary = mapPlanItineraries(
      {
        itineraries: [
          {
            startTime: start,
            legs: [
              transitLeg({
                intermediateStops: [
                  // Same served stop as the board endpoint.
                  {
                    name: 'Cubao',
                    stopId: 'gtfs_rail-3:node:board',
                    lat: 14.6194,
                    lon: 121.0531,
                  },
                  {
                    name: 'Ortigas',
                    stopId: 'gtfs_rail-3:node:ortigas',
                    lat: 14.5873,
                    lon: 121.0565,
                  },
                  // Same served stop as the alight endpoint: must not displace it.
                  {
                    name: 'Ayala',
                    stopId: 'gtfs_rail-3:node:alight',
                    lat: 14.5487,
                    lon: 121.0275,
                  },
                ],
              }),
            ],
          },
        ],
      },
      emptyContext,
    )[0];

    expect(itinerary?.legs[0]?.stops?.map((stop) => stop.name)).toEqual([
      'Cubao',
      'Ortigas',
      'Ayala',
    ]);
  });

  it('deduplicates by name and coordinates when the router sends no stop id', () => {
    const itinerary = mapPlanItineraries(
      {
        itineraries: [
          {
            startTime: start,
            legs: [
              transitLeg({
                from: { name: 'Cubao', lat: 14.6194, lon: 121.0531, departure: start },
                to: {
                  name: 'Ayala',
                  lat: 14.5487,
                  lon: 121.0275,
                  arrival: '2026-11-02T08:28:00Z',
                },
                intermediateStops: [
                  { name: 'Cubao', lat: 14.6194, lon: 121.0531 },
                  { name: 'Ortigas', lat: 14.5873, lon: 121.0565 },
                  { name: 'Ayala', lat: 14.5487, lon: 121.0275 },
                ],
              }),
            ],
          },
        ],
      },
      emptyContext,
    )[0];

    const stops = itinerary?.legs[0]?.stops;
    expect(stops?.map((stop) => stop.name)).toEqual(['Cubao', 'Ortigas', 'Ayala']);
    expect(stops?.every((stop) => stop.stopId === undefined)).toBe(true);
    // The alight endpoint still keeps its role: last row, arrival only.
    expect(stops?.[2]?.arrivalTime).toBe('2026-11-02T08:28:00Z');
  });

  it('omits stops when intermediateStops is an empty list', () => {
    const itinerary = mapPlanItineraries(
      {
        itineraries: [
          {
            startTime: start,
            legs: [transitLeg({ intermediateStops: [] })],
          },
        ],
      },
      emptyContext,
    )[0];

    expect(itinerary?.legs[0]?.mode).toBe('mrt3');
    expect(itinerary?.legs[0]).not.toHaveProperty('stops');
  });

  it('omits stops when every intermediate stop is malformed', () => {
    const itinerary = mapPlanItineraries(
      {
        itineraries: [
          {
            startTime: start,
            legs: [
              transitLeg({
                intermediateStops: [
                  null,
                  { name: 'Name only' },
                  { lat: 14.6, lon: 121.0 },
                  'not-an-object',
                ],
              }),
            ],
          },
        ],
      },
      emptyContext,
    )[0];

    expect(itinerary?.legs[0]?.mode).toBe('mrt3');
    expect(itinerary?.legs[0]).not.toHaveProperty('stops');
  });

  it('falls back to the leg start and end when MOTIS omits endpoint times', () => {
    const itinerary = mapPlanItineraries(
      {
        itineraries: [
          {
            startTime: start,
            legs: [
              transitLeg({
                from: {
                  name: 'Cubao',
                  stopId: 'gtfs_rail-3:node:board',
                  lat: 14.6194,
                  lon: 121.0531,
                },
                to: {
                  name: 'Ayala',
                  stopId: 'gtfs_rail-3:node:alight',
                  lat: 14.5487,
                  lon: 121.0275,
                },
              }),
            ],
          },
        ],
      },
      emptyContext,
    )[0];

    const stops = itinerary?.legs[0]?.stops;
    expect(stops?.[0]?.departureTime).toBe(start);
    expect(stops?.[0]?.arrivalTime).toBeUndefined();
    expect(stops?.at(-1)?.arrivalTime).toBe(end);
    expect(stops?.at(-1)?.departureTime).toBeUndefined();
  });

  it('omits stops on a walk leg', () => {
    const itinerary = mapPlanItineraries(
      {
        itineraries: [
          {
            startTime: start,
            legs: [
              {
                mode: 'WALK',
                from: { name: 'START', lat: 14.61, lon: 121.05 },
                to: { name: 'END', lat: 14.62, lon: 121.05 },
                startTime: start,
                endTime: end,
                duration: 600,
                distance: 300,
              },
            ],
          },
        ],
      },
      emptyContext,
    )[0];

    expect(itinerary?.legs[0]?.mode).toBe('walk');
    expect(itinerary?.legs[0]).not.toHaveProperty('stops');
  });

  it('still maps a response whose legs carry no intermediateStops field', () => {
    const leg = transitLeg();
    delete (leg as { intermediateStops?: unknown }).intermediateStops;

    const itinerary = mapPlanItineraries(
      { itineraries: [{ startTime: start, legs: [leg] }] },
      emptyContext,
    )[0];

    expect(itinerary?.legs[0]?.mode).toBe('mrt3');
    expect(itinerary?.legs[0]).not.toHaveProperty('stops');
  });

  it('maps the checked-in MOTIS fixture rail stops with the alight stop last', () => {
    const itinerary = mapPlanItineraries(planFixture, emptyContext).find((candidate) =>
      candidate.legs.some((leg) => leg.mode === 'mrt3'),
    );
    const railLeg = itinerary?.legs.find((leg) => leg.mode === 'mrt3');

    // The live-shaped fixture has 8 intermediate stops; the DTO adds the board
    // and alight endpoints around them.
    expect(railLeg?.stops).toHaveLength(10);
    expect(railLeg?.stops?.at(0)?.name).toBe('Platform 793338664');
    expect(railLeg?.stops?.at(-1)?.name).toBe('Ayala');
    expect(railLeg?.stops?.at(-1)?.arrivalTime).toBe('2026-11-02T00:36:00Z');
  });
});

describe('leg geometry carry-through', () => {
  const emptyContext = {
    freeRideRouteIds: new Set<string>(),
    curatedLandmarks: new Map<string, readonly string[]>(),
    curatedRouteIds: new Set<string>(),
    communityRouteIds: new Set<string>(),
    tricycleTerminals: [],
  };
  const start = '2026-11-02T08:00:00Z';
  const end = '2026-11-02T08:30:00Z';

  function walkLeg(overrides: Record<string, unknown> = {}) {
    return {
      mode: 'WALK',
      from: { name: 'START', lat: 14.555813, lon: 121.022334 },
      to: { name: 'END', lat: 14.554013, lon: 121.023973 },
      startTime: start,
      endTime: end,
      duration: 600,
      distance: 300,
      ...overrides,
    };
  }

  function mapSingleLeg(legGeometry: unknown): ItineraryDto | undefined {
    return mapPlanItineraries(
      { itineraries: [{ startTime: start, legs: [walkLeg({ legGeometry })] }] },
      emptyContext,
    )[0];
  }

  it('copies the fixture leg geometry through untouched at precision 6', () => {
    const fixtureGeometry = planFixture.itineraries[0].legs[0].legGeometry;
    const itinerary = mapPlanItineraries(planFixture, emptyContext)[0];
    const geometry = itinerary?.legs[0]?.geometry;

    expect(geometry).toEqual({ points: fixtureGeometry.points, precision: 6 });
    // The copied encoding is the same drawable shape the API measured: decoding
    // it again must yield more than the two endpoint vertices.
    expect(decodePolyline(geometry!.points, geometry!.precision).length).toBeGreaterThan(2);
  });

  it('leaves the additive field absent when MOTIS sends no legGeometry', () => {
    const itinerary = mapSingleLeg(undefined);
    expect(itinerary?.legs[0]?.mode).toBe('walk');
    expect(itinerary?.legs[0]).not.toHaveProperty('geometry');
  });

  it('leaves the additive field absent for malformed or undrawable geometry', () => {
    const malformed: unknown[] = [
      'not-an-object',
      { precision: 6 }, // no points
      { points: '', precision: 6 }, // empty encoding
      { points: 42, precision: 6 }, // non-string encoding
      { points: 'AA', precision: 6 }, // decodes to one vertex, not a line
    ];
    for (const legGeometry of malformed) {
      const itinerary = mapSingleLeg(legGeometry);
      expect(itinerary?.legs[0], JSON.stringify(legGeometry)).not.toHaveProperty('geometry');
    }
  });

  it('falls back to the polyline default precision 5 when precision is invalid', () => {
    const points = planFixture.itineraries[0].legs[0].legGeometry.points;
    for (const precision of [undefined, 'six', 6.5, -1, 12]) {
      const itinerary = mapSingleLeg({ points, precision });
      expect(itinerary?.legs[0]?.geometry).toEqual({ points, precision: 5 });
    }
  });
});

describe('tricycle legs with unpublished fares', () => {
  const emptyContext: MapContext = {
    freeRideRouteIds: new Set<string>(),
    curatedLandmarks: new Map<string, readonly string[]>(),
    curatedRouteIds: new Set<string>(),
    communityRouteIds: new Set<string>(),
    tricycleTerminals: [],
  };
  const start = '2026-11-02T08:00:00Z';
  const end = '2026-11-02T08:30:00Z';
  const FROM = { name: 'START', lat: 14.6195, lon: 121.0528 };
  const TO = { name: 'STOP', lat: 14.6185, lon: 121.0528 };

  function walkLeg(): Record<string, unknown> {
    return {
      mode: 'WALK',
      from: FROM,
      to: TO,
      startTime: start,
      endTime: start,
      duration: 240,
      distance: 200,
    };
  }

  function jeepLeg(): Record<string, unknown> {
    return {
      mode: 'BUS',
      routeId: 'gtfs_jeep-t101',
      routeShortName: 'T101',
      displayName: 'T101',
      from: FROM,
      to: { name: 'JEEP END', lat: 14.64, lon: 121.07 },
      startTime: start,
      endTime: end,
      duration: 900,
      distance: 5_000,
    };
  }

  function trikeLeg(): Record<string, unknown> {
    return {
      mode: 'BUS',
      routeId: 'gtfs_trike-wilsonetrike',
      routeShortName: 'Wilson E-trike',
      displayName: 'Wilson E-trike',
      from: TO,
      to: { name: 'TRIKE END', lat: 14.625, lon: 121.06 },
      startTime: start,
      endTime: end,
      duration: 600,
      distance: 3_000,
    };
  }

  function mapOne(
    legs: readonly unknown[],
    context: MapContext = emptyContext,
  ): ItineraryDto | undefined {
    return mapPlanItineraries(
      { itineraries: [{ startTime: start, legs }] },
      context,
    )[0];
  }

  it('maps a trike id to tricycle and marks the fare as unpublished', () => {
    const itinerary = mapOne([walkLeg(), trikeLeg()]);
    const trike = itinerary?.legs[1];

    expect(trike?.mode).toBe('tricycle');
    expect(trike?.fareNotPublished).toBe(true);
    expect(itinerary?.fareIncomplete).toBe(true);
    expect(itinerary?.fare.amount).toBe(0);
    expect(itinerary?.fare.breakdown).toEqual([]);
    // The additive marker stays off walk legs: they are not transit legs.
    expect(itinerary?.legs[0]).not.toHaveProperty('fareNotPublished');
  });

  it('sums only the priced legs, never the jeepney matrix for a tricycle leg', () => {
    const jeepOnly = mapOne([jeepLeg()]);
    const mixed = mapOne([jeepLeg(), trikeLeg()]);

    expect(jeepOnly?.fare.amount).toBeGreaterThan(0);
    expect(jeepOnly?.fareIncomplete).toBeUndefined();
    expect(mixed?.fareIncomplete).toBe(true);
    expect(mixed?.fare.amount).toBe(jeepOnly?.fare.amount);
    expect(mixed?.fare.breakdown).toEqual(jeepOnly?.fare.breakdown);
  });

  it('leaves a fully priced itinerary unchanged', () => {
    const itinerary = mapOne([walkLeg(), jeepLeg(), walkLeg()]);

    expect(itinerary?.fareIncomplete).toBeUndefined();
    expect(itinerary?.legs.every((leg) => !('fareNotPublished' in leg))).toBe(true);
  });
});

describe('tricycle terminal hints on walk legs', () => {
  const start = '2026-11-02T08:00:00Z';
  const end = '2026-11-02T08:30:00Z';
  const WALK_START = { name: 'START', lat: 14.6195, lon: 121.0528 };

  function contextWith(
    terminals: MapContext['tricycleTerminals'],
  ): MapContext {
    return {
      freeRideRouteIds: new Set<string>(),
      curatedLandmarks: new Map<string, readonly string[]>(),
      curatedRouteIds: new Set<string>(),
      communityRouteIds: new Set<string>(),
      tricycleTerminals: terminals,
    };
  }

  function terminalAt(
    name: string,
    lat: number,
    lon = 121.0528,
  ): MapContext['tricycleTerminals'][number] {
    return { name, lat, lon };
  }

  /** Whole-metre north offset from the walk start (same sphere as `haversineM`). */
  const METRES_PER_DEGREE_LAT = (Math.PI / 180) * 6_371_000;

  function terminalAtDistance(distanceM: number): MapContext['tricycleTerminals'][number] {
    return terminalAt(
      `Terminal at ${distanceM} m`,
      WALK_START.lat + distanceM / METRES_PER_DEGREE_LAT,
    );
  }

  function walkLeg(
    from = WALK_START,
    to = { name: 'STOP', lat: 14.6185, lon: 121.0528 },
  ): Record<string, unknown> {
    return {
      mode: 'WALK',
      from,
      to,
      startTime: start,
      endTime: start,
      duration: 240,
      distance: 200,
    };
  }

  function trikeLeg(): Record<string, unknown> {
    return {
      mode: 'BUS',
      routeId: 'gtfs_trike-wilsonetrike',
      routeShortName: 'Wilson E-trike',
      from: WALK_START,
      to: { name: 'FAR', lat: 14.625, lon: 121.06 },
      startTime: start,
      endTime: end,
      duration: 600,
      distance: 3_000,
    };
  }

  function mapOne(
    legs: readonly unknown[],
    context: MapContext,
  ): ItineraryDto | undefined {
    return mapPlanItineraries(
      { itineraries: [{ startTime: start, legs }] },
      context,
    )[0];
  }

  it('attaches the terminal name and rounded distance at ~120 m', () => {
    const itinerary = mapOne(
      [walkLeg()],
      contextWith([terminalAt('Wilson E-trike Terminal', 14.62058)]),
    );

    expect(itinerary?.legs[0]?.tricycleHint).toEqual({
      terminalName: 'Wilson E-trike Terminal',
      distanceM: 120,
    });
  });

  it('pins the 300 m hint boundary: 299 m and 300 m hint, 301 m does not', () => {
    for (const [distanceM, expected] of [
      [299, true],
      [300, true],
      [301, false],
    ] as const) {
      const itinerary = mapOne(
        [walkLeg()],
        contextWith([terminalAtDistance(distanceM)]),
      );
      const hint = itinerary?.legs[0]?.tricycleHint;
      if (expected) {
        expect(hint, `${distanceM} m must be inside the radius`).toBeDefined();
        expect(hint?.distanceM).toBe(distanceM);
      } else {
        expect(hint, `${distanceM} m must be outside the radius`).toBeUndefined();
      }
    }
  });

  it('prefers the nearest terminal when more than one is in range', () => {
    const itinerary = mapOne(
      [walkLeg()],
      contextWith([
        terminalAt('Far Terminal', 14.62175),
        terminalAt('Near Terminal', 14.62058),
      ]),
    );

    expect(itinerary?.legs[0]?.tricycleHint).toEqual({
      terminalName: 'Near Terminal',
      distanceM: 120,
    });
  });

  it('hints from the walk endpoint that is close, start or end', () => {
    const itinerary = mapOne(
      [walkLeg({ name: 'START', lat: 14.61, lon: 121.0528 })],
      contextWith([terminalAt('End Terminal', 14.61958)]),
    );

    expect(itinerary?.legs[0]?.tricycleHint).toEqual({
      terminalName: 'End Terminal',
      distanceM: 120,
    });
  });

  it('uses a generic label for a terminal published without a name', () => {
    const itinerary = mapOne(
      [walkLeg()],
      contextWith([terminalAt('', 14.62058)]),
    );

    expect(itinerary?.legs[0]?.tricycleHint?.terminalName).toBe('Tricycle terminal');
  });

  it('never attaches a hint to a transit leg', () => {
    const itinerary = mapOne(
      [trikeLeg()],
      contextWith([terminalAt('Wilson E-trike Terminal', 14.62058)]),
    );

    expect(itinerary?.legs[0]?.mode).toBe('tricycle');
    expect(itinerary?.legs[0]).not.toHaveProperty('tricycleHint');
  });

  it('leaves a walk unhinted when no terminal artifact was loaded', () => {
    const itinerary = mapOne([walkLeg()], contextWith([]));

    expect(itinerary?.legs[0]?.mode).toBe('walk');
    expect(itinerary?.legs[0]).not.toHaveProperty('tricycleHint');
  });
});

describe('P2P services are served but never priced as an ordinary city bus', () => {
  const emptyContext: MapContext = {
    freeRideRouteIds: new Set<string>(),
    curatedLandmarks: new Map<string, readonly string[]>(),
    curatedRouteIds: new Set<string>(),
    communityRouteIds: new Set<string>(),
    tricycleTerminals: [],
  };
  const start = '2026-11-02T08:00:00Z';
  const end = '2026-11-02T08:30:00Z';
  const FROM = { name: 'START', lat: 14.5515, lon: 121.0148 };
  const TO = { name: 'STOP', lat: 14.441, lon: 121.013 };

  function busLeg(
    displayName: string,
    headsign?: string,
    routeLongName?: string,
  ): Record<string, unknown> {
    return {
      mode: 'BUS',
      routeId: 'gtfs_bus-p29',
      routeShortName: 'P29',
      displayName,
      routeLongName,
      headsign,
      from: FROM,
      to: TO,
      startTime: start,
      endTime: end,
      duration: 1_800,
      distance: 12_000,
    };
  }

  function mapOne(
    displayName: string,
    headsign?: string,
    routeLongName?: string,
  ): ItineraryDto | undefined {
    return mapPlanItineraries(
      { itineraries: [{ startTime: start, legs: [busLeg(displayName, headsign, routeLongName)] }] },
      emptyContext,
    )[0];
  }

  it('marks a P2P-labelled bus leg fareNotPublished and excludes it from the sum', () => {
    // OSM tags P2P shuttles with network=P2P and a "P2P" label; GTFS keeps them
    // as bus- route ids, so the label is the only machine-readable signal. A
    // city-bus price here would state a fare no operator publishes (R48).
    const itinerary = mapOne('Greenbelt 1-Las Piñas P2P');
    expect(itinerary?.legs[0]?.mode).toBe('bus');
    expect(itinerary?.legs[0]?.fareNotPublished).toBe(true);
    expect(itinerary?.fareIncomplete).toBe(true);
    expect(itinerary?.fare.amount).toBe(0);
    expect(itinerary?.fare.breakdown).toEqual([]);
  });

  it('detects the P2P token in the headsign too', () => {
    const itinerary = mapOne('Greenbelt 1-Las Piñas', 'P2P via Skyway');
    expect(itinerary?.legs[0]?.fareNotPublished).toBe(true);
    expect(itinerary?.fareIncomplete).toBe(true);
  });

  it('detects the P2P token in the route long name, where MOTIS publishes it', () => {
    // Real MOTIS v6 shape for the OSM-mapped P2P shuttles (probed 2026-11-05 on
    // the PITX–Baguio P2P): the short/display name is the route ref and the
    // only "P2P" token is in the GTFS route long name. Checking the other
    // labels alone priced every one of the 33 as an ordinary city bus (R49).
    const itinerary = mapOne('P50', 'Baguio City', 'PITX–Baguio City P2P (outbound)');
    expect(itinerary?.legs[0]?.fareNotPublished).toBe(true);
    expect(itinerary?.fareIncomplete).toBe(true);
    expect(itinerary?.fare.amount).toBe(0);
    expect(itinerary?.fare.breakdown).toEqual([]);
  });

  it('prices an ordinary bus leg with the documented city-bus matrix', () => {
    // A long name without the standalone P2P token stays an ordinary bus: the
    // token is delimited, never inferred from a route serving a P2P corridor.
    const itinerary = mapOne('P50', 'Baguio City', 'PITX–Baguio City (outbound)');
    expect(itinerary?.legs[0]?.fareNotPublished).toBeUndefined();
    expect(itinerary?.fareIncomplete).toBeUndefined();
    expect(itinerary?.fare.amount).toBeGreaterThan(0);
  });
});

describe('community route provenance', () => {
  const start = '2026-11-02T08:00:00Z';

  function jeepneyLeg(routeId: string) {
    return {
      mode: 'BUS',
      routeId,
      routeShortName: routeId.split('-').pop(),
      from: { name: 'Bagong Silang', lat: 14.75, lon: 121.05 },
      to: { name: 'Novaliches', lat: 14.72, lon: 121.03 },
      startTime: start,
      endTime: start,
      duration: 600,
      distance: 4_200,
    };
  }

  function context(overrides: Partial<MapContext>): MapContext {
    return {
      freeRideRouteIds: new Set<string>(),
      curatedLandmarks: new Map<string, readonly string[]>(),
      curatedRouteIds: new Set<string>(),
      communityRouteIds: new Set<string>(),
      tricycleTerminals: [],
      ...overrides,
    };
  }

  it('attributes a community-added route to crowd-reports, not the OSM Wiki inventory', () => {
    const [itinerary] = mapPlanItineraries(
      { itineraries: [{ duration: 600, legs: [jeepneyLeg('gtfs_jeep-T123')] }] },
      context({ communityRouteIds: new Set(['jeep-t123']) }),
    );

    const sourceIds = itinerary?.legs[0]?.sourceIds ?? [];
    expect(sourceIds).toEqual(expect.arrayContaining(['osm', 'crowd-reports']));
    expect(sourceIds).not.toContain('osm-wiki-jeepney');
  });

  it('keeps the curated dataset and adds crowd-reports for a corrected route', () => {
    const [itinerary] = mapPlanItineraries(
      { itineraries: [{ duration: 600, legs: [jeepneyLeg('gtfs_jeep-T101')] }] },
      context({
        curatedRouteIds: new Set(['jeep-t101']),
        communityRouteIds: new Set(['jeep-t101']),
      }),
    );

    expect(itinerary?.legs[0]?.sourceIds).toEqual(
      expect.arrayContaining(['osm', 'osm-wiki-jeepney', 'crowd-reports']),
    );
  });
});
