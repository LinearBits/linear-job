import { useDeferredValue, useMemo, useState } from 'react';
import { CheckIcon, SearchIcon, StarIcon } from 'lucide-react';
import { useTemplateLibrary } from '@/lib/templates';
import { cn } from '@/lib/utils/cn';
import { searchTemplates, type TemplateDefinition } from '@linearbits/shared/templates';
import { resolveSectionOrder } from '../customize/editorModelTargets';
import type { ResumeMapping, ResumePresentation } from '../data/resumesApi';
import {
  RESUME_TEMPLATES,
  availableResumeTemplates,
  resolveTemplate,
  type ResumeTemplateCategory,
  type ResumeTemplateEntry,
} from '../ResumeTemplate';
import {
  TEMPLATE_GUIDE,
  TEMPLATE_PURPOSES,
  leadingOrder,
  purposeLabel,
  type TemplatePurpose,
} from '../templates/templateGuide';
import { StudioCard, TemplateThumb } from './StudioCard';

type Shelf = ResumeTemplateCategory | 'starred' | 'recent';

const CATEGORIES: readonly { id: ResumeTemplateCategory; label: string }[] = [
  { id: 'classic', label: 'Classic' },
  { id: 'modern', label: 'Modern' },
  { id: 'executive', label: 'Executive' },
  { id: 'technical', label: 'Technical' },
  { id: 'creative', label: 'Creative' },
];

const FIELD =
  'h-8 w-full min-w-0 rounded-lg border border-edge bg-panel text-xs text-ink placeholder:text-ink3 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';

const DESIGNS = new Map<string, TemplateDefinition<string>>(
  RESUME_TEMPLATES.map((template) => {
    const guide = TEMPLATE_GUIDE[template.id];
    return [
      template.id,
      {
        id: template.id,
        title: template.label,
        description: template.blurb,
        category: template.category,
        tags: [...guide.bestFor.map(purposeLabel), ...(guide.note ? [guide.note] : [])],
        payload: template.id,
      },
    ];
  }),
);

function TemplateTile({
  template,
  mapping,
  active,
  starred,
  onPick,
  onStar,
}: {
  template: ResumeTemplateEntry;
  mapping: ResumeMapping;
  active: boolean;
  starred: boolean;
  onPick: () => void;
  onStar: () => void;
}) {
  const note = TEMPLATE_GUIDE[template.id].note;
  return (
    <li className="group relative min-w-0">
      <button
        tabIndex={0}
        type="button"
        aria-pressed={active}
        onClick={onPick}
        className="resume-template-tile w-full"
        data-compact=""
        aria-label={`${template.label} template${template.public ? '' : ' (staff preview)'}`}
        title={[template.blurb, note, template.public ? '' : 'Staff preview']
          .filter(Boolean)
          .join(' · ')}
      >
        <TemplateThumb mapping={mapping} templateId={template.id} />
        <span className="flex w-full min-w-0 items-center gap-1 font-medium text-ink">
          <span className="truncate">{template.label}</span>
          {active ? <CheckIcon className="h-3 w-3 shrink-0 text-ink2" aria-hidden /> : null}
          {!template.public ? (
            <span className="resume-template-tile__staff-dot" aria-hidden />
          ) : null}
        </span>
      </button>
      <button
        tabIndex={0}
        type="button"
        aria-pressed={starred}
        aria-label={`Star ${template.label}`}
        onClick={onStar}
        className={cn(
          'absolute end-1 top-1 grid size-6 place-items-center rounded-md border border-edge bg-panel text-ink3 hover:text-ink focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] group-hover:opacity-100 pointer-coarse:opacity-100',
          starred ? 'text-warn opacity-100' : 'opacity-0',
        )}
      >
        <StarIcon className="h-3 w-3" fill={starred ? 'currentColor' : 'none'} aria-hidden />
      </button>
    </li>
  );
}

/** The template gallery in the Design panel: search, who it suits, stars and recent use. */
export function ResumeTemplatePicker({
  mapping,
  staff,
  onTemplateChange,
  onPresentationChange,
}: {
  mapping: ResumeMapping;
  /** Staff also see the templates not yet released. */
  staff: boolean;
  onTemplateChange: (templateId: string) => void;
  onPresentationChange: (patch: Partial<ResumePresentation>) => void;
}) {
  const [shelf, setShelf] = useState<Shelf>('all');
  const [purpose, setPurpose] = useState<TemplatePurpose | ''>('');
  const [query, setQuery] = useState('');
  const { stars, recent, library } = useTemplateLibrary<string>('jobs', 'resume-designs');
  const thumbMapping = useDeferredValue(mapping);
  const active = resolveTemplate(mapping.templateId);
  const templates = availableResumeTemplates(mapping, { staff });

  const found = useMemo(
    () => new Set(searchTemplates([...DESIGNS.values()], query).map((design) => design.id)),
    [query],
  );
  const matching = templates.filter(
    (template) =>
      found.has(template.id) && (!purpose || TEMPLATE_GUIDE[template.id].bestFor.includes(purpose)),
  );
  const starred = matching.filter((template) => stars.has(template.id));
  const used = recent.flatMap((id) => matching.find((template) => template.id === id) ?? []);
  const visible =
    shelf === 'all'
      ? matching
      : shelf === 'starred'
        ? starred
        : shelf === 'recent'
          ? used
          : matching.filter((template) => template.category === shelf);
  const shelves: readonly { id: Shelf; label: string }[] = [
    { id: 'all', label: 'All' },
    ...(stars.size > 0 ? [{ id: 'starred' as const, label: 'Starred' }] : []),
    ...(recent.length > 0 ? [{ id: 'recent' as const, label: 'Recent' }] : []),
    ...CATEGORIES,
  ];

  const current = templates.find((template) => template.id === active);
  const guide = TEMPLATE_GUIDE[active];
  const order = leadingOrder(resolveSectionOrder(mapping.presentation?.sectionOrder), guide.lead);
  const clear = () => {
    setQuery('');
    setPurpose('');
    setShelf('all');
  };

  return (
    <StudioCard
      title="Template"
      collapsible
      summary={current?.label ?? 'Template'}
      aside={<span className="resume-studio-card__count">{visible.length}</span>}
    >
      <div className="grid grid-cols-2 gap-1.5">
        <div className="relative min-w-0">
          <SearchIcon
            className="pointer-events-none absolute start-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink3"
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Serif"
            aria-label="Search templates"
            className={cn(FIELD, 'ps-7 pe-2')}
          />
        </div>
        <select
          value={purpose}
          onChange={(event) => setPurpose(event.target.value as TemplatePurpose | '')}
          aria-label="Best for"
          className={cn(FIELD, 'px-2')}
        >
          <option value="">Best for: anything</option>
          {TEMPLATE_PURPOSES.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Template categories">
        {shelves.map((item) => (
          <button
            tabIndex={0}
            key={item.id}
            type="button"
            aria-pressed={shelf === item.id}
            onClick={() => setShelf(item.id)}
            className="resume-focus-chip"
          >
            {item.label}
          </button>
        ))}
      </div>
      {visible.length > 0 ? (
        // Three small live thumbnails a row; what each layout does is its tooltip.
        <ul className="m-0 grid list-none grid-cols-3 gap-1.5 p-0">
          {visible.map((template) => (
            <TemplateTile
              key={template.id}
              template={template}
              mapping={thumbMapping}
              active={active === template.id}
              starred={stars.has(template.id)}
              onPick={() => {
                library.markUsed(template.id);
                onTemplateChange(template.id);
              }}
              onStar={() => library.setStar(template.id, !stars.has(template.id))}
            />
          ))}
        </ul>
      ) : (
        <p className="m-0 text-xs text-ink3" role="status">
          No template matches.{' '}
          <button tabIndex={0} type="button" className="rstudio-link" onClick={clear}>
            Show all
          </button>
        </p>
      )}
      {current && guide.bestFor.length > 0 ? (
        <div className="grid gap-1 text-xs text-ink3">
          <p className="m-0">
            <strong className="font-medium text-ink2">{current.label}.</strong> {current.blurb}.
            Good for: {guide.bestFor.map(purposeLabel).join(', ').toLowerCase()}.
          </p>
          {order && guide.lead ? (
            <button
              tabIndex={0}
              type="button"
              className="jobs-btn-soft rstudio-mini justify-self-start"
              onClick={() => onPresentationChange({ sectionOrder: order })}
            >
              Put {guide.lead.join(' and ')} first
            </button>
          ) : null}
        </div>
      ) : null}
    </StudioCard>
  );
}
