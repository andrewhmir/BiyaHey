/**
 * `/contribute` — the community route submission form: add a route or correct
 * one, validated on the client before anything leaves the page.
 *
 * A valid draft can open a prefilled GitHub issue, copy the YAML, or download
 * it; an inline preview shows the exact submission. Submitting focuses the
 * first invalid field. No API calls: the app never writes data itself.
 * Panel detent: `full`.
 */
import { Check, Copy, Download, ExternalLink, Github, TriangleAlert } from 'lucide-react';
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Footer } from '../components/Footer';
import { usePanelDetent } from '../components/Panel';
import { useScrollTopOnMount } from '../components/trip/useScrollTop';
import { useCopy } from '../i18n';
import {
  COMMUNITY_DOCS_PATH,
  buildCommunityIssueUrl,
  communityRepoUrl,
  draftToSubmissionYaml,
  validateCommunityDraft,
  type CommunityDraft,
  type CommunityDraftError,
  type CommunityKind,
  type CommunityMode,
} from '../lib/community';

const EMPTY_DRAFT: CommunityDraft = {
  kind: 'route-add',
  mode: 'jeepney',
  code: '',
  name: '',
  endpoints: ['', ''],
  viaRoads: [],
  stopLandmarks: [],
  headwayPeakMin: null,
  headwayOffpeakMin: null,
  typicalLengthKm: null,
  operator: null,
  contributor: '',
  evidenceUrl: '',
  notes: '',
  licenceAccepted: false,
};

const ERROR_KEYS: Record<CommunityDraftError['code'], string> = {
  required: 'contribute.error.required',
  format: 'contribute.error.format',
  range: 'contribute.error.range',
  licence: 'contribute.error.licence',
  unchanged: 'contribute.error.unchanged',
};

/** Validation field → the input a failed submit should focus. */
const FIELD_IDS: Record<string, string> = {
  code: 'contribute-code',
  name: 'contribute-name',
  endpoints: 'contribute-endpoints',
  viaRoads: 'contribute-via-roads',
  stopLandmarks: 'contribute-landmarks',
  operator: 'contribute-operator',
  headwayPeakMin: 'contribute-headway-peak',
  headwayOffpeakMin: 'contribute-headway-offpeak',
  typicalLengthKm: 'contribute-typical-length',
  contributor: 'contribute-contributor',
  evidenceUrl: 'contribute-evidence-url',
  licenceAccepted: 'contribute-licence',
  fields: 'contribute-name',
};

const INPUT_CLASS =
  'mt-1 min-h-12 w-full rounded-md border border-line bg-white px-3 text-sm text-ink placeholder:text-ink-faint focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand';
const BUTTON_CLASS =
  'flex min-h-12 items-center justify-center gap-2 rounded-md px-4 text-sm font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand';
const PRIMARY_BUTTON_CLASS = `${BUTTON_CLASS} bg-brand text-white shadow-sm hover:bg-brand-strong`;
const SECONDARY_BUTTON_CLASS = `${BUTTON_CLASS} border border-line bg-white text-brand hover:border-brand hover:bg-brand-tint`;
const CARD_CLASS = 'rounded-lg border border-line bg-white px-4 py-3 shadow-sm';

function parseNumber(text: string): number | null {
  const trimmed = text.trim();
  return trimmed.length === 0 ? null : Number(trimmed);
}

function linesToList(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

interface TextFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string;
  type?: 'text' | 'url' | 'number';
  placeholder?: string;
  autoComplete?: string;
  inputMode?: 'text' | 'numeric';
}

function TextField({
  id,
  label,
  value,
  onChange,
  hint,
  error,
  type = 'text',
  placeholder,
  autoComplete,
  inputMode,
}: TextFieldProps) {
  const describedBy =
    [hint !== undefined ? `${id}-hint` : undefined, error !== undefined ? `${id}-error` : undefined]
      .filter((entry): entry is string => entry !== undefined)
      .join(' ') || undefined;
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      {hint !== undefined ? (
        <p id={`${id}-hint`} className="mt-0.5 text-xs leading-relaxed text-ink-faint">
          {hint}
        </p>
      ) : null}
      <input
        id={id}
        type={type}
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete}
        inputMode={inputMode}
        aria-invalid={error !== undefined}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.currentTarget.value)}
        className={INPUT_CLASS}
      />
      {error !== undefined ? (
        <p id={`${id}-error`} className="mt-1 text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

interface TextAreaFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string;
  rows?: number;
}

function TextAreaField({
  id,
  label,
  value,
  onChange,
  hint,
  error,
  rows = 3,
}: TextAreaFieldProps) {
  const describedBy =
    [hint !== undefined ? `${id}-hint` : undefined, error !== undefined ? `${id}-error` : undefined]
      .filter((entry): entry is string => entry !== undefined)
      .join(' ') || undefined;
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      {hint !== undefined ? (
        <p id={`${id}-hint`} className="mt-0.5 text-xs leading-relaxed text-ink-faint">
          {hint}
        </p>
      ) : null}
      <textarea
        id={id}
        rows={rows}
        value={value}
        aria-invalid={error !== undefined}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.currentTarget.value)}
        className={`${INPUT_CLASS} py-2`}
      />
      {error !== undefined ? (
        <p id={`${id}-error`} className="mt-1 text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function Fieldset({
  legend,
  children,
}: {
  legend: string;
  children: ReactNode;
}) {
  return (
    <fieldset className={`${CARD_CLASS} flex flex-col gap-3`}>
      <legend className="px-1 text-sm font-semibold text-ink">{legend}</legend>
      {children}
    </fieldset>
  );
}

/** Community route submission: fill a draft, then open a GitHub issue or export YAML. */
export function Contribute() {
  usePanelDetent('full');
  const { t } = useCopy();
  const scrollRef = useScrollTopOnMount('contribute');
  const [draft, setDraft] = useState<CommunityDraft>(EMPTY_DRAFT);
  const [attempted, setAttempted] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const repoUrl = communityRepoUrl();
  const docsUrl = `${repoUrl.replace(/\/+$/, '')}/blob/main/${COMMUNITY_DOCS_PATH}`;
  const errors = useMemo(() => validateCommunityDraft(draft), [draft]);
  const preview = useMemo(() => {
    if (validateCommunityDraft(draft).length > 0) return '';
    try {
      return draftToSubmissionYaml(draft).yaml;
    } catch {
      return '';
    }
  }, [draft]);

  const errorText = (field: string): string | undefined => {
    if (!attempted) return undefined;
    const found = errors.find((entry) => entry.field === field);
    return found === undefined ? undefined : t(ERROR_KEYS[found.code]);
  };

  function update<K extends keyof CommunityDraft>(key: K, value: CommunityDraft[K]): void {
    setDraft((current) => ({ ...current, [key]: value }));
    setStatus(null);
    setError(null);
    setCopied(false);
  }

  function handle(action: 'issue' | 'copy' | 'download'): void {
    const current = validateCommunityDraft(draft);
    if (current.length > 0) {
      setAttempted(true);
      setStatus(null);
      setError(null);
      const first = current[0];
      const target = first === undefined ? undefined : FIELD_IDS[first.field];
      if (target !== undefined) document.getElementById(target)?.focus();
      return;
    }
    try {
      const submission = draftToSubmissionYaml(draft);
      if (action === 'issue') {
        window.open(buildCommunityIssueUrl(draft, repoUrl), '_blank', 'noopener,noreferrer');
        setStatus(t('contribute.issueOpened'));
        return;
      }
      if (action === 'copy') {
        if (!navigator.clipboard) {
          setError(t('contribute.copyFailed'));
          return;
        }
        navigator.clipboard.writeText(submission.yaml).then(
          () => {
            setCopied(true);
            setStatus(null);
            setError(null);
          },
          () => setError(t('contribute.copyFailed')),
        );
        return;
      }
      const blob = new Blob([submission.yaml], { type: 'text/yaml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${submission.id}.yaml`;
      anchor.click();
      URL.revokeObjectURL(url);
      setStatus(t('contribute.downloaded'));
    } catch {
      setError(t('contribute.buildFailed'));
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    handle('issue');
  }

  const correction = draft.kind === 'route-correction';
  const kindChange = (kind: CommunityKind): void => update('kind', kind);
  const modeChange = (mode: CommunityMode): void => update('mode', mode);

  return (
    <div ref={scrollRef} className="flex flex-col pb-6">
      <div className="px-5 pb-1 pt-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-brand">
          {t('contribute.eyebrow')}
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink">{t('contribute.title')}</h1>
        <p id="contribute-intro" className="mt-1 text-sm leading-relaxed text-ink-soft">
          {t('contribute.intro')}
        </p>
        <a
          href={docsUrl}
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-flex min-h-12 items-center gap-1 text-xs font-semibold text-brand underline underline-offset-2"
        >
          {t('contribute.docsLink')}
          <ExternalLink aria-hidden="true" className="size-3" />
        </a>
      </div>

      {attempted && errors.length > 0 ? (
        <div
          role="alert"
          className="mx-5 mt-2 flex items-start gap-2 rounded-lg border border-danger/40 bg-danger/5 px-3 py-2"
        >
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />
          <p className="text-sm text-ink-soft">
            {t('contribute.errorsSummary', { count: errors.length })}
          </p>
        </div>
      ) : null}

      <form
        onSubmit={onSubmit}
        aria-describedby="contribute-intro"
        className="mt-3 flex flex-col gap-4 px-5"
        noValidate
      >
        <Fieldset legend={t('contribute.kindLegend')}>
          <div className="flex flex-col gap-2 sm:flex-row">
            {(['route-add', 'route-correction'] as const).map((kind) => (
              <label
                key={kind}
                className="flex min-h-12 flex-1 items-center gap-2 rounded-md border border-line px-3 text-sm text-ink"
              >
                <input
                  type="radio"
                  name="contribute-kind"
                  checked={draft.kind === kind}
                  onChange={() => kindChange(kind)}
                  className="size-4 accent-brand"
                />
                {t(kind === 'route-add' ? 'contribute.kindAdd' : 'contribute.kindCorrection')}
              </label>
            ))}
          </div>
          <p className="text-xs leading-relaxed text-ink-faint">{t('contribute.kindHint')}</p>
        </Fieldset>

        <Fieldset legend={t('contribute.vehicleLegend')}>
          <div>
            <label htmlFor="contribute-mode" className="text-sm font-medium text-ink">
              {t('contribute.mode')}
            </label>
            <select
              id="contribute-mode"
              value={draft.mode}
              onChange={(event) => modeChange(event.currentTarget.value as CommunityMode)}
              className={INPUT_CLASS}
            >
              <option value="jeepney">{t('contribute.modeJeepney')}</option>
              <option value="uv-express">{t('contribute.modeUvExpress')}</option>
            </select>
          </div>
          <TextField
            id="contribute-code"
            label={t('contribute.code')}
            value={draft.code}
            onChange={(value) => update('code', value)}
            hint={correction ? t('contribute.codeCorrectionHint') : t('contribute.codeHint')}
            error={errorText('code')}
            autoComplete="off"
          />
          <TextField
            id="contribute-name"
            label={t('contribute.name')}
            value={draft.name}
            onChange={(value) => update('name', value)}
            hint={correction ? t('contribute.nameCorrectionHint') : t('contribute.nameHint')}
            error={errorText('name')}
          />
          <div>
            <p className="text-sm font-medium text-ink">{t('contribute.endpointsLegend')}</p>
            <div className="mt-1 grid gap-2 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="contribute-endpoints"
                  className="text-xs font-medium text-ink-soft"
                >
                  {t('contribute.endpointFrom')}
                </label>
                <input
                  id="contribute-endpoints"
                  type="text"
                  value={draft.endpoints[0]}
                  onChange={(event) =>
                    update('endpoints', [event.currentTarget.value, draft.endpoints[1]])
                  }
                  aria-invalid={errorText('endpoints') !== undefined}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label
                  htmlFor="contribute-endpoint-to"
                  className="text-xs font-medium text-ink-soft"
                >
                  {t('contribute.endpointTo')}
                </label>
                <input
                  id="contribute-endpoint-to"
                  type="text"
                  value={draft.endpoints[1]}
                  onChange={(event) =>
                    update('endpoints', [draft.endpoints[0], event.currentTarget.value])
                  }
                  aria-invalid={errorText('endpoints') !== undefined}
                  className={INPUT_CLASS}
                />
              </div>
            </div>
            {errorText('endpoints') !== undefined ? (
              <p className="mt-1 text-xs font-medium text-danger">{errorText('endpoints')}</p>
            ) : null}
          </div>
          <TextAreaField
            id="contribute-via-roads"
            label={t('contribute.viaRoads')}
            value={draft.viaRoads.join('\n')}
            onChange={(value) => update('viaRoads', linesToList(value))}
            hint={t('contribute.viaRoadsHint')}
            error={errorText('viaRoads')}
            rows={2}
          />
          <TextAreaField
            id="contribute-landmarks"
            label={t('contribute.landmarks')}
            value={draft.stopLandmarks.join('\n')}
            onChange={(value) => update('stopLandmarks', linesToList(value))}
            hint={t('contribute.landmarksHint')}
            error={errorText('stopLandmarks')}
            rows={4}
          />
          <TextField
            id="contribute-operator"
            label={t('contribute.operator')}
            value={draft.operator ?? ''}
            onChange={(value) => update('operator', value.trim() === '' ? null : value)}
            hint={t('contribute.operatorHint')}
            error={errorText('operator')}
          />
          <div className="grid gap-2 sm:grid-cols-3">
            <TextField
              id="contribute-headway-peak"
              label={t('contribute.headwayPeak')}
              value={draft.headwayPeakMin === null ? '' : String(draft.headwayPeakMin)}
              onChange={(value) => update('headwayPeakMin', parseNumber(value))}
              hint={t('contribute.numberHint')}
              error={errorText('headwayPeakMin')}
              type="number"
              inputMode="numeric"
            />
            <TextField
              id="contribute-headway-offpeak"
              label={t('contribute.headwayOffpeak')}
              value={draft.headwayOffpeakMin === null ? '' : String(draft.headwayOffpeakMin)}
              onChange={(value) => update('headwayOffpeakMin', parseNumber(value))}
              hint={t('contribute.numberHint')}
              error={errorText('headwayOffpeakMin')}
              type="number"
              inputMode="numeric"
            />
            <TextField
              id="contribute-typical-length"
              label={t('contribute.typicalLength')}
              value={draft.typicalLengthKm === null ? '' : String(draft.typicalLengthKm)}
              onChange={(value) => update('typicalLengthKm', parseNumber(value))}
              hint={t('contribute.numberHint')}
              error={errorText('typicalLengthKm')}
              type="number"
            />
          </div>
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
            <p className="mt-1 text-xs font-medium text-danger">{errorText('licenceAccepted')}</p>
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
              onClick={() => handle('copy')}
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
              onClick={() => handle('download')}
              className={`${SECONDARY_BUTTON_CLASS} flex-1`}
            >
              <Download aria-hidden="true" className="size-4" />
              {t('contribute.downloadYaml')}
            </button>
          </div>
        </div>

        {status !== null ? (
          <p
            role="status"
            aria-live="polite"
            className="flex items-center gap-1.5 text-sm font-medium text-ink"
          >
            <Check aria-hidden="true" className="size-4 shrink-0 text-brand" />
            {status}
          </p>
        ) : null}
        {error !== null ? (
          <p role="alert" className="text-sm font-medium text-danger">
            {error}
          </p>
        ) : null}
      </form>

      <section aria-labelledby="contribute-preview-heading" className="mt-5 px-5">
        <h2
          id="contribute-preview-heading"
          className="text-xs font-semibold uppercase tracking-wide text-ink-faint"
        >
          {t('contribute.preview')}
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-ink-soft">{t('contribute.previewHint')}</p>
        {preview.length > 0 ? (
          <pre
            // A scrollable region must be reachable by keyboard (axe
            // scrollable-region-focusable); the preview is text only, so it
            // takes focus itself.
            tabIndex={0}
            role="region"
            aria-label={t('contribute.preview')}
            className="mt-2 max-h-72 overflow-auto rounded-lg border border-line bg-white p-3 text-xs leading-relaxed text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            {preview}
          </pre>
        ) : (
          <p className="mt-2 text-xs text-ink-faint">{t('contribute.previewUnavailable')}</p>
        )}
      </section>

      <section aria-labelledby="contribute-how-heading" className="mt-5 px-5">
        <div className="rounded-lg border border-line bg-canvas px-4 py-3">
          <h2
            id="contribute-how-heading"
            className="text-xs font-semibold uppercase tracking-wide text-ink-faint"
          >
            {t('contribute.docsHeading')}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-ink-soft">{t('contribute.docsBody')}</p>
          <p className="mt-2 text-xs leading-relaxed text-ink-faint">{t('contribute.privacyNote')}</p>
        </div>
      </section>

      <Footer />
    </div>
  );
}
