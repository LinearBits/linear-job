import { useState } from 'react';
import { cn } from '@/lib/utils/cn';
import { formatHubDate } from '@jobs/lib/format';
import { apiServerHttpBase } from '@linearbits/shared/api/config';
import { sourceLabel } from '@jobs/shell/jobs/data/jobLabels';
import { FIT_FLOORS } from '@jobs/shell/jobs/data/fitThresholds';
import { SkillChipMark } from '@jobs/shell/jobs/detail/TechSkillHover';

export { sourceLabel };

export function fmtDate(iso: string): string {
  return formatHubDate(iso);
}

export function ghostLabel(score: number): { label: string; level: 'low' | 'med' | 'high' } {
  if (score >= 60) return { label: 'Stale risk', level: 'high' };
  if (score >= 30) return { label: 'Aging', level: 'med' };
  return { label: 'Low risk', level: 'low' };
}

// ─── company avatar ──────────────────────────────────────────────────────────

/** One or two initials: "Wells Fargo" → "WF", "Life360" → "L". */
function companyInitials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s&.-]/gu, ' ')
    .split(/[\s.-]+/)
    .filter((word) => /\p{L}|\p{N}/u.test(word) && !/^(inc|llc|ltd|co|corp|the|&)$/i.test(word));
  const first = words[0]?.charAt(0) ?? name.trim().charAt(0);
  const second = words.length > 1 ? (words[1]?.charAt(0) ?? '') : '';
  return `${first}${second}`.toUpperCase() || '?';
}

/**
 * Resolve a stored company logo into an <img> src.
 *
 * Self-hosted enrichment uses a root-relative API path; aggregator feeds can
 * carry absolute URLs. Only raster data URIs are accepted, keeping untrusted
 * SVG markup out of image sources. Blank/whitespace yields `undefined`.
 */
export function companyLogoSrc(logoUrl?: string | null): string | undefined {
  const raw = (logoUrl ?? '').trim();
  if (!raw) return undefined;
  if (/^(https?:)?\/\//i.test(raw)) return raw;
  if (/^data:image\/(?:png|jpe?g|gif|webp|bmp|x-icon|vnd\.microsoft\.icon);base64,/i.test(raw)) {
    return raw;
  }
  if (raw.startsWith('data:')) return undefined;
  // Self-hosted enrichment logos are served by the backend, so resolve `/api/`
  // paths against the API origin rather than the app's Vite base.
  if (raw.startsWith('/api/')) return `${apiServerHttpBase()}${raw}`;
  // A bare token is a feed placeholder (`thumbnail_url`), not an asset path.
  if (!/[./]/.test(raw)) return undefined;
  const base = (import.meta.env.BASE_URL as string | undefined) || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}${raw.replace(/^\/+/, '')}`;
}

/**
 * Use only a logo supplied by the feed or the backend enrichment service.
 * A missing logo intentionally falls back to an honest initials tile rather
 * than presenting generated artwork as a company's official mark.
 */
export function resolveJobLogo(logoUrl?: string | null, _slug?: string | null): string | undefined {
  return companyLogoSrc(logoUrl);
}

const MONOGRAM_TINTS = ['green', 'aqua', 'sky'] as const;

/** A stable brand tint per company name, so a company keeps its colour across pages. */
function monogramTint(name: string): (typeof MONOGRAM_TINTS)[number] {
  let hash = 0;
  for (const ch of name.trim().toLowerCase()) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return MONOGRAM_TINTS[hash % MONOGRAM_TINTS.length] ?? 'green';
}

function Monogram({
  name,
  className,
  initialsClassName,
}: {
  name: string;
  className?: string | undefined;
  initialsClassName?: string | undefined;
}) {
  const initials = companyInitials(name);
  return (
    <span
      data-tint={monogramTint(name)}
      className={cn(
        'jobs-monogram grid h-10 w-10 shrink-0 select-none place-items-center rounded-theme border border-[var(--jobs-hairline,var(--border))] bg-panel2 font-semibold tracking-tight text-ink2',
        initials.length > 1 ? 'text-[0.78em]' : undefined,
        initialsClassName ?? 'text-sm',
        className,
      )}
      aria-hidden="true"
    >
      {initials}
    </span>
  );
}

export function CompanyAvatar({
  name,
  logoUrl,
  slug,
  lookupMissing = false,
  className,
  initialsClassName,
}: {
  name: string;
  logoUrl?: string | undefined;
  /** Stable company identity used by callers for keys and artwork selection. */
  slug?: string | undefined;
  /** Whether to probe `/api/jobs/companies/:slug/logo` when no `logoUrl` was supplied. */
  lookupMissing?: boolean | undefined;
  className?: string;
  /** Override the initials letter size (default `text-sm`) for large avatars. */
  initialsClassName?: string | undefined;
}) {
  const stored = resolveJobLogo(logoUrl, slug);
  const canLookup = lookupMissing && Boolean(slug) && !slug?.startsWith('ext-');
  const lookup = canLookup
    ? companyLogoSrc(`/api/jobs/companies/${encodeURIComponent(slug!)}/logo`)
    : undefined;
  // A failed direct URL can be stale. Retry through the company lookup once.
  const [failedUrl, setFailedUrl] = useState<string>();
  const src =
    stored && stored !== failedUrl && !logoUrl?.startsWith('/public/jobs-logo-') ? stored : lookup;
  const [loaded, setLoaded] = useState<{ src: string; ok: boolean } | null>(null);
  const state = loaded && loaded.src === src ? (loaded.ok ? 'ready' : 'broken') : 'loading';
  if (!src || state === 'broken') {
    return <Monogram name={name} className={className} initialsClassName={initialsClassName} />;
  }
  // The monogram holds the slot until the logo paints, so a slow or lazy logo
  // never shows as an empty white square; a 1–2px tracking pixel counts as missing.
  return (
    <span
      className={cn(
        'relative grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-theme border border-edge bg-white',
        className,
      )}
    >
      {state === 'loading' ? (
        <Monogram
          name={name}
          className="absolute inset-0 h-full w-full rounded-none ring-0"
          initialsClassName={initialsClassName}
        />
      ) : null}
      <img
        src={src}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        className={cn(
          'relative h-full w-full object-contain p-[8%]',
          state === 'loading' && 'opacity-0',
        )}
        onLoad={(event) => {
          const img = event.currentTarget;
          setLoaded({ src, ok: img.naturalWidth > 2 && img.naturalHeight > 2 });
        }}
        onError={() => {
          if (lookup && src !== lookup) setFailedUrl(src);
          else setLoaded({ src, ok: false });
        }}
      />
    </span>
  );
}

// ─── match ring / chip ───────────────────────────────────────────────────────

export interface MatchBand {
  floor: number;
  verdict: string;
  tone: string;
}

// Bands mirror the backend's verdict thresholds (jobs/match.go verdictForScore),
// which are the only authority on what a score means — anything that colours or
// labels a match score reads them from here so the tone never implies a
// boundary the verdict text contradicts.
const MATCH_BANDS: MatchBand[] = [
  { floor: FIT_FLOORS.excellent, verdict: 'Excellent fit', tone: 'text-good' },
  { floor: FIT_FLOORS.strong, verdict: 'Strong fit', tone: 'text-accent' },
  { floor: FIT_FLOORS.promising, verdict: 'Promising fit', tone: 'text-warn' },
  { floor: 0, verdict: 'Stretch', tone: 'text-bad' },
];

export function matchBand(score: number): MatchBand {
  return MATCH_BANDS.find((b) => score >= b.floor) ?? MATCH_BANDS[MATCH_BANDS.length - 1]!;
}

/** The fit score: a thin neutral track with an accent arc and the number in ink. */
export function MatchRing({ score, size = 40 }: { score: number; size?: number }) {
  const stroke = size < 36 ? 2.5 : 3;
  const r = (size - stroke * 2) / 2;
  const circ = 2 * Math.PI * r;
  return (
    <span
      className="relative grid shrink-0 place-items-center text-ink"
      style={{ width: size, height: size }}
      title={`${score}% skill match`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          className="stroke-edge"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={circ * (1 - Math.min(100, Math.max(0, score)) / 100)}
          className="stroke-accent transition-[stroke-dashoffset] duration-150"
        />
      </svg>
      <span
        className={cn(
          'absolute font-semibold tabular-nums',
          size < 36 ? 'text-[12px]' : 'text-[length:var(--fs-xs)]',
        )}
      >
        {score}%
      </span>
    </span>
  );
}

export function MatchChip({ score }: { score: number }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center gap-1 rounded-md bg-[var(--jobs-muted-fill,var(--surface-2))] px-1.5 text-[12px] font-medium tabular-nums text-ink2',
      )}
    >
      {score}% match
    </span>
  );
}

/** Encyclopedia-aware skill chip — hover works inside a SkillHoverZone. */
export function SkillChip({ name, missing }: { name: string; missing?: boolean }) {
  return (
    <SkillChipMark
      name={name}
      missing={missing}
      showInfo={false}
      className="!h-5 rounded-md px-1.5"
    />
  );
}
