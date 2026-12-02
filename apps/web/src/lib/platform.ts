/**
 * Browser client for the Cloudflare platform API: anonymous route submissions,
 * the manage-token status/withdraw/photo calls, and the Access-gated moderation
 * endpoints.
 *
 * It follows the same conventions as `lib/api.ts` — one base URL, an 8 s
 * timeout, and an {@link ApiError} the screens branch on — but it adds the
 * Worker's machine error code (`RATE_LIMITED`, `TOKEN_INVALID`, …) and its
 * `retryAfterSeconds`, because the platform screens need to say *why* a send
 * failed, not only that it failed.
 *
 * Everything here is browser-only in production (fetch, localStorage) but the
 * pure helpers are exported separately so they are unit-tested in Node.
 */
import { ApiError, type ApiErrorCode } from './api';
import {
  changedCorrectionFields,
  normaliseCommunityDraft,
  validateCommunityDraft,
  type CommunityDraft,
  type CommunityKind,
  type CommunityMode,
} from './community';

/** Same-origin `/api` in the deployed Worker; a BFF origin while developing. */
export const PLATFORM_API_BASE_URL: string =
  (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';

/** Fail fast on a mobile network; uploads get a longer budget per photo. */
export const API_TIMEOUT_MS = 8_000;
export const UPLOAD_TIMEOUT_MS = 45_000;

/** Cloudflare Turnstile site key; empty means "no widget in this build". */
export function turnstileSiteKey(): string {
  const configured = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;
  return configured?.trim() ?? '';
}

// ---------------------------------------------------------------------------
// Enumerations and DTOs
// ---------------------------------------------------------------------------

/** The two submission kinds the registry accepts. */
export const SUBMISSION_KINDS = ['route-add', 'route-correction'] as const;

/** A submission's database status. */
export const SUBMISSION_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'changes_requested',
  'withdrawn',
] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

/** The four verification methods a moderator can pick on approval. */
export const VERIFICATION_METHODS = [
  'field-observation',
  'official-notice',
  'second-source',
  'maintainer-review',
] as const;
export type VerificationMethod = (typeof VERIFICATION_METHODS)[number];

/** Developer API key tiers (published limits differ per tier). */
export const API_KEY_TIERS = ['developer', 'partner'] as const;
export type ApiKeyTier = (typeof API_KEY_TIERS)[number];

/** Access roles: `admin` may issue keys and export; `moderator` may decide. */
export type AdminRole = 'admin' | 'moderator';

/** Narrow an untrusted value to a submission status. */
export function isSubmissionStatus(value: unknown): value is SubmissionStatus {
  return SUBMISSION_STATUSES.includes(value as SubmissionStatus);
}

/** Narrow an untrusted value to a verification method. */
export function isVerificationMethod(value: unknown): value is VerificationMethod {
  return VERIFICATION_METHODS.includes(value as VerificationMethod);
}

/** The route row of a `route-add`, in the registry schema's spelling. */
export interface SubmissionRoute {
  code: string;
  name: string;
  mode: CommunityMode;
  endpoints: [string, string];
  via_roads: string[];
  stop_landmarks: string[];
  headway_peak_min: number | null;
  headway_offpeak_min: number | null;
  typical_length_km: number | null;
  operator: string | null;
}

/** The fields a `route-correction` changes; absent means "leave unchanged". */
export interface SubmissionPatchFields {
  name?: string;
  endpoints?: [string, string];
  via_roads?: string[];
  stop_landmarks?: string[];
  headway_peak_min?: number | null;
  headway_offpeak_min?: number | null;
  typical_length_km?: number | null;
  operator?: string | null;
}

/** A correction: the catalogue row it targets plus the changed fields. */
export interface SubmissionPatch {
  target: { code: string; mode: CommunityMode };
  fields: SubmissionPatchFields;
}

/** `POST /submissions` — the anonymous create body (Turnstile token included). */
export interface CreateSubmissionRequest {
  kind: CommunityKind;
  route?: SubmissionRoute;
  patch?: SubmissionPatch;
  evidence_url?: string;
  notes?: string;
  contributor?: string;
  contact_email?: string;
  /** Required in staging/production; omitted in local dev where no widget runs. */
  turnstileToken?: string;
  /** Hidden honeypot: a filled value means "bot", and the Worker rejects it. */
  website?: string;
}

/** `POST /submissions` 201 body. The manage token is shown exactly once. */
export interface CreateSubmissionResponse {
  id: string;
  manageToken: string;
  /** Server-built client link that opens this submission's status page. */
  statusPath: string;
}

/** `GET /submissions/:id?token=` — never exposes the payload to a rider. */
export interface SubmissionStatusResponse {
  id: string;
  status: SubmissionStatus;
  kind: CommunityKind;
  submittedAt: string;
  decidedAt?: string | null;
  decisionNote?: string | null;
}

/** One stored, sanitized evidence photo. */
export interface SubmissionPhoto {
  id: string;
  width: number;
  height: number;
  bytes: number;
  mime: string;
  position: number;
}

/** The rider-facing moderation status of the caller's own submission. */
export interface AdminIdentity {
  email: string;
  role: AdminRole;
}

/** One row of the moderation queue. */
export interface AdminQueueItem {
  id: string;
  kind: CommunityKind;
  status: SubmissionStatus;
  submittedAt: string;
  contributor: string | null;
  evidenceUrl: string | null;
  photoCount: number;
  code: string | null;
  mode: CommunityMode | null;
  name: string | null;
}

/** One page of the moderation queue. */
export interface AdminQueuePage {
  items: AdminQueueItem[];
  nextCursor: string | null;
}

/** One audit-trail entry on a submission. */
export interface AdminEvent {
  action: string;
  actorEmail: string | null;
  actorRole: string | null;
  note: string | null;
  createdAt: string | null;
}

/** A moderation detail: the payload, its evidence photos and its audit trail. */
export interface AdminSubmissionDetail {
  id: string;
  kind: CommunityKind;
  status: SubmissionStatus;
  submittedAt: string;
  decidedAt: string | null;
  decisionNote: string | null;
  contributor: string | null;
  evidenceUrl: string | null;
  notes: string | null;
  /** Raw create body minus the Turnstile token, or null when absent. */
  payload: unknown;
  photos: SubmissionPhoto[];
  events: AdminEvent[];
}

/** The decision body: approve needs a method *and* a note; reject/request only a note. */
export interface DecisionRequest {
  action: 'approve' | 'reject' | 'request_changes';
  note: string;
  method?: VerificationMethod;
}

export type DecisionAction = DecisionRequest['action'];

/** `POST /admin/keys` — the plaintext key is returned once and never again. */
export interface CreatedApiKey {
  id: string;
  name: string;
  tier: ApiKeyTier;
  keyPrefix: string | null;
  /** Plaintext key, shown once. */
  key: string;
  createdAt: string | null;
}

/** The community registry export returned as YAML text. */
export interface CommunityExport {
  filename: string;
  yaml: string;
}

/** One persisted developer key as listed by `GET /admin/api-keys` (never the secret). */
export interface ApiKeySummary {
  id: string;
  name: string;
  keyPrefix: string | null;
  tier: ApiKeyTier;
  ownerEmail: string | null;
  createdAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

/** A photo selected in the browser and ready to upload. */
export interface UploadPhoto {
  blob: Blob;
  name: string;
  width?: number;
  height?: number;
}

/** One failed photo in a batch, attributed to its position. */
export interface PhotoUploadFailure {
  index: number;
  error: unknown;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** A request failure that carries the Worker's machine code and retry hint. */
export class PlatformApiError extends ApiError {
  /** `RATE_LIMITED`, `TOKEN_INVALID`, … when the server sent the error envelope. */
  readonly serverCode: string | undefined;
  /** Seconds to wait from a 429, when the server sent them. */
  readonly retryAfterSeconds: number | undefined;

  constructor(
    code: ApiErrorCode,
    message: string,
    options: {
      status?: number;
      serverCode?: string;
      retryAfterSeconds?: number;
      cause?: unknown;
    } = {},
  ) {
    super(code, message, options.status, options.cause);
    this.name = 'PlatformApiError';
    this.serverCode = options.serverCode;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

/** The documented error envelope. */
interface ErrorEnvelope {
  error?: { code?: unknown; message?: unknown; retryAfterSeconds?: unknown };
}

function positiveNumber(value: unknown): number | undefined {
  const number = typeof value === 'string' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) && number > 0 ? number : undefined;
}

/** Parse the `Retry-After` header (seconds or HTTP date) into seconds. */
export function parseRetryAfter(header: string | null, now: number = Date.now()): number | undefined {
  if (header === null) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds);
  const when = Date.parse(header);
  if (Number.isNaN(when)) return undefined;
  return Math.max(1, Math.ceil((when - now) / 1000));
}

/** Turn a non-2xx response into the documented error shape. */
async function errorFromResponse(response: Response): Promise<PlatformApiError> {
  let envelope: ErrorEnvelope = {};
  try {
    envelope = (await response.json()) as ErrorEnvelope;
  } catch {
    // A proxy or the Access login page may answer with HTML; fall back below.
  }
  const body = envelope.error;
  const serverCode = typeof body?.code === 'string' ? body.code : undefined;
  const message =
    typeof body?.message === 'string' && body.message.length > 0
      ? body.message
      : `API ${response.status}`;
  const retryAfterSeconds =
    positiveNumber(body?.retryAfterSeconds) ??
    parseRetryAfter(response.headers.get('Retry-After'));
  return new PlatformApiError('http', message, {
    status: response.status,
    serverCode,
    retryAfterSeconds,
  });
}

/** A malformed success body; the same code path as a broken network, for the UI. */
function badResponse(path: string): PlatformApiError {
  return new PlatformApiError('network', `Unexpected response from ${path}`, {
    serverCode: 'BAD_RESPONSE',
  });
}

/** The absolute URL for one API path. */
export function platformUrl(path: string): string {
  const base = PLATFORM_API_BASE_URL.replace(/\/+$/, '');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

interface RequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** One platform request with the shared timeout/abort/error rules. */
async function request<T>(
  path: string,
  init: RequestInit = {},
  options: RequestOptions = {},
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? API_TIMEOUT_MS);
  const forwardAbort = () => controller.abort();
  options.signal?.addEventListener('abort', forwardAbort, { once: true });

  try {
    let response: Response;
    try {
      response = await fetch(platformUrl(path), {
        ...init,
        signal: controller.signal,
        headers:
          init.body === undefined || init.body instanceof FormData
            ? init.headers
            : { 'Content-Type': 'application/json', ...init.headers },
      });
    } catch (error) {
      if (options.signal?.aborted === true) {
        throw new PlatformApiError('aborted', 'request cancelled', { cause: error });
      }
      if (controller.signal.aborted) {
        throw new PlatformApiError('timeout', 'request timed out', { cause: error });
      }
      throw new PlatformApiError('network', 'network error', { cause: error });
    }
    if (!response.ok) throw await errorFromResponse(response);
    if (response.status === 204) return undefined as T;
    try {
      return (await response.json()) as T;
    } catch (error) {
      throw new PlatformApiError('network', 'Unexpected response body', {
        serverCode: 'BAD_RESPONSE',
        cause: error,
      });
    }
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', forwardAbort);
  }
}

// ---------------------------------------------------------------------------
// Draft → create body
// ---------------------------------------------------------------------------

/**
 * Map a validated `/contribute` draft onto the platform create body.
 *
 * Pure and shared with the unit tests: the in-app submission and the GitHub/YAML
 * fallback are built from the same normalized draft, so a rider cannot submit
 * one thing in-app and another through the issue tracker.
 *
 * @throws RangeError when the draft has validation errors; callers validate
 *   first and only build the body for a clean draft.
 */
export function draftToSubmissionRequest(
  draft: CommunityDraft,
): Omit<CreateSubmissionRequest, 'turnstileToken' | 'website'> {
  const errors = validateCommunityDraft(draft);
  if (errors.length > 0) {
    throw new RangeError(
      `cannot build a submission from an invalid draft: ${errors
        .map((error) => `${error.field}:${error.code}`)
        .join(', ')}`,
    );
  }
  const value = normaliseCommunityDraft(draft);
  const base = {
    kind: value.kind,
    contributor: value.contributor,
    evidence_url: value.evidenceUrl,
    ...(value.notes.length > 0 ? { notes: value.notes } : {}),
  };

  if (value.kind === 'route-add') {
    const route: SubmissionRoute = {
      code: value.code,
      name: value.name,
      mode: value.mode,
      endpoints: [value.endpoints[0], value.endpoints[1]],
      via_roads: value.viaRoads,
      stop_landmarks: value.stopLandmarks,
      headway_peak_min: value.headwayPeakMin,
      headway_offpeak_min: value.headwayOffpeakMin,
      typical_length_km: value.typicalLengthKm,
      operator: value.operator,
    };
    return { ...base, route };
  }

  const changed = new Set(changedCorrectionFields(value));
  const fields: SubmissionPatchFields = {};
  if (changed.has('name')) fields.name = value.name;
  if (changed.has('endpoints')) fields.endpoints = [value.endpoints[0], value.endpoints[1]];
  if (changed.has('via_roads')) fields.via_roads = value.viaRoads;
  if (changed.has('stop_landmarks')) fields.stop_landmarks = value.stopLandmarks;
  if (changed.has('headway_peak_min')) fields.headway_peak_min = value.headwayPeakMin;
  if (changed.has('headway_offpeak_min')) fields.headway_offpeak_min = value.headwayOffpeakMin;
  if (changed.has('typical_length_km')) fields.typical_length_km = value.typicalLengthKm;
  if (changed.has('operator')) fields.operator = value.operator;
  return {
    ...base,
    patch: { target: { code: value.code, mode: value.mode }, fields },
  };
}

// ---------------------------------------------------------------------------
// Anonymous submission endpoints
// ---------------------------------------------------------------------------

/** `POST /submissions` — create an anonymous submission. 201 on success. */
export async function createSubmission(
  body: CreateSubmissionRequest,
  signal?: AbortSignal,
): Promise<CreateSubmissionResponse> {
  const raw = await request<unknown>(
    '/submissions',
    { method: 'POST', body: JSON.stringify(body) },
    { signal, timeoutMs: 15_000 },
  );
  const parsed = parseCreateSubmission(raw);
  if (parsed === null) throw badResponse('/submissions');
  return parsed;
}

/** Validate the create response so a broken Worker cannot produce a dead link. */
export function parseCreateSubmission(value: unknown): CreateSubmissionResponse | null {
  const row = asRecord(value);
  if (row === null) return null;
  const id = readString(row, 'id');
  const manageToken = readString(row, 'manageToken', 'manage_token');
  const statusPath = readString(row, 'statusPath', 'status_path');
  if (id === null || manageToken === null || statusPath === null) return null;
  return { id, manageToken, statusPath };
}

/** `GET /submissions/:id?token=` — the rider's own status read. */
export async function getSubmissionStatus(
  input: { id: string; token: string; signal?: AbortSignal },
): Promise<SubmissionStatusResponse> {
  const path = `/submissions/${encodeURIComponent(input.id)}?token=${encodeURIComponent(
    input.token,
  )}`;
  const raw = await request<unknown>(path, {}, { signal: input.signal });
  const parsed = parseSubmissionStatus(raw);
  if (parsed === null) throw badResponse('/submissions/:id');
  return parsed;
}

/** Validate/simplify the status response; unknown fields are never trusted. */
export function parseSubmissionStatus(value: unknown): SubmissionStatusResponse | null {
  const row = asRecord(value);
  if (row === null) return null;
  const id = readString(row, 'id');
  const status = row.status;
  const kind = readString(row, 'kind');
  const submittedAt = readString(row, 'submittedAt', 'submitted_at');
  if (id === null || !isSubmissionStatus(status) || submittedAt === null) return null;
  if (kind !== 'route-add' && kind !== 'route-correction') return null;
  return {
    id,
    status,
    kind,
    submittedAt,
    decidedAt: readString(row, 'decidedAt', 'decided_at'),
    decisionNote: readString(row, 'decisionNote', 'decision_note'),
  };
}

/** `POST /submissions/:id/withdraw?token=` — closes a still-pending submission. */
export async function withdrawSubmission(input: {
  id: string;
  token: string;
  signal?: AbortSignal;
}): Promise<{ status: 'withdrawn' }> {
  const path = `/submissions/${encodeURIComponent(input.id)}/withdraw?token=${encodeURIComponent(
    input.token,
  )}`;
  const raw = await request<unknown>(path, { method: 'POST' }, { signal: input.signal });
  const row = asRecord(raw);
  const status = row?.status;
  if (status !== 'withdrawn') throw badResponse('/submissions/:id/withdraw');
  return { status: 'withdrawn' };
}

/**
 * A 400/415 photo rejection affects that file only; auth/quota/closure failures
 * abort the rest of the batch because retrying cannot help.
 */
function isPerFilePhotoFailure(error: unknown): boolean {
  return (
    error instanceof PlatformApiError &&
    error.code === 'http' &&
    (error.serverCode === 'UPLOAD_INVALID' || error.serverCode === 'UNSUPPORTED_MEDIA')
  );
}

/**
 * `POST /submissions/:id/photos` — the sanitized evidence upload.
 *
 * One photo per request, because the Worker's uploads are all-or-nothing per
 * request and that is the only way to attribute a failure to a file. A rejected
 * file (400/415) is reported through `onError` and the remaining photos still
 * upload; a credential/quota/closed failure aborts the batch and rejects. The
 * manage token travels as a bearer token so it never appears in a proxy log.
 */
export async function uploadSubmissionPhotos(
  input: {
    id: string;
    token: string;
    photos: readonly UploadPhoto[];
    onProgress?: (progress: { uploaded: number; total: number }) => void;
    /** Called once per rejected file; the batch continues for 400/415. */
    onError?: (failure: PhotoUploadFailure) => void;
    signal?: AbortSignal;
  },
): Promise<SubmissionPhoto[]> {
  const uploaded: SubmissionPhoto[] = [];
  const total = input.photos.length;
  for (let index = 0; index < total; index += 1) {
    const photo = input.photos[index];
    if (photo === undefined) continue;
    const form = new FormData();
    form.append('photos', photo.blob, photo.name);
    try {
      const raw = await request<unknown>(
        `/submissions/${encodeURIComponent(input.id)}/photos`,
        {
          method: 'POST',
          body: form,
          headers: { Authorization: `Bearer ${input.token}` },
        },
        { signal: input.signal, timeoutMs: UPLOAD_TIMEOUT_MS },
      );
      uploaded.push(...parsePhotos(raw));
    } catch (error) {
      input.onError?.({ index, error });
      if (!isPerFilePhotoFailure(error)) throw error;
    }
    input.onProgress?.({ uploaded: uploaded.length, total });
  }
  return uploaded;
}

/** Read a `{ photos: [...] }` (or bare array) response. */
export function parsePhotos(value: unknown): SubmissionPhoto[] {
  const row = asRecord(value);
  const list = Array.isArray(value) ? value : row === null ? [] : (row.photos ?? row.items);
  if (!Array.isArray(list)) return [];
  const photos: SubmissionPhoto[] = [];
  for (const entry of list) {
    const photo = asRecord(entry);
    if (photo === null) continue;
    const id = readString(photo, 'id');
    if (id === null) continue;
    photos.push({
      id,
      width: readNumber(photo, 'width') ?? 0,
      height: readNumber(photo, 'height') ?? 0,
      bytes: readNumber(photo, 'bytes') ?? 0,
      mime: readString(photo, 'mime') ?? 'image/jpeg',
      position: readNumber(photo, 'position') ?? photos.length,
    });
  }
  return photos;
}

/** A moderation photo URL; the browser sends the Access cookie automatically. */
export function adminPhotoUrl(photoId: string): string {
  return platformUrl(`/admin/photos/${encodeURIComponent(photoId)}`);
}

// ---------------------------------------------------------------------------
// Moderation endpoints
// ---------------------------------------------------------------------------

/** `GET /admin/me` — the signed-in moderator's email and role. */
export async function fetchAdminIdentity(signal?: AbortSignal): Promise<AdminIdentity> {
  const raw = await request<unknown>('/admin/me', {}, { signal });
  const identity = parseAdminIdentity(raw);
  if (identity === null) throw badResponse('/admin/me');
  return identity;
}

/** Validate the Access identity response. */
export function parseAdminIdentity(value: unknown): AdminIdentity | null {
  const row = asRecord(value);
  if (row === null) return null;
  const email = readString(row, 'email');
  const role = row.role;
  if (email === null || (role !== 'admin' && role !== 'moderator')) return null;
  return { email, role };
}

/** `GET /admin/queue?status=&cursor=&limit=` — newest first, cursor-paged. */
export async function fetchAdminQueue(
  query: {
    status?: SubmissionStatus;
    filter?: QueueFilter;
    cursor?: string | null;
    limit?: number;
    signal?: AbortSignal;
  } = {},
): Promise<AdminQueuePage> {
  const params = new URLSearchParams();
  const status =
    query.status ?? (query.filter === undefined ? 'pending' : statusForFilter(query.filter));
  if (status !== undefined) params.set('status', status);
  if (query.cursor !== null && query.cursor !== undefined) params.set('cursor', query.cursor);
  params.set('limit', String(query.limit ?? 20));
  const raw = await request<unknown>(`/admin/queue?${params.toString()}`, {}, {
    signal: query.signal,
  });
  return parseAdminQueue(raw);
}

/** Tolerant queue parser: the Worker may name the page `items` or `submissions`. */
export function parseAdminQueue(value: unknown): AdminQueuePage {
  const row = asRecord(value);
  const list = Array.isArray(value)
    ? value
    : row === null
      ? []
      : (row.items ?? row.submissions ?? row.queue);
  const items: AdminQueueItem[] = [];
  if (Array.isArray(list)) {
    for (const entry of list) {
      const item = parseAdminQueueItem(entry);
      if (item !== null) items.push(item);
    }
  }
  return {
    items,
    nextCursor:
      readString(row ?? {}, 'nextCursor', 'next_cursor', 'cursor') ??
      (typeof row?.nextCursor === 'string' ? row.nextCursor : null),
  };
}

function parseAdminQueueItem(value: unknown): AdminQueueItem | null {
  const row = asRecord(value);
  if (row === null) return null;
  const id = readString(row, 'id');
  if (id === null) return null;
  const kind = readString(row, 'kind');
  const status = isSubmissionStatus(row.status) ? row.status : 'pending';
  const payload = asRecord(row.payload);
  const route = payload === null ? null : asRecord(payload.route);
  const patch = payload === null ? null : asRecord(payload.patch);
  const target = patch === null ? null : asRecord(patch.target);
  const photos = row.photos;
  return {
    id,
    kind: kind === 'route-correction' ? 'route-correction' : 'route-add',
    status,
    submittedAt: readString(row, 'submittedAt', 'submitted_at') ?? '',
    contributor: readString(row, 'contributor', 'contributor_handle', 'contributorHandle'),
    evidenceUrl: readString(row, 'evidenceUrl', 'evidence_url'),
    photoCount:
      readNumber(row, 'photoCount', 'photo_count') ??
      (Array.isArray(photos) ? photos.length : 0),
    code:
      readString(row, 'routeCode', 'route_code', 'code') ??
      (route === null ? null : readString(route, 'code')) ??
      (target === null ? null : readString(target, 'code')),
    mode: asMode(
      readString(route ?? {}, 'mode') ?? readString(target ?? {}, 'mode') ?? readString(row, 'mode'),
    ),
    name: route === null ? null : readString(route, 'name'),
  };
}

/** `GET /admin/submissions/:id` — the full moderation detail. */
export async function fetchAdminSubmission(
  id: string,
  signal?: AbortSignal,
): Promise<AdminSubmissionDetail> {
  const raw = await request<unknown>(`/admin/submissions/${encodeURIComponent(id)}`, {}, { signal });
  const detail = parseAdminSubmission(raw);
  if (detail === null) throw badResponse('/admin/submissions/:id');
  return detail;
}

/** Tolerant detail parser; unknown extra fields are ignored, never rendered. */
export function parseAdminSubmission(value: unknown): AdminSubmissionDetail | null {
  const row = asRecord(value);
  if (row === null) return null;
  const id = readString(row, 'id');
  const kind = readString(row, 'kind');
  if (id === null || (kind !== 'route-add' && kind !== 'route-correction')) return null;
  const status = isSubmissionStatus(row.status) ? row.status : 'pending';
  const payload = row.payload;
  const photosRaw = row.photos;
  const eventsRaw = row.events ?? row.timeline;
  const events: AdminEvent[] = Array.isArray(eventsRaw)
    ? eventsRaw.flatMap((entry) => {
        const event = asRecord(entry);
        if (event === null) return [];
        const action = readString(event, 'action');
        if (action === null) return [];
        return [
          {
            action,
            actorEmail: readString(event, 'actorEmail', 'actor_email'),
            actorRole: readString(event, 'actorRole', 'actor_role'),
            note: readString(event, 'note'),
            createdAt: readString(event, 'createdAt', 'created_at'),
          },
        ];
      })
    : [];
  return {
    id,
    kind,
    status,
    submittedAt: readString(row, 'submittedAt', 'submitted_at') ?? '',
    decidedAt: readString(row, 'decidedAt', 'decided_at'),
    decisionNote: readString(row, 'decisionNote', 'decision_note'),
    contributor: readString(row, 'contributor', 'contributor_handle', 'contributorHandle'),
    evidenceUrl: readString(row, 'evidenceUrl', 'evidence_url'),
    notes: readString(row, 'notes'),
    payload: payload ?? null,
    photos: parsePhotos(photosRaw ?? []),
    events,
  };
}

/** `POST /admin/submissions/:id/decision` — approve, reject or request changes. */
export async function decideSubmission(
  input: { id: string; decision: DecisionRequest; signal?: AbortSignal },
): Promise<{ status: SubmissionStatus }> {
  const raw = await request<unknown>(
    `/admin/submissions/${encodeURIComponent(input.id)}/decision`,
    { method: 'POST', body: JSON.stringify(input.decision) },
    { signal: input.signal },
  );
  const row = asRecord(raw);
  const status = row?.status;
  if (isSubmissionStatus(status)) return { status };
  const fallback: Record<DecisionAction, SubmissionStatus> = {
    approve: 'approved',
    reject: 'rejected',
    request_changes: 'changes_requested',
  };
  return { status: fallback[input.decision.action] };
}

/** `POST /admin/api-keys` — mint a developer key; the plaintext is returned once. */
export async function createApiKey(
  input: { name: string; tier: ApiKeyTier; signal?: AbortSignal },
): Promise<CreatedApiKey> {
  const raw = await request<unknown>(
    '/admin/api-keys',
    { method: 'POST', body: JSON.stringify({ name: input.name, tier: input.tier }) },
    { signal: input.signal },
  );
  const key = parseCreatedApiKey(raw);
  if (key === null) throw badResponse('/admin/api-keys');
  return key;
}

/** Validate the created-key response (the Worker may name it `key` or `apiKey`). */
export function parseCreatedApiKey(value: unknown): CreatedApiKey | null {
  const row = asRecord(value);
  if (row === null) return null;
  const id = readString(row, 'id');
  const key = readString(row, 'key', 'apiKey', 'plaintextKey', 'token');
  const tier = row.tier;
  if (id === null || key === null) return null;
  return {
    id,
    name: readString(row, 'name') ?? 'developer',
    tier: tier === 'partner' ? 'partner' : 'developer',
    keyPrefix: readString(row, 'keyPrefix', 'key_prefix', 'prefix'),
    key,
    createdAt: readString(row, 'createdAt', 'created_at'),
  };
}

/** `POST /admin/api-keys/:id/revoke` — admin only. */
export async function revokeApiKey(
  id: string,
  signal?: AbortSignal,
): Promise<{ revokedAt: string | null }> {
  const raw = await request<unknown>(
    `/admin/api-keys/${encodeURIComponent(id)}/revoke`,
    { method: 'POST' },
    { signal },
  );
  const row = asRecord(raw);
  return { revokedAt: readString(row ?? {}, 'revokedAt', 'revoked_at') };
}

/** `GET /admin/api-keys` — every persisted key, never the plaintext secret. */
export async function fetchAdminKeys(signal?: AbortSignal): Promise<ApiKeySummary[]> {
  const raw = await request<unknown>('/admin/api-keys', {}, { signal });
  return parseAdminKeys(raw);
}

/** Tolerant list parser: the documented `{ keys: [...] }` or a bare array. */
export function parseAdminKeys(value: unknown): ApiKeySummary[] {
  const row = asRecord(value);
  const list = Array.isArray(value) ? value : row === null ? [] : (row.keys ?? row.items);
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry) => {
    const key = parseApiKeySummary(entry);
    return key === null ? [] : [key];
  });
}

/** Validate one listed key; a row without an id is ignored rather than rendered. */
export function parseApiKeySummary(value: unknown): ApiKeySummary | null {
  const row = asRecord(value);
  if (row === null) return null;
  const id = readString(row, 'id');
  if (id === null) return null;
  return {
    id,
    name: readString(row, 'name') ?? 'developer',
    keyPrefix: readString(row, 'keyPrefix', 'key_prefix', 'prefix'),
    tier: row.tier === 'partner' ? 'partner' : 'developer',
    ownerEmail: readString(row, 'ownerEmail', 'owner_email'),
    createdAt: readString(row, 'createdAt', 'created_at'),
    lastUsedAt: readString(row, 'lastUsedAt', 'last_used_at'),
    revokedAt: readString(row, 'revokedAt', 'revoked_at'),
  };
}

/** True while a listed key still authenticates requests. */
export function isKeyActive(key: ApiKeySummary): boolean {
  return key.revokedAt === null;
}

/** `GET /admin/community/export` — approved rows as registry YAML. */
export async function fetchCommunityExport(signal?: AbortSignal): Promise<CommunityExport> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  const forwardAbort = () => controller.abort();
  signal?.addEventListener('abort', forwardAbort, { once: true });
  try {
    let response: Response;
    try {
      response = await fetch(platformUrl('/admin/community/export'), {
        signal: controller.signal,
        headers: { Accept: 'text/yaml, text/plain' },
      });
    } catch (error) {
      if (signal?.aborted === true) {
        throw new PlatformApiError('aborted', 'request cancelled', { cause: error });
      }
      if (controller.signal.aborted) {
        throw new PlatformApiError('timeout', 'request timed out', { cause: error });
      }
      throw new PlatformApiError('network', 'network error', { cause: error });
    }
    if (!response.ok) throw await errorFromResponse(response);
    const yaml = await response.text();
    const disposition = response.headers.get('Content-Disposition') ?? '';
    const match = /filename="?([^";]+)"?/i.exec(disposition);
    return { filename: match?.[1]?.trim() ?? 'route-submissions.yaml', yaml };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}

// ---------------------------------------------------------------------------
// Status presentation and manage-link helpers
// ---------------------------------------------------------------------------

/** Status → copy key for the short label. */
export const STATUS_COPY_KEYS: Record<SubmissionStatus, string> = {
  pending: 'platform.status.pending',
  approved: 'platform.status.approved',
  rejected: 'platform.status.rejected',
  changes_requested: 'platform.status.changesRequested',
  withdrawn: 'platform.status.withdrawn',
};

/** Status → copy key for the explanatory sentence under the label. */
export const STATUS_DESCRIPTION_KEYS: Record<SubmissionStatus, string> = {
  pending: 'status.description.pending',
  approved: 'status.description.approved',
  rejected: 'status.description.rejected',
  changes_requested: 'status.description.changesRequested',
  withdrawn: 'status.description.withdrawn',
};

/** A semantic tone the badge maps to theme tokens (never colour alone). */
export type StatusTone = 'pending' | 'success' | 'danger' | 'warning' | 'neutral';

/** Map a status to the badge tone. */
export function statusTone(status: SubmissionStatus): StatusTone {
  switch (status) {
    case 'approved':
      return 'success';
    case 'rejected':
      return 'danger';
    case 'changes_requested':
      return 'warning';
    case 'withdrawn':
      return 'neutral';
    case 'pending':
      return 'pending';
  }
}

/** A rider may withdraw only while the submission is still undecided. */
export function canWithdraw(status: SubmissionStatus): boolean {
  return status === 'pending';
}

/** A decided submission no longer changes; the UI stops offering actions. */
export function isTerminalStatus(status: SubmissionStatus): boolean {
  return status === 'approved' || status === 'rejected' || status === 'withdrawn';
}

/** Status filters available on the moderation queue. */
export const QUEUE_FILTERS = [
  'pending',
  'changes_requested',
  'approved',
  'rejected',
  'withdrawn',
] as const;
export type QueueFilter = (typeof QUEUE_FILTERS)[number] | 'all';

/** The copy key for one queue filter chip. */
export const QUEUE_FILTER_COPY_KEYS: Record<QueueFilter, string> = {
  all: 'moderate.filter.all',
  pending: 'moderate.filter.pending',
  changes_requested: 'moderate.filter.changesRequested',
  approved: 'moderate.filter.approved',
  rejected: 'moderate.filter.rejected',
  withdrawn: 'moderate.filter.withdrawn',
};

/** The `status` query value for a filter; `undefined` means "any status". */
export function statusForFilter(filter: QueueFilter): SubmissionStatus | undefined {
  return filter === 'all' ? undefined : filter;
}

/** Approve is the only decision that must state *how* the evidence was checked. */
export function decisionRequiresMethod(action: DecisionAction): boolean {
  return action === 'approve';
}

/** Copy keys for the four verification methods. */
export const METHOD_COPY_KEYS: Record<VerificationMethod, string> = {
  'field-observation': 'moderate.method.fieldObservation',
  'official-notice': 'moderate.method.officialNotice',
  'second-source': 'moderate.method.secondSource',
  'maintainer-review': 'moderate.method.maintainerReview',
};

/** One labelled row of a submission payload, ready to render. */
export interface PayloadRow {
  /** Copy key for the field name. */
  labelKey: string;
  value: string;
}

/**
 * Flatten a create payload into labelled rows for the moderation detail.
 *
 * Pure so the mapping is unit-tested without a DOM; the screen only renders the
 * returned rows. Null/blank optional values are omitted rather than shown as
 * empty, because "not published" and "empty string" are different claims.
 */
export function describeSubmissionPayload(
  kind: CommunityKind,
  payload: unknown,
): PayloadRow[] {
  const rows: PayloadRow[] = [];
  const root = asRecord(payload);
  if (root === null) return rows;

  if (kind === 'route-add') {
    const route = asRecord(root.route) ?? root;
    pushText(rows, 'platform.field.code', route.code);
    pushText(rows, 'platform.field.name', route.name);
    pushText(rows, 'platform.field.mode', route.mode);
    pushText(rows, 'platform.field.endpoints', joinValues(route.endpoints));
    pushText(rows, 'platform.field.viaRoads', joinValues(route.via_roads));
    pushText(rows, 'platform.field.stopLandmarks', joinValues(route.stop_landmarks));
    pushText(rows, 'platform.field.headwayPeak', route.headway_peak_min);
    pushText(rows, 'platform.field.headwayOffpeak', route.headway_offpeak_min);
    pushText(rows, 'platform.field.length', route.typical_length_km);
    pushText(rows, 'platform.field.operator', route.operator);
    return rows;
  }

  const patch = asRecord(root.patch);
  const target = patch === null ? null : asRecord(patch.target);
  pushText(rows, 'platform.field.targetCode', target?.code);
  pushText(rows, 'platform.field.targetMode', target?.mode);
  const fields = patch === null ? null : asRecord(patch.fields);
  if (fields !== null) {
    const names: Record<string, string> = {
      name: 'platform.field.name',
      endpoints: 'platform.field.endpoints',
      via_roads: 'platform.field.viaRoads',
      stop_landmarks: 'platform.field.stopLandmarks',
      headway_peak_min: 'platform.field.headwayPeak',
      headway_offpeak_min: 'platform.field.headwayOffpeak',
      typical_length_km: 'platform.field.length',
      operator: 'platform.field.operator',
    };
    for (const [key, labelKey] of Object.entries(names)) {
      const value = fields[key];
      pushText(rows, labelKey, Array.isArray(value) ? joinValues(value) : value);
    }
  }
  return rows;
}

function pushText(rows: PayloadRow[], labelKey: string, value: unknown): void {
  if (value === null || value === undefined) return;
  const text = Array.isArray(value) ? joinValues(value) : String(value).trim();
  if (text.length === 0) return;
  rows.push({ labelKey, value: text });
}

function joinValues(value: unknown): string {
  return Array.isArray(value) ? value.filter((entry) => String(entry).trim().length > 0).join(', ') : '';
}

/** Copy key for a platform failure, so a screen never invents a sentence. */
export function platformErrorKey(error: unknown): string {
  if (error instanceof PlatformApiError) {
    switch (error.serverCode) {
      case 'RATE_LIMITED':
        return 'platform.error.rateLimited';
      case 'TURNSTILE_FAILED':
        return 'platform.error.botCheck';
      case 'TOKEN_INVALID':
      case 'NOT_FOUND':
        return 'platform.error.notFound';
      case 'UNAUTHORIZED':
        return 'platform.error.unauthorized';
      case 'FORBIDDEN':
        return 'platform.error.forbidden';
      case 'SUBMISSION_CLOSED':
        return 'platform.error.closed';
      case 'UPLOAD_INVALID':
      case 'UNSUPPORTED_MEDIA':
        return 'platform.error.upload';
      case 'INVALID_BODY':
        return 'platform.error.invalid';
      default:
        break;
    }
    if (error.code === 'timeout') return 'platform.error.timeout';
    if (error.code === 'network') return 'platform.error.offline';
    if (error.code === 'aborted') return 'platform.error.offline';
  }
  return 'platform.error.generic';
}

/** Seconds to show in a "try again in {seconds} s" line, when the server sent them. */
export function retryAfterFromError(error: unknown): number | undefined {
  return error instanceof PlatformApiError ? error.retryAfterSeconds : undefined;
}

/** One submission the rider created on this device, kept for the manage link. */
export interface StoredSubmission {
  id: string;
  manageToken: string;
  statusPath: string;
  createdAt: string;
}

/** At most this many recent submissions are remembered per device. */
export const MAX_STORED_SUBMISSIONS = 20;

/** Namespaced and versioned so a shape change cannot silently lie. */
export const SUBMISSION_STORAGE_KEY = 'biyahey.v4:submissions';

interface StoredSubmissionEnvelope {
  version: 1;
  submissions: StoredSubmission[];
}

function storage(): Storage | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

function toStoredSubmission(value: unknown): StoredSubmission | null {
  const row = asRecord(value);
  if (row === null) return null;
  const id = readString(row, 'id');
  const manageToken = readString(row, 'manageToken');
  const statusPath = readString(row, 'statusPath');
  const createdAt = readString(row, 'createdAt');
  if (id === null || manageToken === null || statusPath === null || createdAt === null) {
    return null;
  }
  return { id, manageToken, statusPath, createdAt };
}

/** Every remembered submission, newest first; junk is ignored. */
export function storedSubmissions(): StoredSubmission[] {
  try {
    const raw = storage()?.getItem(SUBMISSION_STORAGE_KEY);
    if (raw === null || raw === undefined) return [];
    const parsed = JSON.parse(raw) as unknown;
    const envelope = asRecord(parsed);
    if (envelope === null) return [];
    const list = envelope.submissions;
    // Tolerate the single-record shape a pre-release build may have stored.
    if (!Array.isArray(list)) {
      const single = toStoredSubmission(parsed);
      return single === null ? [] : [single];
    }
    return list
      .map(toStoredSubmission)
      .filter((row): row is StoredSubmission => row !== null)
      .slice(0, MAX_STORED_SUBMISSIONS);
  } catch {
    return [];
  }
}

/** The newest remembered submission, or one by id. */
export function storedSubmission(id?: string): StoredSubmission | null {
  const list = storedSubmissions();
  if (id === undefined) return list[0] ?? null;
  return list.find((record) => record.id === id) ?? null;
}

/**
 * Remember a submission keyed by its id.
 *
 * The stored token is what keeps the status page usable on the device that
 * submitted (the URL's `?token=` already does that for any device the link is
 * opened on). Re-submitting updates the same id instead of appending a copy.
 */
export function rememberSubmission(record: StoredSubmission): void {
  try {
    const envelope: StoredSubmissionEnvelope = {
      version: 1,
      submissions: [
        record,
        ...storedSubmissions().filter((entry) => entry.id !== record.id),
      ].slice(0, MAX_STORED_SUBMISSIONS),
    };
    storage()?.setItem(SUBMISSION_STORAGE_KEY, JSON.stringify(envelope));
  } catch {
    // A device that blocks storage can still follow the link it was shown.
  }
}

/** An absolute status link for copy/share, from the server path. */
export function statusUrl(statusPath: string, origin = ''): string {
  if (/^https?:\/\//i.test(statusPath)) return statusPath;
  const base = origin.replace(/\/+$/, '');
  const path = statusPath.startsWith('/') ? statusPath : `/${statusPath}`;
  return `${base}${path}`;
}

/** A local fallback link when a Worker predates the `statusPath` field. */
export function fallbackStatusPath(id: string, manageToken: string): string {
  return `/s/${encodeURIComponent(id)}?token=${encodeURIComponent(manageToken)}`;
}

/** The id/token pair a status page needs, resolved from the URL and storage. */
export interface SubmissionRef {
  id: string;
  /** Empty when the URL has no `token` and this device does not remember one. */
  token: string;
}

/**
 * Resolve `{ id, token }` for the status screen.
 *
 * The accepted link shape is `/<lang>/s/<id>?token=<manageToken>`: the id comes
 * from the path, the secret from the query. A link opened on the device that
 * submitted may omit the query — then the stored manage token for that id is
 * used — and a link with neither is handled as "incomplete" by the screen.
 */
export function resolveSubmissionRef(input: {
  id?: string;
  token?: string | null;
  stored?: readonly StoredSubmission[] | null;
}): SubmissionRef | null {
  const id = input.id?.trim() ?? '';
  if (id.length === 0) return null;
  const explicit = input.token?.trim() ?? '';
  if (explicit.length > 0) return { id, token: explicit };
  const stored = input.stored?.find((record) => record.id === id);
  return { id, token: stored?.manageToken ?? '' };
}

// ---------------------------------------------------------------------------
// Small untrusted-JSON readers
// ---------------------------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readString(row: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'string' && value.trim().length > 0) return value;
  }
  return null;
}

function readNumber(row: Record<string, unknown>, ...keys: string[]): number | null {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim().length > 0) {
      const number = Number(value);
      if (Number.isFinite(number)) return number;
    }
  }
  return null;
}

function asMode(value: string | null | undefined): CommunityMode | null {
  return value === 'jeepney' || value === 'uv-express' || value === 'bus' ? value : null;
}
