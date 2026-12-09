/**
 * Moderation API (`/api/admin/*`), Access-authenticated.
 *
 * Order of layering: every handler calls `requireRole` first (moderator unless
 * noted), then touches D1. Shapes are the ones the PWA's `/moderate` panel codes
 * against (camelCase, top-level objects):
 *
 *   GET  /api/admin/me                          { email, role }
 *   GET  /api/admin/queue                       { items, nextCursor }
 *   GET  /api/admin/submissions/:id             top-level submission detail
 *   POST /api/admin/submissions/:id/decision    { status }
 *   POST /api/admin/blocklist                   { id, kind, createdAt }
 *   GET  /api/admin/api-keys                    { keys }            (admin)
 *   POST /api/admin/api-keys                    { …, key }         (admin)
 *   POST /api/admin/api-keys/:id/revoke         { id, revokedAt }   (admin)
 *   GET  /api/admin/photos/:photoId             sanitized bytes
 *
 * Every decision appends to `moderation_events`; the submission row keeps the
 * current state so the queue stays cheap to query.
 */
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { nowIso, requireDb } from '../db/client.js';
import { base64UrlDecode, base64UrlEncode, hashApiKey, randomToken } from '../db/hash.js';
import { insertApiKey, listApiKeys, revokeApiKey } from '../db/api-keys.js';
import type { ApiKeyRow } from '../db/api-keys.js';
import {
  BLOCKLIST_KINDS,
  hashBlocklistValue,
  insertBlocklistEntry,
  insertModerationEvent,
  listModerationEvents,
} from '../db/moderation.js';
import { findPhotoById, listPhotosForSubmission, photoTotalsForSubmission } from '../db/photos.js';
import type { PhotoRow } from '../db/photos.js';
import {
  applySubmissionDecision,
  findSubmissionById,
  listQueuedSubmissions,
  type QueuedSubmission,
  type SubmissionRow,
} from '../db/submissions.js';
import {
  SUBMISSION_STATUSES,
  VERIFICATION_METHODS,
  type SubmissionStatus,
} from '../domain/submission.js';
import { readPhotoBytes } from '../media/store.js';
import { requireRole } from '../middleware/access.js';

const DEFAULT_QUEUE_LIMIT = 20;
const MAX_QUEUE_LIMIT = 50;

/** Encode a queue page boundary: the last row's (submitted_at, id). */
function encodeCursor(submittedAt: string, id: string): string {
  return base64UrlEncode(new TextEncoder().encode(JSON.stringify({ submittedAt, id })));
}

/** Decode a queue cursor, answering 400 for anything malformed. */
function decodeCursor(value: string): { submittedAt: string; id: string } {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(base64UrlDecode(value))) as unknown;
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as { submittedAt?: unknown }).submittedAt === 'string' &&
      typeof (parsed as { id?: unknown }).id === 'string'
    ) {
      return {
        submittedAt: (parsed as { submittedAt: string }).submittedAt,
        id: (parsed as { id: string }).id,
      };
    }
  } catch {
    // fall through to the documented 400
  }
  throw ApiError.invalidBody('Invalid queue cursor');
}

/** The kind-specific fields a queue row shows, derived from the stored payload. */
interface PayloadSummary {
  code: string | null;
  mode: string | null;
  name: string | null;
}

/** Safely read the route/patch fields out of a stored payload JSON string. */
export function payloadSummary(payloadJson: string): PayloadSummary {
  try {
    const payload = JSON.parse(payloadJson) as {
      route?: { code?: unknown; mode?: unknown; name?: unknown };
      patch?: { target?: { code?: unknown; mode?: unknown }; fields?: { name?: unknown } };
    };
    if (payload.route !== undefined) {
      return {
        code: typeof payload.route.code === 'string' ? payload.route.code : null,
        mode: typeof payload.route.mode === 'string' ? payload.route.mode : null,
        name: typeof payload.route.name === 'string' ? payload.route.name : null,
      };
    }
    const target = payload.patch?.target;
    const fields = payload.patch?.fields;
    return {
      code: typeof target?.code === 'string' ? target.code : null,
      mode: typeof target?.mode === 'string' ? target.mode : null,
      name: typeof fields?.name === 'string' ? fields.name : null,
    };
  } catch {
    return { code: null, mode: null, name: null };
  }
}

/** Parse the stored payload for the detail view; an empty object when malformed. */
function parsedPayload(row: SubmissionRow): Record<string, unknown> {
  try {
    const parsed = JSON.parse(row.payload) as unknown;
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

/** The queue item shape the PWA expects. */
interface QueueItem {
  id: string;
  kind: string;
  status: string;
  submittedAt: string;
  contributor: string | null;
  evidenceUrl: string | null;
  photoCount: number;
  code: string | null;
  mode: string | null;
  name: string | null;
}

function queueItem(row: QueuedSubmission): QueueItem {
  const summary = payloadSummary(row.payload);
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    submittedAt: row.submitted_at,
    contributor: row.contributor_handle,
    evidenceUrl: row.evidence_url,
    photoCount: row.photo_count,
    code: summary.code,
    mode: summary.mode,
    name: summary.name,
  };
}

/** The photo metadata shape shared by the detail view and the upload response. */
interface PhotoView {
  id: string;
  width: number;
  height: number;
  bytes: number;
  mime: string;
  position: number;
}

function photoView(photo: PhotoRow): PhotoView {
  return {
    id: photo.id,
    width: photo.width,
    height: photo.height,
    bytes: photo.bytes,
    mime: photo.mime,
    position: photo.position,
  };
}

/** The decision request body. */
const decisionSchema = z
  .object({
    action: z.enum(['approve', 'reject', 'request_changes']),
    note: z.string().trim().max(1000).optional(),
    method: z.enum(VERIFICATION_METHODS).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.action !== 'approve') return;
    if (value.method === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['method'],
        message: 'method is required when approving',
      });
    }
    if (value.note === undefined || value.note.trim().length < 10) {
      ctx.addIssue({
        code: 'custom',
        path: ['note'],
        message: 'a note of at least 10 characters is required when approving',
      });
    }
  });

/** The blocklist request body. */
const blocklistSchema = z.object({
  kind: z.enum(BLOCKLIST_KINDS),
  value: z.string().trim().min(1).max(320),
  reason: z.string().trim().max(500).optional(),
});

/** The API-key issuance request body. */
const apiKeySchema = z.object({
  name: z.string().trim().min(1).max(80),
  tier: z.enum(['developer', 'partner']).default('developer'),
  ownerEmail: z.email().optional(),
});

/** Read and validate a JSON body. */
async function readJson<T>(c: Context<AppEnv>, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw ApiError.invalidBody('Request body must be valid JSON');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const path = first !== undefined && first.path.length > 0 ? first.path.join('.') : 'body';
    throw ApiError.invalidBody(`${path}: ${first?.message ?? 'is invalid'}`);
  }
  return parsed.data;
}

/** Map a stored key row to the dashboard's camelCase shape (never the hash). */
function apiKeyView(row: ApiKeyRow) {
  return {
    id: row.id,
    name: row.name,
    keyPrefix: row.key_prefix,
    tier: row.tier,
    ownerEmail: row.owner_email,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
  };
}

/** The submission detail shape the PWA's moderation panel expects. */
function detailView(
  row: SubmissionRow,
  photos: PhotoRow[],
  events: Awaited<ReturnType<typeof listModerationEvents>>,
) {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    submittedAt: row.submitted_at,
    decidedAt: row.decided_at,
    decisionNote: row.decision_note,
    contributor: row.contributor_handle,
    evidenceUrl: row.evidence_url,
    notes: row.notes,
    payload: parsedPayload(row),
    photos: photos.map(photoView),
    events: events.map((event) => ({
      action: event.action,
      actorEmail: event.actor_email,
      actorRole: event.actor_role,
      note: event.note,
      createdAt: event.created_at,
    })),
  };
}

/** The decision status for each action. */
const DECISION_STATUS: Record<'approve' | 'reject' | 'request_changes', SubmissionStatus> = {
  approve: 'approved',
  reject: 'rejected',
  request_changes: 'changes_requested',
};

/** Statuses a moderator may still decide. */
const DECIDABLE_STATUSES = new Set<SubmissionStatus>(['pending', 'changes_requested']);

/** Register the moderation routes. */
export function registerAdminRoutes(app: Hono<AppEnv>): void {
  const db = (c: Context<AppEnv>) => requireDb(c.env);

  app.get('/api/admin/me', async (c) => {
    const identity = await requireRole(c, 'moderator');
    return c.json({ email: identity.email, role: identity.role });
  });

  app.get('/api/admin/queue', async (c) => {
    await requireRole(c, 'moderator');
    const database = db(c);

    const statusParam = c.req.query('status') ?? 'pending';
    if (!(SUBMISSION_STATUSES as readonly string[]).includes(statusParam)) {
      throw ApiError.invalidBody('status is not a known submission status');
    }
    const status = statusParam as SubmissionStatus;

    const limitRaw = c.req.query('limit');
    const limit = limitRaw === undefined ? DEFAULT_QUEUE_LIMIT : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_QUEUE_LIMIT) {
      throw ApiError.invalidBody(`limit must be an integer between 1 and ${MAX_QUEUE_LIMIT}`);
    }

    const cursorParam = c.req.query('cursor');
    const before = cursorParam === undefined || cursorParam === '' ? undefined : decodeCursor(cursorParam);

    // One extra row tells us whether another page exists without a COUNT query.
    const rows = await listQueuedSubmissions(database, { status, limit: limit + 1, before });
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const nextCursor =
      rows.length > limit && last !== undefined ? encodeCursor(last.submitted_at, last.id) : null;

    return c.json({ items: page.map(queueItem), nextCursor });
  });

  app.get('/api/admin/submissions/:id', async (c) => {
    await requireRole(c, 'moderator');
    const database = db(c);
    const row = await findSubmissionById(database, c.req.param('id'));
    if (row === null) throw ApiError.notFound('Submission not found');
    const photos = await listPhotosForSubmission(database, row.id);
    const events = await listModerationEvents(database, row.id);
    return c.json(detailView(row, photos, events));
  });

  app.post('/api/admin/submissions/:id/decision', async (c) => {
    const identity = await requireRole(c, 'moderator');
    const database = db(c);
    const input = await readJson(c, decisionSchema);

    const row = await findSubmissionById(database, c.req.param('id'));
    if (row === null) throw ApiError.notFound('Submission not found');
    if (!DECIDABLE_STATUSES.has(row.status)) {
      throw ApiError.conflict('This submission has already been decided');
    }

    const status = DECISION_STATUS[input.action];
    const note = input.note !== undefined && input.note.trim() !== '' ? input.note.trim() : null;

    if (input.action === 'approve') {
      // The registry row requires evidence; a route with neither a URL nor a
      // photo could not be exported, so it cannot be approved.
      const photos = await photoTotalsForSubmission(database, row.id);
      if (row.evidence_url === null && photos.count === 0) {
        throw ApiError.invalidBody('Approving requires an evidence URL or at least one photo');
      }
    }

    const decidedAt = nowIso();
    const method = input.action === 'approve' ? (input.method ?? null) : null;
    await applySubmissionDecision(database, {
      id: row.id,
      status,
      decidedAt,
      decidedBy: identity.email,
      decisionNote: note,
      verificationMethod: method,
    });
    await insertModerationEvent(database, {
      id: `evt-${crypto.randomUUID()}`,
      submissionId: row.id,
      actorEmail: identity.email,
      actorRole: identity.role,
      action: status,
      note,
      createdAt: decidedAt,
    });

    return c.json({ status });
  });

  app.post('/api/admin/blocklist', async (c) => {
    const identity = await requireRole(c, 'moderator');
    const database = db(c);
    const input = await readJson(c, blocklistSchema);
    const createdAt = nowIso();
    const id = `blk-${crypto.randomUUID()}`;

    // Only the peppered hash is stored; the raw IP/email/device value never is.
    const valueHash = await hashBlocklistValue(c.env, input.kind, input.value);
    await insertBlocklistEntry(database, {
      id,
      kind: input.kind,
      valueHash,
      reason: input.reason ?? null,
      createdBy: identity.email,
      createdAt,
      expiresAt: null,
    });

    return c.json({ id, kind: input.kind, createdAt }, 201);
  });

  app.get('/api/admin/api-keys', async (c) => {
    await requireRole(c, 'admin');
    const keys = await listApiKeys(db(c));
    return c.json({ keys: keys.map(apiKeyView) });
  });

  app.post('/api/admin/api-keys', async (c) => {
    const identity = await requireRole(c, 'admin');
    const database = db(c);
    const input = await readJson(c, apiKeySchema);

    // `bk_live_` prefix is what the developer API looks for; only the hash is
    // stored, and the plaintext key is returned exactly once here.
    const key = `bk_live_${randomToken(24)}`;
    const createdAt = nowIso();
    const id = `key-${crypto.randomUUID()}`;
    await insertApiKey(database, {
      id,
      name: input.name,
      keyHash: await hashApiKey(c.env, key),
      keyPrefix: key.slice(0, 16),
      tier: input.tier,
      scopes: 'read',
      ownerEmail: input.ownerEmail ?? identity.email,
      createdAt,
    });

    return c.json(
      {
        id,
        name: input.name,
        tier: input.tier,
        keyPrefix: key.slice(0, 16),
        key,
        createdAt,
      },
      201,
    );
  });

  app.post('/api/admin/api-keys/:id/revoke', async (c) => {
    await requireRole(c, 'admin');
    const database = db(c);
    const revokedAt = nowIso();
    const row = await revokeApiKey(database, c.req.param('id'), revokedAt);
    if (row === null) throw ApiError.notFound('API key not found');
    return c.json({ id: row.id, revokedAt: row.revoked_at });
  });

  app.get('/api/admin/photos/:photoId', async (c) => {
    await requireRole(c, 'moderator');
    const database = db(c);
    const found = await findPhotoById(database, c.req.param('photoId'));
    if (found === null) throw ApiError.notFound('Photo not found');
    const object = await readPhotoBytes(c.env, found);
    if (object === null) throw ApiError.notFound('Photo not found');

    // Pending evidence: served to moderators only, never cached by shared caches.
    return new Response(object.body, {
      status: 200,
      headers: {
        'content-type': found.mime,
        'content-length': String(found.bytes),
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'",
        'cache-control': 'private, no-store',
      },
    });
  });
}

/** Exposed so tests can compute the same cursor format. */
export { encodeCursor, decodeCursor };
