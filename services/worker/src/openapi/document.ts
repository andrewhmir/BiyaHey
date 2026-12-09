/**
 * The OpenAPI 3.1 document for the public developer API.
 *
 * Built from {@link V1_OPERATION_DOCS} so the paths and the route table cannot
 * drift, with the component schemas the responses use. `/v1/openapi.json`
 * serves {@link OPENAPI_JSON} verbatim; a test asserts the document is valid
 * JSON, is version 3.1.0 and documents every route `v1.ts` registers.
 */
import type { V1OperationDoc } from './routes.js';
import { V1_OPERATION_DOCS } from './routes.js';

const ref = (name: string): Record<string, unknown> => ({
  $ref: `#/components/schemas/${name}`,
});

const ERROR_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['error'],
  additionalProperties: false,
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message'],
      additionalProperties: false,
      properties: {
        code: { type: 'string', description: 'Stable machine-readable error code.' },
        message: { type: 'string', description: 'Human-readable explanation.' },
        retryAfterSeconds: {
          type: 'integer',
          minimum: 0,
          description: 'Present on 429 responses; seconds until the client may retry.',
        },
      },
    },
  },
};

const LICENCE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['spdx', 'url'],
  additionalProperties: false,
  properties: {
    spdx: { type: 'string', description: 'SPDX licence identifier, e.g. `ODbL-1.0`.' },
    url: { type: 'string', format: 'uri' },
  },
};

const PAGINATION_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['limit', 'next_cursor', 'total'],
  additionalProperties: false,
  properties: {
    limit: { type: 'integer', minimum: 1, maximum: 500 },
    next_cursor: {
      type: ['string', 'null'],
      description: 'Opaque cursor for the next page; `null` on the last page.',
    },
    total: { type: 'integer', minimum: 0, description: 'Rows matching the filter, before pagination.' },
  },
};

const SCHEMAS: Record<string, Record<string, unknown>> = {
  Error: ERROR_SCHEMA,
  Licence: LICENCE_SCHEMA,
  Pagination: PAGINATION_SCHEMA,
  DataSource: {
    type: 'object',
    required: [
      'id',
      'name',
      'publisher',
      'url',
      'licence_spdx',
      'coverage',
      'last_checked',
      'attribution',
      'used_for',
    ],
    properties: {
      id: { type: 'string' },
      kind: { type: 'string', enum: ['dataset', 'derived'] },
      name: { type: 'string' },
      publisher: { type: 'string' },
      url: { type: 'string', description: 'External dataset URL, or the registry’s `—` sentinel for derived rows.' },
      licence_spdx: { type: 'string' },
      licence_url: { type: 'string', description: 'Absent on `kind: derived` rows.' },
      coverage: { type: 'string' },
      last_checked: { type: 'string', format: 'date' },
      attribution: { type: 'string' },
      method: { type: 'string', description: 'Present on `kind: derived` rows: how the value is computed.' },
      used_for: { type: 'array', items: { type: 'string' } },
    },
  },
  RouteEntry: {
    type: 'object',
    required: ['routeId', 'code', 'name', 'mode', 'endpoints'],
    additionalProperties: false,
    properties: {
      routeId: { type: 'string', description: 'Stable GTFS route id, e.g. `jeep-t2114`.' },
      code: { type: 'string', description: 'Published short name (`T2114`).' },
      name: { type: 'string', description: 'Published long name.' },
      mode: { type: 'string', enum: ['jeepney', 'uv-express', 'bus'] },
      endpoints: {
        type: ['array', 'null'],
        minItems: 2,
        maxItems: 2,
        items: { type: 'string' },
        description: 'The two terminals parsed out of `name`, or `null` when the name is not in `<a> - <b>` form.',
      },
    },
  },
  RoutesPage: {
    type: 'object',
    required: ['data', 'pagination'],
    additionalProperties: false,
    properties: {
      data: { type: 'array', items: ref('RouteEntry') },
      pagination: ref('Pagination'),
    },
  },
  Stop: {
    type: 'object',
    required: ['id', 'name', 'lat', 'lon', 'modes'],
    additionalProperties: false,
    properties: {
      id: { type: 'string', description: 'GTFS stop id.' },
      name: { type: 'string' },
      lat: { type: 'number', minimum: -90, maximum: 90 },
      lon: { type: 'number', minimum: -180, maximum: 180 },
      modes: {
        type: 'array',
        items: { type: 'string' },
        description: 'Vehicle families serving the stop, derived from the feed; empty when unknown.',
      },
      distance_m: {
        type: 'integer',
        minimum: 0,
        description: 'Present only on proximity (`lat`/`lon`) queries: metres from the query point.',
      },
    },
  },
  StopsPage: {
    type: 'object',
    required: ['data', 'pagination'],
    additionalProperties: false,
    properties: {
      data: { type: 'array', items: ref('Stop') },
      pagination: ref('Pagination'),
    },
  },
  FareMatrix: {
    type: 'object',
    required: [
      'matrix_id',
      'effective_from',
      'source_id',
      'source_url',
      'currency',
      'stale_after_days',
      'fares',
    ],
    properties: {
      matrix_id: { type: 'string' },
      effective_from: { type: 'string', format: 'date' },
      source_id: { type: 'string' },
      source_url: { type: 'string' },
      currency: { type: 'string', description: 'ISO 4217 code (`PHP`).' },
      stale_after_days: { type: 'integer', description: '183-day staleness rule the fares engine uses.' },
      fares: {
        type: 'array',
        description: 'PUV matrix rows as published; each row has at least `mode`.',
        items: { type: 'object', required: ['mode'], additionalProperties: true },
      },
      rail: {
        type: 'object',
        description: 'Rail fare tables, when published.',
        properties: {
          source_id: { type: 'string' },
          source_url: { type: 'string' },
          currency: { type: 'string' },
          lines: { type: 'array', items: { type: 'object', additionalProperties: true } },
        },
      },
      free_ride_routes: {
        type: 'array',
        description: 'Unverified free-ride route overrides, when published.',
        items: { type: 'object', additionalProperties: true },
      },
    },
  },
  Manifest: {
    type: 'object',
    required: ['built_at', 'engine', 'licences', 'sources', 'artifacts'],
    properties: {
      built_at: { type: 'string', description: 'ISO-8601 UTC build timestamp.' },
      engine: {
        type: 'object',
        required: ['name', 'version'],
        properties: { name: { type: 'string' }, version: { type: 'string' } },
      },
      licences: {
        type: 'object',
        required: ['feed', 'community_submissions', 'attribution'],
        properties: {
          feed: { type: 'string', description: 'SPDX id of the feed licence (`ODbL-1.0`).' },
          community_submissions: { type: 'string', description: 'SPDX id of rider submissions (`CC0-1.0`).' },
          attribution: { type: 'string' },
        },
      },
      sources: {
        type: 'array',
        items: {
          type: 'object',
          required: ['id', 'licence_spdx'],
          properties: {
            id: { type: 'string' },
            licence_spdx: { type: 'string' },
            attribution: { type: 'string' },
          },
        },
      },
      artifacts: {
        type: 'array',
        items: {
          type: 'object',
          required: ['name', 'bytes', 'sha256'],
          properties: {
            name: { type: 'string', description: 'Published (R2) artifact name.' },
            bytes: { type: 'integer', minimum: 0 },
            sha256: { type: 'string', pattern: '^[a-f0-9]{64}$' },
          },
        },
      },
    },
  },
  Meta: {
    type: 'object',
    required: ['api', 'version', 'openapi', 'data', 'licences', 'rate_limits', 'endpoints'],
    properties: {
      api: { type: 'string' },
      version: { type: 'string' },
      openapi: { type: 'string' },
      data: {
        type: 'object',
        required: ['build_id'],
        properties: { build_id: { type: 'string' } },
      },
      licences: {
        type: 'object',
        required: ['feed', 'community_submissions', 'attribution'],
        properties: {
          feed: ref('Licence'),
          community_submissions: ref('Licence'),
          attribution: { type: 'string' },
        },
      },
      rate_limits: {
        type: 'object',
        required: ['window', 'anonymous', 'developer', 'partner', 'authentication'],
        properties: {
          window: { type: 'string', enum: ['minute'] },
          anonymous: { type: 'integer' },
          developer: { type: 'integer' },
          partner: { type: 'integer' },
          authentication: { type: 'string' },
        },
      },
      endpoints: { type: 'array', items: { type: 'string' } },
    },
  },
};

/** Response headers documented on every rate-limited operation. */
const RATE_LIMIT_HEADERS: Record<string, unknown> = {
  'X-RateLimit-Limit': {
    description: 'Requests allowed in the current window for this tier.',
    schema: { type: 'string' },
  },
  'X-RateLimit-Remaining': {
    description: 'Requests left in the current window.',
    schema: { type: 'string' },
  },
  'X-RateLimit-Reset': {
    description: 'Delta-seconds until the current window resets.',
    schema: { type: 'string' },
  },
};

/** Build one OpenAPI operation object from the route table entry. */
function operation(doc: V1OperationDoc): Record<string, unknown> {
  const responses: Record<string, unknown> = {
    '200': {
      description: 'Success.',
      content: { [doc.contentType]: { schema: doc.responseSchema } },
      headers: { ...RATE_LIMIT_HEADERS, ETag: { description: 'Weak validator for the representation.', schema: { type: 'string' } }, 'Cache-Control': { description: 'Public cache policy.', schema: { type: 'string' } } },
    },
    '304': {
      description: 'Not modified: the request carried a matching `If-None-Match` validator.',
    },
    '429': {
      description: 'Rate limit exceeded for the caller’s tier.',
      headers: {
        ...RATE_LIMIT_HEADERS,
        'Retry-After': {
          description: 'Seconds until the window resets.',
          schema: { type: 'string' },
        },
      },
      content: { 'application/json': { schema: ref('Error') } },
    },
    '503': {
      description: 'The requested published artifact is not available on this deployment yet.',
      content: { 'application/json': { schema: ref('Error') } },
    },
  };
  for (const [status, description] of Object.entries(doc.extraResponses ?? {})) {
    responses[status] = {
      description,
      content: { 'application/json': { schema: ref('Error') } },
    };
  }

  const built: Record<string, unknown> = {
    operationId: doc.operationId,
    summary: doc.summary,
    description: doc.description,
    tags: doc.tags,
    responses,
  };
  if (doc.parameters !== undefined && doc.parameters.length > 0) {
    built.parameters = doc.parameters;
  }
  if (doc.optionalBearerAuth === true) {
    built.security = [{}, { bearerAuth: [] }];
  }
  return built;
}

/** Build the complete OpenAPI 3.1 document. */
export function buildOpenApiDocument(): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const doc of V1_OPERATION_DOCS) {
    const item = paths[doc.path] ?? {};
    item[doc.method] = operation(doc);
    paths[doc.path] = item;
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'BiyaHey! Developer API',
      version: '1.0.0',
      summary: 'Read-only route, stop, fare and provenance data for Metro Manila public transport.',
      description:
        'A versioned, read-only JSON API plus bulk exports. The data is licensed ODbL-1.0 ' +
        '(attribution required); rider community submissions are dedicated CC0-1.0. ' +
        'GET responses carry a weak `ETag` and should be revalidated with `If-None-Match`. ' +
        'Anonymous requests are rate-limited per client IP; a developer or partner API key ' +
        '(`Authorization: Bearer bk_live_...`) raises the limit.',
      license: {
        name: 'ODbL-1.0',
        url: 'https://opendatacommons.org/licenses/odbl/1-0/',
      },
    },
    servers: [{ url: '/api', description: 'Same origin as the PWA (Cloudflare Worker).' }],
    tags: [
      { name: 'API', description: 'Metadata about this API.' },
      { name: 'Data', description: 'Filtered, paginated browse endpoints.' },
      { name: 'Exports', description: 'Complete published artifacts for bulk use.' },
    ],
    paths,
    components: {
      schemas: SCHEMAS,
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description:
            'Developer API key (`bk_live_...`). Optional: anonymous callers are rate-limited ' +
            'by client IP at a lower limit. Keys are issued from the moderation admin surface.',
        },
      },
    },
    'x-licences': {
      feed: 'ODbL-1.0',
      community_submissions: 'CC0-1.0',
      attribution: '© OpenStreetMap contributors — data available under the Open Database License (ODbL) 1.0',
    },
  };
}

/** The document the Worker serves at `GET /v1/openapi.json`. */
export const OPENAPI_DOCUMENT: Readonly<Record<string, unknown>> = buildOpenApiDocument();

/** Serialized once at isolate start; the route serves these exact bytes. */
export const OPENAPI_JSON = JSON.stringify(OPENAPI_DOCUMENT);
