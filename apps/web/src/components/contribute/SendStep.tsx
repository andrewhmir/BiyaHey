import { Check, Copy, Download, Github, Link2, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useCopy } from '../../i18n';
import type { CommunityDraft, CommunityDraftError } from '../../lib/community';
import { photoFileName } from '../../lib/imageCompress';
import {
  PlatformApiError,
  createSubmission,
  draftToSubmissionRequest,
  platformErrorKey,
  rememberSubmission,
  retryAfterFromError,
  statusUrl,
  turnstileSiteKey,
  uploadSubmissionPhotos,
  type CreateSubmissionResponse,
  type UploadPhoto,
} from '../../lib/platform';
import { PhotoUploader, type PreparedPhoto } from './PhotoUploader';
import { TurnstileWidget } from '../platform/TurnstileWidget';
import {
  Fieldset,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  StatusLine,
  TextAreaField,
  TextField,
  draftErrorText,
} from './fields';
import { Preview } from './Preview';

/**
 * The last step both flows share: evidence photos, the evidence URL, the CC0
 * licence, the exact payload preview, and the ways to send it.
 *
 * The primary action submits straight to the platform API (anonymous, with a
 * manage token); the GitHub issue, YAML copy and YAML download remain as the
 * documented fallback for self-hosted or offline deployments. Extracted so the
 * add flow and the correction flow cannot drift in field order, ids or send
 * behaviour — and so the screen's `handle()` stays the one place that validates
 * and focuses a failed step.
 */

export interface SendStepProps {
  draft: CommunityDraft;
  errors: readonly CommunityDraftError[];
  /** A submit was attempted, so every error may show. */
  attempted: boolean;
  status: string | null;
  error: string | null;
  copied: boolean;
  preview: string;
  onUpdate: <K extends keyof CommunityDraft>(key: K, value: CommunityDraft[K]) => void;
  onAction: (action: 'issue' | 'copy' | 'download') => void;
  /** Read-only recap of what is being sent, rendered above the evidence fields. */
  summary: ReactNode;
}

interface Message {
  key: string;
  vars?: Record<string, string | number>;
}

const UNREACHABLE_CODES = new Set(['network', 'timeout']);

function isUnreachable(error: unknown): boolean {
  return (
    error instanceof PlatformApiError && (UNREACHABLE_CODES.has(error.code) || error.code === 'aborted')
  );
}

export function SendStep({
  draft,
  errors,
  attempted,
  status,
  error,
  copied,
  preview,
  onUpdate,
  onAction,
  summary,
}: SendStepProps) {
  const { t } = useCopy();
  const container = useRef<HTMLDivElement | null>(null);
  const successHeading = useRef<HTMLHeadingElement | null>(null);
  const submitRef = useRef<() => void>(() => undefined);

  const [photos, setPhotos] = useState<PreparedPhoto[]>([]);
  const [token, setToken] = useState<string | null>(turnstileSiteKey().length > 0 ? null : '');
  const [honeypot, setHoneypot] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState<{ uploaded: number; total: number } | null>(null);
  const [result, setResult] = useState<CreateSubmissionResponse | null>(null);
  const [partialPhotos, setPartialPhotos] = useState(false);
  const [photoFailureKey, setPhotoFailureKey] = useState<string | null>(null);
  const [photosUploaded, setPhotosUploaded] = useState(false);
  const [submitError, setSubmitError] = useState<Message | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  const errorText = (field: string): string | undefined =>
    draftErrorText(errors, field, attempted, t);

  const onToken = useCallback((next: string | null) => {
    setToken(next);
  }, []);

  const addPhoto = useCallback((photo: PreparedPhoto) => {
    setPhotos((current) => [...current, photo]);
  }, []);

  const removePhoto = useCallback((id: string) => {
    setPhotos((current) => current.filter((photo) => photo.id !== id));
  }, []);

  /** The one submit path for the button and for Enter inside any field. */
  async function submit(): Promise<void> {
    if (submitting || result !== null) return;
    // Let the screen validate: on a dirty draft `handle('issue')` reveals every
    // error and focuses the first one, and only a *clean* draft would open the
    // issue — which this branch never reaches.
    if (errors.length > 0) {
      onAction('issue');
      return;
    }
    if (turnstileSiteKey().length > 0 && token === null) {
      setSubmitError({ key: 'submit.botCheckRequired' });
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    setUnreachable(false);
    setProgress(null);
    try {
      const body = draftToSubmissionRequest(draft);
      const created = await createSubmission({
        ...body,
        // Local dev has no widget; the Worker skips the check there. Staging and
        // production always render the widget and send its token.
        ...(token !== null && token.length > 0 ? { turnstileToken: token } : {}),
        ...(honeypot.length > 0 ? { website: honeypot } : {}),
      });
      rememberSubmission({
        id: created.id,
        manageToken: created.manageToken,
        statusPath: created.statusPath,
        createdAt: new Date().toISOString(),
      });
      setResult(created);

      if (photos.length > 0) {
        const uploads: UploadPhoto[] = photos.map((photo, index) => ({
          blob: photo.blob,
          name: photoFileName(photo.name, index),
          width: photo.width,
          height: photo.height,
        }));
        // The Worker accepts one photo per request (all-or-nothing per file), so
        // a rejected file is attributed here and the rest still upload.
        let firstFailure: unknown = null;
        try {
          await uploadSubmissionPhotos({
            id: created.id,
            token: created.manageToken,
            photos: uploads,
            onProgress: setProgress,
            onError: ({ error }) => {
              if (firstFailure === null) firstFailure = error;
            },
          });
          if (firstFailure === null) {
            setPhotosUploaded(true);
          } else {
            setPartialPhotos(true);
            setPhotoFailureKey(platformErrorKey(firstFailure));
          }
        } catch (error) {
          // A batch-level failure (token, quota, closed) still leaves the
          // submission valid; say so and let the rider tell a moderator.
          setPartialPhotos(true);
          setPhotoFailureKey(platformErrorKey(error));
        }
      }
    } catch (err) {
      setUnreachable(isUnreachable(err));
      setSubmitError({
        key: platformErrorKey(err),
        vars: { seconds: retryAfterFromError(err) ?? 60 },
      });
    } finally {
      setSubmitting(false);
      setProgress(null);
    }
  }
  submitRef.current = () => void submit();

  // The send step renders inside the wizard's one <form>. Intercept its submit
  // in the capture phase so both the button and Enter in a text field go to the
  // platform API, while the wizard's GitHub fallback stays a normal button.
  useEffect(() => {
    const form = container.current?.closest('form');
    if (form === null || form === undefined) return;
    const onSubmit = (event: Event): void => {
      event.preventDefault();
      event.stopPropagation();
      submitRef.current();
    };
    form.addEventListener('submit', onSubmit, true);
    return () => form.removeEventListener('submit', onSubmit, true);
  }, []);

  // A receipt is a new screen state; move focus to its heading.
  useEffect(() => {
    if (result !== null) successHeading.current?.focus();
  }, [result]);

  const givenPath = result === null ? null : result.statusPath;
  const statusPath =
    givenPath === null
      ? null
      : /^https?:/i.test(givenPath)
        ? givenPath
        : givenPath.startsWith('/')
          ? givenPath
          : `/${givenPath}`;
  const absoluteLink =
    result === null
      ? ''
      : statusUrl(
          result.statusPath,
          typeof window === 'undefined' ? '' : window.location.origin,
        );
  const copyLink = (): void => {
    if (result === null) return;
    if (!navigator.clipboard) {
      setSubmitError({ key: 'submit.copyFailed' });
      return;
    }
    navigator.clipboard.writeText(absoluteLink).then(
      () => setLinkCopied(true),
      () => setSubmitError({ key: 'submit.copyFailed' }),
    );
  };

  return (
    <div ref={container} className="flex flex-col gap-4">
      {result !== null ? (
        <section
          aria-labelledby="submit-success-heading"
          className="rounded-lg border border-success/40 bg-success/5 px-4 py-4"
        >
          <Check aria-hidden="true" className="size-5 text-success" />
          <h3
            id="submit-success-heading"
            ref={successHeading}
            tabIndex={-1}
            className="mt-1 text-base font-semibold text-ink focus:outline-none"
          >
            {t('submit.successTitle')}
          </h3>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">{t('submit.successBody')}</p>

          <label htmlFor="submission-status-link" className="mt-3 block text-sm font-medium text-ink">
            {t('submit.statusLinkLabel')}
          </label>
          <input
            id="submission-status-link"
            type="url"
            readOnly
            value={absoluteLink}
            onFocus={(event) => event.currentTarget.select()}
            className="mt-1 min-h-12 w-full rounded-md border border-line-strong bg-white px-3 text-sm text-ink"
          />

          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <button type="button" onClick={copyLink} className={`${PRIMARY_BUTTON_CLASS} flex-1`}>
              {linkCopied ? (
                <Check aria-hidden="true" className="size-4" />
              ) : (
                <Copy aria-hidden="true" className="size-4" />
              )}
              {linkCopied ? t('common.copied') : t('submit.copyLink')}
            </button>
            {statusPath !== null ? (
              statusPath.startsWith('/') ? (
                <Link to={statusPath} className={`${SECONDARY_BUTTON_CLASS} flex-1`}>
                  <Link2 aria-hidden="true" className="size-4" />
                  {t('submit.openStatus')}
                </Link>
              ) : (
                <a href={statusPath} className={`${SECONDARY_BUTTON_CLASS} flex-1`}>
                  <Link2 aria-hidden="true" className="size-4" />
                  {t('submit.openStatus')}
                </a>
              )
            ) : null}
          </div>

          <p role="status" aria-live="polite" className="mt-3 text-xs text-ink-soft">
            {partialPhotos
              ? `${t('submit.photoWarning')}${
                  photoFailureKey === null ? '' : ` ${t(photoFailureKey)}`
                }`
              : photosUploaded
                ? t('photo.uploaded')
                : progress !== null
                  ? t('photo.uploading', { uploaded: progress.uploaded, total: progress.total })
                  : ''}
          </p>
          <p className="mt-2 text-xs leading-relaxed text-ink-soft">{t('submit.pendingNote')}</p>
          <p className="mt-2 text-xs leading-relaxed text-ink-faint">{t('submit.shareWarning')}</p>
        </section>
      ) : (
        <>
          {summary}

          <Fieldset legend={t('contribute.evidenceLegend')}>
            <TextField
              id="contribute-contributor"
              label={t('contribute.contributor')}
              value={draft.contributor}
              onChange={(value) => onUpdate('contributor', value)}
              hint={t('contribute.contributorHint')}
              error={errorText('contributor')}
              autoComplete="nickname"
            />
            <TextField
              id="contribute-evidence-url"
              label={t('contribute.evidenceUrl')}
              value={draft.evidenceUrl}
              onChange={(value) => onUpdate('evidenceUrl', value)}
              hint={t('contribute.evidenceUrlHint')}
              error={errorText('evidenceUrl')}
              type="url"
              placeholder="https://"
              autoComplete="url"
            />
            <TextAreaField
              id="contribute-notes"
              label={t('contribute.notes')}
              value={draft.notes}
              onChange={(value) => onUpdate('notes', value)}
              hint={t('contribute.notesHint')}
              rows={2}
            />
          </Fieldset>

          <div className="rounded-lg border border-line bg-canvas px-4 py-3">
            <label htmlFor="contribute-licence" className="flex min-h-12 items-start gap-3">
              <input
                id="contribute-licence"
                type="checkbox"
                checked={draft.licenceAccepted}
                onChange={(event) => onUpdate('licenceAccepted', event.currentTarget.checked)}
                aria-invalid={errorText('licenceAccepted') !== undefined}
                className="mt-1 size-5 shrink-0 accent-brand"
              />
              <span>
                <span className="block text-sm font-medium text-ink">{t('contribute.licence')}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-ink-faint">
                  {t('contribute.licenceHint')}
                </span>
              </span>
            </label>
            {errorText('licenceAccepted') !== undefined ? (
              <p className="mt-1 text-xs font-medium text-danger">{errorText('licenceAccepted')}</p>
            ) : null}
          </div>

          <Fieldset legend={t('photo.legend')}>
            <PhotoUploader
              photos={photos}
              onAdd={addPhoto}
              onRemove={removePhoto}
              disabled={submitting}
            />
          </Fieldset>

          <Preview preview={preview} />

          <TurnstileWidget onToken={onToken} />

          {/* Honeypot: hidden from people and assistive tech; a filled value means a bot. */}
          <div aria-hidden="true" className="sr-only">
            <label htmlFor="contribute-website">{t('submit.honeypot')}</label>
            <input
              id="contribute-website"
              type="text"
              tabIndex={-1}
              autoComplete="off"
              value={honeypot}
              onChange={(event) => setHoneypot(event.currentTarget.value)}
            />
          </div>

          <div className="flex flex-col gap-2">
            <button
              type="submit"
              disabled={submitting || (turnstileSiteKey().length > 0 && token === null)}
              className={`${PRIMARY_BUTTON_CLASS} disabled:cursor-not-allowed disabled:opacity-60`}
            >
              {submitting ? t('submit.sending') : t('submit.primary')}
            </button>

            <p role="status" aria-live="polite" className="min-h-5 text-xs text-ink-soft">
              {progress !== null
                ? t('photo.uploading', { uploaded: progress.uploaded, total: progress.total })
                : submitting
                  ? t('submit.validating')
                  : ''}
            </p>

            {submitError !== null ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-danger/40 bg-danger/5 px-3 py-2"
              >
                <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />
                <p className="text-sm text-ink-soft">{t(submitError.key, submitError.vars)}</p>
              </div>
            ) : null}

            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => onAction('copy')}
                className={`${SECONDARY_BUTTON_CLASS} flex-1`}
              >
                {copied ? (
                  <Check aria-hidden="true" className="size-4" />
                ) : (
                  <Copy aria-hidden="true" className="size-4" />
                )}
                {copied ? t('contribute.copied') : t('contribute.copyYaml')}
              </button>
              <button
                type="button"
                onClick={() => onAction('download')}
                className={`${SECONDARY_BUTTON_CLASS} flex-1`}
              >
                <Download aria-hidden="true" className="size-4" />
                {t('contribute.downloadYaml')}
              </button>
            </div>

            {unreachable ? (
              <div className="rounded-lg border border-line bg-canvas px-4 py-3">
                <p className="text-sm font-medium text-ink">{t('submit.fallbackHeading')}</p>
                <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                  {t('submit.fallbackBody')}
                </p>
                <button
                  type="button"
                  onClick={() => onAction('issue')}
                  className={`${SECONDARY_BUTTON_CLASS} mt-2 w-full`}
                >
                  <Github aria-hidden="true" className="size-4" />
                  {t('contribute.submitIssue')}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onAction('issue')}
                className={`${SECONDARY_BUTTON_CLASS} w-full`}
              >
                <Github aria-hidden="true" className="size-4" />
                {t('contribute.submitIssue')}
              </button>
            )}
          </div>

          {status !== null ? <StatusLine>{status}</StatusLine> : null}
          {error !== null ? (
            <p role="alert" className="text-sm font-medium text-danger">
              {error}
            </p>
          ) : null}

          <div className="rounded-lg border border-line bg-canvas px-4 py-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
              {t('contribute.whatNextHeading')}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-soft">
              {t('contribute.whatNextBody')}
            </p>
            <p className="mt-2 text-xs leading-relaxed text-ink-faint">
              {t('contribute.privacyNote')}
            </p>
          </div>
        </>
      )}
    </div>
  );
}
