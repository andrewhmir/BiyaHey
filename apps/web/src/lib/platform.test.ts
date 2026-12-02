/**
 * Unit tests for the platform client's pure logic and request shapes.
 *
 * The repo has no DOM test runner: browser flows are Playwright, so everything
 * that can be pure — draft mapping, tolerant response parsers, status helpers,
 * URL construction and error mapping — lives here and runs in Node.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  API_TIMEOUT_MS,
  PLATFORM_API_BASE_URL,
  PlatformApiError,
  QUEUE_FILTERS,
  SUBMISSION_STATUSES,
  adminPhotoUrl,
  canWithdraw,
  createSubmission,
  decideSubmission,
  decisionRequiresMethod,
  describeSubmissionPayload,
  draftToSubmissionRequest,
  fallbackStatusPath,
  fetchAdminKeys,
  fetchCommunityExport,
  getSubmissionStatus,
  isKeyActive,
  isTerminalStatus,
  parseAdminIdentity,
  parseAdminKeys,
  parseAdminQueue,
  parseAdminSubmission,
  parseCreatedApiKey,
  parseCreateSubmission,
  parsePhotos,
  parseRetryAfter,
  parseSubmissionStatus,
  platformErrorKey,
  platformUrl,
  resolveSubmissionRef,
  retryAfterFromError,
  statusForFilter,
  statusTone,
  statusUrl,
  MAX_STORED_SUBMISSIONS,
  storedSubmission,
  storedSubmissions,
  rememberSubmission,
  uploadSubmissionPhotos,
  withdrawSubmission,
  type StoredSubmission,
} from './platform';
import type { CommunityDraft } from './community';

const ROUTE_DRAFT: CommunityDraft = {
  kind: 'route-add',
  mode: 'jeepney',
  code: ' t101 ',
  name: '  Baclaran - Divisoria via Taft  ',
  endpoints: ['Baclaran', 'Divisoria'],
  viaRoads: ['Taft Avenue', '  '],
  stopLandmarks: ['Baclaran', 'Pasay Rotonda', 'Divisoria'],
  headwayPeakMin: 5,
  headwayOffpeakMin: null,
  typicalLengthKm: 8.4,
  operator: '  ',
  contributor: '  juan  ',
  evidenceUrl: ' https://example.com/evidence ',
  notes: '  fare observation: 15  ',
  licenceAccepted: true,
};

const CORRECTION_DRAFT: CommunityDraft = {
  ...ROUTE_DRAFT,
  kind: 'route-correction',
  code: 't101',
  name: '',
  endpoints: ['', ''],
  viaRoads: [],
  stopLandmarks: ['Baclaran', 'Divisoria'],
  headwayPeakMin: null,
  typicalLengthKm: null,
  operator: null,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('draftToSubmissionRequest', () => {
  it('builds a normalized route-add body', () => {
    const body = draftToSubmissionRequest(ROUTE_DRAFT);
    expect(body).toEqual({
      kind: 'route-add',
      contributor: 'juan',
      evidence_url: 'https://example.com/evidence',
      notes: 'fare observation: 15',
      route: {
        code: 'T101',
        name: 'Baclaran - Divisoria via Taft',
        mode: 'jeepney',
        endpoints: ['Baclaran', 'Divisoria'],
        via_roads: ['Taft Avenue'],
        stop_landmarks: ['Baclaran', 'Pasay Rotonda', 'Divisoria'],
        headway_peak_min: 5,
        headway_offpeak_min: null,
        typical_length_km: 8.4,
        operator: null,
      },
    });
    expect('patch' in body).toBe(false);
  });

  it('drops blank optional fields from a correction patch', () => {
    const body = draftToSubmissionRequest(CORRECTION_DRAFT);
    expect(body.kind).toBe('route-correction');
    expect(body.patch).toEqual({
      target: { code: 'T101', mode: 'jeepney' },
      fields: { stop_landmarks: ['Baclaran', 'Divisoria'] },
    });
    expect('route' in body).toBe(false);
  });

  it('refuses an invalid draft', () => {
    expect(() =>
      draftToSubmissionRequest({ ...ROUTE_DRAFT, evidenceUrl: 'not-a-url' }),
    ).toThrow(RangeError);
  });
});

describe('parseSubmissionStatus', () => {
  it('reads camelCase and snake_case fields', () => {
    expect(
      parseSubmissionStatus({
        id: 's1',
        status: 'changes_requested',
        kind: 'route-add',
        submittedAt: '2026-12-01T00:00:00.000Z',
        decided_at: '2026-12-02T00:00:00.000Z',
        decision_note: 'Add a photo of the route sign.',
      }),
    ).toEqual({
      id: 's1',
      status: 'changes_requested',
      kind: 'route-add',
      submittedAt: '2026-12-01T00:00:00.000Z',
      decidedAt: '2026-12-02T00:00:00.000Z',
      decisionNote: 'Add a photo of the route sign.',
    });
  });

  it('rejects an unknown status or missing id', () => {
    expect(parseSubmissionStatus({ id: 's1', status: 'pending' })).toBeNull();
    expect(
      parseSubmissionStatus({ status: 'pending', kind: 'route-add', submittedAt: 'x' }),
    ).toBeNull();
  });
});

describe('create response and photos', () => {
  it('parses the create envelope', () => {
    expect(
      parseCreateSubmission({ id: 's1', manageToken: 'token', statusPath: '/s/s1/token' }),
    ).toEqual({ id: 's1', manageToken: 'token', statusPath: '/s/s1/token' });
    expect(parseCreateSubmission({ id: 's1' })).toBeNull();
  });

  it('parses photos from an envelope or a bare array', () => {
    const photo = { id: 'p1', width: 1600, height: 1200, bytes: 300, mime: 'image/jpeg', position: 0 };
    expect(parsePhotos({ photos: [photo] })).toEqual([photo]);
    expect(parsePhotos([photo])).toEqual([photo]);
    expect(parsePhotos(null)).toEqual([]);
  });
});

describe('parseAdminQueue', () => {
  it('accepts items or submissions with snake_case rows', () => {
    const page = parseAdminQueue({
      submissions: [
        {
          id: 's1',
          kind: 'route-add',
          status: 'pending',
          submitted_at: '2026-12-01T00:00:00.000Z',
          contributor_handle: 'juan',
          evidence_url: 'https://example.com',
          photo_count: 3,
          payload: { route: { code: 'T101', name: 'Baclaran - Divisoria', mode: 'jeepney' } },
        },
      ],
      next_cursor: 'cursor-2',
    });
    expect(page.nextCursor).toBe('cursor-2');
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      id: 's1',
      status: 'pending',
      contributor: 'juan',
      evidenceUrl: 'https://example.com',
      photoCount: 3,
      code: 'T101',
      mode: 'jeepney',
      name: 'Baclaran - Divisoria',
    });
  });

  it('ignores rows without an id and defaults the cursor', () => {
    expect(parseAdminQueue({ items: [{ status: 'pending' }] })).toEqual({
      items: [],
      nextCursor: null,
    });
    expect(parseAdminQueue(null)).toEqual({ items: [], nextCursor: null });
  });
});

describe('parseAdminSubmission', () => {
  it('keeps the payload, photos and audit trail', () => {
    const detail = parseAdminSubmission({
      id: 's1',
      kind: 'route-correction',
      status: 'approved',
      submitted_at: '2026-12-01T00:00:00.000Z',
      decided_at: '2026-12-02T00:00:00.000Z',
      decision_note: 'Checked the LTFRB notice.',
      contributor: 'juan',
      evidence_url: 'https://example.com/notice',
      notes: 'see photo',
      payload: {
        kind: 'route-correction',
        patch: { target: { code: 'T101', mode: 'jeepney' }, fields: { name: 'New name' } },
      },
      photos: [{ id: 'p1', width: 800, height: 600, bytes: 100, mime: 'image/jpeg', position: 0 }],
      events: [
        {
          action: 'approve',
          actor_email: 'mod@example.com',
          actor_role: 'moderator',
          note: 'ok',
          created_at: '2026-12-02T00:00:00.000Z',
        },
      ],
    });
    expect(detail).not.toBeNull();
    expect(detail?.photos).toHaveLength(1);
    expect(detail?.events).toEqual([
      {
        action: 'approve',
        actorEmail: 'mod@example.com',
        actorRole: 'moderator',
        note: 'ok',
        createdAt: '2026-12-02T00:00:00.000Z',
      },
    ]);
    expect(detail?.decisionNote).toBe('Checked the LTFRB notice.');
  });

  it('rejects an unknown kind', () => {
    expect(parseAdminSubmission({ id: 's1', kind: 'other', status: 'pending' })).toBeNull();
  });
});

describe('identity and API keys', () => {
  it('parses the admin identity', () => {
    expect(parseAdminIdentity({ email: 'mod@example.com', role: 'moderator' })).toEqual({
      email: 'mod@example.com',
      role: 'moderator',
    });
    expect(parseAdminIdentity({ email: 'mod@example.com', role: 'rider' })).toBeNull();
  });

  it('accepts key/plaintextKey aliases and defaults the tier', () => {
    expect(parseCreatedApiKey({ id: 'k1', name: 'ci', key: 'bk_live_abc' })).toEqual({
      id: 'k1',
      name: 'ci',
      tier: 'developer',
      keyPrefix: null,
      key: 'bk_live_abc',
      createdAt: null,
    });
    expect(parseCreatedApiKey({ id: 'k2', apiKey: 'bk_live_def', tier: 'partner' })).toMatchObject({
      key: 'bk_live_def',
      tier: 'partner',
    });
  });
});

describe('admin API keys', () => {
  const listed = {
    id: 'k1',
    name: 'ci',
    keyPrefix: 'bk_live_ab',
    tier: 'partner',
    ownerEmail: 'admin@example.com',
    createdAt: '2026-12-01T00:00:00.000Z',
    lastUsedAt: null,
    revokedAt: null,
  };

  it('parses the persisted key list and ignores malformed rows', () => {
    expect(parseAdminKeys({ keys: [listed, { name: 'no-id' }] })).toEqual([
      {
        id: 'k1',
        name: 'ci',
        keyPrefix: 'bk_live_ab',
        tier: 'partner',
        ownerEmail: 'admin@example.com',
        createdAt: '2026-12-01T00:00:00.000Z',
        lastUsedAt: null,
        revokedAt: null,
      },
    ]);
    expect(parseAdminKeys({ keys: [] })).toEqual([]);
    expect(parseAdminKeys(null)).toEqual([]);
  });

  it('accepts snake_case rows and a bare array', () => {
    expect(
      parseAdminKeys([
        { id: 'k2', key_prefix: 'bk_live_cd', owner_email: 'mod@example.com', last_used_at: '2026-12-02T00:00:00.000Z', revoked_at: '2026-12-03T00:00:00.000Z' },
      ]),
    ).toEqual([
      {
        id: 'k2',
        name: 'developer',
        keyPrefix: 'bk_live_cd',
        tier: 'developer',
        ownerEmail: 'mod@example.com',
        createdAt: null,
        lastUsedAt: '2026-12-02T00:00:00.000Z',
        revokedAt: '2026-12-03T00:00:00.000Z',
      },
    ]);
  });

  it('tracks whether a listed key still authenticates', () => {
    expect(isKeyActive({ ...parseAdminKeys({ keys: [listed] })[0]! })).toBe(true);
    expect(
      isKeyActive(parseAdminKeys({ keys: [{ id: 'k3', revokedAt: '2026-12-03T00:00:00.000Z' }] })[0]!),
    ).toBe(false);
  });

  it('maps a 401 to the unauthorized copy key', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({ error: { code: 'UNAUTHORIZED', message: 'Access required' } }, 401),
      ),
    );
    const error = await fetchAdminKeys().catch((failure: unknown) => failure);
    expect(error).toMatchObject({ serverCode: 'UNAUTHORIZED', status: 401 });
    expect(platformErrorKey(error)).toBe('platform.error.unauthorized');
  });

  it('GETs the admin key list', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ keys: [listed] }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchAdminKeys()).resolves.toHaveLength(1);
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe(platformUrl('/admin/api-keys'));
  });
});

describe('describeSubmissionPayload', () => {
  it('flattens a route-add payload and skips unpublished values', () => {
    const rows = describeSubmissionPayload('route-add', {
      route: {
        code: 'T101',
        name: 'Baclaran - Divisoria',
        mode: 'jeepney',
        endpoints: ['Baclaran', 'Divisoria'],
        via_roads: [],
        stop_landmarks: ['Baclaran', 'Divisoria'],
        headway_peak_min: 5,
        headway_offpeak_min: null,
        typical_length_km: null,
        operator: null,
      },
    });
    expect(rows.map((row) => row.labelKey)).toEqual([
      'platform.field.code',
      'platform.field.name',
      'platform.field.mode',
      'platform.field.endpoints',
      'platform.field.stopLandmarks',
      'platform.field.headwayPeak',
    ]);
    expect(rows[3]?.value).toBe('Baclaran, Divisoria');
  });

  it('flattens a correction target and only the changed fields', () => {
    const rows = describeSubmissionPayload('route-correction', {
      patch: { target: { code: 'T101', mode: 'jeepney' }, fields: { name: 'New name' } },
    });
    expect(rows).toEqual([
      { labelKey: 'platform.field.targetCode', value: 'T101' },
      { labelKey: 'platform.field.targetMode', value: 'jeepney' },
      { labelKey: 'platform.field.name', value: 'New name' },
    ]);
  });
});

describe('status helpers', () => {
  it('maps every status to a tone, a description and a withdraw rule', () => {
    for (const status of SUBMISSION_STATUSES) {
      expect(statusTone(status)).toBeTruthy();
      expect(canWithdraw(status)).toBe(status === 'pending');
    }
    expect(isTerminalStatus('approved')).toBe(true);
    expect(isTerminalStatus('pending')).toBe(false);
    expect(statusTone('changes_requested')).toBe('warning');
  });

  it('maps queue filters to query values', () => {
    expect(statusForFilter('all')).toBeUndefined();
    expect(statusForFilter('pending')).toBe('pending');
    expect(QUEUE_FILTERS).toContain('changes_requested');
  });

  it('requires a method only on approve', () => {
    expect(decisionRequiresMethod('approve')).toBe(true);
    expect(decisionRequiresMethod('reject')).toBe(false);
    expect(decisionRequiresMethod('request_changes')).toBe(false);
  });
});

describe('platformErrorKey', () => {
  it('maps server codes to copy keys', () => {
    const error = new PlatformApiError('http', 'slow down', {
      status: 429,
      serverCode: 'RATE_LIMITED',
      retryAfterSeconds: 30,
    });
    expect(platformErrorKey(error)).toBe('platform.error.rateLimited');
    expect(retryAfterError(error)).toBe(30);
    expect(
      platformErrorKey(
        new PlatformApiError('http', 'no', { status: 401, serverCode: 'TOKEN_INVALID' }),
      ),
    ).toBe('platform.error.notFound');
    expect(platformErrorKey(new PlatformApiError('timeout', 'slow'))).toBe(
      'platform.error.timeout',
    );
    expect(platformErrorKey(new Error('boom'))).toBe('platform.error.generic');
  });

  it('parses Retry-After seconds and HTTP dates', () => {
    expect(parseRetryAfter('120')).toBe(120);
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter('garbage')).toBeUndefined();
    expect(parseRetryAfter(new Date(1_000_000).toUTCString(), 994_000)).toBe(6);
  });
});

describe('manage link helpers', () => {
  const record: StoredSubmission = {
    id: 's1',
    manageToken: 'tok',
    statusPath: '/s/s1/tok',
    createdAt: '2026-12-01T00:00:00.000Z',
  };

  it('builds an absolute status url from the server path', () => {
    expect(statusUrl('/s/s1?token=tok', 'https://biyahey.app')).toBe(
      'https://biyahey.app/s/s1?token=tok',
    );
    expect(statusUrl('https://biyahey.app/s/s1?token=tok')).toBe(
      'https://biyahey.app/s/s1?token=tok',
    );
    expect(fallbackStatusPath('s1', 'tok')).toBe('/s/s1?token=tok');
  });

  it('resolves the id from the path and the token from the query or this device', () => {
    expect(resolveSubmissionRef({ id: 's1', token: 'tok' })).toEqual({ id: 's1', token: 'tok' });
    expect(resolveSubmissionRef({ id: 's1', token: '   ' })).toEqual({ id: 's1', token: '' });
    expect(resolveSubmissionRef({ id: 's1', token: null, stored: [record] })).toEqual({
      id: 's1',
      token: 'tok',
    });
    expect(resolveSubmissionRef({ id: 's2', stored: [record] })).toEqual({ id: 's2', token: '' });
    expect(resolveSubmissionRef({})).toBeNull();
    expect(resolveSubmissionRef({ id: '   ' })).toBeNull();
  });

  it('stores submissions keyed by id, newest first, capped', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });
    expect(storedSubmissions()).toEqual([]);
    expect(storedSubmission()).toBeNull();
    rememberSubmission(record);
    expect(storedSubmission('s1')).toEqual(record);
    expect(storedSubmission()).toEqual(record);
    rememberSubmission({ ...record, id: 's2', statusPath: '/s/s2?token=tok2' });
    expect(storedSubmissions().map((row) => row.id)).toEqual(['s2', 's1']);
    rememberSubmission({ ...record, createdAt: '2026-12-02T00:00:00.000Z' });
    expect(storedSubmissions()).toHaveLength(2);
    expect(storedSubmissions()[0]?.createdAt).toBe('2026-12-02T00:00:00.000Z');
    for (let index = 0; index < MAX_STORED_SUBMISSIONS + 3; index += 1) {
      rememberSubmission({ ...record, id: `s-${index}` });
    }
    expect(storedSubmissions()).toHaveLength(MAX_STORED_SUBMISSIONS);
    store.set('biyahey.v4:submissions', 'not json');
    expect(storedSubmissions()).toEqual([]);
    store.set('biyahey.v4:submissions', JSON.stringify({ id: 'legacy', manageToken: 'tok', statusPath: '/s/legacy?token=tok', createdAt: '2026-12-01T00:00:00.000Z' }));
    expect(storedSubmissions().map((row) => row.id)).toEqual(['legacy']);
  });
});

describe('request shapes', () => {
  it('createSubmission POSTs JSON and returns the token once', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ id: 's1', manageToken: 'tok', statusPath: '/s/s1/tok' }, 201),
    );
    vi.stubGlobal('fetch', fetchMock);

    const response = await createSubmission({
      kind: 'route-add',
      route: {
        code: 'T101',
        name: 'Baclaran - Divisoria',
        mode: 'jeepney',
        endpoints: ['Baclaran', 'Divisoria'],
        via_roads: [],
        stop_landmarks: ['Baclaran', 'Divisoria'],
        headway_peak_min: null,
        headway_offpeak_min: null,
        typical_length_km: null,
        operator: null,
      },
      evidence_url: 'https://example.com',
      contributor: 'juan',
      turnstileToken: 'ts-token',
    });

    expect(response).toEqual({ id: 's1', manageToken: 'tok', statusPath: '/s/s1/tok' });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(platformUrl('/submissions'));
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(JSON.parse(String(init.body))).toMatchObject({
      kind: 'route-add',
      turnstileToken: 'ts-token',
    });
  });

  it('omits the Turnstile field when no widget runs (local dev)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ id: 's1', manageToken: 'tok', statusPath: '/s/s1?token=tok' }, 201),
    );
    vi.stubGlobal('fetch', fetchMock);
    await createSubmission({ kind: 'route-add' });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).not.toHaveProperty('turnstileToken');
  });

  it('maps a 429 envelope to a PlatformApiError with the retry hint', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          { error: { code: 'RATE_LIMITED', message: 'Too many', retryAfterSeconds: 45 } },
          429,
        ),
      ),
    );
    await expect(
      createSubmission({ kind: 'route-add', turnstileToken: 'ts' }),
    ).rejects.toMatchObject({
      name: 'PlatformApiError',
      code: 'http',
      status: 429,
      serverCode: 'RATE_LIMITED',
      retryAfterSeconds: 45,
    });
  });

  it('passes the token as a query param for status and withdraw', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          id: 's1',
          status: 'pending',
          kind: 'route-add',
          submittedAt: '2026-12-01T00:00:00.000Z',
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ status: 'withdrawn' }));
    vi.stubGlobal('fetch', fetchMock);

    await getSubmissionStatus({ id: 's1', token: 'a b' });
    await withdrawSubmission({ id: 's1', token: 'a b' });

    const [statusUrl_, statusInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(statusUrl_).toBe(`${platformUrl('/submissions/s1')}?token=a%20b`);
    expect(statusInit.method).toBeUndefined();
    expect((fetchMock.mock.calls[1] as [string])[0]).toBe(
      `${platformUrl('/submissions/s1/withdraw')}?token=a%20b`,
    );
  });

  it('uploads photos one per request with a bearer token and progress', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ photos: [{ id: 'p1', width: 100, height: 80 }] }, 201))
      .mockResolvedValueOnce(jsonResponse({ photos: [{ id: 'p2', width: 90, height: 60 }] }, 201));
    vi.stubGlobal('fetch', fetchMock);
    const progress: Array<{ uploaded: number; total: number }> = [];

    const photos = await uploadSubmissionPhotos({
      id: 's1',
      token: 'tok',
      photos: [
        { blob: new Blob(['a'], { type: 'image/jpeg' }), name: 'a.jpg' },
        { blob: new Blob(['b'], { type: 'image/jpeg' }), name: 'b.jpg' },
      ],
      onProgress: (event) => progress.push(event),
    });

    expect(photos.map((photo) => photo.id)).toEqual(['p1', 'p2']);
    expect(progress).toEqual([
      { uploaded: 1, total: 2 },
      { uploaded: 2, total: 2 },
    ]);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(platformUrl('/submissions/s1/photos'));
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(init.body).toBeInstanceOf(FormData);
    expect((init.body as FormData).get('photos')).toBeInstanceOf(Blob);
  });

  it('keeps uploading after a per-file rejection and reports it', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          { error: { code: 'UPLOAD_INVALID', message: 'Image exceeds the 40 megapixel limit' } },
          400,
        ),
      )
      .mockResolvedValueOnce(jsonResponse({ photos: [{ id: 'p2', width: 90, height: 60 }] }, 201));
    vi.stubGlobal('fetch', fetchMock);
    const failures: Array<{ index: number }> = [];

    const photos = await uploadSubmissionPhotos({
      id: 's1',
      token: 'tok',
      photos: [
        { blob: new Blob(['a'], { type: 'image/jpeg' }), name: 'a.jpg' },
        { blob: new Blob(['b'], { type: 'image/jpeg' }), name: 'b.jpg' },
      ],
      onError: ({ index }) => failures.push({ index }),
    });

    expect(failures).toEqual([{ index: 0 }]);
    expect(photos.map((photo) => photo.id)).toEqual(['p2']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('aborts the batch on a credential or quota failure', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: 'TOKEN_INVALID', message: 'Bad token' } }, 401),
      )
      .mockResolvedValueOnce(jsonResponse({ photos: [] }, 201));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      uploadSubmissionPhotos({
        id: 's1',
        token: 'bad',
        photos: [
          { blob: new Blob(['a'], { type: 'image/jpeg' }), name: 'a.jpg' },
          { blob: new Blob(['b'], { type: 'image/jpeg' }), name: 'b.jpg' },
        ],
      }),
    ).rejects.toMatchObject({ serverCode: 'TOKEN_INVALID' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sends only the method on approve decisions', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ status: 'approved' }));
    vi.stubGlobal('fetch', fetchMock);
    await decideSubmission({
      id: 's1',
      decision: { action: 'approve', note: 'Checked the notice', method: 'official-notice' },
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(platformUrl('/admin/submissions/s1/decision'));
    expect(JSON.parse(String(init.body))).toEqual({
      action: 'approve',
      note: 'Checked the notice',
      method: 'official-notice',
    });
  });

  it('reads the YAML export text and filename', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('submissions: []\n', {
          status: 200,
          headers: {
            'Content-Type': 'text/yaml',
            'Content-Disposition': 'attachment; filename="route-submissions.yaml"',
          },
        }),
      ),
    );
    await expect(fetchCommunityExport()).resolves.toEqual({
      filename: 'route-submissions.yaml',
      yaml: 'submissions: []\n',
    });
  });

  it('times out a hung request', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            );
          }),
      ),
    );
    const pending = getSubmissionStatus({ id: 's1', token: 'tok' }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(API_TIMEOUT_MS + 10);
    const error = await pending;
    expect(error).toMatchObject({ code: 'timeout' });
  });

  it('builds admin photo URLs and keeps the encoder safe', () => {
    expect(adminPhotoUrl('p 1')).toBe(`${PLATFORM_API_BASE_URL}/admin/photos/p%201`);
    expect(platformUrl('submissions')).toBe(`${PLATFORM_API_BASE_URL}/submissions`);
  });
});

function retryAfterError(error: unknown): number | undefined {
  return retryAfterFromError(error);
}
