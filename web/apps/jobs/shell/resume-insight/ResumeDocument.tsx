import type { ReactNode } from 'react';
import { cn } from '@/lib/utils/cn';
import { certList, type ResumeBullet, type ResumeMapping } from '@/platform/api/resumesApi';
import { InsightText } from './InsightText';
import { ResumeInsightLayer, type ResumeInsightLayerProps } from './ResumeInsightLayer';
import './resumeInsight.css';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Entry({
  title,
  place,
  dates,
  bullets,
}: {
  title: string;
  place?: string | undefined;
  dates?: string | undefined;
  bullets?: ResumeBullet[] | undefined;
}) {
  return (
    <li>
      <div className="resume-document__entry">
        <p dir="auto">
          <strong>{title}</strong>
          {place ? <span>{place}</span> : null}
        </p>
        {dates ? <span>{dates}</span> : null}
      </div>
      {bullets?.length ? (
        <ul className="resume-document__bullets">
          {bullets.map((bullet, i) => (
            <li key={i} dir="auto">
              <InsightText text={bullet.text} />
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function dates(start: string | undefined, end: string | undefined): string {
  return [start, end].filter(Boolean).join(' – ');
}

function skillGroups(resume: Partial<ResumeMapping>): [string, string[]][] {
  const groups = new Map<string, string[]>();
  for (const { name, category } of resume.skills ?? []) {
    const label = /^(?:parsed|general)?$/i.test(category?.trim() ?? '') ? '' : category.trim();
    groups.set(label, [...(groups.get(label) ?? []), name]);
  }
  return [...groups];
}

function PlainList({ title, items }: { title: string; items: string[] | undefined }) {
  if (!items?.length) return null;
  return (
    <Section title={title}>
      <ul className="resume-document__bullets">
        {items.map((item) => (
          <li key={item} dir="auto">
            <InsightText text={item} />
          </li>
        ))}
      </ul>
    </Section>
  );
}

/**
 * A résumé to read inside another screen (a recruiter's drawer, an interview
 * room), in the app's own type rather than on paper. Every term explains itself.
 */
export function ResumeDocument({
  resume,
  className,
  showContact = true,
  ...insight
}: Omit<ResumeInsightLayerProps, 'children' | 'renderCard' | 'titles'> & {
  showContact?: boolean | undefined;
}) {
  const { contact, summary, experience, projects, education } = resume;
  const certifications = certList(resume.certifications);
  const groups = skillGroups(resume);
  const contactLine = [contact?.location, contact?.email, contact?.phone, ...(contact?.links ?? [])]
    .map((part) => part?.trim())
    .filter(Boolean);
  return (
    <ResumeInsightLayer {...insight} resume={resume} className={cn('resume-document', className)}>
      {showContact && contact?.name ? (
        <header>
          <h2 dir="auto">{contact.name}</h2>
          {contact.headline ? <p dir="auto">{contact.headline}</p> : null}
          {contactLine.length > 0 ? <small>{contactLine.join(' · ')}</small> : null}
        </header>
      ) : null}
      {summary ? (
        <Section title="Summary">
          <p dir="auto">
            <InsightText text={summary} />
          </p>
        </Section>
      ) : null}
      {experience?.length ? (
        <Section title="Experience">
          <ul className="resume-document__entries">
            {experience.map((job, i) => (
              <Entry
                key={i}
                title={job.role || job.company}
                place={job.role ? job.company : undefined}
                dates={dates(job.start, job.end || (job.current ? 'Present' : ''))}
                bullets={job.bullets}
              />
            ))}
          </ul>
        </Section>
      ) : null}
      {projects?.length ? (
        <Section title="Projects">
          <ul className="resume-document__entries">
            {projects.map((project, i) => (
              <Entry key={i} title={project.name} place={project.role} bullets={project.bullets} />
            ))}
          </ul>
        </Section>
      ) : null}
      {groups.length > 0 ? (
        <Section title="Skills">
          <dl className="resume-document__skills">
            {groups.map(([label, names]) => (
              <div key={label}>
                {label ? <dt>{label}</dt> : null}
                {names.map((name) => (
                  <dd key={name}>
                    <InsightText text={name} whole />
                  </dd>
                ))}
              </div>
            ))}
          </dl>
        </Section>
      ) : null}
      {education?.length ? (
        <Section title="Education">
          <ul className="resume-document__entries">
            {education.map((entry, i) => (
              <Entry
                key={i}
                title={entry.degree || entry.school}
                place={entry.degree ? entry.school : undefined}
                dates={dates(entry.start, entry.end)}
                bullets={entry.details ? [{ text: entry.details, tags: [] }] : undefined}
              />
            ))}
          </ul>
        </Section>
      ) : null}
      {certifications.length > 0 ? (
        <Section title="Certifications">
          <ul className="resume-document__bullets">
            {certifications.map((cert, i) => (
              <li key={i} dir="auto">
                <InsightText
                  text={[cert.name, cert.issuer, cert.date].filter(Boolean).join(' · ')}
                />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      <PlainList title="Awards" items={resume.awards} />
      <PlainList title="Publications" items={resume.publications} />
      <PlainList title="Languages" items={resume.languages} />
    </ResumeInsightLayer>
  );
}
