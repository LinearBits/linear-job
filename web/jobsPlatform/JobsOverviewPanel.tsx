import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BadgeCheck,
  Bookmark,
  Briefcase,
  BriefcaseBusiness,
  Building2,
  CircleCheck,
  Clock3,
  EyeOff,
  FileText,
  Inbox,
  Info,
  KeyRound,
  MailWarning,
  Plug,
  Rocket,
  Send,
  ShieldCheck,
  Sparkles,
  Users,
  Zap,
} from 'lucide-react';
import { profileCanAccessModule } from '@linearbits/shared/permissions';
import { cn } from '@linearbits/shared/ui/cn';
import {
  useAuth,
  AdminTable,
  type AdminColumn,
  consoleChrome,
  btnCls,
  ErrorRetry,
  LoadingLine,
  InfoButton,
  StatCard,
} from './host';
import {
  fetchAutoApplyStats,
  type AutoApplyStats,
  type JobsKpis,
  type WorkerLoop,
} from './jobsAdminApi';
import {
  attentionItems,
  formatInterval,
  pollFreshness,
  pollIntervalMinutes,
  tabHref,
  type AttentionItem,
} from './jobsHealth';
import { Badge, When } from './jobsUi';
import { ROLE_CATEGORIES, roleLabel } from './jobsVocabulary';
import type { JobsHealth } from './useJobsHealth';
import { countLabel } from '@/lib/utils/plural';

const ATTENTION_STYLE: Record<AttentionItem['tone'], { icon: typeof Info; className: string }> = {
  bad: {
    icon: AlertTriangle,
    className:
      'border-[color:color-mix(in_srgb,var(--bad)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--bad)_8%,transparent)] [&_svg.tone]:text-bad',
  },
  warn: {
    icon: Clock3,
    className:
      'border-[color:color-mix(in_srgb,var(--warn)_40%,transparent)] bg-[color:color-mix(in_srgb,var(--warn)_8%,transparent)] [&_svg.tone]:text-warn',
  },
  info: {
    icon: Info,
    className:
      'border-edge bg-[color:color-mix(in_srgb,var(--surface-2)_40%,transparent)] [&_svg.tone]:text-accent',
  },
};

const STAT_GRID = 'grid grid-cols-[repeat(auto-fit,minmax(min(10rem,100%),1fr))] gap-2';

function Section({
  title,
  info,
  children,
  actions,
}: {
  title: string;
  info?: { summary: string; note?: string };
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section aria-label={title} className="space-y-1.5 px-3 pt-3">
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h2 className={consoleChrome.metaLabel}>{title}</h2>
        {info ? <InfoButton label={`About ${title}`} info={{ title, ...info }} /> : null}
        {actions ? <div className="ms-auto flex flex-wrap gap-1.5">{actions}</div> : null}
      </header>
      {children}
    </section>
  );
}

function AttentionList({
  items,
  onPoll,
  polling,
}: {
  items: readonly AttentionItem[];
  onPoll: () => void;
  polling: boolean;
}) {
  if (items.length === 0) {
    return (
      <p
        role="status"
        className="flex items-center gap-2 rounded-lg border border-[color:color-mix(in_srgb,var(--good)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--good)_8%,transparent)] px-3 py-2 text-xs text-ink2"
      >
        <CircleCheck className="h-4 w-4 shrink-0 text-good" aria-hidden="true" />
        All clear: no stale catalog poll, failed board, blocked mail, or employer verification
        request.
      </p>
    );
  }
  return (
    <ul className="space-y-1.5">
      {items.map((item) => {
        const style = ATTENTION_STYLE[item.tone];
        const Icon = style.icon;
        return (
          <li
            key={item.id}
            className={cn(
              'flex flex-wrap items-start gap-2 rounded-lg border px-3 py-2',
              style.className,
            )}
          >
            <Icon className="tone mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-ink">
                {item.tone === 'bad' ? <span className="sr-only">Urgent: </span> : null}
                {item.title}
              </p>
              <p className="text-[11px] leading-4 text-ink3">{item.detail}</p>
            </div>
            {item.action?.kind === 'poll' ? (
              <button type="button" className={btnCls} onClick={onPoll} disabled={polling}>
                <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                {polling ? 'Starting…' : 'Poll now'}
              </button>
            ) : item.action?.kind === 'tab' ? (
              <Link to={tabHref(item.action.tab, item.action.params)} className={btnCls}>
                {item.action.label}
              </Link>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function RoleBars({ byRole, unclassified }: { byRole: JobsKpis['byRole']; unclassified: number }) {
  const rows = ROLE_CATEGORIES.map((category) => ({ category, count: byRole[category] ?? 0 }));
  const max = Math.max(1, ...rows.map((row) => row.count));
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  return (
    <div className="rounded-xl border border-edge p-2.5">
      <ul aria-label="Live roles by category" className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
        {rows.map((row) => (
          <li key={row.category} className="flex min-w-0 items-center gap-2 text-xs">
            <a
              href={`/jobs/search?role=${row.category}`}
              target="_blank"
              rel="noreferrer"
              className="w-28 shrink-0 truncate text-ink2 hover:text-accent hover:underline"
              title={`Open ${roleLabel(row.category)} roles on the board`}
            >
              {roleLabel(row.category)}
            </a>
            <span
              className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-panel2"
              aria-hidden="true"
            >
              <span
                className="block h-full rounded-full bg-accent"
                style={{ width: `${Math.round((row.count / max) * 100)}%` }}
              />
            </span>
            <span className="w-12 shrink-0 text-right tabular-nums text-ink">
              {row.count.toLocaleString()}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] text-ink3">
        {total.toLocaleString()} classified live {total === 1 ? 'role' : 'roles'}
        {unclassified > 0 ? ` · ${unclassified.toLocaleString()} not classified yet` : ''}. Each
        name opens the board filtered to it.
      </p>
    </div>
  );
}

const WORKER_COLUMNS: AdminColumn<WorkerLoop>[] = [
  {
    id: 'label',
    header: 'Loop',
    sortValue: (row) => row.label,
    cell: (row) => <span className="font-semibold text-ink">{row.label}</span>,
  },
  {
    id: 'state',
    header: 'State',
    cell: (row) =>
      row.running ? <Badge tone="info">Running</Badge> : <Badge tone="neutral">Idle</Badge>,
  },
  {
    id: 'last',
    header: 'Last finished',
    sortValue: (row) => row.lastRunAt ?? '',
    cell: (row) => <When iso={row.lastRunAt} empty="Not yet" />,
  },
  {
    id: 'runs',
    header: 'Runs',
    align: 'right',
    sortValue: (row) => row.runs,
    cell: (row) => <span className="tabular-nums">{row.runs.toLocaleString()}</span>,
  },
  {
    id: 'interval',
    header: 'Schedule',
    hideBelow: 'sm',
    cell: (row) => <span className="text-ink2">{formatInterval(row.intervalSec)}</span>,
  },
];

export function JobsOverviewPanel({
  health,
  reload,
  onPoll,
  polling,
}: {
  health: JobsHealth;
  reload: number;
  onPoll: () => void;
  polling: boolean;
}) {
  const { profile } = useAuth();
  const canOpenRevenue = profileCanAccessModule(profile, 'billing', 'view');
  const [autoApply, setAutoApply] = useState<AutoApplyStats | null>(null);

  useEffect(() => {
    let alive = true;
    void fetchAutoApplyStats().then((res) => {
      if (alive) setAutoApply(res.ok ? res.data : null);
    });
    return () => {
      alive = false;
    };
  }, [reload]);

  const { kpis, loops } = health;
  const items = useMemo(() => (kpis ? attentionItems(kpis, loops) : []), [kpis, loops]);

  if (!kpis) {
    return (
      <div className="px-3 py-3">
        {health.error ? (
          <ErrorRetry message={health.error} onRetry={health.refresh} layout="banner" />
        ) : (
          <LoadingLine>Loading Jobs health…</LoadingLine>
        )}
      </div>
    );
  }

  const { catalog, candidates, employers, credits, outbox } = kpis;
  const freshness = pollFreshness(catalog.pollStaleMinutes, pollIntervalMinutes(loops));

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-3" aria-busy={health.loading}>
      {health.error ? (
        <div className="shrink-0 px-3 pt-2">
          <ErrorRetry message={health.error} onRetry={health.refresh} layout="banner" />
        </div>
      ) : null}
      <Section
        title="Needs attention"
        info={{
          summary:
            'What an operator should act on now, worst first. Each line links to where it is resolved.',
          note: `Figures as of ${new Date(kpis.generatedAt).toLocaleTimeString()}; Refresh re-reads them.`,
        }}
      >
        <AttentionList items={items} onPoll={onPoll} polling={polling} />
      </Section>

      <Section
        title="Catalog"
        info={{
          summary:
            'The job board Learn serves at /jobs: tech roles only, ingested from curated ATS boards and aggregator feeds.',
          note: 'Hidden postings never reach search, alerts, salaries or company pages.',
        }}
      >
        <div className={STAT_GRID}>
          <StatCard
            label="Live tech roles"
            value={catalog.visibleJobs.toLocaleString()}
            sub={`${catalog.newJobs24h.toLocaleString()} first seen in the last 24 h`}
            icon={Briefcase}
            info={{
              summary:
                'Active postings visible on the board: open, classified as a tech role, not hidden.',
            }}
          />
          <StatCard
            label="Last board poll"
            value={freshness.label}
            sub={`${catalog.pollEnabledBoards.toLocaleString()} of ${catalog.boards.toLocaleString()} boards polling`}
            icon={Clock3}
            tone={freshness.tone === 'warn' ? 'warn' : 'good'}
            alarm={freshness.tone === 'bad'}
            ring={{
              value: catalog.pollEnabledBoards,
              max: Math.max(1, catalog.boards),
              label: 'Boards polling',
            }}
            to={tabHref('sources')}
            info={{
              summary:
                'Time since the most recent poll of any poll-enabled board. Late after 1.5 scheduled sweeps, stale after 3.',
              note: 'A board with polling off keeps its roles but stops refreshing them.',
            }}
          />
          <StatCard
            label="Hidden: not a tech role"
            value={catalog.hiddenNotIT.toLocaleString()}
            sub="Filed by the role classifier"
            icon={EyeOff}
            tone="info"
            to={tabHref('moderation')}
            info={{
              summary:
                'Postings the IT-only sweep hid because the title and department read as outside technology.',
              note: 'Restore the ones it got wrong from the moderation queue.',
            }}
          />
          <StatCard
            label="Operator decisions"
            value={(catalog.hiddenByOperator + catalog.keptByOperator).toLocaleString()}
            sub={`${catalog.hiddenByOperator.toLocaleString()} hidden · ${catalog.keptByOperator.toLocaleString()} kept`}
            icon={ShieldCheck}
            tone="neutral"
            to={tabHref('moderation', { reason: 'all' })}
            info={{
              summary:
                'Postings an operator hid or restored by hand. The sweep and ingest never override these decisions.',
            }}
          />
        </div>
      </Section>

      <Section
        title="Live roles by category"
        info={{
          summary:
            'Live tech roles per role category, in the board’s chip order. These are the counts the board’s role filter shows with no other filter set.',
        }}
      >
        <RoleBars byRole={kpis.byRole} unclassified={catalog.unclassified} />
      </Section>

      <Section
        title="Members"
        info={{
          summary:
            'What job seekers do with Jobs: tracked applications, résumés, alerts and the browser extension.',
        }}
      >
        <div className={STAT_GRID}>
          <StatCard
            label="Applications"
            value={candidates.applications.toLocaleString()}
            sub={`${candidates.applications7d.toLocaleString()} added this week`}
            icon={Send}
            info={{ summary: 'Applications members track in their pipeline, whoever sent them.' }}
          />
          <StatCard
            label="Résumés"
            value={candidates.resumes.toLocaleString()}
            icon={FileText}
            tone="info"
          />
          <StatCard
            label="Saved searches"
            value={candidates.savedSearches.toLocaleString()}
            sub="Each can send job-match alerts"
            icon={Bookmark}
            tone="info"
          />
          <StatCard
            label="Extension connections"
            value={candidates.activeExtensionTokens.toLocaleString()}
            sub="Active Job Companion keys"
            icon={Plug}
            tone="neutral"
            to={tabHref('extension')}
            info={{
              summary:
                'Unrevoked, unexpired keys the Job Companion browser extension signs in with.',
            }}
          />
        </div>
      </Section>

      <Section
        title="Employers"
        info={{ summary: 'Companies that post roles to the board themselves through Hiring.' }}
      >
        <div className={STAT_GRID}>
          <StatCard
            label="Organizations"
            value={employers.organizations.toLocaleString()}
            sub={`${employers.verified.toLocaleString()} verified`}
            icon={Building2}
            ring={{
              value: employers.verified,
              max: Math.max(1, employers.organizations),
              label: 'Verified share',
            }}
          />
          <StatCard
            label="Waiting for verification"
            value={employers.manualPending.toLocaleString()}
            sub={employers.manualPending > 0 ? 'Asked for a manual domain check' : 'Nobody waiting'}
            icon={BadgeCheck}
            tone={employers.manualPending > 0 ? 'warn' : 'good'}
            to={tabHref('employers')}
          />
          <StatCard
            label="Published postings"
            value={employers.publishedPostings.toLocaleString()}
            icon={Briefcase}
            tone="info"
          />
          <StatCard
            label="Applications received"
            value={employers.submissions7d.toLocaleString()}
            sub="Last 7 days"
            icon={Inbox}
            tone="info"
          />
        </div>
      </Section>

      <Section
        title="Jobs credits & auto-apply"
        info={{
          summary:
            'Jobs application credits pay for applications LinearBits sends for a member (one per email or assisted application). They are not Learn tokens.',
          note: 'A member’s balance and ledger are adjusted in Revenue → the subscriber → Jobs credits, or from any member link in this module.',
        }}
        actions={
          canOpenRevenue ? (
            <Link to="/admin/billing" className={btnCls}>
              <BriefcaseBusiness className="h-3.5 w-3.5" aria-hidden="true" />
              Adjust a member’s credits
            </Link>
          ) : null
        }
      >
        <div className={STAT_GRID}>
          <StatCard
            label="Credits spent"
            value={credits.spent30d.toLocaleString()}
            sub="Last 30 days"
            icon={Send}
            tone="warn"
          />
          <StatCard
            label="Credits granted"
            value={credits.granted30d.toLocaleString()}
            sub="Last 30 days: allowances, refunds, operator grants"
            icon={Sparkles}
            tone="good"
          />
          <StatCard
            label="Assisted applications"
            value={autoApply ? autoApply.assistedApplications.toLocaleString() : '—'}
            sub={
              autoApply
                ? `${countLabel(autoApply.profilesWithCredits, 'member')} holding credits`
                : 'Auto-apply stats unavailable'
            }
            icon={Rocket}
            tone="info"
          />
          <StatCard
            label="Autopilot on"
            value={autoApply ? autoApply.autopilotEnabledProfiles.toLocaleString() : '—'}
            sub={autoApply ? `${countLabel(autoApply.kitsReady, 'kit')} ready to send` : undefined}
            icon={Users}
            tone="neutral"
            info={{
              summary:
                'Members who turned on auto-apply, and application kits (résumé + cover letter + answers) ready for it.',
            }}
          />
        </div>
      </Section>

      <Section
        title="Mail queues"
        info={{
          summary:
            'Jobs email that has not reached its recipient yet. Pending mail is normal; dead letters and stuck forwards need an operator.',
        }}
      >
        <div className={STAT_GRID}>
          <StatCard
            label="Notifications pending"
            value={outbox.notificationPending.toLocaleString()}
            icon={MailWarning}
            tone="neutral"
          />
          <StatCard
            label="Notifications dead"
            value={outbox.notificationDead.toLocaleString()}
            icon={MailWarning}
            tone="good"
            alarm={outbox.notificationDead > 0}
            to={tabHref('outbox', { kind: 'notification' })}
          />
          <StatCard
            label="Forwards pending"
            value={outbox.forwardPending.toLocaleString()}
            icon={Inbox}
            tone="neutral"
          />
          <StatCard
            label="Forwards stuck"
            value={outbox.forwardStuck.toLocaleString()}
            icon={Inbox}
            tone={outbox.forwardStuck > 0 ? 'warn' : 'good'}
            to={tabHref('outbox', { kind: 'forward' })}
          />
          <StatCard
            label="Email applies to resolve"
            value={outbox.emailApplyNeedsReview.toLocaleString()}
            icon={KeyRound}
            tone="good"
            alarm={outbox.emailApplyNeedsReview > 0}
            to={tabHref('outbox', { kind: 'email_apply' })}
          />
        </div>
      </Section>

      <Section
        title="Background workers"
        info={{
          summary:
            'The poll loops running in this API process: curated boards (ATS), saved-search fast lane, aggregators, logos, enrichment.',
          note: 'Loop state lives in memory, so it resets when the API restarts.',
        }}
      >
        {loops === null ? (
          <p className="text-xs text-ink3">Worker status could not be read.</p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-edge">
            <AdminTable
              label="Background workers"
              rows={loops}
              columns={WORKER_COLUMNS}
              rowKey={(row) => row.label}
              defaultSort={{ id: 'label', direction: 'asc' }}
              focusable={false}
              detail={false}
              minWidth="24rem"
              empty={
                <div className={consoleChrome.empty}>
                  No poll loop is registered in this API process.
                </div>
              }
            />
          </div>
        )}
      </Section>
    </div>
  );
}
