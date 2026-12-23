import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2Icon, EyeOffIcon } from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { deleteJobMute, listJobMutes, type JobMuteItem } from '@jobs/shell/jobs/data/featuresApi';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { forgetMute } from './savedJobState';

const JOB_MUTES_QUERY_KEY = ['jobs', 'job-mutes'] as const;

function muteLabel(mute: JobMuteItem): string {
  const value = mute.targetValue?.trim();
  if (mute.kind === 'company') return value || 'A company';
  if (mute.kind === 'keyword') return value ? `Titles with “${value}”` : 'A keyword';
  return value || 'A role';
}

/**
 * Roles and companies muted on the account from a role's detail. The server
 * leaves them out of every search, feed and the review deck, so this list is
 * the one place to bring them back.
 */
export function AccountMutesSection({ onChanged }: { onChanged?: (() => void) | undefined }) {
  const runtime = useAppRuntime();
  const { queryClient } = runtime;
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const mutesQuery = useQuery(
    {
      queryKey: JOB_MUTES_QUERY_KEY,
      queryFn: async () => {
        const rows = await listJobMutes();
        if (!rows) throw new Error('Could not load your muted roles and companies.');
        return rows;
      },
      staleTime: 0,
      gcTime: 0,
      retry: false,
    },
    queryClient,
  );
  const mutes = mutesQuery.data ?? null;

  const unmute = async (mute: JobMuteItem) => {
    if (busyId) return;
    setBusyId(mute.id);
    setError('');
    const res = await deleteJobMute(mute.id);
    setBusyId(null);
    if (!res.ok) {
      setError('Could not unmute. Try again.');
      return;
    }
    queryClient.setQueryData<JobMuteItem[]>(JOB_MUTES_QUERY_KEY, (current) =>
      (current ?? []).filter((row) => row.id !== mute.id),
    );
    forgetMute(runtime, mute.id);
    onChanged?.();
  };

  if (mutes === null) {
    return mutesQuery.isError && !mutesQuery.isFetching ? (
      <JobsInlineError
        message="Could not load your muted roles and companies."
        onRetry={() => void mutesQuery.refetch()}
        className="mx-3.5 mb-2.5"
      />
    ) : null;
  }
  if (mutes.length === 0) {
    return (
      <p className="px-3.5 pb-2.5 pt-1 text-[length:var(--fs-xs)] leading-5 text-ink3">
        None. “Mute role” or “Mute company” in a role’s detail hides it on every device.
      </p>
    );
  }
  return (
    <>
      <ul aria-label="Muted roles and companies" className="flex flex-col gap-px p-1.5">
        {mutes.map((mute) => (
          <li
            key={mute.id}
            className="flex min-h-8 items-center gap-2 rounded-lg px-2 text-[length:var(--fs-xs)] text-ink2"
          >
            {mute.kind === 'company' ? (
              <Building2Icon className="h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
            ) : (
              <EyeOffIcon className="h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
            )}
            <span className="min-w-0 flex-1 truncate">{muteLabel(mute)}</span>
            <button
              tabIndex={busyId === mute.id ? -1 : 0}
              type="button"
              data-option
              disabled={busyId === mute.id}
              onClick={() => void unmute(mute)}
              aria-label={`Unmute ${muteLabel(mute)}`}
              className="shrink-0 rounded-md px-1.5 py-0.5 text-[length:var(--fs-xs)] font-medium text-ink2 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] disabled:opacity-50"
            >
              Unmute
            </button>
          </li>
        ))}
      </ul>
      {error ? (
        <p role="alert" className="px-3.5 pb-2 text-[length:var(--fs-xs)] text-bad">
          {error}
        </p>
      ) : null}
    </>
  );
}
