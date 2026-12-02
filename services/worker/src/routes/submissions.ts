/**
 * Anonymous submission routes.
 *
 *   POST /api/submissions                    create (Turnstile + quotas + dedupe)
 *   GET  /api/submissions/:id?token=…        status, manage token required
 *   POST /api/submissions/:id/withdraw       withdraw, manage token required
 *
 * The rider has no account: the manage token returned by the create call is the
 * entire credential, so it is shown exactly once and only its SHA-256 hash is
 * stored. Reads and writes with a wrong token answer `401 TOKEN_INVALID`; a row
 * the caller cannot authenticate is never disclosed (the id is checked after the
 * rate limit, the token before any content is returned).
 */
import type { Context, Hono } from 'hono';
import type { AppEnv } from '../env.js';
import {
  duplicateKeyParts,
  duplicateKeyString,
  describeValidationError,
  submissionCreateSchema,
  submissionPayloadContent,
  type SubmissionCreateInput,
  type SubmissionKind,
  type SubmissionStatus,
} from '../domain/submission.js';
import { ApiError } from '../errors.js';
import { nowIso, requireDb } from '../db/client.js';
import { randomToken, sha256Hex, timingSafeEqual } from '../db/hash.js';
import { findRecentDuplicate, findSubmissionById, insertSubmission, markSubmissionWithdrawn, type SubmissionRow } from '../db/submissions.js';
import { hashBlocklistValue, insertModerationEvent, isBlocklisted } from '../db/moderation.js';
import { clientIp, ensureRequestContext, requestContext } from '../middleware/request-context.js';
import { enforceRateLimits, STATUS_LOOKUP_LIMITS, SUBMISSION_CREATE_LIMITS } from '../middleware/rate-limit.js';
import { verifyTurnstile } from '../middleware/turnstile.js';

/** A duplicate report is rejected for 24 hours after the first one. */
const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The body returned by the status lookup (never the payload). */
interface SubmissionStatusBody {
  id: string;
  status: SubmissionStatus;
  kind: SubmissionKind;
  submittedAt: string;
  decidedAt?: string;
  decisionNote?: string;
}

/** The status page path the rider should bookmark, carrying the manage token.
 *
 * The PWA routes `/s/:id` (and the localized `/en/s/:id`, `/tl/s/:id` aliases),
 * so the path is language-less; any other language segment would fall through
 * the SPA wildcard. */
function statusPathFor(id: string, manageToken: string): string {
  return `/s/${id}?token=${encodeURIComponent(manageToken)}`;
}

/** `sub-YYYYMMDD-<random>`; stable, URL-safe, matches the registry schema pattern. */
function newSubmissionId(now: Date): string {
  const stamp = now.toISOString().slice(0, 10).replace(/-/g, '');
  const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  return `sub-${stamp}-${suffix}`;
}

/** Read a required JSON body, answering the documented envelope when it is not JSON. */
async function readJsonBody(c: Context<AppEnv>): Promise<unknown> {
  const raw = await c.req.text();
  if (raw.trim() === '') throw ApiError.invalidBody('A JSON request body is required');
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw ApiError.invalidBody('Request body must be valid JSON');
  }
}

/** Read an optional JSON object body (withdraw accepts an empty body + query token). */
async function readOptionalBody(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  try {
    const raw = await c.req.text();
    if (raw.trim() === '') return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

/** The `Authorization: Bearer <manageToken>` form. */
function bearerToken(c: Context<AppEnv>): string | undefined {
  const header = c.req.header('authorization');
  if (header === undefined) return undefined;
  const match = /^bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim();
}

/**
 * The manage token for this request, in precedence order: query, bearer header,
 * JSON body. Photo upload (task 5) uses the same precedence.
 */
function manageToken(c: Context<AppEnv>, body: Record<string, unknown>): string | undefined {
  const query = c.req.query('token');
  if (query !== undefined && query !== '') return query;
  const bearer = bearerToken(c);
  if (bearer !== undefined && bearer !== '') return bearer;
  const bodyToken = body.token;
  return typeof bodyToken === 'string' && bodyToken !== '' ? bodyToken : undefined;
}

/** Constant-time check of the manage token against the stored hash. */
async function authorizeManageToken(row: SubmissionRow, token: string | undefined): Promise<void> {
  if (token === undefined) {
    throw new ApiError(401, 'TOKEN_INVALID', 'A manage token is required');
  }
  const candidate = await sha256Hex(token);
  if (!timingSafeEqual(candidate, row.token_hash)) {
    throw new ApiError(401, 'TOKEN_INVALID', 'Invalid manage token');
  }
}

/** Project a row into the status body; never includes payload, photos or PII. */
function statusBody(row: SubmissionRow): SubmissionStatusBody {
  const body: SubmissionStatusBody = {
    id: row.id,
    status: row.status,
    kind: row.kind,
    submittedAt: row.submitted_at,
  };
  if (row.decided_at !== null) body.decidedAt = row.decided_at;
  if (row.decision_note !== null) body.decisionNote = row.decision_note;
  return body;
}

/** Parse and validate the create body; zod issues become one INVALID_BODY message. */
function parseCreateBody(raw: unknown): SubmissionCreateInput {
  const parsed = submissionCreateSchema.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.invalidBody(describeValidationError(parsed.error));
  }
  return parsed.data;
}

/** Append one audit event for a contributor action. */
async function recordContributorEvent(
  db: D1Database,
  submissionId: string,
  action: string,
  createdAt: string,
): Promise<void> {
  await insertModerationEvent(db, {
    id: `evt-${crypto.randomUUID()}`,
    submissionId,
    actorEmail: 'anonymous-contributor',
    actorRole: 'contributor',
    action,
    note: null,
    createdAt,
  });
}

/** Register the submission routes and their request-context middleware. */
export function registerSubmissionRoutes(app: Hono<AppEnv>): void {
  app.use('/api/submissions', requestContext);
  app.use('/api/submissions/*', requestContext);

  app.post('/api/submissions', async (c) => {
    const input = parseCreateBody(await readJsonBody(c));

    // Honeypot: a real browser never fills `website`. A naive bot does, and a
    // 400 is cheaper than a Turnstile call and a D1 row.
    if (input.website !== undefined && input.website.trim() !== '') {
      throw ApiError.invalidBody('The website field must stay empty');
    }

    const { ipHash } = await ensureRequestContext(c);
    const db = requireDb(c.env);
    const now = new Date();
    const nowTimestamp = nowIso(now);

    // Blocklist: an IP matches its submission hash exactly; an email match uses
    // the same peppered hash the blocklist row was written with.
    if (await isBlocklisted(db, 'ip', ipHash, nowTimestamp)) {
      throw ApiError.forbidden('This client is blocked from submitting');
    }
    if (input.contact_email !== undefined) {
      const emailHash = await hashBlocklistValue(c.env, 'email', input.contact_email);
      if (await isBlocklisted(db, 'email', emailHash, nowTimestamp)) {
        throw ApiError.forbidden('This contact email is blocked from submitting');
      }
    }

    await verifyTurnstile(c.env, input.turnstileToken, clientIp(c));
    await enforceRateLimits(c, SUBMISSION_CREATE_LIMITS, ipHash);

    const dupKey = await sha256Hex(duplicateKeyString(duplicateKeyParts(input)));
    const duplicate = await findRecentDuplicate(db, {
      dupKey,
      ipHash,
      sinceIso: new Date(now.getTime() - DUPLICATE_WINDOW_MS).toISOString(),
    });
    if (duplicate !== null) {
      const submittedAt = Date.parse(duplicate.submitted_at);
      const retryAfterSeconds = Number.isFinite(submittedAt)
        ? Math.max(60, Math.ceil((submittedAt + DUPLICATE_WINDOW_MS - now.getTime()) / 1000))
        : Math.ceil(DUPLICATE_WINDOW_MS / 1000);
      throw ApiError.rateLimited(
        retryAfterSeconds,
        `Duplicate of submission ${duplicate.id}; manage that one or wait for the 24-hour window`,
      );
    }

    // The token is shown once. Anything stored is a hash, and a username cannot
    // be brute-forced from the row because 32 random bytes are not guessable.
    const manageToken = randomToken();
    const tokenHash = await sha256Hex(manageToken);
    const id = newSubmissionId(now);

    await insertSubmission(db, {
      id,
      tokenHash,
      kind: input.kind,
      payload: JSON.stringify(submissionPayloadContent(input)),
      evidenceUrl: input.evidence_url ?? null,
      notes: input.notes ?? null,
      contactEmail: input.contact_email ?? null,
      contributorHandle: input.contributor ?? null,
      ipHash,
      dupKey,
      submittedAt: nowTimestamp,
    });
    await recordContributorEvent(db, id, 'submitted', nowTimestamp);

    return c.json({ id, manageToken, statusPath: statusPathFor(id, manageToken) }, 201);
  });

  app.get('/api/submissions/:id', async (c) => {
    const { ipHash } = await ensureRequestContext(c);
    const db = requireDb(c.env);
    await enforceRateLimits(c, STATUS_LOOKUP_LIMITS, ipHash);

    const row = await findSubmissionById(db, c.req.param('id'));
    if (row === null) throw ApiError.notFound('Submission not found');
    await authorizeManageToken(row, manageToken(c, {}));

    return c.json(statusBody(row));
  });

  app.post('/api/submissions/:id/withdraw', async (c) => {
    const body = await readOptionalBody(c);
    const db = requireDb(c.env);
    const row = await findSubmissionById(db, c.req.param('id'));
    if (row === null) throw ApiError.notFound('Submission not found');
    await authorizeManageToken(row, manageToken(c, body));

    if (row.status === 'withdrawn') return c.json({ status: 'withdrawn' });
    if (row.status !== 'pending') {
      throw ApiError.conflict('This submission has already been decided and cannot be withdrawn');
    }

    await markSubmissionWithdrawn(db, row.id);
    await recordContributorEvent(db, row.id, 'withdrawn', nowIso());
    return c.json({ status: 'withdrawn' });
  });
}
