// Body of the job-title hover popover: role-category icon header, 2×2 stat
// grid, most-wanted skills, sample jobs. The role category is the server's
// classification (the same one every posting carries); until it answers the
// header reads as a generic tech role.

import { Link } from 'react-router-dom';
import {
  ArrowRightIcon,
  BanknoteIcon,
  Building2Icon,
  CalendarPlusIcon,
  CheckIcon,
  FlameIcon,
  PlusIcon,
  SparklesIcon,
} from 'lucide-react';
import { isRoleCategory, roleLabel } from '@jobs/shell/jobs/data/roleTaxonomy';
import { skillDedupKey, skillLabel } from '@jobs/shell/jobs/data/skillSpans';
import { SkillChip } from '@jobs/shell/hub/shared/hubUi';
import type { ResumeMapping } from '@jobs/shell/resumes/data/resumesApi';
import { roleIcon } from './entityIcons';
import { useTitleIntel } from './intelCache';
import { AnalysisDebugFooter } from '@jobs/components/AnalysisDebugFooter';
import {
  IntelSectionLabel,
  IntelSkeleton,
  IntelSampleJobRow,
  IntelStatTile,
  formatCompRange,
  intelCtaClass,
} from './intelUi';
import { searchPath } from '@jobs/jobsPaths';

export function TitleIntelCard({
  title,
  country = '',
  mapping,
  onAddSkill,
}: {
  title: string;
  country?: string | undefined;
  mapping?: ResumeMapping | undefined;
  onAddSkill?: ((skillName: string) => void) | undefined;
}) {
  const entry = useTitleIntel(title, country);
  const roleCategory =
    entry.status === 'ready' && isRoleCategory(entry.data.role) ? entry.data.role : null;
  const HeaderIcon = roleIcon(roleCategory);

  return (
    <div className="w-full">
      <div className="flex items-start gap-2.5 border-b border-edge px-3.5 py-2.5">
        <HeaderIcon className="mt-0.5 h-4 w-4 shrink-0 text-ink3" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[length:var(--fs-sm)] font-semibold tracking-[-0.01em] text-ink">
            {title}
          </p>
          <p className="mt-0.5 text-[length:var(--fs-2xs)] text-ink3">
            {roleCategory ? roleLabel(roleCategory) : 'Tech role'}
          </p>
        </div>
      </div>

      <div className="space-y-2.5 px-3 py-2.5">
        {entry.status === 'loading' && <IntelSkeleton />}

        {entry.status === 'unavailable' && (
          <p className="text-[length:var(--fs-2xs)] text-ink3">
            Live job-board market data is disabled in Zero-Crawl mode.
          </p>
        )}

        {entry.status === 'ready' && (
          <>
            <div className="grid grid-cols-2 gap-1.5">
              <IntelStatTile
                icon={FlameIcon}
                label="Open roles"
                value={entry.data.activeJobs.toLocaleString()}
              />
              <IntelStatTile
                icon={CalendarPlusIcon}
                label="New this month"
                value={entry.data.newJobs30d.toLocaleString()}
              />
              <IntelStatTile
                icon={Building2Icon}
                label="Companies"
                value={entry.data.companyCount.toLocaleString()}
              />
              <IntelStatTile
                icon={BanknoteIcon}
                label="Typical pay"
                value={formatCompRange(entry.data.comp) ?? '—'}
              />
            </div>

            {entry.data.activeJobs === 0 && (
              <p className="text-[length:var(--fs-2xs)] text-ink3">
                No open roles with this exact title on the board right now.
              </p>
            )}

            {entry.data.topSkills.length > 0 && (
              <div className="space-y-1.5">
                <IntelSectionLabel icon={SparklesIcon} title="Most-wanted skills for this role" />
                <div className="flex flex-wrap gap-1">
                  {entry.data.topSkills.slice(0, 8).map((s) => {
                    const hasSkill = mapping?.skills?.some(
                      (sk) => skillDedupKey(sk.name) === skillDedupKey(s.skill),
                    );
                    const display = skillLabel(s.skill);
                    if (onAddSkill && !hasSkill) {
                      return (
                        <button
                          tabIndex={0}
                          key={s.skill}
                          type="button"
                          onClick={() => onAddSkill(display)}
                          title={`Add ${display} to your résumé skills`}
                          className="inline-flex items-center gap-1 rounded-md border border-dashed border-edge px-1.5 py-0.5 text-[length:var(--fs-2xs)] font-medium text-ink2 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
                        >
                          <PlusIcon className="h-2.5 w-2.5" aria-hidden />
                          <span>{display}</span>
                        </button>
                      );
                    }
                    return (
                      <span key={s.skill} className="inline-flex items-center gap-0.5">
                        <SkillChip name={s.skill} />
                        {hasSkill ? (
                          <CheckIcon
                            className="h-3 w-3 text-good -ml-0.5"
                            aria-label="In your CV"
                          />
                        ) : null}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            {entry.data.sampleJobs.length > 0 && (
              <div className="space-y-1">
                <IntelSectionLabel icon={ArrowRightIcon} title="Open now" />
                {entry.data.sampleJobs.slice(0, 3).map((job) => (
                  <IntelSampleJobRow key={job.id} job={job} />
                ))}
              </div>
            )}
          </>
        )}

        <Link to={searchPath(`?q=${encodeURIComponent(title)}`)} className={intelCtaClass}>
          Search “{title}” jobs
          <ArrowRightIcon className="h-3 w-3" aria-hidden />
        </Link>

        <AnalysisDebugFooter
          method="Board intel · title aggregates + server role classification"
          detail="Role category is the server's classification (jobhub roles.Classify). Demand / comp / top skills / samples are board aggregates for jobs whose title matches this string — catalog stats, not a trained ranker."
        />
      </div>
    </div>
  );
}
