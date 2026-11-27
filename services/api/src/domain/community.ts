import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

/** Vehicle families the community registry accepts in v1 (road PUVs only). */
export type CommunityMode = 'jeepney' | 'uv-express';
export type CommunityKind = 'route-add' | 'route-correction';
export type CommunityStatus = 'pending' | 'verified' | 'rejected';

/**
 * The subset of a curated-inventory row the BFF needs from the community layer:
 * the route identity and its wayfinding landmarks. The full row belongs to the
 * data build; the BFF only applies what it serves.
 */
export interface CommunityInventoryRow {
  code: string;
  mode: CommunityMode;
  stop_landmarks: readonly string[];
}

/** A verified correction's target and the fields the BFF can apply. */
export interface CommunityCorrection {
  target: { code: string; mode: CommunityMode };
  fields: { stop_landmarks?: readonly string[] };
}

/** One validated row of `data/community/route-submissions.yaml`. */
export interface CommunitySubmission {
  id: string;
  kind: CommunityKind;
  status: CommunityStatus;
  route?: CommunityInventoryRow;
  patch?: CommunityCorrection;
}

/** Why a normalised route id is in the community set (for tests and reports). */
export interface CommunityContribution {
  submissionId: string;
  kind: CommunityKind;
}

/** The provenance-facing result of applying verified submissions. */
export interface CommunityLayer {
  /** Normalised ids (`jeep-t123`/`uv-c20`) touched by a verified submission. */
  routeIds: ReadonlySet<string>;
  /** Route id → the submission that added or last corrected it. */
  contributions: ReadonlyMap<string, CommunityContribution>;
}

/** The merged catalogue plus the provenance view of it. */
export interface CommunityLayerResult extends CommunityLayer {
  rows: CommunityInventoryRow[];
}

/** Registry path relative to the BFF's data root (`BIYAHEY_DATA_DIR`). */
const COMMUNITY_FILE = join('community', 'route-submissions.yaml');

/** Route-id prefix per mode. Mirrors the curated inventory's contract. */
const MODE_PREFIX: Record<CommunityMode, string> = {
  jeepney: 'jeep',
  'uv-express': 'uv',
};

function isKind(value: string): value is CommunityKind {
  return value === 'route-add' || value === 'route-correction';
}

function isStatus(value: string): value is CommunityStatus {
  return value === 'pending' || value === 'verified' || value === 'rejected';
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function isMode(value: unknown): value is CommunityMode {
  return value === 'jeepney' || value === 'uv-express';
}

/** The normalised route id for a community row (`jeep-T123` → `jeep-t123`). */
export function communityRouteId(code: string, mode: CommunityMode): string {
  return `${MODE_PREFIX[mode]}-${code.toLowerCase()}`;
}

/** Inventory identity used for duplicate checks: case-insensitive code + mode. */
function identity(code: string, mode: CommunityMode): string {
  return `${mode}:${code.toUpperCase()}`;
}

function parseLandmarks(value: unknown, where: string): readonly string[] {
  const rows = Array.isArray(value) ? value : undefined;
  if (rows === undefined || rows.length === 0) {
    throw new Error(`${where}: stop_landmarks must be a non-empty array`);
  }
  const landmarks = rows
    .map((entry) => asString(entry))
    .filter((entry): entry is string => entry !== undefined);
  if (landmarks.length !== rows.length) {
    throw new Error(`${where}: stop_landmarks entries must be non-empty strings`);
  }
  return landmarks;
}

function parseRow(value: unknown, where: string): CommunityInventoryRow {
  const record = asRecord(value);
  if (record === undefined) {
    throw new Error(`${where}: route must be an object`);
  }
  const code = asString(record.code);
  const mode = record.mode;
  if (code === undefined) {
    throw new Error(`${where}: route code must be a non-empty string`);
  }
  if (!isMode(mode)) {
    throw new Error(`${where}: route mode must be "jeepney" or "uv-express"`);
  }
  return { code, mode, stop_landmarks: parseLandmarks(record.stop_landmarks, where) };
}

function parseSubmission(value: unknown, index: number, path: string): CommunitySubmission {
  const where = `${path}: submissions[${index}]`;
  const record = asRecord(value);
  if (record === undefined) {
    throw new Error(`${where} must be an object`);
  }
  const id = asString(record.id);
  if (id === undefined) {
    throw new Error(`${where}: id must be a non-empty string`);
  }
  const label = `${path}: submission "${id}"`;
  const kind = asString(record.kind);
  if (kind === undefined || !isKind(kind)) {
    throw new Error(`${label}: kind must be "route-add" or "route-correction"`);
  }
  const status = asString(record.status);
  if (status === undefined || !isStatus(status)) {
    throw new Error(`${label}: status must be "pending", "verified" or "rejected"`);
  }
  if (kind === 'route-add') {
    return {
      id,
      kind,
      status,
      route: parseRow(record.route, `${label}: route`),
    };
  }
  const patch = asRecord(record.patch);
  if (patch === undefined) {
    throw new Error(`${label}: route-correction is missing its patch block`);
  }
  const target = asRecord(patch.target);
  const targetCode = target === undefined ? undefined : asString(target.code);
  const targetMode = target === undefined ? undefined : target.mode;
  if (targetCode === undefined || !isMode(targetMode)) {
    throw new Error(`${label}: patch.target needs a code and a valid mode`);
  }
  const fields = asRecord(patch.fields);
  if (fields === undefined || Object.keys(fields).length === 0) {
    throw new Error(`${label}: patch.fields must name at least one field`);
  }
  const stopLandmarks =
    fields.stop_landmarks === undefined
      ? undefined
      : parseLandmarks(fields.stop_landmarks, `${label}: patch.fields.stop_landmarks`);
  return {
    id,
    kind,
    status,
    patch: {
      target: { code: targetCode, mode: targetMode },
      fields: stopLandmarks === undefined ? {} : { stop_landmarks: stopLandmarks },
    },
  };
}

/**
 * Read and validate the community registry from the BFF's data directory.
 *
 * A missing file is legitimate (a test data root, or a repository before its
 * first accepted submission). A malformed file throws at boot, where an
 * operator can see it, instead of silently dropping verified rows on every
 * request. Only the fields the BFF consumes are checked; the data build
 * validates the whole document against the JSON Schema.
 */
export function loadCommunitySubmissions(dataDir: string): CommunitySubmission[] {
  const path = join(dataDir, COMMUNITY_FILE);
  if (!existsSync(path)) {
    return [];
  }
  let document: unknown;
  try {
    document = parse(readFileSync(path, 'utf8'));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid community registry at ${path}: cannot parse YAML (${reason})`);
  }
  const record = asRecord(document);
  const rows = record === undefined ? undefined : record.submissions;
  if (!Array.isArray(rows)) {
    throw new Error(`Invalid community registry at ${path}: expected a "submissions" array`);
  }
  const submissions = rows.map((row, index) => parseSubmission(row, index, path));
  const seen = new Set<string>();
  for (const submission of submissions) {
    if (seen.has(submission.id)) {
      throw new Error(`Invalid community registry at ${path}: duplicate submission id "${submission.id}"`);
    }
    seen.add(submission.id);
  }
  return submissions;
}

/**
 * Apply verified corrections then append verified additions.
 *
 * Mirrors `pipelines/pipeline/community.py` for the fields the BFF serves:
 * corrections patch `stop_landmarks` in file order; additions are appended;
 * `pending`/`rejected` rows are skipped. Unknown targets and duplicate
 * `code + mode` pairs throw, naming the submission id — a verified row that
 * cannot be applied must fail where an operator sees it, not vanish.
 */
export function applyCommunityLayer(
  inventory: readonly CommunityInventoryRow[],
  submissions: readonly CommunitySubmission[],
): CommunityLayerResult {
  const rows: CommunityInventoryRow[] = inventory.map((row) => ({
    code: row.code,
    mode: row.mode,
    stop_landmarks: [...row.stop_landmarks],
  }));
  const routeIds = new Set<string>();
  const contributions = new Map<string, CommunityContribution>();
  for (const submission of submissions) {
    if (submission.status !== 'verified') {
      continue;
    }
    if (submission.kind === 'route-add') {
      const route = submission.route;
      if (route === undefined) {
        throw new Error(`${submission.id}: route-add is missing its route block`);
      }
      if (rows.some((row) => identity(row.code, row.mode) === identity(route.code, route.mode))) {
        throw new Error(
          `${submission.id}: route "${route.code}" (${route.mode}) already exists in the curated inventory`,
        );
      }
      rows.push({
        code: route.code,
        mode: route.mode,
        stop_landmarks: [...route.stop_landmarks],
      });
      const routeId = communityRouteId(route.code, route.mode);
      routeIds.add(routeId);
      contributions.set(routeId, { submissionId: submission.id, kind: submission.kind });
      continue;
    }
    const patch = submission.patch;
    if (patch === undefined) {
      throw new Error(`${submission.id}: route-correction is missing its patch block`);
    }
    const index = rows.findIndex(
      (row) => identity(row.code, row.mode) === identity(patch.target.code, patch.target.mode),
    );
    if (index < 0) {
      throw new Error(
        `${submission.id}: correction target "${patch.target.code}" (${patch.target.mode}) is not in the curated inventory`,
      );
    }
    if (patch.fields.stop_landmarks !== undefined) {
      rows[index] = {
        ...rows[index]!,
        stop_landmarks: [...patch.fields.stop_landmarks],
      };
    }
    const routeId = communityRouteId(patch.target.code, patch.target.mode);
    routeIds.add(routeId);
    contributions.set(routeId, { submissionId: submission.id, kind: submission.kind });
  }
  return { rows, routeIds, contributions };
}
