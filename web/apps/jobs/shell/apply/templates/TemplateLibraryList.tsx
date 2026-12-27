import {
  ClockIcon,
  CopyPlusIcon,
  LayersIcon,
  PencilIcon,
  SparklesIcon,
  StarIcon,
  Trash2Icon,
  UserRoundIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { APPLY_BTN_SECONDARY, APPLY_ICON_BTN } from '../applyUi';
import {
  TEMPLATE_FAMILIES,
  TEMPLATE_KIND_LABELS,
  familyLabel,
  type JobTemplate,
} from './jobTemplates';
import {
  PERSONAL_FILTERS,
  filterLabel,
  filteredTemplates,
  type LibraryFilter,
  type LibrarySection,
} from './libraryFilters';
import { TEMPLATE_FAMILY_ICONS, type FamilyIcon } from './templateFamilyIcons';
import type { WritingLibrary } from './useWritingLibrary';

export interface LibraryFilterOption {
  readonly id: LibraryFilter;
  readonly label: string;
  readonly count: number;
  readonly Icon: FamilyIcon;
}

const FILTER_ICONS: Readonly<Record<'all' | 'fits' | 'yours' | 'starred' | 'recent', FamilyIcon>> =
  {
    all: LayersIcon,
    fits: SparklesIcon,
    yours: UserRoundIcon,
    starred: StarIcon,
    recent: ClockIcon,
  };

export function libraryFilterOptions(
  library: WritingLibrary,
  fits: readonly JobTemplate[],
): readonly LibraryFilterOption[] {
  const general = [
    ...(fits.length > 0 ? (['fits'] as const) : []),
    'all' as const,
    ...PERSONAL_FILTERS,
  ];
  const count = (id: LibraryFilter) => filteredTemplates(id, library, fits).length;
  return [
    ...general.map((id) => ({
      id,
      label: filterLabel(id),
      count: count(id),
      Icon: FILTER_ICONS[id],
    })),
    ...TEMPLATE_FAMILIES.map(({ id, label }) => ({
      id,
      label,
      count: count(id),
      Icon: TEMPLATE_FAMILY_ICONS[id],
    })),
  ];
}

/** The filters as a list: used beside the templates, and inside the toolbar's menu. */
export function LibraryFilterList({
  options,
  active,
  onPick,
  className,
}: {
  readonly options: readonly LibraryFilterOption[];
  readonly active: LibraryFilter;
  readonly onPick: (id: LibraryFilter) => void;
  readonly className?: string | undefined;
}) {
  const firstFamily = TEMPLATE_FAMILIES[0]?.id;
  return (
    <div role="group" aria-label="Template families" className={cn('flex flex-col', className)}>
      {options.map(({ id, label, count, Icon }) => (
        <button
          key={id}
          type="button"
          tabIndex={0}
          data-option
          aria-pressed={id === active}
          onClick={() => onPick(id)}
          className={cn(
            'flex min-h-8 w-full items-center gap-2.5 rounded-md px-2 py-1 text-start text-[13px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jh-glow)] pointer-coarse:min-h-11',
            id === firstFamily && 'mt-2',
            id === active
              ? 'bg-[var(--jobs-muted-fill)] font-medium text-ink'
              : 'text-ink2 hover:bg-[var(--jobs-muted-fill)] hover:text-ink',
          )}
        >
          <Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <span className="tabular-nums text-ink3">{count}</span>
        </button>
      ))}
    </div>
  );
}

const EMPTY_TEXT: Partial<Readonly<Record<LibraryFilter, string>>> = {
  yours: 'Nothing of yours yet. Write one here, or open any template and save your version.',
  starred: 'Star a template to keep it here.',
  recent: 'Templates you use show up here.',
};

function TemplateRow({
  template,
  library,
  showFamily,
  onOpen,
  onEdit,
}: {
  readonly template: JobTemplate;
  readonly library: WritingLibrary;
  readonly showFamily: boolean;
  readonly onOpen: (template: JobTemplate) => void;
  readonly onEdit: (template: JobTemplate) => void;
}) {
  const starred = library.stars.has(template.id);
  // An answer's title is the whole question, and its group is the heading above it.
  const isAnswer = template.family === 'answer';
  const about = isAnswer ? '' : (template.when ?? template.description);
  const meta = showFamily
    ? familyLabel(template.family)
    : template.own
      ? 'Yours'
      : isAnswer
        ? ''
        : TEMPLATE_KIND_LABELS[template.kind];
  return (
    <li className="group/row flex min-w-0 items-center rounded-md hover:bg-[var(--jobs-muted-fill)] focus-within:bg-[var(--jobs-muted-fill)]">
      <button
        type="button"
        tabIndex={0}
        onClick={() => onOpen(template)}
        className="flex min-h-9 min-w-0 flex-1 cursor-pointer flex-col justify-center gap-x-4 rounded-md px-2 py-1.5 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jh-glow)] md:flex-row md:items-center md:justify-start pointer-coarse:min-h-11"
      >
        <span
          className={cn(
            'min-w-0 text-[13px] font-medium text-ink',
            about ? 'md:w-[44%] md:shrink-0 md:truncate' : 'md:flex-1',
          )}
        >
          {template.title}
        </span>
        {about ? (
          <span className="min-w-0 truncate text-[12px] text-ink3 md:flex-1">{about}</span>
        ) : null}
        {meta ? <span className="shrink-0 text-[12px] text-ink3 max-md:hidden">{meta}</span> : null}
      </button>
      <button
        type="button"
        tabIndex={0}
        aria-pressed={starred}
        aria-label={`Star ${template.title}`}
        title={starred ? 'Remove star' : 'Star'}
        onClick={() => library.star(template, !starred)}
        className={cn(
          APPLY_ICON_BTN,
          starred
            ? 'text-warn'
            : 'pointer-fine:opacity-0 pointer-fine:focus-visible:opacity-100 pointer-fine:group-hover/row:opacity-100 pointer-fine:group-focus-within/row:opacity-100',
        )}
      >
        <StarIcon className={cn('size-3.5', starred && 'fill-current')} aria-hidden />
      </button>
      {template.own ? (
        <MoreMenu label={`Actions for ${template.title}`} iconOnly width={208}>
          {(close) => (
            <>
              <MenuItem
                icon={PencilIcon}
                label="Edit"
                close={close}
                opensDialog
                onClick={() => onEdit(template)}
              />
              <MenuItem
                icon={CopyPlusIcon}
                label="Duplicate"
                close={close}
                onClick={() => library.duplicate(template)}
              />
              <MenuItem
                icon={Trash2Icon}
                label="Delete"
                hint="You can undo this"
                close={close}
                onClick={() => library.remove(template)}
              />
            </>
          )}
        </MoreMenu>
      ) : (
        <button
          type="button"
          tabIndex={0}
          aria-label={`Make ${template.title} yours`}
          title="Make it yours"
          onClick={() => library.duplicate(template)}
          className={cn(
            APPLY_ICON_BTN,
            'max-sm:hidden pointer-fine:opacity-0 pointer-fine:focus-visible:opacity-100 pointer-fine:group-hover/row:opacity-100 pointer-fine:group-focus-within/row:opacity-100',
          )}
        >
          <CopyPlusIcon className="size-3.5" aria-hidden />
        </button>
      )}
    </li>
  );
}

/** Every template as one line each: a title to scan, a reason to use it, and its actions. */
export function TemplateLibraryList({
  sections,
  filter,
  query,
  library,
  onFilter,
  onClearSearch,
  onOpen,
  onEdit,
  onCreate,
}: {
  readonly sections: readonly LibrarySection[];
  readonly filter: LibraryFilter;
  readonly query: string;
  readonly library: WritingLibrary;
  readonly onFilter: (filter: LibraryFilter) => void;
  readonly onClearSearch: () => void;
  readonly onOpen: (template: JobTemplate) => void;
  readonly onEdit: (template: JobTemplate) => void;
  readonly onCreate: () => void;
}) {
  const words = query.trim();
  const mixed = Boolean(words) || !TEMPLATE_FAMILIES.some((family) => family.id === filter);
  if (sections.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-[var(--jobs-hairline)] px-4 py-10 text-center">
        <p role="status" className="m-0 max-w-[26rem] text-[13px] text-ink2">
          {words
            ? `No templates match “${words}” in ${filterLabel(filter)}.`
            : (EMPTY_TEXT[filter] ?? 'Nothing here yet.')}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          {words ? (
            <button
              type="button"
              tabIndex={0}
              className={APPLY_BTN_SECONDARY}
              onClick={onClearSearch}
            >
              Clear search
            </button>
          ) : null}
          {words && filter !== 'all' ? (
            <button
              type="button"
              tabIndex={0}
              className={APPLY_BTN_SECONDARY}
              onClick={() => onFilter('all')}
            >
              Search all templates
            </button>
          ) : null}
          {filter === 'yours' || (words && filter === 'all') ? (
            <button type="button" tabIndex={0} className={APPLY_BTN_SECONDARY} onClick={onCreate}>
              New template
            </button>
          ) : null}
          {!words && filter !== 'yours' && filter !== 'all' ? (
            <button
              type="button"
              tabIndex={0}
              className={APPLY_BTN_SECONDARY}
              onClick={() => onFilter('all')}
            >
              Show all templates
            </button>
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {words ? (
        <p role="status" className="m-0 px-2 text-[12px] text-ink3">
          {sections[0]?.total ?? 0} {sections[0]?.total === 1 ? 'match' : 'matches'}
        </p>
      ) : null}
      {sections.map(({ id, label, templates, total, more }) => (
        <section key={id} aria-label={label || 'Templates'} className="min-w-0">
          {label ? (
            <div className="flex items-center gap-2 px-2 pb-1">
              <h3 className="m-0 text-[12px] font-semibold text-ink2">{label}</h3>
              <span className="text-[12px] tabular-nums text-ink3">{total}</span>
              {more ? (
                <button
                  type="button"
                  tabIndex={0}
                  onClick={() => onFilter(more)}
                  aria-label={`Show all ${label}`}
                  className="ms-auto rounded-sm text-[12px] font-medium text-ink3 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                >
                  Show all
                </button>
              ) : null}
            </div>
          ) : null}
          <ul aria-label={label || 'Templates'} className="m-0 list-none p-0">
            {templates.map((template) => (
              <TemplateRow
                key={template.id}
                template={template}
                library={library}
                showFamily={mixed && !TEMPLATE_FAMILIES.some((family) => family.id === id)}
                onOpen={onOpen}
                onEdit={onEdit}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
