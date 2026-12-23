import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { Loader2Icon, PlusIcon, XIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { APPLY_BTN_SOFT, APPLY_CHIP, APPLY_INPUT } from '../applyUi';
import { SettingsBlock } from './AIApplySettingsUI';
import {
  addRejectionPattern,
  listRejectionPatterns,
  removeRejectionPattern,
  type RejectionPattern,
  type RejectionPatternKind,
} from './learningApi';

const GROUPS: { kind: RejectionPatternKind; title: string; placeholder: string }[] = [
  {
    kind: 'title',
    title: 'Job titles you decline',
    placeholder: 'Add a title, such as Data Engineer',
  },
  { kind: 'skill', title: 'Skills you decline', placeholder: 'Add a skill, such as Kubernetes' },
];

function patternNote(p: RejectionPattern): string {
  if (p.source === 'manual') {
    return p.kind === 'title' ? 'Added by you · filtered out' : 'Added by you';
  }
  return `${p.rejected} declined`;
}

/**
 * Rejection reasons: job-title families and skill gaps learned from the jobs
 * you decline, plus ones you add. Matching jobs score lower; a title you add
 * yourself is filtered out entirely.
 */
export function RejectionPatternsCard() {
  const { queryClient } = useAppRuntime();
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<RejectionPatternKind, string>>({
    title: '',
    skill: '',
  });
  const [busy, setBusy] = useState<string | null>(null);

  const {
    data: loadedPatterns,
    error: queryError,
    isError,
    refetch,
  } = useQuery(
    {
      queryKey: ['jobs', 'ai-apply', 'rejection-patterns'],
      staleTime: 0,
      queryFn: ({ signal }) => listRejectionPatterns(signal),
    },
    queryClient,
  );
  const patterns = loadedPatterns ?? (isError ? [] : null);
  const error =
    mutationError ??
    (queryError
      ? queryError instanceof Error
        ? queryError.message
        : 'Could not load rejection reasons'
      : null);

  const add = async (kind: RejectionPatternKind) => {
    const label = drafts[kind].trim();
    if (!label) return;
    setBusy(`add:${kind}`);
    setMutationError(null);
    try {
      await addRejectionPattern(kind, label);
      setDrafts((d) => ({ ...d, [kind]: '' }));
      void refetch();
    } catch (err) {
      setMutationError(err instanceof Error ? err.message : 'Could not add that');
    } finally {
      setBusy(null);
    }
  };

  const remove = async (p: RejectionPattern) => {
    setBusy(`rm:${p.kind}:${p.key}`);
    setMutationError(null);
    try {
      await removeRejectionPattern(p.kind, p.key);
      void refetch();
    } catch (err) {
      setMutationError(err instanceof Error ? err.message : 'Could not remove that');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      {patterns === null ? (
        <SettingsBlock>
          <p className="flex items-center gap-2 text-[length:var(--fs-2xs)] text-ink3">
            <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
            Loading…
          </p>
        </SettingsBlock>
      ) : (
        GROUPS.map((group) => {
          const items = patterns.filter((p) => p.kind === group.kind);
          const inputId = `rejection-add-${group.kind}`;
          return (
            <SettingsBlock key={group.kind}>
              <p className="text-[12px] font-medium text-ink2">{group.title}</p>
              {items.length > 0 ? (
                <ul className="flex flex-wrap gap-1">
                  {items.map((p) => (
                    <li
                      key={p.key}
                      className={cn(
                        APPLY_CHIP,
                        'gap-1.5 pr-1',
                        p.muted ? 'bg-transparent text-ink3 line-through' : 'text-ink2',
                      )}
                    >
                      <span className="font-medium">{p.label}</span>
                      <span className="text-ink3">{p.muted ? 'off' : patternNote(p)}</span>
                      {!p.muted ? (
                        <button
                          tabIndex={0}
                          type="button"
                          className="grid size-4 place-items-center rounded text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
                          aria-label={`Remove ${p.label}`}
                          disabled={busy !== null}
                          onClick={() => void remove(p)}
                        >
                          <XIcon className="size-3" aria-hidden />
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
              <form
                className="flex gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  void add(group.kind);
                }}
              >
                <label htmlFor={inputId} className="sr-only">
                  {group.placeholder}
                </label>
                <input
                  id={inputId}
                  className={cn(APPLY_INPUT, 'h-8 min-w-0 flex-1')}
                  placeholder={
                    items.length === 0
                      ? `${group.placeholder} — or decline a job as “Not a fit”`
                      : group.placeholder
                  }
                  value={drafts[group.kind]}
                  onChange={(e) => setDrafts((d) => ({ ...d, [group.kind]: e.target.value }))}
                />
                <button
                  tabIndex={0}
                  type="submit"
                  className={APPLY_BTN_SOFT}
                  disabled={!drafts[group.kind].trim() || busy !== null}
                >
                  {busy === `add:${group.kind}` ? (
                    <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                  ) : (
                    <PlusIcon className="size-3.5" aria-hidden />
                  )}
                  Add
                </button>
              </form>
            </SettingsBlock>
          );
        })
      )}
      {error ? (
        <SettingsBlock>
          <p role="alert" className="text-[length:var(--fs-2xs)] text-bad">
            {error}
          </p>
        </SettingsBlock>
      ) : null}
    </>
  );
}
