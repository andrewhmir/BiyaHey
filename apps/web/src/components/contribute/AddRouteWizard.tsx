/**
 * The add-route wizard: three steps (sketch stops on the map, route details,
 * evidence and send) with a stepper, per-step validation and a single form so
 * Enter advances a step or submits on the last one.
 *
 * Step 1 asks the shell for the `half` panel detent so the persistent map stays
 * visible on phones. Validation that a later step depends on is enforced by the
 * stepper (`canOpenStep`) and by `Next`, and a submit with an earlier invalid
 * step is redirected by the shell to that step.
 */
import { ArrowLeft, ArrowRight, Check, Copy, Download, Github } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useCopy } from '../../i18n';
import type { CommunityDraft, CommunityDraftError } from '../../lib/community';
import {
  CONTRIBUTE_STEPS,
  canOpenStep,
  fieldStep,
  stepErrors,
  type ContributeStep,
  type DraftStop,
} from '../../lib/communityStops';
import {
  Fieldset,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  StatusLine,
  TextAreaField,
  TextField,
  WIZARD_FIELD_IDS,
  draftErrorText,
} from './fields';
import { Preview } from './Preview';
import { RouteFields } from './RouteFields';
import { StopBuilder } from './StopBuilder';

/** Stepper label for each step. */
const STEP_LABEL_KEYS: Record<ContributeStep, string> = {
  sketch: 'contribute.stepSketch',
  details: 'contribute.stepDetails',
  send: 'contribute.stepSend',
};

export interface AddRouteWizardProps {
  step: ContributeStep;
  draft: CommunityDraft;
  stops: readonly DraftStop[];
  errors: readonly CommunityDraftError[];
  /** A submit was attempted, so every step's errors may show. */
  attempted: boolean;
  status: string | null;
  error: string | null;
  copied: boolean;
  preview: string;
  onStep: (step: ContributeStep) => void;
  onUpdate: <K extends keyof CommunityDraft>(key: K, value: CommunityDraft[K]) => void;
  onStops: (stops: DraftStop[]) => void;
  onAction: (action: 'issue' | 'copy' | 'download') => void;
}

/** The three-step wizard body for a new route. */
export function AddRouteWizard({
  step,
  draft,
  stops,
  errors,
  attempted,
  status,
  error,
  copied,
  preview,
  onStep,
  onUpdate,
  onStops,
  onAction,
}: AddRouteWizardProps) {
  const { t } = useCopy();
  const [attemptedSteps, setAttemptedSteps] = useState<readonly ContributeStep[]>([]);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const lastStep = useRef<ContributeStep>(step);

  // Moving between steps scrolls the panel to the new step; focus must follow,
  // or a keyboard user is left on the old (now off-screen or unmounted) button.
  useEffect(() => {
    if (lastStep.current === step) return;
    lastStep.current = step;
    headingRef.current?.focus();
  }, [step]);

  const index = CONTRIBUTE_STEPS.indexOf(step);
  const previous = CONTRIBUTE_STEPS[index - 1];
  const next = CONTRIBUTE_STEPS[index + 1];

  const showErrors = (target: ContributeStep): boolean =>
    attempted || attemptedSteps.includes(target);
  const errorText = (field: string): string | undefined =>
    draftErrorText(errors, field, showErrors(fieldStep(field)), t);

  /** Validate the current step, then advance; a dirty step reveals its errors. */
  function goNext(): void {
    if (next === undefined) return;
    const problems = stepErrors(draft, step);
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

  return (
    <div className="flex flex-col gap-4">
      <nav aria-label={t('contribute.stepperLabel')}>
        <ol className="flex list-none gap-1 rounded-lg border border-line bg-white p-1">
          {CONTRIBUTE_STEPS.map((entry, entryIndex) => {
            const open = canOpenStep(draft, entry);
            const current = entry === step;
            return (
              <li key={entry} className="min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => {
                    if (open) onStep(entry);
                  }}
                  disabled={!open}
                  aria-current={current ? 'step' : undefined}
                  aria-disabled={!open}
                  className={`flex min-h-12 w-full flex-col items-center justify-center gap-0.5 rounded-md px-2 text-xs font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${
                    current
                      ? 'bg-brand text-white'
                      : open
                        ? 'text-ink-soft hover:bg-canvas'
                        : 'text-ink-faint'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`flex size-5 items-center justify-center rounded-full text-[10px] ${
                      current ? 'bg-white text-brand' : 'bg-canvas text-ink-soft'
                    }`}
                  >
                    {entryIndex + 1}
                  </span>
                  {t(STEP_LABEL_KEYS[entry])}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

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
                {t('contribute.sketchTitle')}
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-ink-soft">
                {t('contribute.sketchIntro')}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-ink-faint">
                {t('contribute.sketchLegend')}
              </p>
            </div>
            <StopBuilder
              stops={stops}
              onChange={onStops}
              errors={errors}
              showErrors={showErrors('sketch')}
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
                endpointsHint={t('contribute.endpointsAutofillHint')}
              />
            </Fieldset>
          </section>
        ) : null}

        {step === 'send' ? (
          <section aria-labelledby="contribute-step-heading" className="flex flex-col gap-4">
            <div>
              <h2
                id="contribute-step-heading"
                ref={headingRef}
                tabIndex={-1}
                className="text-base font-semibold text-ink focus:outline-none"
              >
                {t('contribute.sendTitle')}
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-ink-soft">
                {t('contribute.sendIntro')}
              </p>
            </div>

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
                  <span className="block text-sm font-medium text-ink">
                    {t('contribute.licence')}
                  </span>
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
              <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                {t('contribute.whatNextBody')}
              </p>
              <p className="mt-2 text-xs leading-relaxed text-ink-faint">
                {t('contribute.privacyNote')}
              </p>
            </div>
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
