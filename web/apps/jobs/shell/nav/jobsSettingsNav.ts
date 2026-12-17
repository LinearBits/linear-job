import {
  BellRing,
  Bot,
  Compass,
  Database,
  ListTree,
  Plug,
  Search,
  SlidersHorizontal,
  Sparkles,
  Target,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { JOBS_PATHS } from '@jobs/jobsPaths';

export interface JobsSettingsNavSubroute {
  path: string;
  label: string;
  subtitle: string;
  icon: LucideIcon;
  keywords?: string;
}

export const JOBS_SETTINGS_NAV_SUBROUTES: readonly JobsSettingsNavSubroute[] = [
  {
    path: `${JOBS_PATHS.settings}/all`,
    label: 'All settings',
    subtitle: 'Search every Jobs setting in one directory',
    icon: ListTree,
    keywords: 'index directory search all settings',
  },
  {
    path: `${JOBS_PATHS.settings}/getting-started`,
    label: 'Getting started',
    subtitle: 'Guided setup checklist inside Settings',
    icon: Compass,
    keywords: 'onboarding checklist steps',
  },
  {
    path: `${JOBS_PATHS.settings}/features`,
    label: 'Feature configuration',
    subtitle: 'Settings and records grouped by Jobs workspace',
    icon: SlidersHorizontal,
    keywords: 'features apps modules config',
  },
  {
    path: `${JOBS_PATHS.settings}/search`,
    label: 'Search & board',
    subtitle: 'Board defaults, posting signals, target and saved lists',
    icon: Search,
    keywords: 'board defaults view sort signals weekly target hidden starred',
  },
  {
    path: `${JOBS_PATHS.settings}/matching`,
    label: 'Match preferences',
    subtitle: 'Target titles, locations, pay floor and match rules',
    icon: Target,
    keywords: 'matching roles salary floor daily cap sources autopilot',
  },
  {
    path: `${JOBS_PATHS.settings}/pipeline`,
    label: 'Pipeline & inbox',
    subtitle: 'Auto-close rules, apply email, signature, undo send & forwarding',
    icon: Workflow,
    keywords: 'pipeline rules inbox address forwarding signature undo send',
  },
  {
    path: `${JOBS_PATHS.settings}/ai-apply`,
    label: 'AI Apply settings',
    subtitle: 'Automation mode, pacing, portal identity, site accounts & skip rules',
    icon: Bot,
    keywords: 'automation pacing credentials accounts skip rules',
  },
  {
    path: `${JOBS_PATHS.settings}/notifications`,
    label: 'Notifications',
    subtitle: 'Job-search alert cadence, quiet hours and Telegram',
    icon: BellRing,
    keywords: 'alerts email digest quiet hours timezone telegram',
  },
  {
    path: `${JOBS_PATHS.settings}/connections`,
    label: 'AI & connections',
    subtitle: 'AI provider keys, Job Companion extension and MCP assistants',
    icon: Plug,
    keywords: 'ai keys openai anthropic gemini companion chrome mcp claude chatgpt',
  },
  {
    path: `${JOBS_PATHS.settings}/preferences`,
    label: 'Display preferences',
    subtitle: 'Density, default pipeline view, Home cards and Studio dock',
    icon: Sparkles,
    keywords: 'density compact comfortable home cards dock pins',
  },
  {
    path: `${JOBS_PATHS.settings}/data`,
    label: 'Privacy & data',
    subtitle: 'Device storage, data exports, plan and private workspace',
    icon: Database,
    keywords: 'device data clear export csv json billing private workspace',
  },
];
