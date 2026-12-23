import { useId, useState } from 'react';
import { CheckIcon, ChevronDownIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { Resume, ResumeMapping } from './data/resumesApi';
import { parseNotices, parseVerdictLine, unresolvedNoticeCount } from './parseDiagnostics';

/**
 * What the parser could not work out, and where to fix it — one collapsed row
 * until the learner asks for the list.
 *
 * Notices resolve individually as the résumé is edited, and the heading changes
 * once any of them do — a list that keeps nagging about a field the user has
 * already filled reads as broken.
 */
export function ParseReviewNotice({
  resume,
  mapping = resume.mapping,
  onFocusField,
  open: controlledOpen,
  onOpenChange,
}: {
  resume: Resume;
  mapping?: ResumeMapping;
  /** Scrolls to and focuses the named mapping path in the editor. */
  onFocusField?: (fieldPath: string) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const listId = useId();
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;
  const diagnostics = resume.parseDiagnostics;
  const notices = parseNotices(diagnostics, mapping);
  if (!diagnostics || notices.length === 0) return null;

  const outstanding = unresolvedNoticeCount(notices);
  const anyResolved = outstanding < notices.length;
  const verdict = parseVerdictLine(diagnostics);

  return (
    <section
      className="resume-review"
      data-resume-review
      data-outstanding={outstanding > 0 || undefined}
      tabIndex={-1}
      aria-label="Parsing notes"
    >
      <button
        tabIndex={0}
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen(!open)}
        className="resume-review__toggle"
      >
        <span className="resume-review__dot" aria-hidden />
        <span className="resume-review__title">
          {anyResolved ? 'Original parser notes' : 'A few details need review'}
        </span>
        <span className="resume-review__meta">
          {outstanding > 0 ? `${outstanding} to check` : 'All resolved'}
          {verdict ? ` · ${verdict}` : ''}
        </span>
        <ChevronDownIcon
          className={cn(
            'h-3.5 w-3.5 shrink-0 text-ink3 transition-transform',
            open && 'rotate-180',
          )}
          aria-hidden
        />
      </button>
      {open ? (
        <ul id={listId} className="resume-review__list">
          {anyResolved ? (
            <li className="resume-review__note">
              These notes came from the original parse and may already be fixed by your edits.
            </li>
          ) : null}
          {notices.map(({ id, text, resolved, fieldPath }) => (
            <li key={id} className="resume-review__item">
              {resolved ? (
                <CheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-good" aria-hidden="true" />
              ) : (
                <span
                  className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-warn"
                  aria-hidden="true"
                />
              )}
              <span className={resolved ? 'text-ink3 line-through' : 'text-ink2'}>
                {text}
                {resolved ? <span className="sr-only"> (resolved)</span> : null}
              </span>
              {!resolved && fieldPath && onFocusField ? (
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => onFocusField(fieldPath)}
                  className="resume-review__fix"
                >
                  Fix
                  <span className="sr-only"> {text}</span>
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
