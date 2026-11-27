import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { expectNoAppErrors, guardConsole } from './helpers/app';

/**
 * The `/contribute` screen: a rider-facing form that builds a pending community
 * registry row and either opens a prefilled GitHub issue or exports the YAML.
 *
 * Runs against the live dev stack like the other specs (Vite on :5173, BFF on
 * :8787). The GitHub navigation is not exercised here — the URL builder is
 * covered by `src/lib/community.test.ts` — so the spec stays offline apart from
 * the app's own BFF calls.
 */
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];

async function fillCommonFields(page: import('@playwright/test').Page): Promise<void> {
  await page.getByLabel('Route code').fill('t999');
  await page.getByLabel('Mula sa').fill('Cubao');
  await page.getByLabel('Hanggang sa').fill('Monumento');
  await page.getByLabel('Mga stop landmark').fill('Cubao\nMonumento');
  await page.getByLabel('Pangalan o handle').fill('e2e-rider');
  await page.getByLabel('Ebidensya (https URL)').fill('https://example.org/e2e-evidence');
  await page.getByRole('checkbox').check();
}

test.describe('community route contribution', () => {
  test('/contribute builds and previews a valid new-route submission', async ({ page }) => {
    const guard = guardConsole(page);
    await page.goto('/contribute');
    await expect(page.getByRole('heading', { level: 1, name: 'Ibahagi ang ruta' })).toBeVisible();

    await fillCommonFields(page);
    await page.getByLabel('Pangalan ng ruta').fill('Cubao - Monumento via EDSA');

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

  test('/contribute emits a correction patch for an existing route', async ({ page }) => {
    const guard = guardConsole(page);
    await page.goto('/contribute');
    await page.getByLabel('Pagwawasto sa existing na ruta').check();

    await page.getByLabel('Route code').fill('T101');
    await page.getByLabel('Mga stop landmark').fill('Bagong Silang\nNovaliches');
    await page.getByLabel('Pangalan o handle').fill('e2e-rider');
    await page.getByLabel('Ebidensya (https URL)').fill('https://example.org/e2e-correction');
    await page.getByRole('checkbox').check();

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
