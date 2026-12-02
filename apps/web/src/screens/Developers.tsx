/**
 * `/developers` — the public data API documentation.
 *
 * Static, before-signup documentation for the read-only `/v1` surface: base
 * URL, auth and rate limits, endpoint table, a copyable curl example, bulk
 * exports, licences and how to report bad data. The base URL follows the
 * deployment (same origin `/api` in production, the BFF origin in dev).
 *
 * Panel detent: `full`.
 */
import { Check, Copy, ExternalLink, KeyRound, Scale } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Footer } from '../components/Footer';
import { usePanelDetent } from '../components/Panel';
import { useScrollTopOnMount } from '../components/trip/useScrollTop';
import { useCopy } from '../i18n';
import { PLATFORM_API_BASE_URL } from '../lib/platform';

/** One documented endpoint row. */
interface EndpointRow {
  path: string;
  bodyKey: string;
}

/** The `/v1` endpoints the Worker serves; the OpenAPI document is canonical. */
const ENDPOINTS: readonly EndpointRow[] = [
  { path: 'GET /v1/meta', bodyKey: 'developers.endpoint.meta' },
  { path: 'GET /v1/routes', bodyKey: 'developers.endpoint.routes' },
  { path: 'GET /v1/routes/:id', bodyKey: 'developers.endpoint.route' },
  { path: 'GET /v1/stops', bodyKey: 'developers.endpoint.stops' },
  { path: 'GET /v1/fares', bodyKey: 'developers.endpoint.fares' },
  { path: 'GET /v1/sources', bodyKey: 'developers.endpoint.sources' },
  { path: 'GET /v1/exports/*', bodyKey: 'developers.endpoint.exports' },
  { path: 'GET /v1/openapi.json', bodyKey: 'developers.endpoint.openapi' },
];

/** The API root as an absolute URL for copyable examples. */
function apiRoot(): string {
  if (/^https?:\/\//i.test(PLATFORM_API_BASE_URL)) return PLATFORM_API_BASE_URL.replace(/\/+$/, '');
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return `${origin}${PLATFORM_API_BASE_URL.replace(/\/+$/, '')}`;
}

/** Public developer docs for the read-only data API. */
export function Developers() {
  usePanelDetent('full');
  const { t } = useCopy();
  const scrollRef = useScrollTopOnMount('developers');
  const [copied, setCopied] = useState(false);
  const root = apiRoot();
  const v1 = `${root}/v1`;
  const example = [
    `# Build info, version and attribution`,
    `curl -s "${v1}/meta" | jq`,
    '',
    `# Route index, cursor-paginated`,
    `curl -s "${v1}/routes?limit=50" | jq`,
    '',
    `# With a developer API key`,
    `curl -s -H "Authorization: Bearer $BIYAHEY_API_KEY" "${v1}/meta" | jq`,
    '',
    `# Bulk GTFS export`,
    `curl -sL -o gtfs.zip "${v1}/exports/gtfs.zip"`,
  ].join('\n');

  function copyExample(): void {
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(example).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  }

  return (
    <div ref={scrollRef} className="flex flex-col pb-6">
      <div className="px-5 pb-1 pt-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-brand">
          {t('developers.eyebrow')}
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink">{t('developers.title')}</h1>
        <p className="mt-1 text-sm leading-relaxed text-ink-soft">{t('developers.intro')}</p>
      </div>

      <div className="mt-3 flex flex-col gap-4 px-5">
        <section
          aria-labelledby="developers-base-heading"
          className="rounded-lg border border-line bg-white px-4 py-4"
        >
          <h2 id="developers-base-heading" className="text-base font-semibold text-ink">
            {t('developers.baseHeading')}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">
            {t('developers.baseBody', { base: root })}
          </p>
          <code className="mt-2 block overflow-x-auto rounded-md bg-canvas px-3 py-2 text-xs text-ink">
            {root}
          </code>
          <p className="mt-2 text-xs leading-relaxed text-ink-faint">{t('developers.noSignup')}</p>
        </section>

        <section
          aria-labelledby="developers-auth-heading"
          className="rounded-lg border border-line bg-white px-4 py-4"
        >
          <h2
            id="developers-auth-heading"
            className="flex items-center gap-2 text-base font-semibold text-ink"
          >
            <KeyRound aria-hidden="true" className="size-4 text-brand" />
            {t('developers.authHeading')}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">
            {t('developers.authBody', {
              anon: '120/min',
              dev: '600/min',
              partner: '3000/min',
              header: 'Authorization: Bearer <key>',
            })}
          </p>
          <h3 className="mt-3 text-sm font-semibold text-ink">{t('developers.keysHeading')}</h3>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">{t('developers.keysBody')}</p>
          <Link
            to="/moderate"
            className="mt-2 inline-flex min-h-12 items-center gap-1 text-sm font-semibold text-brand underline underline-offset-2"
          >
            {t('moderate.keys.title')}
            <ExternalLink aria-hidden="true" className="size-3" />
          </Link>
        </section>

        <section
          aria-labelledby="developers-endpoints-heading"
          className="rounded-lg border border-line bg-white px-4 py-4"
        >
          <h2 id="developers-endpoints-heading" className="text-base font-semibold text-ink">
            {t('developers.endpointsHeading')}
          </h2>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <caption className="sr-only">{t('developers.endpointsHeading')}</caption>
              <thead>
                <tr className="border-b border-line text-ink-faint">
                  <th scope="col" className="py-2 pr-3 font-semibold">
                    {t('developers.table.endpoint')}
                  </th>
                  <th scope="col" className="py-2 font-semibold">
                    {t('developers.table.body')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {ENDPOINTS.map((row) => (
                  <tr key={row.path} className="border-b border-line/60 align-top">
                    <th scope="row" className="py-2 pr-3 font-mono text-[11px] font-medium text-ink">
                      {row.path}
                    </th>
                    <td className="py-2 leading-relaxed text-ink-soft">{t(row.bodyKey)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <a
            href={`${v1}/openapi.json`}
            target="_blank"
            rel="noreferrer"
            className="mt-2 inline-flex min-h-12 items-center gap-1 text-sm font-semibold text-brand underline underline-offset-2"
          >
            {t('developers.openapiLink')}
            <ExternalLink aria-hidden="true" className="size-3" />
          </a>
        </section>

        <section
          aria-labelledby="developers-example-heading"
          className="rounded-lg border border-line bg-white px-4 py-4"
        >
          <h2 id="developers-example-heading" className="text-base font-semibold text-ink">
            {t('developers.exampleHeading')}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">{t('developers.exampleBody')}</p>
          {/* A horizontally scrollable code sample must be reachable by keyboard
              (axe `scrollable-region-focusable`, WCAG 2.2); tabIndex lets a
              keyboard user scroll the wide curl example. */}
          <pre
            tabIndex={0}
            className="mt-2 overflow-x-auto rounded-md bg-canvas px-3 py-3 text-[11px] leading-relaxed text-ink"
          >
            <code>{example}</code>
          </pre>
          <button
            type="button"
            onClick={copyExample}
            className="mt-2 flex min-h-12 w-full items-center justify-center gap-2 rounded-md border border-line-strong bg-white px-4 text-sm font-semibold text-brand hover:border-brand hover:bg-brand-tint"
          >
            {copied ? (
              <Check aria-hidden="true" className="size-4" />
            ) : (
              <Copy aria-hidden="true" className="size-4" />
            )}
            {copied ? t('developers.copiedExample') : t('developers.copyExample')}
          </button>
        </section>

        <section
          aria-labelledby="developers-exports-heading"
          className="rounded-lg border border-line bg-white px-4 py-4"
        >
          <h2 id="developers-exports-heading" className="text-base font-semibold text-ink">
            {t('developers.exportsHeading')}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">{t('developers.exportsBody')}</p>
        </section>

        <section
          aria-labelledby="developers-licences-heading"
          className="rounded-lg border border-line bg-canvas px-4 py-4"
        >
          <h2
            id="developers-licences-heading"
            className="flex items-center gap-2 text-base font-semibold text-ink"
          >
            <Scale aria-hidden="true" className="size-4 text-brand" />
            {t('developers.licencesHeading')}
          </h2>
          <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-sm leading-relaxed text-ink-soft">
            <li>{t('developers.licenceFeed')}</li>
            <li>{t('developers.licenceSubmissions')}</li>
            <li>{t('developers.licenceCode')}</li>
          </ul>
          <p className="mt-2 text-xs leading-relaxed text-ink-faint">
            {t('developers.licenceNote')}
          </p>
        </section>

        <section
          aria-labelledby="developers-errors-heading"
          className="rounded-lg border border-line bg-white px-4 py-4"
        >
          <h2 id="developers-errors-heading" className="text-base font-semibold text-ink">
            {t('developers.errorsHeading')}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">
            {t('developers.errorsBody', { shape: '{ "error": { "code", "message" } }' })}
          </p>
        </section>

        <section
          aria-labelledby="developers-contribute-heading"
          className="rounded-lg border border-line bg-white px-4 py-4"
        >
          <h2 id="developers-contribute-heading" className="text-base font-semibold text-ink">
            {t('developers.contributeHeading')}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">
            {t('developers.contributeBody')}
          </p>
          <Link
            to="/contribute"
            className="mt-2 inline-flex min-h-12 items-center gap-1 text-sm font-semibold text-brand underline underline-offset-2"
          >
            {t('developers.contributeLink')}
            <ExternalLink aria-hidden="true" className="size-3" />
          </Link>
        </section>
      </div>

      <Footer />
    </div>
  );
}
