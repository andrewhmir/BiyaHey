# Web app

How the BiyaHey! PWA is built: the app shell, every screen, how a trip lives in
the URL, the client data and map layers, the Taglish copy system, and the
offline/PWA behaviour. Read this before changing `apps/web/`. Run and test
commands are in [DEVELOPMENT.md](DEVELOPMENT.md) and [TESTING.md](TESTING.md);
the HTTP contract the app consumes is [API.md](API.md).

The app talks to one base URL but two API surfaces: the Fastify BFF (planning,
provenance and fares) and the hosted platform's Cloudflare Worker (anonymous
submissions, photo evidence, status pages, moderation and the developer data
API). In the Cloudflare deployment the same Worker also proxies the planner
paths, so a single `VITE_API_URL=/api` reaches everything. The BFF client lives
in [`lib/api.ts`](../apps/web/src/lib/api.ts); the platform client in
[`lib/platform.ts`](../apps/web/src/lib/platform.ts).

## Stack and entry points

The workspace is `apps/web` (package `@biyahey/web`): React 19, React Router 7,
TypeScript, Vite, Tailwind CSS v4 and MapLibre GL, built into an installable PWA
with `vite-plugin-pwa`.

| File | Role |
|---|---|
| [`apps/web/src/main.tsx`](../apps/web/src/main.tsx) | Mounts `<App>` and starts the idle data prefetch after the first paint |
| [`apps/web/src/app.tsx`](../apps/web/src/app.tsx) | `LocaleProvider` + `BrowserRouter` + the route table |
| [`apps/web/src/components/Layout.tsx`](../apps/web/src/components/Layout.tsx) | App chrome, the persistent map and the panel every screen renders into |
| [`apps/web/src/i18n.tsx`](../apps/web/src/i18n.tsx) | Locale context and the bound `t()` |
| [`apps/web/src/copy.ts`](../apps/web/src/copy.ts) | Every rider-facing string, Taglish and English |
| [`apps/web/src/lib/platform.ts`](../apps/web/src/lib/platform.ts) | Browser client for the platform API: submissions, manage-token status, photos, moderation, developer keys and the registry export |
| [`apps/web/src/lib/imageCompress.ts`](../apps/web/src/lib/imageCompress.ts) | Client-side evidence-photo validation and compression (at most 1600 px JPEG, metadata stripped) |
| [`apps/web/src/components/platform/TurnstileWidget.tsx`](../apps/web/src/components/platform/TurnstileWidget.tsx) | Cloudflare Turnstile widget, rendered only when a site key is configured |
| [`apps/web/src/theme.css`](../apps/web/src/theme.css) | Tailwind entry, design tokens, font faces, global a11y rules |
| [`apps/web/vite.config.ts`](../apps/web/vite.config.ts) | Vite, PWA plugin, service-worker caching, dev-server compression |

## App shell

There is one page, not eight. [`Layout.tsx`](../apps/web/src/components/Layout.tsx)
renders the header, one persistent MapLibre map and one panel; a screen only
fills the panel. Navigating between screens never re-creates the map.

- **Header** ([`components/Header.tsx`](../apps/web/src/components/Header.tsx)):
  a navy utility bar on desktop (data link, GitHub, language toggle) over a white
  service bar with the brand link, nav (`/search`, `/saved`, `/sources`,
  `/developers`) and, on phones, the language toggle and a saved-trips button.
  The footer links to `/contribute`, `/developers` and `/moderate` as well.
- **Skip link**: the first focusable element jumps to `<main id="main">`.
- **Map**: loaded lazily behind the shell so MapLibre (~1 MB) never blocks the
  first paint. The map credit ([`MapCredit.tsx`](../apps/web/src/components/MapCredit.tsx))
  is painted by the shell, independent of the map chunk.
- **Panel** ([`components/Panel.tsx`](../apps/web/src/components/Panel.tsx)):
  a bottom sheet on phones and a fixed 400 px sidebar at `lg` (1024 px and up).
  On mobile it has three detents:

| Detent | Height | Used by |
|---|---|---|
| `peek` | `35dvh`, min 232 px | Home, the contribute map reticle |
| `half` | `58dvh` | Route options, trip detail, live walkthrough, the contribute line step |
| `full` | `92dvh` | Search, saved, data sources, contribute details/send and the correction finder |

A screen asks for its detent with `usePanelDetent(detent)`. The panel's first
render derives the same detent from `window.location.pathname`
(`initialDetentFor`), so a cold deep link paints the sheet at its final height
instead of animating on the first frame. The handle button cycles
peek → half → full → peek.

The panel measures itself with a `ResizeObserver` and publishes the covered
height through `mapActions.setInset`, so camera fits keep the drawn route
visible above the sheet. On desktop the map sits beside the sidebar, so the
inset is zero.

## Routes and screens

Routes are declared in [`app.tsx`](../apps/web/src/app.tsx). `Home` is the only
eagerly imported screen; every other screen is a `React.lazy` chunk (see
[Code splitting](#code-splitting-and-lazy-loading)). Unknown paths fall back to
Home.

| Path | Screen | File | Panel detent |
|---|---|---|---|
| `/` | Home: search pill, saved/data shortcuts, recent trips | [`screens/Home.tsx`](../apps/web/src/screens/Home.tsx) | peek |
| `/search` | Directions form: From, up to two via stops, To, typeahead | [`screens/Search.tsx`](../apps/web/src/screens/Search.tsx) | full |
| `/plan` | Route options for the trip in the URL | [`screens/Results.tsx`](../apps/web/src/screens/Results.tsx) | half |
| `/trip/:id` | Trip detail: timeline, fares, save | [`screens/Trip.tsx`](../apps/web/src/screens/Trip.tsx) | half |
| `/trip/:id/live` | Leg-by-leg walkthrough (no live tracking) | [`screens/Live.tsx`](../apps/web/src/screens/Live.tsx) | half |
| `/saved` | Saved trips and 30-day recents, readable offline | [`screens/Saved.tsx`](../apps/web/src/screens/Saved.tsx) | full |
| `/sources` | About data: provenance, licences, fare-matrix status | [`screens/AboutData.tsx`](../apps/web/src/screens/AboutData.tsx) | full |
| `/contribute` | Community route contribution: a line-first flow for a new route, a find-first flow for a correction | [`screens/Contribute.tsx`](../apps/web/src/screens/Contribute.tsx) | peek (reticle) / half (line) / full |
| `/s/:id` | Submission status for the rider who holds the manage token (`?token=…`) | [`screens/SubmissionStatus.tsx`](../apps/web/src/screens/SubmissionStatus.tsx) | full |
| `tl/s/:id`, `en/s/:id` | Language-prefixed aliases of the status route; the Worker also builds the language-less form | [`screens/SubmissionStatus.tsx`](../apps/web/src/screens/SubmissionStatus.tsx) | full |
| `/developers` | Public developer data API documentation: endpoints, keys, rate limits, licences and a curl example | [`screens/Developers.tsx`](../apps/web/src/screens/Developers.tsx) | full |
| `/moderate` | Cloudflare Access-gated moderation queue, submission detail, decisions, registry export and (admins only) developer API keys | [`screens/Moderate.tsx`](../apps/web/src/screens/Moderate.tsx) | full |

The shell is rendered by a parent route (`<Route element={<Layout />}>` with the
screens as children), so all paths share one map, header and panel.

## The URL is the trip state

There is no global trip store: a trip is the query string. Helpers live in
[`lib/trip.ts`](../apps/web/src/lib/trip.ts).

| Parameter | Meaning |
|---|---|
| `from` | Origin as `lat,lon` |
| `fromName` | Rider-readable origin label (optional, display only) |
| `dest` | Destination as `lat,lon` |
| `name` | Rider-readable destination label (optional, display only) |
| `via` | JSON array of up to two served via stops, each `{lat, lon, stopId, name}` |

`parseTripParams()` never throws: malformed coordinates are dropped, a bad `via`
entry is skipped rather than failing the whole array, and out-of-range values are
rejected. `buildTripQuery()` rebuilds the same string (the `via` payload is
encoded exactly once) and `buildPlanPath()` / `buildSearchPath()` wrap it as
`/plan?...` / `/search?...`. `MAX_TRIP_STOPS` is 2 because MOTIS accepts at most
two `via` stops.

The URL round-trips through the flow:

- The search form pre-fills from the query string and navigates to
  `buildPlanPath(draft)` on submit.
- Route options parse the same query into a `POST /plan` body with
  `planRequestFor()`, so a shared `/plan?...` link needs no client state.
- Each route card's detail link carries the query to `/trip/:id` (plus the
  rider's place labels), so the trip screen can show real names instead of
  router placeholders such as `END` or `Platform 12`.
- The trip's back link is the `/plan` URL it came from (`planPathFor`) or the
  parsed query when the URL still has both endpoints; the Edit action on route
  options goes back to `/search` with the query preserved.
- "Start trip" links to `/trip/:id/live` keeping `location.search`, and the
  walkthrough's back link keeps it too.

The deployment consequence: a static host must serve `index.html` for unknown
paths (SPA history fallback) or deep links break. See
[INTEGRATION.md](INTEGRATION.md).

## Data layer

Server reads go through one of two typed clients: the BFF client for planning,
search, fares and provenance, and the platform client for submissions, media,
moderation and the developer data API. The app never calls MOTIS and never
computes a fare. The domain types are browser-safe exports from
[`packages/shared/src`](../packages/shared/src/index.ts).

### BFF client — `lib/api.ts`

[`lib/api.ts`](../apps/web/src/lib/api.ts) owns the base URL, timeout, error
shape and the small stale-while-revalidate cache.

- **Base URL**: `VITE_API_URL`, inlined at build time, defaulting to
  `http://localhost:8787`.
- **Timeout**: every request aborts after 8 s (`TIMEOUT_MS`) and surfaces an
  `ApiError`.
- **Error codes** (`ApiError.code`): `network`, `timeout`, `aborted`, `http`
  (with `status`). Screens branch on the code, not on message text.
- **Request functions**: `searchPlaces()` (`GET /search?q=&near=`),
  `planTrip()` (`POST /plan`), `revalidateSources()` / `fetchSources()`
  (`GET /sources`), `revalidateFaresStatus()` / `fetchFaresStatus()`
  (`GET /fares/status`), plus synchronous `cachedSources()` /
  `cachedFaresStatus()` for a first render with no skeleton.

The two registry GETs share a stale-while-revalidate cache:

| Setting | Value |
|---|---|
| Cache keys | `sources`, `fares/status` |
| Memory cache | `Map` for the current visit |
| `sessionStorage` prefix | `biyahey.v1:swr:` |
| Fresh window (`FRESH_MS`) | 60 s, matching the BFF's `Cache-Control: max-age=60` |
| Session TTL | 10 min; an older tab revalidates on the next read |
| Dedupe | one in-flight request per key, shared by the prefetch and screen mounts |

A cached payload younger than the fresh window is returned without a network
read; otherwise the cached data still paints and one shared background request
revalidates it. Data restored from `sessionStorage` is re-validated with a type
guard, because storage is not a type system. If the background revalidation
fails, a screen with data keeps showing it; a cold screen shows its error state.

### Platform client — `lib/platform.ts`

[`lib/platform.ts`](../apps/web/src/lib/platform.ts) is the browser client for
the hosted platform. It follows the same conventions as `lib/api.ts` — one base
URL, an abort-based timeout, and an error type the screens branch on — and adds
the Worker's machine error code and retry hint because the platform screens must
say *why* a send failed.

- **Base URL**: `PLATFORM_API_BASE_URL = VITE_API_URL ?? '/api'`. In the
  Cloudflare deployment the PWA and the API share an origin, so `/api` reaches
  the Worker; a self-hosted build points `VITE_API_URL` at the platform origin.
- **Timeouts**: 8 s for reads, 15 s for submission create, 45 s per photo upload
  (`UPLOAD_TIMEOUT_MS`), because a phone camera image can be slow to send.
- **Errors**: `PlatformApiError` extends the shared `ApiError` with
  `serverCode` (`RATE_LIMITED`, `TURNSTILE_FAILED`, `TOKEN_INVALID`, …) and
  `retryAfterSeconds` parsed from the error body or the `Retry-After` header.
  `platformErrorKey()` maps a failure to a copy key, so a screen never invents a
  sentence and both locales stay in step.
- **Functions**: `createSubmission()`, `getSubmissionStatus()`,
  `withdrawSubmission()`, `uploadSubmissionPhotos()`, `fetchAdminIdentity()`,
  `fetchAdminQueue()`, `fetchAdminSubmission()`, `decideSubmission()`,
  `createApiKey()`, `fetchAdminKeys()`, `revokeApiKey()` and
  `fetchCommunityExport()`. Each validates the response shape before returning
  it, so a broken Worker cannot produce a dead status link or a rendered
  half-row.
- **Photo upload**: one photo per request, because the Worker's upload is
  all-or-nothing per request and that is the only way to attribute a failed
  file. A `400 UPLOAD_INVALID` or `415 UNSUPPORTED_MEDIA` is reported for that
  file and the batch continues; a credential, quota or closed-submission failure
  aborts the rest. The manage token travels as a bearer token, so it never
  appears in a proxy log.
- **Turnstile**: `VITE_TURNSTILE_SITE_KEY` (optional, build-time) makes
  `/contribute` render the widget and send its token as `turnstileToken`. When
  the key is unset, no widget is shown and the Worker skips the check outside
  staging/production; the hidden `website` honeypot is always sent. A Turnstile
  failure surfaces as `platform.error.botCheck`.

The manage token is the rider's only credential, so the client keeps it in
`localStorage` under `biyahey.v4:submissions` (namespaced and versioned; at most
20 remembered submissions; item fields `id`, `manageToken`, `statusPath` and
`createdAt`). `resolveSubmissionRef()` reads the id from `/s/:id` and the token
from `?token=`, falling back to the stored token on the device that submitted;
`statusUrl()` and `fallbackStatusPath()` build the copyable absolute link.

### Idle prefetch — `lib/prefetch.ts`

[`lib/prefetch.ts`](../apps/web/src/lib/prefetch.ts) warms `GET /sources` and
`GET /fares/status` once, off the critical path: after the `load` event and the
first-contentful-paint entry, on `requestIdleCallback` (2.5 s timeout) or a
1.5 s fallback, and only when the browser does not report `saveData`. Failures
are silent; the screens keep their own error UI. The prefetch goes through the
same cache and dedupe rules, so it cannot double-fetch against a screen mount.

### Plan cache — `lib/planCache.ts`

[`lib/planCache.ts`](../apps/web/src/lib/planCache.ts) is an in-memory
`Map<itineraryId, {itinerary, sources}>`. `rememberPlan()` clears it and stores
every itinerary of the latest `POST /plan`; `/trip/:id` and `/trip/:id/live`
read it through `cachedTrip()`. The cache is deliberately not persisted: after a
reload a trip URL resolves from the saved snapshot (or a recent trip), never
from a stale plan. That is why a cold trip link shows "Saved snapshot (no live
ETA)" rather than fresh numbers.

### Saved trips and recents — `lib/saved.ts`

[`lib/saved.ts`](../apps/web/src/lib/saved.ts) persists snapshots in
`localStorage`, namespaced and versioned so a shape change cannot silently lie:

| Key | Contents |
|---|---|
| `biyahey.v3:saved` | Up to 50 saved snapshots |
| `biyahey.v3:recents` | Up to 20 recently opened fresh plans |
| `biyahey.v3:locale` | Chosen locale (owned by `i18n.tsx`) |

A `SavedTrip` stores the itinerary as planned, the `sources[]` that produced it,
`savedAt`, an optional rider nickname and optional origin/destination labels.
`isSavedTrip()` rejects malformed rows on read. Recents older than 30 days are
filtered out on read, and every read tolerates blocked storage by returning an
empty list. `saveTrip()` never duplicates an itinerary id and keeps the list
capped; delete, rename, restore and the 6-second undo live in the Saved screen.

Staleness is computed, not stored, by
[`components/saved/staleness.ts`](../apps/web/src/components/saved/staleness.ts):
a snapshot older than 30 days is `expired`; one priced by the LTFRB PUV matrix
(`ltfrb-fares`) is `fare-changed` when the current matrix date differs, else
`fresh`; everything else (rail, ferry, mixed, offline) is `unknown`. The screen
never presents `unknown` as fresh, and a failed fare-status request can never
blank the stored lists.

## Map architecture

### Store — `map/store.ts`

[`map/store.ts`](../apps/web/src/map/store.ts) is a tiny external store read with
`useSyncExternalStore`. Screens and the map both write through `mapActions`, so
one state decides what the map draws.

| State | Meaning |
|---|---|
| `mode` | `home` (nothing drawn), `options` (every alternative), `detail` (one itinerary), `sketch` (an ordered stop sketch) |
| `itineraries`, `selectedId` | The plan and the emphasised option |
| `activeLegIndex` | Focused leg in detail mode |
| `endpoints` | Origin / via / destination pins |
| `sketch` | Ordered sketch pins, non-null only in sketch mode |
| `sketchPath` | Street-following path for the sketch pins (BFF-routed), or `null` for the straight connector |
| `sources` | Provenance rows for the drawn data |
| `userLocation` | Device fix, when the rider asks for one |
| `fit` | `{kind, nonce}`; every camera refit bumps the nonce |
| `inset` | Chrome pixels covering the map, published by the panel |
| `loading` | True while a plan the map is drawing is in flight |

Actions: `reset`, `showOptions` (draws all, selects the first), `selectItinerary`
(options mode only), `showDetail` (one itinerary, optional active leg),
`focusLeg` (detail mode only), `showSketch` (the ordered contribute sketch),
`setSketchPath` (replace the sketch line with the routed street path, sketch
mode only, no camera move), `setUserLocation`, `setSources`, `setLoading` and
`setInset`.
`endpointsFromDraft()` turns a URL draft into pins; `sketchEndpoints()` turns
the contribute stop list into the sketch pins.

`useShowDetail` waits for the panel's half detent to settle before fitting, so
the first camera move is calculated against the sheet's final height.

### Rendering — `map/MapCanvas.tsx`

[`MapCanvas.tsx`](../apps/web/src/map/MapCanvas.tsx) lazy-loads MapLibre, points
its worker at the Vite-emitted asset, and draws `/map/style.json` — a
self-hosted, trimmed OpenFreeMap Liberty style (built by
`npm run map:style`) rather than a cross-origin style fetch. The map starts at
central Metro Manila (`[120.9842, 14.5995]`, zoom 11), disables rotation and
world copies, and turns off tile fade-in.

Three GeoJSON sources are added on `style.load`:

| Layer | What it paints |
|---|---|
| `route-other` | Unselected alternatives, grey |
| `route-selected` | Selected non-walk legs, mode colour |
| `route-selected-walk` | Selected walk legs, grey dashed |
| `route-active` | Halo behind the focused leg |
| `pin-dot` | Origin (green), destination (red), via (grey) |
| `pin-user` | The device location (brand blue) |
| `sketch-line-halo`, `sketch-line` | The contribute sketch: a white casing under a dashed brand-blue line joining the ordered stops along the BFF-routed street path (`POST /route-sketch`); the straight pin-to-pin connector is the fallback while the request is in flight or when a pair cannot be routed |
| `pin-label` | The stop's list-position number on each placed sketch pin; a typed stop with no coordinates has no pin, so the numbers can skip |

Leg geometry comes from the itinerary's encoded polyline
(`decodePolyline`) or, when absent, a straight line between the leg endpoints.
Colours come from [`map/modes.ts`](../apps/web/src/map/modes.ts) and are shared
with the mode ribbons and the timeline:

| Mode | Colour |
|---|---|
| walk | `#6b7280` |
| jeepney | `#00af5f` |
| bus | `#ff4d00` |
| MRT-3 / LRT-1 / LRT-2 | `#0066eb` |
| ferry | `#0ea5e9` |
| UV Express | `#7c3aed` |
| P2P | `#0052bc` |
| tricycle | `#d97706` |

Mode labels are copy keys, not colours: every ribbon chip and timeline row
carries the mode name in text, so colour is never the only signal.

### Camera fit and active leg

`fit.kind` is `all` (every drawn alternative), `selected` (the selected
itinerary), `active-leg` (one leg) or `sketch` (the contribute stop pins). `updateMap()` runs `fitBounds()` with
padding `top 64`, `right 48` (`80` in sketch mode, clear of the locate control), `bottom max(48, inset.bottom + 24)` and
`left max(48, inset.left + 24)`, capped at zoom 16.5 with a 700 ms animation,
and handles each nonce once.

Tapping the map in options mode selects that route; in detail mode it toggles
the focused leg. Tapping a timeline step or using the live walkthrough's
Previous/Next calls `focusLeg`, and the camera follows. Hover highlighting is
desktop-only, coalesced into one `queryRenderedFeatures` per animation frame,
and skipped when no input can hover.

A locate button performs one bounded geolocation read (8 s) and flies to the
fix; a denial or timeout leaves the map usable. The basemap attribution
(OpenStreetMap, OpenFreeMap, OpenMapTiles) is always painted by `MapCredit`.

## Copy and i18n

`src/i18n.tsx` provides `LocaleProvider` and `useCopy()`, which returns
`{locale, setLocale, t}`. `t(key, vars)` is the only way a screen may produce
rider-facing text, and the default locale is **Taglish (`tl`)**.

- The dictionary lives in [`copy.ts`](../apps/web/src/copy.ts) as one object per
  locale with the same keys. `Base` (`tl`) defines the key type; English is
  typed as `Record<StringKey, string>`, so a missing or misspelled key fails
  `tsc` rather than a runtime lookup.
- `translate()` looks up the selected locale, falls back to `tl`, then to the
  key itself, so a missing string can never break a render.
- `{name}` placeholders are filled by `fill()`; use them for counts, times,
  amounts and names rather than concatenating sentences.
- Keys are grouped by screen with section comments (`home.*`, `search.*`,
  `routes.*`, `trip.*`, `saved.*`, `about.*`, `contribute.*`, `mode.*`,
  `platform.*`, `status.*`, `developers.*`, `moderate.*`, `submit.*`, `photo.*`,
  …). Keys shared by more than one screen live under `common.*`.
- Copy is plain-language Taglish first, then English. Filipino loanwords riders
  actually use (`sakay`, `baba`, `lipat`, `pamasahe`) are kept. Avoid jargon and
  never hardcode a sentence, `aria-label`, title or status message in a
  component — including numbers and units.
- The chosen locale is stored under `biyahey.v3:locale`; `document.documentElement.lang`
  follows it, and the header's `LocaleToggle` renders a `role="group"` with a
  pressed state per language.
- For pure helpers and module-level constants, `defaultT` binds the default
  locale without a React context.

## Theming, layout and accessibility

Tokens are defined in [`theme.css`](../apps/web/src/theme.css) with Tailwind v4
`@theme` and used by class name (`bg-brand`, `text-ink-soft`, `border-line`, …);
components do not use raw hex colours.

| Token group | Examples |
|---|---|
| Brand | `brand #0066eb`, `brand-strong #0052bc`, `brand-deep #00439b`, `brand-tint #e6f0fd` |
| Text | `ink #212529`, `ink-soft #495057`, `ink-faint #6b7280` |
| Surface | `canvas #f8f9fa`, `navy #162556`, `line #e9ecef`, `line-strong #dee2e6` |
| Status | `success #00af5f`, `warning #ffb900`, `danger #e12e2e` |
| Accent | `accent #ff4d00` |

Figtree is self-hosted as two variable `woff2` files under
`apps/web/public/fonts/` (SIL OFL 1.1, licence file beside them), preloaded for
latin and loaded with `font-display: swap`; there is no render-blocking Google
Fonts request. Map mode colours are data, not theme: they live in `map/modes.ts`
and are mirrored as `--color-mode-*` tokens.

`/contribute` keeps the blue palette but draws both flows with the same small
set of form primitives (`apps/web/src/components/contribute/fields.tsx`): flat
white cards with no shadow, grouped under a quiet card title, one brand-fill
primary action with outline secondaries, and status feedback spoken as a word
with a state dot rather than a pill. The groups are `role="group"` +
`aria-labelledby` elements, not `fieldset`/`legend`, because a legend renders in
the border line and notches the card edge. The add wizard and the correction
form share those primitives, so their fields, actions and status lines stay in
step.

The app targets **WCAG 2.2 AA**:

- one `<h1>` per screen and a sensible heading order;
- real `<button>` / `<a>` elements, never clickable `div`s;
- `aria-label` on icon-only controls (map locate, delete, rename, close, …);
- visible focus: global `:focus-visible` outline (2 px brand, 2 px offset), plus
  explicit `focus-visible` classes on custom cards and inputs;
- 48 px (Tailwind `min-h-12`) minimum targets for entry-point controls;
- `aria-live="polite"` status regions for loading, saved/deleted, fare and
  selection announcements, with `sr-only` text where the visual change is a
  colour or an icon;
- tabs (`Saved`) implement `role="tablist"` with Arrow/Home/End keyboard
  handling, `aria-selected`, `tabIndex` and `aria-controls`;
- `prefers-reduced-motion: reduce` disables animations, transitions and smooth
  scrolling;
- colour is never the only signal: mode ribbons carry labels, walk-fallback
  badges are text, and the panel handle has an accessible name;
- a skip link is the first focusable element.

The Playwright accessibility spec scans the core routes with the `wcag2a`,
`wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22a` and `wcag22aa` axe tags. It fails
on `critical` findings and reports `serious` ones (for example contrast) in its
JSON report, so a regression is visible even when the run can go green. Details
in [TESTING.md](TESTING.md).

## PWA and offline behaviour

`vite-plugin-pwa` is configured in
[`vite.config.ts`](../apps/web/vite.config.ts):

- **Manifest**: id and `start_url` `/`, scope `/`, `display: standalone`,
  `orientation: portrait`, `lang: tl`, name/short name, theme `#0066eb`,
  background `#f8f9fa`, and 192/512/maskable icons under `public/icons/`.
  `index.html` carries the matching `theme-color` meta tag.
- **Registration**: `registerType: 'autoUpdate'` with automatic injection; the
  build emits `registerSW.js`. A new build is swapped in by the service worker
  without an in-app prompt.
- **Precache**: the app shell (`js`, `mjs`, `css`, `html`, `svg`, `png`,
  `woff2`, `json`) plus the web manifest, with `navigationPreload`,
  `navigateFallback: '/index.html'`, a denylist for `/api/` and
  `cleanupOutdatedCaches`.
- **Runtime caching**:

| Pattern | Strategy | Cache |
|---|---|---|
| `/api/sources`, `/api/fares/status` | `NetworkFirst`, 3 s network timeout | `biyahey-api-data`, 8 entries, 24 h |
| `tiles.openfreemap.org` | `CacheFirst` | `biyahey-map-tiles`, 600 entries, 30 days |
| Google Fonts hosts | `StaleWhileRevalidate` | `biyahey-fonts`, 20 entries (the font is self-hosted; this rule only covers stray references) |

The dev server deliberately has **no service worker**, so installability and
offline behaviour are checked against a production build — `npm run build` plus
`npm run preview:web` (the repository's preview server, which also proxies
`/api`), or the PWA spec's own build/preview child processes. The app shell is
cached on first load, so a repeat visit paints from cache while the service
worker revalidates in the background.

Offline, the app boots from the precached shell and trip data comes from
`localStorage`: a saved trip reopens from its snapshot with its "Saved route (no
live data)" label and fare effectivity date, and `/saved` shows its offline
badge. Anything that was never saved or opened cannot be planned offline — the
UI says so rather than inventing data.

There is no custom in-app install banner. The manifest and service worker make
the app installable through the browser's own install UI; the `app.install*`,
`app.updateReady` and `app.offlineReady` strings in `copy.ts` are present in the
dictionary but are not currently rendered by a component.

## Community route contribution

`/contribute` supports two kinds — a new route (`route-add`) and a correction
to an existing one (`route-correction`) — for the road modes the registry
accepts: jeepney, UV Express and bus. Each kind is a three-step flow, and both
end on the same evidence step.

**A new route** is the route as a picture, then the details:

1. **Route.** The rider sees Start, the stops in travel order, and End as one
   ribbon, with a dashed `+ Add a stop` row that is never hidden behind a menu.
   One composer for the open slot offers the stop typeahead (biased to the last
   placed point), a `Use "<query>"` row so a terminal the search cannot return is
   one tap away, and `Drop a pin on the map`. After the start the sheet asks for
   the end next, because a two-terminal route is the common case; stops can be
   added, reordered and removed at any point. The map draws the line as numbered
   pins joined by a dashed path that follows the streets the BFF routed
   (`POST /route-sketch`, driving graph first, walking fallback), falling back to
   the straight pin-to-pin connector while the request is in flight or when a
   pair cannot be routed. The line is still a sketch, not the official alignment,
   and the step keeps the panel at the `half` detent so the map stays visible.
2. **Details.** Route code, name, the terminals the line already fixed (shown,
   not re-edited), via roads; operator, headways and length sit behind "more
   details" because most riders do not know them.
3. **Send.** A recap of the line, then contributor handle, evidence URL or
   photos, notes, the CC0 consent, the live YAML preview and the send actions.
   The primary action submits anonymously to the platform API: the screen solves
   the Turnstile widget (when the build has a site key), uploads the compressed
   photos with the manage token, and then shows a receipt with the status link
   to copy or open. The GitHub issue and YAML copy/download actions stay below it
   as the fallback for a self-hosted deployment or an unreachable API; when a
   send fails for network reasons the screen promotes that fallback and says so.

**A correction** starts by finding the route: `GET /routes` serves the build's
route catalog (611 rows on the current build; 371 of them have a registry-valid
route number), the rider searches it by number, name or terminal, and confirms
the pick on a card before any field appears. Step two asks *what* is wrong —
name and terminals, stops, roads, or service — and shows only the fields of the
ticked categories. Every field starts blank with the route's current value as its
placeholder, so the emitted `patch` contains only what actually changed. A
catalog row without a registry-valid route number is listed but not selectable,
with the reason spelled out and a link to the add flow.

**Dropping a pin.** `Drop a pin on the map` drops the panel to `peek` and shows a
fixed centre crosshair: the rider pans the map under it, which is more accurate
on a phone than tapping under a thumb. The BFF reverse-geocodes the point
(`GET /reverse-geocode`) into "nearest named place, area", and the rider confirms
("Use this location") or cancels (Escape). A pin is not a known OSM stop: it is
marked in the ribbon, its name is editable inline, and only that name travels —
the coordinates stay in the browser.

The stepper's "Next" validates only the step being left; submitting validates
the whole draft and jumps back to the first invalid step.
[`lib/communityStops.ts`](../apps/web/src/lib/communityStops.ts) holds the pure
line and step helpers, and [`lib/routePicker.ts`](../apps/web/src/lib/routePicker.ts)
the catalog search, so that behaviour is unit-tested without a DOM.

**The payload is still names-only.** Coordinates and stop ids from the sketch
never reach the registry row: the builder emits stop names, and the data build
resolves them against OSM stops exactly as before. A stop the map could not
place is still submitted by name and still reviewed; the map is a contribution
aid, not a second data source.

The pure builder is
[`lib/community.ts`](../apps/web/src/lib/community.ts); it owns validation, the
registry row and the GitHub issue URL shared by both flows.

- `validateCommunityDraft()` returns machine-readable `{field, code}` errors
  (`required`, `format`, `range`, `licence`, `unchanged`); the screen maps codes
  to localized copy and focuses the first failing field. Route codes are
  uppercased and must be 2–8 characters (`A–Z`, `0–9`); evidence must be an
  `https://` URL; a new route needs both endpoints and at least two named stop
  landmarks; a correction must change at least one field; the CC0 consent is
  required. `clearFieldsForScopes()`/`changedScopes()` keep the correction's
  category chips and the emitted patch in step.
- `draftToSubmissionYaml()` renders the exact `pending` row that would go into
  `data/community/route-submissions.yaml`, with a suggested id
  `sub-YYYYMMDD-<code>-add|fix`. A correction emits a `patch` containing only
  the changed fields — blank fields stay out instead of being written as
  `null`.
- **Open a GitHub issue** builds a prefilled issue URL (title, fenced YAML body,
  contributor checklist, `community-route` label) against the configured
  repository. `VITE_COMMUNITY_REPO_URL` sets that repository; it defaults to
  the upstream project, and a self-hosted deployment should point it at its own
  fork.
- **Copy YAML** / **Download YAML** export the same row for another channel.
  The download filename is `<submission-id>.yaml`.

With the platform API, the submission and any photo evidence are stored
server-side in D1 and R2 until review; the GitHub/YAML fallback still stores
nothing server-side and sends the rider through the issue tracker or a file. In
both cases a moderator checks the evidence before a row becomes `verified`, and
only verified rows reach the feed and the map. The workflow, guardrails and
reviewer checklist are [COMMUNITY-ROUTES.md](COMMUNITY-ROUTES.md); the build
pipeline side is in [PIPELINES.md](PIPELINES.md) and [DATA.md](DATA.md).

## Submission status, developer API and moderation screens

These three screens are thin clients for the platform API; the server is the
authority for every check they show.

### `/s/:id` — submission status

The rider's own submission. The manage token in the URL (`?token=…`) is the
credential; on the device that submitted, the token stored in
`localStorage` fills it in when the query is absent. The screen shows:

- the status — `pending`, `approved`, `rejected`, `changes_requested` or
  `withdrawn` — with a word and a state dot, not colour alone;
- the submission kind, reference id, submitted date and decision date;
- the moderator's decision note when there is one;
- the honest statement that an approved route appears only after the next data
  build, and that the page never includes the submission's payload or photos;
- **withdraw** while the status is still `pending`, with a confirmation step;
- a link back to `/contribute` (and a "new version" prompt when changes were
  requested).

An incomplete link (no id/token) or a wrong/expired token shows a calm
explanation instead of an error dump, and a list of submissions remembered on
this device is offered as a way back.

### `/developers` — public data API documentation

Static documentation for the read-only `/v1` surface, available without a key:
the base URL, optional API key tiers and rate limits, the endpoint table, a
copyable `curl` example, the bulk exports, the licence statement (ODbL feed,
CC0 submissions, MIT code) and a link to `/contribute`. The OpenAPI document it
links to is served by the Worker at `/api/v1/openapi.json` (relative to the API
base, `/v1/openapi.json`); the API contract itself is documented in
[API.md](API.md).

### `/moderate` — moderation console

Gated by Cloudflare Access before the app even loads, and enforced again by the
Worker on every API call. The screen:

- resolves the signed-in identity and role via `GET /admin/me`;
- lists the queue with status filters, a "load more" cursor and the kind,
  contributor, evidence presence and photo count per row;
- opens a detail with the submitted payload rows, evidence link, photos and the
  audit history;
- submits a decision — approve, reject or request changes — requiring a
  verification method **and** a note of at least ten characters when approving;
- offers the approved-rows YAML export (admin only);
- lists and mints developer API keys and revokes one (admin only), showing the
  plaintext key exactly once with a copy action.

A signed-in account that has no role, or an API call that bypasses Access, gets
the documented `403`/`401` state; the screen shows an actionable message rather
than failing silently. The queue filters, decision-method labels and export
copy are ordinary `moderate.*` keys, so both locales stay in step.

## Code splitting and lazy loading

Route-level splitting keeps the entry chunk small:

- `Home` is imported eagerly (it is the entry screen).
- `Search`, `Results`, `Trip`, `Live`, `Saved`, `AboutData`, `Contribute`,
  `SubmissionStatus`, `Developers` and `Moderate` are `React.lazy` chunks
  fetched the first time their route is visited.
- Each lazy route renders inside a `Suspense` fallback that claims the same
  panel detent as the arriving screen (`PanelScreenFallback`), so the sheet does
  not jump while a chunk streams in.
- `MapCanvas` is a separate lazy chunk because MapLibre is the heavy
  dependency; the shell and panel paint before the map chunk lands.
- The PWA service worker precaches the lazy chunks, so an offline reload still
  resolves every screen.
- The build sets `manifest: true` (used by the preview server), drops the
  `modulePreload` polyfill for browsers that support it natively, and keeps
  previously hashed files during preview builds so a page loaded just before a
  rebuild still finds its chunks.

## Adding to the app

**A screen**

1. Add `src/screens/YourScreen.tsx` exporting the component; call
   `usePanelDetent('peek' | 'half' | 'full')` and render into the panel only.
2. Add a `React.lazy` import and a `<Route>` in
   [`app.tsx`](../apps/web/src/app.tsx), wrapped with the existing `screen()`
   helper so it gets the right fallback detent.
3. If the path is new, add it to `initialDetentFor()` in
   [`Panel.tsx`](../apps/web/src/components/Panel.tsx) so a cold deep link opens
   at the right height.
4. Add copy keys to both dictionaries in
   [`copy.ts`](../apps/web/src/copy.ts) — Taglish first, then English. Never
   hardcode a string.
5. If the screen draws routes, go through `mapActions`; do not create a second
   map or a second store.
6. Add unit tests for pure logic in `src/lib/` and, if the screen is a browser
   flow, a Playwright spec under `apps/web/e2e/` (see [TESTING.md](TESTING.md)).

**A component**

Put it under the matching `src/components/<area>/` folder, use the theme tokens
and `t()` for all text, give icon-only controls an `aria-label`, keep entry-point
targets at least 48 px, and let colour be an accent rather than the only signal.
Reusable map colours/labels belong in `src/map/modes.ts`.

**A copy key**

Add it to the `tl` object first (that defines the key type), then add the same
key to `en` — `tsc` fails if English lags. Use `{placeholders}` for values,
group the key under the screen's existing prefix, and run `npm run typecheck`.

## Where to read next

- [DEVELOPMENT.md](DEVELOPMENT.md): local stack, ports, env vars, data build,
  the preview server and the checks.
- [TESTING.md](TESTING.md): unit, integration, Playwright, pipeline and CI
  layers, plus the manual release checklist.
- [API.md](API.md): the BFF endpoints and response shapes this app consumes.
- [ARCHITECTURE.md](ARCHITECTURE.md): how the PWA, BFF, MOTIS and data pipeline
  fit together.
- [PERFORMANCE.md](PERFORMANCE.md): measured load numbers, the fast preview
  path and the cache policy.
- [COMMUNITY-ROUTES.md](COMMUNITY-ROUTES.md): the submission and verification
  workflow behind `/contribute`.
- [`CONTRIBUTING.md`](../CONTRIBUTING.md): commit, copy, design and
  accessibility conventions.
