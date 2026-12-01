import type { RouteIndexEntryDto } from '@biyahey/shared';
import { ArrowRight, Bus, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useCopy } from '../../i18n';
import { fetchRouteIndex } from '../../lib/api';
import { canCorrect, routeLabel, routeModeKey, searchRoutes } from '../../lib/routePicker';
import { INPUT_CLASS, PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from './fields';

/**
 * Step one of a correction: find the route the rider means.
 *
 * Editing is destructive, so the picker spends one screen proving identity before
 * any field appears: search by number, name or terminal, pick a row, then confirm
 * it was the right route. The catalog comes from the build's `route-index.json`
 * via `GET /routes`; when it is missing the panel says so and offers the add
 * flow, because a blank list would look like "your route does not exist".
 *
 * A catalog row whose short name is not an LTFRB route number cannot be the
 * target of a code-keyed correction, so it is listed but not selectable, with
 * the reason in its own words.
 */

export interface RoutePickerProps {
  picked: RouteIndexEntryDto | null;
  onPick: (entry: RouteIndexEntryDto) => void;
  onClearPick: () => void;
  onAddInstead: () => void;
  onNext: () => void;
}

/** One in-flight/settled catalog read per page load: the file changes only on rebuild. */
let indexRequest: Promise<RouteIndexEntryDto[]> | null = null;

function loadIndex(): Promise<RouteIndexEntryDto[]> {
  indexRequest ??= fetchRouteIndex().then((response) => response.routes);
  return indexRequest;
}

type IndexState =
  | { status: 'loading' }
  | { status: 'ready'; routes: RouteIndexEntryDto[] }
  | { status: 'error' };

const LIMIT = 20;

export function RoutePicker({ picked, onPick, onClearPick, onAddInstead, onNext }: RoutePickerProps) {
  const { t } = useCopy();
  const [state, setState] = useState<IndexState>({ status: 'loading' });
  const [term, setTerm] = useState('');

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    loadIndex().then(
      (routes) => {
        if (!cancelled) setState({ status: 'ready', routes });
      },
      () => {
        if (!cancelled) setState({ status: 'error' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const retry = () => {
    indexRequest = null;
    setState({ status: 'loading' });
    loadIndex().then(
      (routes) => setState({ status: 'ready', routes }),
      () => setState({ status: 'error' }),
    );
  };

  if (picked !== null) {
    return (
      <div className="flex flex-col gap-3">
        <div className="rounded-lg border border-brand bg-white px-4 py-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
            {t('contribute.targetConfirm')}
          </p>
          <p className="mt-1 text-lg font-bold tracking-tight text-ink">{routeLabel(picked)}</p>
          {picked.name !== routeLabel(picked) ? (
            <p className="mt-0.5 text-sm text-ink-soft">{picked.name}</p>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
            <span className="inline-flex items-center gap-1 rounded-full bg-brand-tint px-2 py-0.5 font-semibold text-brand-deep">
              <Bus aria-hidden="true" className="size-3" />
              {t(routeModeKey(picked.mode))}
            </span>
            {picked.endpoints !== null ? (
              <span className="truncate">
                {picked.endpoints[0]} → {picked.endpoints[1]}
              </span>
            ) : null}
          </div>
        </div>
        <button type="button" onClick={onNext} className={PRIMARY_BUTTON_CLASS}>
          {t('contribute.next')}
          <ArrowRight aria-hidden="true" className="size-4" />
        </button>
        <button type="button" onClick={onClearPick} className={SECONDARY_BUTTON_CLASS}>
          {t('contribute.targetChange')}
        </button>
        <button
          type="button"
          onClick={onAddInstead}
          className="min-h-12 text-xs font-semibold text-brand underline underline-offset-2"
        >
          {t('contribute.findAddInstead')}
        </button>
      </div>
    );
  }

  if (state.status === 'loading') {
    return (
      <p role="status" aria-live="polite" className="text-sm text-ink-soft">
        {t('common.loading')}
      </p>
    );
  }

  if (state.status === 'error') {
    return (
      <div className="flex flex-col gap-2 rounded-lg border border-line bg-canvas px-4 py-3">
        <p className="text-sm text-ink-soft">{t('contribute.findUnavailable')}</p>
        <button type="button" onClick={retry} className={SECONDARY_BUTTON_CLASS}>
          {t('common.retry')}
        </button>
        <button
          type="button"
          onClick={onAddInstead}
          className="min-h-12 text-xs font-semibold text-brand underline underline-offset-2"
        >
          {t('contribute.findAddInstead')}
        </button>
      </div>
    );
  }

  const matches = searchRoutes(state.routes, term, LIMIT);
  const total = term.trim().length === 0 ? state.routes.length : searchRoutes(state.routes, term, state.routes.length).length;
  const more = Math.max(0, total - matches.length);

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="contribute-route-search" className="text-sm font-medium text-ink">
        {t('contribute.findSearchLabel')}
      </label>
      <div className="relative">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-faint"
        />
        <input
          id="contribute-route-search"
          type="search"
          value={term}
          placeholder={t('contribute.findPlaceholder')}
          autoComplete="off"
          enterKeyHint="search"
          onChange={(event) => setTerm(event.currentTarget.value)}
          className={`${INPUT_CLASS} pl-9`}
        />
      </div>

      {matches.length === 0 ? (
        <p className="text-sm text-ink-soft">{t('contribute.findEmpty')}</p>
      ) : (
        <ul className="flex list-none flex-col">
          {matches.map((entry) => {
            const correctable = canCorrect(entry);
            return (
              <li key={entry.routeId}>
                <button
                  type="button"
                  onClick={() => {
                    if (correctable) onPick(entry);
                  }}
                  disabled={!correctable}
                  className="flex min-h-12 w-full items-start gap-3 rounded-md px-2 py-2 text-left transition hover:bg-canvas focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent"
                >
                  <span
                    aria-hidden="true"
                    className="mt-0.5 flex min-w-12 shrink-0 items-center justify-center rounded-md bg-brand-tint px-2 py-1 text-xs font-bold text-brand-deep"
                  >
                    {routeLabel(entry)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-ink">{entry.name}</span>
                    <span className="block truncate text-xs text-ink-faint">
                      {entry.endpoints !== null
                        ? `${entry.endpoints[0]} → ${entry.endpoints[1]}`
                        : t(routeModeKey(entry.mode))}
                      {correctable ? '' : ` · ${t('contribute.findNoCode')}`}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {more > 0 ? (
        <p className="text-xs text-ink-faint">{t('contribute.findMore', { count: more })}</p>
      ) : null}

      <button
        type="button"
        onClick={onAddInstead}
        className="min-h-12 text-xs font-semibold text-brand underline underline-offset-2"
      >
        {t('contribute.findAddInstead')}
      </button>
    </div>
  );
}
