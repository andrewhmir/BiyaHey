import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { expectNoAppErrors, guardConsole } from './helpers/app';

/**
 * The `/contribute` screen: a map-first wizard for a new route (sketch the
 * stops on the persistent map, fill the details, then evidence and send) and
 * the single-page correction form.
 *
 * Runs against the live dev stack like the other specs (Vite on :5173, BFF on
 * :8787, MOTIS on :8080), because step 1 picks real stop-search results. The
 * GitHub navigation is not exercised here — the URL builder is covered by
 * `src/lib/community.test.ts` — so the spec stays offline apart from the app's
 * own BFF calls.
 */
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];

/** Type into the sketch search and pick the first live stop hit matching `pattern`. */
async function addStop(page: Page, query: string, pattern: RegExp): Promise<void> {
  await page.getByLabel('Maghanap ng stop').fill(query);
  // The typeahead results are the only `ul` inside the form; scoping avoids the
  // stop list's "Move …"/"Remove …" buttons matching the stop name.
  const hit = page
    .locator('form ul li button')
    .filter({ hasText: pattern })
    .first();
  await expect(hit).toBeVisible({ timeout: 30_000 });
  await hit.click();
}

/** The panel detent as a fraction of the 844 px test viewport. */
async function panelRatio(page: Page): Promise<number> {
  const box = await page.locator('#biyahey-panel').boundingBox();
  const height = page.viewportSize()?.height ?? 844;
  return box === null ? 0 : box.height / height;
}

async function fillEvidenceAndConsent(page: Page): Promise<void> {
  await page.getByLabel('Pangalan o handle').fill('e2e-rider');
  await page.getByLabel('Ebidensya (https URL)').fill('https://example.org/e2e-evidence');
  await page.getByRole('checkbox').check();
}

test.describe('community route contribution', () => {
  test('/contribute sketches a new route on the map and previews it', async ({ page }) => {
    const guard = guardConsole(page);
    await page.goto('/contribute');
    await expect(page.getByRole('heading', { level: 1, name: 'Ibahagi ang ruta' })).toBeVisible();

    // Step 1 — the sketch step. A cold deep link paints the half detent, so the
    // map is visible above the sheet on a phone; the ordered list is its
    // accessible equivalent.
    await expect(page.getByRole('button', { name: 'Mga hintuan' })).toBeVisible();
    expect(await panelRatio(page)).toBeLessThan(0.75);
    await addStop(page, 'Cubao', /Cubao/);
    // The second stop opens a route-sketch request once the placed pair is
    // complete; the live BFF must answer with a street path (more than the two
    // waypoints a straight joint would have).
    const streetPath = page.waitForResponse(
      (response) =>
        response.url().includes('/route-sketch') && response.request().method() === 'POST',
    );
    await addStop(page, 'Monumento', /Monumento/);
    const sketchResponse = await streetPath;
    expect(sketchResponse.ok()).toBe(true);
    const sketchBody = (await sketchResponse.json()) as { path?: unknown };
    expect(Array.isArray(sketchBody.path)).toBe(true);
    expect((sketchBody.path as unknown[]).length).toBeGreaterThan(2);
    await expect(page.getByText('Simula', { exact: true })).toBeVisible();
    await expect(page.getByText('Dulo', { exact: true })).toBeVisible();

    const stepOneAxe = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    const stepOneCritical = stepOneAxe.violations.filter(
      (violation) => violation.impact === 'critical',
    );
    expect(stepOneCritical, 'critical axe violations on the sketch step').toEqual([]);

    await page.getByRole('button', { name: 'Susunod' }).click();

    // Focus follows the step: the new step heading takes it, so keyboard and
    // screen-reader users are not stranded on the old button.
    await expect(page.locator('#contribute-step-heading')).toBeFocused();

    // Step 2 — the endpoints are auto-filled from the first and last stop.
    await page.getByLabel('Route code').fill('t999');
    await page.getByLabel('Pangalan ng ruta').fill('Cubao - Monumento via EDSA');
    await expect(page.getByLabel('Mula sa')).not.toHaveValue('');
    await expect(page.getByLabel('Hanggang sa')).not.toHaveValue('');

    await page.getByRole('button', { name: 'Susunod' }).click();

    // Step 3 — evidence, preview and export.
    await fillEvidenceAndConsent(page);

    const preview = page.locator('pre');
    await expect(preview).toContainText('kind: "route-add"');
    await expect(preview).toContainText('status: "pending"');
    // The code is uppercased on the way into the registry.
    await expect(preview).toContainText('code: "T999"');
    await expect(preview).toContainText('stop_landmarks:');
    await expect(preview).toContainText('https://example.org/e2e-evidence');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'I-download ang YAML' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^sub-\d{8}-t999-add\.yaml$/);

    const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    const critical = results.violations.filter((violation) => violation.impact === 'critical');
    console.log(
      'axe /contribute: %d violation(s)\n%s',
      results.violations.length,
      results.violations
        .map(
          (violation) =>
            `  [${violation.impact}] ${violation.id} — ${violation.nodes
              .slice(0, 4)
              .map((node) => node.target.join(' '))
              .join(' | ')}`,
        )
        .join('\n') || '  (clean)',
    );
    expect(critical, 'critical axe violations on /contribute').toEqual([]);

    await expectNoAppErrors(guard);
  });

  test('/contribute keeps typed stops and never overwrites edited endpoints', async ({ page }) => {
    await page.goto('/contribute');
    await addStop(page, 'Cubao', /Cubao/);

    // A terminal the search cannot place is typed, listed, warned about, and
    // still travels in the submission by name.
    await page.getByText('I-type na lang ang pangalan ng stop').click();
    await page.getByLabel('Pangalan ng stop').fill('Bagong Silang');
    await page.getByRole('button', { name: 'Idagdag ang pangalan' }).click();
    await expect(page.getByText('Wala sa mapa — tiyaking eksakto ang pangalan.')).toBeVisible();
    await expect(page.getByText('Dulo', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Susunod' }).click();
    const from = page.getByLabel('Mula sa');
    const to = page.getByLabel('Hanggang sa');
    await expect(from).not.toHaveValue('');
    await expect(to).toHaveValue('Bagong Silang');

    // Edit one endpoint, go back, add a stop, and come back: manual text wins.
    await from.fill('Cubao Terminal');
    await page.getByRole('button', { name: 'Bumalik' }).click();
    await addStop(page, 'Monumento', /Monumento/);
    await page.getByRole('button', { name: 'Susunod' }).click();

    await expect(page.getByLabel('Mula sa')).toHaveValue('Cubao Terminal');
    await expect(page.getByLabel('Hanggang sa')).toHaveValue('Bagong Silang');
  });

  test('/contribute emits a correction patch for an existing route', async ({ page }) => {
    const guard = guardConsole(page);
    await page.goto('/contribute');
    await page.getByLabel('Pagwawasto sa existing na ruta').check();

    await page.getByLabel('Route code').fill('T101');
    await page.getByLabel('Mga stop landmark').fill('Bagong Silang\nNovaliches');
    await fillEvidenceAndConsent(page);

    const preview = page.locator('pre');
    await expect(preview).toContainText('kind: "route-correction"');
    await expect(preview).toContainText('patch:');
    await expect(preview).toContainText('target:');
    await expect(preview).toContainText('code: "T101"');
    // Blank fields stay out of the patch instead of being written as null.
    await expect(preview).not.toContainText('typical_length_km');

    await expectNoAppErrors(guard);
  });
});
