/**
 * Planner proxy tests.
 *
 * The four MOTIS-backed paths must reach the VPS BFF through the Tunnel exactly
 * as the PWA sent them — same method, query, body and the headers the BFF reads
 * — and bring the BFF's status and caching headers back untouched. Failure is
 * the documented 502 envelope, never a thrown 500, because the planner is
 * optional infrastructure.
 *
 * `fetch` is stubbed rather than stood up as a server: the proxy's contract is
 * the outbound request and the inbound response, and a stub can assert both.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import type { Env } from '../src/env.js';
import {
  PLANNER_PROXY_PATHS,
  PLANNER_PROXY_TIMEOUT_MS,
  ROUTER_SECRET_HEADER,
} from '../src/middleware/proxy.js';

const ROUTER_URL = 'http://router.internal:8787';

const env = {
  ENVIRONMENT: 'development',
  PUBLIC_ORIGIN: 'http://localhost:8788',
  ROUTER_URL,
} as unknown as Env;

type FetchCall = [input: string | URL | Request, init?: RequestInit];

type FetchImpl = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

function stubFetch(impl: FetchImpl): ReturnType<typeof vi.fn> {
  const mock = vi.fn(impl);
  vi.stubGlobal('fetch', mock);
  return mock;
}

async function forward(path: string, init?: RequestInit): Promise<Response> {
  return buildApp().request(`http://localhost${path}`, init, env);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('planner proxy', () => {
  it('forwards a POST body, path and headers, and passes the response through', async () => {
    const upstreamBody = JSON.stringify({ itineraries: [{ duration: 900 }] });
    const mock = stubFetch(
      async () =>
        new Response(upstreamBody, {
          status: 201,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'public, max-age=30',
            etag: 'W/"planner-1"',
          },
        }),
    );

    const requestBody = JSON.stringify({ from: { lat: 14.6, lon: 121 } });
    const response = await forward('/api/plan', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'if-none-match': 'W/"planner-0"',
      },
      body: requestBody,
    });

    const call = mock.mock.calls[0] as FetchCall | undefined;
    expect(call).toBeDefined();
    const [target, init] = call as FetchCall;
    expect(target).toBe(`${ROUTER_URL}/plan`);
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(requestBody);
    const sent = init?.headers as Headers;
    expect(sent.get('content-type')).toBe('application/json');
    expect(sent.get('accept')).toBe('application/json');
    expect(sent.get('if-none-match')).toBe('W/"planner-0"');

    expect(response.status).toBe(201);
    expect(await response.text()).toBe(upstreamBody);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('public, max-age=30');
    expect(response.headers.get('etag')).toBe('W/"planner-1"');
  });

  it('forwards GET query strings on every proxied path without the /api prefix', async () => {
    const mock = stubFetch(async () => new Response('{}', { status: 200 }));

    const cases = [
      ['/api/search?q=quiapo&limit=3', '/search?q=quiapo&limit=3'],
      ['/api/route-sketch', '/route-sketch'],
      ['/api/reverse-geocode?lat=14.6&lon=121.0', '/reverse-geocode?lat=14.6&lon=121.0'],
      ['/api/plan', '/plan'],
    ] as const;
    for (const [path] of cases) {
      const response = await forward(path);
      expect(response.status).toBe(200);
    }

    const targets = mock.mock.calls.map((call) => (call as FetchCall)[0]);
    expect(targets).toEqual(cases.map(([, target]) => `${ROUTER_URL}${target}`));
  });

  it('preserves a non-2xx upstream status and body', async () => {
    stubFetch(
      async () =>
        new Response(JSON.stringify({ error: { code: 'ROUTER_ERROR', message: 'bad' } }), {
          status: 422,
          headers: { 'content-type': 'application/json' },
        }),
    );
    const response = await forward('/api/plan', { method: 'POST', body: '{}' });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: { code: 'ROUTER_ERROR', message: 'bad' },
    });
  });

  it('passes an edge rejection (401/403) through instead of masking it', async () => {
    // The Tunnel edge answers 401/403 when the shared-secret header is missing
    // or wrong; that is an operator-facing signal, not a retryable outage.
    for (const status of [401, 403]) {
      stubFetch(async () => new Response('denied', { status }));
      const response = await forward('/api/search?q=x');
      expect(response.status, String(status)).toBe(status);
    }
  });

  it('answers 502 ROUTER_UNAVAILABLE when the planner fetch fails', async () => {
    stubFetch(async () => {
      throw new TypeError('fetch failed');
    });
    const response = await forward('/api/plan', { method: 'POST', body: '{}' });
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({
      error: { code: 'ROUTER_UNAVAILABLE' },
    });
  });

  it('times out after nine seconds and answers 502', async () => {
    vi.useFakeTimers();
    const mock = stubFetch(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          // Never answer on its own: only the proxy's abort signal ends this.
          const signal = init?.signal;
          if (signal === undefined || signal === null) {
            reject(new Error('the proxy must send an abort signal'));
            return;
          }
          signal.addEventListener('abort', () =>
            reject(new DOMException('The operation was aborted.', 'AbortError')),
          );
        }),
    );

    const pending = forward('/api/search?q=x');
    // Let Hono's middleware chain reach the fetch call (and register its timer).
    for (let i = 0; i < 50; i += 1) await Promise.resolve();
    expect(mock).toHaveBeenCalledTimes(1);
    expect((mock.mock.calls[0] as FetchCall)[1]?.signal).toBeDefined();
    await vi.advanceTimersByTimeAsync(PLANNER_PROXY_TIMEOUT_MS);

    const response = await pending;
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({
      error: { code: 'ROUTER_UNAVAILABLE' },
    });
  });

  it('answers 502 with a configuration message when ROUTER_URL is unset', async () => {
    const mock = stubFetch(async () => new Response('{}', { status: 200 }));
    const response = await buildApp().request(
      'http://localhost/api/plan',
      { method: 'POST', body: '{}' },
      { ENVIRONMENT: 'development' } as unknown as Env,
    );
    expect(response.status).toBe(502);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('ROUTER_UNAVAILABLE');
    expect(body.error.message).toContain('ROUTER_URL');
    expect(mock).not.toHaveBeenCalled();
  });

  it('sends the shared-secret header only when ROUTER_SHARED_SECRET is configured', async () => {
    const mock = stubFetch(async () => new Response('{}', { status: 200 }));

    // Unset (local/dev): the upstream request is unchanged.
    await forward('/api/search?q=x');
    expect(((mock.mock.calls[0] as FetchCall)[1]?.headers as Headers).get(ROUTER_SECRET_HEADER)).toBeNull();

    // Configured (staging/production): every proxied request carries it.
    const withSecret = {
      ...env,
      ROUTER_SHARED_SECRET: 's3cret-value',
    } as unknown as Env;
    await buildApp().request('http://localhost/api/plan', { method: 'POST', body: '{}' }, withSecret);
    const sent = (mock.mock.calls[1] as FetchCall)[1]?.headers as Headers;
    expect(sent.get(ROUTER_SECRET_HEADER)).toBe('s3cret-value');
    // The secret is not a client header; it must not be leaked back downstream.
    const response = await buildApp().request('http://localhost/api/plan', {}, withSecret);
    expect(response.headers.get(ROUTER_SECRET_HEADER)).toBeNull();
  });

  it('proxies only the four documented paths', async () => {
    const mock = stubFetch(async () => new Response('{}', { status: 200 }));
    for (const path of ['/api/planner', '/api/plan/extra', '/api/searchx', '/api/fares/statusx']) {
      const response = await forward(path);
      expect(response.status, path).toBe(404);
      const body = (await response.json()) as { error: { code: string } };
      expect(body.error.code, path).toBe('NOT_FOUND');
    }
    expect(mock).not.toHaveBeenCalled();
    expect(PLANNER_PROXY_PATHS).toHaveLength(4);
  });
});
