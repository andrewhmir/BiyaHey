/**
 * Bundle-time access to the platform datasets.
 *
 * A Worker has no filesystem, so `scripts/worker-data.mjs` bakes the committed
 * YAML (`data/**\/*.yaml`) into `src/generated/data.json` and the bundler inlines
 * it here. The YAML stays the source of truth and keeps its own schema checks
 * (`npm run validate:data`); this module only re-checks the structure the Worker
 * relies on and fails loudly at isolate start rather than serving a half-parsed
 * registry.
 *
 * The provenance parsing rules mirror `packages/shared/src/provenance.ts`
 * (`readSources`) exactly, minus the Node-only filesystem lookup: a non-empty
 * `sources` array, each row a mapping with string `id` and `attribution`. That
 * module cannot be imported here because its barrel is intentionally browser
 * safe and the Node variant reads `data/` from disk.
 */
import rawData from '../generated/data.json';
import type { DataSource, SourceId } from '@biyahey/shared';

/** One row of the PUV fare matrix (`data/fares/fares-2026-09-28.yaml`). */
export interface FareMatrixRow {
  mode: string;
  class?: string;
  base_fare?: number;
  base_km?: number;
  per_km?: number;
}

/** The LTFRB PUV fare matrix the fare engine was transcribed from. */
export interface FareMatrixFile {
  matrix_id: string;
  effective_from: string;
  source_id: string;
  source_url: string;
  currency: string;
  fares: FareMatrixRow[];
}

/** `data/fares/free-ride-routes.yaml`: unverified free-ride route ids. */
export interface FreeRideRoutesFile {
  routes: Record<string, unknown>[];
}

/** One rail line of `data/fares/rail-tables.yaml`. */
export interface RailTableLine {
  id: string;
  name: string;
  operator: string;
  fare_model: 'formula' | 'band';
  effective_from: string;
  confidence: 'official' | 'estimated';
  boarding?: number;
  per_km?: number;
  min?: number;
  max?: number;
  length_km?: number;
  discount?: number;
  needs_verification?: boolean;
  notes?: string;
}

/** `data/fares/rail-tables.yaml`. */
export interface RailTablesFile {
  source_id: string;
  source_url: string;
  currency: string;
  lines: RailTableLine[];
}

/** One row of `data/routes/jeepney-inventory.yaml`. */
export interface InventoryRoute {
  code: string;
  name: string;
  mode: 'jeepney' | 'uv-express';
  endpoints: [string, string];
  via_roads: string[];
  stop_landmarks: string[];
  headway_peak_min: number | null;
  headway_offpeak_min: number | null;
  typical_length_km: number | null;
  operator: string | null;
  source_url: string;
  needs_verification: boolean;
}

/** One alias row of `data/routes/landmark-aliases.yaml`. */
export interface LandmarkAlias {
  landmark: string;
  osm_stop: string;
  stop_name: string;
  source: string;
  note?: string;
}

/** One row of `data/community/route-submissions.yaml`. */
export interface CommunitySubmission {
  id: string;
  kind: 'route-add' | 'route-correction';
  status: 'pending' | 'verified' | 'rejected';
  contributor: string;
  submitted_at: string;
  evidence_url: string;
  route?: Record<string, unknown>;
  patch?: Record<string, unknown>;
  verification?: Record<string, unknown>;
  notes?: string;
}

/** A YAML file, keyed by its stem (the generator's `readYamlDirectory`). */
export type FareFiles = Record<string, Record<string, unknown>>;

function invalid(context: string, expectation: string): never {
  throw new Error(`Invalid bundled data: ${context} must be ${expectation}`);
}

function asRecord(value: unknown, context: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    invalid(context, 'a mapping');
  }
  return value as Record<string, unknown>;
}

function asArray(value: unknown, context: string): unknown[] {
  if (!Array.isArray(value)) invalid(context, 'an array');
  return value as unknown[];
}

function asString(value: unknown, context: string): string {
  if (typeof value !== 'string') invalid(context, 'a string');
  return value as string;
}

/** Exact counterpart of the provenance loader's structural validation. */
function parseProvenance(value: unknown): DataSource[] {
  const document = asRecord(value, 'provenance');
  const sources = asArray(document.sources, 'provenance.sources');
  if (sources.length === 0) {
    invalid('provenance.sources', 'a non-empty array');
  }
  return sources.map((entry, index) => {
    const context = `provenance.sources[${index}]`;
    const source = asRecord(entry, context) as Partial<DataSource>;
    if (typeof source.id !== 'string' || typeof source.attribution !== 'string') {
      throw new Error(
        `Invalid bundled data: ${context} must carry string "id" and "attribution" fields`,
      );
    }
    return source as DataSource;
  });
}

function parseFares(value: unknown): FareFiles {
  const document = asRecord(value, 'fares');
  const files: FareFiles = {};
  for (const [name, contents] of Object.entries(document)) {
    files[name] = asRecord(contents, `fares.${name}`);
  }
  if (files['fares-2026-09-28'] !== undefined) {
    const matrix = asRecord(files['fares-2026-09-28'], 'fares.fares-2026-09-28');
    asString(matrix.effective_from, 'fares.fares-2026-09-28.effective_from');
    asArray(matrix.fares, 'fares.fares-2026-09-28.fares');
  }
  if (files['rail-tables'] !== undefined) {
    const rail = asRecord(files['rail-tables'], 'fares.rail-tables');
    asArray(rail.lines, 'fares.rail-tables.lines');
  }
  if (files['free-ride-routes'] !== undefined) {
    const freeRides = asRecord(files['free-ride-routes'], 'fares.free-ride-routes');
    asArray(freeRides.routes, 'fares.free-ride-routes.routes');
  }
  return files;
}

function parseInventory(value: unknown): InventoryRoute[] {
  const document = asRecord(value, 'inventory');
  const routes = asArray(document.routes, 'inventory.routes');
  return routes.map((entry, index) => {
    const context = `inventory.routes[${index}]`;
    const route = asRecord(entry, context);
    asString(route.code, `${context}.code`);
    asString(route.name, `${context}.name`);
    if (route.mode !== 'jeepney' && route.mode !== 'uv-express') {
      invalid(`${context}.mode`, '"jeepney" or "uv-express"');
    }
    const endpoints = asArray(route.endpoints, `${context}.endpoints`);
    if (endpoints.length !== 2) invalid(`${context}.endpoints`, 'a pair of terminals');
    return route as unknown as InventoryRoute;
  });
}

function parseLandmarkAliases(value: unknown): LandmarkAlias[] {
  const document = asRecord(value, 'landmarkAliases');
  const aliases = asArray(document.aliases, 'landmarkAliases.aliases');
  return aliases.map((entry, index) => {
    const context = `landmarkAliases.aliases[${index}]`;
    const alias = asRecord(entry, context);
    asString(alias.landmark, `${context}.landmark`);
    asString(alias.osm_stop, `${context}.osm_stop`);
    asString(alias.stop_name, `${context}.stop_name`);
    return alias as unknown as LandmarkAlias;
  });
}

function parseCommunity(value: unknown): CommunitySubmission[] {
  const document = asRecord(value, 'community');
  const submissions = asArray(document.submissions, 'community.submissions');
  return submissions.map((entry, index) => {
    const context = `community.submissions[${index}]`;
    const submission = asRecord(entry, context);
    asString(submission.id, `${context}.id`);
    asString(submission.status, `${context}.status`);
    return submission as unknown as CommunitySubmission;
  });
}

function parseBundle(value: unknown): {
  buildId: string;
  provenance: DataSource[];
  fares: FareFiles;
  inventory: InventoryRoute[];
  landmarkAliases: LandmarkAlias[];
  community: CommunitySubmission[];
} {
  const document = asRecord(value, 'document');
  const buildId = asString(document.buildId, 'buildId');
  if (buildId.length === 0) invalid('buildId', 'a non-empty string');
  return {
    buildId,
    provenance: parseProvenance(document.provenance),
    fares: parseFares(document.fares),
    inventory: parseInventory(document.inventory),
    landmarkAliases: parseLandmarkAliases(document.landmarkAliases),
    community: parseCommunity(document.community),
  };
}

/**
 * The validated bundle. `parseBundle` throws on malformed data, which turns a
 * bad `npm run worker:data` output into a loud boot failure instead of a
 * quietly degraded API.
 */
const bundle = parseBundle(rawData);

/** Provenance registry keyed by source id, in canonical registry order. */
const provenanceRegistry: ReadonlyMap<SourceId, DataSource> = new Map(
  bundle.provenance.map((source) => [source.id, source] as const),
);

/** Content hash of the datasets the Worker was built with. */
export function getBuildId(): string {
  return bundle.buildId;
}

/** Provenance rows in registry order, as served by `GET /api/sources`. */
export function getProvenance(): readonly DataSource[] {
  return bundle.provenance;
}

/** Provenance registry keyed by source id, in canonical registry order. */
export function getProvenanceRegistry(): ReadonlyMap<SourceId, DataSource> {
  return provenanceRegistry;
}

/** Every `data/fares/*.yaml` file, keyed by stem. */
export function getFareFiles(): FareFiles {
  return bundle.fares;
}

/** The LTFRB PUV fare matrix, when the bundle carries it. */
export function getFareMatrix(): FareMatrixFile | undefined {
  return bundle.fares['fares-2026-09-28'] as unknown as FareMatrixFile | undefined;
}

/** Unverified free-ride route overrides, when the bundle carries them. */
export function getFreeRideRoutes(): FreeRideRoutesFile | undefined {
  return bundle.fares['free-ride-routes'] as unknown as FreeRideRoutesFile | undefined;
}

/** Hand-curated rail fare tables, when the bundle carries them. */
export function getRailTables(): RailTablesFile | undefined {
  return bundle.fares['rail-tables'] as unknown as RailTablesFile | undefined;
}

/** Curated jeepney / UV Express inventory rows. */
export function getInventoryRoutes(): readonly InventoryRoute[] {
  return bundle.inventory;
}

/** Documented landmark-to-OSM-stop aliases. */
export function getLandmarkAliases(): readonly LandmarkAlias[] {
  return bundle.landmarkAliases;
}

/** The community route registry rows (verified and audit trail). */
export function getCommunitySubmissions(): readonly CommunitySubmission[] {
  return bundle.community;
}
