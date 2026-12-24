import { useCallback, useMemo } from 'react';
import {
  StarIcon,
  CalendarCheck2Icon,
  ChevronDownIcon,
  ChevronUpIcon,
  InboxIcon,
  RotateCcwIcon,
  SparklesIcon,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useFeatureGate } from '@/platform/config/useSiteConfigFeatures';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';

/**
 * The cards under Follow-ups and Pipeline, in their default order; ids are what
 * the prefs persist. Those two always lead, so they are not in the list.
 */
export const HOME_CARDS = [
  { id: 'interviews', title: 'Upcoming interviews', icon: CalendarCheck2Icon },
  { id: 'resume', title: 'Résumé readiness', icon: SparklesIcon },
  { id: 'alerts', title: 'Company watchlist', icon: StarIcon },
  { id: 'outreach', title: 'Inbox', icon: InboxIcon },
] as const satisfies readonly { id: string; title: string; icon: LucideIcon }[];

export type HomeCardId = (typeof HOME_CARDS)[number]['id'];

const DEFAULT_ORDER: readonly HomeCardId[] = HOME_CARDS.map((card) => card.id);
const KNOWN = new Set<string>(DEFAULT_ORDER);

/** The saved order (unknown and repeated ids dropped), then any card it does not name. */
function orderHomeCards(saved: readonly string[]): HomeCardId[] {
  const ordered: HomeCardId[] = [];
  for (const id of saved) {
    if (KNOWN.has(id) && !ordered.includes(id as HomeCardId)) ordered.push(id as HomeCardId);
  }
  return [...ordered, ...DEFAULT_ORDER.filter((id) => !ordered.includes(id))];
}

/** Which Home cards show, in what order, persisted in the Jobs UI prefs. */
export function useHomeLayout() {
  const { prefs, update } = useJobsUiPrefs();
  const gate = useFeatureGate();
  const available = useMemo(
    () =>
      DEFAULT_ORDER.filter((id) => {
        if (id === 'resume') return gate(['jobs_resumes']);
        if (id === 'interviews') return gate(['jobs_interviews']);
        if (id === 'outreach') return gate(['jobs_inbox']);
        return true;
      }),
    [gate],
  );
  const order = useMemo(
    () => orderHomeCards(prefs.homeCardOrder).filter((id) => available.includes(id)),
    [prefs.homeCardOrder, available],
  );
  const hidden = useMemo(
    () => new Set(order.filter((id) => prefs.homeHiddenCards.includes(id))),
    [prefs.homeHiddenCards, order],
  );
  const visible = useMemo(() => order.filter((id) => !hidden.has(id)), [order, hidden]);
  const customized = hidden.size > 0 || order.some((id, index) => id !== available[index]);

  const toggle = useCallback(
    (id: HomeCardId) =>
      update((prev) => ({
        ...prev,
        homeHiddenCards: prev.homeHiddenCards.includes(id)
          ? prev.homeHiddenCards.filter((item) => item !== id)
          : [...prev.homeHiddenCards, id],
      })),
    [update],
  );
  const move = useCallback(
    (id: HomeCardId, step: -1 | 1) =>
      update((prev) => {
        const next = orderHomeCards(prev.homeCardOrder);
        const enabled = next.filter((item) => available.includes(item));
        const other = enabled[enabled.indexOf(id) + step];
        if (!other || !enabled.includes(id)) return prev;
        const from = next.indexOf(id);
        const to = next.indexOf(other);
        next[from] = other;
        next[to] = id;
        return { ...prev, homeCardOrder: next };
      }),
    [available, update],
  );
  const reset = useCallback(
    () => update((prev) => ({ ...prev, homeCardOrder: [], homeHiddenCards: [] })),
    [update],
  );
  return { order, hidden, visible, customized, toggle, move, reset };
}

export type HomeLayout = ReturnType<typeof useHomeLayout>;

const MOVE_CLASS =
  'grid size-7 shrink-0 place-items-center rounded-md text-ink3 transition hover:bg-panel hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] aria-disabled:pointer-events-none aria-disabled:opacity-35';

/**
 * The Home cards list inside Home's "More" menu: a checkbox per card to show
 * or hide it, up and down to reorder, and Reset. `onAnnounce` says what
 * changed for screen readers; the caller keeps the live region mounted.
 */
export function HomeCustomizePanel({
  layout,
  onAnnounce,
}: {
  layout: HomeLayout;
  onAnnounce: (message: string) => void;
}) {
  const { order, hidden, customized, toggle, move, reset } = layout;

  // A move re-sorts the list under the pointer; keep focus on the moved card's
  // control (or its other arrow once this one hits the end).
  const moveAndRefocus = (panel: HTMLElement | null, id: HomeCardId, step: -1 | 1) => {
    move(id, step);
    const title = HOME_CARDS.find((card) => card.id === id)?.title ?? 'Card';
    onAnnounce(`${title} moved to position ${order.indexOf(id) + step + 1} of ${order.length}`);
    requestAnimationFrame(() => {
      const mine = panel?.querySelector<HTMLButtonElement>(
        `[data-move="${id}"][data-step="${step}"]`,
      );
      const other = panel?.querySelector<HTMLButtonElement>(
        `[data-move="${id}"][data-step="${-step}"]`,
      );
      (mine?.getAttribute('aria-disabled') === 'true' ? other : mine)?.focus();
    });
  };

  return (
    <>
      <ul aria-label="Home cards" className="flex flex-col gap-px">
        {order.map((id, index) => {
          const card = HOME_CARDS.find((item) => item.id === id)!;
          const Icon = card.icon;
          const shown = !hidden.has(id);
          const first = index === 0;
          const last = index === order.length - 1;
          return (
            <li
              key={id}
              className="flex min-h-9 items-center gap-1 rounded-lg pl-2 pr-1 transition hover:bg-panel2"
            >
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-1">
                <input
                  type="checkbox"
                  checked={shown}
                  onChange={() => {
                    toggle(id);
                    onAnnounce(`${card.title} ${shown ? 'hidden' : 'shown'} on Home`);
                  }}
                  className="h-4 w-4 shrink-0 cursor-pointer rounded border-input accent-[var(--accent)]"
                />
                <Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
                <span
                  className={cn(
                    'truncate text-[length:var(--fs-xs)] font-medium',
                    shown ? 'text-ink' : 'text-ink3',
                  )}
                >
                  {card.title}
                </span>
              </label>
              <button
                tabIndex={0}
                type="button"
                data-move={id}
                data-step={-1}
                aria-disabled={first}
                aria-label={`Move ${card.title} up`}
                onClick={(event) => {
                  if (!first) moveAndRefocus(event.currentTarget.closest('ul'), id, -1);
                }}
                className={MOVE_CLASS}
              >
                <ChevronUpIcon className="size-3.5" aria-hidden />
              </button>
              <button
                tabIndex={0}
                type="button"
                data-move={id}
                data-step={1}
                aria-disabled={last}
                aria-label={`Move ${card.title} down`}
                onClick={(event) => {
                  if (!last) moveAndRefocus(event.currentTarget.closest('ul'), id, 1);
                }}
                className={MOVE_CLASS}
              >
                <ChevronDownIcon className="size-3.5" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-1 flex items-center justify-between gap-2 border-t border-edge/70 px-2 pt-1.5">
        <span className="text-[length:var(--fs-2xs)] text-ink3">Saved on this device</span>
        <button
          tabIndex={0}
          type="button"
          onClick={() => {
            if (!customized) return;
            reset();
            onAnnounce('Home cards reset to the default order');
          }}
          aria-disabled={!customized}
          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[length:var(--fs-2xs)] font-semibold text-ink2 transition hover:bg-panel2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] aria-disabled:pointer-events-none aria-disabled:opacity-40"
        >
          <RotateCcwIcon className="size-3" aria-hidden />
          Reset
        </button>
      </div>
    </>
  );
}
