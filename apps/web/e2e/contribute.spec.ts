import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { expectNoAppErrors, guardConsole } from './helpers/app';

/**
 * The `/contribute` screen: a line-first flow for a new route (start, stops,
 * end on the persistent map, then the details, then evidence and send) and a
 * find-first flow for a correction.
 *
 * Runs against the live dev stack like the other specs (Vite on :5173, BFF on
 * :8778/:8787, MOTIS on :8080), because the composer searches real stops and the
 * correction finder reads the published route catalog. The GitHub navigation is
 * not exercised here — the URL builder is covered by `src/lib/community.test.ts`.
 */
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];

/**
 * Type into the open slot's composer and pick the first live stop hit matching
 * `pattern`. The `Gamitin ang …` row is excluded on purpose: it is present the
 * moment text is typed, and clicking it before the typeahead answers would place
 * an unplaced stop and quietly turn the rest of the test into a no-op.
 */
async function pickPlace(page: Page, query: string, pattern: RegExp): Promise<void> {
  await page.getByLabel('Maghanap ng hintuan o lugar').fill(query);
  const hit = page
    .locator('form ul li button')
    .filter({ hasText: pattern })
    .filter({ hasNotText: 'Gamitin ang' })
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

async function expectNoCriticalAxe(page: Page, route: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const critical = results.violations.filter((violation) => violation.impact === 'critical');
  console.log(
    'axe %s: %d violation(s)\n%s',
    route,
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
  expect(critical, `critical axe violations on ${route}`).toEqual([]);
}

test.describe('community route contribution', () => {
  test('/contribute sketches a new route as start → end and previews it', async ({ page }) => {
    const guard = guardConsole(page);
    await page.goto('/contribute');
    await expect(page.getByRole('heading', { level: 1, name: 'Ibahagi ang ruta' })).toBeVisible();

    // The line step asks for the half detent, so the map is visible above the
    // sheet on a phone; the ribbon is its accessible equivalent.
    await expect(page.getByRole('button', { name: 'Ruta' })).toBeVisible();
    expect(await panelRatio(page)).toBeLessThan(0.75);

    // Start, then the sheet moves straight on to the end point.
    await pickPlace(page, 'Cubao', /Cubao/);
    await expect(page.getByText('Simula', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Saan nagtatapos ang ruta?')).toBeVisible();

    const streetPath = page.waitForResponse(
      (response) =>
        response.url().includes('/route-sketch') && response.request().method() === 'POST',
    );
    await pickPlace(page, 'Monumento', /Monumento/);
    const sketchResponse = await streetPath;
    expect(sketchResponse.ok()).toBe(true);
    const sketchBody = (await sketchResponse.json()) as { path?: unknown };
    expect(Array.isArray(sketchBody.path)).toBe(true);
    expect((sketchBody.path as unknown[]).length).toBeGreaterThan(2);
    await expect(page.getByText('Dulo', { exact: true }).first()).toBeVisible();

    await expectNoCriticalAxe(page, '/contribute line');

    await page.getByRole('button', { name: 'Susunod' }).click();
    await expect(page.locator('#contribute-step-heading')).toBeFocused();

    // The details step shows the terminals the line already fixed instead of a
    // second editable copy of them.
    await expect(page.getByText('Mula sa simula hanggang sa dulo')).toBeVisible();
    await page.getByLabel('Route code').fill('t999');
    await page.getByLabel('Pangalan ng ruta').fill('Cubao - Monumento via EDSA');
    await page.getByRole('button', { name: 'Susunod' }).click();

    await fillEvidenceAndConsent(page);
    const preview = page.locator('pre');
    await expect(preview).toContainText('kind: "route-add"');
    await expect(preview).toContainText('status: "pending"');
    await expect(preview).toContainText('code: "T999"');
    await expect(preview).toContainText('stop_landmarks:');
    await expect(preview).toContainText('https://example.org/e2e-evidence');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'I-download ang YAML' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^sub-\d{8}-t999-add\.yaml$/);

    await expectNoCriticalAxe(page, '/contribute send');
    await expectNoAppErrors(guard);
  });

  test('/contribute takes a typed terminal the search cannot place', async ({ page }) => {
    await page.goto('/contribute');
    await page.getByLabel('Maghanap ng hintuan o lugar').fill('Bagong Silang Uno Uno');
    const useQuery = page.locator('form ul li button').filter({ hasText: 'Gamitin ang' }).first();
    await expect(useQuery).toBeVisible();
    await useQuery.click();

    // The unplaced stop is listed and warned about, and the end is still missing,
    // so Next explains what is missing instead of silently submitting.
    await expect(page.getByText('Wala sa mapa — tiyaking eksakto ang pangalan.')).toBeVisible();
    await page.getByRole('button', { name: 'Susunod' }).click();
    await expect(page.getByText('Kailangan ng simula at dulo ng ruta.')).toBeVisible();
    await expect(page.getByLabel('Route code')).toHaveCount(0);
  });

  test('/contribute drops a pin on the map and names it', async ({ page }) => {
    await page.goto('/contribute');
    await page.getByRole('button', { name: 'I-pin sa mapa' }).click();

    await expect(page.getByText('Igalaw ang mapa para itutok ang pin.')).toBeVisible();
    await expectNoCriticalAxe(page, '/contribute reticle');
    await page.getByRole('button', { name: 'Gamitin ang lokasyong ito' }).click();

    // A pin is not a known stop: the ribbon marks it and says the name travels.
    await expect(page.getByText('Pin', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Hindi ito kilalang hintuan')).toBeVisible();
  });

  test('/contribute clears and replaces a placed point', async ({ page }) => {
    await page.goto('/contribute');
    await pickPlace(page, 'Cubao', /Cubao/);
    await pickPlace(page, 'Monumento', /Monumento/);

    await expect(page.getByText('Dulo', { exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Alisin ang Monumento' }).last().click();
    await page.getByRole('button', { name: 'Susunod' }).click();
    await expect(page.getByText('Kailangan ng simula at dulo ng ruta.')).toBeVisible();

    // The start is untouched and the end can be set again.
    await expect(page.getByText('Simula', { exact: true }).first()).toBeVisible();
    await pickPlace(page, 'Monumento', /Monumento/);
    await expect(page.getByText('Dulo', { exact: true }).first()).toBeVisible();
  });

  test('/contribute emits a correction patch for a picked route', async ({ page }) => {
    const guard = guardConsole(page);
    await page.goto('/contribute');
    await page.getByLabel('Pagwawasto sa existing na ruta').check();

    // Step one finds the route in the published catalog.
    await page.getByLabel('Maghanap ng ruta').fill('T2114');
    const row = page.locator('form ul li button').filter({ hasText: 'T2114' }).first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.click();
    await expect(page.getByText('Ito ang ruta')).toBeVisible();
    await page.getByRole('button', { name: 'Susunod' }).click();

    // Step two asks what is wrong, then shows only those fields.
    await expect(page.getByRole('heading', { name: 'Ano ang mali?' })).toBeVisible();
    await page.getByLabel('Pangalan at dulo').check();
    await page.getByLabel('Pangalan ng ruta').fill('Almar - Ever Gotesco via Marcos Highway');
    await page.getByRole('button', { name: 'Susunod' }).click();

    await fillEvidenceAndConsent(page);
    const preview = page.locator('pre');
    await expect(preview).toContainText('kind: "route-correction"');
    await expect(preview).toContainText('patch:');
    await expect(preview).toContainText('target:');
    await expect(preview).toContainText('code: "T2114"');
    await expect(preview).toContainText('Almar - Ever Gotesco via Marcos Highway');
    // Fields outside the ticked category stay out of the patch.
    await expect(preview).not.toContainText('typical_length_km');

    await expectNoCriticalAxe(page, '/contribute correction send');
    await expectNoAppErrors(guard);
  });

  test('/contribute explains an unavailable route catalog', async ({ page }) => {
    await page.route('**/routes', (route) => route.abort());
    await page.goto('/contribute');
    await page.getByLabel('Pagwawasto sa existing na ruta').check();

    await expect(page.getByText('Hindi ma-load ang listahan ng ruta ngayon.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Wala sa listahan? Magdagdag ng bagong ruta' })).toBeVisible();
  });
});
