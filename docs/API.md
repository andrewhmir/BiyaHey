# HTTP API reference

This page is the complete HTTP contract of the BiyaHey! API in both deployment
shapes: the Fastify BFF (`services/api/`, self-hosted) and the Cloudflare Worker
(`services/worker/`, hosted platform). The system context is in
[ARCHITECTURE.md](ARCHITECTURE.md); to run a stack locally see
[DEVELOPMENT.md](DEVELOPMENT.md); the Cloudflare runbook is
[CLOUDFLARE.md](CLOUDFLARE.md).

## Two origins, one contract

The PWA inlines one `VITE_API_URL`, so the same screens work against either
shape. The difference is the path prefix: the self-hosted BFF answers at the
root, while the Worker answers under `/api` and proxies the planner paths to the
BFF.

| Surface | Self-hosted BFF | Hosted Worker |
|---|---|---|
| Planner and search | `/plan`, `/search`, `/route-sketch`, `/reverse-geocode` | `/api/plan`, `/api/search`, `/api/route-sketch`, `/api/reverse-geocode` (proxied to the VPS BFF) |
| Provenance, fares, route catalogue | `/sources`, `/fares/*`, `/routes` | `/api/sources`, `/api/fares/*`, `/api/routes` (native, from bundled data and R2) |
| Anonymous submissions and media | — | `/api/submissions*`, `/api/media/:photoId` |
| Moderation, API keys, registry export | — | `/api/admin/*` |
| Developer data API | — | `/api/v1/*` |

The sections below use the path of the service that owns the surface: BFF routes
are written without a prefix (the self-hosted shape), and platform routes are
written as the Worker serves them under `/api`. Add `/api` to a BFF path when
calling it through the Worker.

## Base URL and versioning

- **BFF**: listens on `PORT` (default `8787`), so a local self-hosted deployment
  answers at `http://localhost:8787`. It reaches the router over `MOTIS_URL` and
  reads data from `BIYAHEY_DATA_DIR`.
- **Worker**: `wrangler dev` serves `:8788`; a deployment serves one custom
  domain that also hosts the PWA, so `/api/*` is the API and everything else is
  the app. `PUBLIC_ORIGIN` is that origin.
- **PWA base**: `VITE_API_URL` is inlined at build time — `http://localhost:8787`
  for the BFF, `http://localhost:8788/api` to exercise the Worker locally, or
  `/api` when the same origin serves both (the preview server and the Cloudflare
  deployment).

The planner contract is versioned per response: `POST /plan` returns `"v": 1`.
New optional fields are added without bumping `v`; a client must ignore fields it
does not know and treat an absent optional field as "not applicable" (never as
`false`). The developer API is versioned in its path (`/v1`) and by its
`/v1/meta` response. A breaking change needs a new version.

All successful responses are JSON except the media, GTFS and YAML responses noted
below. `GET /sources` and `GET /fares/status` explicitly send
`application/json; charset=utf-8`; the other routes use the framework's JSON
content type. Send `Content-Type: application/json` on `POST` requests; the
photo upload is the one `multipart/form-data` endpoint.

## CORS

**Self-hosted BFF.** The PWA is served from a different origin than the BFF, so
cross-origin access is an explicit allow-list:

| Setting | Value |
|---|---|
| Allowed origins | `CORS_ORIGINS` (comma-separated), defaulting to `http://localhost:5173` and `http://127.0.0.1:5173` |
| Allowed methods | `GET`, `POST`, `OPTIONS` |
| Allowed request headers | `Content-Type` |
| Preflight cache | `Access-Control-Max-Age: 600` |
| Credentials | Not allowed |
| Wildcard | None |

An unlisted origin receives no `Access-Control-Allow-Origin` header. The request
may still execute on the server, but the browser blocks the response, which is
what stops an unrelated page from reading plan responses. A preflight
`OPTIONS /plan` from an allowed origin answers `204` with the CORS headers.

**Cloudflare Worker.** In production the PWA and the API share one origin, so the
app needs no CORS at all. Other browser origins are handled differently by
surface:

| Surface | `Access-Control-Allow-Origin` | Notes |
|---|---|---|
| `/api/v1/*` | `*` for `GET`/`HEAD` | Public read-only data; the rate-limit and validator headers are exposed so a browser can report quota and revalidate with `If-None-Match` |
| Everything else under `/api/*` | `PUBLIC_ORIGIN` plus the two Vite dev origins | An allow-list like the BFF's, never a wildcard; preflight answers `204` |
| Submission writes | Same allow-list | The PWA is same-origin in production; a self-hosted web build against the Worker must be in `PUBLIC_ORIGIN` |

## Caching

The two deploy-static GETs use HTTP caching so a warm visit costs nothing:

| Route | `Cache-Control` | Validator |
|---|---|---|
| `GET /sources` | `public, max-age=60, stale-while-revalidate=300` | Weak `ETag` derived from the serialized body |
| `GET /fares/status` | `public, max-age=60, stale-while-revalidate=300` | Weak `ETag`, one per date/staleness outcome |

The ETag is `W/"<base64url sha256 of the body>"`. Revalidate with
`If-None-Match`; a match answers `304` with an empty body while keeping the
`ETag` and `Cache-Control` headers. Comparison follows RFC 9110 weak rules, so a
strong spelling of the tag, a comma-separated list or `*` also matches. A
different representation is resent in full. `/health`, `/search`, `/plan`,
`/route-sketch` and `/fares/quote` are not cached.

On Cloudflare the same policy applies to `/api/sources`, `/api/fares/status` and
`/api/routes`, served natively by the Worker. Platform additions:

| Route | `Cache-Control` | Validator |
|---|---|---|
| `/api/v1/*` (all GETs) | `public, max-age=300` | Weak `ETag`; `If-None-Match` answers `304` with the freshness policy kept |
| `/api/media/:photoId` (approved) | `public, max-age=31536000, immutable` | Strong `ETag` from the sanitized bytes' SHA-256; supports `HEAD` and a single byte range |
| `/api/admin/photos/:photoId` | `private, no-store` | None; pending evidence is moderator-only |

## Errors

Every error uses the same body shape, in both shapes:

```json
{ "error": { "code": "INVALID_BODY", "message": "Invalid request body: origin.lat: must be between -90 and 90" } }
```

A `429` also carries `retryAfterSeconds` in the body and a `Retry-After`
header (seconds). The Worker reuses the BFF's codes and adds the platform codes
below; a client can branch on `code` regardless of which service answered.

| Code | Status | When it is returned |
|---|---|---|
| `INVALID_BODY` | `400` | A body or query parameter fails validation: malformed coordinates, a missing field, an impossible `today`, a malformed `near`, a `p2p` quote without `routeFare`, an unknown queue cursor, a decision missing its method/note, a filled honeypot, or a body the service cannot parse |
| `INVALID_MODE` | `400` | `POST /fares/quote` names a `mode` the fare engine cannot price |
| `UNKNOWN_SOURCE` | `422` | An itinerary cites a source id that is not in the active provenance registry. This is a contract guard, not a normal client error |
| `ROUTER_UNAVAILABLE` | `502` | The BFF could not reach MOTIS, the request timed out, MOTIS answered `5xx`, or its body was empty or not JSON. The Worker also returns this for a Tunnel/network failure or timeout on a proxied planner path |
| `ROUTER_ERROR` | `502` | MOTIS answered a `4xx`; the upstream status and detail are included in the message for operators |
| `INVALID_REQUEST` | `400` | Any other Fastify-raised `4xx` error that is not one of the cases above, for example an unsupported request media type |
| `NOT_FOUND` | `404` | The submission, photo, route, API key or API route does not exist, or is not visible to this caller (a pending photo is `404` publicly; a submission with a wrong token is `401`, never disclosed) |
| `RATE_LIMITED` | `429` | A quota or rate limit was hit; the body carries `retryAfterSeconds` and the response a `Retry-After` header |
| `TURNSTILE_FAILED` | `403` | A submission create did not present a valid Turnstile token, the deployment is missing its secret, or the bot check could not be completed |
| `UNAUTHORIZED` | `401` | A manage token or developer API key did not authenticate, or the Cloudflare Access session is missing/invalid |
| `FORBIDDEN` | `403` | Authenticated but not allowed: the Access email has no role, the role is insufficient (moderator for an admin action), or the client/email is blocklisted |
| `UPLOAD_INVALID` | `400` | A photo upload is not valid: wrong multipart shape, a file over 8 MiB, too many/few files, a duplicate photo, an unsupported or spoofed extension/declared type, or dimensions outside the limits |
| `UNSUPPORTED_MEDIA` | `415` | A photo's magic bytes are not JPEG, PNG or WebP |
| `SUBMISSION_CLOSED` | `409` | The submission is already decided (or withdrawn) and the action can no longer change it |
| `TOKEN_INVALID` | `401` | The manage token is missing or wrong; the same code covers both so a guesser cannot distinguish a real id |
| `SERVICE_NOT_READY` | `503` | The deployment lacks a binding or configuration it needs: Cloudflare Access is not configured, or the requested `/v1` artifact is not published in R2 yet. An expected state, not a server bug |
| `INTERNAL_ERROR` | `500` | An unhandled failure. The message is always the opaque `Unexpected server error`, so internals do not leak |

Error responses are not cached. Treat the diagnostic headers as meaningful only
on a `200` response.

## Diagnostic headers on `POST /plan`

A successful `/plan` response exposes what the fan-out and the filters did:

| Header | Value | Present when |
|---|---|---|
| `x-biyahey-motis-calls` | Decimal count of logical MOTIS `/plan` calls made | Every successful plan. One to three plan attempts, plus at most one walk-route call for the fallback |
| `x-biyahey-fallback` | `walk` | Only when the served itinerary is the synthesized walking estimate rather than a routed transit option |
| `x-biyahey-implausible-dropped` | Decimal count of unique itineraries dropped by the plausibility guard | Every successful plan |
| `x-biyahey-unsupported-dropped` | Decimal count of unique itineraries dropped because their mode or route family cannot be priced | Every successful plan |

The drop counts are de-duplicated across attempts, so a bad option that appears
in the base and the shifted search is counted once. A non-zero unsupported count
means the feed contains a mode family the BFF deliberately does not price (PNR
rail, a non-PRFS ferry, a P2P service); a non-zero implausible count means the
feed contains geometry that contradicts its timetable.

## `GET /health`

Liveness probe used by the compose healthcheck. It does not check the router or
the data directory.

```bash
curl -fsS http://localhost:8787/health
```

`200 OK`:

```json
{ "status": "ok" }
```

## `GET /sources`

Returns the active provenance registry as a JSON array in canonical registry
order. The repository registry has 11 rows; an alternate `BIYAHEY_DATA_DIR` may
carry a different registry, and `/plan` validates against whichever one is
loaded.

```bash
curl -fsS http://localhost:8787/sources
```

`200 OK`:

```json
[
  {
    "id": "osm",
    "name": "OpenStreetMap PH extract",
    "publisher": "OSM contributors / Geofabrik",
    "url": "https://download.geofabrik.de/asia/philippines.html",
    "licence_spdx": "ODbL-1.0",
    "licence_url": "https://opendatacommons.org/licenses/odbl/1-0/",
    "coverage": "Philippines - Geofabrik PH extract (NCR + belt for v1)",
    "last_checked": "2026-11-01",
    "attribution": "© OpenStreetMap contributors — data available under the Open Database License (ODbL) 1.0",
    "used_for": ["roads", "stops", "rail stations", "walking graph", "bus/ferry/shape-taxi relations"]
  }
]
```

(The example is abbreviated: the response contains all 11 rows.)

Each row is a `DataSource`:

| Field | Type | Meaning |
|---|---|---|
| `id` | string | Stable registry id (`osm`, `osm-wiki-jeepney`, `ltfrb-fares`, `rail-fares`, `mmda-ferry`, `psgc`, `photon`, `openfreemap`, `motis`, `crowd-reports`, `walk-estimate`) |
| `kind` | `"dataset"` or `"derived"` (optional) | Row kind. Absent means `dataset`; `derived` is a value BiyaHey! computes itself |
| `name` | string | Human-readable dataset or service name |
| `publisher` | string | Who publishes it |
| `url` | string | External dataset or service URL; a derived row uses the `—` sentinel |
| `licence_spdx` | string | SPDX identifier: `ODbL-1.0`, `CC-BY-SA-2.0`, `MIT`, `CC0-1.0` or `NOASSERTION` |
| `licence_url` | string | Licence URL for dataset rows; omitted entirely on derived rows |
| `coverage` | string | What the row covers |
| `last_checked` | string | ISO `YYYY-MM-DD` date the row was last checked |
| `attribution` | string | Exact attribution text the app displays |
| `method` | string (optional) | For derived rows only: how the value is computed |
| `used_for` | string[] | The purposes the row supports |

Revalidating a cached registry:

```bash
etag=$(curl -sS -D - -o /dev/null http://localhost:8787/sources | tr -d '\r' | awk -F': ' 'tolower($1)=="etag"{print $2}')
curl -sS -o /dev/null -w '%{http_code}\n' -H "If-None-Match: $etag" http://localhost:8787/sources
# 304
```

## `GET /search`

MOTIS geocode typeahead, grouped for the PWA. The endpoint never returns a
`5xx`: a short query, an unknown place, an unexpected router payload or a downed
router all answer `200` with `partial: true`.

### Query parameters

| Name | Required | Type | Meaning |
|---|---|---|---|
| `q` | yes | string | Search text; leading and trailing whitespace is trimmed |
| `near` | no | `lat,lon` | Reference point for result distances. Both values must be finite and in range |

A query shorter than three characters after trimming returns
`{ "partial": true, "groups": { ...all empty... } }` without calling the router.
A malformed `near` is a `400 INVALID_BODY`, not a silent fallback, because a
distance measured from a different point would be a false claim.

```bash
curl -fsS 'http://localhost:8787/search?q=Cubao&near=14.619,121.053'
```

### Response

```json
{
  "partial": false,
  "groups": {
    "stops": [
      {
        "id": "stop-cubao",
        "name": "Cubao",
        "label": "Cubao, Quezon City",
        "type": "stop",
        "lat": 14.619,
        "lon": 121.053,
        "locality": "Quezon City",
        "distanceM": 12,
        "source_id": "osm",
        "modes": ["BUS", "SUBWAY"]
      }
    ],
    "landmarks": [],
    "routes": [],
    "saved": []
  }
}
```

`partial` is `true` when any of these is true: the query is shorter than three
characters, the router call failed, no mapped result survived, some raw results
were malformed, or no result genuinely matched every query token. The last case
exists because MOTIS geocoding is fuzzy: it returns nearby candidates for an
absent place, so the BFF also requires a genuine match (a negative score and
token coverage) before calling a result set complete.

`SearchResponse`:

| Field | Type | Meaning |
|---|---|---|
| `partial` | boolean | The result set is incomplete; the PWA should invite more typing rather than claim "no results" |
| `groups` | object | Grouped results (below) |

`SearchGroup` always carries four arrays. `stops` holds MOTIS `STOP` results;
`landmarks` holds every other MOTIS geocode type (place, address, street,
house, …). `routes` and `saved` are reserved and always empty in v1.

`SearchResultDto`:

| Field | Type | Meaning |
|---|---|---|
| `id` | string | Router result id. For a `type: "stop"` result it is the served stop id that `POST /plan` accepts in `stops[].stopId` |
| `name` | string | Place or stop name |
| `label` | string | Display label, `"<name>, <locality>"` when a locality differs from the name |
| `type` | `"stop"` or `"landmark"` | Result class |
| `lat`, `lon` | number | Coordinates |
| `locality` | string or null | City/municipality when the geocoder reports one (administrative level 6, or the default area) |
| `distanceM` | number (optional) | Great-circle distance from `near`, in whole metres; present only when `near` was supplied |
| `source_id` | string | Always `osm` in v1: the geocoder resolves OSM-derived stops and OSM places. The registry also lists Photon, but this endpoint does not call it |
| `modes` | string[] (optional) | MOTIS stop modes when reported, e.g. `BUS`, `SUBWAY` |

## `POST /plan`

Returns ranked journey options with fares and provenance. This is the only
endpoint that calls the router and the only one that synthesizes data (the
walking fallback).

### Request body

```bash
curl -fsS -X POST http://localhost:8787/plan \
  -H 'Content-Type: application/json' \
  -d '{
    "origin": { "lat": 14.619, "lon": 121.053 },
    "destination": { "lat": 14.554, "lon": 121.024 },
    "departAt": "2026-11-02T08:00:00+08:00",
    "preferences": { "fewestTransfers": true, "bufferMin": 3 }
  }'
```

| Field | Type | Required | Meaning |
|---|---|---|---|
| `origin` | `{ lat, lon }` | yes | Departure point; latitude −90..90, longitude −180..180, both finite |
| `destination` | `{ lat, lon }` | yes | Arrival point, same validation |
| `stops` | array of `{ lat, lon, stopId }` | no | Up to two intermediate stops in travel order. `stopId` is the served stop id from a `type: "stop"` search result and is trimmed; the router accepts stop ids only |
| `departAt` | string | no | ISO 8601 departure time accepted by `Date.parse`; defaults to the server's current time |
| `preferences` | object | no | Ranking and presentation options (below) |

`PlanPreferences`:

| Field | Type | Range | Meaning |
|---|---|---|---|
| `cheapest` | boolean | | Sort by fare ascending, then duration |
| `fewestTransfers` | boolean | | Sort by transfer count ascending, then duration |
| `maxTransfers` | integer | 0–20 | Drop itineraries with more transfers than this. It is also forwarded to the router as its transfer cap |
| `bufferMin` | integer | 0–120 | Minutes added to each transfer walk leg (a walk between two transit legs) for presentation, and to the itinerary duration. The fare is not changed |

If both `cheapest` and `fewestTransfers` are true, the order is fare, then
transfers, then duration. Without a preference the order is the router's. With
`cheapest` set, an itinerary whose fare is incomplete sorts behind complete
ones, so a partial sum is never presented as the cheapest option.

The two `via` stops on a request are forwarded to MOTIS in order. A body with a
third stop, an out-of-range coordinate or a non-integer preference is rejected
with `400 INVALID_BODY`; unknown extra fields are ignored.

### Response headers

A `200` response carries `x-biyahey-motis-calls`,
`x-biyahey-implausible-dropped` and `x-biyahey-unsupported-dropped`, and adds
`x-biyahey-fallback: walk` only when the walking estimate was served. The
diagnostic headers section above describes each value.

### Response body

`PlanResponse`:

| Field | Type | Meaning |
|---|---|---|
| `v` | `1` | Wire version; additive optional fields do not change it |
| `itineraries` | `ItineraryDto[]` | Ranked options. At most five. A `preferences` filter can return fewer, including an empty array in the rare case every collected option exceeds `maxTransfers` |
| `sources` | `DataSource[]` | Full provenance rows for every dataset the returned itineraries actually used, in canonical registry order, without duplicates |

The BFF aims for three to five options: it widens the search until three usable
itineraries exist and then caps the ranked list at five. When no attempt yields
a usable transit itinerary it returns exactly one synthesized walking estimate
instead of an empty list; that itinerary has `fallback: "walk"` and the
`x-biyahey-fallback` header is set.

### `ItineraryDto`

| Field | Type | Meaning |
|---|---|---|
| `id` | string | Stable opaque id. Routed options use `it-<hash>`; the walking estimate uses `it-walk-<hash>`. It is the key for navigation and saved trips |
| `fallback` | `"walk"` (optional) | Present only on the synthesized walking estimate; absent on routed options |
| `durationMin` | number | Whole minutes |
| `startTime`, `endTime` | string | ISO 8601 timestamps from the router (or derived for the fallback) |
| `transfers` | number | Number of transfers between transit legs |
| `walkDistanceM` | number | Total walking distance in metres |
| `modes` | string[] | Distinct modes in travel order, including `walk` |
| `fare` | `FareQuote` | Summed fare for the priced legs (below) |
| `fareIncomplete` | `true` (optional) | Present when the total excludes at least one leg whose fare has no published source. Never a guessed amount |
| `sources` | string[] | Union of the leg source ids, in registry order |
| `legs` | `LegDto[]` | Ordered legs of the journey |

### `LegDto`

| Field | Type | Meaning |
|---|---|---|
| `mode` | string | One of `walk`, `jeepney`, `bus`, `mrt3`, `lrt1`, `lrt2`, `ferry`, `uv-express`, `p2p`, `tricycle` |
| `from`, `to` | `LegPlaceDto` | Endpoints; `stopId` is present when the endpoint is a served stop rather than an input pin |
| `startTime`, `endTime` | string | ISO 8601 timestamps |
| `durationMin` | number | Whole minutes; presentation buffers are added to transfer walk legs |
| `routeShortName` | string (optional) | Published route code when the router reports one |
| `headsign` | string (optional) | Direction or destination text |
| `signage` | string (optional) | Wayfinding line, always `Look for: <displayName ?? routeShortName>` |
| `landmarkHint` | string or null | Nearest curated stop landmark, or `null` when none can be derived |
| `distanceM` | number | Leg length in metres, rounded |
| `geometry` | `{ points, precision }` (optional) | Encoded route shape from the router. `points` is a Google-encoded polyline of `[lat, lon]` deltas scaled by `10 ** precision`; decode it with `decodePolyline` before drawing |
| `approximate` | `true` (optional) | Present only when the geometry is a straight-line estimate, which happens for a walk fallback with no walking path |
| `fareNotPublished` | `true` (optional) | Present when this transit leg has no published fare source, so it is excluded from the itinerary total |
| `tricycleHint` | `{ terminalName, distanceM }` (optional) | A walk leg passes within 300 m of a mapped tricycle terminal. A hint, not a leg: no tricycle route is invented |
| `informalTransfer` | `true` (optional) | The walk leg is a transfer between two transit legs |
| `sourceIds` | string[] | Dataset ids this leg drew on (network plus fare source) |
| `stops` | `LegStopDto[]` (optional) | Served stops for a transit leg: board stop first, intermediate stops in travel order, alight stop last. Absent on walk legs and when the router sent no intermediate stops; absence means "no stop list", not an empty list |

`LegStopDto`: `name`, `lat`, `lon`, optional `stopId`, optional `arrivalTime`,
optional `departureTime` (ISO 8601; the board stop normally has only a
departure time and the alight stop only an arrival time).

### `FareQuote`

Fares are priced by the BFF only; the PWA renders the amount it receives.

| Field | Type | Meaning |
|---|---|---|
| `amount` | number | PHP, rounded to two decimal places |
| `currency` | `"PHP"` | Currency |
| `confidence` | `"official"` or `"estimated"` | `official` when transcribed from a primary published source; `estimated` for a derived band or an unverified free-ride override |
| `effective_from` | string | ISO `YYYY-MM-DD` date the fare took effect |
| `source_id` | string or null | Registry id of the fare source; `null` when a summed total mixes sources |
| `breakdown` | array of `{ label, amount }` | Itemised lines whose amounts sum to `amount` |

For a summed itinerary fare, the total keeps the earliest `effective_from` (the
total is only as fresh as its oldest leg), is downgraded to `estimated` if any
leg is estimated, and prefixes each breakdown line with its source when the legs
mix sources. A walk-only itinerary carries a zero amount with an empty breakdown.

### Sources in the response

`sources[]` contains only datasets the returned itineraries actually used, in
canonical registry order. Typical values are `osm` (network, stops, walking),
`osm-wiki-jeepney` (a curated jeep/UV route), `ltfrb-fares`/`rail-fares`/
`mmda-ferry` (fares), `crowd-reports` (a verified community route) and
`walk-estimate` (the synthesized fallback). The router (`motis`) is software,
not a data source, and is never cited.

### Errors

| Case | Response |
|---|---|
| Malformed body | `400 INVALID_BODY` with the field-level detail |
| Router down, timed out or malformed | `502 ROUTER_UNAVAILABLE` |
| Router rejected the query with `4xx` | `502 ROUTER_ERROR` with the upstream status/detail |
| Itinerary cites an unregistered source id | `422 UNKNOWN_SOURCE`; this indicates a server/data mismatch, not a bad client request |

## `POST /route-sketch`

The display-only street path behind a `/contribute` route draft. The wizard
sends its ordered placed stops; the BFF routes each consecutive pair directly
on the street graph (driving first, walking when the driving graph has no
connection) and returns one connected path for the map. Nothing in this request
is stored or submitted: the community row keeps names only.

```bash
curl -fsS -X POST http://localhost:8787/route-sketch \
  -H 'Content-Type: application/json' \
  -d '{"points":[{"lat":14.619,"lon":121.053},{"lat":14.627,"lon":121.064},{"lat":14.631,"lon":121.072}]}'
```

Request body: `{"points": [{"lat": number, "lon": number}, ...]}` — 2 to 20
waypoints in travel order, with finite coordinates in range. A malformed body
is `400 INVALID_BODY`, matching `/plan`.

`200 OK`:

```json
{ "path": [{ "lat": 14.619, "lon": 121.053 }, { "lat": 14.631, "lon": 121.072 }] }
```

`path` is the routed polyline as `lat`/`lon` objects, in travel order. The map
draws it as a dashed sketch: it follows the streets where the router can trace
them, but it is never presented as the official route alignment. A pair the
router cannot trace (no street connection, or a downed router) is joined by its
two waypoints, so the response is always a connected path and the wizard stays
usable. Unlike `POST /plan`, this endpoint does not answer `5xx` for a routing
failure, because the sketch is decorative. `/route-sketch` is not cached.

## `GET /routes`

The contribution route catalog: every route the app serves that a rider can
correct, as one JSON list. The build writes it beside the feed
(`<data>/build/route-index.json`, emitted by `pipelines/pipeline/route_index.py`)
because the browser cannot read `gtfs.zip` and the BFF carries no zip
dependency. `/contribute`'s correction finder searches it in memory, so the
endpoint is called once per visit.

```bash
curl -fsS http://localhost:8787/routes | head -c 300
```

`200 OK`:

```json
{
  "routes": [
    {
      "routeId": "jeep-t2114",
      "code": "T2114",
      "name": "Almar–Ever Gotesco",
      "mode": "jeepney",
      "endpoints": ["Almar", "Ever Gotesco"]
    }
  ]
}
```

`routes` is ordered by `routeId`. `mode` is `jeepney`, `uv-express` or `bus`
— the registry's vehicle families; rail, ferry and tricycle rows are not in the
catalog because a correction cannot target them. `endpoints` is the published
long name split at its terminal separator, or `null` when the name does not
follow that form; it is a display aid and is never submitted.

The endpoint never fails for data reasons: a deployment whose build predates the
catalog (or a dev box with no `data/build`) answers `200 {"routes": []}`, and the
picker explains that state. Responses are served with
`cache-control: public, max-age=60, stale-while-revalidate=300` and a weak
`ETag`, like `/sources`; an `If-None-Match` hit is `304`.

## `GET /reverse-geocode`

The label for a point a rider dropped on the map. `/contribute` keeps a fixed
crosshair and pans the map under it, then asks this endpoint what is there so the
pin has a name the rider can keep or edit. The name is a *suggestion* from the
nearest named map feature; it is not an OSM stop identity.

```bash
curl -fsS 'http://localhost:8787/reverse-geocode?lat=14.5982&lon=120.9821'
```

Query: `lat` and `lon`, required, finite and in range (`lat` −90…90, `lon`
−180…180). Anything else is `400 INVALID_BODY`.

`200 OK`:

```json
{ "lat": 14.5982, "lon": 120.9821, "name": "Security Bank", "locality": "Quiapo" }
```

`lat`/`lon` echo the requested coordinates (not the feature's). `name` is the
nearest named feature and `locality` the default area it sits in; either is
`null` when the geocoder knows nothing. Like `/route-sketch`, this endpoint does
not answer `5xx` for an upstream failure — a dead or empty MOTIS yields
`{"name": null, "locality": null}` and the screen shows the raw coordinates. The
response depends only on the query string, so it is cacheable for a minute
(`cache-control: public, max-age=60`).

## `POST /fares/quote`

Prices one leg with the shared 2026 fare engine and adds the staleness verdict.
Use it to show a fare for a single leg or to check a fare change; `/plan` uses
the same engine internally.

### Request body

```bash
curl -fsS -X POST http://localhost:8787/fares/quote \
  -H 'Content-Type: application/json' \
  -d '{ "mode": "jeepney", "distanceKm": 10, "today": "2026-11-01" }'
```

| Field | Type | Required | Meaning |
|---|---|---|---|
| `mode` | string | yes | One of the 12 fare modes in the table below |
| `distanceKm` | number | yes | Leg distance in kilometres; finite and non-negative |
| `routeFare` | number | p2p only | The operator's route fare before the premium; finite and non-negative. Required for `p2p` unless the leg is a free ride |
| `freeRideOverride` | boolean | no | Treat the leg as an unverified free-ride service contract: the quote is zero and marked `estimated` |
| `today` | string | no | ISO `YYYY-MM-DD` date to check staleness against, instead of the server clock. Must be a real calendar date |

Response:

```json
{
  "amount": 26,
  "currency": "PHP",
  "confidence": "official",
  "effective_from": "2026-09-28",
  "source_id": "ltfrb-fares",
  "breakdown": [
    { "label": "Traditional jeepney base fare (first 4 km)", "amount": 14 },
    { "label": "Traditional jeepney distance charge (6 km × ₱2.00/km)", "amount": 12 }
  ],
  "stale": false
}
```

`FareQuoteResponse` is a `FareQuote` plus one field:

| Field | Type | Meaning |
|---|---|---|
| `amount` | number | PHP, rounded to two decimal places |
| `currency` | `"PHP"` | Currency |
| `confidence` | `"official"` or `"estimated"` | Whether the amount is transcribed from a primary source or derived |
| `effective_from` | string | ISO `YYYY-MM-DD` date the quoted fare took effect |
| `source_id` | string or null | Registry id of the fare source; a single-leg quote carries that mode's source id |
| `breakdown` | array of `{ label, amount }` | Itemised lines whose amounts sum to `amount` |
| `stale` | boolean | `true` when `effective_from` is more than 183 days before the checked date |

### Fare modes and rules

| Mode | Rule |
|---|---|
| `jeepney` | ₱14 for the first 4 km, then ₱2.00/km |
| `modern-jeepney` | ₱17 for the first 4 km, then ₱2.40/km |
| `city-bus-ordinary` | ₱15 for the first 5 km, then ₱2.49/km |
| `city-bus-aircon` | ₱18 for the first 5 km, then ₱2.98/km |
| `provincial-bus-ordinary` | ₱12 for the first 5 km, then ₱2.20/km |
| `uv-express-traditional` | ₱2.60/km, no base fare |
| `uv-express-modern` | ₱3.00/km, no base fare |
| `p2p` | The operator's `routeFare` plus a 15% premium |
| `mrt3` | The published ₱13–₱28 band prorated over 16.9 km, rounded to whole pesos, with a 50% discount; `estimated` |
| `lrt2` | The same band shape over 13.6 km with the 50% discount, marked a provisional band; `estimated` |
| `lrt1` | ₱16.25 boarding plus ₱1.47/km; `official` |
| `ferry` | The Pasig River Ferry (MMDA) is free; `official` |

Money is rounded to two decimal places and the breakdown lines always sum to
`amount`. A rail distance longer than the line is clamped to the line length so
the quote never exceeds the published band maximum. `freeRideOverride: true`
short-circuits any mode to a zero amount with
`"confidence": "estimated"` and the breakdown line
`Free-ride service contract (unverified status)`.

`stale` is `true` when the quote's own `effective_from` is more than 183 days
before the checked date, using UTC calendar days; exactly 183 days is fresh and
184 is stale. The fare matrix date is `2026-09-28`, the LRT-2/MRT-3 discount date
is `2026-03-23`, the LRT-1 formula date is `2025-04-02` and the ferry
verification date is `2026-11-01`.

### Errors

| Case | Response |
|---|---|
| Unknown mode (`hovercraft`, `toString`, …) | `400 INVALID_MODE` |
| Missing/invalid `distanceKm`, negative value, bad `today` | `400 INVALID_BODY` |
| `p2p` without `routeFare` and without `freeRideOverride: true` | `400 INVALID_BODY` (`routeFare: p2p quotes require routeFare`) |

## `GET /fares/status`

Reports the fare matrix's effectivity and staleness so the About-data/fare footer
can flag an old matrix without loading the YAML or reimplementing the date rule.

### Query parameters

| Name | Required | Type | Meaning |
|---|---|---|---|
| `today` | no | `YYYY-MM-DD` | Check date instead of the server clock; must be a real calendar date |

```bash
curl -fsS 'http://localhost:8787/fares/status?today=2026-11-01'
```

`200 OK`:

```json
{
  "effective_from": "2026-09-28",
  "stale": false,
  "stale_after_days": 183,
  "checked_on": "2026-11-01"
}
```

| Field | Type | Meaning |
|---|---|---|
| `effective_from` | string | ISO `YYYY-MM-DD` effectivity date of the LTFRB PUV fare matrix |
| `stale` | boolean | `true` when `effective_from` is more than 183 days before `checked_on` |
| `stale_after_days` | number | The `183`-day threshold the engine and `npm run check:fares` use |
| `checked_on` | string | ISO `YYYY-MM-DD` date the check was made against |

`GET /fares/status?today=2027-04-01` is stale:

```json
{
  "effective_from": "2026-09-28",
  "stale": true,
  "stale_after_days": 183,
  "checked_on": "2027-04-01"
}
```

The response is cached per date/staleness outcome with an ETag, as described in
the caching section above. An invalid `today` is `400 INVALID_BODY`.

## Platform API (Cloudflare Worker)

The hosted platform API adds anonymous submissions, evidence media, Access-gated
moderation and the developer data API. It shares the error envelope, the
`/api/sources`, `/api/fares/*` and `/api/routes` payloads, and the four proxied
planner paths described above with the self-hosted contract.

### Anonymous submissions

#### `POST /api/submissions`

Creates a submission. There is no account; the response's manage token is the
only credential. The body is JSON:

| Field | Type | Required | Meaning |
|---|---|---|---|
| `kind` | `"route-add"` or `"route-correction"` | yes | What the rider is submitting |
| `route` | object | `route-add` | The full route row: `code`, `name`, `mode`, `endpoints` (exactly two), `via_roads`, `stop_landmarks` (at least two), `headway_peak_min`, `headway_offpeak_min`, `typical_length_km`, `operator` |
| `patch` | object | `route-correction` | `target: { code, mode }` plus `fields` with at least one changed field from the route row (same field names) |
| `evidence_url` | string | no | An `https://` URL; optional on create, but a submission needs a URL or a later photo before it can be approved |
| `notes` | string | no | 1–2000 characters; fare observations belong here and are reviewed, not applied |
| `contributor` | string | no | Public handle, 1–80 characters |
| `contact_email` | string | no | Optional email for moderation follow-up only; never exported or shown publicly |
| `turnstileToken` | string | when the bot check is enforced | The token from the `/contribute` Turnstile widget |
| `website` | string | no | Hidden honeypot; a real browser leaves it empty, and a non-empty value is rejected |

Route codes are 2–8 uppercase letters or digits; modes are `jeepney`,
`uv-express` or `bus`. Unknown strict fields inside `route`/`patch` are rejected
rather than dropped, so a typo cannot silently lose data. After validating the
body, the Worker checks the honeypot first, then the blocklist, Turnstile, the
quotas, the 24-hour duplicate window, and finally stores the row.

```bash
curl -sS -X POST "$APP/api/submissions" \
  -H 'Content-Type: application/json' \
  -d '{"kind":"route-add","route":{"code":"T2114","name":"Almar–Ever Gotesco","mode":"jeepney","endpoints":["Almar","Ever Gotesco"],"via_roads":["EDSA"],"stop_landmarks":["Almar","Ever Gotesco"],"headway_peak_min":5,"headway_offpeak_min":8,"typical_length_km":7.2,"operator":null},"evidence_url":"https://example.org/notice","contributor":"rider"}'
```

`201 Created`:

```json
{
  "id": "sub-20261201-3f9a1c2b7d4e",
  "manageToken": "…32 random bytes, base64url…",
  "statusPath": "/s/sub-20261201-3f9a1c2b7d4e?token=…"
}
```

Only `sha256(manageToken)` is stored, and the plaintext token is never returned
again. Store it or lose the submission. Errors: `400 INVALID_BODY` (schema or
honeypot), `403 TURNSTILE_FAILED`, `403 FORBIDDEN` (blocklisted IP/email),
`429 RATE_LIMITED` with `retryAfterSeconds` (quota or duplicate — the message
names the existing submission), `503 SERVICE_NOT_READY` if the D1 binding is
missing.

#### `GET /api/submissions/:id?token=…`

Reads the rider's own status. The manage token travels in the query string or an
`Authorization: Bearer <manageToken>` header. The response never includes the
payload, the photos, the contact email or another submission's data:

```json
{
  "id": "sub-20261201-3f9a1c2b7d4e",
  "status": "pending",
  "kind": "route-add",
  "submittedAt": "2026-12-01T09:12:44.118Z",
  "decidedAt": "2026-12-02T02:00:00.000Z",
  "decisionNote": "Verified against the operator's route board."
}
```

`decidedAt` and `decisionNote` are present only when they exist. `status` is one
of `pending`, `approved`, `rejected`, `changes_requested`, `withdrawn`.
Errors: `401 TOKEN_INVALID` (missing or wrong token), `404 NOT_FOUND` (unknown
id; the token is checked after the lookup, before any content), `429
RATE_LIMITED` on the per-IP status quota.

#### `POST /api/submissions/:id/withdraw`

Closes a submission that is still `pending`. The token may be in the query, an
`Authorization: Bearer` header, or an optional JSON body `{ "token": "…" }`.

```bash
curl -sS -X POST "$APP/api/submissions/$ID/withdraw?token=$TOKEN"
```

`200 OK` in both the first call and a repeat: `{ "status": "withdrawn" }`. A
decision that already happened is `409 SUBMISSION_CLOSED`; a bad token is `401
TOKEN_INVALID`; an unknown id is `404 NOT_FOUND`. Withdrawal is terminal and
keeps the row in the audit trail.

### Evidence media

#### `POST /api/submissions/:id/photos`

Attaches one or more evidence photos to a submission that is `pending` or
`changes_requested`. The body is `multipart/form-data` with one or more `photos`
files; the manage token travels in the query or an `Authorization: Bearer`
header. The upload is all-or-nothing per request: everything is validated,
sanitized and re-probed before the first write, so a rejected request stores
nothing.

```bash
curl -sS -X POST "$APP/api/submissions/$ID/photos" \
  -H "Authorization: Bearer $TOKEN" \
  -F "photos=@terminal.jpg" -F "photos=@vehicle.png"
```

`201 Created`:

```json
{
  "photos": [
    { "id": "photo-…", "width": 1200, "height": 1600, "bytes": 184320, "mime": "image/jpeg", "position": 0 }
  ]
}
```

Limits (all enforced server-side):

| Rule | Value |
|---|---|
| Formats | JPEG, PNG or WebP, detected by magic bytes; the declared type and filename extension must agree |
| Per-file size | 8 MiB or less |
| Dimensions | At least 64 px on each side; at most 40 megapixels |
| Per submission | 5 photos and 40 MiB total |
| Per IP | 30 photos per day (one unit per file) |
| Duplicates | The same SHA-256 twice in one submission, or already attached, is rejected |

Each accepted image is metadata-stripped (EXIF/GPS, PNG text chunks, WebP EXIF),
the sanitized bytes are re-probed, and only those bytes are stored in R2; the
original is never kept. The PWA additionally compresses to at most 1600 px JPEG
before upload, but the server does not rely on that. Errors: `400
UPLOAD_INVALID`, `415 UNSUPPORTED_MEDIA`, `401 TOKEN_INVALID`, `404 NOT_FOUND`,
`409 SUBMISSION_CLOSED`, `429 RATE_LIMITED`, `503 SERVICE_NOT_READY` when the R2
binding is absent.

#### `GET|HEAD /api/media/:photoId`

The public delivery route for an approved submission's photo. It answers `404`
for a pending, rejected or unknown photo but serves the safe bytes for an
approved one:

```
200 OK
content-type: image/jpeg
x-content-type-options: nosniff
content-security-policy: default-src 'none'
cache-control: public, max-age=31536000, immutable
accept-ranges: bytes
etag: "<sha256 of the sanitized bytes>"
```

Supports `If-None-Match` (`304`), `HEAD`, and a single byte range (`206` with
`Content-Range`; an unsatisfiable range is `416`). There is no `POST`, no
directory listing and no way to address the original upload.

### Moderation API (`/api/admin/*`)

Moderators sign in through Cloudflare Access in front of `/moderate*` and
`/api/admin/*`. The Worker verifies the `Cf-Access-Jwt-Assertion` itself against
the team JWKS (`https://<team-domain>/cdn-cgi/access/certs`), checks the
application audience, and maps the verified email to a role. A bare email header
is never trusted; the documented development bypass is
`x-biyahey-dev-email`, accepted only when `ENVIRONMENT=development`.

| Role | Can do |
|---|---|
| `moderator` | List the queue, read a submission and its evidence, record a decision, add a blocklist entry |
| `admin` | Everything a moderator can do, plus list/create/revoke developer API keys and download the community registry export |

Errors: `401 UNAUTHORIZED` (no/invalid/expired/wrong-audience JWT), `403
FORBIDDEN` (valid identity, no role, or a moderator calling an admin route), `503
SERVICE_NOT_READY` (Access team domain or audience not configured).

#### `GET /api/admin/me`

```json
{ "email": "moderator@example.org", "role": "moderator" }
```

#### `GET /api/admin/queue`

Cursor-paginated, newest first. Query: `status` (a submission status; default
`pending`), `limit` (1–50; default 20), `cursor` (the previous page's
`nextCursor`).

```json
{
  "items": [
    {
      "id": "sub-20261201-3f9a1c2b7d4e",
      "kind": "route-add",
      "status": "pending",
      "submittedAt": "2026-12-01T09:12:44.118Z",
      "contributor": "rider",
      "evidenceUrl": "https://example.org/notice",
      "photoCount": 2,
      "code": "T2114",
      "mode": "jeepney",
      "name": "Almar–Ever Gotesco"
    }
  ],
  "nextCursor": "eyJzdWJtaXR0ZWRBdCI6…"
}
```

`nextCursor` is `null` on the last page. An unknown status or malformed cursor is
`400 INVALID_BODY`.

#### `GET /api/admin/submissions/:id`

The full moderation detail:

```json
{
  "id": "sub-20261201-3f9a1c2b7d4e",
  "kind": "route-add",
  "status": "pending",
  "submittedAt": "2026-12-01T09:12:44.118Z",
  "decidedAt": null,
  "decisionNote": null,
  "contributor": "rider",
  "evidenceUrl": "https://example.org/notice",
  "notes": "Peak-hour frequency is higher.",
  "payload": { "route": { "code": "T2114", "name": "…", "mode": "jeepney", "…": "…" } },
  "photos": [{ "id": "photo-…", "width": 1200, "height": 1600, "bytes": 184320, "mime": "image/jpeg", "position": 0 }],
  "events": [{ "action": "submitted", "actorEmail": "anonymous-contributor", "actorRole": "contributor", "note": null, "createdAt": "2026-12-01T09:12:44.118Z" }]
}
```

`payload` is the parsed route/patch object, never a raw string. `events` is the
append-only audit trail, oldest first.

#### `POST /api/admin/submissions/:id/decision`

Records a decision. The body:

| Field | Type | Required | Meaning |
|---|---|---|---|
| `action` | `"approve"`, `"reject"` or `"request_changes"` | yes | The decision |
| `note` | string | optional for `reject`/`request_changes` (the `/moderate` form asks for one); required for `approve`, at least 10 characters | Why, and what evidence it rests on |
| `method` | `field-observation`, `official-notice`, `second-source` or `maintainer-review` | `approve` | How the evidence was verified |

`approve` also requires the submission to have an evidence URL or at least one
photo, because the registry export cannot represent a verified row without
evidence. Only a `pending` or `changes_requested` submission can be decided.
`200 OK`: `{ "status": "approved" }` (or `rejected` / `changes_requested`). Every
decision appends to `moderation_events`; a decided submission answers `409
SUBMISSION_CLOSED` on a second attempt.

#### `GET /api/admin/photos/:photoId`

Streams the sanitized bytes of a pending photo to an authenticated moderator with
`cache-control: private, no-store`. `404` for an unknown photo or a missing R2
object.

#### `POST /api/admin/blocklist`

Adds a blocklist entry. The value is hashed with the same pepper as submission
data and the raw value is never stored.

```json
{ "kind": "ip", "value": "203.0.113.7", "reason": "Repeated fabricated submissions" }
```

`kind` is `ip`, `email` or `device`; `value` 1–320 characters; `reason` optional.
`201 Created`: `{ "id": "blk-…", "kind": "ip", "createdAt": "…" }`.

#### Developer API keys (admin only)

| Method and path | Body | Response |
|---|---|---|
| `GET /api/admin/api-keys` | — | `{ "keys": [{ "id", "name", "keyPrefix", "tier", "ownerEmail", "createdAt", "lastUsedAt", "revokedAt" }] }` |
| `POST /api/admin/api-keys` | `{ "name", "tier"?, "ownerEmail"? }` | `201 { "id", "name", "tier", "keyPrefix", "key", "createdAt" }` — `key` is the plaintext `bk_live_…` value, returned exactly once |
| `POST /api/admin/api-keys/:id/revoke` | — | `{ "id", "revokedAt" }`; a revoked key stops authenticating immediately |

`tier` is `developer` (default) or `partner`. Only the SHA-256 of
`key + API_KEY_PEPPER` is stored. A moderator calling these routes gets `403
FORBIDDEN`; an unknown key id on revoke is `404 NOT_FOUND`.

#### `GET /api/admin/community/export` (admin only)

Downloads the approved rows as registry YAML
(`content-type: application/yaml`, `content-disposition: attachment;
filename="route-submissions.yaml"`). Every row is mapped to the committed
registry schema as `status: verified` with a `verification` block
(`verified_at`, `verified_by`, `method`, `note`); only `approved` rows are
included, and the whole file is validated against the registry schema before it
is returned. The file header points at [COMMUNITY-ROUTES.md](COMMUNITY-ROUTES.md).
A row that cannot be represented (no evidence, bad `PUBLIC_ORIGIN`) answers `500
INTERNAL_ERROR` with a message the operator can act on rather than handing out a
file the data build would reject. Pending, rejected, changes-requested and
withdrawn rows never appear.

### Developer data API (`/api/v1`)

A versioned, read-only API for the published data. It exposes the route
catalogue, stops, fares and provenance from the build artifacts, plus bulk
exports and an OpenAPI 3.1 document. It never exposes the planner, never writes,
and needs no account for anonymous use.

#### Authentication and rate limits

Every `/v1` GET works anonymously. An optional key raises the limit:

| Caller | Limit | How |
|---|---|---|
| Anonymous | 120 requests/minute per peppered IP hash | No header |
| `developer` tier | 600 requests/minute per key | `Authorization: Bearer bk_live_…` |
| `partner` tier | 3000 requests/minute per key | `Authorization: Bearer bk_live_…` |

Keys are issued by an admin (above). A key that does not start with `bk_live_`, an
unknown key and a revoked key all answer `401 UNAUTHORIZED`; unknown and revoked
share the same message, so a caller cannot tell an issued key from a guessed one.
Every response carries:

```
X-RateLimit-Limit: <600>
X-RateLimit-Remaining: <n after this request>
X-RateLimit-Reset: <seconds until the fixed window rolls over>
```

An exhausted caller gets `429 RATE_LIMITED` with `Retry-After`. Limits are
fixed-window counters in D1; Cloudflare WAF rate rules are the outer layer, not a
replacement.

#### Caching, CORS and conditional requests

Every GET sends `Cache-Control: public, max-age=300` and a weak `ETag`; an
`If-None-Match` match answers a bodyless `304` while keeping both headers. The
CORS response is `Access-Control-Allow-Origin: *` for `GET`/`HEAD`, with `ETag`
and the rate-limit headers exposed, because this is public read-only data. A
preflight answers `204` with `GET, HEAD, OPTIONS` and the `If-None-Match, Accept`
request headers.

#### Pagination

List endpoints share one envelope:

```json
{
  "data": [ … ],
  "pagination": { "limit": 100, "next_cursor": "MTAw", "total": 611 }
}
```

`limit` is 1–500 (default 100), `next_cursor` is an opaque value to pass back as
`cursor` (`null` on the last page), and `total` counts the rows matching the
filter before pagination.

#### Endpoints

| Method and path | Returns |
|---|---|
| `GET /api/v1/meta` | API version, OpenAPI location, build id, licences and attribution, rate limits, endpoint list |
| `GET /api/v1/sources` | The provenance registry rows (same as `/api/sources`) |
| `GET /api/v1/routes?mode=&q=&limit=&cursor=` | The paginated route catalogue; `mode` is an exact filter, `q` a case-insensitive substring of code or name |
| `GET /api/v1/routes/:routeId` | One catalogue row, or `404` |
| `GET /api/v1/stops?q=` or `?lat=&lon=&radius=` | The paginated stop list by name, or the stops within a radius, nearest first and carrying `distance_m` |
| `GET /api/v1/fares` | The published fare matrix, served verbatim from the build artifact |
| `GET /api/v1/exports/gtfs.zip` | The published GTFS feed (`application/zip`, ODbL) |
| `GET /api/v1/exports/routes.json` | The full route catalogue without filtering |
| `GET /api/v1/exports/stops.json` | The full stop list without filtering |
| `GET /api/v1/exports/manifest.json` | Build metadata, licences, source ids and each artifact's path, size and SHA-256 |
| `GET /api/v1/openapi.json` | The OpenAPI 3.1 document describing every `/v1` operation |

Row shapes:

| Row | Fields |
|---|---|
| Route | `routeId`, `code`, `name`, `mode`, `endpoints`: a two-string array or `null` |
| Stop | `id`, `name`, `lat`, `lon`, `modes` (vehicle families that call there, possibly empty); proximity results add `distance_m` |

`/v1/meta` (abbreviated):

```json
{
  "api": "biyahey",
  "version": "1",
  "openapi": "/v1/openapi.json",
  "data": { "build_id": "…" },
  "licences": {
    "feed": { "spdx": "ODbL-1.0", "url": "https://opendatacommons.org/licenses/odbl/1-0/" },
    "community_submissions": { "spdx": "CC0-1.0", "url": "https://creativecommons.org/publicdomain/zero/1.0/" },
    "attribution": "© OpenStreetMap contributors — data available under the Open Database License (ODbL) 1.0"
  },
  "rate_limits": { "window": "minute", "anonymous": 120, "developer": 600, "partner": 3000 },
  "endpoints": ["/v1/meta", "/v1/sources", "/v1/routes", "…"]
}
```

`/v1` paths are documented relative to the API base: through the Worker the full
path is `/api/v1/…`, and the OpenAPI document declares `servers[0].url = "/api"`.
The build artifacts live in the R2 `EXPORTS` bucket under `gtfs.zip`,
`route-index.json` and `api/{routes,stops,fares,manifest}.json`; the route
catalogue is read from `api/routes.json`. Before the first upload — or if a
binding is missing — the affected endpoint answers `503 SERVICE_NOT_READY` with
the expected artifact key instead of a `500`: "not built yet" is an expected
state, not a bug. The planner is deliberately not part of `/v1`.

The data licences are stated in machine-readable form: the feed is **ODbL-1.0**,
rider submissions are **CC0-1.0**, the code is MIT, and the required OSM
attribution appears in `/v1/meta` and in the export manifest.

### Platform rate limits and quotas

The D1 counters below are the hard backstop; Cloudflare WAF rate rules sit in
front. Subjects are peppered IP hashes except for keyed `/v1` calls, which are
counted per key id.

| Bucket | Limit |
|---|---|
| Submission create | 5 per hour and 20 per day per IP hash |
| Duplicate report (same kind, code, mode and endpoints) | Rejected for 24 hours after the first |
| Photo upload | 30 per day per IP hash (one unit per file); at most 5 photos and 40 MiB per submission |
| Status lookup | 60 per hour per IP hash |
| `/v1` anonymous | 120 per minute per IP hash |
| `/v1` keyed | 600 per minute (`developer`), 3000 per minute (`partner`) |
| `/api/admin/*` | None in D1; Cloudflare Access is the gate |

A quota rejection is `429 RATE_LIMITED` with `retryAfterSeconds` and a
`Retry-After` header, and the rejected attempt still counts. The Worker's planner
proxy only forwards the four planner paths; an upstream `401`/`403` from the VPS
planner gate passes through unchanged, while a network failure or timeout becomes
`502 ROUTER_UNAVAILABLE`.

## Curl smoke test

Self-hosted shape — with the compose stack up (`docker compose up -d --wait`)
and the BFF on `:8787`:

```bash
BASE=http://localhost:8787

# Liveness
curl -fsS "$BASE/health"

# Provenance registry: expect 11 rows in the repository's data directory
curl -fsS "$BASE/sources" | python3 -m json.tool | head -40

# Typeahead with distances from a reference point
curl -fsS "$BASE/search?q=Cubao&near=14.619,121.053" | python3 -m json.tool

# Itineraries (the response should carry the diagnostic headers)
curl -fsS -D /tmp/plan-headers -X POST "$BASE/plan" \
  -H 'Content-Type: application/json' \
  -d '{
    "origin": { "lat": 14.619, "lon": 121.053 },
    "destination": { "lat": 14.554, "lon": 121.024 }
  }'
grep -i '^x-biyahey-' /tmp/plan-headers

# One fare, with a deterministic staleness check
curl -fsS -X POST "$BASE/fares/quote" \
  -H 'Content-Type: application/json' \
  -d '{ "mode": "jeepney", "distanceKm": 10, "today": "2026-11-01" }'

# Fare-matrix status
curl -fsS "$BASE/fares/status?today=2026-11-01"

# HTTP caching: take an ETag, revalidate, expect 304
etag=$(curl -sS -D - -o /dev/null "$BASE/sources" | tr -d '\r' | awk -F': ' 'tolower($1)=="etag"{print $2}')
curl -sS -o /dev/null -w '%{http_code}\n' -H "If-None-Match: $etag" "$BASE/sources"
```

Hosted platform shape — with the Worker in `wrangler dev` on `:8788` (local D1
and R2, no account needed):

```bash
APP=http://localhost:8788

# Liveness and the native data routes
curl -fsS "$APP/api/health"
curl -fsS "$APP/api/sources" | head -c 400

# Create a submission; development has no Turnstile secret, so no widget token is needed
curl -fsS -X POST "$APP/api/submissions" -H 'Content-Type: application/json' \
  -d '{"kind":"route-add","route":{"code":"T2114","name":"Almar–Ever Gotesco","mode":"jeepney","endpoints":["Almar","Ever Gotesco"],"via_roads":["EDSA"],"stop_landmarks":["Almar","Ever Gotesco"],"headway_peak_min":5,"headway_offpeak_min":8,"typical_length_km":7.2,"operator":null},"evidence_url":"https://example.org/notice"}'

# Read the status with the token from the create response
curl -fsS "$APP/api/submissions/$ID?token=$TOKEN"

# Moderation: the development Access bypass stands in for a Cloudflare Access session
curl -fsS -H 'x-biyahey-dev-email: moderator@example.com' "$APP/api/admin/queue"

# Developer API: meta is public; the data endpoints are 503 until a build is in R2
curl -fsS "$APP/api/v1/meta"
curl -sS -o /dev/null -w '%{http_code}\n' "$APP/api/v1/routes"   # 503 before r2-sync, 200 after
```

The development bypass header only works with `ENVIRONMENT=development`; in a
deployment, `/moderate` and `/api/admin/*` are behind Cloudflare Access and the
Worker verifies the forwarded JWT itself.

The live golden and routing suites do the same checks with assertions; they are
integration-tagged and need a running stack. See [TESTING.md](TESTING.md) and
`npm run test:integration`. The Worker suite and the platform e2e flow exercise
the platform equivalents offline.
