/**
 * Community registry export: `GET /api/admin/community/export`.
 *
 * The registry file is the contract between moderation and the data build:
 * `data/community/schema/route-submissions.schema.json` defines its shape, and
 * only `status: verified` rows are applied. This route maps approved database
 * rows to registry rows, validates the whole file with the zod mirror, and
 * returns YAML with a header pointing maintainers at the workflow docs. The
 * operator commits the file and runs the data build; nothing here is live on the
 * map by itself.
 */
import type { Hono } from 'hono';
import { stringify } from 'yaml';
import type { AppEnv } from '../env.js';
import type { Env } from '../env.js';
import { ApiError } from '../errors.js';
import { requireDb } from '../db/client.js';
import { listApprovedSubmissions, type SubmissionRow } from '../db/submissions.js';
import { listPhotosForSubmission } from '../db/photos.js';
import {
  registryFileSchema,
  type RegistrySubmission,
  type VerificationMethod,
} from '../domain/submission.js';
import { requireRole } from '../middleware/access.js';

/** The filename the operator commits as `data/community/route-submissions.yaml`. */
const EXPORT_FILENAME = 'route-submissions.yaml';

/** Header comment of the generated file; names the schema and the workflow docs. */
const EXPORT_HEADER = [
  '# BiyaHey! community route submissions — exported from the moderation queue.',
  '#',
  '# Shape: data/community/schema/route-submissions.schema.json',
  '# Workflow: docs/COMMUNITY-ROUTES.md',
  '#',
  '# Every row below was approved by a maintainer. Only rows with status',
  '# "verified" are applied by the data build, and riders see the change only after',
  '# that build runs. Submissions are CC0-1.0; the derived feed is ODbL.',
  '',
  '',
].join('\n');

/**
 * The public handle of the deciding moderator.
 *
 * Only the local part of the email is published, never the full address.
 */
export function publicHandle(email: string | null): string {
  if (email === null) return 'maintainer';
  const local = email.split('@')[0]?.trim() ?? '';
  const handle = local.slice(0, 80);
  return handle.length > 0 ? handle : 'maintainer';
}

/** Fallback note when a legacy row was approved without one (schema needs >= 10 chars). */
function verificationNote(row: SubmissionRow): string {
  const note = row.decision_note?.trim();
  if (note !== undefined && note.length >= 10) return note.slice(0, 1000);
  return `Approved by ${publicHandle(row.decided_by)} after reviewing the evidence.`;
}

/**
 * The evidence URL of an approved row.
 *
 * Usually the contributor's citable URL. When the approval rested on photos, the
 * first public media URL is the citable evidence instead.
 */
async function evidenceUrlFor(
  env: Env,
  db: D1Database,
  row: SubmissionRow,
): Promise<string> {
  if (row.evidence_url !== null && row.evidence_url.trim() !== '') return row.evidence_url;

  const photos = await listPhotosForSubmission(db, row.id);
  const first = photos[0];
  if (first === undefined) {
    throw new ApiError(
      500,
      'INTERNAL_ERROR',
      `Approved submission ${row.id} has no evidence to export`,
    );
  }

  const origin = env.PUBLIC_ORIGIN?.trim().replace(/\/+$/, '') ?? '';
  if (!/^https:\/\/\S+$/.test(origin)) {
    throw new ApiError(
      500,
      'INTERNAL_ERROR',
      'PUBLIC_ORIGIN must be an https origin for the community export',
    );
  }
  return `${origin}/api/media/${first.id}`;
}

/** Map one approved submission row to a `verified` registry row. */
async function registryRowFor(
  env: Env,
  db: D1Database,
  row: SubmissionRow,
): Promise<RegistrySubmission> {
  const payload = JSON.parse(row.payload) as {
    route?: RegistrySubmission['route'];
    patch?: RegistrySubmission['patch'];
  };

  const verifiedAt = (row.decided_at ?? row.submitted_at).slice(0, 10);
  const verification = {
    verified_at: verifiedAt,
    verified_by: publicHandle(row.decided_by),
    method: (row.verification_method ?? 'maintainer-review') as VerificationMethod,
    note: verificationNote(row),
  };

  const base: RegistrySubmission = {
    id: row.id,
    kind: row.kind,
    status: 'verified',
    contributor: row.contributor_handle ?? 'anonymous',
    submitted_at: row.submitted_at.slice(0, 10),
    evidence_url: await evidenceUrlFor(env, db, row),
    verification,
  };
  if (row.kind === 'route-add') {
    base.route = payload.route;
  } else {
    base.patch = payload.patch;
  }
  if (row.notes !== null && row.notes.trim() !== '') base.notes = row.notes;
  return base;
}

/** Register the admin export route. */
export function registerExportRoutes(app: Hono<AppEnv>): void {
  app.get('/api/admin/community/export', async (c) => {
    await requireRole(c, 'admin');
    const db = requireDb(c.env);

    const approved = await listApprovedSubmissions(db);
    const submissions: RegistrySubmission[] = [];
    for (const row of approved) {
      submissions.push(await registryRowFor(c.env, db, row));
    }

    // The committed JSON Schema and this zod mirror must agree; refuse to hand
    // out a file the data build would reject.
    const parsed = registryFileSchema.safeParse({ submissions });
    if (!parsed.success) {
      console.error('community export failed registry validation', parsed.error.issues);
      throw new ApiError(
        500,
        'INTERNAL_ERROR',
        'Community export failed the registry schema validation',
      );
    }

    const yaml = stringify(parsed.data, { lineWidth: 0 });
    c.header('content-type', 'application/yaml; charset=utf-8');
    c.header('content-disposition', `attachment; filename="${EXPORT_FILENAME}"`);
    return c.body(`${EXPORT_HEADER}${yaml}`, 200);
  });
}
