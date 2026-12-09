import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useCopy } from '../../i18n';
import type { CommunityDraft, CommunityDraftError } from '../../lib/community';
import {
  canOpenStep,
  contributeSteps,
  fieldStep,
  lineStops,
  stepErrors,
  type ContributeStep,
  type DraftStop,
  type RouteLine,
  type SlotRef,
} from '../../lib/communityStops';
import {
  Fieldset,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  WIZARD_FIELD_IDS,
  draftErrorText,
} from './fields';
import { PlaceComposer } from './PlaceComposer';
import { RouteFields, ServiceFields } from './RouteFields';
import { SendStep } from './SendStep';
import { StepNav } from './StepNav';
import { StopRibbon } from './StopRibbon';

/**
 * The add-route flow: sketch the line, add the details, send.
 *
 * Step one is the whole route as a picture — Start, the stops, End — with one
 * composer for whichever slot is open, so the rider never faces three search
 * boxes at once. The panel asks for `half` on that step, which keeps the
 * persistent map visible while the stops are placed. The optional service
 * fields are deferred into a disclosure on step two: a rider who only knows the
 * terminals and the route number is not blocked by headway they have never seen.
 */

export interface AddRouteWizardProps {
  step: ContributeStep;
  draft: CommunityDraft;
  line: RouteLine;
  /** The slot the composer is editing. */
  active: SlotRef;
  errors: readonly CommunityDraftError[];
  attempted: boolean;
  status: string | null;
  error: string | null;
  copied: boolean;
  preview: string;
  /** True while the map is in reticle mode. */
  picking: boolean;
  onStep: (step: ContributeStep) => void;
  onUpdate: <K extends keyof CommunityDraft>(key: K, value: CommunityDraft[K]) => void;
  onLine: (line: RouteLine) => void;
  onActive: (slot: SlotRef) => void;
  onAddStop: () => void;
  onPickStop: (stop: DraftStop) => void;
  onRename: (name: string) => void;
  onClearStop: () => void;
  onDropPin: () => void;
  onAction: (action: 'issue' | 'copy' | 'download') => void;
}

export function AddRouteWizard({
  step,
  draft,
  line,
  active,
  errors,
  attempted,
  status,
  error,
  copied,
  preview,
  picking,
  onStep,
  onUpdate,
  onLine,
  onActive,
  onAddStop,
  onPickStop,
  onRename,
  onClearStop,
  onDropPin,
  onAction,
}: AddRouteWizardProps) {
  const { t } = useCopy();
  const [attemptedSteps, setAttemptedSteps] = useState<readonly ContributeStep[]>([]);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const lastStep = useRef<ContributeStep>(step);
  const steps = contributeSteps(draft.kind);
  const index = steps.indexOf(step);
  const previous = steps[index - 1];
  const next = steps[index + 1];

  // Moving between steps scrolls the panel to the new step; focus must follow or
  // a keyboard user is left on a button that no longer exists.
  useEffect(() => {
    if (lastStep.current === step) return;
    lastStep.current = step;
    headingRef.current?.focus();
  }, [step]);

  const showErrors = (target: ContributeStep): boolean =>
    attempted || attemptedSteps.includes(target);
  const errorText = (field: string): string | undefined =>
    draftErrorText(errors, field, showErrors(fieldStep(draft.kind, field)), t);

  /** Validate the current step, then advance; a dirty step reveals its errors. */
  function goNext(): void {
    if (next === undefined) return;
    const problems = stepErrors(draft.kind, draft, step);
    if (problems.length > 0) {
      setAttemptedSteps((current) =>
        current.includes(step) ? current : [...current, step],
      );
      const first = problems[0];
      const target = first === undefined ? undefined : WIZARD_FIELD_IDS[first.field];
      if (target !== undefined) document.getElementById(target)?.focus();
      return;
    }
    onStep(next);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (step === 'send') {
      onAction('issue');
    } else {
      goNext();
    }
  }

  const placed = lineStops(line);

  return (
    <div className="flex flex-col gap-4">
      <StepNav
        steps={steps}
        current={step}
        canOpen={(target) => canOpenStep(draft.kind, draft, target, false)}
        onStep={onStep}
      />

      <form
        onSubmit={onSubmit}
        aria-describedby="contribute-intro"
        className="flex flex-col gap-4"
        noValidate
      >
        {step === 'sketch' ? (
          <section aria-labelledby="contribute-step-heading" className="flex flex-col gap-3">
            <div>
              <h2
                id="contribute-step-heading"
                ref={headingRef}
                tabIndex={-1}
                className="text-base font-semibold text-ink focus:outline-none"
              >
                {t('contribute.lineTitle')}
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-ink-soft">
                {t('contribute.lineIntro')}
              </p>
            </div>
            <StopRibbon
              line={line}
              active={active}
              onActive={onActive}
              onLine={onLine}
              onAddStop={onAddStop}
              errors={errors}
              showErrors={showErrors('sketch')}
            />
            <PlaceComposer
              slot={active}
              current={
                active.kind === 'stop'
                  ? (line.stops[active.index] ?? null)
                  : active.kind === 'start'
                    ? line.start
                    : line.end
              }
              near={nearPoint(line)}
              onPick={onPickStop}
              onRename={onRename}
              onClear={onClearStop}
              onDropPin={onDropPin}
              busy={picking}
            />
          </section>
        ) : null}

        {step === 'details' ? (
          <section aria-labelledby="contribute-step-heading" className="flex flex-col gap-3">
            <div>
              <h2
                id="contribute-step-heading"
                ref={headingRef}
                tabIndex={-1}
                className="text-base font-semibold text-ink focus:outline-none"
              >
                {t('contribute.detailsTitle')}
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-ink-soft">
                {t('contribute.detailsIntro')}
              </p>
            </div>
            <Fieldset legend={t('contribute.vehicleLegend')}>
              <RouteFields
                draft={draft}
                update={onUpdate}
                errorText={errorText}
                correction={false}
                endpointsDerived={{ from: line.start?.name ?? '', to: line.end?.name ?? '' }}
                showService={false}
              />
            </Fieldset>
            <details className="rounded-lg border border-line bg-white px-4 py-1">
              <summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold text-brand focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
                {t('contribute.detailsMore')}
              </summary>
              <p className="text-xs leading-relaxed text-ink-faint">
                {t('contribute.detailsMoreHint')}
              </p>
              <div className="mt-2 flex flex-col gap-3">
                <ServiceFields draft={draft} update={onUpdate} errorText={errorText} />
              </div>
            </details>
          </section>
        ) : null}

        {step === 'send' ? (
          <section aria-labelledby="contribute-step-heading" className="flex flex-col gap-3">
            <h2
              id="contribute-step-heading"
              ref={headingRef}
              tabIndex={-1}
              className="text-base font-semibold text-ink focus:outline-none"
            >
              {t('contribute.sendTitle')}
            </h2>
            <SendStep
              draft={draft}
              errors={errors}
              attempted={attempted}
              status={status}
              error={error}
              copied={copied}
              preview={preview}
              onUpdate={onUpdate}
              onAction={onAction}
              summary={
                <div className="rounded-lg border border-line bg-canvas px-4 py-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
                    {t('contribute.stepSketch')}
                  </p>
                  <ol className="mt-1 flex list-none flex-col gap-1">
                    {placed.map((stop, position) => (
                      <li key={`${stop.id}-${position}`} className="flex items-center gap-2 text-sm">
                        <span
                          aria-hidden="true"
                          className="flex size-5 shrink-0 items-center justify-center rounded-full bg-brand text-[10px] font-semibold text-white"
                        >
                          {position + 1}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-ink">{stop.name}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              }
            />
          </section>
        ) : null}

        {step !== 'send' ? (
          <div className="flex flex-col gap-2 sm:flex-row-reverse">
            <button type="submit" className={`${PRIMARY_BUTTON_CLASS} flex-1`}>
              {t('contribute.next')}
              <ArrowRight aria-hidden="true" className="size-4" />
            </button>
            {previous !== undefined ? (
              <button
                type="button"
                onClick={() => onStep(previous)}
                className={`${SECONDARY_BUTTON_CLASS} flex-1`}
              >
                <ArrowLeft aria-hidden="true" className="size-4" />
                {t('common.back')}
              </button>
            ) : null}
          </div>
        ) : null}
      </form>
    </div>
  );
}

/** Bias the composer's search towards the last placed point. */
function nearPoint(line: RouteLine): { lat: number; lon: number } | undefined {
  const placed = lineStops(line).filter((stop) => stop.lat !== null && stop.lon !== null);
  const last = placed[placed.length - 1];
  return last !== undefined && last.lat !== null && last.lon !== null
    ? { lat: last.lat, lon: last.lon }
    : undefined;
}
