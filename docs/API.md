# HTTP API reference

The BiyaHey! BFF is a Fastify service in `services/api/` that the PWA calls for
search, itineraries, fares, data provenance and the /contribute sketch path. This page is the complete HTTP
contract: endpoints, request and response fields, error codes, caching and the
diagnostic headers on `/plan`. The system context is in
[ARCHITECTURE.md](ARCHITECTURE.md); to run the service locally see
[DEVELOPMENT.md](DEVELOPMENT.md).

## Base URL and versioning

The BFF listens on `PORT` (default `8787`), so a local deployment answers at
`http://localhost:8787`. The PWA inlines `VITE_API_URL` at build time; the
compose BFF reaches the router over `MOTIS_URL` and reads data from
`BIYAHEY_DATA_DIR`.

There is no authentication, no URL version prefix and no user state. The wire
contract is versioned per response: `POST /plan` returns `"v": 1`. New optional
fields are added without bumping `v`; a client must ignore fields it does not
know and treat an absent optional field as "not applicable" (never as `false`).
A breaking change would need a new version.

All successful responses are JSON. `GET /sources` and `GET /fares/status`
explicitly send `application/json; charset=utf-8`; the other routes use
Fastify's JSON content type. Send `Content-Type: application/json` on `POST`
requests.

## CORS

The PWA is served from a different origin than the BFF, so cross-origin access
is an explicit allow-list:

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

## Errors

Every error uses the same body shape:

```json
{ "error": { "code": "INVALID_BODY", "message": "Invalid request body: origin.lat: must be between -90 and 90" } }
```

| Code | Status | When it is returned |
|---|---|---|
| `INVALID_BODY` | `400` | A body or query parameter fails validation: malformed coordinates, a missing field, an impossible `today`, a malformed `near`, a `p2p` quote without `routeFare`, or a body Fastify cannot parse |
| `INVALID_MODE` | `400` | `POST /fares/quote` names a `mode` the fare engine cannot price |
| `UNKNOWN_SOURCE` | `422` | An itinerary cites a source id that is not in the active provenance registry. This is a contract guard, not a normal client error |
| `ROUTER_UNAVAILABLE` | `502` | The BFF could not reach MOTIS, the request timed out, MOTIS answered `5xx`, or its body was empty or not JSON |
| `ROUTER_ERROR` | `502` | MOTIS answered a `4xx`; the upstream status and detail are included in the message for operators |
| `INVALID_REQUEST` | `400` | Any other Fastify-raised `4xx` error that is not one of the cases above, for example an unsupported request media type |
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

## Curl smoke test

With the compose stack up (`docker compose up -d --wait`) and the BFF on
`:8787`:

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

The live golden and routing suites do the same checks with assertions; they are
integration-tagged and need a running stack. See [TESTING.md](TESTING.md) and
`npm run test:integration`.
