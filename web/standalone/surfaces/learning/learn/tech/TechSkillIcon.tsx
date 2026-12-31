import type { CSSProperties } from 'react';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  LayersIcon,
  ActivityIcon,
  AtomIcon,
  BoxesIcon,
  BrainCircuitIcon,
  CheckCircle2Icon,
  CloudIcon,
  Code2Icon,
  CoffeeIcon,
  ContainerIcon,
  CpuIcon,
  DatabaseIcon,
  EyeIcon,
  FileCodeIcon,
  FlameIcon,
  GitBranchIcon,
  HexagonIcon,
  LayoutDashboardIcon,
  LeafIcon,
  LightbulbIcon,
  LineChartIcon,
  MessageSquareIcon,
  MonitorSmartphoneIcon,
  NetworkIcon,
  PaletteIcon,
  RadioIcon,
  SearchIcon,
  ServerIcon,
  SettingsIcon,
  ShieldIcon,
  ShieldCheckIcon,
  ShipIcon,
  SigmaIcon,
  SmartphoneIcon,
  SnowflakeIcon,
  SparklesIcon,
  SproutIcon,
  TerminalIcon,
  WavesIcon,
  WebhookIcon,
  WorkflowIcon,
  ZapIcon,
  type LucideIcon,
} from 'lucide-react';
import { sanitizeSvg } from '@linearbits/shared/ui/sanitizeSvg';
import { cn } from '@/lib/utils/cn';
import { TECH_SKILL_MARKS } from '@linearbits/encyclopedia/marks';

// Marks come from a checked-in table today, but every other SVG injection site
// goes through sanitizeSvg and this one must not be the exception the next
// admin-editable mark source slips through. Cached because skill rails render
// dozens of icons per frame off a small, fixed set of mark strings.
const SANITIZED_TECH_PATHS_TOKEN = createRuntimeToken<Map<string, string>>(
  'learning/tech-skill-sanitized-paths',
);

function safeMarkPaths(runtime: AppRuntime, paths: string): string {
  const sanitizedPaths = runtime.get(SANITIZED_TECH_PATHS_TOKEN, () => new Map<string, string>());
  const hit = sanitizedPaths.get(paths);
  if (hit !== undefined) return hit;
  const clean = sanitizeSvg(paths);
  sanitizedPaths.set(paths, clean);
  return clean;
}

// Padding is absolute, not a percentage: percentage padding resolves against
// the containing block, so a `p-[14%]` tile inflated to ~194px inside the wide
// detail header while looking correct in the narrow rail.
const SIZE = {
  '2xs': 'h-[1.125rem] w-[1.125rem] rounded p-[2.5px]',
  xs: 'h-5 w-5 rounded-md p-[3px]',
  sm: 'h-6 w-6 rounded-md p-[3.5px]',
  md: 'h-8 w-8 rounded-lg p-[5px]',
  lg: 'h-11 w-11 rounded-xl p-[6px]',
  xl: 'h-14 w-14 rounded-2xl p-[8px]',
} as const;

/** Brand accent hex for a skill, if a mark exists. */
export function techSkillBrandColor(skillId: string | undefined): string | undefined {
  if (!skillId) return undefined;
  return TECH_SKILL_MARKS[skillId]?.color;
}

export type TechSkillIconSize = keyof typeof SIZE;

/**
 * Only the icons the catalog actually names. This lookup used to read off
 * `import * as LucideIcons`, and a namespace import defeats per-icon
 * tree-shaking: the encyclopedia route statically reached one chunk per icon in
 * the library, 241 of its 248 deferred files, for the ~39 it can ever render.
 *
 * A name that is not here — a skill added through the live catalog before this
 * map catches up — still renders the Layers fallback rather than breaking, and
 * TechSkillIcon.test.tsx fails if the checked-in catalog drifts past this map.
 */
export const TECH_LUCIDE_ICONS: Readonly<Record<string, LucideIcon>> = {
  Activity: ActivityIcon,
  Atom: AtomIcon,
  Boxes: BoxesIcon,
  BrainCircuit: BrainCircuitIcon,
  CheckCircle2: CheckCircle2Icon,
  Cloud: CloudIcon,
  Code2: Code2Icon,
  Coffee: CoffeeIcon,
  Container: ContainerIcon,
  Cpu: CpuIcon,
  Database: DatabaseIcon,
  Eye: EyeIcon,
  FileCode: FileCodeIcon,
  Flame: FlameIcon,
  GitBranch: GitBranchIcon,
  Hexagon: HexagonIcon,
  Layers: LayersIcon,
  LayoutDashboard: LayoutDashboardIcon,
  Leaf: LeafIcon,
  Lightbulb: LightbulbIcon,
  LineChart: LineChartIcon,
  MessageSquare: MessageSquareIcon,
  MonitorSmartphone: MonitorSmartphoneIcon,
  Network: NetworkIcon,
  Palette: PaletteIcon,
  Radio: RadioIcon,
  Search: SearchIcon,
  Server: ServerIcon,
  Settings: SettingsIcon,
  Shield: ShieldIcon,
  ShieldCheck: ShieldCheckIcon,
  Ship: ShipIcon,
  Sigma: SigmaIcon,
  Smartphone: SmartphoneIcon,
  Snowflake: SnowflakeIcon,
  Sparkles: SparklesIcon,
  Sprout: SproutIcon,
  Terminal: TerminalIcon,
  Waves: WavesIcon,
  Webhook: WebhookIcon,
  Workflow: WorkflowIcon,
  Zap: ZapIcon,
};

function resolveLucide(name: string | undefined): LucideIcon {
  if (!name) return LayersIcon;
  return TECH_LUCIDE_ICONS[name] ?? LayersIcon;
}

/** Soft brand-tinted tile + mark (brand SVG or Lucide fallback). */
export function TechSkillIcon({
  skillId,
  lucideName,
  size = 'sm',
  className,
  style,
  title,
}: {
  skillId?: string | undefined;
  lucideName?: string | undefined;
  size?: TechSkillIconSize | undefined;
  className?: string | undefined;
  style?: CSSProperties | undefined;
  title?: string | undefined;
}) {
  const runtime = useAppRuntime();
  const box = SIZE[size];
  const mark = skillId ? TECH_SKILL_MARKS[skillId] : undefined;

  if (mark) {
    const isDark = isDarkBrand(mark.color);
    return (
      <span
        className={cn('tech-skill-icon inline-grid shrink-0 place-items-center', box, className)}
        style={{
          color: isDark ? '#f8fafc' : mark.color,
          background: isDark ? mark.color : `${mark.color}1a`,
          boxShadow: `inset 0 0 0 1px ${isDark ? 'rgba(255,255,255,0.12)' : `${mark.color}33`}`,
          ...style,
        }}
        title={title}
        aria-hidden={title ? undefined : true}
        role={title ? 'img' : undefined}
      >
        <svg
          viewBox="0 0 24 24"
          className="h-full w-full"
          fill={mark.mono === false ? mark.color : 'currentColor'}
          xmlns="http://www.w3.org/2000/svg"
          preserveAspectRatio="xMidYMid meet"
          dangerouslySetInnerHTML={{ __html: safeMarkPaths(runtime, mark.paths) }}
        />
      </span>
    );
  }

  const Icon = resolveLucide(lucideName);
  return (
    <span
      className={cn(
        'tech-skill-icon inline-grid shrink-0 place-items-center bg-panel2 text-ink3 ring-1 ring-inset ring-edge',
        box,
        className,
      )}
      style={style}
      title={title}
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
    >
      <Icon className="h-full w-full opacity-80" />
    </span>
  );
}

/** Category / chrome icon — Lucide in a quiet tile (no brand mark). */
export function TechCategoryIcon({
  lucideName,
  size = 'xs',
  className,
}: {
  lucideName?: string | undefined;
  size?: TechSkillIconSize | undefined;
  className?: string | undefined;
}) {
  const box = SIZE[size];
  const Icon = resolveLucide(lucideName);
  return (
    <span
      className={cn('inline-grid shrink-0 place-items-center text-ink3', box, className)}
      aria-hidden
    >
      <Icon className="h-full w-full" />
    </span>
  );
}

function isDarkBrand(hex: string): boolean {
  const h = hex.replace('#', '');
  if (h.length !== 6) return false;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  // Relative luminance threshold — black / near-black brands need light glyphs.
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 40;
}
