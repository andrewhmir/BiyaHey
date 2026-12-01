import { useCopy } from '../../i18n';
import type { ContributeStep } from '../../lib/communityStops';

/**
 * The step strip both contribution flows share.
 *
 * Steps are ordered, and a step can only be opened once the ones before it are
 * clean, so the strip doubles as the answer to "what is still missing?": a
 * disabled step is a step whose earlier answers are not yet valid.
 */

export interface StepNavProps {
  steps: readonly ContributeStep[];
  current: ContributeStep;
  /** Whether a step can be opened; the caller owns the gating rules. */
  canOpen: (step: ContributeStep) => boolean;
  onStep: (step: ContributeStep) => void;
}

/** Copy key for each step's short label. */
const STEP_LABEL_KEYS: Partial<Record<ContributeStep, string>> = {
  sketch: 'contribute.stepSketch',
  details: 'contribute.stepDetails',
  send: 'contribute.stepSend',
  find: 'contribute.stepFind',
  fix: 'contribute.stepFix',
};

export function StepNav({ steps, current, canOpen, onStep }: StepNavProps) {
  const { t } = useCopy();

  return (
    <nav aria-label={t('contribute.stepperLabel')}>
      <ol className="flex list-none gap-1 rounded-lg border border-line bg-white p-1">
        {steps.map((step, index) => {
          const open = step === current || canOpen(step);
          const active = step === current;
          return (
            <li key={step} className="min-w-0 flex-1">
              <button
                type="button"
                onClick={() => {
                  if (open) onStep(step);
                }}
                disabled={!open}
                aria-current={active ? 'step' : undefined}
                aria-disabled={!open}
                className={`flex min-h-12 w-full flex-col items-center justify-center gap-0.5 rounded-md px-1 text-xs font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${
                  active ? 'bg-brand text-white' : open ? 'text-ink-soft hover:bg-canvas' : 'text-ink-faint'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`flex size-5 items-center justify-center rounded-full text-[10px] ${
                    active ? 'bg-white text-brand' : 'bg-canvas text-ink-soft'
                  }`}
                >
                  {index + 1}
                </span>
                {t(STEP_LABEL_KEYS[step] ?? 'contribute.stepSketch')}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
