import type { RouteIndexEntryDto } from '@biyahey/shared';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useCopy } from '../../i18n';
import type { CommunityDraft, CommunityDraftError } from '../../lib/community';
import {
  CORRECTION_SCOPES,
  changedScopes,
  type CorrectionScope,
} from '../../lib/community';
import {
  canOpenStep,
  contributeSteps,
  fieldStep,
  stepErrors,
  type ContributeStep,
} from '../../lib/communityStops';
import {
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  TextAreaField,
  TextField,
  WIZARD_FIELD_IDS,
  draftErrorText,
  linesToList,
} from './fields';
import { routeModeKey } from '../../lib/routePicker';
import { RoutePicker } from './RoutePicker';
import { ServiceFields } from './RouteFields';
import { SendStep } from './SendStep';
import { StepNav } from './StepNav';

/**
 * The correction flow: find the route, say what is wrong, send.
 *
 * Step one is a search over the published route catalog, because a rider knows
 * "T2114, Almar–Ever Gotesco" long before they know the route's registry code.
 * Step two asks *what* is wrong before showing any field: the ticked categories
 * decide which inputs appear, and every input starts blank with the route's
 * current value as a placeholder, so the submission patch contains only what the
 * rider actually changed.
 */

export interface CorrectionFormProps {
  step: ContributeStep;
  draft: CommunityDraft;
  picked: RouteIndexEntryDto | null;
  scope: readonly CorrectionScope[];
  errors: readonly CommunityDraftError[];
  attempted: boolean;
  status: string | null;
  error: string | null;
  copied: boolean;
  preview: string;
  onStep: (step: ContributeStep) => void;
  onUpdate: <K extends keyof CommunityDraft>(key: K, value: CommunityDraft[K]) => void;
  onScope: (scope: readonly CorrectionScope[]) => void;
  onPick: (entry: RouteIndexEntryDto) => void;
  onClearPick: () => void;
  onAddInstead: () => void;
  onAction: (action: 'issue' | 'copy' | 'download') => void;
}

export function CorrectionForm({
  step,
  draft,
  picked,
  scope,
  errors,
  attempted,
  status,
  error,
  copied,
  preview,
  onStep,
  onUpdate,
  onScope,
  onPick,
  onClearPick,
  onAddInstead,
  onAction,
}: CorrectionFormProps) {
  const { t } = useCopy();
  const [attemptedSteps, setAttemptedSteps] = useState<readonly ContributeStep[]>([]);
  const [scopeError, setScopeError] = useState(false);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const lastStep = useRef<ContributeStep>(step);
  const steps = contributeSteps(draft.kind);
  const index = steps.indexOf(step);
  const previous = steps[index - 1];
  const next = steps[index + 1];

  useEffect(() => {
    if (lastStep.current === step) return;
    lastStep.current = step;
    headingRef.current?.focus();
  }, [step]);

  const showErrors = (target: ContributeStep): boolean =>
    attempted || attemptedSteps.includes(target);
  const errorText = (field: string): string | undefined =>
    draftErrorText(errors, field, showErrors(fieldStep(draft.kind, field)), t);

  const toggleScope = (target: CorrectionScope) => {
    const nextScope = scope.includes(target)
      ? scope.filter((entry) => entry !== target)
      : [...scope, target];
    setScopeError(false);
    onScope(nextScope);
  };

  function goNext(): void {
    if (next === undefined) return;
    if (step === 'fix' && scope.length === 0) {
      setScopeError(true);
      return;
    }
    const problems = stepErrors(draft.kind, draft, step);
    if (problems.length > 0) {
      setAttemptedSteps((current) => (current.includes(step) ? current : [...current, step]));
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

  const has = (target: CorrectionScope): boolean => scope.includes(target);
  const changed = changedScopes(draft);

  return (
    <div className="flex flex-col gap-4">
      <StepNav
        steps={steps}
        current={step}
        canOpen={(target) => canOpenStep(draft.kind, draft, target, picked !== null)}
        onStep={onStep}
      />

      <form
        onSubmit={onSubmit}
        aria-describedby="contribute-intro"
        className="flex flex-col gap-4"
        noValidate
      >
        {step === 'find' ? (
          <section aria-labelledby="contribute-step-heading" className="flex flex-col gap-3">
            <div>
              <h2
                id="contribute-step-heading"
                ref={headingRef}
                tabIndex={-1}
                className="text-base font-semibold text-ink focus:outline-none"
              >
                {t('contribute.findTitle')}
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-ink-soft">
                {t('contribute.findIntro')}
              </p>
            </div>
            <RoutePicker
              picked={picked}
              onPick={onPick}
              onClearPick={onClearPick}
              onAddInstead={onAddInstead}
              onNext={() => onStep('fix')}
            />
          </section>
        ) : null}

        {step === 'fix' ? (
          <section aria-labelledby="contribute-step-heading" className="flex flex-col gap-3">
            <div>
              <h2
                id="contribute-step-heading"
                ref={headingRef}
                tabIndex={-1}
                className="text-base font-semibold text-ink focus:outline-none"
              >
                {t('contribute.scopeTitle')}
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-ink-soft">{t('contribute.keepHint')}</p>
            </div>

            {picked !== null ? (
              <div className="flex items-start gap-2 rounded-lg border border-line bg-canvas px-4 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
                    {t('contribute.stepFix')}
                  </p>
                  <p className="truncate text-sm font-semibold text-ink">
                    {t(routeModeKey(picked.mode))} {draft.code}
                  </p>
                  <p className="truncate text-xs text-ink-soft">{picked.name}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClearPick();
                    onStep('find');
                  }}
                  className="min-h-12 shrink-0 text-xs font-semibold text-brand underline underline-offset-2"
                >
                  {t('contribute.targetChange')}
                </button>
              </div>
            ) : null}

            <div className="flex flex-col gap-2">
              {CORRECTION_SCOPES.map((entry) => (
                <label
                  key={entry}
                  className="flex min-h-12 items-center gap-2 rounded-md border border-line px-3 text-sm text-ink has-[:checked]:border-brand has-[:checked]:bg-white"
                >
                  <input
                    type="checkbox"
                    checked={has(entry)}
                    onChange={() => toggleScope(entry)}
                    className="size-4 accent-brand"
                  />
                  {t(scopeLabelKey(entry))}
                </label>
              ))}
              {scopeError ? (
                <p role="alert" className="text-xs font-medium text-danger">
                  {t('contribute.scopeRequired')}
                </p>
              ) : null}
            </div>

            {has('name') ? (
              <div className="flex flex-col gap-3 rounded-lg border border-line bg-white px-4 py-3">
                <TextField
                  id="contribute-name"
                  label={t('contribute.name')}
                  value={draft.name}
                  onChange={(value) => onUpdate('name', value)}
                  hint={t('contribute.keepHint')}
                  error={errorText('name')}
                  placeholder={picked?.name ?? ''}
                />
                <div>
                  <p className="text-sm font-medium text-ink">{t('contribute.endpointsLegend')}</p>
                  <div className="mt-1 grid gap-2 sm:grid-cols-2">
                    <TextField
                      id="contribute-endpoints"
                      label={t('contribute.endpointFrom')}
                      value={draft.endpoints[0]}
                      onChange={(value) => onUpdate('endpoints', [value, draft.endpoints[1]])}
                      error={errorText('endpoints')}
                      placeholder={picked?.endpoints?.[0] ?? ''}
                    />
                    <TextField
                      id="contribute-endpoint-to"
                      label={t('contribute.endpointTo')}
                      value={draft.endpoints[1]}
                      onChange={(value) => onUpdate('endpoints', [draft.endpoints[0], value])}
                      error={errorText('endpoints')}
                      placeholder={picked?.endpoints?.[1] ?? ''}
                    />
                  </div>
                </div>
              </div>
            ) : null}

            {has('landmarks') ? (
              <div className="rounded-lg border border-line bg-white px-4 py-3">
                <TextAreaField
                  id="contribute-landmarks"
                  label={t('contribute.landmarks')}
                  value={draft.stopLandmarks.join('\n')}
                  onChange={(value) => onUpdate('stopLandmarks', linesToList(value))}
                  hint={`${t('contribute.landmarksHint')} ${t('contribute.keepHint')}`}
                  error={errorText('stopLandmarks')}
                  rows={4}
                />
              </div>
            ) : null}

            {has('via') ? (
              <div className="rounded-lg border border-line bg-white px-4 py-3">
                <TextAreaField
                  id="contribute-via-roads"
                  label={t('contribute.viaRoads')}
                  value={draft.viaRoads.join('\n')}
                  onChange={(value) => onUpdate('viaRoads', linesToList(value))}
                  hint={`${t('contribute.viaRoadsHint')} ${t('contribute.keepHint')}`}
                  error={errorText('viaRoads')}
                  rows={2}
                />
              </div>
            ) : null}

            {has('service') ? (
              <details open className="rounded-lg border border-line bg-white px-4 py-1">
                <summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold text-brand focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
                  {t('contribute.scopeService')}
                </summary>
                <div className="mt-2 flex flex-col gap-3">
                  <ServiceFields draft={draft} update={onUpdate} errorText={errorText} />
                </div>
              </details>
            ) : null}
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
                    {t('contribute.stepFix')}
                  </p>
                  <p className="mt-1 text-sm font-semibold text-ink">
                    {picked === null ? draft.code : `${t(routeModeKey(picked.mode))} ${draft.code}`}
                  </p>
                  {picked !== null ? (
                    <p className="text-xs text-ink-soft">{picked.name}</p>
                  ) : null}
                  <p className="mt-2 text-xs text-ink-soft">
                    {changed.length === 0
                      ? t('contribute.scopeRequired')
                      : changed.map((entry) => t(scopeLabelKey(entry))).join(' · ')}
                  </p>
                </div>
              }
            />
          </section>
        ) : null}

        {step !== 'send' && step !== 'find' ? (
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

/** Copy key for one correction category. */
function scopeLabelKey(scope: CorrectionScope): string {
  switch (scope) {
    case 'name':
      return 'contribute.scopeName';
    case 'landmarks':
      return 'contribute.scopeLandmarks';
    case 'via':
      return 'contribute.scopeVia';
    case 'service':
      return 'contribute.scopeService';
  }
}
