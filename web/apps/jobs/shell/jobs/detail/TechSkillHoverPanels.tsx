import type { MouseEvent } from 'react';
import { AlertTriangleIcon, CheckCircle2Icon } from 'lucide-react';
import { navigateToAppUrl } from '@/lib/navigation/appRoute';
import { interviewQuestionPath } from '@/lib/navigation/interviewQuestionRoute';
import type { TechSkillDef } from '@jobs/shell/jobs/data/skillSpans';

function openLearnRoute(event: MouseEvent<HTMLAnchorElement>, href: string) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  event.preventDefault();
  navigateToAppUrl(href);
}

export function TechSkillSignalsPanel({
  signals,
}: {
  signals: NonNullable<TechSkillDef['resumeSignals']>;
}) {
  return (
    <div className="space-y-2.5">
      {signals.typicalRoles.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {signals.typicalRoles.slice(0, 4).map((role) => (
            <span key={role} className="tech-skill-hover__cat-pill">
              {role}
            </span>
          ))}
        </div>
      ) : null}
      {signals.expertiseLevels.length > 0 ? (
        <div className="tech-skill-hover__section">
          <span className="tech-skill-hover__know-label">Seniority signals</span>
          <div className="space-y-1">
            {signals.expertiseLevels.slice(0, 3).map((tier) => (
              <div key={tier.level} className="text-[12px] leading-snug">
                <span className="font-semibold capitalize text-ink">{tier.level}: </span>
                <span className="text-ink2">{tier.signals.slice(0, 2).join('; ')}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {signals.strongBulletPatterns.length > 0 ? (
        <div className="tech-skill-hover__section">
          <span className="tech-skill-hover__know-label">Strong bullet patterns</span>
          <ul className="space-y-1 text-[12px] text-ink2">
            {signals.strongBulletPatterns.slice(0, 2).map((pat) => (
              <li key={pat} className="flex items-start gap-1.5">
                <CheckCircle2Icon className="mt-0.5 h-3 w-3 shrink-0 text-good" aria-hidden />
                <span>{pat}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {signals.weakBulletFlags.length > 0 ? (
        <div className="tech-skill-hover__section">
          <span className="tech-skill-hover__know-label">Weak bullet flags</span>
          <ul className="space-y-1 text-[12px] text-ink3">
            {signals.weakBulletFlags.slice(0, 2).map((flag) => (
              <li key={flag} className="flex items-start gap-1.5">
                <AlertTriangleIcon className="mt-0.5 h-3 w-3 shrink-0 text-warn" aria-hidden />
                <span>{flag}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function TechSkillInterviewPanel({
  skillId,
  interviewQuestions,
  interviewAngles,
  pitfalls,
}: {
  skillId?: string | undefined;
  interviewQuestions: NonNullable<TechSkillDef['interviewQuestions']>;
  interviewAngles: NonNullable<TechSkillDef['interviewAngles']>;
  pitfalls: NonNullable<TechSkillDef['pitfalls']>;
}) {
  return (
    <div className="space-y-2.5">
      {interviewQuestions.length > 0 ? (
        <div className="tech-skill-hover__section">
          <span className="tech-skill-hover__know-label">Top interview questions</span>
          <div className="space-y-1.5">
            {interviewQuestions.map((q) => (
              <div key={q.id} className="rounded-md bg-panel2/70 p-2 border border-edge/60">
                <div className="mb-0.5 flex flex-wrap items-center gap-1 text-[12px] font-semibold uppercase tracking-wide text-ink3">
                  <span>{q.difficulty}</span>
                  {q.source === 'curated' ? (
                    <span className="rounded bg-panel px-1 text-accent">Curated</span>
                  ) : null}
                </div>
                <div className="font-semibold text-ink text-[12px]">{q.question}</div>
                {skillId && (
                  <div className="flex gap-3 py-1 text-xs font-medium text-accent">
                    <a
                      className="hover:underline"
                      href={interviewQuestionPath(skillId, q.id)}
                      onClick={(e) => openLearnRoute(e, interviewQuestionPath(skillId, q.id))}
                    >
                      Practice
                    </a>
                    <a
                      className="hover:underline"
                      href={interviewQuestionPath(skillId, q.id) + '&interviewer=1'}
                      onClick={(e) =>
                        openLearnRoute(e, interviewQuestionPath(skillId, q.id) + '&interviewer=1')
                      }
                    >
                      Interviewer
                    </a>
                  </div>
                )}
                {q.conciseAnswer ? (
                  <div className="text-ink2 text-[12px] mt-0.5 line-clamp-2">{q.conciseAnswer}</div>
                ) : null}
                {q.redFlags[0] ? (
                  <div className="text-ink3 text-[12px] mt-0.5">
                    <span className="font-medium text-warn">Red flag:</span> {q.redFlags[0]}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : interviewAngles.length > 0 ? (
        <div className="tech-skill-hover__section">
          <span className="tech-skill-hover__know-label">Interview angles</span>
          <div className="space-y-1.5">
            {interviewAngles.map((ia) => (
              <div key={ia.prompt} className="rounded-md bg-panel2/70 p-2 border border-edge/60">
                <div className="font-semibold text-ink text-[12px]">{ia.prompt}</div>
                {ia.notes ? <div className="text-ink3 text-[12px] mt-0.5">{ia.notes}</div> : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {pitfalls.length > 0 ? (
        <div className="tech-skill-hover__section">
          <span className="tech-skill-hover__know-label">Common pitfalls</span>
          <div className="space-y-1.5">
            {pitfalls.map((pf) => (
              <div key={pf.title} className="flex items-start gap-1.5 text-[12px]">
                <AlertTriangleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" aria-hidden />
                <div>
                  <span className="font-semibold text-ink">{pf.title}</span>
                  {pf.detail ? <span className="text-ink3"> — {pf.detail}</span> : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
