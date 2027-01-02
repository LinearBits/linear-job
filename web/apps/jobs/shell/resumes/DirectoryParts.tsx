import { SparklesIcon } from 'lucide-react';
import { JobsDialog } from '@jobs/shell/components/JobsDialog';
import type { Resume } from './data/resumesApi';

export const DIRECTORY_PAGE_SIZE = 12;

export type DirectoryTrack =
  | 'all'
  | 'backend'
  | 'frontend'
  | 'fullstack'
  | 'data_ai'
  | 'infra'
  | 'lead';

export type DirectorySortMode = 'recent' | 'title';

export const DIRECTORY_TRACKS: readonly {
  id: DirectoryTrack;
  label: string;
  pattern: RegExp | null;
}[] = [
  { id: 'all', label: 'All tracks', pattern: null },
  {
    id: 'backend',
    label: 'Backend',
    pattern:
      /\b(backend|back-end|java|golang|\bgo\b|python|rust|api|distributed|systems|server)\b/i,
  },
  {
    id: 'frontend',
    label: 'Frontend',
    pattern: /\b(frontend|front-end|react|typescript|ui|ux|web|angular|vue)\b/i,
  },
  {
    id: 'fullstack',
    label: 'Full-Stack',
    pattern: /\b(full[\s-]*stack|software engineer|sde|product engineer)\b/i,
  },
  {
    id: 'data_ai',
    label: 'Data & AI',
    pattern:
      /\b(data|machine learning|\bml\b|\bai\b|analytics|scientist|llms?|large language models?|nlp)\b/i,
  },
  {
    id: 'infra',
    label: 'Infra & DevOps',
    pattern: /\b(devops|sre|platform|cloud|kubernetes|infra|security|reliability)\b/i,
  },
  {
    id: 'lead',
    label: 'Staff & Lead',
    pattern: /\b(staff|principal|lead|manager|director|architect|head of|vp)\b/i,
  },
];

export function DirectorySkeleton() {
  return (
    <div
      className="resume-directory-grid resume-directory-grid--enter grid items-stretch gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
      aria-hidden
    >
      {Array.from({ length: DIRECTORY_PAGE_SIZE }, (_, index) => (
        <div key={index} className="resume-directory-card resume-directory-card--skeleton">
          <div className="flex items-center gap-2.5">
            <div className="resume-directory-skeleton resume-directory-skeleton--avatar" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="resume-directory-skeleton resume-directory-skeleton--title" />
              <div className="resume-directory-skeleton resume-directory-skeleton--meta" />
            </div>
          </div>
          <div className="resume-directory-skeleton resume-directory-skeleton--line" />
          <div className="flex gap-2 mt-auto">
            <div className="resume-directory-skeleton resume-directory-skeleton--btn flex-1" />
            <div className="resume-directory-skeleton resume-directory-skeleton--btn flex-1" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function DirectoryPeekModal({
  resume,
  onClose,
  onView,
  onCustomize,
}: {
  resume: Resume;
  onClose: () => void;
  onView: (resume: Resume) => void;
  onCustomize: (resume: Resume) => void;
}) {
  return (
    <JobsDialog
      open
      onClose={onClose}
      size="large"
      hue="indigo"
      title={resume.title || 'Public résumé'}
      subtitle={resume.mapping.contact?.headline || undefined}
      testId="directory-quick-peek-modal"
      bodyClassName="grid gap-3 text-xs"
      footer={
        <>
          <button
            tabIndex={0}
            type="button"
            onClick={() => onView(resume)}
            className="jobs-btn-soft"
          >
            View in Studio
          </button>
          <button
            tabIndex={0}
            type="button"
            onClick={() => onCustomize(resume)}
            className="jobs-btn-hue"
          >
            <SparklesIcon className="h-3.5 w-3.5" aria-hidden />
            Tailor this résumé
          </button>
        </>
      }
    >
      {resume.mapping.summary ? (
        <div>
          <span className="block text-[12px] font-semibold uppercase tracking-wide text-ink3">
            Summary
          </span>
          <p className="mt-1 leading-relaxed text-ink2">{resume.mapping.summary}</p>
        </div>
      ) : null}

      {(resume.mapping.skills ?? []).length > 0 ? (
        <div>
          <span className="block text-[12px] font-semibold uppercase tracking-wide text-ink3">
            Skills ({resume.mapping.skills.length})
          </span>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {resume.mapping.skills.slice(0, 18).map((skill) => (
              <span key={skill.name} className="resume-chip">
                {skill.name}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {(resume.mapping.experience ?? []).length > 0 ? (
        <div>
          <span className="block text-[12px] font-semibold uppercase tracking-wide text-ink3">
            Experience ({resume.mapping.experience.length})
          </span>
          <ul className="mt-1.5 grid gap-2">
            {resume.mapping.experience.slice(0, 4).map((role, idx) => (
              <li
                key={`${role.company}-${role.role}-${idx}`}
                className="rounded-lg border border-edge bg-surface/60 p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-ink">
                    {[role.role, role.company].filter(Boolean).join(' · ')}
                  </strong>
                  <span className="text-[12px] text-ink3">
                    {[role.start, role.current ? 'Present' : role.end].filter(Boolean).join(' – ')}
                  </span>
                </div>
                {(role.bullets ?? [])[0]?.text ? (
                  <p className="mt-1 line-clamp-2 text-ink2">{role.bullets[0]!.text}</p>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </JobsDialog>
  );
}
