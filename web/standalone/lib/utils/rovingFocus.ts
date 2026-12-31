import type { KeyboardEvent } from 'react';

/**
 * Arrow-key movement for a composite widget that uses roving `tabIndex`.
 *
 * A `role="tablist"` / `role="radiogroup"` whose non-active children carry
 * `tabIndex={-1}` is only half of the ARIA contract: Tab reaches the group, and
 * arrow keys are then the *only* way to reach the other options. Without a
 * keydown handler those options are unreachable by keyboard entirely — the
 * widget looks correct to a screen reader and cannot be operated.
 *
 * Attach to the container element:
 *
 *   <div role="tablist" onKeyDown={(e) => rovingKeyDown(e, '[role="tab"]')}>
 *
 * Options are discovered from the DOM, so the caller does not have to keep an
 * index in state. `activate` follows the ARIA "selection follows focus" pattern
 * used by both tabs and radios: moving focus also picks the option. Pass
 * `activate: false` for a manual-activation tablist.
 */
export function rovingKeyDown(
  event: KeyboardEvent<HTMLElement>,
  itemSelector: string,
  options: { activate?: boolean; orientation?: 'horizontal' | 'vertical' | 'both' } = {},
): void {
  const { activate = true, orientation = 'both' } = options;
  const horizontal = orientation !== 'vertical';
  const vertical = orientation !== 'horizontal';

  let delta = 0;
  let jumpTo: 'first' | 'last' | null = null;
  switch (event.key) {
    case 'ArrowRight':
      if (!horizontal) return;
      delta = 1;
      break;
    case 'ArrowLeft':
      if (!horizontal) return;
      delta = -1;
      break;
    case 'ArrowDown':
      if (!vertical) return;
      delta = 1;
      break;
    case 'ArrowUp':
      if (!vertical) return;
      delta = -1;
      break;
    case 'Home':
      jumpTo = 'first';
      break;
    case 'End':
      jumpTo = 'last';
      break;
    default:
      return;
  }

  const container = event.currentTarget;
  const items = Array.from(container.querySelectorAll<HTMLElement>(itemSelector)).filter(
    (item) => !item.hasAttribute('disabled') && item.getAttribute('aria-disabled') !== 'true',
  );
  if (items.length < 2) return;

  const active = document.activeElement;
  const current = items.findIndex((item) => item === active);
  // Focus outside the items (on the container itself) enters at the near end
  // rather than stepping from index 0, which skipped the first option.
  const first = items[0];
  const last = items[items.length - 1];
  const next =
    jumpTo === 'first'
      ? first
      : jumpTo === 'last'
        ? last
        : current < 0
          ? delta > 0
            ? first
            : last
          : items[(current + delta + items.length) % items.length];
  if (!next) return;

  event.preventDefault();
  event.stopPropagation();
  next.focus();
  if (activate) next.click();
}
