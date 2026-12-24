import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2Icon } from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { Button } from '@linearbits/shared/ui/formControls';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { SideSheet } from '@jobs/shell/pipeline/SideSheet';
import {
  createCompanySuggestion,
  listCompanySuggestions,
  type CompanySuggestionRecord,
} from '@jobs/shell/jobs/data/featuresApi';

const FIELD =
  'h-8 w-full rounded-lg border border-edge bg-panel px-2.5 text-[length:var(--fs-xs,0.75rem)] text-ink placeholder:text-ink3 focus:border-[var(--jh-line)] focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]';

function jobCount(count: number, kind = ''): string {
  return `${count.toLocaleString('en-US')} ${kind ? `${kind} ` : ''}${count === 1 ? 'job' : 'jobs'}`;
}

function RecentSuggestions({ suggestions }: { suggestions: CompanySuggestionRecord[] | null }) {
  if (!suggestions || suggestions.length === 0) return null;
  return (
    <ul className="space-y-1 border-t border-edge pt-2 text-[length:var(--fs-xs,0.75rem)] text-ink3">
      {suggestions.slice(0, 5).map((item) => (
        <li key={item.id} className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium text-ink2">{item.companyName}</span>
          <span>
            {item.detectedProvider || 'pending'} · {item.status.replace(/_/g, ' ')}
            {typeof item.liveJobCount === 'number' ? ` · ${jobCount(item.liveJobCount)}` : ''}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * "Suggest a careers page" as a side sheet opened from the command row's More
 * menu. Stay mounted: the draft lives here, not in the sheet, so closing it
 * keeps what was typed.
 */
export function SuggestCompanySheet({
  open,
  onClose,
  onPromoted,
}: {
  open: boolean;
  onClose: () => void;
  onPromoted: () => void;
}) {
  const { queryClient } = useAppRuntime();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestions, setSuggestions] = useState<CompanySuggestionRecord[] | null>(null);
  const submissionRevision = useRef(0);
  useUnsavedGuard(open && Boolean(name.trim() || url.trim() || notes.trim()));

  const suggestionsQuery = useQuery(
    {
      queryKey: ['jobs', 'companySuggestions'],
      enabled: open,
      staleTime: 0,
      gcTime: 0,
      queryFn: async () => {
        const revision = submissionRevision.current;
        const records = await listCompanySuggestions();
        return { records, revision };
      },
    },
    queryClient,
  );

  useEffect(() => {
    const loaded = suggestionsQuery.data;
    if (!loaded) return;
    setSuggestions((previous) => {
      if (loaded.revision === submissionRevision.current || !previous) return loaded.records;
      return [
        ...previous,
        ...loaded.records.filter((record) => !previous.some((item) => item.id === record.id)),
      ];
    });
  }, [suggestionsQuery.data]);

  const submit = async () => {
    if (!name.trim() || !url.trim()) return;
    setSuggesting(true);
    setStatus(null);
    try {
      const res = await createCompanySuggestion({
        companyName: name.trim(),
        careersUrl: url.trim(),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        verifyLive: true,
      });
      if (res.ok && res.data?.suggestion) {
        const s = res.data.suggestion;
        submissionRevision.current++;
        setSuggestions((prev) => [s, ...(prev ?? []).filter((item) => item.id !== s.id)]);
        setName('');
        setUrl('');
        setNotes('');
        const found = `${s.detectedProvider}${s.detectedToken ? ` (${s.detectedToken})` : ''}${typeof s.liveJobCount === 'number' ? ` · ${jobCount(s.liveJobCount, 'live')}` : ''}`;
        setStatus(
          s.promotedCompanyId
            ? `Verified ${found}. ${res.data.pollRequested ? 'Added to the directory and requested a poll.' : 'Added to the directory. Polling is paused.'}`
            : s.detectedProvider
              ? `Detected ${found}.`
              : `Submitted for review (${s.status.replace(/_/g, ' ')}).`,
        );
        if (s.promotedCompanyId) onPromoted();
      } else {
        setStatus(res.ok ? 'Submitted.' : res.error);
      }
    } catch {
      setStatus('Couldn’t send that suggestion. Check your connection and try again.');
    } finally {
      setSuggesting(false);
    }
  };

  if (!open) return null;
  return (
    <SideSheet
      title="Suggest a company"
      subtitle="A tech company careers board we should track"
      icon={Building2Icon}
      hue="sky"
      onClose={onClose}
    >
      <section aria-label="Suggest a company careers board" className="flex flex-col gap-2.5 p-4">
        <p
          className="text-[length:var(--fs-xs,0.75rem)] text-ink3"
          title="Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Pinpoint, Teamtailor, Dover and JSON-LD careers pages are checked right away."
        >
          Paste the careers page; we check it right away.
        </p>
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <input
            type="text"
            required
            placeholder="Company name"
            aria-label="Company name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={FIELD}
          />
          <input
            type="url"
            required
            placeholder="https://www.company.com or careers page URL"
            aria-label="Careers board URL"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            className={FIELD}
          />
          <input
            type="text"
            placeholder="Notes (optional)"
            aria-label="Suggestion notes"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            className={FIELD}
          />
          <Button type="submit" size="sm" disabled={suggesting}>
            {suggesting ? 'Checking…' : 'Suggest company'}
          </Button>
        </form>
        {status ? (
          <p className="text-[length:var(--fs-xs,0.75rem)] text-ink2" role="status">
            {status}
          </p>
        ) : null}
        <RecentSuggestions suggestions={suggestions} />
      </section>
    </SideSheet>
  );
}
