import type { ReactNode } from 'react';
import { CheckIcon, SparklesIcon, XIcon, type LucideIcon } from 'lucide-react';
import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';

const TRACK: readonly { status: ApplicationStatus; label: string }[] = [
  { status: 'saved', label: 'Saved' },
  { status: 'applied', label: 'Applied' },
  { status: 'interviewing', label: 'Interviewing' },
  { status: 'offer', label: 'Offer' },
];

const CLOSED: readonly ApplicationStatus[] = ['rejected', 'withdrawn', 'no_response'];

type StepState = 'done' | 'current' | 'todo' | 'closed';

/**
 * Where the application stands on the way to an offer. Stage history is not
 * stored, so a closed application shows the steps it surely passed (saved,
 * and applied when it has an applied date) and then how it closed.
 */
export function StageTrack({
  status,
  appliedAt,
}: {
  status: ApplicationStatus;
  appliedAt: string | null;
}) {
  const closed = CLOSED.includes(status);
  const accepted = status === 'accepted';
  const reached = closed
    ? appliedAt
      ? 1
      : 0
    : accepted
      ? TRACK.length
      : Math.max(
          0,
          TRACK.findIndex((step) => step.status === status),
        );
  const steps: { key: string; label: string; state: StepState }[] = closed
    ? [
        ...TRACK.slice(0, reached + 1).map((step) => ({
          key: step.status,
          label: step.label,
          state: 'done' as const,
        })),
        { key: status, label: statusLabel(status), state: 'closed' as const },
      ]
    : accepted
      ? [
          ...TRACK.map((step) => ({
            key: step.status,
            label: step.label,
            state: 'done' as const,
          })),
          { key: 'accepted', label: 'Hired', state: 'current' as const },
        ]
      : TRACK.map((step, index) => ({
          key: step.status,
          label: index === 0 && status === 'tentative' ? 'To review' : step.label,
          state: index < reached ? 'done' : index === reached ? 'current' : 'todo',
        }));

  return (
    <ol className="ad-track" aria-label="Application progress">
      {steps.map((step) => (
        <li
          key={step.key}
          className="ad-track__step"
          data-state={step.state}
          aria-current={step.state === 'current' || step.state === 'closed' ? 'step' : undefined}
        >
          <span className="ad-track__dot" aria-hidden>
            {step.state === 'done' ? <CheckIcon strokeWidth={3} /> : null}
            {step.state === 'closed' ? <XIcon strokeWidth={3} /> : null}
          </span>
          <span>
            {step.label}
            {step.state === 'done' ? <span className="sr-only"> (done)</span> : null}
            {step.state === 'current' ? <span className="sr-only"> (current)</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}

export interface GlanceItem {
  key: string;
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  title?: string | undefined;
  /** Read out of the notes rather than stored on the application. */
  fromNotes?: boolean;
}

/** Label/value pairs in two columns; an odd last item spans both. */
export function GlanceGrid({ items }: { items: readonly GlanceItem[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="ad-glance" aria-label="At a glance">
      {items.map((item, index) => {
        const Icon = item.icon;
        const wide = items.length % 2 === 1 && index === items.length - 1;
        return (
          <li key={item.key} className="ad-glance__item" data-wide={wide ? '' : undefined}>
            <span className="ad-glance__icon" aria-hidden>
              <Icon />
            </span>
            <span className="min-w-0">
              <span className="ad-glance__label">
                {item.label}
                {item.fromNotes ? (
                  <SparklesIcon
                    className="ad-glance__found"
                    role="img"
                    aria-label="found in your notes"
                  >
                    <title>Found in your notes</title>
                  </SparklesIcon>
                ) : null}
              </span>
              <span className="ad-glance__value" title={item.title}>
                {item.value}
                {item.hint ? <span className="ad-glance__hint">{item.hint}</span> : null}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
