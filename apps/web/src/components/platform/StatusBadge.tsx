/**
 * The submission status as a word plus a state dot, never colour alone.
 *
 * Shared by the rider's status page and the moderation queue/detail so the same
 * status always reads the same way in both surfaces.
 */
import { useCopy } from '../../i18n';
import {
  STATUS_COPY_KEYS,
  statusTone,
  type StatusTone,
  type SubmissionStatus,
} from '../../lib/platform';

const TONE: Record<StatusTone, { chip: string; dot: string }> = {
  pending: { chip: 'border-warning/40 bg-warning/10 text-ink', dot: 'bg-warning' },
  success: { chip: 'border-success/40 bg-success/10 text-ink', dot: 'bg-success' },
  danger: { chip: 'border-danger/40 bg-danger/5 text-ink', dot: 'bg-danger' },
  warning: { chip: 'border-accent/40 bg-accent/5 text-ink', dot: 'bg-accent' },
  neutral: { chip: 'border-line-strong bg-canvas text-ink-soft', dot: 'bg-ink-faint' },
};

/** A status chip: one dot, one localized label, theme tokens only. */
export function StatusBadge({ status }: { status: SubmissionStatus }) {
  const { t } = useCopy();
  const tone = TONE[statusTone(status)];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-semibold ${tone.chip}`}
    >
      <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${tone.dot}`} />
      {t(STATUS_COPY_KEYS[status])}
    </span>
  );
}
