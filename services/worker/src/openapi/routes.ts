/**
 * Machine-readable description of every `/v1` operation.
 *
 * This is the single source the OpenAPI document is built from, and the test
 * suite cross-checks it against the paths `v1.ts` actually registers, so a route
 * cannot ship undocumented (or a phantom operation be documented).
 *
 * The Worker serves the API under `/api/v1/...`; the document describes paths
 * relative to `servers[0].url = "/api"`, i.e. `/v1/routes`. That is also how
 * developers call it from the same origin as the PWA.
 */

/** One documented operation parameter. */
export interface OpenApiParameter {
  name: string;
  in: 'path' | 'query' | 'header';
  required?: boolean;
  description: string;
  /** JSON Schema (OpenAPI 3.1 subset) for the parameter value. */
  schema: Record<string, unknown>;
}

/** One documented `/v1` operation. */
export interface V1OperationDoc {
  /** Path relative to `/api`, with OpenAPI `{param}` placeholders. */
  path: string;
  method: 'get';
  operationId: string;
  summary: string;
  description: string;
  tags: string[];
  parameters?: readonly OpenApiParameter[];
  /** Content type of the 200 response body. */
  contentType: 'application/json' | 'application/zip';
  /** JSON Schema of the 200 body (a `$ref` for named schema components). */
  responseSchema: Record<string, unknown>;
  /** Status codes documented in addition to 200/304/429/503. */
  extraResponses?: Record<number, string>;
  /** Whether the operation is also reachable anonymously (always true). */
  optionalBearerAuth?: boolean;
}

const limitParameter: OpenApiParameter = {
  name: 'limit',
  in: 'query',
  description: 'Maximum rows to return in one page (default 100).',
  schema: { type: 'integer', minimum: 1, maximum: 500, default: 100 },
};

const cursorParameter: OpenApiParameter = {
  name: 'cursor',
  in: 'query',
  description:
    'Opaque `next_cursor` value from a previous page. The cursor is stable for a given published artifact.',
  schema: { type: 'string' },
};

const ref = (name: string): Record<string, unknown> => ({
  $ref: `#/components/schemas/${name}`,
});

/** Every operation `/v1` serves, in documentation order. */
export const V1_OPERATION_DOCS: readonly V1OperationDoc[] = [
  {
    path: '/v1/meta',
    method: 'get',
    operationId: 'getApiMeta',
    summary: 'API metadata, licences and rate-limit tiers',
    description:
      'Describes this API: version, licence block (ODbL feed, CC0 community submissions, ' +
      'attribution), the anonymous/developer/partner rate limits, and every data endpoint. ' +
      'Deterministic per deployed build; callers may cache it.',
    tags: ['API'],
    contentType: 'application/json',
    responseSchema: ref('Meta'),
    optionalBearerAuth: true,
  },
  {
    path: '/v1/sources',
    method: 'get',
    operationId: 'listSources',
    summary: 'Provenance registry',
    description:
      'Every dataset or derived estimate the feed draws on, in canonical registry order, with ' +
      'its SPDX licence, coverage and required attribution text. Same rows as `/api/sources`.',
    tags: ['Data'],
    contentType: 'application/json',
    responseSchema: { type: 'array', items: ref('DataSource') },
    optionalBearerAuth: true,
  },
  {
    path: '/v1/routes',
    method: 'get',
    operationId: 'listRoutes',
    summary: 'Route catalogue with filters and cursor pagination',
    description:
      'The published route catalogue, sorted by `routeId`. Filter by vehicle family (`mode`) ' +
      'or by a case-insensitive substring of the route name or code (`q`).',
    tags: ['Data'],
    parameters: [
      {
        name: 'mode',
        in: 'query',
        description: 'Exact vehicle-family filter (`jeepney`, `uv-express`, `bus`, ...).',
        schema: { type: 'string' },
      },
      {
        name: 'q',
        in: 'query',
        description: 'Case-insensitive substring match on route code or name.',
        schema: { type: 'string' },
      },
      limitParameter,
      cursorParameter,
    ],
    contentType: 'application/json',
    responseSchema: ref('RoutesPage'),
    extraResponses: { 400: 'Invalid query parameter (`limit`, `cursor`, ...).' },
    optionalBearerAuth: true,
  },
  {
    path: '/v1/routes/{routeId}',
    method: 'get',
    operationId: 'getRoute',
    summary: 'One route by its stable route id',
    description: 'Returns the published catalogue row for one route id.',
    tags: ['Data'],
    parameters: [
      {
        name: 'routeId',
        in: 'path',
        required: true,
        description: 'Stable GTFS route id, e.g. `jeep-t2114`.',
        schema: { type: 'string' },
      },
    ],
    contentType: 'application/json',
    responseSchema: ref('RouteEntry'),
    extraResponses: { 404: 'No published route has that id.' },
    optionalBearerAuth: true,
  },
  {
    path: '/v1/stops',
    method: 'get',
    operationId: 'listStops',
    summary: 'Stops by name or by proximity, with cursor pagination',
    description:
      'The published stop list, sorted by stop id. Filter by a case-insensitive name ' +
      'substring (`q`), or pass `lat`+`lon` (and optionally `radius` metres) to receive the ' +
      'stops inside that radius, nearest first. Each stop carries `distance_m` in proximity ' +
      'mode. `q` and `lat`/`lon` are mutually exclusive.',
    tags: ['Data'],
    parameters: [
      {
        name: 'q',
        in: 'query',
        description: 'Case-insensitive substring match on stop name.',
        schema: { type: 'string' },
      },
      {
        name: 'lat',
        in: 'query',
        description: 'Latitude of the proximity query; requires `lon`.',
        schema: { type: 'number', minimum: -90, maximum: 90 },
      },
      {
        name: 'lon',
        in: 'query',
        description: 'Longitude of the proximity query; requires `lat`.',
        schema: { type: 'number', minimum: -180, maximum: 180 },
      },
      {
        name: 'radius',
        in: 'query',
        description:
          'Search radius in metres around `lat`/`lon` (default 500, maximum 50000). Requires both coordinates.',
        schema: { type: 'integer', minimum: 1, maximum: 50000, default: 500 },
      },
      limitParameter,
      cursorParameter,
    ],
    contentType: 'application/json',
    responseSchema: ref('StopsPage'),
    extraResponses: {
      400: 'Invalid query parameter, or `q` combined with `lat`/`lon`.',
    },
    optionalBearerAuth: true,
  },
  {
    path: '/v1/fares',
    method: 'get',
    operationId: 'getFares',
    summary: 'The published fare matrix',
    description:
      'The fare matrix as published: the LTFRB PUV matrix, the rail fare tables and the ' +
      'unverified free-ride overrides. Served verbatim from the data build artifact.',
    tags: ['Data'],
    contentType: 'application/json',
    responseSchema: ref('FareMatrix'),
    optionalBearerAuth: true,
  },
  {
    path: '/v1/exports/gtfs.zip',
    method: 'get',
    operationId: 'downloadGtfs',
    summary: 'Bulk export: the built GTFS feed',
    description:
      'The published GTFS zip (ODbL-1.0, with its licence and attribution files inside).',
    tags: ['Exports'],
    contentType: 'application/zip',
    responseSchema: { type: 'string', format: 'binary' },
    optionalBearerAuth: true,
  },
  {
    path: '/v1/exports/routes.json',
    method: 'get',
    operationId: 'downloadRoutesExport',
    summary: 'Bulk export: routes.json',
    description:
      'The complete route catalogue as published by the data build. Same rows as `/v1/routes` ' +
      'without filtering or pagination.',
    tags: ['Exports'],
    contentType: 'application/json',
    responseSchema: { type: 'array', items: ref('RouteEntry') },
    optionalBearerAuth: true,
  },
  {
    path: '/v1/exports/stops.json',
    method: 'get',
    operationId: 'downloadStopsExport',
    summary: 'Bulk export: stops.json',
    description: 'The complete stop list as published by the data build.',
    tags: ['Exports'],
    contentType: 'application/json',
    responseSchema: { type: 'array', items: ref('Stop') },
    optionalBearerAuth: true,
  },
  {
    path: '/v1/exports/manifest.json',
    method: 'get',
    operationId: 'downloadManifestExport',
    summary: 'Bulk export: manifest.json',
    description:
      'Build provenance for the published artifacts: build timestamp, engine, licences, ' +
      'source ids and each artifact path/size/sha256.',
    tags: ['Exports'],
    contentType: 'application/json',
    responseSchema: ref('Manifest'),
    optionalBearerAuth: true,
  },
  {
    path: '/v1/openapi.json',
    method: 'get',
    operationId: 'getOpenApiDocument',
    summary: 'This OpenAPI 3.1 document',
    description: 'Machine-readable description of every `/v1` operation.',
    tags: ['API'],
    contentType: 'application/json',
    responseSchema: { type: 'object', additionalProperties: true },
    optionalBearerAuth: true,
  },
];

/** JSON pointer for a named component schema (used by the document builder). */
export function componentRef(name: string): Record<string, unknown> {
  return ref(name);
}
