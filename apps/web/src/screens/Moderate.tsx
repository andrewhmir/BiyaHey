/**
 * `/moderate` — the Access-gated moderation console.
 *
 * Cloudflare Access authenticates the moderator before the app loads; the
 * Worker verifies the Access JWT and maps the email to a role. This screen
 * shows the queue, the submission detail (payload, evidence photos, audit
 * trail), the decision form (approve needs a verification method and a note),
 * the approved-rows YAML export, and — for admins — developer API key issuance.
 *
 * Panel detent: `full`.
 */
import { ArrowLeft, Check, Copy, Download, ExternalLink, KeyRound, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Footer } from '../components/Footer';
import { usePanelDetent } from '../components/Panel';
import { StatusBadge } from '../components/platform/StatusBadge';
import { useScrollTopOnMount } from '../components/trip/useScrollTop';
import {
  CARD_CLASS,
  INPUT_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
} from '../components/contribute/fields';
import { useCopy } from '../i18n';
import { formatLongDate } from '../lib/format';
import {
  API_KEY_TIERS,
  METHOD_COPY_KEYS,
  QUEUE_FILTERS,
  QUEUE_FILTER_COPY_KEYS,
  STATUS_COPY_KEYS,
  VERIFICATION_METHODS,
  adminPhotoUrl,
  createApiKey,
  decideSubmission,
  decisionRequiresMethod,
  describeSubmissionPayload,
  fetchAdminIdentity,
  fetchAdminKeys,
  fetchAdminQueue,
  fetchAdminSubmission,
  fetchCommunityExport,
  isKeyActive,
  platformErrorKey,
  retryAfterFromError,
  revokeApiKey,
  type AdminIdentity,
  type AdminQueueItem,
  type AdminRole,
  type AdminSubmissionDetail,
  type ApiKeySummary,
  type ApiKeyTier,
  type CreatedApiKey,
  type DecisionAction,
  type QueueFilter,
  type SubmissionStatus,
  type VerificationMethod,
} from '../lib/platform';

const MAX_NOTE = 2000;
const MIN_APPROVE_NOTE = 10;

/** Localised text for a platform failure, with its retry hint. */
function errorMessage(t: ReturnType<typeof useCopy>['t'], error: unknown): string {
  return t(platformErrorKey(error), { seconds: retryAfterFromError(error) ?? 60 });
}

/** Human date or the raw value when the Worker's timestamp is unparseable. */
function dateLabel(value: string | null | undefined): string {
  if (value === null || value === undefined || value.length === 0) return '';
  return formatLongDate(value) ?? value;
}

/** The moderation queue and everything reachable from it. */
export function Moderate() {
  usePanelDetent('full');
  const { t } = useCopy();
  const scrollRef = useScrollTopOnMount('moderate');
  const [identity, setIdentity] = useState<AdminIdentity | null>(null);
  const [authError, setAuthError] = useState<unknown>(null);
  const [filter, setFilter] = useState<QueueFilter>('pending');
  const [items, setItems] = useState<AdminQueueItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [queueError, setQueueError] = useState<unknown>(null);
  const [queueNonce, setQueueNonce] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    fetchAdminIdentity(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setIdentity(data);
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setAuthError(error);
      },
    );
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (identity === null) return;
    const controller = new AbortController();
    setLoading(true);
    setQueueError(null);
    fetchAdminQueue({ filter, signal: controller.signal, limit: 20 }).then(
      (page) => {
        if (controller.signal.aborted) return;
        setItems(page.items);
        setCursor(page.nextCursor);
        setLoading(false);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setQueueError(error);
        setLoading(false);
      },
    );
    return () => controller.abort();
  }, [identity, filter, queueNonce]);

  async function loadMore(): Promise<void> {
    if (cursor === null || loading) return;
    setLoading(true);
    try {
      const page = await fetchAdminQueue({ filter, cursor, limit: 20 });
      setItems((current) => [...current, ...page.items]);
      setCursor(page.nextCursor);
    } catch (error) {
      setQueueError(error);
    } finally {
      setLoading(false);
    }
  }

  if (authError !== null && identity === null) {
    return (
      <div ref={scrollRef} className="flex flex-col pb-6">
        <div className="px-5 pb-1 pt-4">
          <h1 className="text-2xl font-bold tracking-tight text-ink">{t('moderate.title')}</h1>
        </div>
        <div className="mt-3 px-5">
          <section className="rounded-lg border border-line bg-canvas px-4 py-4">
            <h2 className="text-base font-semibold text-ink">{t('moderate.error.title')}</h2>
            <p className="mt-1 text-sm leading-relaxed text-ink-soft">
              {errorMessage(t, authError)}
            </p>
            <a
              href="/moderate"
              className="mt-3 inline-flex min-h-12 items-center rounded-md bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-strong"
            >
              {t('moderate.refresh')}
            </a>
          </section>
        </div>
        <Footer />
      </div>
    );
  }

  return (
    <div ref={scrollRef} className="flex flex-col pb-6">
      <div className="px-5 pb-1 pt-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-brand">
          {t('moderate.eyebrow')}
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink">{t('moderate.title')}</h1>
        <p className="mt-1 text-sm leading-relaxed text-ink-soft">{t('moderate.intro')}</p>
        {identity !== null ? (
          <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-faint">
            <ShieldCheck aria-hidden="true" className="size-3.5" />
            {t('platform.signedInAs', {
              email: identity.email,
              role: t(identity.role === 'admin' ? 'platform.roleAdmin' : 'platform.roleModerator'),
            })}
          </p>
        ) : null}
      </div>

      <p role="status" aria-live="polite" className="min-h-5 px-5 text-sm text-ink-soft">
        {notice}
      </p>

      <div className="mt-2 flex flex-col gap-4 px-5">
        {identity === null ? (
          <div role="status" aria-busy="true" className="flex flex-col gap-2">
            <span className="sr-only">{t('moderate.loading')}</span>
            <div aria-hidden="true" className="h-14 animate-pulse rounded-lg bg-line" />
            <div aria-hidden="true" className="h-14 animate-pulse rounded-lg bg-line" />
          </div>
        ) : selectedId !== null ? (
          <DetailView
            id={selectedId}
            role={identity.role}
            onBack={() => setSelectedId(null)}
            onChanged={(status) => {
              setNotice(t('moderate.decision.done', { status: t(STATUS_COPY_KEYS[status]) }));
              setQueueNonce((value) => value + 1);
            }}
            onExportNotice={setNotice}
          />
        ) : (
          <>
            <section aria-labelledby="moderate-queue-heading">
              <h2 id="moderate-queue-heading" className="sr-only">
                {t('moderate.title')}
              </h2>
              <div
                role="group"
                aria-label={t('moderate.filterLabel')}
                className="flex flex-wrap gap-2"
              >
                {(['all', ...QUEUE_FILTERS] as QueueFilter[]).map((entry) => (
                  <button
                    key={entry}
                    type="button"
                    aria-pressed={filter === entry}
                    onClick={() => setFilter(entry)}
                    className={`min-h-12 rounded-md border px-3 text-sm font-semibold ${
                      filter === entry
                        ? 'border-brand bg-brand-tint text-brand'
                        : 'border-line-strong bg-white text-ink-soft hover:border-brand'
                    }`}
                  >
                    {t(QUEUE_FILTER_COPY_KEYS[entry])}
                  </button>
                ))}
              </div>

              {queueError !== null ? (
                <div role="alert" className="mt-3 rounded-lg border border-danger/40 bg-danger/5 px-3 py-2">
                  <p className="flex items-start gap-2 text-sm text-ink-soft">
                    <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />
                    {errorMessage(t, queueError)}
                  </p>
                  <button
                    type="button"
                    onClick={() => setQueueNonce((value) => value + 1)}
                    className={`${SECONDARY_BUTTON_CLASS} mt-2 w-full`}
                  >
                    {t('common.retry')}
                  </button>
                </div>
              ) : null}

              {loading && items.length === 0 ? (
                <div role="status" aria-busy="true" className="mt-3 flex flex-col gap-2">
                  <span className="sr-only">{t('moderate.loading')}</span>
                  <div aria-hidden="true" className="h-20 animate-pulse rounded-lg bg-line" />
                  <div aria-hidden="true" className="h-20 animate-pulse rounded-lg bg-line" />
                </div>
              ) : items.length === 0 && queueError === null ? (
                <p className="mt-3 rounded-lg border border-line bg-canvas px-4 py-4 text-sm text-ink-soft">
                  {t('moderate.empty')}
                </p>
              ) : (
                <ul className="mt-3 flex list-none flex-col gap-2">
                  {items.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(item.id)}
                        className="w-full rounded-lg border border-line bg-white px-4 py-3 text-left hover:border-brand focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                      >
                        <span className="flex flex-wrap items-center gap-2">
                          <StatusBadge status={item.status} />
                          <span className="text-xs font-semibold text-ink-faint">
                            {t(item.kind === 'route-add' ? 'moderate.kindAdd' : 'moderate.kindCorrection')}
                          </span>
                        </span>
                        <span className="mt-1 block text-sm font-semibold text-ink">
                          {item.code === null
                            ? item.id
                            : `${item.mode === null ? '' : t(modeCopyKey(item.mode))} ${item.code}`}
                          {item.name === null ? '' : ` · ${item.name}`}
                        </span>
                        <span className="mt-0.5 block text-xs text-ink-soft">
                          {item.contributor === null ? '' : `${item.contributor} · `}
                          {t('moderate.item.submitted', { date: dateLabel(item.submittedAt) })}
                        </span>
                        <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-ink-faint">
                          <span>
                            {item.photoCount > 0
                              ? t('moderate.item.photos', { count: item.photoCount })
                              : t('moderate.item.noPhotos')}
                          </span>
                          <span>
                            {item.evidenceUrl === null
                              ? t('moderate.item.noEvidence')
                              : t('moderate.item.hasEvidence')}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {cursor !== null ? (
                <button
                  type="button"
                  onClick={() => void loadMore()}
                  disabled={loading}
                  className={`${SECONDARY_BUTTON_CLASS} mt-3 w-full`}
                >
                  {t('moderate.loadMore')}
                </button>
              ) : null}
            </section>

            {identity.role === 'admin' ? (
              <>
                <ExportPanel onNotice={setNotice} />
                <KeysPanel />
              </>
            ) : (
              <p className="rounded-lg border border-line bg-canvas px-4 py-3 text-xs text-ink-faint">
                {t('moderate.keys.adminOnly')} · {t('moderate.export.adminOnly')}
              </p>
            )}
          </>
        )}
      </div>

      <Footer />
    </div>
  );
}

/** Mode names reuse the app's existing mode copy keys. */
function modeCopyKey(mode: 'jeepney' | 'uv-express' | 'bus'): string {
  return mode === 'jeepney'
    ? 'contribute.modeJeepney'
    : mode === 'uv-express'
      ? 'contribute.modeUvExpress'
      : 'contribute.modeBus';
}

const EVENT_COPY_KEYS: Record<string, string> = {
  submit: 'moderate.event.submit',
  approve: 'moderate.event.approve',
  reject: 'moderate.event.reject',
  request_changes: 'moderate.event.request_changes',
  withdraw: 'moderate.event.withdraw',
};

/** One submission: payload, evidence, audit trail and the decision form. */
function DetailView({
  id,
  role,
  onBack,
  onChanged,
  onExportNotice,
}: {
  id: string;
  role: AdminRole;
  onBack: () => void;
  onChanged: (status: SubmissionStatus) => void;
  onExportNotice: (message: string) => void;
}) {
  const { t } = useCopy();
  const heading = useRef<HTMLHeadingElement | null>(null);
  const [detail, setDetail] = useState<AdminSubmissionDetail | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetchAdminSubmission(id, controller.signal).then(
      (data) => {
        if (controller.signal.aborted) return;
        setDetail(data);
        setLoading(false);
      },
      (loadError: unknown) => {
        if (controller.signal.aborted) return;
        setError(loadError);
        setLoading(false);
      },
    );
    return () => controller.abort();
  }, [id, nonce]);

  useEffect(() => {
    heading.current?.focus();
  }, [id]);

  const rows = detail === null ? [] : describeSubmissionPayload(detail.kind, detail.payload);

  return (
    <section aria-labelledby="moderate-detail-heading" className="flex flex-col gap-3">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-12 items-center gap-1 text-sm font-semibold text-brand"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        {t('moderate.detail.back')}
      </button>

      <h2
        id="moderate-detail-heading"
        ref={heading}
        tabIndex={-1}
        className="text-xl font-bold tracking-tight text-ink focus:outline-none"
      >
        {t('moderate.detail.title')}
      </h2>

      {loading ? (
        <div role="status" aria-busy="true" className="flex flex-col gap-2">
          <span className="sr-only">{t('moderate.loading')}</span>
          <div aria-hidden="true" className="h-24 animate-pulse rounded-lg bg-line" />
          <div aria-hidden="true" className="h-24 animate-pulse rounded-lg bg-line" />
        </div>
      ) : error !== null ? (
        <div role="alert" className={CARD_CLASS}>
          <p className="flex items-start gap-2 text-sm text-ink-soft">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />
            {errorMessage(t, error)}
          </p>
          <button
            type="button"
            onClick={() => setNonce((value) => value + 1)}
            className={`${SECONDARY_BUTTON_CLASS} mt-2 w-full`}
          >
            {t('common.retry')}
          </button>
        </div>
      ) : detail !== null ? (
        <>
          <p role="status" aria-live="polite" className="min-h-5 text-sm text-ink-soft">
            {notice}
          </p>

          <div className={CARD_CLASS}>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={detail.status} />
              <span className="text-xs font-semibold text-ink-faint">
                {t(detail.kind === 'route-add' ? 'moderate.kindAdd' : 'moderate.kindCorrection')}
              </span>
            </div>
            <p className="mt-2 text-xs text-ink-faint">
              {t('status.reference', { id: detail.id })}
            </p>
            <dl className="mt-2 grid grid-cols-1 gap-2 text-xs text-ink-soft sm:grid-cols-2">
              <div>
                <dt className="font-medium text-ink">{t('status.submittedLabel')}</dt>
                <dd>{dateLabel(detail.submittedAt)}</dd>
              </div>
              {detail.decidedAt !== null ? (
                <div>
                  <dt className="font-medium text-ink">{t('status.decidedLabel')}</dt>
                  <dd>{dateLabel(detail.decidedAt)}</dd>
                </div>
              ) : null}
              <div>
                <dt className="font-medium text-ink">{t('contribute.contributor')}</dt>
                <dd>{detail.contributor ?? '—'}</dd>
              </div>
            </dl>
            {detail.decisionNote !== null ? (
              <p className="mt-2 whitespace-pre-wrap text-sm text-ink-soft">
                <span className="font-medium text-ink">{t('status.decisionNote')}: </span>
                {detail.decisionNote}
              </p>
            ) : null}
          </div>

          <div className={CARD_CLASS}>
            <h3 className="text-sm font-semibold text-ink">{t('moderate.detail.payload')}</h3>
            {rows.length === 0 ? (
              <p className="mt-1 text-sm text-ink-soft">{t('moderate.detail.noPayload')}</p>
            ) : (
              <dl className="mt-2 flex flex-col gap-2">
                {rows.map((row) => (
                  <div key={row.labelKey}>
                    <dt className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
                      {t(row.labelKey)}
                    </dt>
                    <dd className="text-sm text-ink">{row.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {detail.notes !== null ? (
              <p className="mt-3 whitespace-pre-wrap text-sm text-ink-soft">
                <span className="font-medium text-ink">{t('moderate.detail.notes')}: </span>
                {detail.notes}
              </p>
            ) : null}
          </div>

          <div className={CARD_CLASS}>
            <h3 className="text-sm font-semibold text-ink">{t('moderate.detail.evidence')}</h3>
            {detail.evidenceUrl === null ? (
              <p className="mt-1 text-sm text-ink-soft">{t('moderate.item.noEvidence')}</p>
            ) : (
              <a
                href={detail.evidenceUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-1 inline-flex min-h-12 items-center gap-1 text-sm font-semibold text-brand underline underline-offset-2"
              >
                {t('moderate.detail.openEvidence')}
                <ExternalLink aria-hidden="true" className="size-3" />
              </a>
            )}

            <h3 className="mt-3 text-sm font-semibold text-ink">{t('moderate.detail.photos')}</h3>
            {detail.photos.length === 0 ? (
              <p className="mt-1 text-sm text-ink-soft">{t('moderate.detail.noPhotos')}</p>
            ) : (
              <ul className="mt-2 grid grid-cols-2 gap-2">
                {detail.photos.map((photo, index) => (
                  <li key={photo.id}>
                    <a href={adminPhotoUrl(photo.id)} target="_blank" rel="noreferrer">
                      <img
                        src={adminPhotoUrl(photo.id)}
                        alt={t('moderate.detail.photoAlt', { index: index + 1 })}
                        width={photo.width === 0 ? 320 : photo.width}
                        height={photo.height === 0 ? 240 : photo.height}
                        loading="lazy"
                        className="aspect-square w-full rounded-md border border-line object-cover"
                      />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className={CARD_CLASS}>
            <h3 className="text-sm font-semibold text-ink">{t('moderate.detail.audit')}</h3>
            {detail.events.length === 0 ? (
              <p className="mt-1 text-sm text-ink-soft">{t('moderate.detail.noAudit')}</p>
            ) : (
              <ol className="mt-2 flex list-none flex-col gap-2">
                {detail.events.map((event, index) => (
                  <li key={`${event.action}-${index}`} className="text-sm text-ink-soft">
                    {t('moderate.detail.event', {
                      action: EVENT_COPY_KEYS[event.action] === undefined
                        ? event.action
                        : t(EVENT_COPY_KEYS[event.action] ?? event.action),
                      actor: event.actorEmail ?? '',
                      date: dateLabel(event.createdAt),
                    })}
                    {event.note !== null ? (
                      <span className="mt-0.5 block text-xs text-ink-faint">{event.note}</span>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </div>

          {detail.status === 'pending' ? (
            <DecisionForm
              submission={detail}
              onDecided={(status) => {
                setNotice(t('moderate.decision.done', { status: t(STATUS_COPY_KEYS[status]) }));
                setNonce((value) => value + 1);
                onChanged(status);
              }}
            />
          ) : (
            <p className="rounded-lg border border-line bg-canvas px-4 py-3 text-xs text-ink-faint">
              {t('moderate.approvedNote')}
            </p>
          )}

          {role === 'admin' ? <ExportPanel onNotice={onExportNotice} compact /> : null}
        </>
      ) : null}
    </section>
  );
}

/** Approve/reject/request-changes, with the validation the API enforces. */
function DecisionForm({
  submission,
  onDecided,
}: {
  submission: AdminSubmissionDetail;
  onDecided: (status: SubmissionStatus) => void;
}) {
  const { t } = useCopy();
  const [action, setAction] = useState<DecisionAction>('approve');
  const [method, setMethod] = useState<VerificationMethod | ''>('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<{ method?: string; note?: string }>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  function validate(): boolean {
    const next: { method?: string; note?: string } = {};
    const trimmed = note.trim();
    if (trimmed.length === 0) next.note = t('moderate.decision.noteRequired');
    else if (trimmed.length > MAX_NOTE) next.note = t('moderate.decision.noteMax', { count: MAX_NOTE });
    if (decisionRequiresMethod(action)) {
      if (method === '') next.method = t('moderate.decision.methodRequired');
      else if (trimmed.length > 0 && trimmed.length < MIN_APPROVE_NOTE) {
        next.note = t('moderate.decision.noteTooShort', { count: MIN_APPROVE_NOTE });
      }
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (submitting || !validate()) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await decideSubmission({
        id: submission.id,
        decision: {
          action,
          note: note.trim(),
          ...(decisionRequiresMethod(action) && method !== '' ? { method } : {}),
        },
      });
      onDecided(response.status);
    } catch (failure) {
      setError(failure);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className={CARD_CLASS}>
      <h3 className="text-sm font-semibold text-ink">{t('moderate.decision.title')}</h3>
      <p className="mt-1 text-xs leading-relaxed text-ink-soft">{t('moderate.decision.intro')}</p>

      <fieldset className="mt-3">
        <legend className="text-sm font-medium text-ink">{t('moderate.decision.action')}</legend>
        <div className="mt-1 flex flex-col gap-1">
          {(
            [
              ['approve', 'moderate.decision.approve'],
              ['reject', 'moderate.decision.reject'],
              ['request_changes', 'moderate.decision.requestChanges'],
            ] as Array<[DecisionAction, string]>
          ).map(([value, key]) => (
            <label key={value} className="flex min-h-12 items-center gap-2 text-sm text-ink">
              <input
                type="radio"
                name="moderation-decision"
                value={value}
                checked={action === value}
                onChange={() => setAction(value)}
                className="size-4 accent-brand"
              />
              {t(key)}
            </label>
          ))}
        </div>
      </fieldset>

      {decisionRequiresMethod(action) ? (
        <div className="mt-3">
          <label htmlFor="moderation-method" className="text-sm font-medium text-ink">
            {t('moderate.decision.method')}
          </label>
          <select
            id="moderation-method"
            value={method}
            onChange={(event) => setMethod(event.currentTarget.value as VerificationMethod | '')}
            aria-invalid={errors.method !== undefined}
            aria-describedby={errors.method !== undefined ? 'moderation-method-error' : undefined}
            className={INPUT_CLASS}
          >
            <option value="">{t('moderate.decision.methodPlaceholder')}</option>
            {VERIFICATION_METHODS.map((value) => (
              <option key={value} value={value}>
                {t(METHOD_COPY_KEYS[value])}
              </option>
            ))}
          </select>
          {errors.method !== undefined ? (
            <p id="moderation-method-error" className="mt-1 text-xs font-medium text-danger">
              {errors.method}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="mt-3">
        <label htmlFor="moderation-note" className="text-sm font-medium text-ink">
          {t('moderate.decision.note')}
        </label>
        <p id="moderation-note-hint" className="mt-0.5 text-xs leading-relaxed text-ink-faint">
          {t('moderate.decision.noteHint')}
        </p>
        <textarea
          id="moderation-note"
          rows={3}
          value={note}
          onChange={(event) => setNote(event.currentTarget.value)}
          aria-invalid={errors.note !== undefined}
          aria-describedby={
            errors.note === undefined ? 'moderation-note-hint' : 'moderation-note-hint moderation-note-error'
          }
          className={`${INPUT_CLASS} py-2`}
        />
        {errors.note !== undefined ? (
          <p id="moderation-note-error" className="mt-1 text-xs font-medium text-danger">
            {errors.note}
          </p>
        ) : null}
      </div>

      {error !== null ? (
        <p role="alert" className="mt-2 text-sm font-medium text-danger">
          {errorMessage(t, error)}
        </p>
      ) : null}

      <button type="submit" disabled={submitting} className={`${PRIMARY_BUTTON_CLASS} mt-3 w-full`}>
        {submitting ? t('moderate.decision.submitting') : t('moderate.decision.submit')}
      </button>
    </form>
  );
}

/** Approved rows as registry YAML; admin-only on the Worker. */
function ExportPanel({ onNotice, compact = false }: { onNotice: (message: string) => void; compact?: boolean }) {
  const { t } = useCopy();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function download(): Promise<void> {
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      const exported = await fetchCommunityExport();
      const blob = new Blob([exported.yaml], { type: 'text/yaml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = exported.filename;
      anchor.click();
      URL.revokeObjectURL(url);
      onNotice(t('moderate.export.done', { filename: exported.filename }));
    } catch (failure) {
      setError(failure);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section aria-labelledby="moderate-export-heading" className={CARD_CLASS}>
      <h2 id="moderate-export-heading" className="text-sm font-semibold text-ink">
        {t('moderate.export.title')}
      </h2>
      <p className="mt-1 text-xs leading-relaxed text-ink-soft">{t('moderate.export.body')}</p>
      {error !== null ? (
        <p role="alert" className="mt-2 text-sm font-medium text-danger">
          {errorMessage(t, error)}
        </p>
      ) : null}
      <button
        type="button"
        onClick={() => void download()}
        disabled={loading}
        className={`${SECONDARY_BUTTON_CLASS} mt-2 w-full`}
      >
        <Download aria-hidden="true" className="size-4" />
        {loading ? t('moderate.export.preparing') : t('moderate.export.button')}
      </button>
      {compact ? (
        <p className="mt-1 text-[11px] text-ink-faint">{t('moderate.approvedNote')}</p>
      ) : null}
    </section>
  );
}

/** Admin-only developer API key issuance, listing and revocation. */
function KeysPanel() {
  const { t } = useCopy();
  const [name, setName] = useState('');
  const [tier, setTier] = useState<ApiKeyTier>('developer');
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedApiKey | null>(null);
  const [keys, setKeys] = useState<ApiKeySummary[]>([]);
  const [loadingKeys, setLoadingKeys] = useState(true);
  const [keysError, setKeysError] = useState<unknown>(null);
  const [keysNonce, setKeysNonce] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const [localError, setLocalError] = useState('');
  const [copied, setCopied] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  // The persisted list is the source of truth; keys minted in this session only
  // add a one-time plaintext card above it.
  useEffect(() => {
    const controller = new AbortController();
    setLoadingKeys(true);
    setKeysError(null);
    fetchAdminKeys(controller.signal).then(
      (list) => {
        if (controller.signal.aborted) return;
        setKeys(list);
        setLoadingKeys(false);
      },
      (failure: unknown) => {
        if (controller.signal.aborted) return;
        setKeysError(failure);
        setLoadingKeys(false);
      },
    );
    return () => controller.abort();
  }, [keysNonce]);

  async function create(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (creating) return;
    if (name.trim().length === 0) {
      setLocalError(t('moderate.keys.nameRequired'));
      return;
    }
    setCreating(true);
    setError(null);
    setLocalError('');
    try {
      const key = await createApiKey({ name: name.trim(), tier });
      setCreated(key);
      setName('');
      setCopied(false);
      setKeysNonce((value) => value + 1);
    } catch (failure) {
      setError(failure);
    } finally {
      setCreating(false);
    }
  }

  async function revoke(id: string): Promise<void> {
    setRevoking(id);
    setError(null);
    try {
      await revokeApiKey(id);
      setCreated((current) => (current?.id === id ? null : current));
      setConfirmRevoke(null);
      setNotice(t('moderate.keys.revoked'));
      setKeysNonce((value) => value + 1);
    } catch (failure) {
      setError(failure);
    } finally {
      setRevoking(null);
    }
  }

  function copyKey(key: string): void {
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(key).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  }

  return (
    <section aria-labelledby="moderate-keys-heading" className={CARD_CLASS}>
      <h2
        id="moderate-keys-heading"
        className="flex items-center gap-2 text-sm font-semibold text-ink"
      >
        <KeyRound aria-hidden="true" className="size-4 text-brand" />
        {t('moderate.keys.title')}
      </h2>
      <p className="mt-1 text-xs leading-relaxed text-ink-soft">{t('moderate.keys.intro')}</p>

      <form onSubmit={(event) => void create(event)} noValidate className="mt-3 flex flex-col gap-2">
        <div>
          <label htmlFor="moderate-key-name" className="text-sm font-medium text-ink">
            {t('moderate.keys.name')}
          </label>
          <input
            id="moderate-key-name"
            type="text"
            value={name}
            placeholder={t('moderate.keys.namePlaceholder')}
            onChange={(event) => setName(event.currentTarget.value)}
            className={INPUT_CLASS}
          />
        </div>
        <div>
          <label htmlFor="moderate-key-tier" className="text-sm font-medium text-ink">
            {t('moderate.keys.tier')}
          </label>
          <select
            id="moderate-key-tier"
            value={tier}
            onChange={(event) => setTier(event.currentTarget.value as ApiKeyTier)}
            className={INPUT_CLASS}
          >
            {API_KEY_TIERS.map((value) => (
              <option key={value} value={value}>
                {t(value === 'partner' ? 'moderate.tier.partner' : 'moderate.tier.developer')}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" disabled={creating} className={PRIMARY_BUTTON_CLASS}>
          {creating ? t('moderate.keys.creating') : t('moderate.keys.create')}
        </button>
      </form>

      <p role="status" aria-live="polite" className="mt-2 min-h-5 text-xs text-ink-soft">
        {notice}
      </p>

      {localError.length > 0 ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {localError}
        </p>
      ) : null}
      {error !== null ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {errorMessage(t, error)}
        </p>
      ) : null}

      {created !== null ? (
        <div className="mt-3 rounded-md border border-warning/50 bg-warning/10 px-3 py-3">
          <p className="text-xs font-semibold text-ink">{t('moderate.keys.created')}</p>
          <label htmlFor="moderate-key-plaintext" className="mt-2 block text-xs font-medium text-ink">
            {t('moderate.keys.plaintext')}
          </label>
          <input
            id="moderate-key-plaintext"
            type="text"
            readOnly
            value={created.key}
            onFocus={(event) => event.currentTarget.select()}
            className={`${INPUT_CLASS} font-mono text-xs`}
          />
          <button
            type="button"
            onClick={() => copyKey(created.key)}
            className={`${SECONDARY_BUTTON_CLASS} mt-2 w-full`}
          >
            {copied ? <Check aria-hidden="true" className="size-4" /> : <Copy aria-hidden="true" className="size-4" />}
            {copied ? t('moderate.keys.copied') : t('moderate.keys.copy')}
          </button>
        </div>
      ) : null}

      <h3 className="mt-3 text-xs font-semibold uppercase tracking-wide text-ink-faint">
        {t('moderate.keys.listHeading')}
      </h3>

      {loadingKeys && keys.length === 0 ? (
        <p role="status" aria-busy="true" className="mt-1 min-h-5 text-xs text-ink-faint">
          {t('moderate.keys.loading')}
        </p>
      ) : keysError !== null ? (
        <div className="mt-1">
          <p role="alert" className="text-sm font-medium text-danger">
            {errorMessage(t, keysError)}
          </p>
          <button
            type="button"
            onClick={() => setKeysNonce((value) => value + 1)}
            className={`${SECONDARY_BUTTON_CLASS} mt-2 w-full`}
          >
            {t('common.retry')}
          </button>
        </div>
      ) : keys.length === 0 ? (
        <p className="mt-1 text-xs text-ink-faint">{t('moderate.keys.empty')}</p>
      ) : (
        <ul className="mt-1 flex list-none flex-col gap-2">
          {keys.map((key) => {
            const active = isKeyActive(key);
            return (
              <li
                key={key.id}
                className="rounded-md border border-line bg-canvas px-3 py-2 text-xs text-ink-soft"
              >
                <p className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                  <span>{key.name}</span>
                  <span className="text-ink-faint">
                    · {t(key.tier === 'partner' ? 'moderate.tier.partner' : 'moderate.tier.developer')}
                  </span>
                  {active ? null : (
                    <span className="rounded border border-danger/40 bg-danger/5 px-1.5 py-0.5 text-[11px] font-semibold text-danger">
                      {t('moderate.keys.revokedBadge')}
                    </span>
                  )}
                </p>
                <p className="font-mono text-[11px] text-ink-faint">{key.keyPrefix ?? key.id.slice(0, 8)}</p>
                <p className="mt-0.5 text-[11px] text-ink-faint">
                  {key.createdAt === null ? null : `${t('moderate.keys.createdAt', { date: dateLabel(key.createdAt) })} · `}
                  {key.lastUsedAt === null
                    ? t('moderate.keys.neverUsed')
                    : t('moderate.keys.lastUsed', { date: dateLabel(key.lastUsedAt) })}
                </p>
                {key.ownerEmail === null ? null : (
                  <p className="text-[11px] text-ink-faint">
                    {t('moderate.keys.owner')}: {key.ownerEmail}
                  </p>
                )}
                {key.revokedAt === null ? null : (
                  <p className="text-[11px] text-ink-faint">
                    {t('moderate.keys.revokedAt', { date: dateLabel(key.revokedAt) })}
                  </p>
                )}
                {active ? (
                  confirmRevoke === key.id ? (
                    <div className="mt-2 flex flex-col gap-1 sm:flex-row">
                      <button
                        type="button"
                        onClick={() => void revoke(key.id)}
                        disabled={revoking === key.id}
                        className="flex min-h-12 flex-1 items-center justify-center rounded-md bg-danger px-3 text-xs font-semibold text-white disabled:opacity-60"
                      >
                        {revoking === key.id ? t('moderate.keys.revoking') : t('moderate.keys.revokeYes')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRevoke(null)}
                        className="flex min-h-12 flex-1 items-center justify-center rounded-md border border-line-strong bg-white px-3 text-xs font-semibold text-brand"
                      >
                        {t('moderate.keys.revokeNo')}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmRevoke(key.id)}
                      className="mt-1 min-h-12 text-xs font-semibold text-danger underline underline-offset-2"
                    >
                      {t('moderate.keys.revoke')}
                    </button>
                  )
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <p className="mt-2 text-[11px] leading-relaxed text-ink-faint">
        {t('moderate.keys.sessionNote')}
      </p>
    </section>
  );
}
