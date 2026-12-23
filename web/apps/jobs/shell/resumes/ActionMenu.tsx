import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDownIcon, type LucideIcon } from 'lucide-react';
import { useAnchoredPopover } from '@linearbits/shared/ui/useAnchoredPopover';
import { cn } from '@/lib/utils/cn';

export interface ActionMenuItem {
  id: string;
  label: string;
  description?: string;
  icon: LucideIcon;
  onSelect: () => void;
  disabled?: boolean;
  selected?: boolean;
  /** Why the item is disabled, read as its tooltip. */
  title?: string | undefined;
}

const PANEL_WIDTH = 260;

const TRIGGER_BASE =
  'inline-flex shrink-0 items-center justify-center gap-1.5 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] disabled:pointer-events-none disabled:opacity-50';

const TRIGGER_VARIANTS = {
  primary: 'bg-accent text-[var(--accent-contrast)] hover:brightness-95',
  secondary:
    'border border-edge bg-panel text-ink2 hover:border-[color-mix(in_oklab,var(--text)_18%,var(--border))] hover:bg-[var(--jobs-muted-fill)] hover:text-ink',
} as const;

const TRIGGER_SIZES = {
  md: 'h-10 rounded-xl px-4 text-sm',
  sm: 'h-8 rounded-lg px-2.5 text-xs',
} as const;

/**
 * A button that opens a short list of actions (a WAI-ARIA menu button): arrow
 * keys move between items, Escape or an outside press closes it, and Escape
 * hands focus back to the trigger. The panel renders in a portal, so it styles
 * itself with utilities rather than the `.jobs-app`-scoped sheet.
 */
export function ActionMenu({
  label,
  icon: Icon,
  items,
  variant = 'secondary',
  size = 'md',
  align = 'right',
  className,
  labelClassName,
  ariaLabel,
  disabled,
}: {
  label: string;
  icon: LucideIcon;
  items: readonly ActionMenuItem[];
  variant?: keyof typeof TRIGGER_VARIANTS;
  size?: keyof typeof TRIGGER_SIZES;
  align?: 'left' | 'right';
  className?: string;
  /** e.g. `sr-only sm:not-sr-only` for an icon-only trigger on phones. */
  labelClassName?: string;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const close = useCallback(() => setOpen(false), []);
  const { anchorRef, panelRef, pos, panelStyle } = useAnchoredPopover({
    open,
    onClose: close,
    align,
    placement: 'below',
    panelWidth: PANEL_WIDTH,
    gap: 6,
  });
  const ready = open && pos !== null;

  useEffect(() => {
    if (!ready) return;
    const selected = itemsRef.current.findIndex((item) => item.selected && !item.disabled);
    const first = selected >= 0 ? selected : itemsRef.current.findIndex((item) => !item.disabled);
    if (first >= 0) itemRefs.current[first]?.focus();
  }, [ready]);

  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      anchorRef.current?.focus();
      return;
    }
    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }
    const enabled = items.flatMap((item, index) => (item.disabled ? [] : [index]));
    if (enabled.length === 0) return;
    const position = enabled.indexOf(
      itemRefs.current.findIndex((node) => node === document.activeElement),
    );
    const target =
      event.key === 'ArrowDown'
        ? enabled[(position + 1) % enabled.length]
        : event.key === 'ArrowUp'
          ? enabled[(position - 1 + enabled.length) % enabled.length]
          : event.key === 'Home'
            ? enabled[0]
            : event.key === 'End'
              ? enabled[enabled.length - 1]
              : undefined;
    if (target === undefined) return;
    event.preventDefault();
    itemRefs.current[target]?.focus();
  };

  return (
    <>
      <button
        tabIndex={disabled ? -1 : 0}
        ref={anchorRef}
        type="button"
        aria-label={ariaLabel ?? label}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className={cn(TRIGGER_BASE, TRIGGER_VARIANTS[variant], TRIGGER_SIZES[size], className)}
      >
        <Icon className="h-4 w-4 shrink-0" aria-hidden />
        <span className={labelClassName}>{label}</span>
        <ChevronDownIcon
          className={cn('h-3.5 w-3.5 shrink-0 transition-transform', open && 'rotate-180')}
          aria-hidden
        />
      </button>
      {open && pos && panelStyle
        ? createPortal(
            <div
              ref={panelRef}
              id={menuId}
              role="menu"
              aria-label={ariaLabel ?? label}
              style={panelStyle}
              onKeyDown={moveFocus}
              className="fixed z-[200] flex flex-col gap-0.5 overflow-y-auto overscroll-contain rounded-xl border border-edge bg-panel p-1 text-ink shadow-theme-xl animate-auth-popover-in"
            >
              {items.map((item, index) => {
                const ItemIcon = item.icon;
                return (
                  <button
                    key={item.id}
                    ref={(node) => {
                      itemRefs.current[index] = node;
                    }}
                    type="button"
                    role={item.selected === undefined ? 'menuitem' : 'menuitemradio'}
                    aria-checked={item.selected}
                    tabIndex={-1}
                    disabled={item.disabled}
                    title={item.title}
                    onClick={() => {
                      setOpen(false);
                      anchorRef.current?.focus();
                      item.onSelect();
                    }}
                    className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-[length:var(--fs-sm)] text-ink transition-colors hover:bg-panel2 focus-visible:bg-panel2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-edge2 aria-checked:bg-panel2 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <ItemIcon className="mt-0.5 h-4 w-4 shrink-0 text-ink3" aria-hidden />
                    <span className="min-w-0">
                      <span className="block font-medium">{item.label}</span>
                      {item.description ? (
                        <span className="mt-0.5 block text-xs leading-4 text-ink3">
                          {item.description}
                        </span>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
