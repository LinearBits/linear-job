import { memo } from 'react';
import { CheckIcon } from 'lucide-react';
import { chromeText, cn, focusRing, RADIUS_CTRL } from '@linearbits/sdk/ui';
import type { ParsedResume } from '../lib/types';
import { TemplatePreview } from '../templates/TemplatePreview';
import type { ResumeTemplate } from '../templates/types';

interface TemplateChoiceProps {
  readonly template: ResumeTemplate;
  readonly active: boolean;
  readonly onUse: (templateId: string) => void;
}

function TemplateTags({ tags }: { readonly tags: readonly string[] }) {
  return (
    <ul aria-label="Tags" className="flex flex-wrap gap-1">
      {tags.map((tag) => (
        <li
          key={tag}
          className={cn(chromeText.tight, 'rounded-full bg-panel2 px-1.5 py-0.5 text-ink2')}
        >
          {tag}
        </li>
      ))}
    </ul>
  );
}

function ActiveBadge({
  active,
  className,
}: {
  readonly active: boolean;
  readonly className?: string;
}) {
  return (
    <span
      className={cn(
        chromeText.tight,
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold shadow-sm',
        active ? 'bg-[var(--eh)] text-[var(--eh-contrast)]' : 'bg-panel text-ink2',
        className,
      )}
    >
      {active && <CheckIcon aria-hidden="true" className="size-3" />}
      {active ? 'Active' : 'Use template'}
    </span>
  );
}

const frame = (active: boolean) =>
  cn(
    'rounded-[var(--radius)] border bg-panel',
    active ? 'border-[var(--eh)] ring-2 ring-[var(--eh-line)]' : 'border-edge',
  );

/**
 * A gallery card: a live miniature of the template that sets it on click.
 * Memoised, so typing in the search does not redraw every miniature.
 */
export const TemplateCard = memo(function TemplateCard({
  template,
  active,
  onUse,
  resume,
}: TemplateChoiceProps & { readonly resume: ParsedResume }) {
  return (
    <article className={cn(frame(active), 'flex h-full flex-col overflow-hidden')}>
      <button
        tabIndex={0}
        type="button"
        aria-label={`Use ${template.name} template`}
        aria-pressed={active}
        onClick={() => onUse(template.id)}
        className={cn(
          focusRing,
          'relative block bg-panel2 p-3 text-start transition-colors hover:bg-[var(--eh-soft)] motion-reduce:transition-none',
        )}
      >
        <TemplatePreview template={template} resume={resume} />
        <ActiveBadge active={active} className="absolute end-2 top-2" />
      </button>
      <div className="flex flex-1 flex-col gap-1 px-3 py-2.5">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className={cn(chromeText.sm, 'font-semibold text-ink')}>{template.name}</h2>
          <span className={cn(chromeText.tight, 'shrink-0 text-ink3 uppercase')}>
            {template.format} · {template.category}
          </span>
        </div>
        <p className={cn(chromeText.xs, 'text-ink2')}>{template.description}</p>
        <div className="mt-auto pt-1">
          <TemplateTags tags={template.tags} />
        </div>
      </div>
    </article>
  );
});

/** A compact row for comparing templates by purpose without the miniatures. */
export function TemplateRow({ template, active, onUse }: TemplateChoiceProps) {
  return (
    <article
      className={cn(frame(active), 'flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5')}
    >
      <span
        aria-hidden="true"
        className="grid size-10 shrink-0 place-items-center rounded-md border border-edge"
        style={{ background: template.theme.paper }}
      >
        <span className="h-1 w-6 rounded-full" style={{ background: template.theme.accent }} />
      </span>
      <div className="min-w-[12rem] flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h2 className={cn(chromeText.sm, 'font-semibold text-ink')}>{template.name}</h2>
          <span className={cn(chromeText.tight, 'text-ink3 uppercase')}>
            {template.format} · {template.category}
          </span>
        </div>
        <p className={cn(chromeText.xs, 'text-ink2')}>{template.description}</p>
        <p className={cn(chromeText.xs, 'text-ink3')}>Best for {template.bestFor}</p>
      </div>
      <div className="hidden max-w-[16rem] md:block">
        <TemplateTags tags={template.tags} />
      </div>
      <button
        tabIndex={0}
        type="button"
        aria-label={`Use ${template.name} template`}
        aria-pressed={active}
        onClick={() => onUse(template.id)}
        className={cn(focusRing, RADIUS_CTRL, 'ms-auto shrink-0')}
      >
        <ActiveBadge
          active={active}
          className={cn(
            'min-h-8 border px-2.5 py-1 transition-colors motion-reduce:transition-none',
            active ? 'border-transparent' : 'border-edge hover:border-[var(--eh-line)]',
          )}
        />
      </button>
    </article>
  );
}
