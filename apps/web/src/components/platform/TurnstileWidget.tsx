/**
 * Cloudflare Turnstile, loaded on demand only when a site key is configured.
 *
 * The Worker requires a Turnstile token on create. In a build without
 * `VITE_TURNSTILE_SITE_KEY` (local dev where the Worker's secret is unset, and
 * self-hosted deployments with their own bot policy) the widget is skipped and
 * the caller sends an empty token.
 */
import { useEffect, useRef, useState } from 'react';
import { useCopy } from '../../i18n';
import { turnstileSiteKey } from '../../lib/platform';

interface TurnstileApi {
  render(container: HTMLElement, options: Record<string, unknown>): string;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loader: Promise<void> | null = null;

/** Load the Turnstile script once for the whole tab. */
function loadTurnstile(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve();
  }
  if (window.turnstile !== undefined) return Promise.resolve();
  if (loader !== null) return loader;
  loader = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-biyahey-turnstile]');
    const script = existing ?? document.createElement('script');
    const onLoad = (): void => resolve();
    const onError = (): void => {
      loader = null;
      reject(new Error('turnstile failed to load'));
    };
    script.addEventListener('load', onLoad, { once: true });
    script.addEventListener('error', onError, { once: true });
    if (existing === null) {
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.defer = true;
      script.dataset.biyaheyTurnstile = 'true';
      document.head.appendChild(script);
    }
  });
  return loader;
}

export interface TurnstileWidgetProps {
  /** Receives the token, `null` while unsolved/expired, `''` when disabled. */
  onToken: (token: string | null) => void;
  /** Turnstile action label, visible in the Cloudflare dashboard. */
  action?: string;
}

/**
 * Renders the managed bot check. It is skipped entirely when no site key is
 * configured, so a self-hosted build does not render an empty box.
 */
export function TurnstileWidget({ onToken, action = 'submission' }: TurnstileWidgetProps) {
  const { t } = useCopy();
  const container = useRef<HTMLDivElement | null>(null);
  const [failed, setFailed] = useState(false);
  const siteKey = turnstileSiteKey();

  useEffect(() => {
    if (siteKey.length === 0 || container.current === null) {
      onToken('');
      return;
    }
    let cancelled = false;
    let widgetId: string | null = null;
    loadTurnstile()
      .then(() => {
        if (cancelled || container.current === null || window.turnstile === undefined) return;
        widgetId = window.turnstile.render(container.current, {
          sitekey: siteKey,
          action,
          theme: 'light',
          callback: (token: string) => {
            setFailed(false);
            onToken(token);
          },
          'error-callback': () => {
            setFailed(true);
            onToken(null);
          },
          'expired-callback': () => onToken(null),
          'timeout-callback': () => onToken(null),
        });
      })
      .catch(() => {
        if (!cancelled) {
          setFailed(true);
          onToken(null);
        }
      });
    return () => {
      cancelled = true;
      if (widgetId !== null) window.turnstile?.remove(widgetId);
    };
  }, [action, onToken, siteKey]);

  if (siteKey.length === 0) return null;

  return (
    <div className="rounded-lg border border-line bg-canvas px-4 py-3">
      <p className="text-sm font-medium text-ink">{t('submit.botCheck')}</p>
      <div ref={container} className="mt-2 min-h-[65px]" />
      {failed ? (
        <p role="alert" className="text-xs font-medium text-danger">
          {t('platform.error.botCheck')}
        </p>
      ) : null}
    </div>
  );
}
