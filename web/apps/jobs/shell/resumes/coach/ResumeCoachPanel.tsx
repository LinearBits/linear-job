import { useDeferredValue, useMemo, useState } from 'react';
import {
  ArrowUpRightIcon,
  CheckCircle2Icon,
  ClipboardCopyIcon,
  PlusIcon,
  ShieldCheckIcon,
  SparklesIcon,
} from 'lucide-react';
import { useToast } from '@linearbits/shared/ui/toast';
import type { ResumeMapping } from '../data/resumesApi';
import { estimateResumePages } from '../customize/resumeEditorInsights';
import { scoreResume, scoreTone } from '../resumeScore';
import {
  COACH_CHECKS,
  coachResume,
  type CoachCheckId,
  type CoachFinding,
  type CoachReport,
} from './resumeCoach';
import { buildPitchKit } from './resumePitch';
import { StudioCard } from '../workspace/ResumeStudioPanels';
import '../workspace/resume-workspace.css';

type Filter = 'all' | 'fix' | 'tips' | CoachCheckId;

function Ring({
  value,
  tone,
  text,
}: {
  value: number;
  tone: 'good' | 'warn' | 'bad';
  text?: string | undefined;
}) {
  return (
    <span
      className="resume-ring"
      data-tone={tone}
      style={{ ['--resume-ring-value' as string]: Math.max(0, Math.min(100, value)) }}
      aria-hidden
    >
      <span>{text ?? value}</span>
    </span>
  );
}

function Kpi({
  label,
  value,
  ring,
}: {
  label: string;
  value: string;
  ring?: { value: number; tone: 'good' | 'warn' | 'bad'; text?: string } | undefined;
}) {
  return (
    <div className="resume-coach__kpi">
      {ring ? <Ring value={ring.value} tone={ring.tone} text={ring.text} /> : null}
      <span className="min-w-0">
        <span className="resume-coach__kpi-label">{label}</span>
        <span className="resume-coach__kpi-value">{value}</span>
      </span>
    </div>
  );
}

const SEVERITY_LABEL = { critical: 'Fix', warning: 'Improve', info: 'Tip' } as const;

function FindingItem({
  finding,
  canJump,
  onJump,
  onAiFix,
}: {
  finding: CoachFinding;
  canJump: boolean;
  onJump: (path: string) => void;
  onAiFix?: ((finding: CoachFinding) => void) | undefined;
}) {
  return (
    <li className="resume-finding" data-severity={finding.severity}>
      <div className="resume-finding__body">
        <span className="resume-finding__kicker">
          {SEVERITY_LABEL[finding.severity]} · {COACH_CHECKS[finding.check].label}
        </span>
        <p className="resume-finding__title">{finding.title}</p>
        <p className="resume-finding__detail">{finding.detail}</p>
        {finding.excerpt ? <p className="resume-finding__excerpt">“{finding.excerpt}”</p> : null}
        {finding.suggestion ? (
          <span className="resume-finding__suggestion">{finding.suggestion}</span>
        ) : null}
      </div>
      <div className="flex flex-col items-end gap-1 shrink-0">
        {canJump && finding.fieldPath ? (
          <button
            tabIndex={0}
            type="button"
            className="resume-finding__go"
            onClick={() => onJump(finding.fieldPath!)}
            aria-label={`Go to: ${finding.title}`}
          >
            Go to
            <ArrowUpRightIcon className="h-3 w-3" aria-hidden />
          </button>
        ) : null}
        {canJump && onAiFix && finding.severity !== 'info' ? (
          <button
            tabIndex={0}
            type="button"
            className="resume-finding__go"
            onClick={() => onAiFix(finding)}
            aria-label={`AI fix: ${finding.title}`}
          >
            <SparklesIcon className="h-3 w-3" aria-hidden />
            AI Fix
          </button>
        ) : null}
      </div>
    </li>
  );
}

function PitchBlock({ label, text }: { label: string; text: string }) {
  const { push: toast } = useToast();
  const copy = () => {
    const failed = () => toast('Clipboard copy unavailable.', 'info');
    if (!navigator.clipboard?.writeText) return failed();
    void navigator.clipboard.writeText(text).then(() => toast(`${label} copied.`, 'good'), failed);
  };
  return (
    <div className="resume-pitch">
      <div className="resume-pitch__head">
        {label}
        <button
          tabIndex={0}
          type="button"
          className="resume-pitch__copy"
          onClick={copy}
          aria-label={`Copy ${label}`}
        >
          <ClipboardCopyIcon className="h-3 w-3" aria-hidden />
          Copy
        </button>
      </div>
      <p className="resume-pitch__text">{text}</p>
    </div>
  );
}

/**
 * The Coach tab: one place for everything that makes a résumé better —
 * strength, writing polish, readability, page fit, every finding with a jump
 * to its field, the role timeline, which skills the bullets prove, and the
 * reusable pitch lines. Recomputed as you type (deferred, so typing stays
 * smooth on long résumés).
 */
export function ResumeCoachPanel({
  mapping,
  readOnly,
  onJump,
  onAddSkills,
  onAiFixFinding,
  showScores = true,
}: {
  mapping: ResumeMapping;
  readOnly: boolean;
  onJump: (fieldPath: string) => void;
  onAddSkills?: ((names: string[]) => void) | undefined;
  onAiFixFinding?: ((finding: CoachFinding) => void) | undefined;
  /** False where the panel's host already shows the score rings (Improve). */
  showScores?: boolean;
}) {
  const deferred = useDeferredValue(mapping);
  const report: CoachReport = useMemo(() => coachResume(deferred), [deferred]);
  const pitch = useMemo(() => buildPitchKit(deferred), [deferred]);
  const [filter, setFilter] = useState<Filter>('all');
  // Someone else's contact details stay private (the form and preview hide them too).
  const findings = useMemo(
    () => (readOnly ? report.findings.filter((f) => f.check !== 'contact') : report.findings),
    [readOnly, report.findings],
  );

  const groups = useMemo(() => {
    const counts = new Map<CoachCheckId, number>();
    for (const finding of findings) {
      counts.set(finding.check, (counts.get(finding.check) ?? 0) + 1);
    }
    return [...counts];
  }, [findings]);

  const visible = findings.filter((finding) => {
    if (filter === 'all') return true;
    if (filter === 'fix') return finding.severity !== 'info';
    if (filter === 'tips') return finding.severity === 'info';
    return finding.check === filter;
  });
  const fixCount = findings.filter((f) => f.severity !== 'info').length;
  const tipCount = findings.length - fixCount;

  return (
    <section className="resume-panel" aria-label="Résumé coach">
      {showScores ? <CoachScores mapping={deferred} /> : null}

      <StudioCard
        title="Findings"
        collapsible
        summary={`${fixCount} to fix · ${tipCount} tips`}
        aside={
          <span className="resume-studio-card__count">
            {fixCount} to fix · {tipCount} tips
          </span>
        }
      >
        {findings.length > 0 ? (
          <div className="resume-chips" role="group" aria-label="Filter findings">
            <button
              tabIndex={0}
              type="button"
              className="resume-chip"
              aria-pressed={filter === 'all'}
              onClick={() => setFilter('all')}
            >
              All <span className="resume-chip__count">{findings.length}</span>
            </button>
            {fixCount ? (
              <button
                tabIndex={0}
                type="button"
                className="resume-chip"
                aria-pressed={filter === 'fix'}
                onClick={() => setFilter('fix')}
              >
                To fix <span className="resume-chip__count">{fixCount}</span>
              </button>
            ) : null}
            {groups.map(([check, count]) => (
              <button
                tabIndex={0}
                key={check}
                type="button"
                className="resume-chip"
                aria-pressed={filter === check}
                onClick={() => setFilter(filter === check ? 'all' : check)}
                title={COACH_CHECKS[check].blurb}
              >
                {COACH_CHECKS[check].label} <span className="resume-chip__count">{count}</span>
              </button>
            ))}
          </div>
        ) : null}
        {visible.length === 0 ? (
          <p className="resume-empty-note">
            <CheckCircle2Icon className="h-4 w-4 shrink-0 text-good" aria-hidden />
            {findings.length === 0
              ? 'Nothing to flag — this résumé reads clean.'
              : 'Nothing in this filter.'}
          </p>
        ) : (
          <ul className="resume-findings">
            {visible.slice(0, 40).map((finding) => (
              <FindingItem
                key={finding.id}
                finding={finding}
                canJump={!readOnly}
                onJump={onJump}
                onAiFix={onAiFixFinding}
              />
            ))}
          </ul>
        )}
      </StudioCard>

      <StudioCard
        title="Skill evidence"
        collapsible
        defaultOpen={false}
        summary={
          report.skills.missing.length > 0
            ? `${report.skills.missing.length} not in Skills`
            : `${report.skills.proven.length} backed by a bullet`
        }
      >
        {report.skills.missing.length > 0 ? (
          <>
            <p className="resume-panel__hint">
              Your bullets use these but your Skills list doesn’t — keyword filters read Skills
              first.
            </p>
            <div className="resume-chips">
              {report.skills.missing.map((name) => (
                <span key={name} className="resume-chip" data-tone="warn">
                  {name}
                </span>
              ))}
              {onAddSkills && !readOnly ? (
                <button
                  tabIndex={0}
                  type="button"
                  className="resume-chip"
                  aria-pressed="false"
                  onClick={() => onAddSkills(report.skills.missing)}
                >
                  <PlusIcon className="h-3 w-3" aria-hidden />
                  Add {report.skills.missing.length === 1 ? 'it' : 'all'} to Skills
                </button>
              ) : null}
            </div>
          </>
        ) : null}
        {report.skills.proven.length + report.skills.unproven.length > 0 ? (
          <div className="resume-chips" aria-label="Listed skills">
            {report.skills.proven.map((name) => (
              <span
                key={name}
                className="resume-chip"
                data-tone="good"
                title="A bullet or your summary backs this up"
              >
                <ShieldCheckIcon className="h-3 w-3" aria-hidden />
                {name}
              </span>
            ))}
            {report.skills.unproven.map((name) => (
              <span
                key={name}
                className="resume-chip"
                data-tone="muted"
                title="Listed only — no bullet mentions it"
              >
                {name}
              </span>
            ))}
          </div>
        ) : (
          <p className="resume-panel__hint">Add skills to see which ones your experience proves.</p>
        )}
      </StudioCard>

      {report.readability ? (
        <StudioCard
          title="Readability"
          collapsible
          defaultOpen={false}
          summary={`Flesch ${report.readability.score}`}
        >
          <p className="resume-panel__hint">
            {report.readability.avgWordsPerBullet} words a bullet on average,{' '}
            {report.readability.avgSyllablesPerWord} syllables a word.{' '}
            {report.readability.score < 15
              ? 'Very dense — shorter sentences and plainer words will scan faster.'
              : report.readability.score < 30
                ? 'Dense but typical for technical résumés. Trim long bullets first.'
                : 'Reads clearly for a professional audience.'}
          </p>
        </StudioCard>
      ) : null}

      {readOnly ? null : (
        <StudioCard
          title="Pitch kit"
          collapsible
          defaultOpen={false}
          summary="Headline, intro, pitch"
        >
          <p className="resume-panel__hint">
            Ready to paste into LinkedIn, an application form, or the first minute of a call.
          </p>
          <PitchBlock label="Headline" text={pitch.headline} />
          <PitchBlock label="One-line intro" text={pitch.intro} />
          <PitchBlock label="30-second pitch" text={pitch.pitch} />
        </StudioCard>
      )}
    </section>
  );
}

/** Strength, Polish, Readability and Length as four rings. */
export function CoachScores({
  mapping,
  pages,
  pageTarget,
}: {
  mapping: ResumeMapping;
  /**
   * The live page's measured length. When given, Length reads it (as the
   * status bar and Design do) instead of the text-only estimate, so the
   * studio never shows two different page counts.
   */
  pages?: number | undefined;
  pageTarget?: number | undefined;
}) {
  const deferred = useDeferredValue(mapping);
  const report: CoachReport = useMemo(() => coachResume(deferred), [deferred]);
  const strength = useMemo(() => scoreResume(deferred), [deferred]);
  const estimate = useMemo(() => estimateResumePages(deferred), [deferred]);
  const measured = pages && pages > 0 ? pages : null;
  const target = pageTarget && pageTarget > 0 ? pageTarget : null;
  const polishTone = report.polish >= 80 ? 'good' : report.polish >= 55 ? 'warn' : 'bad';
  return (
    <div className="resume-coach__kpis">
      <Kpi
        label="Strength"
        value={`${strength.overallScore}/100`}
        ring={{ value: strength.overallScore, tone: scoreTone(strength.overallScore) }}
      />
      <Kpi
        label="Polish"
        value={`${report.polish}/100`}
        ring={{ value: report.polish, tone: polishTone }}
      />
      <Kpi
        label="Readability"
        value={report.readability ? `${report.readability.label}` : '—'}
        {...(report.readability
          ? {
              ring: {
                value: report.readability.score,
                tone:
                  report.readability.score >= 30
                    ? 'good'
                    : report.readability.score >= 15
                      ? 'warn'
                      : 'bad',
              },
            }
          : {})}
      />
      {measured && target ? (
        <Kpi
          label="Length"
          value={`${measured.toFixed(1)} of ${target} ${target === 1 ? 'page' : 'pages'}`}
          ring={{
            value: Math.round(Math.min(1, measured / target) * 100),
            text: measured.toFixed(1),
            tone: measured <= target + 0.02 ? 'good' : measured <= target + 0.5 ? 'warn' : 'bad',
          }}
        />
      ) : (
        <Kpi
          label="Length"
          value={`${estimate.estimatedPageCount} page${estimate.estimatedPageCount === 1 ? '' : 's'}`}
          ring={{
            value: Math.round(Math.min(1, estimate.pageUtilization) * 100),
            text: `${estimate.estimatedPageCount}p`,
            tone:
              estimate.overflowRisk === 'high'
                ? 'bad'
                : estimate.overflowRisk === 'medium'
                  ? 'warn'
                  : 'good',
          }}
        />
      )}
    </div>
  );
}
