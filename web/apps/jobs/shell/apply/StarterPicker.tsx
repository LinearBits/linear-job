import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpenIcon, SearchIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { guardUnsavedLinkClick } from '@jobs/hooks/useUnsavedEdits';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { APPLY_BTN_PRIMARY, APPLY_INPUT } from './applyUi';

export interface StarterPickerItem {
  id: string;
  category: string;
  title: string;
  subtitle?: string;
  preview: string;
}

/**
 * Sample starting points behind one "Samples" pill: the popover holds the
 * search, the categories, the list and a preview, so the card keeps its row.
 */
export function StarterPicker({
  label,
  items,
  categories,
  onUse,
  libraryHref,
}: {
  libraryHref?: string;
  label: string;
  items: StarterPickerItem[];
  categories: { id: string; label: string }[];
  onUse: (id: string) => void;
}) {
  return (
    <FilterDropdown
      label={`Samples · ${items.length}`}
      ariaLabel={`Samples · ${items.length} — ${label}`}
      icon={BookOpenIcon}
      align="end"
      width={560}
    >
      {(close) => (
        <StarterPanel
          label={label}
          items={items}
          categories={categories}
          {...(libraryHref ? { libraryHref } : {})}
          onUse={(id) => {
            onUse(id);
            close();
          }}
        />
      )}
    </FilterDropdown>
  );
}

function StarterPanel({
  label,
  items,
  categories,
  onUse,
  libraryHref,
}: {
  libraryHref?: string;
  label: string;
  items: StarterPickerItem[];
  categories: { id: string; label: string }[];
  onUse: (id: string) => void;
}) {
  const [category, setCategory] = useState('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return items.filter(
      (item) =>
        (category === 'all' || item.category === category) &&
        (!needle ||
          `${item.title} ${item.subtitle ?? ''} ${item.preview}`
            .toLocaleLowerCase()
            .includes(needle)),
    );
  }, [category, items, query]);
  const picked = visible.find((item) => item.id === selected) ?? visible[0];

  return (
    <div className="flex min-h-0 flex-col gap-2 p-2.5">
      <p className="text-[12px] text-ink3">
        Samples are starting points. Finish every template field with your own facts before saving.
        {libraryHref ? (
          <>
            {' '}
            <Link
              to={libraryHref}
              onClick={guardUnsavedLinkClick}
              className="font-medium text-ink2 hover:text-ink hover:underline"
            >
              Open the template library
            </Link>{' '}
            for emails, offers, and more.
          </>
        ) : null}
      </p>
      <div className="relative">
        <SearchIcon
          className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
          aria-hidden
        />
        <input
          type="search"
          aria-label={`Search ${label.toLowerCase()}`}
          className={cn(APPLY_INPUT, 'h-8 pl-8')}
          placeholder="Search samples"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Sample categories">
        {[{ id: 'all', label: 'All' }, ...categories].map((item) => (
          <button
            tabIndex={0}
            key={item.id}
            type="button"
            aria-pressed={category === item.id}
            className={cn(
              'inline-flex h-6 items-center rounded-md px-2 text-[12px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] max-sm:h-9 max-sm:px-3',
              category === item.id
                ? 'bg-[var(--jobs-muted-fill)] text-ink'
                : 'text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink',
            )}
            onClick={() => setCategory(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {picked ? (
        <div className="grid min-w-0 gap-2 md:grid-cols-[minmax(11rem,2fr)_minmax(0,3fr)]">
          <ul className="max-h-56 overflow-y-auto overscroll-contain rounded-lg border border-[var(--jobs-hairline)]">
            {visible.map((item) => (
              <li key={item.id} className="border-b border-[var(--jobs-hairline)] last:border-b-0">
                <button
                  tabIndex={0}
                  type="button"
                  aria-current={picked.id === item.id ? 'true' : undefined}
                  className={cn(
                    'w-full px-2.5 py-2 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jh-glow)]',
                    picked.id === item.id
                      ? 'bg-[var(--jobs-muted-fill)]'
                      : 'hover:bg-[var(--jobs-muted-fill)]',
                  )}
                  onClick={() => setSelected(item.id)}
                >
                  <span className="block text-[length:var(--fs-xs)] font-medium text-ink">
                    {item.title}
                  </span>
                  {item.subtitle ? (
                    <span className="block text-[12px] text-ink3">{item.subtitle}</span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
          <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-[var(--jobs-hairline)] p-3">
            <div className="flex items-start justify-between gap-2">
              <strong className="text-[length:var(--fs-xs)] font-semibold text-ink">
                {picked.title}
              </strong>
              <button
                tabIndex={0}
                type="button"
                className={APPLY_BTN_PRIMARY}
                onClick={() => onUse(picked.id)}
              >
                Use sample
              </button>
            </div>
            <p className="max-h-48 overflow-y-auto overscroll-contain whitespace-pre-wrap text-[12px] leading-relaxed text-ink2">
              {picked.preview}
            </p>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-2 py-4 text-center text-[length:var(--fs-xs)] text-ink3">
          <p role="status">
            {query.trim() ? `No samples match “${query.trim()}”.` : 'No samples in this category.'}
          </p>
          <button
            tabIndex={0}
            type="button"
            className="rounded-sm font-medium text-ink2 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
            onClick={() => {
              setQuery('');
              setCategory('all');
            }}
          >
            Show all samples
          </button>
        </div>
      )}
    </div>
  );
}
