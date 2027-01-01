import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckIcon, PanelRightIcon, PinIcon, PinOffIcon } from 'lucide-react';
import { useJobsDensity } from '@jobs/shell/layout/useJobsDensity';
import { useJobsStudioOptional } from './JobsStudioContext';
import { useJobsStudioStore, type StudioPinInput } from './studioStore';

export interface PinButtonProps {
  item: StudioPinInput;
  size?: 'xs' | 'sm';
  showLabel?: boolean;
  /** `ghost`: a borderless icon button for dense card footers. */
  variant?: 'default' | 'ghost';
  className?: string;
}

export function PinButton({
  item,
  size = 'xs',
  showLabel = false,
  variant = 'default',
  className = '',
}: PinButtonProps) {
  const studio = useJobsStudioOptional();
  const fallbackStore = useJobsStudioStore({ live: !studio });
  const prefs = studio?.prefs ?? fallbackStore.prefs;
  const pinItem = studio?.pinItem ?? fallbackStore.pinItem;
  const unpinItem = studio?.unpinItem ?? fallbackStore.unpinItem;

  const existing = prefs.pins.find((p) => p.id === item.id) ?? null;
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const density = useJobsDensity();

  useEffect(() => {
    if (!open) return;
    const reposition = () => {
      const btn = triggerRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const menuW = 224;
      const menuH = 204;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const spaceBelow = vh - rect.bottom;
      const top =
        spaceBelow >= menuH || spaceBelow >= rect.top
          ? Math.min(rect.bottom + 6, Math.max(8, vh - menuH - 8))
          : Math.max(8, rect.top - menuH - 6);
      const left = Math.max(8, Math.min(rect.right - menuW, vw - menuW - 8));
      setCoords({ top, left });
    };
    reposition();
    // Land on the checked zone (or the first item) so arrows work at once.
    const frame = requestAnimationFrame(() => {
      const menu = menuRef.current;
      (
        menu?.querySelector<HTMLElement>('[aria-checked="true"]') ??
        menu?.querySelector<HTMLElement>('[role^="menuitem"]')
      )?.focus();
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      const menu = menuRef.current;
      if (!menu || !menu.contains(document.activeElement)) return;
      if (e.key === 'Tab') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      const items = Array.from(menu.querySelectorAll<HTMLElement>('[role^="menuitem"]'));
      const index = items.indexOf(document.activeElement as HTMLElement);
      const next =
        e.key === 'ArrowDown'
          ? (index + 1) % items.length
          : e.key === 'ArrowUp'
            ? (index - 1 + items.length) % items.length
            : e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? items.length - 1
                : -1;
      if (next < 0 || items.length === 0) return;
      e.preventDefault();
      items[next]?.focus();
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && !menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  const ghost = variant === 'ghost';
  const sizeClass = ghost
    ? 'size-7 justify-center rounded-md'
    : size === 'sm'
      ? 'h-8 px-2.5 text-[12px] rounded-lg gap-1.5'
      : 'h-7 px-2 text-[12px] rounded-md gap-1';
  const toneClass = ghost
    ? existing
      ? 'border-transparent bg-transparent text-ink hover:bg-[var(--jobs-muted-fill)]'
      : 'border-transparent bg-transparent text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink'
    : existing
      ? 'border-[color-mix(in_srgb,var(--text)_28%,var(--border))] bg-[var(--jobs-muted-fill)] text-ink'
      : 'border-edge bg-panel text-ink2 hover:bg-[var(--jobs-muted-fill)] hover:text-ink';

  return (
    <>
      <button
        tabIndex={0}
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={
          existing
            ? `Pinned ${item.label} to the right dock. Manage pin`
            : `Pin ${item.label} to Studio`
        }
        title={existing ? 'Pinned to the right dock' : 'Pin to the right dock'}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={`inline-flex shrink-0 items-center font-medium border transition-colors ${sizeClass} ${toneClass} ${className}`}
      >
        <PinIcon className={`h-3.5 w-3.5 ${existing ? 'fill-current text-ink' : ''}`} aria-hidden />
        {showLabel && !ghost ? <span>{existing ? 'Pinned (the right dock)' : 'Pin'}</span> : null}
      </button>

      {open && typeof document !== 'undefined'
        ? createPortal(
            // Jobs tokens (--jobs-muted-fill…) are scoped to .jobs-app; the portal leaves it.
            <div className="jobs-app" data-density={density}>
              <div
                ref={menuRef}
                id={menuId}
                role="menu"
                aria-label={`Pin destination for ${item.label}`}
                style={{ top: `${coords.top}px`, left: `${coords.left}px` }}
                onClick={(e) => e.stopPropagation()}
                className="fixed z-[var(--z-popover,400)] w-56 rounded-xl border border-edge bg-panel p-1.5 shadow-xl ring-1 ring-black/10 dark:ring-white/10"
              >
                <div className="px-2 py-1 text-[12px] font-medium text-ink3">Pin to Studio</div>
                <button
                  tabIndex={0}
                  type="button"
                  role="menuitemradio"
                  aria-checked={existing !== null}
                  onClick={() => {
                    pinItem(item);
                    setOpen(false);
                    triggerRef.current?.focus();
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[12px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jh-glow)] ${
                    existing
                      ? 'bg-[var(--jobs-muted-fill)] font-medium text-ink'
                      : 'text-ink2 hover:bg-panel2 hover:text-ink'
                  }`}
                >
                  <PanelRightIcon className="h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block leading-tight">Right dock</span>
                    <span className="block text-[12px] font-normal text-ink3">
                      Pinned &amp; notes drawer
                    </span>
                  </span>
                  {existing ? (
                    <CheckIcon className="h-3.5 w-3.5 shrink-0 text-ink" aria-hidden />
                  ) : null}
                </button>

                {existing ? (
                  <>
                    <div className="my-1 h-px bg-edge" />
                    <button
                      tabIndex={0}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        unpinItem(item.id);
                        setOpen(false);
                        triggerRef.current?.focus();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-bad transition-colors hover:bg-bad/10 focus-visible:bg-bad/10 focus-visible:outline-none"
                    >
                      <PinOffIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      <span>Unpin from the right dock</span>
                    </button>
                  </>
                ) : null}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
