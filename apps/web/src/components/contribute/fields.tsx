/**
 * The shared form primitives of `/contribute`: labelled text fields, a fieldset
 * card, the input/button/card class tokens, and the draft-error plumbing both
 * the add-route wizard and the correction form use.
 *
 * These are lifted verbatim from the old single-page screen so the correction
 * flow keeps its markup, ids and focus styles while the wizard reuses them.
 *
 * The cards are flat (no shadow) and grouped under a quiet title, so the
 * contribution flows read as one calm, card-based surface; the action stays
 * the BiyaHey blue and every colour comes from the theme tokens.
 */
import { useId, type ReactNode } from 'react';
import type { Translate } from '../../copy';
import type { CommunityDraftError } from '../../lib/community';

export const INPUT_CLASS =
  'mt-1 min-h-12 w-full rounded-md border border-line-strong bg-white px-3 text-sm text-ink placeholder:text-ink-faint focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand';
export const BUTTON_CLASS =
  'flex min-h-12 items-center justify-center gap-2 rounded-md px-4 text-sm font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand';
export const PRIMARY_BUTTON_CLASS = `${BUTTON_CLASS} bg-brand text-white hover:bg-brand-strong`;
export const SECONDARY_BUTTON_CLASS = `${BUTTON_CLASS} border border-line-strong bg-white text-brand hover:border-brand hover:bg-brand-tint`;
export const CARD_CLASS = 'rounded-lg border border-line bg-white px-4 py-3';

/** Draft error code → the copy key that localises it. */
export const ERROR_KEYS: Record<CommunityDraftError['code'], string> = {
  required: 'contribute.error.required',
  format: 'contribute.error.format',
  range: 'contribute.error.range',
  licence: 'contribute.error.licence',
  unchanged: 'contribute.error.unchanged',
};

/** Validation field → the input a failed submit should focus on the long form. */
export const FIELD_IDS: Record<string, string> = {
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

/**
 * The wizard has no stop textarea: its landmarks field is the stop search input,
 * so a step jump focuses that instead.
 */
export const WIZARD_FIELD_IDS: Record<string, string> = {
  ...FIELD_IDS,
  stopLandmarks: 'contribute-stop-search',
};

/** Parse a number field; blank means "not provided" (`null`). */
export function parseNumber(text: string): number | null {
  const trimmed = text.trim();
  return trimmed.length === 0 ? null : Number(trimmed);
}

/** Split a textarea of one-entry-per-line (or comma) values into a clean list. */
export function linesToList(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** Localised message for one draft error, or `undefined` while errors stay hidden. */
export function draftErrorText(
  errors: readonly CommunityDraftError[],
  field: string,
  show: boolean,
  t: Translate,
): string | undefined {
  if (!show) return undefined;
  const found = errors.find((entry) => entry.field === field);
  return found === undefined ? undefined : t(ERROR_KEYS[found.code]);
}

export interface TextFieldProps {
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

export function TextField({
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

export interface TextAreaFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string;
  rows?: number;
}

export function TextAreaField({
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

/**
 * A titled card group. A `fieldset`/`legend` pair would notch the card border
 * (the legend renders in the border line), which breaks the card edge;
 * `role="group"` + `aria-labelledby` keeps the same grouping and the same
 * accessible name.
 */
export function Fieldset({
  legend,
  children,
}: {
  legend: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className={`${CARD_CLASS} flex flex-col gap-3`}>
      <p id={id} className="text-sm font-semibold text-ink">
        {legend}
      </p>
      {children}
    </div>
  );
}

/**
 * A status spoken as a word: one quiet line with a state dot, instead of a pill
 * or a badge. `role="status"` keeps the polite announcement the old inline
 * paragraphs had.
 */
export function StatusLine({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      aria-live="polite"
      className="flex items-center gap-2 text-sm font-medium text-ink"
    >
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-success" />
      {children}
    </p>
  );
}
