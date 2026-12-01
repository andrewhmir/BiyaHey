/**
 * The sketch step's stop builder: search OSM stops (or type a terminal the
 * search cannot place), then reorder and remove them in travel order.
 *
 * The ordered list is the accessible equivalent of the map sketch: every row
 * names its position (Start / Stop n / End), so the route is readable without
 * the map. Typed stops have no coordinates, are marked "not on the map", and
 * still travel in the submission as names.
 */
import type { SearchResultDto } from '@biyahey/shared';
import { ArrowDown, ArrowUp, MapPin, Plus, TriangleAlert, X } from 'lucide-react';
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import type { Translate } from '../../copy';
import { useCopy } from '../../i18n';
import type { CommunityDraftError } from '../../lib/community';
import {
  MAX_COMMUNITY_STOPS,
  addStop,
  moveStop,
  removeStop,
  stopFromName,
  stopFromSearch,
  type DraftStop,
} from '../../lib/communityStops';
import { onlyStops, useTypeahead } from '../search/useTypeahead';
import { INPUT_CLASS, SECONDARY_BUTTON_CLASS } from './fields';

interface Notice {
  key: string;
  vars?: Record<string, string | number>;
}

function noticeText(notice: Notice, t: Translate): string {
  return t(notice.key, notice.vars);
}

export interface StopBuilderProps {
  stops: readonly DraftStop[];
  onChange: (stops: DraftStop[]) => void;
  /** Current draft errors, used to surface the "at least two stops" rule. */
  errors: readonly CommunityDraftError[];
  /** True when the sketch step's errors should be visible (Next or submit). */
  showErrors: boolean;
}

export function StopBuilder({ stops, onChange, errors, showErrors }: StopBuilderProps) {
  const { t } = useCopy();
  const baseId = useId();
  const searchId = 'contribute-stop-search';
  const fallbackId = `${baseId}-stop-name`;
  const statusId = `${baseId}-stop-status`;
  const searchRef = useRef<HTMLInputElement | null>(null);
  const fallbackRef = useRef<HTMLInputElement | null>(null);

  const [term, setTerm] = useState('');
  const [fallbackName, setFallbackName] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);

  const lastPlaced = [...stops].reverse().find((stop) => stop.lat !== null && stop.lon !== null);
  const near =
    lastPlaced?.lat != null && lastPlaced.lon != null
      ? { lat: lastPlaced.lat, lon: lastPlaced.lon }
      : undefined;
  const typeahead = useTypeahead(term, near);
  const results = onlyStops(typeahead.groups).stops;
  const full = stops.length >= MAX_COMMUNITY_STOPS;

  const stopError =
    showErrors && errors.some((error) => error.field === 'stopLandmarks')
      ? t('contribute.stopsRequired')
      : undefined;

  const describeAdd = (added: boolean, count: number, name: string): Notice => {
    if (added) return { key: 'contribute.stopAdded', vars: { name, count } };
    if (full) return { key: 'contribute.stopLimit', vars: { count: MAX_COMMUNITY_STOPS } };
    return { key: 'contribute.stopDuplicate' };
  };

  const add = (stop: DraftStop): boolean => {
    const result = addStop(stops, stop);
    if (result.added) {
      onChange(result.stops);
      setNotice(describeAdd(true, result.stops.length, stop.name));
    } else {
      setNotice(describeAdd(false, stops.length, stop.name));
    }
    return result.added;
  };

  const pick = (result: SearchResultDto) => {
    if (add(stopFromSearch(result))) {
      setTerm('');
      searchRef.current?.focus();
    }
  };

  const addTyped = () => {
    const stop = stopFromName(fallbackName);
    if (stop === null) {
      fallbackRef.current?.focus();
      return;
    }
    if (add(stop)) {
      setFallbackName('');
      fallbackRef.current?.focus();
    }
  };

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    // Enter picks the first hit instead of submitting the wizard's form.
    event.preventDefault();
    const first = results[0];
    if (first !== undefined) pick(first);
  };

  const onFallbackKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    addTyped();
  };

  const statusMessage = (() => {
    switch (typeahead.status) {
      case 'loading':
        return t('search.loading');
      case 'success':
        return results.length > 0
          ? t('search.results', { count: results.length })
          : t('search.noStops', { query: typeahead.query });
      case 'error':
        return t('search.error');
      case 'idle':
      default:
        return t('contribute.stopSearchIdle');
    }
  })();

  return (
    <div className="flex flex-col gap-4">
      <div>
        <label htmlFor={searchId} className="text-sm font-medium text-ink">
          {t('contribute.stopSearchLabel')}
        </label>
        <p id={`${searchId}-hint`} className="mt-0.5 text-xs leading-relaxed text-ink-faint">
          {t('contribute.stopSearchHint')}
        </p>
        <input
          ref={searchRef}
          id={searchId}
          type="text"
          value={term}
          placeholder={t('contribute.stopSearchPlaceholder')}
          autoComplete="off"
          enterKeyHint="search"
          disabled={full}
          aria-invalid={stopError !== undefined}
          aria-describedby={`${searchId}-hint${
            stopError !== undefined ? ' contribute-stop-search-error' : ''
          }`}
          onChange={(event) => setTerm(event.currentTarget.value)}
          onKeyDown={onSearchKeyDown}
          className={INPUT_CLASS}
        />
        <p id={statusId} role="status" aria-live="polite" className="mt-1 text-xs text-ink-soft">
          {statusMessage}
        </p>
        {typeahead.status === 'error' ? (
          <button
            type="button"
            onClick={typeahead.retry}
            className={`${SECONDARY_BUTTON_CLASS} mt-2`}
          >
            {t('common.retry')}
          </button>
        ) : null}
        {results.length > 0 ? (
          <ul className="mt-1 flex list-none flex-col">
            {results.map((result) => (
              <li key={result.id}>
                <button
                  type="button"
                  onClick={() => pick(result)}
                  aria-label={result.label}
                  className="flex min-h-12 w-full items-center gap-3 rounded-md px-2 py-2 text-left transition hover:bg-canvas focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                >
                  <span
                    aria-hidden="true"
                    className="flex size-9 shrink-0 items-center justify-center rounded-full bg-canvas text-ink-soft"
                  >
                    <MapPin className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-ink">
                      {result.name}
                    </span>
                    {result.label !== result.name ? (
                      <span className="block truncate text-xs text-ink-faint">{result.label}</span>
                    ) : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <details className="rounded-lg border border-dashed border-line-strong bg-white px-3 py-1">
        <summary className="flex min-h-12 cursor-pointer items-center gap-2 text-sm font-semibold text-brand focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
          <Plus aria-hidden="true" className="size-4" />
          {t('contribute.stopFallbackToggle')}
        </summary>
        <p className="text-xs leading-relaxed text-ink-faint">
          {t('contribute.stopFallbackHint')}
        </p>
        <label htmlFor={fallbackId} className="mt-2 block text-sm font-medium text-ink">
          {t('contribute.stopFallbackLabel')}
        </label>
        <input
          ref={fallbackRef}
          id={fallbackId}
          type="text"
          value={fallbackName}
          disabled={full}
          autoComplete="off"
          onChange={(event) => setFallbackName(event.currentTarget.value)}
          onKeyDown={onFallbackKeyDown}
          className={INPUT_CLASS}
        />
        <button
          type="button"
          onClick={addTyped}
          disabled={full}
          className={`${SECONDARY_BUTTON_CLASS} mt-2`}
        >
          {t('contribute.stopFallbackAdd')}
        </button>
      </details>

      {notice !== null ? (
        <p role="status" aria-live="polite" className="text-xs font-medium text-ink-soft">
          {noticeText(notice, t)}
        </p>
      ) : null}

      <section aria-labelledby={`${baseId}-stops-heading`}>
        <h3
          id={`${baseId}-stops-heading`}
          className="text-xs font-semibold uppercase tracking-wide text-ink-faint"
        >
          {t('contribute.stopListLabel')}
        </h3>
        {stops.length === 0 ? (
          <p className="mt-1 text-xs leading-relaxed text-ink-faint">{t('contribute.stopsEmpty')}</p>
        ) : (
          <ol className="mt-1 flex list-none flex-col gap-2">
            {stops.map((stop, index) => {
              const position =
                index === 0
                  ? t('contribute.stopStart')
                  : index === stops.length - 1
                    ? t('contribute.stopEnd')
                    : t('contribute.stopNumber', { index: index + 1 });
              return (
                <li
                  key={`${stop.id === '' ? 'typed' : stop.id}-${index}`}
                  className="rounded-lg border border-line bg-white px-3 py-2"
                >
                  <div className="flex items-start gap-2">
                    <span
                      aria-hidden="true"
                      className="mt-0.5 inline-flex min-h-6 shrink-0 items-center rounded-full bg-brand-tint px-2 text-[11px] font-semibold text-brand-deep"
                    >
                      {position}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink">{stop.name}</p>
                      {stop.label !== stop.name ? (
                        <p className="truncate text-xs text-ink-faint">{stop.label}</p>
                      ) : null}
                      {stop.lat === null ? (
                        <p className="mt-0.5 flex items-start gap-1 text-xs text-ink-soft">
                          <TriangleAlert
                            aria-hidden="true"
                            className="mt-0.5 size-3.5 shrink-0 text-danger"
                          />
                          {t('contribute.stopUnplaced')}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <div className="mt-1 flex justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => onChange(moveStop(stops, index, -1))}
                      disabled={index === 0}
                      aria-label={t('contribute.stopMoveUp', { name: stop.name })}
                      className="flex size-12 items-center justify-center rounded-md text-ink-soft transition hover:bg-canvas hover:text-brand focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ArrowUp aria-hidden="true" className="size-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onChange(moveStop(stops, index, 1))}
                      disabled={index === stops.length - 1}
                      aria-label={t('contribute.stopMoveDown', { name: stop.name })}
                      className="flex size-12 items-center justify-center rounded-md text-ink-soft transition hover:bg-canvas hover:text-brand focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ArrowDown aria-hidden="true" className="size-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onChange(removeStop(stops, index))}
                      aria-label={t('contribute.stopRemove', { name: stop.name })}
                      className="flex size-12 items-center justify-center rounded-md text-ink-soft transition hover:bg-canvas hover:text-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                    >
                      <X aria-hidden="true" className="size-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        {stopError !== undefined ? (
          <p
            id="contribute-stop-search-error"
            role="alert"
            className="mt-1 text-xs font-medium text-danger"
          >
            {stopError}
          </p>
        ) : null}
      </section>
    </div>
  );
}
