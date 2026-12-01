/**
 * The correction flow: the original single-page form for fixing an existing
 * route, kept field-for-field (labels, ids, hints, validation, preview and the
 * issue/copy/download actions) so existing riders' muscle memory and the e2e
 * anchors keep working. No sketch: corrections ask the panel for `full`.
 */
import { Check, Copy, Download, Github } from 'lucide-react';
import type { FormEvent } from 'react';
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
  linesToList,
} from './fields';
import { Preview } from './Preview';
import { RouteFields } from './RouteFields';

export interface CorrectionFormProps {
  draft: CommunityDraft;
  update: <K extends keyof CommunityDraft>(key: K, value: CommunityDraft[K]) => void;
  errors: readonly CommunityDraftError[];
  attempted: boolean;
  status: string | null;
  error: string | null;
  copied: boolean;
  preview: string;
  onAction: (action: 'issue' | 'copy' | 'download') => void;
}

/** The single-page correction form, behaviourally identical to the old screen. */
export function CorrectionForm({
  draft,
  update,
  errors,
  attempted,
  status,
  error,
  copied,
  preview,
  onAction,
}: CorrectionFormProps) {
  const { t } = useCopy();
  const errorText = (field: string): string | undefined =>
    draftErrorText(errors, field, attempted, t);

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    onAction('issue');
  }

  return (
    <>
      <form
        onSubmit={onSubmit}
        aria-describedby="contribute-intro"
        className="flex flex-col gap-4"
        noValidate
      >
        <Fieldset legend={t('contribute.vehicleLegend')}>
          <RouteFields
            draft={draft}
            update={update}
            errorText={errorText}
            correction
            landmarks={
              <TextAreaField
                id="contribute-landmarks"
                label={t('contribute.landmarks')}
                value={draft.stopLandmarks.join('\n')}
                onChange={(value) => update('stopLandmarks', linesToList(value))}
                hint={t('contribute.landmarksHint')}
                error={errorText('stopLandmarks')}
                rows={4}
              />
            }
          />
        </Fieldset>

        <Fieldset legend={t('contribute.evidenceLegend')}>
          <TextField
            id="contribute-contributor"
            label={t('contribute.contributor')}
            value={draft.contributor}
            onChange={(value) => update('contributor', value)}
            hint={t('contribute.contributorHint')}
            error={errorText('contributor')}
            autoComplete="nickname"
          />
          <TextField
            id="contribute-evidence-url"
            label={t('contribute.evidenceUrl')}
            value={draft.evidenceUrl}
            onChange={(value) => update('evidenceUrl', value)}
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
            onChange={(value) => update('notes', value)}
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
              onChange={(event) => update('licenceAccepted', event.currentTarget.checked)}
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
            <p className="mt-1 text-xs font-medium text-danger">
              {errorText('licenceAccepted')}
            </p>
          ) : null}
        </div>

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
      </form>

      <Preview preview={preview} />
    </>
  );
}
