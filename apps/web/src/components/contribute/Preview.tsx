/**
 * The YAML preview of the submission: the exact pending registry row the rider
 * would add, or a hint to finish the fields first.
 *
 * Shared by both flows; the `<pre>` stays keyboard-focusable because a
 * scrollable region must be reachable without a pointer (axe
 * scrollable-region-focusable) and the preview is text only.
 */
import { useCopy } from '../../i18n';

export function Preview({ preview }: { preview: string }) {
  const { t } = useCopy();

  return (
    <section aria-labelledby="contribute-preview-heading">
      <h2
        id="contribute-preview-heading"
        className="text-xs font-semibold uppercase tracking-wide text-ink-faint"
      >
        {t('contribute.preview')}
      </h2>
      <p className="mt-1 text-xs leading-relaxed text-ink-soft">{t('contribute.previewHint')}</p>
      {preview.length > 0 ? (
        <pre
          tabIndex={0}
          role="region"
          aria-label={t('contribute.preview')}
          className="mt-2 max-h-72 overflow-auto rounded-lg border border-line bg-white p-3 text-xs leading-relaxed text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
        >
          {preview}
        </pre>
      ) : (
        <p className="mt-2 text-xs text-ink-faint">{t('contribute.previewUnavailable')}</p>
      )}
    </section>
  );
}
