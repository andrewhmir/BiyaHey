/**
 * `/s/:token` — the rider's own submission status.
 *
 * The manage token in the URL is the only credential; no account exists. The
 * screen reads the status, explains what it means (approved routes still wait
 * for the next data build), shows the moderator's note, and lets the rider
 * withdraw a still-pending submission.
 *
 * Panel detent: `full`.
 */
import { ArrowLeft, Send } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Footer } from '../components/Footer';
import { usePanelDetent } from '../components/Panel';
import { StatusBadge } from '../components/platform/StatusBadge';
import { useScrollTopOnMount } from '../components/trip/useScrollTop';
import { useCopy } from '../i18n';
import { formatLongDate } from '../lib/format';
import {
  STATUS_DESCRIPTION_KEYS,
  canWithdraw,
  getSubmissionStatus,
  platformErrorKey,
  resolveSubmissionRef,
  retryAfterFromError,
  storedSubmissions,
  withdrawSubmission,
  type SubmissionStatusResponse,
} from '../lib/platform';

type Loadable =
  | { status: 'loading' }
  | { status: 'ready'; data: SubmissionStatusResponse }
  | { status: 'error'; error: unknown };

/** Rider-facing status page; the token in the URL is the credential. */
export function SubmissionStatus() {
  usePanelDetent('full');
  const { t } = useCopy();
  const scrollRef = useScrollTopOnMount('submission-status');
  const params = useParams<{ id?: string }>();
  const [search] = useSearchParams();
  const recent = storedSubmissions();
  const reference = resolveSubmissionRef({
    id: params.id,
    token: search.get('token'),
    // A link opened on the sending device may omit the query token; the stored
    // manage token for that submission id fills it in.
    stored: recent,
  });

  const id = reference?.id ?? null;
  const token = reference?.token ?? '';
  const hasCredential = id !== null && token.length > 0;

  const [loadable, setLoadable] = useState<Loadable>({ status: 'loading' });
  const [confirming, setConfirming] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawError, setWithdrawError] = useState<unknown>(null);
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    if (id === null || token.length === 0) return;
    const controller = new AbortController();
    setLoadable({ status: 'loading' });
    getSubmissionStatus({ id, token, signal: controller.signal }).then(
      (data) => {
        if (!controller.signal.aborted) setLoadable({ status: 'ready', data });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setLoadable({ status: 'error', error });
      },
    );
    return () => controller.abort();
  }, [id, token]);


  async function withdraw(): Promise<void> {
    if (id === null || token.length === 0) return;
    setWithdrawing(true);
    setWithdrawError(null);
    try {
      await withdrawSubmission({ id, token });
      setLoadable((current) =>
        current.status === 'ready'
          ? { status: 'ready', data: { ...current.data, status: 'withdrawn' } }
          : current,
      );
      setConfirming(false);
      setAnnouncement(t('status.withdrawn'));
    } catch (error) {
      setWithdrawError(error);
    } finally {
      setWithdrawing(false);
    }
  }

  const ready = loadable.status === 'ready' ? loadable.data : null;
  const submitted = ready === null ? null : formatLongDate(ready.submittedAt);
  const decided = ready?.decidedAt == null ? null : formatLongDate(ready.decidedAt);

  return (
    <div ref={scrollRef} className="flex flex-col pb-6">
      <div className="px-5 pb-1 pt-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-brand">
          {t('status.eyebrow')}
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink">{t('status.title')}</h1>
        <p className="mt-1 text-sm leading-relaxed text-ink-soft">{t('status.intro')}</p>
      </div>

      <div className="mt-3 flex flex-col gap-4 px-5">
        {!hasCredential ? (
          <>
            <StateCard
              title={t('status.incompleteTitle')}
              body={t('status.incompleteBody')}
              action={
                <Link
                  to="/contribute"
                  className="inline-flex min-h-12 items-center gap-2 rounded-md bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-strong"
                >
                  <Send aria-hidden="true" className="size-4" />
                  {t('status.contributeLink')}
                </Link>
              }
            />
            {recent.length > 0 ? (
              <section
                aria-labelledby="status-recent-heading"
                className="rounded-lg border border-line bg-white px-4 py-4"
              >
                <h2 id="status-recent-heading" className="text-sm font-semibold text-ink">
                  {t('status.recentTitle')}
                </h2>
                <ul className="mt-2 flex list-none flex-col gap-1">
                  {recent.map((record) => (
                    <li key={record.id}>
                      <Link
                        to={record.statusPath}
                        className="inline-flex min-h-12 items-center text-sm font-semibold text-brand underline underline-offset-2"
                      >
                        {t('status.recentItem', { id: record.id })}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        ) : loadable.status === 'loading' ? (
          <div role="status" aria-busy="true" className="flex flex-col gap-2">
            <span className="sr-only">{t('status.loading')}</span>
            <div aria-hidden="true" className="h-7 w-2/5 animate-pulse rounded-md bg-line" />
            <div aria-hidden="true" className="h-16 animate-pulse rounded-lg bg-line" />
            <div aria-hidden="true" className="h-16 animate-pulse rounded-lg bg-line" />
          </div>
        ) : loadable.status === 'error' ? (
          <StateCard
            title={
              platformErrorKey(loadable.error) === 'platform.error.notFound'
                ? t('status.invalidTitle')
                : t('status.errorTitle')
            }
            body={errorMessage(t, loadable.error)}
          />
        ) : ready !== null ? (
          <>
            <section
              aria-labelledby="status-current-heading"
              className="rounded-lg border border-line bg-white px-4 py-4"
            >
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={ready.status} />
                <span className="text-xs font-medium text-ink-faint">
                  {t(ready.kind === 'route-add' ? 'status.kindAdd' : 'status.kindCorrection')}
                </span>
              </div>
              <h2 id="status-current-heading" className="mt-3 text-base font-semibold text-ink">
                {t(STATUS_DESCRIPTION_KEYS[ready.status])}
              </h2>
              <p className="mt-2 text-xs text-ink-faint">{t('status.reference', { id: ready.id })}</p>
              <dl className="mt-3 grid grid-cols-1 gap-2 text-xs text-ink-soft sm:grid-cols-2">
                <div>
                  <dt className="font-medium text-ink">{t('status.submittedLabel')}</dt>
                  <dd>{submitted ?? ready.submittedAt}</dd>
                </div>
                {ready.decidedAt != null ? (
                  <div>
                    <dt className="font-medium text-ink">{t('status.decidedLabel')}</dt>
                    <dd>{decided ?? ready.decidedAt}</dd>
                  </div>
                ) : null}
              </dl>
            </section>

            {ready.decidedAt != null || ready.decisionNote != null ? (
              <section
                aria-labelledby="status-note-heading"
                className="rounded-lg border border-line bg-canvas px-4 py-4"
              >
                <h2 id="status-note-heading" className="text-sm font-semibold text-ink">
                  {t('status.decisionNote')}
                </h2>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink-soft">
                  {ready.decisionNote ?? t('status.noNote')}
                </p>
              </section>
            ) : null}

            <p className="text-xs leading-relaxed text-ink-faint">{t('status.notPublic')}</p>

            <p role="status" aria-live="polite" className="min-h-5 text-sm text-ink-soft">
              {announcement}
            </p>

            <div className="flex flex-col gap-2">
              {canWithdraw(ready.status) ? (
                confirming ? (
                  <div className="rounded-lg border border-danger/40 bg-danger/5 px-4 py-3">
                    <p className="text-sm font-medium text-ink">{t('status.withdrawConfirm')}</p>
                    <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                      <button
                        type="button"
                        onClick={() => void withdraw()}
                        disabled={withdrawing}
                        className="flex min-h-12 flex-1 items-center justify-center rounded-md bg-danger px-4 text-sm font-semibold text-white disabled:opacity-60"
                      >
                        {withdrawing ? t('status.withdrawing') : t('status.confirmWithdraw')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirming(false)}
                        className="flex min-h-12 flex-1 items-center justify-center rounded-md border border-line-strong bg-white px-4 text-sm font-semibold text-brand"
                      >
                        {t('status.cancelWithdraw')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirming(true)}
                    className="flex min-h-12 items-center justify-center rounded-md border border-danger/50 bg-white px-4 text-sm font-semibold text-danger hover:bg-danger/5"
                  >
                    {t('status.withdraw')}
                  </button>
                )
              ) : null}

              {withdrawError !== null ? (
                <p role="alert" className="text-sm font-medium text-danger">
                  {errorMessage(t, withdrawError)}
                </p>
              ) : null}

              {ready.status === 'changes_requested' ? (
                <Link
                  to="/contribute"
                  className="flex min-h-12 items-center justify-center gap-2 rounded-md bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-strong"
                >
                  <Send aria-hidden="true" className="size-4" />
                  {t('status.newVersion')}
                </Link>
              ) : null}

              <Link
                to="/contribute"
                className="inline-flex min-h-12 items-center gap-1 text-sm font-semibold text-brand underline underline-offset-2"
              >
                <ArrowLeft aria-hidden="true" className="size-4" />
                {t('status.contributeLink')}
              </Link>
            </div>

            <p className="text-xs leading-relaxed text-ink-faint">{t('status.privacyNote')}</p>
          </>
        ) : null}
      </div>

      <Footer />
    </div>
  );
}

/** A quiet card for the incomplete/invalid-link states. */
function StateCard({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <section className="rounded-lg border border-line bg-canvas px-4 py-4">
      <h2 className="text-base font-semibold text-ink">{title}</h2>
      <p className="mt-1 text-sm leading-relaxed text-ink-soft">{body}</p>
      {action !== undefined ? <div className="mt-3">{action}</div> : null}
    </section>
  );
}

/** Localised text for a platform failure, with the retry hint when present. */
function errorMessage(
  t: ReturnType<typeof useCopy>['t'],
  error: unknown,
): string {
  return t(platformErrorKey(error), { seconds: retryAfterFromError(error) ?? 60 });
}
