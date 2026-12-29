import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRightIcon, TargetIcon } from 'lucide-react';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { openAuthDialog } from '@/platform/session/authDialogStore';
import { searchPath } from '@jobs/jobsPaths';
import type { ResumeSkill } from '../data/resumesApi';

export type StudioMatches = {
  phase: 'idle' | 'dirty' | 'ready';
  rows: readonly never[];
  message?: string;
  rank: () => void;
};

interface Props {
  resumeId: string;
  skills: readonly ResumeSkill[];
  title?: string;
  isAnonymous: boolean;
  canWrite?: boolean;
  matches: StudioMatches;
  onConnectAi?: () => void;
  onSave: () => Promise<boolean>;
  onOpenTailored?: (id: string) => void;
}

export function ResumeMatchesPanel(props: Props) {
  if (props.isAnonymous) {
    const labels = new Map<string, string>();
    for (const { name } of [...props.skills].sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0))) {
      const skill = name.trim();
      if (skill && !labels.has(skill.toLowerCase())) labels.set(skill.toLowerCase(), skill);
      if (labels.size === 5) break;
    }
    const query = labels.size ? `?skills=${encodeURIComponent([...labels.keys()].join(','))}` : '';
    return (
      <section className="resume-panel flex flex-col gap-3">
        <h3 className="text-sm font-semibold text-ink">
          {labels.size ? 'Browse by skill' : 'Explore openings'}
        </h3>
        {labels.size > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {[...labels].map(([key, name]) => (
              <li key={key}>
                <Link
                  className="jobs-btn-soft"
                  to={searchPath(`?skills=${encodeURIComponent(key)}`)}
                >
                  {name}
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Link to={searchPath(query)} className="jobs-btn-hue">
          {labels.size ? 'Browse jobs with these skills' : 'Browse jobs'}
          <ArrowRightIcon className="size-4" aria-hidden />
        </Link>
        <div className="border-t border-edge pt-3 text-xs leading-relaxed text-ink2">
          <p>
            Your draft stays on this device. Sign in to save résumés and score pasted job
            descriptions.
          </p>
          <button
            tabIndex={0}
            type="button"
            onClick={() => openAuthDialog({ source: 'jobs-resume-matches' })}
            className="jobs-btn-soft mt-3"
          >
            Sign in
          </button>
        </div>
      </section>
    );
  }
  return (
    <div className="resume-panel resume-matches-panel">
      <MatchesBody key={props.resumeId} matches={props.matches} onSave={props.onSave} />
    </div>
  );
}

function MatchesBody({
  matches,
  onSave,
}: {
  matches: StudioMatches;
  onSave: () => Promise<boolean>;
}) {
  const { phase, rank, message } = matches;
  const [saveStep, setSaveStep] = useState<'idle' | 'saving' | 'saved'>('idle');
  // Use the handler for the newly committed version, never the one from before the save.
  useEffect(() => {
    if (saveStep !== 'saved') return;
    setSaveStep('idle');
    if (phase === 'idle') rank();
  }, [saveStep, phase, rank]);

  const saveAndRank = async () => {
    setSaveStep('saving');
    const saved = await onSave().catch(() => false);
    setSaveStep(saved ? 'saved' : 'idle');
  };
  if (phase === 'idle' || phase === 'dirty') {
    return (
      <JobsEmptyState
        compact
        art="target"
        title="Save changes first"
        hint="Central catalog ranking is retired in Zero-Crawl mode. Save this draft, then score pasted job descriptions or open postings with Job Companion."
        actions={
          phase === 'dirty' ? (
            <button
              tabIndex={0}
              type="button"
              disabled={saveStep !== 'idle'}
              onClick={saveAndRank}
              className="jobs-btn-hue"
            >
              <TargetIcon className="h-3.5 w-3.5" aria-hidden />
              {saveStep !== 'idle' ? 'Saving…' : 'Save draft'}
            </button>
          ) : (
            <Link to={searchPath('')} className="jobs-btn-hue">
              Find jobs
              <ArrowRightIcon className="size-4" aria-hidden />
            </Link>
          )
        }
      />
    );
  }
  return (
    <JobsEmptyState
      compact
      art="target"
      role="status"
      title="Central ranking is retired"
      hint={
        message ??
        'In Zero-Crawl mode, score your résumé against a pasted job description or open a live posting with Job Companion.'
      }
      actions={
        <Link to={searchPath('')} className="jobs-btn-hue">
          Find jobs
          <ArrowRightIcon className="size-4" aria-hidden />
        </Link>
      }
    />
  );
}
