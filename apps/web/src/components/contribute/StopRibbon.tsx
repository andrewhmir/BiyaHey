import { ArrowDown, ArrowUp, MapPin, Plus, TriangleAlert, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useCopy } from '../../i18n';
import type { CommunityDraftError } from '../../lib/community';
import {
  lineStops,
  removeStopAt,
  moveStopAt,
  type DraftStop,
  type RouteLine,
  type SlotRef,
} from '../../lib/communityStops';

/**
 * The route as a picture: Start, the stops in travel order, an always-visible
 * "Add a stop" row, then End.
 *
 * The list is the accessible equivalent of the map sketch — every row names its
 * position, so the route reads without the map — and it is also the only place
 * the order can be changed. Rows are addressed by {@link SlotRef}; tapping one
 * opens the composer for that slot, which is how a placed point is changed or
 * removed without hunting for a separate edit screen.
 *
 * Focus follows a removal to the row that took the removed row's index, because
 * the button that was just pressed no longer exists.
 */

export interface StopRibbonProps {
  line: RouteLine;
  active: SlotRef;
  /** Open the composer for a slot (a tap on the row itself). */
  onActive: (slot: SlotRef) => void;
  onLine: (line: RouteLine) => void;
  onAddStop: () => void;
  errors: readonly CommunityDraftError[];
  /** Errors become visible only after Next or a submit attempt. */
  showErrors: boolean;
}

function sameSlot(a: SlotRef, b: SlotRef): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'stop' && b.kind === 'stop') return a.index === b.index;
  return true;
}

export function StopRibbon({
  line,
  active,
  onActive,
  onLine,
  onAddStop,
  errors,
  showErrors,
}: StopRibbonProps) {
  const { t } = useCopy();
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pendingFocus = useRef<number | null>(null);

  // Rows are [start, stop 1..n, end] in render order; that is the index space
  // focus moves in after a removal.
  const rows = lineStops(line);
  const stopError =
    showErrors && errors.some((error) => error.field === 'stopLandmarks')
      ? t('contribute.stopsRequired')
      : undefined;

  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    pendingFocus.current = null;
    const refs = rowRefs.current;
    const next = refs[Math.min(target, refs.length - 1)];
    (next ?? refs[refs.length - 1])?.focus();
  });

  const positionLabel = (kind: 'start' | 'stop' | 'end', index: number): string => {
    if (kind === 'start') return t('contribute.slotStart');
    if (kind === 'end') return t('contribute.slotEnd');
    return t('contribute.slotStop', { index: index + 1 });
  };

  function row(slot: SlotRef, stop: DraftStop | null, rowIndex: number, number: number) {
    const isActive = sameSlot(slot, active);
    const position = positionLabel(slot.kind, slot.kind === 'stop' ? slot.index : 0);
    const emptyKey =
      slot.kind === 'start'
        ? 'contribute.slotEmptyStart'
        : slot.kind === 'end'
          ? 'contribute.slotEmptyEnd'
          : 'contribute.slotEmptyStart';
    return (
      <li key={`${slot.kind}-${slot.kind === 'stop' ? slot.index : 0}`} className="flex gap-2">
        <div className="flex w-6 shrink-0 flex-col items-center">
          <span
            aria-hidden="true"
            className={`mt-3 flex size-6 items-center justify-center rounded-full text-[11px] font-semibold ${
              stop === null ? 'border border-dashed border-line-strong text-ink-faint' : 'bg-brand text-white'
            }`}
          >
            {stop === null ? '' : number}
          </span>
          <span aria-hidden="true" className="mt-1 w-px flex-1 bg-line" />
        </div>
        <div
          className={`mb-2 min-w-0 flex-1 rounded-lg border bg-white ${
            isActive ? 'border-brand' : 'border-line'
          }`}
        >
          <button
            ref={(node) => {
              rowRefs.current[rowIndex] = node;
            }}
            type="button"
            onClick={() => onActive(slot)}
            aria-current={isActive ? 'true' : undefined}
            className="flex min-h-12 w-full items-center gap-2 px-3 py-2 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-ink-faint">
                {position}
              </span>
              <span
                className={`block truncate text-sm ${stop === null ? 'text-ink-faint' : 'font-semibold text-ink'}`}
              >
                {stop === null ? t(emptyKey) : stop.name}
              </span>
              {stop !== null && stop.label !== stop.name ? (
                <span className="block truncate text-xs text-ink-faint">{stop.label}</span>
              ) : null}
            </span>
            {isActive && stop !== null ? (
              <span className="shrink-0 text-xs font-semibold text-brand">
                {t('contribute.stopChange', { name: stop.name })}
              </span>
            ) : null}
          </button>

          {stop !== null && stop.lat === null ? (
            <p className="flex items-start gap-1 px-3 pb-2 text-xs text-ink-soft">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-danger" />
              {t('contribute.stopUnplaced')}
            </p>
          ) : null}
          {stop !== null && stop.id === '' && stop.lat !== null ? (
            <p className="px-3 pb-2 text-xs text-ink-soft">
              <span className="mr-1 inline-flex items-center rounded-full bg-brand-tint px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-brand-deep">
                {t('contribute.pinBadge')}
              </span>
              {t('contribute.pinNameHint')}
            </p>
          ) : null}

          {slot.kind === 'stop' ? (
            <div className="flex justify-end gap-1 px-1 pb-1">
              <RowAction
                label={t('contribute.stopMoveUp', { name: stop?.name ?? '' })}
                disabled={slot.index === 0}
                onClick={() => onLine(moveStopAt(line, slot.index, -1))}
              >
                <ArrowUp aria-hidden="true" className="size-4" />
              </RowAction>
              <RowAction
                label={t('contribute.stopMoveDown', { name: stop?.name ?? '' })}
                disabled={slot.index === line.stops.length - 1}
                onClick={() => onLine(moveStopAt(line, slot.index, 1))}
              >
                <ArrowDown aria-hidden="true" className="size-4" />
              </RowAction>
              <RowAction
                label={t('contribute.stopRemove', { name: stop?.name ?? '' })}
                danger
                onClick={() => {
                  pendingFocus.current = rowIndex;
                  onLine(removeStopAt(line, slot.index));
                  onActive(slot.index === 0 ? { kind: 'start' } : { kind: 'stop', index: slot.index - 1 });
                }}
              >
                <X aria-hidden="true" className="size-4" />
              </RowAction>
            </div>
          ) : null}
          {slot.kind !== 'stop' && stop !== null ? (
            <div className="flex justify-end px-1 pb-1">
              <RowAction
                label={t('contribute.stopRemove', { name: stop.name })}
                danger
                onClick={() => {
                  pendingFocus.current = slot.kind === 'start' ? 0 : rows.length - 1;
                  onLine(
                    slot.kind === 'start' ? { ...line, start: null } : { ...line, end: null },
                  );
                  onActive(slot);
                }}
              >
                <X aria-hidden="true" className="size-4" />
              </RowAction>
            </div>
          ) : null}
        </div>
      </li>
    );
  }

  return (
    <section aria-label={t('contribute.lineTitle')} className="flex flex-col">
      <ol className="flex list-none flex-col">
        {row({ kind: 'start' }, line.start, 0, line.start === null ? 1 : 1)}
        {line.stops.map((stop, index) =>
          row({ kind: 'stop', index }, stop, index + 1, index + 2),
        )}
        <li className="flex gap-2">
          <div className="flex w-6 shrink-0 flex-col items-center">
            <span aria-hidden="true" className="mt-1 w-px flex-1 bg-line" />
          </div>
          <button
            type="button"
            onClick={onAddStop}
            className="mb-2 flex min-h-12 flex-1 items-center gap-2 rounded-lg border border-dashed border-line-strong px-3 text-sm font-semibold text-brand transition hover:bg-brand-tint focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            <Plus aria-hidden="true" className="size-4" />
            {t('contribute.addStop')}
          </button>
        </li>
        {row({ kind: 'end' }, line.end, rows.length - 1, rows.length)}
      </ol>
      {stopError !== undefined ? (
        <p role="alert" className="mt-1 text-xs font-medium text-danger">
          {stopError}
        </p>
      ) : null}
      {line.start === null && line.end === null ? (
        <p className="mt-1 flex items-center gap-1 text-xs text-ink-faint">
          <MapPin aria-hidden="true" className="size-3" />
          {t('contribute.composerSearch')}
        </p>
      ) : null}
    </section>
  );
}

interface RowActionProps {
  label: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}

/** One 44 px icon action on a ribbon row. */
function RowAction({ label, disabled = false, danger = false, onClick, children }: RowActionProps) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`flex size-11 items-center justify-center rounded-md text-ink-soft transition hover:bg-canvas focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-40 ${
        danger ? 'hover:text-danger' : 'hover:text-brand'
      }`}
    >
      {children}
    </button>
  );
}
