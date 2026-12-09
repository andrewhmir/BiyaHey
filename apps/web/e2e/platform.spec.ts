import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

/**
 * The platform journeys, end to end in a real browser:
 *
 *   * `/developers` documents the read-only `/v1` API, licences and a curl example.
 *   * A seeded submission's status page goes pending → approved and tells the
 *     rider the truth about when approved routes reach the map.
 *   * `/moderate` lists the queue, opens a submission with its evidence photo,
 *     requires a method + note to approve, and the approved item leaves the
 *     pending filter.
 *   * The admin key panel lists a key created over the API and revokes it.
 *   * Without the dev Access bypass the console shows the sign-in state instead
 *     of crashing.
 *
 * State is seeded through the Worker's HTTP API (the `request` fixture), never by
 * reaching into D1/R2, and the run needs only the Miniflare server + Vite dev
 * server that `playwright.platform.config.ts` starts.
 */
const WORKER_ORIGIN = 'http://localhost:8788';
const API = `${WORKER_ORIGIN}/api`;
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];

/**
 * A 64×64 solid PNG, the smallest evidence image the Worker accepts (it rejects
 * anything under 64 px per side). Kept inline so the suite needs no binary asset.
 */
const EVIDENCE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAATUlEQVR42u3PQQkAAAgEsEtreUtcBN/CYAWWzP4mICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIHApRx8RPNWCVCAAAAAASUVORK5CYII=',
  'base64',
);

/** The seeded submission's create response, plus the code we can search the UI for. */
interface SeededSubmission {
  id: string;
  manageToken: string;
  statusPath: string;
  code: string;
}

let codeSequence = 0;

/**
 * A unique, registry-valid route code per submission.
 *
 * The Worker rejects a duplicate (kind + code + mode + endpoints) from the same
 * IP for 24 h, and Playwright restarts the worker process for a retry, so a
 * plain counter would repeat `E2E1`. The clock keeps codes unique across retries.
 */
function nextCode(): string {
  codeSequence += 1;
  const unique = `${Date.now().toString(36)}${codeSequence.toString(36)}`.toUpperCase();
  return `E${unique.slice(-7)}`;
}

/** Seed one pending route-add (optionally with one evidence photo) via the API. */
async function seedSubmission(
  request: APIRequestContext,
  options: { withPhoto?: boolean } = {},
): Promise<SeededSubmission> {
  const code = nextCode();
  const created = await request.post(`${API}/submissions`, {
    data: {
      kind: 'route-add',
      route: {
        code,
        name: `Cubao - Monumento via EDSA ${code}`,
        mode: 'jeepney',
        endpoints: ['Cubao', 'Monumento'],
        via_roads: ['EDSA'],
        stop_landmarks: ['Cubao', 'Monumento'],
        headway_peak_min: 5,
        headway_offpeak_min: 8,
        typical_length_km: 9.5,
        operator: null,
      },
      evidence_url: 'https://example.org/e2e-evidence',
      contributor: 'e2e-rider',
      notes: 'Seeded by the platform e2e suite.',
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const body = (await created.json()) as {
    id: string;
    manageToken: string;
    statusPath: string;
  };
  expect(body.statusPath).toBe(`/s/${body.id}?token=${encodeURIComponent(body.manageToken)}`);

  if (options.withPhoto === true) {
    const upload = await request.post(`${API}/submissions/${body.id}/photos`, {
      headers: { Authorization: `Bearer ${body.manageToken}` },
      multipart: {
        photos: { name: 'evidence.png', mimeType: 'image/png', buffer: EVIDENCE_PNG },
      },
    });
    expect(upload.status(), await upload.text()).toBe(201);
  }
  return { ...body, code };
}

/** Record a moderation decision over the API (the current context's role applies). */
async function decide(
  request: APIRequestContext,
  id: string,
  decision: { action: 'approve' | 'reject' | 'request_changes'; method?: string; note?: string },
): Promise<void> {
  const response = await request.post(`${API}/admin/submissions/${id}/decision`, {
    data: decision,
  });
  expect(response.status(), await response.text()).toBe(200);
}

/** Collect page errors and console errors raised by the app or the Worker. */
function platformConsoleGuard(page: Page): { pageErrors: string[]; appErrors: string[] } {
  const guard = { pageErrors: [] as string[], appErrors: [] as string[] };
  const APP_ORIGINS = /^https?:\/\/(?:localhost|127\.0\.0\.1):(?:5173|8788)\//;
  // CDN tiles/fonts are outside app code and may be unreachable offline.
  const EXTERNAL_HOSTS = /tiles\.openfreemap\.org|fonts\.(?:googleapis|gstatic)\.com/;
  page.on('pageerror', (error) => guard.pageErrors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const location = message.location().url;
    const text = message.text();
    if (EXTERNAL_HOSTS.test(location) || EXTERNAL_HOSTS.test(text)) return;
    if (APP_ORIGINS.test(location)) guard.appErrors.push(`${location} — ${text}`);
  });
  return guard;
}

/** Fail on any critical or serious axe finding (the platform pages must be clean). */
async function expectAccessible(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const blocking = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious',
  );
  const summary = blocking
    .map(
      (violation) =>
        `[${violation.impact}] ${violation.id} — ${violation.help} (${violation.nodes.length} node(s))`,
    )
    .join('\n');
  expect(blocking, `axe ${label}:\n${summary}`).toEqual([]);
}

test.describe('/developers', () => {
  test('documents the /v1 API, licences and a curl example', async ({ page }) => {
    const guard = platformConsoleGuard(page);
    await page.goto('/developers');

    await expect(
      page.getByRole('heading', { level: 1, name: 'BiyaHey! data API' }),
    ).toBeVisible();
    // The endpoint table covers the versioned data API and the bulk exports.
    await expect(
      page.getByRole('rowheader', { name: 'GET /v1/routes', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('rowheader', { name: 'GET /v1/exports/*', exact: true }),
    ).toBeVisible();
    // Licence and attribution truth for developers.
    await expect(page.getByText(/ODbL 1\.0/).first()).toBeVisible();
    await expect(page.getByText(/CC0 1\.0/).first()).toBeVisible();
    await expect(page.getByText(/OpenStreetMap contributors/).first()).toBeVisible();
    // A copyable curl example.
    await expect(page.locator('pre')).toContainText('curl -s');

    await expectAccessible(page, '/developers');
    expect(guard.pageErrors, 'uncaught page errors').toEqual([]);
    expect(guard.appErrors, 'app-origin console errors').toEqual([]);
  });
});

test.describe('submission status page', () => {
  test('shows pending, then approved after the decision, with the data-build note', async ({
    page,
    request,
  }) => {
    const seeded = await seedSubmission(request);

    await page.goto(seeded.statusPath);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Status ng isinumite' }),
    ).toBeVisible();
    await expect(page.getByText('Naghihintay ng review', { exact: true })).toBeVisible();
    await expect(page.getByText(/Karaniwang ilang araw/)).toBeVisible();
    await expect(page.getByText(seeded.id, { exact: false })).toBeVisible();

    await expectAccessible(page, 'submission status (pending)');

    // Flip to approved through the same moderation endpoint a human uses.
    await decide(request, seeded.id, {
      action: 'approve',
      method: 'second-source',
      note: 'Checked the evidence URL and the LTFRB notice for the seeded route.',
    });

    await page.reload();
    await expect(page.getByText('Aprubado', { exact: true })).toBeVisible();
    // The honest "not live until the next data build" message, not a promise.
    await expect(page.getByText(/pagkatapos ng susunod na rebuild/)).toBeVisible();
    await expect(page.getByText('Nota ng moderator')).toBeVisible();
    await expect(
      page.getByText(/Checked the evidence URL and the LTFRB notice/),
    ).toBeVisible();
  });
});

test.describe('/moderate', () => {
  test('lists the queue, opens the evidence, requires method+note, then approves', async ({
    page,
    request,
  }) => {
    const seeded = await seedSubmission(request, { withPhoto: true });

    await page.goto('/moderate');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Moderation queue' }),
    ).toBeVisible();

    const queueItem = page.getByRole('button', { name: new RegExp(seeded.code) });
    await expect(queueItem).toBeVisible();
    await queueItem.click();

    await expect(page.getByRole('heading', { name: 'Detalye ng isinumite' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Buksan ang ebidensya/ })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Ebidensyang larawan 1' })).toBeVisible();

    await expectAccessible(page, '/moderate detail');

    // Approve must refuse a method-less / note-less decision.
    await page.getByRole('radio', { name: 'Aprubahan' }).check();
    await page.getByRole('button', { name: 'I-record ang desisyon' }).click();
    await expect(
      page.getByText('Pumili ng paraan ng pagberipika para sa approve.'),
    ).toBeVisible();
    await expect(page.getByText('Kailangan ang nota.')).toBeVisible();

    await page.getByLabel('Paraan ng pagberipika', { exact: true }).selectOption('second-source');
    await page
      .getByLabel('Nota', { exact: true })
      .fill('Checked the evidence URL and the attached photo; the notice matches the route.');
    await page.getByRole('button', { name: 'I-record ang desisyon' }).click();
    await expect(page.getByText('Naitala ang desisyon: Aprubado.').first()).toBeVisible();

    // The pending queue no longer lists it; the approved filter does.
    await page.getByRole('button', { name: 'Bumalik sa queue' }).click();
    await expect(page.getByRole('button', { name: new RegExp(seeded.code) })).toHaveCount(0);
    await page
      .getByRole('group', { name: 'I-filter sa status' })
      .getByRole('button', { name: 'Aprubado' })
      .click();
    await expect(page.getByRole('button', { name: new RegExp(seeded.code) })).toBeVisible();
  });
});

test.describe('admin API keys', () => {
  // Admin-only surfaces: minting/revoking keys needs the admin role, and the
  // page's own reads must carry the same identity.
  test.use({ extraHTTPHeaders: { 'x-biyahey-dev-email': 'admin@example.com' } });

  test('lists a key created over the API and revokes it', async ({ page, request }) => {
    const name = `e2e-key-${Date.now()}`;
    const created = await request.post(`${API}/admin/api-keys`, {
      data: { name, tier: 'developer' },
    });
    expect(created.status(), await created.text()).toBe(201);
    const key = (await created.json()) as { id: string; key: string };
    expect(key.key).toMatch(/^bk_live_/);

    await page.goto('/moderate');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Moderation queue' }),
    ).toBeVisible();

    const row = page.getByRole('listitem').filter({ hasText: name });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'I-revoke' }).click();
    await row.getByRole('button', { name: 'Oo, i-revoke' }).click();
    await expect(row.getByText('Revoked')).toBeVisible();

    // The persisted list (not just local state) now marks the key revoked.
    const listed = await request.get(`${API}/admin/api-keys`);
    expect(listed.status()).toBe(200);
    const { keys } = (await listed.json()) as {
      keys: Array<{ id: string; revokedAt: string | null }>;
    };
    expect(keys.find((entry) => entry.id === key.id)?.revokedAt).not.toBeNull();
  });
});

test.describe('unauthorized moderation', () => {
  // No dev Access bypass: exactly what a browser without an Access session gets.
  test.use({ extraHTTPHeaders: {} });

  test('shows the sign-in state instead of crashing', async ({ page }) => {
    const guard = platformConsoleGuard(page);
    await page.goto('/moderate');

    await expect(
      page.getByRole('heading', { level: 1, name: 'Moderation queue' }),
    ).toBeVisible();
    await expect(
      page.getByText('Kailangan munang mag-sign in sa Cloudflare Access.'),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'I-refresh' })).toBeVisible();
    expect(guard.pageErrors, 'uncaught page errors').toEqual([]);
  });
});
