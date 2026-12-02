# Web app (`apps/web`)

The BiyaHey! PWA: React 19 + React Router + Vite + Tailwind v4 + MapLibre GL,
packaged as an installable offline-capable app by `vite-plugin-pwa`. It renders
one persistent map behind a bottom sheet on phones and a sidebar on desktop.

For the architecture (shell, screens, URL state, data and map layers, i18n,
PWA), read [docs/WEB-APP.md](../../docs/WEB-APP.md). This page is the workspace
quick start and layout reference.

## Quick start

Prerequisites: **Node 22+**, and the local stack for real data — Docker Compose
for the BFF and MOTIS, plus a completed data build (see
[docs/DEVELOPMENT.md](../../docs/DEVELOPMENT.md)).

```bash
npm ci                                # from the repository root
npm run data:build                    # one-time: OSM download → feed (~90 min)
docker compose up -d --wait           # BFF :8787 + MOTIS :8080
npm run dev --workspace @biyahey/web  # Vite dev server → http://localhost:5173
```

Vite serves the app on **:5173** and calls the BFF at `http://localhost:8787` by
default; that origin is already in the BFF's CORS allow-list. Without the BFF the
shell loads but API calls fail, so the map and results stay empty.

For a phone, another machine or a demo, serve the production build instead of the
dev server (the dev server ships uncompressed modules):

```bash
npm run preview:web        # build, serve the PWA on :8099 with an /api proxy
npm run preview:web:watch  # same, rebuilding on source changes
```

## Scripts

Run these from the repository root unless stated otherwise.

| Command | What it does |
|---|---|
| `npm run dev --workspace @biyahey/web` | Vite dev server on :5173 (HMR, no service worker) |
| `npm run build --workspace @biyahey/web` | `tsc -b` + production build into `apps/web/dist` |
| `npm run build` | Same as the build above (root alias) |
| `npm run preview --workspace @biyahey/web` | `vite preview` of `dist/` on :5173 |
| `npm run e2e --workspace @biyahey/web` | Playwright suite from `apps/web` |
| `npm run preview:web` | Build + serve the production PWA on :8099 (root script) |
| `npm run preview:web:watch` | Same, with a build watcher |
| `npm run map:style` | Regenerate `public/map/style.json` from the upstream style |
| `node apps/web/e2e/screenshots.mjs` | Regenerate `docs/screenshots/` from the running app |

`vite preview` is pinned to :5173 for parity with dev, and it does not compress
or proxy `/api`; use the root `preview:web` server when serving a real client.
Details in [docs/PERFORMANCE.md](../../docs/PERFORMANCE.md).

## Environment variables

Copy [`.env.example`](.env.example) to `.env.local` (git-ignored) and adjust.
Vite inlines `VITE_*` values at build/dev-start time, so restart the dev server
or rebuild after changing one.

| Variable | Default | Used by the app |
|---|---|---|
| `VITE_API_URL` | `http://localhost:8787` | API origin (`lib/api.ts` and `lib/platform.ts`); set `/api` when the same-origin Worker proxies the API, or the Worker origin in local dev |
| `VITE_TURNSTILE_SITE_KEY` | unset | Optional Cloudflare Turnstile site key; when set, `/contribute` renders the widget and sends `turnstileToken` |
| `VITE_COMMUNITY_REPO_URL` | `https://github.com/andrewhmir/BiyaHey` | Repository whose issue tracker receives `/contribute` submissions when the platform API is unreachable; point a self-hosted deployment at its own fork |

There is no issue-reporting environment variable in the current build: nothing in
`apps/web/src` reads one, and the About-data "report an issue" link is not wired
in the UI.

## Project layout

| Path | Contents |
|---|---|
| [`src/app.tsx`](src/app.tsx) | `LocaleProvider`, router and the route table (lazy screens) |
| [`src/main.tsx`](src/main.tsx) | React root and the post-paint data prefetch |
| [`src/screens/`](src/screens) | One file per route: Home, Search, Results, Trip, Live, Saved, AboutData, Contribute |
| [`src/components/`](src/components) | Shell (Layout, Header, Panel), search, route cards, trip timeline/fare, saved rows, provenance, footer |
| [`src/lib/`](src/lib) | BFF client and cache, plan cache, saved-trip storage, URL parsing, formatting, community submission builder |
| [`src/map/`](src/map) | MapLibre canvas, external map store, mode colours and labels |
| [`src/copy.ts`](src/copy.ts) | All rider-facing copy, Taglish (`tl`, default) and English (`en`) |
| [`src/i18n.tsx`](src/i18n.tsx) | Locale provider and `t()` |
| [`src/theme.css`](src/theme.css) | Tailwind v4 entry, design tokens, Figtree font faces, focus and reduced-motion rules |
| [`e2e/`](e2e) | Playwright specs (`plan`, `a11y`, `pwa`, `desktop`, `contribute`), helpers and the screenshot script |
| `public/` | Icons, self-hosted Figtree fonts and the trimmed map style |
| [`vite.config.ts`](vite.config.ts) | Vite, dev compression, PWA manifest, service-worker caching |
| [`playwright.config.ts`](playwright.config.ts) | Browser projects, viewports, retries and base URL |

## PWA build notes

- `npm run build` emits the static app, `manifest.webmanifest`, `sw.js` and
  `registerSW.js` into `apps/web/dist`. The service worker (`autoUpdate`)
  precaches the app shell, the lazy screen chunks, the fonts and the map style,
  and runtime-caches map tiles and the two registry GETs.
- The **dev server has no service worker**, so installability, the manifest and
  offline reload can only be verified against a production build — the preview
  server above, or the PWA spec, which builds `dist/` and boots its own
  `vite preview` on :4173 plus a CORS-configured BFF on :8788.
- There is no custom install prompt component; the browser's own install UI is
  used. The app is installable because the manifest and service worker are
  present.
- The basemap style is committed at `public/map/style.json`; regenerate it with
  `npm run map:style` after changing the upstream style, and keep the committed
  file in sync (the script has a `--check` mode).

## Testing

Playwright specs live in [`e2e/`](e2e) and run against the live stack (Vite
:5173, BFF :8787, MOTIS :8080). Install the browser once, then run from the
repository root:

```bash
npx playwright install chromium
npm run e2e --workspace @biyahey/web
```

A pre-installed browser can be selected with `BIYAHEY_CHROME_PATH`. The PWA spec
needs :4173 and :8788 free. Unit tests for this workspace's pure library modules
run under the repository's `npm test` (Vitest, node environment) — the browser
flows themselves are Playwright, not a DOM test runner. Full details, project
viewports, retries and the CI split are in
[docs/TESTING.md](../../docs/TESTING.md).

## Where to read next

- [docs/WEB-APP.md](../../docs/WEB-APP.md): the front-end architecture and
  conventions.
- [docs/TESTING.md](../../docs/TESTING.md): the whole test strategy.
- [docs/DEVELOPMENT.md](../../docs/DEVELOPMENT.md): local stack, ports, env vars
  and the data build.
- [docs/API.md](../../docs/API.md): the BFF endpoints this app calls.
- [CONTRIBUTING.md](../../CONTRIBUTING.md): copy, design, accessibility and
  commit conventions.
