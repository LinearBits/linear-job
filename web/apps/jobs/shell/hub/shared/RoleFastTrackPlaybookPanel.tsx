import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  FlameIcon,
  Loader2Icon,
  MailIcon,
  SparklesIcon,
  UsersIcon,
  ZapIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { cn } from '@/lib/utils/cn';
import { useToast } from '@linearbits/shared/ui/toast';
import { safeExternalUrl } from '@jobs/lib/utils/url';
import {
  fetchRoleFastTrackPlaybook,
  type OutreachScript,
  type RoleFastTrackPlaybook,
} from '@jobs/shell/jobs/data/featuresApi';

export interface RoleFastTrackPlaybookPanelProps {
  jobId?: string | undefined;
  applicationId?: string | undefined;
  title?: string | undefined;
  company?: string | undefined;
  location?: string | undefined;
  employmentType?: string | undefined;
  contractType?: string | undefined;
  workMode?: string | undefined;
  description?: string | undefined;
  skills?: string[] | undefined;
  status?: string | undefined;
  postedAt?: string | undefined;
  signedIn: boolean;
  defaultOpen?: boolean;
  className?: string;
}

const VERDICT_LABEL: Record<string, { label: string; tone: string }> = {
  fast_lane: { label: 'Fast lane', tone: 'bg-good/15 text-good' },
  active: { label: 'Active', tone: 'bg-[var(--jobs-muted-fill)] text-ink2' },
  crowded: { label: 'Crowded · bypass ATS', tone: 'bg-warn/15 text-warn' },
};

export function RoleFastTrackPlaybookPanel({
  jobId,
  applicationId,
  title,
  company,
  location,
  employmentType,
  contractType,
  workMode,
  description,
  skills,
  status,
  postedAt,
  signedIn,
  defaultOpen = false,
  className,
}: RoleFastTrackPlaybookPanelProps) {
  const { push } = useToast();
  const [open, setOpen] = useState(defaultOpen);
  const [playbook, setPlaybook] = useState<RoleFastTrackPlaybook | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeScriptId, setActiveScriptId] = useState<string>('');
  const [polishingId, setPolishingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const key = `${jobId ?? ''}|${applicationId ?? ''}|${title ?? ''}|${company ?? ''}`;
  const requestSeq = useRef(0);

  const load = useCallback(
    async (opts?: { polishWithAi?: boolean; scriptId?: string }) => {
      if (!signedIn || (!title && !company && !jobId && !applicationId)) return;
      const polishing = Boolean(opts?.polishWithAi && opts.scriptId);
      const seq = ++requestSeq.current;
      if (polishing) {
        setPolishingId(opts!.scriptId!);
      } else {
        setLoading(true);
        setError(null);
      }
      const res = await fetchRoleFastTrackPlaybook({
        ...(jobId ? { jobId } : {}),
        ...(applicationId ? { applicationId } : {}),
        ...(title ? { title } : {}),
        ...(company ? { company } : {}),
        ...(location ? { location } : {}),
        ...(employmentType ? { employmentType } : {}),
        ...(contractType ? { contractType } : {}),
        ...(workMode ? { workMode } : {}),
        ...(description ? { description: description.slice(0, 8000) } : {}),
        ...(skills?.length ? { skills } : {}),
        ...(status ? { status } : {}),
        ...(postedAt ? { postedAt } : {}),
        ...(opts?.polishWithAi ? { polishWithAi: true, scriptId: opts.scriptId } : {}),
      });
      if (seq !== requestSeq.current) return;
      setLoading(false);
      setPolishingId(null);
      if (!res.ok || !res.data) {
        const message = (!res.ok && res.error) || 'Could not load fast-track playbook.';
        if (polishing) push(message, 'bad');
        else setError(message);
        return;
      }
      const data = res.data;
      setPlaybook(data);
      if (data.scripts.length > 0 && !opts?.scriptId) {
        setActiveScriptId((prev) =>
          data.scripts.some((s) => s.id === prev) ? prev : data.scripts[0]!.id,
        );
      }
      if (opts?.polishWithAi && opts.scriptId) {
        const polished = data.scripts.find((s) => s.id === opts.scriptId)?.polished;
        push(
          polished
            ? 'Script polished with AI.'
            : 'Using instant playbook script (connect your AI key in Settings for AI polish).',
          polished ? 'good' : 'info',
        );
      }
    },
    [
      applicationId,
      company,
      contractType,
      description,
      employmentType,
      jobId,
      location,
      postedAt,
      push,
      signedIn,
      skills,
      status,
      title,
      workMode,
    ],
  );

  useEffect(() => {
    requestSeq.current += 1;
    setPlaybook(null);
    setError(null);
    setLoading(false);
    setPolishingId(null);
    setActiveScriptId('');
  }, [key]);

  useEffect(() => {
    if (open && !playbook && !loading && !error && signedIn) {
      void load();
    }
  }, [open, playbook, loading, error, signedIn, load]);

  if (!signedIn || (!title && !company)) return null;

  const activeScript: OutreachScript | undefined =
    playbook?.scripts.find((s) => s.id === activeScriptId) ?? playbook?.scripts[0];
  const verdict = playbook ? (VERDICT_LABEL[playbook.speedVerdict] ?? VERDICT_LABEL.active!) : null;

  const copyScript = async (script: OutreachScript) => {
    try {
      await navigator.clipboard.writeText(
        script.channel === 'email' ? `${script.subject}\n\n${script.body}` : script.body,
      );
      setCopiedId(script.id);
      push('Outreach script copied.', 'good');
      window.setTimeout(() => setCopiedId((prev) => (prev === script.id ? null : prev)), 1800);
    } catch {
      push('Could not copy script.', 'bad');
    }
  };

  return (
    <details
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
      className={cn(
        'rounded-lg border border-[var(--jobs-hairline)] bg-panel2/30 text-[length:var(--fs-xs)]',
        className,
      )}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 font-semibold text-ink [&::-webkit-details-marker]:hidden">
        <span className="inline-flex items-center gap-1.5">
          <ZapIcon className="h-3.5 w-3.5 text-warn" aria-hidden />
          Land this fast — outreach &amp; people playbook
        </span>
        {playbook && verdict ? (
          <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', verdict.tone)}>
            {verdict.label} · {playbook.speedScore}
          </span>
        ) : (
          <span className="font-normal text-ink3">Hiring manager links &amp; scripts</span>
        )}
      </summary>

      <div className="grid gap-3 border-t border-[var(--jobs-hairline)] p-3">
        {loading && !playbook ? (
          <p className="flex items-center gap-2 text-ink3" role="status">
            <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
            Building fast-track playbook…
          </p>
        ) : error ? (
          <p className="flex flex-wrap items-center gap-2 text-bad" role="alert">
            {error}
            <Button type="button" size="xs" variant="quiet" onClick={() => void load()}>
              Retry
            </Button>
          </p>
        ) : playbook ? (
          <>
            {playbook.signals.length > 0 ? (
              <ul className="grid gap-1 text-ink2">
                {playbook.signals.map((sig) => (
                  <li key={sig} className="flex items-start gap-1.5">
                    <FlameIcon className="mt-0.5 h-3 w-3 shrink-0 text-warn" aria-hidden />
                    <span>{sig}</span>
                  </li>
                ))}
              </ul>
            ) : null}

            {playbook.warmContacts.length > 0 ? (
              <div className="grid gap-1.5">
                <span className="font-semibold text-ink">
                  Warm contacts in your CRM ({playbook.warmContacts.length})
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {playbook.warmContacts.map((c) => (
                    <span
                      key={c.contactId}
                      className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-panel px-2 py-1 text-ink2"
                    >
                      <UsersIcon className="h-3 w-3 text-good" aria-hidden />
                      <strong className="text-ink">{c.fullName}</strong>
                      {c.role ? <span className="text-ink3">· {c.role}</span> : null}
                      {c.email ? (
                        <a
                          href={`mailto:${c.email}`}
                          className="text-accent hover:underline"
                          title={`Email ${c.fullName}`}
                        >
                          <MailIcon className="h-3 w-3" aria-hidden />
                        </a>
                      ) : null}
                      {(() => {
                        const safeLinkedin = safeExternalUrl(c.linkedinUrl);
                        return safeLinkedin ? (
                          <a
                            href={safeLinkedin}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-accent hover:underline"
                            title={`Open ${c.fullName} on LinkedIn`}
                          >
                            <ExternalLinkIcon className="h-3 w-3" aria-hidden />
                          </a>
                        ) : null;
                      })()}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="grid gap-1.5">
              <span className="font-semibold text-ink">1-click people discovery</span>
              <div className="flex flex-wrap gap-1.5">
                {playbook.peopleLinks.map((link) => (
                  <a
                    key={link.id}
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={link.description}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-edge bg-panel px-2 font-medium text-ink2 transition-colors hover:border-edge2 hover:bg-panel2 hover:text-ink"
                  >
                    {link.label}
                    <ExternalLinkIcon className="h-3 w-3 text-ink3" aria-hidden />
                  </a>
                ))}
              </div>
            </div>

            {activeScript ? (
              <div className="grid gap-2 rounded-md border border-edge bg-panel p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div
                    role="tablist"
                    aria-label="Outreach scripts"
                    className="flex flex-wrap gap-1"
                  >
                    {playbook.scripts.map((s) => (
                      <button
                        tabIndex={0}
                        key={s.id}
                        type="button"
                        role="tab"
                        aria-selected={s.id === activeScript.id}
                        onClick={() => setActiveScriptId(s.id)}
                        className={cn(
                          'h-6 rounded-md px-2 text-[11px] font-medium transition-colors',
                          s.id === activeScript.id
                            ? 'bg-[var(--jobs-muted-fill)] text-ink'
                            : 'text-ink3 hover:text-ink',
                        )}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      size="xs"
                      variant="quiet"
                      disabled={polishingId === activeScript.id}
                      onClick={() => void load({ polishWithAi: true, scriptId: activeScript.id })}
                    >
                      {polishingId === activeScript.id ? (
                        <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden />
                      ) : (
                        <SparklesIcon className="h-3 w-3" aria-hidden />
                      )}
                      {activeScript.polished ? 'Polished' : 'Polish with AI'}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="primary"
                      onClick={() => void copyScript(activeScript)}
                    >
                      {copiedId === activeScript.id ? (
                        <CheckIcon className="h-3 w-3" aria-hidden />
                      ) : (
                        <CopyIcon className="h-3 w-3" aria-hidden />
                      )}
                      {copiedId === activeScript.id ? 'Copied' : 'Copy'}
                    </Button>
                  </div>
                </div>
                {activeScript.subject ? (
                  <p className="text-[11px] font-medium text-ink2">
                    Subject: <span className="text-ink">{activeScript.subject}</span>
                  </p>
                ) : null}
                <pre className="whitespace-pre-wrap break-words font-sans text-[length:var(--fs-xs)] leading-5 text-ink2">
                  {activeScript.body}
                </pre>
              </div>
            ) : null}

            {playbook.quickWins.length > 0 ? (
              <ul className="list-disc space-y-0.5 pl-4 text-ink3">
                {playbook.quickWins.map((win) => (
                  <li key={win}>{win}</li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
      </div>
    </details>
  );
}
