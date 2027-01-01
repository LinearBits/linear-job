import { useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  AlertTriangleIcon,
  BadgeCheckIcon,
  BriefcaseIcon,
  BriefcaseBusinessIcon,
  Building2Icon,
  CircleCheckIcon,
  Clock3Icon,
  FileTextIcon,
  InboxIcon,
  InfoIcon,
  KeyRoundIcon,
  MailWarningIcon,
  PlugIcon,
  RocketIcon,
  SendIcon,
  SparklesIcon,
  UsersIcon,
} from 'lucide-react';
import { profileCanAccessModule } from '@linearbits/shared/permissions';
import { cn } from '@linearbits/shared/ui/cn';
import {
  useAuth,
  consoleChrome,
  btnCls,
  ErrorRetry,
  LoadingLine,
  InfoButton,
  StatCard,
} from './host';
import { fetchAutoApplyStats } from './jobsAdminApi';
import { attentionItems, tabHref, type AttentionItem } from './jobsHealth';
import type { JobsHealth } from './useJobsHealth';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { countLabel } from '@/lib/utils/plural';

const ATTENTION_STYLE: Record<AttentionItem['tone'], { icon: typeof InfoIcon; className: string }> =
  {
    bad: {
      icon: AlertTriangleIcon,
      className:
        'border-[color:color-mix(in_srgb,var(--bad)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--bad)_8%,transparent)] [&_svg.tone]:text-bad',
    },
    warn: {
      icon: Clock3Icon,
      className:
        'border-[color:color-mix(in_srgb,var(--warn)_40%,transparent)] bg-[color:color-mix(in_srgb,var(--warn)_8%,transparent)] [&_svg.tone]:text-warn',
    },
    info: {
      icon: InfoIcon,
      className:
        'border-edge bg-[color:color-mix(in_srgb,var(--surface-2)_40%,transparent)] [&_svg.tone]:text-accent',
    },
  };

const STAT_GRID =
  'grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(min(11rem,100%),1fr))] [&>*:last-child:nth-child(odd)]:max-sm:col-span-2';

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

function AttentionList({ items }: { items: readonly AttentionItem[] }) {
  if (items.length === 0) {
    return (
      <p
        role="status"
        className="flex items-center gap-2 rounded-lg border border-[color:color-mix(in_srgb,var(--good)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--good)_8%,transparent)] px-3 py-2 text-xs text-ink2"
      >
        <CircleCheckIcon className="h-4 w-4 shrink-0 text-good" aria-hidden="true" />
        All clear: no blocked mail, unresolved email applications, or employer verification
        requests.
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
              <p className="text-[12px] leading-4 text-ink3">{item.detail}</p>
            </div>
            {item.action?.kind === 'tab' ? (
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

export function JobsOverviewPanel({ health, reload }: { health: JobsHealth; reload: number }) {
  const { queryClient } = useAppRuntime();
  const { profile } = useAuth();
  const canOpenRevenue = profileCanAccessModule(profile, 'billing', 'view');
  const autoApplyQuery = useQuery(
    {
      queryKey: ['jobsPlatform', 'autoApplyStats', reload],
      staleTime: 0,
      queryFn: async () => {
        const res = await fetchAutoApplyStats();
        if (!res.ok) throw new Error(res.error || 'Could not load AI Apply stats.');
        return res.data;
      },
    },
    queryClient,
  );
  const autoApply = autoApplyQuery.data ?? null;

  const { kpis } = health;
  const items = useMemo(() => (kpis ? attentionItems(kpis) : []), [kpis]);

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

  const { candidates, employers, credits, outbox } = kpis;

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
        <AttentionList items={items} />
      </Section>

      <Section
        title="Members"
        info={{
          summary:
            'What job seekers track in Career OS: personal pipeline applications, résumés, and Job Companion browser extensions.',
        }}
      >
        <div className={STAT_GRID}>
          <StatCard
            label="Applications"
            value={candidates.applications.toLocaleString()}
            sub={`${candidates.applications7d.toLocaleString()} added this week`}
            icon={SendIcon}
            info={{ summary: 'Applications members track in their pipeline, whoever sent them.' }}
          />
          <StatCard
            label="Résumés"
            value={candidates.resumes.toLocaleString()}
            icon={FileTextIcon}
            tone="info"
          />
          <StatCard
            label="Extension connections"
            value={candidates.activeExtensionTokens.toLocaleString()}
            sub="Active Job Companion keys"
            icon={PlugIcon}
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
        info={{ summary: 'Companies that publish direct postings and challenges through Hiring.' }}
      >
        <div className={STAT_GRID}>
          <StatCard
            label="Organizations"
            value={employers.organizations.toLocaleString()}
            sub={`${employers.verified.toLocaleString()} verified`}
            icon={Building2Icon}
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
            icon={BadgeCheckIcon}
            tone={employers.manualPending > 0 ? 'warn' : 'good'}
            to={tabHref('employers')}
          />
          <StatCard
            label="Published postings"
            value={employers.publishedPostings.toLocaleString()}
            icon={BriefcaseIcon}
            tone="info"
          />
          <StatCard
            label="Applications received"
            value={employers.submissions7d.toLocaleString()}
            sub="Last 7 days"
            icon={InboxIcon}
            tone="info"
          />
        </div>
      </Section>

      <Section
        title="Jobs credits & AI Apply"
        info={{
          summary:
            'Jobs application credits pay for assisted applications LinearBits sends for a member. They are not Learn tokens.',
          note: 'A member’s balance and ledger are adjusted in Revenue → the subscriber → Jobs credits.',
        }}
        actions={
          canOpenRevenue ? (
            <Link to="/admin/billing" className={btnCls}>
              <BriefcaseBusinessIcon className="h-3.5 w-3.5" aria-hidden="true" />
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
            icon={SendIcon}
            tone="warn"
          />
          <StatCard
            label="Credits granted"
            value={credits.granted30d.toLocaleString()}
            sub="Last 30 days: allowances, refunds, operator grants"
            icon={SparklesIcon}
            tone="good"
          />
          <StatCard
            label="Assisted applications"
            value={autoApply ? autoApply.assistedApplications.toLocaleString() : '—'}
            sub={
              autoApply
                ? `${countLabel(autoApply.profilesWithCredits, 'member')} holding credits`
                : autoApplyQuery.isPending
                  ? 'Loading AI Apply stats…'
                  : 'AI Apply stats unavailable.'
            }
            icon={RocketIcon}
            tone="info"
          />
          <StatCard
            label="Apply kits ready"
            value={autoApply ? autoApply.kitsReady.toLocaleString() : '—'}
            sub="Tailored résumé + cover letter + answers"
            icon={UsersIcon}
            tone="neutral"
          />
          {kpis.aiApply ? (
            <>
              <StatCard
                label="Queue / running"
                value={`${kpis.aiApply.queued} / ${kpis.aiApply.running}`}
                sub={`${kpis.aiApply.submitted24h} submitted · ${kpis.aiApply.failed24h} failed (24h)`}
                icon={RocketIcon}
                tone="neutral"
              />
              <StatCard
                label="Needs user / cooldowns"
                value={`${kpis.aiApply.needsUser} / ${kpis.aiApply.activeCooldowns}`}
                sub="Waiting on candidate or site rest"
                icon={Clock3Icon}
                tone={kpis.aiApply.activeCooldowns > 0 ? 'warn' : 'good'}
                to={tabHref('ai')}
              />
            </>
          ) : null}
        </div>
        {autoApplyQuery.isError ? (
          <div className="mt-2">
            <ErrorRetry
              message={
                autoApplyQuery.error instanceof Error
                  ? autoApplyQuery.error.message
                  : 'Could not load AI Apply stats.'
              }
              onRetry={() => void autoApplyQuery.refetch()}
              layout="banner"
            />
          </div>
        ) : null}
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
            icon={MailWarningIcon}
            tone="neutral"
          />
          <StatCard
            label="Notifications dead"
            value={outbox.notificationDead.toLocaleString()}
            icon={MailWarningIcon}
            tone="good"
            alarm={outbox.notificationDead > 0}
            to={tabHref('outbox', { kind: 'notification' })}
          />
          <StatCard
            label="Forwards pending"
            value={outbox.forwardPending.toLocaleString()}
            icon={InboxIcon}
            tone="neutral"
          />
          <StatCard
            label="Forwards stuck"
            value={outbox.forwardStuck.toLocaleString()}
            icon={InboxIcon}
            tone={outbox.forwardStuck > 0 ? 'warn' : 'good'}
            to={tabHref('outbox', { kind: 'forward' })}
          />
          <StatCard
            label="Email applies to resolve"
            value={outbox.emailApplyNeedsReview.toLocaleString()}
            icon={KeyRoundIcon}
            tone="good"
            alarm={outbox.emailApplyNeedsReview > 0}
            to={tabHref('outbox', { kind: 'email_apply' })}
          />
        </div>
      </Section>
    </div>
  );
}
