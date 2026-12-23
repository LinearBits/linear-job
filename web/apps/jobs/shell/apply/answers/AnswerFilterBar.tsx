import { HeartIcon, SearchIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { AnswerCategory } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { APPLY_INPUT as INPUT_CLASS } from '../applyUi';
import { CATEGORIES, CATEGORY_CHIP, CHIP_OFF, CHIP_ON } from './answerLibraryHelpers';

/** Coverage readiness meter, search bar, and category/favorite filter chips for saved answers. */
export function AnswerFilterBar({
  coveredCategories,
  defaultAnswerCount,
  savedSearch,
  onSavedSearchChange,
  resultsCurrent,
  loadedCount,
  totalMatches,
  searching,
  totals,
  categoryFilter,
  onCategoryFilterChange,
  favoritesOnly,
  onToggleFavoritesOnly,
  favoriteCount,
}: {
  coveredCategories: number;
  defaultAnswerCount: number;
  savedSearch: string;
  onSavedSearchChange: (value: string) => void;
  resultsCurrent: boolean;
  loadedCount: number;
  totalMatches: number;
  searching: boolean;
  totals: Partial<Record<AnswerCategory, number>>;
  categoryFilter: 'all' | AnswerCategory;
  onCategoryFilterChange: (filter: 'all' | AnswerCategory) => void;
  favoritesOnly: boolean;
  onToggleFavoritesOnly: () => void;
  favoriteCount: number;
}) {
  if (!(totalMatches > 0 || savedSearch || favoriteCount > 0 || favoritesOnly)) {
    return null;
  }

  const readinessPct = Math.round((coveredCategories / CATEGORIES.length) * 100);

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span
        className="inline-flex h-7 shrink-0 items-center gap-2 pr-1 text-[12px] text-ink3"
        title={`Category coverage: ${coveredCategories}/${CATEGORIES.length} · ${defaultAnswerCount} default${defaultAnswerCount === 1 ? '' : 's'}`}
      >
        <span className="font-medium tabular-nums text-ink">
          {coveredCategories}/{CATEGORIES.length}
        </span>
        covered
        <span className="jobs-meter w-12" aria-hidden>
          <span style={{ width: `${readinessPct}%` }} />
        </span>
        <span className="tabular-nums" aria-hidden>
          {defaultAnswerCount}★
        </span>
        <span className="sr-only">
          {defaultAnswerCount} default{defaultAnswerCount === 1 ? '' : 's'}
        </span>
      </span>
      <label className="relative min-w-[10rem] flex-1">
        <SearchIcon
          className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
          aria-hidden
        />
        <input
          type="search"
          aria-label="Search saved answers"
          className={cn(INPUT_CLASS, 'h-7 pl-8')}
          placeholder="Find a saved answer"
          value={savedSearch}
          maxLength={120}
          onChange={(event) => onSavedSearchChange(event.target.value)}
        />
      </label>
      <span className="shrink-0 text-[12px] tabular-nums text-ink3">
        {resultsCurrent
          ? `${loadedCount} of ${totalMatches}`
          : searching
            ? 'Searching…'
            : 'Search unavailable'}
      </span>
      <div
        role="group"
        aria-label="Filter answers by category"
        className="flex w-full flex-wrap items-center gap-1"
      >
        <button
          tabIndex={0}
          type="button"
          aria-pressed={categoryFilter === 'all'}
          onClick={() => onCategoryFilterChange('all')}
          className={cn(CATEGORY_CHIP, categoryFilter === 'all' ? CHIP_ON : CHIP_OFF)}
        >
          All
        </button>
        {favoriteCount > 0 || favoritesOnly ? (
          <button
            tabIndex={0}
            type="button"
            aria-pressed={favoritesOnly}
            onClick={onToggleFavoritesOnly}
            title="Only the answers you marked as favorites"
            className={cn(CATEGORY_CHIP, 'tabular-nums', favoritesOnly ? CHIP_ON : CHIP_OFF)}
          >
            <HeartIcon
              className="h-3 w-3"
              aria-hidden
              fill={favoritesOnly ? 'currentColor' : 'none'}
            />
            <span>Favorites</span>
            <span className="opacity-70">{favoriteCount}</span>
          </button>
        ) : null}
        {CATEGORIES.map((cat) => {
          const count = totals[cat.id] ?? 0;
          if (count === 0) return null;
          const active = categoryFilter === cat.id;
          return (
            <button
              tabIndex={0}
              key={cat.id}
              type="button"
              aria-pressed={active}
              data-hue={cat.hue}
              onClick={() => onCategoryFilterChange(active ? 'all' : cat.id)}
              className={cn(CATEGORY_CHIP, 'tabular-nums', active ? CHIP_ON : CHIP_OFF)}
            >
              <span>{cat.label}</span>
              <span className="opacity-70">{count}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
