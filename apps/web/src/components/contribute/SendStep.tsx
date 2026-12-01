import { Check, Copy, Download, Github } from 'lucide-react';
import type { ReactNode } from 'react';
import { useCopy } from '../../i18n';
import type { CommunityDraft, CommunityDraftError } from '../../lib/community';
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
 * The last step both flows share: evidence, the CC0 licence, the exact payload
 * preview, and the three ways to send it.
 *
 * Extracted so the add flow and the correction flow cannot drift apart in field
 * order, ids or behaviour — and so the screen's `handle()` action stays the one
 * place that validates, opens the issue, copies or downloads.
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
  const errorText = (field: string): string | undefined =>
    draftErrorText(errors, field, attempted, t);

  return (
    <div className="flex flex-col gap-4">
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

      <Preview preview={preview} />

      <div className="flex flex-col gap-2">
        <button type="submit" className={PRIMARY_BUTTON_CLASS}>
          <Github aria-hidden="true" className="size-4" />
          {t('contribute.submitIssue')}
        </button>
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
        <p className="mt-1 text-xs leading-relaxed text-ink-soft">{t('contribute.whatNextBody')}</p>
        <p className="mt-2 text-xs leading-relaxed text-ink-faint">{t('contribute.privacyNote')}</p>
      </div>
    </div>
  );
}
