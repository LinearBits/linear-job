import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  BellRingIcon,
  BotIcon,
  BriefcaseIcon,
  CompassIcon,
  DatabaseIcon,
  HelpCircleIcon,
  LayersIcon,
  LayoutGridIcon,
  ListIcon,
  ListTreeIcon,
  PlugIcon,
  SearchIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  TargetIcon,
  WorkflowIcon,
  type LucideIcon,
} from 'lucide-react';
import { chromeText, cn } from '@linearbits/sdk/ui';
import { JobsSegmented } from '@jobs/design/components/JobsCommandRow';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { openRolesDialog } from '@jobs/shell/roles/rolesDialogStore';
import { HubCard, type HubLayout } from '../HubCard';
import {
  AIApplyCardSummary,
  ConnectionsCardSummary,
  DataCardSummary,
  DisplayCardSummary,
  HubKpis,
  MatchingCardSummary,
  NotificationsCardSummary,
  PipelineCardSummary,
  SearchCardSummary,
  SetupCardSummary,
  useHubLiveSnapshot,
} from '../HubSummaries';
import {
  SettingsResults,
  SettingsSearchField,
  useJobsSettingsSearch,
  useVisibleJobsSettings,
} from '../SettingsFinder';
import {
  JobsSettingsPageShell,
  NoMatches,
  SettingsPanel,
  SettingsToolbar,
  ToolbarSwitch,
} from '../SettingsPrimitives';
import { useJobsSettingsEnvironment } from '../settingsContext';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from '../settingsPaths';
import { normalizeSettingsText } from '../settingsSearch';

const P = JOBS_SETTINGS_SUBPATHS;
const S = jobsSettingsPath;
const MATCH_LIMIT = 8;
const LAYOUT_KEY = 'linearbits:jobs:settings:hub-layout';
const VALUES_KEY = 'linearbits:jobs:settings:hub-values';

const LAYOUT_OPTIONS = [
  { id: 'cards', label: 'Cards', icon: LayoutGridIcon },
  { id: 'list', label: 'List', icon: ListIcon },
] as const;

type HubGroupId = 'start' | 'search' | 'pipeline' | 'connections' | 'workspace';

interface HubCardDef {
  readonly id: string;
  readonly group: HubGroupId;
  readonly to: string;
  readonly icon: LucideIcon;
  readonly title: string;
  readonly description: string;
  readonly keywords: string;
  readonly summary: ReactNode;
  readonly badge?: string;
}

const GROUPS: readonly {
  readonly id: HubGroupId;
  readonly title: string;
  readonly hint: string;
}[] = [
  {
    id: 'start',
    title: 'Getting started',
    hint: 'Guided checklist and feature-by-feature configuration map.',
  },
  {
    id: 'search',
    title: 'Job search & matching',
    hint: 'Board defaults, posting signals, weekly targets, and match criteria.',
  },
  {
    id: 'pipeline',
    title: 'Pipeline & automation',
    hint: 'Application lifecycle rules, recruiting inbox, and AI Apply.',
  },
  {
    id: 'connections',
    title: 'Alerts & connections',
    hint: 'Notifications, Telegram, AI provider keys, Job Companion, and MCP assistants.',
  },
  {
    id: 'workspace',
    title: 'Workspace, privacy & hiring',
    hint: 'Display density, local browser storage, exports, and employer hiring settings.',
  },
];

function readStoredLayout(): HubLayout {
  if (typeof window === 'undefined') return 'cards';
  try {
    return window.localStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'cards';
  } catch {
    return 'cards';
  }
}

function readStoredShowValues(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(VALUES_KEY) !== 'false';
  } catch {
    return true;
  }
}

function HubQuestions({ telegram }: { readonly telegram: boolean }) {
  const questions = [
    {
      q: 'What can an assistant see?',
      a: 'You choose which information to share from your Linear Jobs workspace. Check the permissions listed under each connected assistant.',
    },
    {
      q: 'What does approving a match cost?',
      a: 'Approving a match starts an application and uses one credit.',
    },
    {
      q: 'How do I stop sharing?',
      a: telegram
        ? 'Disconnect each assistant under AI & connections. To stop daily summaries and chat approvals, unlink Telegram under Notifications too.'
        : 'Disconnect each assistant under AI & connections to revoke its access.',
    },
  ];
  return (
    <FilterDropdown
      label="Questions"
      ariaLabel="Questions about assistant access and credits"
      icon={HelpCircleIcon}
      variant="quiet"
      align="end"
      width={360}
    >
      {() => (
        <div className="grid gap-1 p-2 text-[length:var(--fs-xs)]">
          {questions.map((item) => (
            <details key={item.q} className="group rounded-lg px-2 py-1.5 open:bg-panel2/60">
              <summary className="cursor-pointer font-medium text-ink">{item.q}</summary>
              <p className="mt-1 text-ink2">{item.a}</p>
            </details>
          ))}
        </div>
      )}
    </FilterDropdown>
  );
}

/**
 * `/jobs/settings`: ERP-style Settings Hub showing every Jobs settings area
 * with live current-value summaries, summary KPI tiles, Cards/List layout
 * switch, Current values toggle, and instant keyboard-driven search.
 */
export function SettingsHubPage() {
  const { signedIn, flags, configuration } = useJobsSettingsEnvironment();
  const snapshot = useHubLiveSnapshot();
  const visibleEntries = useVisibleJobsSettings();
  const search = useJobsSettingsSearch(visibleEntries, MATCH_LIMIT);
  const { query, finder } = search;

  const [layout, setLayoutState] = useState<HubLayout>(readStoredLayout);
  const [showValues, setShowValuesState] = useState<boolean>(readStoredShowValues);

  const setLayout = (next: HubLayout) => {
    setLayoutState(next);
    try {
      window.localStorage.setItem(LAYOUT_KEY, next);
    } catch {
      // Ignore storage failures.
    }
  };

  const setShowValues = (next: boolean) => {
    setShowValuesState(next);
    try {
      window.localStorage.setItem(VALUES_KEY, String(next));
    } catch {
      // Ignore storage failures.
    }
  };

  const allPath = S(P.all);
  const featuresPath = S(P.features);

  const cards = useMemo<HubCardDef[]>(() => {
    const out: HubCardDef[] = [
      {
        id: 'setup',
        group: 'start',
        to: S(P.gettingStarted),
        icon: CompassIcon,
        title: 'Getting started',
        description: 'Résumé, targets, form basics, AI Apply, Job Companion and your first kit.',
        keywords: 'setup onboarding checklist first steps guide',
        summary: <SetupCardSummary snapshot={snapshot} />,
      },
      {
        id: 'features',
        group: 'start',
        to: featuresPath,
        icon: SlidersHorizontalIcon,
        title: 'Feature configuration',
        description: 'Open settings and setup records grouped by each Jobs workspace.',
        keywords: 'apps features modules workspace configuration',
        summary: `${configuration.features.length} configured features`,
      },
      {
        id: 'search',
        group: 'search',
        to: S(P.search),
        icon: SearchIcon,
        title: 'Search & board',
        description: 'Weekly application target, role searches, and saved lists.',
        keywords: 'weekly target goal role searches starred hidden companies watched skills',
        summary: <SearchCardSummary />,
      },
      {
        id: 'matching',
        group: 'search',
        to: S(P.matching),
        icon: TargetIcon,
        title: 'Match preferences',
        description:
          'Target titles, places, salary floor, experience levels, daily cap, and trusted sources.',
        keywords: 'roles titles locations salary hourly match floor daily cap sources',
        summary: <MatchingCardSummary snapshot={snapshot} />,
        ...(signedIn ? {} : { badge: 'Account' }),
      },
      {
        id: 'pipeline',
        group: 'pipeline',
        to: S(P.pipeline),
        icon: WorkflowIcon,
        title: 'Pipeline & inbox',
        description: flags.inbox
          ? 'Auto-close lifecycle rules, apply email address, signature, undo send, and forwarding.'
          : 'Auto-close lifecycle rules for inactive applications.',
        keywords:
          'pipeline auto close quiet days inbox mailbox address forwarding signature undo send',
        summary: <PipelineCardSummary snapshot={snapshot} />,
        ...(signedIn ? {} : { badge: 'Account' }),
      },
    ];

    if (flags.aiApply) {
      out.push({
        id: 'ai-apply',
        group: 'pipeline',
        to: S(P.aiApply),
        icon: BotIcon,
        title: 'AI Apply',
        description:
          'Automation switch, submission mode, daily pacing, portal identity, site accounts, and skip rules.',
        keywords:
          'automation mode threshold cooldown pacing credentials password accounts skip rules ats',
        summary: <AIApplyCardSummary snapshot={snapshot} />,
        ...(signedIn ? {} : { badge: 'Account' }),
      });
    }

    out.push(
      {
        id: 'notifications',
        group: 'connections',
        to: S(P.notifications),
        icon: BellRingIcon,
        title: 'Notifications',
        description: flags.connectors
          ? 'Employer replies, interview invites, quiet hours, timezone, and Telegram summaries.'
          : 'Employer replies, interview invites, stage changes, timezone, and quiet hours.',
        keywords: 'notifications alerts email digest quiet hours timezone telegram bot',
        summary: <NotificationsCardSummary snapshot={snapshot} />,
        ...(signedIn ? {} : { badge: 'Account' }),
      },
      {
        id: 'connections',
        group: 'connections',
        to: S(P.connections),
        icon: PlugIcon,
        title: 'AI & connections',
        description:
          'Bring-your-own AI provider keys, per-feature routing, Job Companion extension, and MCP assistants.',
        keywords:
          'ai keys openai anthropic gemini model companion chrome extension mcp claude chatgpt',
        summary: <ConnectionsCardSummary snapshot={snapshot} />,
        ...(signedIn ? {} : { badge: 'Account' }),
      },
      {
        id: 'preferences',
        group: 'workspace',
        to: S(P.preferences),
        icon: SparklesIcon,
        title: 'Display preferences',
        description: 'Workspace density, default pipeline view, Jobs Home cards, and studio dock.',
        keywords: 'density compact comfortable table board home cards dock pins studio',
        summary: <DisplayCardSummary />,
      },
      {
        id: 'data',
        group: 'workspace',
        to: S(P.data),
        icon: DatabaseIcon,
        title: 'Privacy & data',
        description: flags.billing
          ? 'Clear this device, export applications or inbox mail, private workspace, and billing.'
          : 'Clear this device, export applications or inbox mail, and private workspace.',
        keywords:
          'device data clear storage export csv json billing plan credits private workspace',
        summary: <DataCardSummary />,
      },
    );

    if (flags.hiring) {
      out.push({
        id: 'hiring',
        group: 'workspace',
        to: `${JOBS_PATHS.employer}/settings`,
        icon: BriefcaseIcon,
        title: 'Employer Hiring settings',
        description:
          'Organization profile, DNS domain verification, hiring team roles, ERP link, and employer alerts.',
        keywords: 'employer hiring company domain dns team members erp notifications',
        summary: 'Managed per organization in Hiring Studio',
      });
    }

    return out;
  }, [snapshot, configuration.features.length, featuresPath, flags, signedIn]);

  const q = query.trim();
  const terms = normalizeSettingsText(q).split(' ').filter(Boolean);
  const shown = terms.length
    ? cards.filter((card) => {
        const haystack = normalizeSettingsText(
          [card.title, card.description, card.keywords].join(' '),
        );
        return terms.every((term) => haystack.includes(term));
      })
    : cards;

  return (
    <JobsSettingsPageShell
      icon={SettingsIcon}
      title="General settings"
      description="Manage your job search defaults, matching rules, inbox, AI providers, connections, and display preferences."
      wide
      actions={
        <>
          <Link to={featuresPath} className="jobs-btn-soft">
            <SlidersHorizontalIcon className="size-3.5" aria-hidden />
            <span>Feature configuration</span>
          </Link>
          <Link to={allPath} className="jobs-btn-soft">
            <ListTreeIcon className="size-3.5" aria-hidden />
            <span>All settings</span>
          </Link>
          {signedIn ? (
            <button
              tabIndex={0}
              type="button"
              className="jobs-btn-soft"
              onClick={() => openRolesDialog(false)}
            >
              <LayersIcon className="size-3.5" aria-hidden />
              <span className="max-sm:sr-only">Role searches</span>
            </button>
          ) : null}
          {flags.connectors ? (
            <HubQuestions telegram={snapshot.telegram?.configured === true} />
          ) : null}
        </>
      }
    >
      <SettingsToolbar
        label="Find and arrange settings"
        sticky="top"
        start={
          <SettingsSearchField
            search={search}
            label="Search settings"
            placeholder="Search settings: salary, inbox, quiet hours, density…"
            className="max-w-md"
          />
        }
        end={
          <>
            <ToolbarSwitch label="Current values" checked={showValues} onChange={setShowValues} />
            <JobsSegmented
              label="Layout"
              options={LAYOUT_OPTIONS}
              value={layout}
              onChange={setLayout}
            />
          </>
        }
      />

      {!q ? <HubKpis snapshot={snapshot} /> : null}

      {q && finder.results.length > 0 ? (
        <SettingsPanel id="matches" title="Matching settings" count={finder.results.length} padded>
          <SettingsResults
            finder={finder}
            query={query}
            limit={MATCH_LIMIT}
            footer={
              <p className={cn(chromeText.xs, 'text-ink3')}>
                {'↑ ↓ to choose, Enter to open. '}
                {finder.results.length > MATCH_LIMIT ? (
                  <Link
                    className="font-medium text-[var(--jh-ink)] underline"
                    to={`${allPath}?q=${encodeURIComponent(query)}`}
                  >
                    {`See all ${finder.results.length}`}
                  </Link>
                ) : null}
              </p>
            }
          />
        </SettingsPanel>
      ) : null}

      {shown.length === 0 && finder.results.length === 0 ? (
        <NoMatches
          title={`No settings match “${q}”`}
          hint="Try another word like salary, forwarding, telegram, companion, or density."
          onClear={search.clear}
        />
      ) : (
        GROUPS.map((group) => {
          const inGroup = shown.filter((card) => card.group === group.id);
          if (inGroup.length === 0) return null;
          const items = inGroup.map((card) => (
            <HubCard
              key={card.id}
              layout={layout}
              to={card.to}
              icon={card.icon}
              title={card.title}
              description={card.description}
              badge={card.badge}
              summary={showValues ? card.summary : undefined}
            />
          ));
          return (
            <SettingsPanel
              key={group.id}
              id={`settings-${group.id}`}
              title={group.title}
              description={group.hint}
              count={inGroup.length}
              padded={layout === 'cards'}
            >
              {layout === 'cards' ? (
                <ul
                  aria-label={group.title}
                  className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 xl:grid-cols-3"
                >
                  {items}
                </ul>
              ) : (
                <ul aria-label={group.title} className="m-0 list-none divide-y divide-edge p-0">
                  {items}
                </ul>
              )}
            </SettingsPanel>
          );
        })
      )}
    </JobsSettingsPageShell>
  );
}
