import type { ReactNode } from 'react';
import { cn } from '@/lib/utils/cn';
import type { JobsHue } from '../jobsHue';
import { JobsIllustration, type JobsArt } from './JobsIllustration';

/**
 * An empty, first-run, or blocked state: a small hued scene, a title, one line
 * of guidance, and the actions that get the reader moving. `compact` fits it
 * inside a dashboard card; `inline` is a single row (small scene, text, actions)
 * for cards and lists where real data should keep the space.
 */
export function JobsEmptyState({
  art,
  title,
  hint,
  actions,
  hue,
  compact = false,
  inline = false,
  role,
  className,
}: {
  art: JobsArt;
  title: ReactNode;
  hint?: ReactNode;
  actions?: ReactNode;
  hue?: JobsHue;
  compact?: boolean;
  inline?: boolean;
  role?: 'status' | 'alert';
  className?: string;
}) {
  return (
    <div
      role={role}
      data-hue={hue}
      data-compact={compact || inline || undefined}
      data-inline={inline || undefined}
      className={cn('jobs-empty', className)}
    >
      <JobsIllustration art={art} />
      {inline ? (
        <div className="jobs-empty__text">
          <p className="jobs-empty__title">{title}</p>
          {hint ? <p className="jobs-empty__hint">{hint}</p> : null}
        </div>
      ) : (
        <>
          <p className="jobs-empty__title">{title}</p>
          {hint ? <p className="jobs-empty__hint">{hint}</p> : null}
        </>
      )}
      {actions ? <div className="jobs-empty__actions">{actions}</div> : null}
    </div>
  );
}
