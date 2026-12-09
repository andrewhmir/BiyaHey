import { MapPin, Search, Target } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useCopy } from '../../i18n';
import {
  stopFromName,
  stopFromSearch,
  type DraftStop,
  type SlotRef,
} from '../../lib/communityStops';
import { onlyStops, useTypeahead } from '../search/useTypeahead';
import { INPUT_CLASS, SECONDARY_BUTTON_CLASS, TextField } from './fields';

/**
 * One place, one box: the composer edits exactly the slot the ribbon has open.
 *
 * Three ways in, in the order riders reach for them: search an existing stop or
 * place, take the literal text with `Use "<query>"` (the last row of every
 * result list, so a terminal the search cannot find is one tap away instead of
 * hidden behind a disclosure), or drop a pin on the map and name it.
 *
 * A pinned point is not a known stop — the submission carries its *name* — so a
 * pin opens a name field rather than pretending the search resolved it.
 */

export interface PlaceComposerProps {
  slot: SlotRef;
  /** The stop currently in the slot, or null when the slot is empty. */
  current: DraftStop | null;
  /** Bias search results towards the previous point. */
  near: { lat: number; lon: number } | undefined;
  onPick: (stop: DraftStop) => void;
  onRename: (name: string) => void;
  onClear: () => void;
  onDropPin: () => void;
  /** True while the map is in reticle mode, so the composer cannot act. */
  busy: boolean;
}

export function PlaceComposer({
  slot,
  current,
  near,
  onPick,
  onRename,
  onClear,
  onDropPin,
  busy,
}: PlaceComposerProps) {
  const { t } = useCopy();
  const [term, setTerm] = useState('');
  // The pin name follows the placed pin, not the component's mount time: the
  // slot stays mounted across a placement, so the field would otherwise open
  // empty on a pin that already has a suggested name.
  const [pinName, setPinName] = useState(current?.id === '' ? current.name : '');
  const pinKey = current !== null && current.id === '' ? `${current.lat},${current.lon}` : '';
  useEffect(() => {
    if (current !== null && current.id === '') setPinName(current.name);
  }, [pinKey, current]);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const typeahead = useTypeahead(term, near);
  const results = onlyStops(typeahead.groups).stops;
  const trimmed = term.trim();
  const query = trimmed.replace(/\s+/g, ' ');

  const title =
    slot.kind === 'start'
      ? t('contribute.composerStart')
      : slot.kind === 'end'
        ? t('contribute.composerEnd')
        : t('contribute.composerStop', { index: slot.index + 1 });

  const pick = (stop: DraftStop) => {
    onPick(stop);
    setTerm('');
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    // Enter takes the first hit (or the typed text) instead of submitting the
    // wizard form that wraps this composer.
    event.preventDefault();
    const first = results[0];
    if (first !== undefined) pick(stopFromSearch(first));
    else {
      const typed = stopFromName(trimmed);
      if (typed !== null) pick(typed);
    }
  };

  const status = (() => {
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
        return trimmed.length === 0 ? t('contribute.composerSearch') : t('search.loading');
    }
  })();

  const pinned = current !== null && current.id === '' && current.lat !== null;

  return (
    <section aria-label={title} className="flex flex-col gap-2 rounded-lg border border-line bg-white px-4 py-3">
      <h3 className="text-sm font-semibold text-ink">{title}</h3>

      {current !== null ? (
        <div className="flex items-start gap-2 rounded-md bg-canvas px-3 py-2">
          <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-ink">{current.name}</p>
            {current.label !== current.name ? (
              <p className="truncate text-xs text-ink-faint">{current.label}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClear}
            disabled={busy}
            className="shrink-0 text-xs font-semibold text-brand underline underline-offset-2"
          >
            {t('contribute.stopRemove', { name: current.name })}
          </button>
        </div>
      ) : null}

      {pinned && current !== null ? (
        <TextField
          id={`contribute-pin-name-${slot.kind === 'stop' ? slot.index : slot.kind}`}
          label={t('contribute.pinName')}
          value={pinName}
          onChange={(value) => {
            setPinName(value);
            onRename(value);
          }}
          hint={t('contribute.pinNameHint')}
        />
      ) : null}

      <label htmlFor="contribute-place-search" className="sr-only">
        {t('contribute.composerSearch')}
      </label>
      <div className="relative">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-faint"
        />
        <input
          ref={searchRef}
          id="contribute-place-search"
          type="text"
          value={term}
          placeholder={t('contribute.composerSearch')}
          autoComplete="off"
          enterKeyHint="search"
          disabled={busy}
          onChange={(event) => setTerm(event.currentTarget.value)}
          onKeyDown={onKeyDown}
          className={`${INPUT_CLASS} pl-9`}
        />
      </div>
      <p
        role="status"
        aria-live="polite"
        className={typeahead.status === 'idle' ? 'sr-only' : 'text-xs text-ink-soft'}
      >
        {status}
      </p>
      {typeahead.status === 'error' ? (
        <button type="button" onClick={typeahead.retry} className={SECONDARY_BUTTON_CLASS}>
          {t('common.retry')}
        </button>
      ) : null}

      {trimmed.length > 0 ? (
        <ul className="flex list-none flex-col">
          {results.map((result) => (
            <li key={result.id}>
              <button
                type="button"
                onClick={() => pick(stopFromSearch(result))}
                disabled={busy}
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
          <li>
            <button
              type="button"
              onClick={() => {
                const typed = stopFromName(trimmed);
                if (typed !== null) pick(typed);
              }}
              disabled={busy}
              className="flex min-h-12 w-full items-center gap-3 rounded-md border border-dashed border-line-strong px-2 py-2 text-left transition hover:bg-canvas focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              <span
                aria-hidden="true"
                className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-tint text-brand"
              >
                <Search className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-ink">
                  {t('contribute.useQuery', { query })}
                </span>
                <span className="block truncate text-xs text-ink-faint">
                  {t('contribute.stopUnplaced')}
                </span>
              </span>
            </button>
          </li>
        </ul>
      ) : null}

      <button
        type="button"
        onClick={onDropPin}
        disabled={busy}
        className={`${SECONDARY_BUTTON_CLASS} justify-center`}
      >
        <Target aria-hidden="true" className="size-4" />
        {t('contribute.dropPin')}
      </button>
    </section>
  );
}
