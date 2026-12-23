import { memo, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronRightIcon } from 'lucide-react';
import type { ResumeMapping } from '../data/resumesApi';
import { ResumeTemplate, type ResumeTemplateId } from '../ResumeTemplate';

/**
 * One titled section of a studio dock panel: a title row, then its content —
 * no box. `collapsible` turns the title into a disclosure: closed, the row
 * keeps a one-line `summary` (a count, the current pick) so the panel reads as
 * a short list of sections and the details open on demand.
 */
export function StudioCard({
  title,
  aside,
  children,
  collapsible = false,
  defaultOpen = true,
  summary,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  collapsible?: boolean;
  defaultOpen?: boolean;
  /** Shown on the title row while the section is closed. */
  summary?: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  // A section that starts closed for lack of content opens once content arrives.
  useEffect(() => {
    if (defaultOpen) setOpen(true);
  }, [defaultOpen]);
  if (!collapsible) {
    return (
      <section className="resume-studio-card">
        <h3 className="resume-studio-card__title">
          <span className="min-w-0 flex-1">{title}</span>
          {aside}
        </h3>
        {children}
      </section>
    );
  }
  return (
    <section className="resume-studio-card" data-collapsible="" data-open={open || undefined}>
      <h3 className="resume-studio-card__title">
        <button
          tabIndex={0}
          type="button"
          className="resume-studio-card__toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((value) => !value)}
        >
          <ChevronRightIcon className="resume-studio-card__chevron" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{title}</span>
          {!open && summary !== undefined && summary !== null ? (
            <span className="resume-studio-card__summary">{summary}</span>
          ) : null}
        </button>
        {open ? aside : null}
      </h3>
      {open ? (
        <div id={bodyId} className="resume-studio-card__body">
          {children}
        </div>
      ) : null}
    </section>
  );
}

/**
 * The top of the résumé drawn in one template, scaled to the tile's width.
 * Memoised and fed a deferred mapping: a keystroke re-renders the page now and
 * the tiles' full résumés in the background.
 */
export const TemplateThumb = memo(function TemplateThumb({
  mapping,
  templateId,
}: {
  mapping: ResumeMapping;
  templateId: ResumeTemplateId;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.2);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) setScale(entry.contentRect.width / 816);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className="resume-template-tile__thumb" aria-hidden="true">
      <div className="resume-template-tile__mini" style={{ transform: `scale(${scale})` }}>
        <ResumeTemplate mapping={mapping} templateId={templateId} />
      </div>
    </div>
  );
});
