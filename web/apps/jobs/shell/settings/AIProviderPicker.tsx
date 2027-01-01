import { ArrowUpRightIcon, CheckIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { AIProviderId } from '@/platform/api/profileIntegrationsApi';
import type { useAIProviderStatus } from './useAIProviderStatus';

type ProviderStatus = ReturnType<typeof useAIProviderStatus>;

/** One line per provider; the state reads from its icon and, for the active key, a word. */
export function AIProviderPicker({
  providers,
  savedFor,
  disabledSet,
  currentId,
  readOnly,
  saving,
  onSelect,
}: {
  providers: ProviderStatus['providers'];
  savedFor: ProviderStatus['savedFor'];
  disabledSet: ProviderStatus['disabled'];
  /** The provider whose details are open, if any. */
  currentId: AIProviderId | null;
  readOnly: boolean;
  saving: boolean;
  onSelect: (id: AIProviderId) => void;
}) {
  return (
    <div
      role="group"
      aria-label="AI providers"
      className="grid grid-cols-[repeat(auto-fit,minmax(min(9rem,100%),1fr))] gap-1.5"
    >
      {providers.map((entry) => {
        const saved = savedFor(entry.id);
        const off = disabledSet.has(entry.id);
        const current = entry.id === currentId;
        const state = off
          ? 'disabled'
          : saved?.active
            ? 'active'
            : saved
              ? `connected${saved.hint ? ` · ${saved.hint}` : ''}`
              : '';
        return (
          <button
            tabIndex={off || saving || (readOnly && !saved) ? -1 : 0}
            key={entry.id}
            type="button"
            disabled={off || saving || (readOnly && !saved)}
            aria-pressed={current}
            onClick={() => onSelect(entry.id)}
            title={saved ? `${entry.label} is ${state}` : entry.description}
            className={cn(
              'flex h-8 min-w-0 items-center gap-1.5 rounded-lg border px-2 text-start text-[length:var(--fs-xs)] transition',
              current
                ? 'border-accent bg-[var(--jobs-muted-fill)]'
                : 'border-edge bg-panel hover:border-edge2',
              off && 'opacity-50',
            )}
          >
            <span className="min-w-0 flex-1 truncate font-semibold text-ink">
              {entry.label}
              {state ? <span className="sr-only"> ({state})</span> : null}
            </span>
            {saved?.active ? (
              <span
                aria-hidden
                className="shrink-0 text-[length:var(--fs-2xs)] font-semibold text-good"
              >
                Active
              </span>
            ) : saved ? (
              <CheckIcon className="size-3.5 shrink-0 text-good" aria-hidden />
            ) : off ? null : (
              <ArrowUpRightIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
            )}
          </button>
        );
      })}
    </div>
  );
}
