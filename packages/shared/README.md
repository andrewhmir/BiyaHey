# `@biyahey/shared`

Private, source-only workspace package shared by the PWA and the BFF. It holds
the wire DTOs both sides agree on, the fare engine, and the provenance helpers.
There is no publish step: `package.json` points `main` and `types` at
`src/index.ts`, so consumers compile the TypeScript sources directly.

## What it is for

- **One wire contract.** The BFF produces `PlanResponse`, `SearchResponse` and
  `FareQuote` objects and the PWA consumes them. Both import the types from
  here, so a field rename or an additive field is a single change.
- **One fare engine.** The BFF prices every leg with `quoteFareForLeg` and sums
  journeys with `sumFares`; the tests compare the engine against the committed
  YAML matrices.
- **Browser-safe helpers.** `decodePolyline` (the PWA draws the same geometry
  the BFF measured) and `joinAttributions` (the PWA joins the provenance rows
  the BFF sent) run in the browser.
- **A Node-only registry loader.** The BFF loads `data/provenance/sources.yaml`
  at boot through a separate package subpath that uses `node:fs` and `yaml`,
  which a browser bundle must never include.

The HTTP reference is [docs/API.md](../../docs/API.md); the system context is
[docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md).

## Package layout

| File | Runtime | What it contains |
|---|---|---|
| `src/index.ts` | browser + Node | The browser-safe barrel: re-exports `domain.ts`, `fares.ts` and `types.ts`; adds `TOOLCHAIN_OK` |
| `src/domain.ts` | browser + Node | Itinerary, leg, stop, search and fare-status DTOs, `joinAttributions` and `decodePolyline` |
| `src/types.ts` | browser + Node | `FareMode`, `FareQuote`, `FareQuoteResponse` and `LegFareInput` |
| `src/fares.ts` | browser + Node | The fare rules, `FARE_MODES`, `quoteFareForLeg`, `sumFares`, `isFareStale` and the staleness/effectivity constants |
| `src/provenance.ts` | **Node only** | `SourceId`, `DataSource`, the registry loader, source validation and attribution helpers |
| `src/*.test.ts` | Node (Vitest) | Barrel guard, fare engine, registry and toolchain tests |

`package.json` declares two entry points:

| Specifier | Resolves to | Intended consumer |
|---|---|---|
| `@biyahey/shared` | `src/index.ts` | The PWA (Vite bundle) and the BFF |
| `@biyahey/shared/provenance` | `src/provenance.ts` | The BFF, scripts and tests that run in Node |

## Browser-safe barrel vs Node-only subpath

The split exists because the PWA is a browser bundle. `provenance.ts` reads the
registry from disk with `node:fs` and parses YAML with the `yaml` package; if it
were reachable from the barrel at runtime, the bundle would either fail to build
or carry a Node shim it cannot execute.

The rules that keep the split real:

- **Never add a runtime import of `provenance.ts` to `index.ts`** — not directly,
  not through `domain.ts` or `fares.ts`. A type-only re-export is fine because
  the compiler erases it; `domain.ts` uses `export type { DataSource, SourceId }`
  for exactly that reason.
- **Never add a `node:` built-in import to the barrel's runtime graph.**
- **Keep the browser-safe helpers in the barrel.** `joinAttributions` is the
  browser counterpart of the Node-only `attributionFor`; `decodePolyline` is the
  only polyline decoder either side uses, so the plotted shape and the measured
  fare distance cannot drift.
- **`src/browser-barrel.test.ts` is the guard.** It imports the real package
  specifier, statically walks the barrel's runtime import graph, and fails if it
  finds a `node:` specifier or a runtime import of `provenance.ts`. It also
  asserts that `attributionFor` is not exported from the barrel while
  `joinAttributions` is.

If a new helper needs both a browser and a Node form, put the browser form in
`domain.ts` (or a new browser-safe module re-exported from `index.ts`) and the
Node form in `provenance.ts`.

## Domain types

The planning and display types live in `src/domain.ts`:

| Group | Types |
|---|---|
| Planning | `PlanRequest`, `PlanPlaceInput`, `PlanStopInput`, `PlanPreferences` |
| Itineraries | `PlanResponse`, `ItineraryDto`, `LegDto`, `LegPlaceDto`, `LegStopDto`, `LegGeometryDto`, `LegMode` |
| Search | `SearchResponse`, `SearchGroup`, `SearchResultDto` |
| Fares | `FareStatusDto`, `FareQuote` (from `types.ts`) |
| Rendering helpers | `joinAttributions`, `decodePolyline` |

The wire field tables are in [docs/API.md](../../docs/API.md). Two conventions
matter when touching these types:

- **`POST /plan` stays `v: 1`.** New fields are optional and additive. Send an
  optional flag only when it is true or the value exists; absence means "not
  applicable", never `false`. That is why `fallback`, `fareIncomplete`,
  `geometry`, `approximate`, `fareNotPublished`, `tricycleHint`,
  `informalTransfer` and `stops` are optional, and why cached payloads from
  before those fields existed stay valid.
- **Use the shared vocabulary.** Leg modes are the `LegMode` union, not free
  strings; a leg's `sourceIds` and an itinerary's `sources` are registry ids,
  not display names. A new mode is an additive change to the union; a new
  dataset id is a change to the registry and `SourceId` together.

`joinAttributions(sources)` joins the `attribution` strings with ` · ` in the
order given (the BFF returns canonical registry order) and skips blank strings.
`decodePolyline(points, precision = 5)` decodes a Google-encoded polyline of
`[lat, lon]` deltas into `[lat, lon]` pairs; it never throws, ending at the last
complete vertex on malformed input, so a corrupt cached payload cannot crash a
render. MOTIS's pinned build sends `precision: 6`, so pass the reported value
through instead of assuming the default.

## Fare engine (`src/fares.ts`)

Exported surface:

| Export | Purpose |
|---|---|
| `FARE_MODES` | The 12 priceable modes, in `FARE_RULES` declaration order |
| `FARE_STALE_AFTER_DAYS` | `183` — the staleness threshold |
| `FARE_MATRIX_EFFECTIVE_FROM` | `2026-09-28` — the LTFRB PUV matrix date reported by `/fares/status` |
| `quoteFareForLeg(input)` | Prices one leg |
| `sumFares(quotes)` | Sums priced legs into one journey fare |
| `isFareStale(effectiveFrom, today)` | The 183-day rule |

Rules and invariants:

- **Money is rounded to two decimal places**, and a quote's `breakdown` lines
  sum to its `amount`. Timeless comparisons (`sumFares`) work on the rounded
  values.
- **Distance fares** charge a base fare for the first `baseKm`, then `perKm` on
  the remainder. UV Express has no base fare.
- **Rail bands** prorate the published minimum–maximum band to whole pesos, then
  apply the line discount; a distance beyond the line is clamped to the line
  length so the quote cannot exceed the published maximum. MRT-3 and LRT-2 use
  the 50% discount; the LRT-2 band is provisional and its quote is
  `confidence: "estimated"` with a "provisional band" breakdown label.
- **LRT-1** uses a boarding fare plus a per-kilometre formula and is not
  discounted.
- **P2P** charges the operator's `routeFare` plus a 15% premium and requires a
  finite, non-negative route fare.
- **The Pasig River Ferry** is free.
- **`freeRideOverride: true` overrides any mode to zero**, marks the quote
  `estimated` and uses the "Free-ride service contract (unverified status)" line.
  It also waives the P2P route-fare requirement.
- **`sumFares` keeps the earliest `effective_from`** (a total is only as fresh
  as its oldest leg), downgrades confidence to `estimated` if any leg is
  estimated, and reports `source_id: null` with source-prefixed breakdown labels
  when legs mix sources. An empty list is a `RangeError`, because a journey with
  no fares has no honest date to report.
- **Input guards throw `RangeError`**, not `TypeError`: a non-finite or negative
  distance, an unknown mode (including prototype keys such as `toString`,
  `constructor` and `__proto__`), a P2P leg without a route fare, or an invalid
  date.
- **Staleness uses UTC calendar dates.** `isFareStale` is `true` only when the
  effective date is more than 183 days before `today`; exactly 183 days is
  fresh, 184 is stale, and a future effective date is not stale. Malformed or
  impossible dates throw `RangeError`.

The engine is hand-curated in TypeScript; `data/fares/fares-2026-09-28.yaml` and
`data/fares/rail-tables.yaml` are the pipeline-facing form of the same numbers.
`src/fares.test.ts` quotes every row of both files and compares amounts, dates,
sources and confidence, so a change to one side without the other fails the
suite. Update both together. The committed data files and their schemas are
documented in [docs/DATA.md](../../docs/DATA.md).

## Provenance loader (`src/provenance.ts`, Node only)

`SourceId` is the union of the 11 stable ids: `osm`, `osm-wiki-jeepney`,
`ltfrb-fares`, `rail-fares`, `mmda-ferry`, `psgc`, `photon`, `openfreemap`,
`motis`, `crowd-reports` and `walk-estimate`.

`DataSource` is one registry row: `id`, optional `kind`, `name`, `publisher`,
`url`, `licence_spdx`, `licence_url`, `coverage`, `last_checked`, `attribution`,
optional `method` and `used_for`. A `kind: "derived"` row (today only
`walk-estimate`) states its `method`, claims no dataset licence
(`licence_spdx: "NOASSERTION"`) and omits `licence_url` entirely.

Exports and behaviour:

| Export | Behaviour |
|---|---|
| `resolveDataDir()` | Walks up from the module location to find `data/provenance/sources.yaml`, so the loader works from the repository root, a package directory or a compiled/hosted layout |
| `loadProvenance(dataDir?)` | Reads and validates the registry, returning a `Map<SourceId, DataSource>` in canonical registry order; it throws if the file is missing or malformed |
| `assertKnownSources(ids, registry?)` | Throws `UnknownSourceError` for an unregistered id; otherwise returns the known ids de-duplicated in canonical registry order |
| `provenanceFor(ids, registry?)` | Returns the full `DataSource` rows for `ids`, in canonical registry order |
| `attributionFor(ids, registry?)` | Joins the rows' attributions with ` · `, in canonical registry order |
| `UnknownSourceError` | The error the BFF's centralized handler maps to `422 UNKNOWN_SOURCE` |
| `ProvenanceRegistry` | Read-only map type used by the routes |

Registry order is canonical: callers pass ids in any order and get registry
order back, so attribution and `sources[]` arrays are stable. The committed
registry is [`data/provenance/sources.yaml`](../../data/provenance/sources.yaml)
and is validated against
[`data/provenance/schema/sources.schema.json`](../../data/provenance/schema/sources.schema.json)
by `npm run validate:data`.

## How to add or change a DTO or type

1. **Decide the layer.** A wire type or a browser-safe helper belongs in
   `domain.ts` or `types.ts` and is exported through the barrel. Anything that
   needs `node:fs`, `yaml` or the data directory belongs in `provenance.ts`.
2. **Prefer an additive optional field.** Keep `v: 1`; if the field is only
   meaningful when true, make it optional and omit it otherwise. A required
   field or a renamed field is a breaking change and needs a version bump.
3. **Edit the source type.** The barrel re-exports whole modules with
   `export *`, so no export list needs updating.
4. **Update the contract.** Add the field to the tables in
   [docs/API.md](../../docs/API.md), and to the consumer (BFF mapper and/or PWA
   renderer) that reads it.
5. **Prove the shape.** Add or extend a round-trip test — the BFF's contract
   tests serialize a payload and assert that absent optional fields stay absent —
   and a mapper test if behaviour changed.
6. **Run the checks** below. Never add a `node:` import to the barrel graph.

## Tests

| Suite | Covers |
|---|---|
| `src/browser-barrel.test.ts` | The barrel exports `joinAttributions` and not `attributionFor`; its runtime import graph contains no `node:` specifier and no runtime `provenance.ts` import |
| `src/fares.test.ts` | Every distance, UV, P2P, rail, ferry and free-ride rule; `sumFares`; the 183-day staleness boundary; and the YAML-to-engine agreement for both fare data files |
| `src/provenance.test.ts` | The 11-row registry, canonical ordering, deduplication, unknown-id errors and the `@biyahey/shared/provenance` subpath resolution |
| `src/toolchain.test.ts` | The barrel loads and `TOOLCHAIN_OK` is exported |

```bash
# From the repository root
npx vitest run packages/shared
npm run typecheck
```

The suites are offline: they read the committed `data/fares/` and
`data/provenance/` files and never call the network or the router. They run as
part of `npm test` and `npm run ci`; see [docs/TESTING.md](../../docs/TESTING.md)
for the full test strategy.

## Related documentation

- [docs/API.md](../../docs/API.md) — the HTTP wire contract and field tables
- [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md) — components and data flow
- [docs/DATA.md](../../docs/DATA.md) — committed datasets, schemas and provenance
- [`services/api/README.md`](../../services/api/README.md) — the BFF that consumes the Node subpath
- [`package.json`](package.json) — exports map and test script
