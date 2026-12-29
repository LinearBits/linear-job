import { useId, type Ref } from 'react';
import {
  AwardIcon,
  BriefcaseBusinessIcon,
  ExternalLinkIcon,
  FileTextIcon,
  GraduationCapIcon,
  LanguagesIcon,
  Link2Icon,
  MailIcon,
  MapPinIcon,
  PhoneIcon,
  SparklesIcon,
  WrenchIcon,
} from 'lucide-react';
import { chromeText, cn, focusRing, PageGrid, PageStack, RADIUS_CTRL } from '@linearbits/sdk/ui';
import { InsightText } from '@jobs/shell/resume-insight/InsightText';
import { formatDateRange } from '../lib/resumeUtils';
import { safeEmailLink, safePhoneLink, safeWebLink } from '../lib/links';
import type { ParsedResume } from '../lib/types';
import { ProfileSection } from './ProfileSection';

const linkClass = cn(
  focusRing,
  RADIUS_CTRL,
  'inline-flex min-w-0 items-center gap-1 text-[var(--eh-ink)] underline-offset-2 hover:underline',
);

function ContactDetails({ resume }: { readonly resume: ParsedResume }) {
  const emailHref = safeEmailLink(resume.email);
  const phoneHref = safePhoneLink(resume.phone);
  const links = resume.links.filter((link) => link.trim());
  if (!resume.email && !resume.phone && !resume.location && links.length === 0) return null;
  const item = cn(chromeText.sm, 'flex min-w-0 items-center gap-1.5 text-ink2');
  const icon = 'size-3.5 shrink-0 text-ink3';
  return (
    <address aria-label="Contact details" className="not-italic">
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {resume.email && (
          <li className={item}>
            <MailIcon aria-hidden="true" className={icon} />
            {emailHref ? (
              <a className={linkClass} href={emailHref}>
                {resume.email}
              </a>
            ) : (
              <span>{resume.email}</span>
            )}
          </li>
        )}
        {resume.phone && (
          <li className={item}>
            <PhoneIcon aria-hidden="true" className={icon} />
            {phoneHref ? (
              <a className={linkClass} href={phoneHref}>
                {resume.phone}
              </a>
            ) : (
              <span>{resume.phone}</span>
            )}
          </li>
        )}
        {resume.location && (
          <li className={item}>
            <MapPinIcon aria-hidden="true" className={icon} />
            <span>{resume.location}</span>
          </li>
        )}
        {links.map((link, index) => {
          const href = safeWebLink(link);
          return (
            <li className={item} key={`${link}-${index}`}>
              <Link2Icon aria-hidden="true" className={icon} />
              {href ? (
                <a className={linkClass} href={href} target="_blank" rel="noopener noreferrer">
                  <span className="truncate">
                    {link.replace(/^https?:\/\//i, '').replace(/\/$/, '')}
                  </span>
                  <ExternalLinkIcon
                    aria-hidden="true"
                    className="size-3 shrink-0 rtl:-scale-x-100"
                  />
                </a>
              ) : (
                <span className="truncate">{link}</span>
              )}
            </li>
          );
        })}
      </ul>
    </address>
  );
}

function EntryHeader({
  title,
  subtitle,
  dates,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly dates: string;
}) {
  return (
    <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
      <div className="min-w-0">
        <h3 className={cn(chromeText.sm, 'font-semibold text-ink')}>{title}</h3>
        {subtitle && <p className={cn(chromeText.xs, 'text-ink2')}>{subtitle}</p>}
      </div>
      {dates && <time className={cn(chromeText.xs, 'shrink-0 text-ink3')}>{dates}</time>}
    </header>
  );
}

/**
 * The parsed profile: identity and contact, then every section found. Sections
 * fold away (remembered per screen); empty ones show only on request. The
 * candidate's name (`headingRef`) takes focus when a fresh analysis replaces
 * the intake that held it.
 */
export function ResumeDetails({
  resume,
  showHighlights = true,
  showEmptySections = false,
  headingRef,
}: {
  readonly resume: ParsedResume;
  readonly showHighlights?: boolean | undefined;
  readonly showEmptySections?: boolean | undefined;
  readonly headingRef?: Ref<HTMLHeadingElement> | undefined;
}) {
  const headingId = useId();
  const supportingSections = [
    { title: 'Certifications', icon: AwardIcon, items: resume.certifications },
    { title: 'Awards', icon: AwardIcon, items: resume.awards ?? [] },
    { title: 'Publications', icon: FileTextIcon, items: resume.publications ?? [] },
    { title: 'Languages', icon: LanguagesIcon, items: resume.languages },
  ].filter(({ items }) => showEmptySections || items.length > 0);

  return (
    <PageStack as="article" aria-labelledby={headingId}>
      <header className="erp-hero rounded-[var(--radius)] border border-[var(--eh-line)] p-[var(--erp-panel-pad,0.75rem)]">
        <span
          className={cn(
            chromeText.tight,
            'font-semibold tracking-wide text-[var(--eh-ink)] uppercase',
          )}
        >
          Résumé profile
        </span>
        <h2
          ref={headingRef}
          id={headingId}
          tabIndex={-1}
          className="erp-hero__title mt-0.5 text-[1.375rem] leading-tight font-semibold outline-none"
        >
          {resume.name || 'Candidate details'}
        </h2>
        {resume.headline && (
          <p className={cn(chromeText.base, 'mt-0.5 text-ink2')}>{resume.headline}</p>
        )}
        <div className="mt-2.5">
          <ContactDetails resume={resume} />
        </div>
      </header>

      <ProfileSection
        icon={FileTextIcon}
        title="Summary"
        empty={!resume.summary}
        showEmpty={showEmptySections}
        resume={resume}
      >
        <p className={cn(chromeText.sm, 'max-w-[75ch] leading-relaxed text-ink2')}>
          <InsightText text={resume.summary} />
        </p>
      </ProfileSection>

      <ProfileSection
        icon={WrenchIcon}
        title="Skills"
        count={resume.skills.length}
        empty={resume.skills.length === 0}
        showEmpty={showEmptySections}
        resume={resume}
      >
        <ul className="flex flex-wrap gap-1.5">
          {resume.skills.map((skill, index) => (
            <li
              key={`${skill}-${index}`}
              className={cn(
                chromeText.xs,
                'rounded-full border border-[var(--eh-line)] bg-[var(--eh-soft)] px-2 py-0.5 text-ink',
              )}
            >
              <InsightText text={skill} whole />
            </li>
          ))}
        </ul>
      </ProfileSection>

      <ProfileSection
        icon={BriefcaseBusinessIcon}
        title="Experience"
        count={resume.experience.length}
        empty={resume.experience.length === 0}
        showEmpty={showEmptySections}
        resume={resume}
      >
        <ol className="flex flex-col">
          {resume.experience.map((experience, index) => (
            <li
              key={`${experience.role}-${experience.company}-${index}`}
              className={cn(
                'relative border-s-2 border-[var(--eh-line)] ps-3 last:pb-0',
                showHighlights ? 'pb-3' : 'pb-2',
              )}
            >
              <span
                aria-hidden="true"
                className="absolute -start-[5px] top-1.5 size-2 rounded-full bg-[var(--eh)]"
              />
              <article>
                <EntryHeader
                  title={experience.role || 'Position'}
                  subtitle={[experience.company, experience.location].filter(Boolean).join(' · ')}
                  dates={formatDateRange(
                    experience.startDate,
                    experience.endDate,
                    experience.current,
                  )}
                />
                {showHighlights && experience.highlights.length > 0 && (
                  <ul
                    className={cn(
                      chromeText.sm,
                      'mt-1 max-w-[75ch] list-disc space-y-0.5 ps-4 leading-relaxed text-ink2 marker:text-ink3',
                    )}
                  >
                    {experience.highlights.map((highlight, highlightIndex) => (
                      <li key={`${highlight}-${highlightIndex}`}>
                        <InsightText text={highlight} />
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            </li>
          ))}
        </ol>
      </ProfileSection>

      <ProfileSection
        icon={GraduationCapIcon}
        title="Education"
        count={resume.education.length}
        empty={resume.education.length === 0}
        showEmpty={showEmptySections}
        resume={resume}
      >
        <PageStack as="ul" tight>
          {resume.education.map((education, index) => (
            <li key={`${education.institution}-${index}`}>
              <article>
                <EntryHeader
                  title={education.institution || 'Institution'}
                  subtitle={[education.degree, education.field].filter(Boolean).join(', ')}
                  dates={formatDateRange(education.startDate, education.endDate)}
                />
              </article>
            </li>
          ))}
        </PageStack>
      </ProfileSection>

      <ProfileSection
        icon={SparklesIcon}
        title="Projects"
        count={resume.projects.length}
        empty={resume.projects.length === 0}
        showEmpty={showEmptySections}
        resume={resume}
      >
        <PageGrid as="ul" min="16rem">
          {resume.projects.map((project, index) => {
            const projectHref = safeWebLink(project.link);
            return (
              <li key={`${project.name}-${index}`}>
                <article className="h-full rounded-[var(--radius)] border border-edge bg-panel2/50 px-2.5 py-2">
                  <header className="flex items-start justify-between gap-2">
                    <h3 className={cn(chromeText.sm, 'font-semibold text-ink')}>
                      {project.name || 'Project'}
                    </h3>
                    {projectHref && (
                      <a
                        className={linkClass}
                        href={projectHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open ${project.name || 'project'} in a new tab`}
                      >
                        <ExternalLinkIcon
                          aria-hidden="true"
                          className="size-3.5 rtl:-scale-x-100"
                        />
                      </a>
                    )}
                  </header>
                  {project.description && (
                    <p className={cn(chromeText.xs, 'mt-1 leading-relaxed text-ink2')}>
                      <InsightText text={project.description} />
                    </p>
                  )}
                  {project.technologies.length > 0 && (
                    <ul aria-label="Technologies" className="mt-1.5 flex flex-wrap gap-1">
                      {project.technologies.map((technology, technologyIndex) => (
                        <li
                          key={`${technology}-${technologyIndex}`}
                          className={cn(
                            chromeText.tight,
                            'rounded-full bg-panel2 px-1.5 py-0.5 text-ink2',
                          )}
                        >
                          <InsightText text={technology} whole />
                        </li>
                      ))}
                    </ul>
                  )}
                </article>
              </li>
            );
          })}
        </PageGrid>
      </ProfileSection>

      {supportingSections.length > 0 && (
        <PageGrid min="18rem" align="start">
          {supportingSections.map(({ title, icon, items }) => (
            <ProfileSection
              key={title}
              icon={icon}
              title={title}
              landmark={false}
              count={items.length}
              empty={items.length === 0}
              showEmpty={showEmptySections}
              resume={resume}
            >
              <ul
                className={cn(
                  chromeText.sm,
                  'list-disc space-y-0.5 ps-4 text-ink2 marker:text-ink3',
                )}
              >
                {items.map((entry, index) => (
                  <li key={`${entry}-${index}`}>{entry}</li>
                ))}
              </ul>
            </ProfileSection>
          ))}
        </PageGrid>
      )}
    </PageStack>
  );
}
