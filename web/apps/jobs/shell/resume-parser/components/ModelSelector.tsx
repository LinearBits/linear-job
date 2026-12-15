import type { KeyboardEvent } from 'react';
import { Check, WandSparkles } from 'lucide-react';
import { chromeText, cn, focusRing, RADIUS_CTRL } from '@linearbits/sdk/ui';
import type { ParserDescriptor } from '../lib/types';

/**
 * One analysis model at a time; arrow keys, Home, and End move the choice like
 * any radio group, with left and right following the reading direction.
 */
export function ModelSelector({
  parsers,
  selectedId,
  disabled = false,
  onSelect,
}: {
  readonly parsers: readonly ParserDescriptor[];
  readonly selectedId: string;
  readonly disabled?: boolean;
  readonly onSelect: (id: string) => void;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = parsers.length - 1;
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
    const back = rtl ? 'ArrowRight' : 'ArrowLeft';
    let next = index;
    if (event.key === forward || event.key === 'ArrowDown') next = index === last ? 0 : index + 1;
    else if (event.key === back || event.key === 'ArrowUp') next = index === 0 ? last : index - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else return;
    event.preventDefault();
    const parser = parsers[next];
    if (parser) onSelect(parser.id);
    const radios =
      event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="radio"]');
    radios?.[next]?.focus();
  };

  return (
    <div data-print="hide" className="flex flex-wrap items-center gap-2">
      <span className={cn(chromeText.xs, 'inline-flex items-center gap-1 font-semibold text-ink2')}>
        <WandSparkles aria-hidden="true" className="size-3.5 text-[var(--eh-ink)]" />
        Analyze with
      </span>
      <div
        role="radiogroup"
        aria-label="Analysis model"
        className="inline-flex max-w-full flex-wrap gap-0.5 rounded-[var(--radius)] border border-edge bg-panel2 p-0.5"
      >
        {parsers.map((parser, index) => {
          const active = parser.id === selectedId;
          return (
            <button
              key={parser.id}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={`${parser.name}. ${parser.description}`}
              tabIndex={active ? 0 : -1}
              title={parser.description}
              disabled={disabled}
              onClick={() => onSelect(parser.id)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={cn(
                focusRing,
                RADIUS_CTRL,
                'inline-flex items-center gap-1.5 px-2 py-1 text-start disabled:opacity-50',
                active
                  ? 'bg-panel text-ink shadow-sm ring-1 ring-[var(--eh-line)]'
                  : 'text-ink2 hover:bg-panel/60 hover:text-ink',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'grid size-4 place-items-center rounded-full border',
                  active
                    ? 'border-transparent bg-[var(--eh)] text-[var(--eh-contrast)]'
                    : 'border-edge2',
                )}
              >
                {active && <Check className="size-3" />}
              </span>
              <span className="flex flex-col leading-tight">
                <strong className={cn(chromeText.xs, 'font-semibold')}>{parser.name}</strong>
                <small className={cn(chromeText.tight, 'text-ink3')}>{parser.kind}</small>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
