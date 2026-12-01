import { describe, expect, it } from 'vitest';
import type { PinnedPlaceDto } from '@biyahey/shared';
import { buildApp } from '../src/app.js';

interface ErrorBody {
  error?: { code: string; message: string };
}

describe('GET /reverse-geocode', () => {
  it('test_missing_or_bad_coordinates_is_400', async () => {
    let calls = 0;
    const app = buildApp({
      motisFetch: async () => {
        calls += 1;
        return [];
      },
    });

    const urls = [
      '/reverse-geocode',
      '/reverse-geocode?lat=14.59',
      '/reverse-geocode?lat=abc&lon=120.98',
      '/reverse-geocode?lat=91&lon=120.98',
      '/reverse-geocode?lat=14.59&lon=181',
    ];
    for (const url of urls) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(400);
      expect((res.json() as ErrorBody).error?.code, url).toBe('INVALID_BODY');
    }
    // A malformed query never reaches the router; the local check is the whole
    // answer, so a deployed BFF cannot turn a client typo into router load.
    expect(calls).toBe(0);
    await app.close();
  });

  it('test_returns_nearest_named_feature_and_default_area', async () => {
    let requestedUrl = '';
    const app = buildApp({
      motisFetch: async (url) => {
        requestedUrl = url;
        return [
          {
            type: 'PLACE',
            name: 'Security Bank',
            lat: 14.59,
            lon: 120.98,
            areas: [{ name: 'Quiapo', adminLevel: 8, default: true }],
          },
        ];
      },
    });

    const res = await app.inject({
      method: 'GET',
      url: '/reverse-geocode?lat=14.59&lon=120.98',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      lat: 14.59,
      lon: 120.98,
      name: 'Security Bank',
      locality: 'Quiapo',
    });
    // MOTIS 2.11.4 reads the position as `place=<lat>,<lon>`; `lat`/`lon`
    // parameters are a 400 upstream, so the client must wrap it in `place`.
    expect(new URL(requestedUrl).searchParams.get('place')).toBe('14.59,120.98');
    await app.close();
  });

  it('test_empty_result_is_200_with_nulls', async () => {
    const app = buildApp({ motisFetch: async () => [] });

    const res = await app.inject({
      method: 'GET',
      url: '/reverse-geocode?lat=14.59&lon=120.98',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      lat: 14.59,
      lon: 120.98,
      name: null,
      locality: null,
    });
    await app.close();
  });

  it('test_upstream_failure_is_200_with_nulls', async () => {
    const app = buildApp({
      motisFetch: async () => {
        throw new Error('connect ECONNREFUSED 127.0.0.1:8080');
      },
    });

    const res = await app.inject({
      method: 'GET',
      url: '/reverse-geocode?lat=14.59&lon=120.98',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      lat: 14.59,
      lon: 120.98,
      name: null,
      locality: null,
    });
    await app.close();
  });

  it('test_returns_the_requested_coordinates', async () => {
    const app = buildApp({
      motisFetch: async () => [
        {
          type: 'PLACE',
          name: 'Security Bank',
          // The nearest named feature is not exactly the pinned point; the
          // response must still describe the request, not the feature.
          lat: 14.59,
          lon: 120.98,
          areas: [{ name: 'Quiapo', adminLevel: 8, default: true }],
        },
      ],
    });

    const res = await app.inject({
      method: 'GET',
      url: '/reverse-geocode?lat=14.6&lon=121',
    });
    const body = res.json() as PinnedPlaceDto;
    expect(res.statusCode).toBe(200);
    expect(body.lat).toBe(14.6);
    expect(body.lon).toBe(121);
    expect(body.name).toBe('Security Bank');
    expect(body.locality).toBe('Quiapo');
    await app.close();
  });

  it('test_is_cached_for_a_minute', async () => {
    const app = buildApp({ motisFetch: async () => [] });

    const res = await app.inject({
      method: 'GET',
      url: '/reverse-geocode?lat=14.59&lon=120.98',
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    await app.close();
  });
});
