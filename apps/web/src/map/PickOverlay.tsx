import { useEffect, useRef } from 'react';
import { Crosshair, MapPin } from 'lucide-react';
import { useCopy } from '../i18n';
import {
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
} from '../components/contribute/fields';
import { getMapState, mapActions, useMapState } from './store';

/**
 * The reticle overlay for dropping a point by hand.
 *
 * The crosshair is fixed at the centre of the *visible* map — the panel covers
 * the bottom `inset.bottom` pixels — and the map pans underneath it, so the
 * target is never hidden by the rider's thumb. Nothing is committed until the
 * rider confirms, and the confirm bar answers with the reverse-geocode
 * suggestion (or the raw coordinates while that is unknown), because a pin the
 * rider cannot name is useless in a submission that carries names only.
 */
export function PickOverlay() {
  const { t } = useCopy();
  const { pick, inset } = useMapState();
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const active = pick.active;

  // The panel drops to `peek` on open, so the confirm action must take focus or
  // a keyboard rider is left with nothing to act on. Escape is the escape hatch,
  // since the map itself cannot be reached by Tab.
  useEffect(() => {
    if (!active) return;
    confirmRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        mapActions.cancelPick();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active]);

  if (!active) return null;

  const center = pick.center;
  const name = pick.label?.name ?? null;
  const locality = pick.label?.locality ?? null;
  const label =
    name !== null
      ? locality === null
        ? name
        : `${name}, ${locality}`
      : center === null
        ? t('contribute.pinLocating')
        : `${center.lat.toFixed(4)}, ${center.lon.toFixed(4)}`;

  return (
    <>
      {/* Reticle: anchored to the middle of the map the panel leaves visible. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 z-20 -translate-x-1/2"
        style={{ top: `calc((100% - ${inset.bottom}px) / 2)` }}
      >
        <div className="-translate-y-full">
          <div className="flex flex-col items-center">
            <span className="flex size-10 items-center justify-center rounded-full border-2 border-brand bg-white shadow-md">
              <MarkerGlyph />
            </span>
            <span className="h-4 w-0.5 bg-brand" />
            <span className="size-2 rounded-full bg-brand" />
          </div>
        </div>
      </div>

      <div className="absolute inset-x-4 z-30" style={{ bottom: inset.bottom + 28 }}>
        <div className="rounded-lg border border-line bg-white p-3 shadow-lg">
          <p className="text-xs leading-relaxed text-ink-soft">{t('contribute.pinInstruction')}</p>
          <p className="mt-2 flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-ink-faint">
            <Crosshair aria-hidden="true" className="size-3" />
            {t('contribute.pinAt')}
          </p>
          <p className="mt-0.5 truncate text-sm font-semibold text-ink">{label}</p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={() => mapActions.cancelPick()}
              className={`${SECONDARY_BUTTON_CLASS} flex-1`}
            >
              {t('common.cancel')}
            </button>
            <button
              ref={confirmRef}
              type="button"
              onClick={() => mapActions.confirmPick()}
              disabled={center === null}
              className={`${PRIMARY_BUTTON_CLASS} flex-1`}
            >
              <MapPin aria-hidden="true" className="size-4" />
              {t('contribute.pinUse')}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

/** A small filled pin used for the reticle; decorative, so inline rather than a dep. */
function MarkerGlyph() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 text-brand" fill="currentColor">
      <path d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7Zm0 9.5A2.5 2.5 0 1 1 9.5 9 2.5 2.5 0 0 1 12 11.5Z" />
    </svg>
  );
}

/** True while the map is in reticle mode; for the screen's detent choice. */
export function isPicking(): boolean {
  return getMapState().pick.active;
}
