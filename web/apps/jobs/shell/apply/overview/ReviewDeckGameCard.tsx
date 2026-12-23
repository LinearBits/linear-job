import type { MutableRefObject } from 'react';
import { CheckCircle2Icon, TrendingDownIcon, XCircleIcon, type LucideIcon } from 'lucide-react';
import { MlBadge } from '@linearbits/design/components/MlBadge';
import type { ReviewCard } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { SkillHoverProvider, SkillHoverZone } from '@jobs/shell/jobs/detail';
import { CompanyAvatar, matchBand, SkillChip } from '@jobs/shell/hub/shared/hubUi';
import { daysSince } from '@jobs/lib/format';
import { explainMatchScore } from '@jobs/shell/hub/job-search/matchExplain';
import { salaryLabel } from '@jobs/lib/format/formatSalary';
import { employmentTypeLabel, seniorityLabel } from '@jobs/shell/jobs/data/jobLabels';
import {
  formatJobLocation,
  jobWorkMode,
  WORK_MODE_LABELS,
} from '@jobs/shell/jobs/data/jobLocation';
import { roleLabel } from '@jobs/shell/jobs/data/roleTaxonomy';
import { cn } from '@/lib/utils/cn';
import { APPLY_CHIP, APPLY_EYEBROW } from '../applyUi';
import type { useSwipeCard } from './useSwipeCard';
import { fitPercent, type Fly } from './reviewDeckHelpers';

/** Why AI Apply holds a card back: the deck's machine-readable skipReason. */
function skipReasonText(reason: string, country?: string): string {
  switch (reason) {
    case 'not-authorized-country':
      return `This remote role is based in ${country || 'a country'} you have not listed as one you can work in.`;
    case 'no-sponsorship':
      return 'The employer does not sponsor visas, and you said you need sponsorship.';
    case 'clearance-required':
      return 'It needs a security clearance you said you do not hold.';
    case 'citizenship-required':
      return 'It is open only to citizens or permanent residents of a country your profile says you are neither.';
    default:
      return 'Your work eligibility rules it out.';
  }
}

function postedText(iso?: string): string | null {
  if (!iso) return null;
  const days = daysSince(iso);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days}d ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

/** Round keyboard-and-pointer decision button beneath the review card. */
export function DeckAction({
  kind,
  label,
  caption,
  hint,
  icon: Icon,
  spin = false,
  disabled = false,
  onClick,
}: {
  kind: 'decline' | 'later' | 'info' | 'approve';
  label: string;
  caption?: string;
  hint: string;
  icon?: LucideIcon | undefined;
  spin?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    // aria-disabled, not disabled: a focused button that turns disabled drops
    // focus to the page, and a keyboard player would lose their place.
    <button
      tabIndex={0}
      type="button"
      aria-label={label}
      title={`${label} (${hint})`}
      data-kind={kind}
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onClick}
      className="jobs-game-btn"
    >
      {Icon ? (
        <Icon
          className={cn('size-3.5 shrink-0', spin && 'animate-spin')}
          strokeWidth={2.25}
          aria-hidden
        />
      ) : null}
      <span aria-hidden>{caption ?? label}</span>
      <kbd aria-hidden className="jobs-kbd">
        {hint}
      </kbd>
    </button>
  );
}

/** The fit score: a small ring in the accent, the number inside. */
function FitRing({ score, size = 40 }: { score: number; size?: number }) {
  const stroke = 3;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  return (
    <span
      className="relative grid shrink-0 place-items-center"
      style={{ width: size, height: size }}
      title={`${score}% skill match`}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        aria-hidden
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          stroke="var(--jobs-muted-fill)"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          stroke="var(--accent)"
          strokeDasharray={circ}
          strokeDashoffset={circ * (1 - score / 100)}
        />
      </svg>
      <span className="absolute text-[12px] font-semibold tabular-nums text-ink">
        {score}
        <span className="sr-only">% fit</span>
      </span>
    </span>
  );
}

/** Primary swipeable match card showing role metadata, skills, and fit breakdown. */
export function ReviewDeckGameCard({
  card,
  cardRef,
  handlers,
  fly,
  approveStamp,
  onOpen,
}: {
  card: ReviewCard & { skipReason?: string };
  cardRef: MutableRefObject<HTMLElement | null>;
  handlers: ReturnType<typeof useSwipeCard>['handlers'];
  fly: Fly | null;
  approveStamp: string;
  onOpen: () => void;
}) {
  const { job, match } = card;
  const matched = match.matchedSkills ?? [];
  const missing = match.missingSkills ?? [];
  const score = fitPercent(match.score);
  const pay = salaryLabel(job);
  const mode = jobWorkMode(job);
  const place = formatJobLocation(job.location).label;
  const posted = postedText(job.postedAt);
  const level = job.seniority ? seniorityLabel(job.seniority) : null;
  const type = job.employmentType ? employmentTypeLabel(job.employmentType) : null;
  const why = explainMatchScore(match);
  const requirements = match.requirements ?? [];
  const companyFacts = [job.industry, job.companySize ? `${job.companySize} people` : null]
    .filter(Boolean)
    .join(' · ');
  const benefits = job.benefits ?? [];
  // An ask with no searchable form ("8+ years") is neither a hit nor a gap.
  const asks = requirements.filter((req) => req.basis !== 'unevaluable');
  const coveredCount = asks.filter((req) => req.covered).length;
  const askLine = (req: (typeof asks)[number]) => ({
    key: `${req.kind}:${req.label}`,
    text: req.label,
  });
  const textLines = (lines: readonly string[]) =>
    [...new Set(lines)].map((text) => ({ key: text, text }));
  // What lines up, and what is missing: the posting's own asks first, then skills.
  const keyMatches = (
    asks.length > 0
      ? asks.filter((req) => req.covered).map(askLine)
      : textLines(matched.length > 0 ? matched : why.lines)
  ).slice(0, 5);
  const keyGaps = (
    asks.length > 0
      ? asks
          .filter((req) => !req.covered)
          .sort((a, b) => Number(b.required) - Number(a.required))
          .map(askLine)
      : textLines(missing)
  ).slice(0, 4);
  const meta: { label: string; value: string }[] = [
    { label: 'Pay', value: pay ?? 'Pay not posted' },
    { label: 'Location', value: place || (mode ? WORK_MODE_LABELS[mode] : '') },
    { label: 'Level', value: level ?? '' },
    { label: 'Posted', value: posted ? `Posted ${posted.toLowerCase()}` : '' },
    { label: 'Department', value: job.department ?? '' },
    { label: 'Channel', value: job.applicationChannel === 'email' ? 'Applies by email' : '' },
  ].filter((item) => item.value);
  const tags = [
    job.roleCategory ? roleLabel(job.roleCategory) : null,
    mode ? WORK_MODE_LABELS[mode] : null,
    type,
    job.sponsorship ? 'Visa sponsor' : null,
  ].filter((tag): tag is string => Boolean(tag));

  return (
    <article
      ref={cardRef}
      data-fly={fly ?? undefined}
      aria-label={`${job.title} at ${job.companyName}`}
      className="jobs-game-card"
      {...handlers}
    >
      <span aria-hidden className="jobs-game-stamp" data-side="approve">
        {approveStamp}
      </span>
      <span aria-hidden className="jobs-game-stamp" data-side="decline">
        Nope
      </span>
      <span aria-hidden className="jobs-game-stamp" data-side="later">
        Skip
      </span>

      <div className="jobs-game-card__body jobs-game-split">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3">
          <header className="flex items-start gap-3">
            <CompanyAvatar
              name={job.companyName}
              logoUrl={job.companyLogoUrl}
              className="size-11 rounded-xl"
            />
            <div className="min-w-0 flex-1">
              <button
                tabIndex={0}
                type="button"
                onClick={onOpen}
                className="line-clamp-2 text-left text-[1.25rem] font-semibold leading-tight tracking-[-0.015em] text-ink hover:underline focus-visible:underline focus-visible:outline-none"
              >
                {job.title}
              </button>
              <p className="mt-0.5 truncate text-[length:var(--fs-xs)] text-ink3">
                <span className="font-medium text-ink2">{job.companyName}</span>
                {companyFacts ? ` · ${companyFacts}` : null}
              </p>
            </div>
            <span className="flex shrink-0 flex-col items-center gap-1">
              <FitRing score={score} />
              <span className="flex items-center gap-1 text-[11px] text-ink3">
                Fit{' '}
                <MlBadge title="Match score from a LinearBits model — an estimate, not a fact" />
              </span>
            </span>
          </header>

          {tags.length > 0 || level || place ? (
            <ul aria-label="Tags" className="flex flex-wrap gap-1.5">
              {[level, matchBand(score).verdict, place || null, ...tags]
                .filter((tag): tag is string => Boolean(tag))
                .filter((tag, index, all) => all.indexOf(tag) === index)
                .map((tag) => (
                  <li key={tag} className="jobs-game-tag">
                    {tag}
                  </li>
                ))}
            </ul>
          ) : null}

          {meta.length > 0 ? (
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[length:var(--fs-xs)]">
              {meta
                .filter((item) => item.label !== 'Location' && item.label !== 'Level')
                .map((item) => (
                  <div key={item.label} className="contents">
                    <dt className="text-ink3">{item.label}</dt>
                    <dd
                      className={cn(
                        'min-w-0 truncate tabular-nums text-ink2',
                        item.label === 'Pay' && pay && 'font-medium text-ink',
                      )}
                    >
                      {item.label === 'Posted' && posted ? posted : item.value}
                    </dd>
                  </div>
                ))}
            </dl>
          ) : null}

          {matched.length > 0 || missing.length > 0 ? (
            <div>
              <p className={cn(APPLY_EYEBROW, 'mb-1.5')}>Skills</p>
              <SkillHoverProvider>
                <SkillHoverZone className="flex flex-wrap gap-1">
                  {matched.slice(0, 8).map((s) => (
                    <SkillChip key={`m-${s}`} name={s} />
                  ))}
                  {missing.slice(0, 4).map((s) => (
                    <SkillChip key={`g-${s}`} name={s} missing />
                  ))}
                </SkillHoverZone>
              </SkillHoverProvider>
            </div>
          ) : null}

          {benefits.length > 0 ? (
            <p className="flex flex-wrap items-center gap-1 text-[12px] text-ink3">
              <span className="mr-0.5 font-medium">Perks</span>
              {benefits.slice(0, 5).map((benefit) => (
                <span key={benefit} className={APPLY_CHIP}>
                  {benefit}
                </span>
              ))}
            </p>
          ) : null}
        </div>

        <section aria-label="Why this might be a good fit" className="jobs-fit-panel">
          <p className="text-[length:var(--fs-xs)] font-semibold text-ink2">
            Why this might be a good fit
          </p>
          <p className="text-[length:var(--fs-sm)] leading-relaxed text-ink">
            {match.whyItFits || why.lines[0] || why.title}
          </p>

          {card.skipReason ? (
            <p
              className="flex items-start gap-2 text-[length:var(--fs-xs)] leading-relaxed text-ink2"
              data-testid="deck-skip-reason"
              data-reason={card.skipReason}
            >
              <XCircleIcon className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
              <span>
                AI Apply will skip this one. {skipReasonText(card.skipReason, job.country)}{' '}
                Approving saves it to your tracker.
              </span>
            </p>
          ) : null}

          {match.rejectionPenalty ? (
            <p
              className="flex items-start gap-2 text-[length:var(--fs-xs)] leading-relaxed text-ink2"
              data-testid="deck-rejection-note"
            >
              <TrendingDownIcon className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
              <span>
                Fit lowered {match.rejectionPenalty} points because you declined similar jobs
                {match.rejectionMatches?.length ? `: ${match.rejectionMatches.join(', ')}` : ''}.
              </span>
            </p>
          ) : null}

          {keyMatches.length > 0 ? (
            <div>
              <p className="mb-1.5 text-[length:var(--fs-xs)] font-semibold text-ink">
                Key matches
                {asks.length > 0 ? (
                  <span className="ml-1.5 font-normal tabular-nums text-ink3">
                    {coveredCount}/{asks.length} of their asks covered
                  </span>
                ) : null}
              </p>
              <ul className="grid gap-1.5">
                {keyMatches.map((line) => (
                  <li key={line.key} className="jobs-fit-line">
                    <CheckCircle2Icon className="jobs-fit-line__icon text-good" aria-hidden />
                    {line.text}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {keyGaps.length > 0 ? (
            <div>
              <p className="mb-1.5 text-[length:var(--fs-xs)] font-semibold text-ink">Key gaps</p>
              <ul className="grid gap-1.5">
                {keyGaps.map((line) => (
                  <li key={line.key} className="jobs-fit-line text-ink2">
                    <XCircleIcon className="jobs-fit-line__icon text-bad" aria-hidden />
                    {line.text}
                    <span className="sr-only"> (gap)</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      </div>
    </article>
  );
}
