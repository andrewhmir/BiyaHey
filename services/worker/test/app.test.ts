import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { Env } from '../src/env.js';
import { createTestWorker } from './helpers/worker.js';

const env = {
  ENVIRONMENT: 'development',
  PUBLIC_ORIGIN: 'http://localhost:8788',
} as unknown as Env;

describe('worker app', () => {
  it('answers the liveness probe', async () => {
    const response = await buildApp().request('http://localhost/api/health', {}, env);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      service: 'biyahey-worker',
      environment: 'development',
    });
  });

  it('uses the documented error envelope for an unknown API route', async () => {
    const response = await buildApp().request('http://localhost/api/nope', {}, env);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: 'NOT_FOUND', message: 'Unknown API route' },
    });
  });

  it('sets nosniff on API responses', async () => {
    const response = await buildApp().request('http://localhost/api/health', {}, env);
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('answers a CORS preflight only for an allowed origin', async () => {
    const allowed = await buildApp().request(
      'http://localhost/api/health',
      { method: 'OPTIONS', headers: { origin: 'http://localhost:5173' } },
      env,
    );
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');

    const denied = await buildApp().request(
      'http://localhost/api/health',
      { method: 'OPTIONS', headers: { origin: 'https://evil.example' } },
      env,
    );
    expect(denied.status).toBe(204);
    expect(denied.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('allows the dev-only Access bypass header on a local preflight', async () => {
    const response = await buildApp().request(
      'http://localhost/api/admin/me',
      {
        method: 'OPTIONS',
        headers: {
          origin: 'http://localhost:5173',
          'access-control-request-headers': 'x-biyahey-dev-email',
        },
      },
      env,
    );
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(response.headers.get('access-control-allow-headers')).toContain('x-biyahey-dev-email');
  });

  it('does not allow the dev-only header outside development', async () => {
    const production = { ENVIRONMENT: 'production', PUBLIC_ORIGIN: 'https://app.example' } as unknown as Env;
    const response = await buildApp().request(
      'https://app.example/api/admin/me',
      {
        method: 'OPTIONS',
        headers: {
          origin: 'https://app.example',
          'access-control-request-headers': 'x-biyahey-dev-email',
        },
      },
      production,
    );
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-headers') ?? '').not.toContain(
      'x-biyahey-dev-email',
    );
  });

  it('answers a wildcard preflight for the public developer API', async () => {
    const response = await buildApp().request(
      'http://localhost/api/v1/routes',
      {
        method: 'OPTIONS',
        headers: {
          origin: 'https://third-party.example',
          'access-control-request-headers': 'if-none-match',
        },
      },
      env,
    );
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(response.headers.get('access-control-allow-headers')).toContain('If-None-Match');
  });
});

describe('worker runtime (Miniflare)', () => {
  it('executes the bundled Worker with platform bindings', async () => {
    const { mf, dispose } = await createTestWorker();
    try {
      const response = await mf.dispatchFetch('http://localhost/api/health');
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ ok: true, service: 'biyahey-worker' });
    } finally {
      await dispose();
    }
  });
});
