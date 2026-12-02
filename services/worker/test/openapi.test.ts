/**
 * OpenAPI 3.1 document tests.
 *
 * These are pure (no Miniflare): the document is built from the same route table
 * the Worker registers, so the test's job is to prove the two cannot drift and
 * that every operation is complete enough for a generated client.
 */
import { describe, expect, it } from 'vitest';
import { OPENAPI_DOCUMENT, OPENAPI_JSON, buildOpenApiDocument } from '../src/openapi/document.js';
import { V1_IMPLEMENTED_ROUTES } from '../src/routes/v1.js';

interface DocParameter {
  name?: string;
  in?: string;
  required?: boolean;
  description?: string;
  schema?: Record<string, unknown>;
}

interface DocResponse {
  description?: string;
  content?: Record<string, { schema?: Record<string, unknown> }>;
  headers?: Record<string, unknown>;
}

interface DocOperation {
  operationId?: string;
  summary?: string;
  description?: string;
  tags?: string[];
  parameters?: DocParameter[];
  responses?: Record<string, DocResponse>;
  security?: Record<string, string[]>[];
}

interface OpenApiDoc {
  openapi: string;
  info: { title: string; version: string; description?: string; license?: { name?: string; url?: string } };
  servers: { url: string }[];
  tags: { name: string }[];
  paths: Record<string, Record<string, DocOperation>>;
  components: {
    schemas: Record<string, unknown>;
    securitySchemes: Record<string, { type?: string; scheme?: string }>;
  };
  'x-licences': { feed?: string; community_submissions?: string; attribution?: string };
}

const document = OPENAPI_DOCUMENT as unknown as OpenApiDoc;

/** A registered Hono path (`/api/v1/routes/:routeId`) as an OpenAPI path. */
function templated(path: string): string {
  return path.replace(/^\/api/, '').replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

function collectRefs(value: unknown, refs: string[]): void {
  if (Array.isArray(value)) {
    for (const item of value) collectRefs(item, refs);
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  const record = value as Record<string, unknown>;
  if (typeof record.$ref === 'string') refs.push(record.$ref);
  for (const nested of Object.values(record)) collectRefs(nested, refs);
}

function resolveRef(root: unknown, ref: string): unknown {
  let current: unknown = root;
  for (const part of ref.replace(/^#\//, '').split('/')) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function documentedOperations(): { path: string; method: string; operation: DocOperation }[] {
  const operations: { path: string; method: string; operation: DocOperation }[] = [];
  for (const [path, item] of Object.entries(document.paths)) {
    for (const [method, operation] of Object.entries(item)) {
      operations.push({ path, method, operation });
    }
  }
  return operations;
}

describe('OpenAPI document', () => {
  it('is valid JSON and matches the module constant', () => {
    const parsed = JSON.parse(OPENAPI_JSON) as unknown;
    expect(parsed).toEqual(JSON.parse(JSON.stringify(OPENAPI_DOCUMENT)));
    expect(JSON.parse(JSON.stringify(buildOpenApiDocument()))).toEqual(
      JSON.parse(OPENAPI_JSON),
    );
  });

  it('is OpenAPI 3.1 with info, licence and a server entry', () => {
    expect(document.openapi).toBe('3.1.0');
    expect(document.info.title).toBe('BiyaHey! Developer API');
    expect(document.info.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(document.info.description).toBeTruthy();
    expect(document.info.license).toMatchObject({ name: 'ODbL-1.0' });
    expect(document.servers[0]?.url).toBe('/api');
    expect(document.tags.map((tag) => tag.name)).toEqual(['API', 'Data', 'Exports']);
  });

  it('documents every implemented route and no phantom route', () => {
    const documented = new Set(
      documentedOperations().map(({ path, method }) => `${method.toUpperCase()} ${path}`),
    );
    const implemented = new Set(
      V1_IMPLEMENTED_ROUTES.map((route) => `${route.method} ${templated(route.path)}`),
    );
    expect([...documented].sort()).toEqual([...implemented].sort());

    for (const route of V1_IMPLEMENTED_ROUTES) {
      const operation = document.paths[templated(route.path)]?.[route.method.toLowerCase()];
      expect(operation, `${route.method} ${route.path}`).toBeDefined();
    }
  });

  it('gives every operation a unique id, summary, tags and the shared responses', () => {
    const operations = documentedOperations();
    const operationIds = operations.map(({ operation }) => operation.operationId);
    expect(new Set(operationIds).size).toBe(operations.length);

    for (const { path, method, operation } of operations) {
      const label = `${method} ${path}`;
      expect(operation.operationId, label).toMatch(/^[A-Za-z][A-Za-z0-9_]*$/);
      expect(operation.summary, label).toBeTruthy();
      expect(operation.description, label).toBeTruthy();
      expect(operation.tags?.length, label).toBeGreaterThan(0);
      for (const status of ['200', '304', '429', '503']) {
        expect(operation.responses?.[status], `${label} ${status}`).toBeDefined();
      }
      const ok = operation.responses?.['200'];
      expect(Object.keys(ok?.content ?? {})).toHaveLength(1);
      expect(operation.responses?.['429']?.content?.['application/json']?.schema).toEqual({
        $ref: '#/components/schemas/Error',
      });
      // Rate-limit headers are part of the contract, not an accident.
      expect(operation.responses?.['429']?.headers?.['Retry-After']).toBeDefined();
      expect(ok?.headers?.['X-RateLimit-Limit']).toBeDefined();
      expect(operation.security).toEqual([{}, { bearerAuth: [] }]);
    }
  });

  it('documents the parameters each operation actually reads', () => {
    const routes = document.paths['/v1/routes']?.get;
    expect(routes?.parameters?.map((parameter) => parameter.name)).toEqual(
      expect.arrayContaining(['mode', 'q', 'limit', 'cursor']),
    );
    const stops = document.paths['/v1/stops']?.get;
    expect(stops?.parameters?.map((parameter) => parameter.name)).toEqual(
      expect.arrayContaining(['q', 'lat', 'lon', 'radius', 'limit', 'cursor']),
    );

    const routeDetail = document.paths['/v1/routes/{routeId}']?.get;
    const routeId = routeDetail?.parameters?.find((parameter) => parameter.name === 'routeId');
    expect(routeId).toMatchObject({ in: 'path', required: true });
    expect(routeDetail?.responses?.['404']).toBeDefined();

    for (const { path, operation } of documentedOperations()) {
      for (const parameter of operation.parameters ?? []) {
        expect(['path', 'query', 'header']).toContain(parameter.in);
        expect(parameter.schema, `${path} ${parameter.name}`).toBeDefined();
        if (parameter.in === 'path') expect(parameter.required).toBe(true);
      }
    }
  });

  it('uses application/zip for the GTFS export and JSON everywhere else', () => {
    for (const { path, operation } of documentedOperations()) {
      const contentTypes = Object.keys(operation.responses?.['200']?.content ?? {});
      if (path === '/v1/exports/gtfs.zip') {
        expect(contentTypes).toEqual(['application/zip']);
        expect(
          operation.responses?.['200']?.content?.['application/zip']?.schema,
        ).toMatchObject({ type: 'string', format: 'binary' });
      } else {
        expect(contentTypes, path).toEqual(['application/json']);
        expect(operation.responses?.['200']?.content?.['application/json']?.schema, path).toBeDefined();
      }
    }
  });

  it('documents a 400 for parameterised routes', () => {
    for (const path of ['/v1/routes', '/v1/stops']) {
      expect(document.paths[path]?.get?.responses?.['400'], path).toBeDefined();
    }
  });

  it('resolves every $ref to a component schema', () => {
    const refs: string[] = [];
    collectRefs(document, refs);
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      expect(ref.startsWith('#/components/'), ref).toBe(true);
      expect(resolveRef(document, ref), ref).toBeDefined();
    }
  });

  it('advertises the licence block and the bearer scheme, and never plans', () => {
    expect(document['x-licences']).toMatchObject({
      feed: 'ODbL-1.0',
      community_submissions: 'CC0-1.0',
    });
    expect(document['x-licences'].attribution).toContain('OpenStreetMap');
    expect(document.components.securitySchemes.bearerAuth).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    });
    for (const path of Object.keys(document.paths)) {
      expect(path.startsWith('/v1/'), path).toBe(true);
      expect(path).not.toContain('/plan');
    }
  });
});
