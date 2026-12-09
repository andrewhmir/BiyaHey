/**
 * `/contribute` — the community route submission shell.
 *
 * Two flows share one page and one persistent map. Adding a route sketches a
 * line (start, stops, end) directly on the map, then fills the details, then
 * sends. Correcting a route starts by finding that route in the published
 * catalog, then asks what is wrong before showing any field. A draft is
 * validated on the client before anything leaves the page; a valid draft can
 * open a prefilled GitHub issue, copy the YAML, or download it. Only stop names
 * travel in the submission — coordinates, stop ids and pins stay in UI state.
 *
 * Panel detent: `peek` while the map reticle is open, `half` on the add flow's
 * line step so the map stays visible on phones, `full` everywhere else.
 */
import type { PinnedPlaceDto, RouteIndexEntryDto } from '@biyahey/shared';
import { ExternalLink, Route, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Footer } from '../components/Footer';
import { AddRouteWizard } from '../components/contribute/AddRouteWizard';
import { CorrectionForm } from '../components/contribute/CorrectionForm';
import { Fieldset, WIZARD_FIELD_IDS } from '../components/contribute/fields';
import { usePanelDetent } from '../components/Panel';
import { useScrollTopOnMount } from '../components/trip/useScrollTop';
import { useCopy } from '../i18n';
import { reverseGeocode, sketchRoute } from '../lib/api';
import {
  COMMUNITY_DOCS_PATH,
  buildCommunityIssueUrl,
  clearFieldsForScopes,
  communityRepoUrl,
  CORRECTION_SCOPES,
  draftToSubmissionYaml,
  validateCommunityDraft,
  type CommunityDraft,
  type CommunityKind,
  type CorrectionScope,
} from '../lib/community';
import {
  EMPTY_LINE,
  MAX_COMMUNITY_STOPS,
  clearSlot,
  contributeSteps,
  fieldStep,
  firstInvalidStep,
  isDuplicateStop,
  lineToLandmarks,
  lineToSketchPins,
  placeAt,
  slotStop,
  stopFromName,
  stopFromPin,
  type ContributeStep,
  type DraftStop,
  type RouteLine,
  type SlotRef,
} from '../lib/communityStops';
import { mapActions, useMapState } from '../map/store';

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
 * The slot after `slot` finishes: after the start comes the end (the shortest
 * path to a usable route), after the end the end stays open, and after a stop the
 * next new stop is offered unless the end is still missing.
 */
function advance(line: RouteLine, slot: SlotRef): SlotRef {
  if (slot.kind === 'start') return line.end === null ? { kind: 'end' } : slot;
  if (slot.kind === 'end') return slot;
  if (line.end === null) return { kind: 'end' };
  return { kind: 'stop', index: line.stops.length };
}

/**
 * Community route submission: the add-route line/detail flow or the correction
 * finder/fixer flow, then a GitHub issue or an exported YAML file.
 */
export function Contribute() {
  const { t } = useCopy();
  const [draft, setDraft] = useState<CommunityDraft>(EMPTY_DRAFT);
  const [line, setLine] = useState<RouteLine>(EMPTY_LINE);
  const [active, setActive] = useState<SlotRef>({ kind: 'start' });
  const [picked, setPicked] = useState<RouteIndexEntryDto | null>(null);
  const [scope, setScope] = useState<readonly CorrectionScope[]>([]);
  const [step, setStep] = useState<ContributeStep>('sketch');
  const [attempted, setAttempted] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pendingFocus, setPendingFocus] = useState<string | null>(null);

  const mapState = useMapState();
  const picking = mapState.pick.active;
  const addFlow = draft.kind === 'route-add';
  const consumedPick = useRef(0);

  usePanelDetent(picking ? 'peek' : addFlow && step === 'sketch' ? 'half' : 'full');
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

  // Leaving the screen clears the map; the correction flow never draws a sketch.
  useEffect(() => () => mapActions.reset(), []);
  useEffect(() => {
    if (!addFlow) {
      mapActions.reset();
      return;
    }
    mapActions.showSketch(lineToSketchPins(line));
  }, [addFlow, line]);

  // The dashed connector becomes a street-following path once the BFF routes the
  // placed points. Debounced and aborted on every edit, so a stale response can
  // never paint over a newer line; a failure leaves the straight connector.
  useEffect(() => {
    if (!addFlow) return;
    const pins = lineToSketchPins(line);
    if (pins.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      sketchRoute({ points: pins.map(({ lat, lon }) => ({ lat, lon })) }, controller.signal)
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
  }, [addFlow, line]);

  // Reticle mode: name whatever the crosshair points at, once the map settles.
  const pickCenter = mapState.pick.center;
  useEffect(() => {
    if (!picking || pickCenter === null) return;
    const center = pickCenter;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      reverseGeocode(center, controller.signal).then(
        (place) => {
          if (!controller.signal.aborted) {
            mapActions.setPickLabel({ name: place.name, locality: place.locality });
          }
        },
        () => {
          if (!controller.signal.aborted) mapActions.setPickLabel(null);
        },
      );
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [picking, pickCenter]);

  // A confirmed pick becomes the stop in the open slot, then the store's one-shot
  // result is consumed so a re-render cannot place it twice.
  const pickResult = mapState.pick.result;
  useEffect(() => {
    if (pickResult === null || pickResult.seq === consumedPick.current) return;
    consumedPick.current = pickResult.seq;
    const place: PinnedPlaceDto = {
      lat: pickResult.lat,
      lon: pickResult.lon,
      name: pickResult.name,
      locality: pickResult.locality,
    };
    placeStop(stopFromPin(place));
    mapActions.clearPickResult();
    // One-shot on purpose: depending on placeStop would re-run per keystroke.
  }, [pickResult]);

  // A failed submit that jumps steps focuses the field after the new step renders.
  useEffect(() => {
    if (pendingFocus === null) return;
    document.getElementById(pendingFocus)?.focus();
    setPendingFocus(null);
  }, [pendingFocus]);

  /** Keep the draft's names, endpoints and map pins in step with the line. */
  function applyLine(next: RouteLine): void {
    setLine(next);
    setDraft((current) => ({
      ...current,
      stopLandmarks: lineToLandmarks(next),
      endpoints: [next.start?.name ?? '', next.end?.name ?? ''],
    }));
    setStatus(null);
    setError(null);
    setCopied(false);
  }

  function placeStop(stop: DraftStop): void {
    if (isDuplicateStop(line, stop)) {
      setStatus(t('contribute.stopDuplicate'));
      return;
    }
    if (active.kind === 'stop' && line.stops.length >= MAX_COMMUNITY_STOPS) {
      setStatus(t('contribute.stopLimit', { count: MAX_COMMUNITY_STOPS }));
      return;
    }
    const next = placeAt(line, active, stop);
    applyLine(next);
    setActive(advance(next, active));
  }

  function update<K extends keyof CommunityDraft>(key: K, value: CommunityDraft[K]): void {
    setDraft((current) => ({ ...current, [key]: value }));
    setStatus(null);
    setError(null);
    setCopied(false);
  }

  function changeKind(kind: CommunityKind): void {
    if (kind === draft.kind) return;
    setStatus(null);
    setError(null);
    setCopied(false);
    setAttempted(false);
    setPicked(null);
    setScope([]);
    setStep(contributeSteps(kind)[0] ?? 'sketch');
    if (kind === 'route-add') {
      // Carry the correction's landmark names back onto the line, so nothing
      // typed in the other flow is lost.
      const names = draft.stopLandmarks;
      const seeded: RouteLine = {
        start: names.length > 0 ? (stopFromName(names[0] ?? '') ?? null) : null,
        stops: names.slice(1, -1).flatMap((name) => {
          const stop = stopFromName(name);
          return stop === null ? [] : [stop];
        }),
        end: names.length > 1 ? (stopFromName(names[names.length - 1] ?? '') ?? null) : null,
      };
      setDraft((current) => ({
        ...current,
        kind,
        stopLandmarks: lineToLandmarks(seeded),
        endpoints: [seeded.start?.name ?? '', seeded.end?.name ?? ''],
      }));
      setLine(seeded);
      setActive(seeded.start === null ? { kind: 'start' } : { kind: 'end' });
      return;
    }
    // The correction patch starts empty: every field is "unchanged" until the
    // rider types, and the picked route's values are only placeholders.
    setDraft((current) => ({ ...clearFieldsForScopes(current, CORRECTION_SCOPES), kind }));
  }

  function pickRoute(entry: RouteIndexEntryDto): void {
    setPicked(entry);
    setScope([]);
    setAttempted(false);
    setDraft((current) => ({
      ...clearFieldsForScopes(current, CORRECTION_SCOPES),
      mode: entry.mode,
      code: entry.code,
    }));
  }

  function changeScope(next: readonly CorrectionScope[]): void {
    const removed = scope.filter((entry) => !next.includes(entry));
    setScope(next);
    if (removed.length > 0) setDraft((current) => clearFieldsForScopes(current, removed));
  }

  function focusFirstInvalid(current: ReturnType<typeof validateCommunityDraft>): void {
    if (addFlow) {
      const target = firstInvalidStep(draft.kind, draft);
      if (target === null) return;
      setStep(target);
      const first = current.find((entry) => fieldStep(draft.kind, entry.field) === target);
      const id = first === undefined ? undefined : WIZARD_FIELD_IDS[first.field];
      if (target === 'sketch') setActive({ kind: 'start' });
      setPendingFocus(id ?? null);
      return;
    }
    const first = current[0];
    const id = first === undefined ? undefined : WIZARD_FIELD_IDS[first.field];
    if (id !== undefined) {
      setStep('fix');
      setPendingFocus(id);
    }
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
                className="flex min-h-12 flex-1 flex-col gap-0.5 rounded-md border border-line px-3 py-2 has-[:checked]:border-brand has-[:checked]:bg-white"
              >
                <span className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <input
                    type="radio"
                    name="contribute-kind"
                    checked={draft.kind === kind}
                    onChange={() => changeKind(kind)}
                    className="size-4 accent-brand"
                  />
                  {t(kind === 'route-add' ? 'contribute.kindAdd' : 'contribute.kindCorrection')}
                </span>
                <span className="pl-6 text-xs leading-relaxed text-ink-faint">
                  {t(kind === 'route-add' ? 'contribute.kindAddBody' : 'contribute.kindCorrectionBody')}
                </span>
              </label>
            ))}
          </div>
        </Fieldset>

        {addFlow ? (
          <AddRouteWizard
            step={step}
            draft={draft}
            line={line}
            active={active}
            errors={errors}
            attempted={attempted}
            status={status}
            error={error}
            copied={copied}
            preview={preview}
            picking={picking}
            onStep={setStep}
            onUpdate={update}
            onLine={applyLine}
            onActive={setActive}
            onAddStop={() => setActive({ kind: 'stop', index: line.stops.length })}
            onPickStop={placeStop}
            onRename={(name) => {
              const stop = slotStop(line, active);
              const trimmed = name.trim();
              if (stop === null || trimmed.length === 0) return;
              applyLine(placeAt(line, active, { ...stop, name: trimmed, label: trimmed }));
            }}
            onClearStop={() => applyLine(clearSlot(line, active))}
            onDropPin={() => mapActions.beginPick(lastKnownCenter(line) ?? MANILA_CENTER)}
            onAction={handle}
          />
        ) : (
          <CorrectionForm
            step={step}
            draft={draft}
            picked={picked}
            scope={scope}
            errors={errors}
            attempted={attempted}
            status={status}
            error={error}
            copied={copied}
            preview={preview}
            onStep={setStep}
            onUpdate={update}
            onScope={changeScope}
            onPick={pickRoute}
            onClearPick={() => setPicked(null)}
            onAddInstead={() => changeKind('route-add')}
            onAction={handle}
          />
        )}
      </div>

      {!addFlow ? (
        <section aria-labelledby="contribute-how-heading" className="mt-5 px-5">
          <div className="rounded-lg border border-line bg-canvas px-4 py-3">
            <h2
              id="contribute-how-heading"
              className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-ink-faint"
            >
              <Route aria-hidden="true" className="size-3" />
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

/** Where the reticle opens: the last placed point, so a rider starts near the route. */
function lastKnownCenter(line: RouteLine): { lat: number; lon: number } | null {
  const placed = lineToSketchPins(line);
  const last = placed[placed.length - 1];
  return last === undefined ? null : { lat: last.lat, lon: last.lon };
}

/** Metro Manila, the default map centre, as a reticle starting point. */
const MANILA_CENTER = { lat: 14.5995, lon: 120.9842 };
