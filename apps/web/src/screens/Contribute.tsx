/**
 * `/contribute` — the community route submission shell.
 *
 * Two flows share one page: a map-first three-step wizard for a brand-new route
 * (sketch stops on the persistent map, fill the details, then evidence and
 * send) and the original single-page form for corrections. A draft is validated
 * on the client before anything leaves the page; a valid draft can open a
 * prefilled GitHub issue, copy the YAML, or download it. The only network calls
 * are the stop-search typeahead: the app never writes data itself, and only stop
 * names — never coordinates or stop ids — travel in the submission.
 *
 * Panel detent: `half` on the wizard's sketch step so the map stays visible on
 * phones, `full` everywhere else (and a cold deep link paints `half` first via
 * `initialDetentFor`).
 */
import { ExternalLink, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Footer } from '../components/Footer';
import { AddRouteWizard } from '../components/contribute/AddRouteWizard';
import { CorrectionForm } from '../components/contribute/CorrectionForm';
import { FIELD_IDS, Fieldset, WIZARD_FIELD_IDS } from '../components/contribute/fields';
import { usePanelDetent } from '../components/Panel';
import { useScrollTopOnMount } from '../components/trip/useScrollTop';
import { useCopy } from '../i18n';
import { sketchRoute } from '../lib/api';
import {
  COMMUNITY_DOCS_PATH,
  buildCommunityIssueUrl,
  communityRepoUrl,
  draftToSubmissionYaml,
  validateCommunityDraft,
  type CommunityDraft,
  type CommunityKind,
} from '../lib/community';
import {
  endpointAutofill,
  fieldStep,
  firstInvalidStep,
  sketchEndpoints,
  stopFromName,
  stopsToLandmarks,
  type ContributeStep,
  type DraftStop,
} from '../lib/communityStops';
import { mapActions } from '../map/store';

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

/**
 * Community route submission: the add-route wizard or the correction form, then
 * a GitHub issue or an exported YAML file.
 */
export function Contribute() {
  const { t } = useCopy();
  const [draft, setDraft] = useState<CommunityDraft>(EMPTY_DRAFT);
  const [stops, setStops] = useState<DraftStop[]>([]);
  const [step, setStep] = useState<ContributeStep>('sketch');
  const [attempted, setAttempted] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pendingFocus, setPendingFocus] = useState<string | null>(null);

  const sketchFlow = draft.kind === 'route-add';
  /** The endpoint values the wizard last wrote itself; `null` means "still blank". */
  const autoEndpoints = useRef<[string, string] | null>(null);

  usePanelDetent(sketchFlow && step === 'sketch' ? 'half' : 'full');
  const scrollRef = useScrollTopOnMount(`contribute-${draft.kind}-${step}`);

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

  // The map sketch belongs to the add flow only: leaving it clears the map.
  useEffect(() => () => mapActions.reset(), [sketchFlow]);

  useEffect(() => {
    if (!sketchFlow) return;
    mapActions.showSketch(sketchEndpoints(stops));
  }, [sketchFlow, stops]);

  // The dashed connector becomes a street-following path once the BFF routes
  // the placed stops. Debounced and aborted on every edit, so a stale response
  // can never paint over a newer stop list; a failed or absent route leaves the
  // straight connector as the honest fallback. Typed stops have no coordinates,
  // so they are skipped as waypoints (the list still warns about them).
  useEffect(() => {
    if (!sketchFlow) return;
    const points = stops.flatMap((stop) =>
      stop.lat === null || stop.lon === null ? [] : [{ lat: stop.lat, lon: stop.lon }],
    );
    if (points.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      sketchRoute({ points }, controller.signal)
        .then(({ path }) => {
          if (!controller.signal.aborted) mapActions.setSketchPath(path);
        })
        .catch(() => {
          if (!controller.signal.aborted) mapActions.setSketchPath(null);
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [sketchFlow, stops]);

  // A failed submit that jumps steps focuses the field after the new step renders.
  useEffect(() => {
    if (pendingFocus === null) return;
    document.getElementById(pendingFocus)?.focus();
    setPendingFocus(null);
  }, [pendingFocus]);

  /**
   * Merge the stop list into the draft, following the autofilled endpoints
   * while untouched. `endpointAutofill` is pure, and the ref is written before
   * the state update, so a StrictMode double-invoked updater cannot corrupt the
   * follow tracking.
   */
  function applyStops(nextStops: DraftStop[]): void {
    const fill = endpointAutofill(draft.endpoints, autoEndpoints.current, nextStops);
    autoEndpoints.current = fill.auto;
    setStops(nextStops);
    setDraft((current) => ({
      ...current,
      stopLandmarks: stopsToLandmarks(nextStops),
      ...(fill.follows ? { endpoints: fill.endpoints } : {}),
    }));
    setStatus(null);
    setError(null);
    setCopied(false);
  }

  function update<K extends keyof CommunityDraft>(key: K, value: CommunityDraft[K]): void {
    setDraft((current) => ({ ...current, [key]: value }));
    setStatus(null);
    setError(null);
    setCopied(false);
  }

  function kindChange(kind: CommunityKind): void {
    if (kind === draft.kind) return;
    setStatus(null);
    setError(null);
    setCopied(false);
    setAttempted(false);
    if (kind === 'route-correction') {
      setDraft((current) => ({ ...current, kind }));
      return;
    }
    // Becoming an add: keep the stops the wizard already has, or repopulate the
    // correction's landmark names as unplaced stops (including when the rider
    // edited them while in correction mode, so nothing typed is dropped).
    const stopNames = stopsToLandmarks(stops);
    const landmarksEdited =
      draft.stopLandmarks.length !== stopNames.length ||
      draft.stopLandmarks.some((name, index) => name !== stopNames[index]);
    const seeded: DraftStop[] =
      stops.length > 0 && !landmarksEdited
        ? stops
        : draft.stopLandmarks.flatMap((name) => {
            const stop = stopFromName(name);
            return stop === null ? [] : [stop];
          });
    const fill = endpointAutofill(draft.endpoints, autoEndpoints.current, seeded);
    autoEndpoints.current = fill.auto;
    setStops(seeded);
    setDraft((current) => ({
      ...current,
      kind,
      stopLandmarks: stopsToLandmarks(seeded),
      ...(fill.follows ? { endpoints: fill.endpoints } : {}),
    }));
  }

  function focusFirstInvalid(current: ReturnType<typeof validateCommunityDraft>): void {
    if (draft.kind === 'route-add') {
      const target = firstInvalidStep(draft);
      if (target === null) return;
      setStep(target);
      const first = current.find((entry) => fieldStep(entry.field) === target);
      const id = first === undefined ? undefined : WIZARD_FIELD_IDS[first.field];
      setPendingFocus(id ?? null);
      return;
    }
    const first = current[0];
    const id = first === undefined ? undefined : FIELD_IDS[first.field];
    if (id !== undefined) document.getElementById(id)?.focus();
  }

  function handle(action: 'issue' | 'copy' | 'download'): void {
    const current = validateCommunityDraft(draft);
    if (current.length > 0) {
      setAttempted(true);
      setStatus(null);
      setError(null);
      focusFirstInvalid(current);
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

      <div className="mt-3 flex flex-col gap-4 px-5">
        <Fieldset legend={t('contribute.kindLegend')}>
          <div className="flex flex-col gap-2 sm:flex-row">
            {(['route-add', 'route-correction'] as const).map((kind) => (
              <label
                key={kind}
                className="flex min-h-12 flex-1 items-center gap-2 rounded-md border border-line px-3 text-sm text-ink has-[:checked]:border-brand has-[:checked]:bg-white"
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

        {sketchFlow ? (
          <AddRouteWizard
            step={step}
            draft={draft}
            stops={stops}
            errors={errors}
            attempted={attempted}
            status={status}
            error={error}
            copied={copied}
            preview={preview}
            onStep={setStep}
            onUpdate={update}
            onStops={applyStops}
            onAction={handle}
          />
        ) : (
          <CorrectionForm
            draft={draft}
            update={update}
            errors={errors}
            attempted={attempted}
            status={status}
            error={error}
            copied={copied}
            preview={preview}
            onAction={handle}
          />
        )}
      </div>

      {!sketchFlow ? (
        <section aria-labelledby="contribute-how-heading" className="mt-5 px-5">
          <div className="rounded-lg border border-line bg-canvas px-4 py-3">
            <h2
              id="contribute-how-heading"
              className="text-xs font-semibold uppercase tracking-wide text-ink-faint"
            >
              {t('contribute.docsHeading')}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-ink-soft">{t('contribute.docsBody')}</p>
            <p className="mt-2 text-xs leading-relaxed text-ink-faint">
              {t('contribute.privacyNote')}
            </p>
          </div>
        </section>
      ) : null}

      <Footer />
    </div>
  );
}
