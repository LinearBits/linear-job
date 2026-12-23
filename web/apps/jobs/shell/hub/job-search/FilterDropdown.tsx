import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useInRouterContext, useLocation } from 'react-router-dom';
import { CheckIcon, ChevronDownIcon, XIcon, type LucideIcon } from 'lucide-react';
import { listFocusables, tabWrapTarget } from '@linearbits/shared/ui/focusable';
import { cn } from '@/lib/utils/cn';
import { useJobsDensity } from '@jobs/shell/layout/useJobsDensity';

/** Marks an open dropdown panel so board-level shortcuts stay out of it. */
const JOBS_POPOVER_ATTR = 'data-jobs-popover';

export function anyJobsPopoverOpen(): boolean {
  return document.querySelector(`[${JOBS_POPOVER_ATTR}]`) != null;
}

const PANEL_MARGIN = 8;

/** Below this much room under the pill, a panel opens upward when there is more room above. */
const MIN_ROOM_BELOW = 280;

interface PanelPosition {
  top: number | null;
  bottom: number | null;
  left: number;
  maxHeight: number;
}

function placePanel(trigger: HTMLElement, width: number, align: 'start' | 'end'): PanelPosition {
  const rect = trigger.getBoundingClientRect();
  const viewportW = window.innerWidth || document.documentElement.clientWidth;
  const viewportH = window.innerHeight || document.documentElement.clientHeight;
  const panelW = Math.min(width, viewportW - PANEL_MARGIN * 2);
  const preferred = align === 'end' ? rect.right - panelW : rect.left;
  const left = Math.max(PANEL_MARGIN, Math.min(preferred, viewportW - panelW - PANEL_MARGIN));
  const roomBelow = viewportH - rect.bottom - 6 - 12;
  const roomAbove = rect.top - 6 - 12;
  if (roomBelow < MIN_ROOM_BELOW && roomAbove > roomBelow) {
    return {
      top: null,
      bottom: viewportH - rect.top + 6,
      left,
      maxHeight: Math.max(120, roomAbove),
    };
  }
  return { top: rect.bottom + 6, bottom: null, left, maxHeight: Math.max(120, roomBelow) };
}

/**
 * A trigger inside an open modal `<dialog>` (the mobile Studio drawer) must
 * portal its panel into that dialog: the dialog sits in the top layer, above
 * any z-index on `<body>`.
 */
function portalHost(trigger: HTMLElement | null): HTMLElement {
  return trigger?.closest<HTMLElement>('dialog[open]') ?? document.body;
}

/** Viewport coordinates, shifted when the host makes its own box for fixed children. */
function withinHost(pos: PanelPosition, host: HTMLElement): PanelPosition {
  if (host === document.body) return pos;
  const cs = getComputedStyle(host);
  const boxed =
    cs.transform !== 'none' ||
    cs.filter !== 'none' ||
    /paint|layout|strict|content/.test(cs.contain);
  if (!boxed) return pos;
  const box = host.getBoundingClientRect();
  const viewportH = window.innerHeight || document.documentElement.clientHeight;
  return {
    top: pos.top == null ? null : pos.top - box.top,
    bottom: pos.bottom == null ? null : pos.bottom - (viewportH - box.bottom),
    left: pos.left - box.left,
    maxHeight: pos.maxHeight,
  };
}

function samePosition(a: PanelPosition | null, b: PanelPosition): boolean {
  return (
    a != null &&
    a.top === b.top &&
    a.bottom === b.bottom &&
    a.left === b.left &&
    a.maxHeight === b.maxHeight
  );
}

/** Rendered (not `display:none`) — jsdom has no layout, so treat everything as rendered there. */
function isShown(el: HTMLElement, anyRects: boolean): boolean {
  return !anyRects || el.getClientRects().length > 0;
}

/**
 * Closes an open panel when the path changes under a pill that stays mounted
 * (back/forward, a keyboard shortcut). Query-only changes keep it open: a
 * filter pick rewrites the search string while the panel is in use.
 */
function CloseOnPathChange({ onChange }: { onChange: () => void }) {
  const { pathname } = useLocation();
  const openedAt = useRef(pathname);
  useEffect(() => {
    if (pathname !== openedAt.current) onChange();
  }, [pathname, onChange]);
  return null;
}

/**
 * A filter pill that opens an anchored panel: the board's one dropdown
 * primitive (filters, sort, view). The panel portals to `<body>` so the board's
 * scroll frame never clips it, and re-anchors while the page scrolls.
 * Escape and an outside click close it; focus returns to the pill.
 */
export function FilterDropdown({
  label,
  value = null,
  active = false,
  icon: Icon,
  align = 'start',
  width = 288,
  onClear,
  ariaLabel,
  ariaCurrent,
  triggerDetail,
  panelAriaLabel,
  keepMounted = false,
  variant = 'pill',
  className,
  children,
}: {
  /** The filter's name, shown when nothing is picked ("Work mode"). */
  label: string;
  /** Optional override for the floating panel's aria-label (defaults to label). */
  panelAriaLabel?: string;
  /** The picked value, shown instead of the label when active ("Hybrid"); a quiet control always shows it. */
  value?: string | null;
  active?: boolean;
  icon?: LucideIcon | undefined;
  align?: 'start' | 'end';
  width?: number;
  /** Shows a clear button joined to the pill while it is active. */
  onClear?: () => void;
  ariaLabel?: string;
  /** Navigation disclosures can represent the current group of pages. */
  ariaCurrent?: 'true' | undefined;
  /** Optional context between the label and chevron, such as a page or count. */
  triggerDetail?: ReactNode;
  /** Retains a small panel so the closing transition can finish. */
  keepMounted?: boolean;
  /** `quiet` drops the border for toolbar-end controls (sort, view). */
  variant?: 'pill' | 'quiet';
  className?: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // The portaled panel leaves the page's subtree, so it carries the hue of the
  // row it opened from (Salaries' emerald, AI Apply's indigo…).
  const [hue, setHue] = useState('sky');
  const [position, setPosition] = useState<PanelPosition | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const density = useJobsDensity();
  const inRouter = useInRouterContext();

  const close = useCallback((restoreFocus = true) => {
    // Blur first so a field mid-edit (pay Min/Max) commits: Firefox and Safari
    // fire no blur when the focused element is removed with the panel.
    const active = document.activeElement as HTMLElement | null;
    if (active && panelRef.current?.contains(active)) active.blur();
    setOpen(false);
    if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus());
  }, []);
  // Leaving the page drops a half-typed field rather than committing it into
  // the next route's query.
  const dismiss = useCallback(() => setOpen(false), []);

  const reposition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    // A responsive toolbar can move the trigger into a drawer while the
    // portaled panel is open. Don't leave it floating at the viewport origin.
    if (trigger.checkVisibility?.() === false) {
      dismiss();
      return;
    }
    const next = withinHost(placePanel(trigger, width, align), portalHost(trigger));
    setPosition((prev) => (samePosition(prev, next) ? prev : next));
  }, [align, width, dismiss]);

  // Every render while open: a pick can re-wrap the pill row and move the pill.
  useLayoutEffect(() => {
    if (open) reposition();
  });

  useEffect(() => {
    if (!open) return;
    let frame = 0;
    const onMove = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(reposition);
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onMove);
    if (triggerRef.current) observer?.observe(triggerRef.current);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [close, open, reposition]);

  // Land on the picked option (or the first control) so arrows work at once; a
  // read-only panel takes focus itself so Tab and Escape still belong to it.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel || panel.contains(document.activeElement)) return;
      const target =
        panel.querySelector<HTMLElement>('[data-option][aria-current="page"]') ??
        panel.querySelector<HTMLElement>('[data-option][aria-pressed="true"]:not(:disabled)') ??
        listFocusables(panel)[0] ??
        panel;
      target.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const onPanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const panel = panelRef.current;
    if (!panel) return;
    // The panel lives at the end of <body>: leaving it by Tab closes it and
    // returns to the pill, so focus order matches what is on screen.
    if (event.key === 'Tab') {
      const focusables = listFocusables(panel);
      if (
        focusables.length === 0 ||
        tabWrapTarget(focusables, document.activeElement, event.shiftKey) !== null
      ) {
        event.preventDefault();
        close();
      }
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    // Fields keep their own arrows (step a number, change a select).
    const target = event.target as HTMLElement;
    if (target.closest('input, select, textarea')) return;
    const all = Array.from(panel.querySelectorAll<HTMLElement>('[data-option]:not(:disabled)'));
    const anyRects = all.some((el) => el.getClientRects().length > 0);
    const options = all.filter((el) => isShown(el, anyRects));
    if (options.length === 0) return;
    event.preventDefault();
    if (event.key === 'Home' || event.key === 'End') {
      options[event.key === 'Home' ? 0 : options.length - 1]?.focus();
      return;
    }
    const index = options.indexOf(document.activeElement as HTMLElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    const next = options[(index + step + options.length) % options.length];
    next?.focus();
  };

  const quiet = variant === 'quiet';
  const shown = value && (active || quiet) ? value : label;
  const openPanel = () => {
    setHue(triggerRef.current?.closest('[data-hue]')?.getAttribute('data-hue') ?? 'sky');
    setOpen(true);
  };

  return (
    <span className={cn('relative inline-flex shrink-0 items-stretch', className)}>
      <button
        tabIndex={0}
        ref={triggerRef}
        type="button"
        aria-current={ariaCurrent}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open || keepMounted ? panelId : undefined}
        aria-label={ariaLabel ?? (active && value ? `${label}: ${value}` : label)}
        onClick={() => (open ? close() : openPanel())}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' || open) return;
          event.preventDefault();
          openPanel();
        }}
        className={cn(
          'jobs-filter-pill inline-flex h-8 min-w-0 max-w-[15rem] items-center gap-1.5 whitespace-nowrap text-[length:var(--fs-xs)] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]',
          quiet ? 'rounded-md px-2' : 'rounded-lg border pl-2.5 pr-2',
          active && onClear && !quiet && 'rounded-r-none border-r-0 pr-2',
          active
            ? 'jobs-filter-pill--on'
            : quiet
              ? 'text-ink2 hover:bg-[var(--jobs-muted-fill)] hover:text-ink'
              : 'border-edge bg-panel text-ink2 hover:border-edge2 hover:text-ink',
          open && !active && 'border-edge2 bg-[var(--jobs-muted-fill)] text-ink',
        )}
      >
        {Icon ? <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden /> : null}
        <span className="min-w-0 truncate">{shown}</span>
        {triggerDetail}
        <ChevronDownIcon
          className={cn('h-3.5 w-3.5 shrink-0 opacity-70 transition', open && 'rotate-180')}
          aria-hidden
        />
      </button>
      {active && onClear && !quiet ? (
        <button
          tabIndex={0}
          type="button"
          onClick={() => {
            onClear();
            // This button unmounts with the value; keep focus on the pill.
            triggerRef.current?.focus();
          }}
          aria-label={`Clear ${label.toLowerCase()} filter`}
          className="jobs-filter-pill jobs-filter-pill--on jobs-filter-pill__clear grid h-8 w-7 shrink-0 place-items-center rounded-r-lg pr-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]"
        >
          <XIcon className="h-3.5 w-3.5" aria-hidden />
        </button>
      ) : null}
      {(open || (keepMounted && typeof document !== 'undefined')) &&
        createPortal(
          <div className="jobs-app" data-density={density} data-hue={hue}>
            <div
              ref={panelRef}
              id={panelId}
              role="dialog"
              aria-label={panelAriaLabel || label}
              tabIndex={-1}
              hidden={!open}
              inert={!open}
              aria-hidden={!open || undefined}
              {...(open ? { [JOBS_POPOVER_ATTR]: '' } : {})}
              onKeyDown={onPanelKeyDown}
              onBlur={(event) => {
                if (!open) return;
                const next = event.relatedTarget as Node | null;
                if (!next) return;
                if (panelRef.current?.contains(next) || triggerRef.current?.contains(next)) return;
                close(false);
              }}
              style={{
                position: 'fixed',
                ...(position?.bottom != null
                  ? { bottom: position.bottom }
                  : { top: position?.top ?? 0 }),
                left: position?.left ?? 0,
                width: `min(${width}px, calc(100vw - ${PANEL_MARGIN * 2}px))`,
                maxHeight: position?.maxHeight ?? 420,
                visibility: position ? 'visible' : 'hidden',
              }}
              data-placement={position?.bottom != null ? 'top' : 'bottom'}
              className={cn(
                'jobs-filter-panel z-[60] flex flex-col overflow-y-auto overscroll-contain rounded-lg border border-edge bg-panel text-ink shadow-theme-lg outline-none [scrollbar-width:thin]',
                keepMounted && 'jobs-filter-panel--retained',
              )}
            >
              {children(() => close())}
            </div>
          </div>,
          portalHost(triggerRef.current),
        )}
      {open && inRouter ? <CloseOnPathChange onChange={dismiss} /> : null}
    </span>
  );
}

/** Panel header: the filter name and an optional Clear. */
export function DropdownHeader({
  title,
  onClear,
}: {
  title: string;
  onClear?: (() => void) | undefined;
}) {
  return (
    <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-edge/70 px-3">
      <span className="text-[length:var(--fs-xs)] font-medium text-ink3">{title}</span>
      {onClear ? (
        <button
          tabIndex={0}
          type="button"
          onClick={onClear}
          aria-label={`Clear ${title.toLowerCase()}`}
          className="rounded-md px-1.5 py-0.5 text-[length:var(--fs-xs)] font-medium text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
        >
          Clear
        </button>
      ) : null}
    </div>
  );
}

/** The scrolling option list inside a panel. */
export function DropdownList({
  children,
  ariaLabel,
  className,
}: {
  children: ReactNode;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        'flex min-h-0 flex-col gap-px overflow-y-auto overscroll-contain p-1.5 [scrollbar-width:thin]',
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * One choice in a panel: a radio dot (one-of) or check box (many-of), the
 * label, an optional hint line, and a facet count.
 */
export function DropdownOption({
  selected,
  multi = false,
  label,
  hint,
  count,
  countLabel = 'matching jobs',
  icon: Icon,
  hue,
  disabled = false,
  onSelect,
}: {
  selected: boolean;
  multi?: boolean;
  label: string;
  hint?: string | undefined;
  count?: number | null | undefined;
  /** What the count counts, read with it ("12 roles"). */
  countLabel?: string;
  icon?: LucideIcon | undefined;
  hue?: string | undefined;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      tabIndex={disabled ? -1 : 0}
      type="button"
      data-option
      aria-pressed={selected}
      disabled={disabled}
      onClick={onSelect}
      data-hue={hue}
      className={cn(
        'grid min-h-8 w-full grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-2.5 rounded-md px-2 py-1 text-left text-[length:var(--fs-sm)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]',
        selected
          ? 'bg-[var(--jobs-muted-fill)] font-medium text-ink'
          : 'text-ink2 hover:bg-[var(--jobs-muted-fill)] hover:text-ink',
        disabled && 'cursor-not-allowed opacity-50 hover:bg-transparent',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'grid size-4 shrink-0 place-items-center border transition',
          multi ? 'rounded' : 'rounded-full',
          selected
            ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast,#fff)]'
            : 'border-edge bg-panel',
        )}
      >
        {selected ? (
          multi ? (
            <CheckIcon className="size-3" strokeWidth={3} />
          ) : (
            <span className="size-1.5 rounded-full bg-current" />
          )
        ) : null}
      </span>
      <span className="flex min-w-0 items-center gap-2">
        {Icon ? (
          <Icon
            className={cn('h-3.5 w-3.5 shrink-0', hue ? 'text-[var(--jh)]' : 'text-ink3')}
            strokeWidth={2.2}
            aria-hidden
          />
        ) : null}
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{label}</span>
          {hint ? (
            <span className="truncate text-[length:var(--fs-2xs)] font-normal text-ink3">
              {hint}
            </span>
          ) : null}
        </span>
      </span>
      {count != null ? (
        <span
          className={cn(
            'min-w-[1.75rem] text-right text-[length:var(--fs-xs)] tabular-nums',
            selected ? 'text-ink2' : 'text-ink3',
          )}
        >
          {count.toLocaleString()}
          <span className="sr-only">{` ${countLabel}`}</span>
        </span>
      ) : (
        <span />
      )}
    </button>
  );
}
