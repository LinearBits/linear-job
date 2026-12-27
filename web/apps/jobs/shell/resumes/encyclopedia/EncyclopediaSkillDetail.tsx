import { useMemo, useState } from 'react';
import {
  AlertTriangleIcon,
  ArrowUpRightIcon,
  CheckIcon,
  CheckCircle2Icon,
  CopyIcon,
  MessageSquareTextIcon,
  PlusIcon,
} from 'lucide-react';
import { navigateToAppUrl, pagePath } from '@/lib/navigation/appRoute';
import type { TechSkillDef } from '@/lib/utils/encyclopediaCatalog';
import { useToast } from '@linearbits/shared/ui/toast';
import type { EncyclopediaCatalog } from './encyclopediaLoader';

type DetailTab = 'vocab' | 'signals' | 'questions' | 'compare' | 'playbooks';

function openEncyclopediaRoute(event: React.MouseEvent<HTMLAnchorElement>, href: string) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  event.preventDefault();
  navigateToAppUrl(href);
}

export function EncyclopediaSkillDetail({
  skill,
  catalog,
  inResume,
  readOnly,
  onBack,
  onAddSkill,
  onSelectSkill,
}: {
  skill: TechSkillDef;
  catalog: EncyclopediaCatalog;
  inResume: boolean;
  readOnly: boolean;
  onBack: () => void;
  onAddSkill?: ((name: string) => void) | undefined;
  onSelectSkill: (id: string) => void;
}) {
  const { push: toast } = useToast();
  const [tab, setTab] = useState<DetailTab>('vocab');
  const [openQ, setOpenQ] = useState<string | null>(null);
  const [deepQ, setDeepQ] = useState<Record<string, boolean>>({});
  const comparisons = useMemo(
    () => catalog.comparisons.filter((c) => c.skillIds.includes(skill.id)),
    [catalog.comparisons, skill.id],
  );
  const stacks = useMemo(
    () => catalog.stacks.filter((s) => s.skillIds.includes(skill.id)).slice(0, 3),
    [catalog.stacks, skill.id],
  );
  const signals = skill.resumeSignals;
  const questions = skill.interviewQuestions ?? [];
  const techHref = `${pagePath('tech')}/${encodeURIComponent(skill.id)}`;
  const practiceHref = `${techHref}?tab=theory`;
  const copyTerm = (term: string) => {
    if (!navigator.clipboard?.writeText) {
      toast('Could not copy to clipboard.', 'bad');
      return;
    }
    void navigator.clipboard
      .writeText(term)
      .then(() => toast(`Copied “${term}”.`, 'good'))
      .catch(() => toast('Could not copy to clipboard.', 'bad'));
  };

  return (
    <div className="space-y-2.5 text-[length:var(--fs-xs)]">
      <div className="flex items-center justify-between gap-2">
        <button
          tabIndex={0}
          type="button"
          onClick={onBack}
          className="text-[length:var(--fs-2xs)] font-medium text-ink3 hover:text-ink"
        >
          ← All entries
        </button>
        <div className="flex items-center gap-1.5">
          {!readOnly && !inResume && onAddSkill ? (
            <button
              tabIndex={0}
              type="button"
              onClick={() => onAddSkill(skill.lexiconName ?? skill.name)}
              className="jobs-btn-hue rstudio-mini"
            >
              <PlusIcon className="h-3 w-3" aria-hidden />
              Add skill
            </button>
          ) : inResume ? (
            <span className="inline-flex items-center gap-1 rounded bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[11px] font-semibold text-good">
              <CheckIcon className="h-2.5 w-2.5" aria-hidden />
              On CV
            </span>
          ) : null}
        </div>
      </div>

      <div className="rounded-lg border border-edge bg-panel p-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[length:var(--fs-sm)] font-semibold text-ink">{skill.name}</h3>
          <span className="rounded bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[11px] font-medium text-ink2">
            {skill.kind}
          </span>
        </div>
        <p className="mt-1 text-[length:var(--fs-2xs)] leading-4 text-ink2">{skill.summary}</p>
        {skill.scaleProfile ? (
          <div className="mt-2 flex flex-wrap gap-1 text-[11px] text-ink3">
            <span className="rounded border border-edge px-1.5 py-0.5">
              Latency: {skill.scaleProfile.latencyTier}
            </span>
            <span className="rounded border border-edge px-1.5 py-0.5">
              Ops: {skill.scaleProfile.opsComplexity}
            </span>
            <span className="rounded border border-edge px-1.5 py-0.5">
              {skill.scaleProfile.maturity}
            </span>
          </div>
        ) : null}
      </div>

      <div className="rstudio-enc-filters" role="group" aria-label="Entry sections">
        <button
          tabIndex={0}
          type="button"
          aria-pressed={tab === 'vocab'}
          onClick={() => setTab('vocab')}
        >
          Vocabulary
        </button>
        {signals ? (
          <button
            tabIndex={0}
            type="button"
            aria-pressed={tab === 'signals'}
            onClick={() => setTab('signals')}
          >
            Resume Signals
          </button>
        ) : null}
        {questions.length > 0 ? (
          <button
            tabIndex={0}
            type="button"
            aria-pressed={tab === 'questions'}
            onClick={() => setTab('questions')}
          >
            Interview Qs ({questions.length})
          </button>
        ) : null}
        <button
          tabIndex={0}
          type="button"
          aria-pressed={tab === 'compare'}
          onClick={() => setTab('compare')}
        >
          Compare ({comparisons.length})
        </button>
        <button
          tabIndex={0}
          type="button"
          aria-pressed={tab === 'playbooks'}
          onClick={() => setTab('playbooks')}
        >
          Playbooks
        </button>
      </div>

      {tab === 'signals' && signals ? (
        <div className="space-y-2">
          {signals.typicalRoles.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {signals.typicalRoles.map((role) => (
                <span
                  key={role}
                  className="rounded border border-edge bg-panel px-1.5 py-0.5 text-[11px] text-ink2"
                >
                  {role}
                </span>
              ))}
            </div>
          ) : null}

          {signals.expertiseLevels.length > 0 ? (
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink3">
                Expertise signals by level
              </p>
              {signals.expertiseLevels.map((tier) => (
                <div
                  key={tier.level}
                  className="rounded-md border border-edge bg-panel px-2 py-1.5"
                >
                  <p className="text-[11px] font-semibold capitalize text-ink">{tier.level}</p>
                  <ul className="mt-0.5 space-y-0.5 text-[11px] leading-4 text-ink2">
                    {tier.signals.map((s) => (
                      <li key={s}>• {s}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : null}

          {signals.strongBulletPatterns.length > 0 ? (
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink3">
                Strong bullet patterns · click to copy
              </p>
              {signals.strongBulletPatterns.map((pat) => (
                <button
                  tabIndex={0}
                  key={pat}
                  type="button"
                  onClick={() => copyTerm(pat)}
                  className="flex w-full items-start gap-2 rounded-md border border-edge bg-panel px-2 py-1.5 text-left text-[11px] leading-4 text-ink2 transition hover:bg-[var(--jobs-muted-fill)]"
                >
                  <span className="min-w-0 flex-1">{pat}</span>
                  <CopyIcon className="mt-0.5 h-3 w-3 shrink-0 text-ink3" aria-hidden />
                </button>
              ))}
            </div>
          ) : null}

          {signals.weakBulletFlags.length > 0 ? (
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink3">
                Weak bullet flags
              </p>
              <ul className="space-y-1 text-[11px] leading-4 text-ink2">
                {signals.weakBulletFlags.map((flag) => (
                  <li key={flag} className="flex items-start gap-1.5">
                    <AlertTriangleIcon className="mt-0.5 h-3 w-3 shrink-0 text-warn" aria-hidden />
                    <span>{flag}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {signals.verificationHints.length > 0 ? (
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink3">
                Interviewer verification checks
              </p>
              <ul className="space-y-0.5 text-[11px] leading-4 text-ink2">
                {signals.verificationHints.map((hint) => (
                  <li key={hint}>• {hint}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {signals.atsAliases.length > 0 ? (
            <p className="text-[11px] text-ink3">
              <strong className="text-ink2">ATS aliases:</strong> {signals.atsAliases.join(', ')}
            </p>
          ) : null}
        </div>
      ) : null}

      {tab === 'questions' && questions.length > 0 ? (
        <div className="space-y-1.5">
          {questions.map((q) => {
            const expanded = openQ === q.id;
            const showDeep = Boolean(deepQ[q.id]);
            return (
              <div key={q.id} className="rounded-lg border border-edge bg-panel p-2">
                <div className="flex flex-wrap items-center gap-1 text-[10.5px] font-semibold text-ink3">
                  <span className="capitalize">{q.kind}</span>
                  <span aria-hidden>·</span>
                  <span className="capitalize">{q.difficulty}</span>
                  {q.source === 'curated' ? (
                    <span className="rounded bg-[var(--jobs-muted-fill)] px-1 py-0.5 text-accent">
                      Curated
                    </span>
                  ) : null}
                </div>
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => setOpenQ((cur) => (cur === q.id ? null : q.id))}
                  className="mt-1 flex w-full items-start justify-between gap-2 text-left text-[11px] font-semibold leading-4 text-ink hover:underline"
                >
                  <span>{q.question}</span>
                  <MessageSquareTextIcon
                    className="mt-0.5 h-3 w-3 shrink-0 text-ink3"
                    aria-hidden
                  />
                </button>
                {expanded ? (
                  <div className="mt-1.5 space-y-1.5 border-t border-edge/60 pt-1.5 text-[11px] leading-4 text-ink2">
                    <div className="flex items-center gap-1">
                      <button
                        tabIndex={0}
                        type="button"
                        onClick={() => setDeepQ((d) => ({ ...d, [q.id]: false }))}
                        className={`rounded px-1.5 py-0.5 text-[10.5px] font-semibold ${!showDeep ? 'bg-[var(--jobs-muted-fill)] text-ink' : 'text-ink3'}`}
                      >
                        30s TL;DR
                      </button>
                      <button
                        tabIndex={0}
                        type="button"
                        onClick={() => setDeepQ((d) => ({ ...d, [q.id]: true }))}
                        className={`rounded px-1.5 py-0.5 text-[10.5px] font-semibold ${showDeep ? 'bg-[var(--jobs-muted-fill)] text-ink' : 'text-ink3'}`}
                      >
                        Deep dive
                      </button>
                    </div>
                    <p>{showDeep ? q.deepAnswer : q.conciseAnswer}</p>
                    {q.redFlags.length > 0 ? (
                      <div className="border-l-2 border-[color-mix(in_oklab,var(--warn)_60%,transparent)] pl-2 text-[10.5px] text-ink3">
                        <strong className="text-ink2">Red flags:</strong> {q.redFlags.join(' · ')}
                      </div>
                    ) : null}
                    {q.followUps.length > 0 ? (
                      <p className="text-[10.5px] text-ink3">
                        <strong className="text-ink2">Follow-ups:</strong> {q.followUps.join(' · ')}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {tab === 'vocab' ? (
        <div className="space-y-2">
          {skill.cheatSheet && skill.cheatSheet.length > 0 ? (
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink3">
                Resume Vocabulary · click to copy
              </p>
              {skill.cheatSheet.slice(0, 6).map((cs) => (
                <button
                  tabIndex={0}
                  key={cs.term}
                  type="button"
                  onClick={() => copyTerm(cs.term)}
                  className="flex w-full items-start gap-2 rounded-md border border-edge bg-panel px-2 py-1.5 text-left transition hover:bg-[var(--jobs-muted-fill)]"
                >
                  <span className="min-w-0 flex-1">
                    <code className="font-mono text-[11px] font-semibold text-ink">{cs.term}</code>
                    <span className="mt-0.5 block text-[11px] leading-4 text-ink2">
                      {cs.meaning}
                    </span>
                  </span>
                  <CopyIcon className="mt-0.5 h-3 w-3 shrink-0 text-ink3" aria-hidden />
                </button>
              ))}
            </div>
          ) : null}
          {skill.whenToUse && skill.whenToUse.length > 0 ? (
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink3">
                High-signal proof angles
              </p>
              <ul className="space-y-1 text-[11px] leading-4 text-ink2">
                {skill.whenToUse.slice(0, 3).map((item) => (
                  <li key={item} className="flex items-start gap-1.5">
                    <CheckCircle2Icon className="mt-0.5 h-3 w-3 shrink-0 text-good" aria-hidden />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {skill.related && skill.related.length > 0 ? (
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink3">
                Ecosystem graph
              </p>
              <div className="flex flex-wrap gap-1">
                {skill.related.slice(0, 8).map((rel) => {
                  const target = catalog.byId.get(rel.toId);
                  if (!target) return null;
                  return (
                    <button
                      tabIndex={0}
                      key={`${rel.kind}-${rel.toId}`}
                      type="button"
                      onClick={() => onSelectSkill(rel.toId)}
                      className="rounded border border-edge bg-panel px-1.5 py-0.5 text-[11px] text-ink2 hover:text-ink"
                      title={`${rel.kind.replace('_', ' ')} · click to inspect`}
                    >
                      {target.name}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === 'compare' ? (
        <div className="space-y-2">
          {comparisons.length === 0 ? (
            <p className="text-[11px] text-ink3">
              No head-to-head comparison entries for {skill.name} yet.
            </p>
          ) : (
            comparisons.slice(0, 3).map((comp) => (
              <div key={comp.id} className="rounded-lg border border-edge bg-panel p-2">
                <p className="font-semibold text-ink">{comp.title}</p>
                <p className="mt-0.5 text-[11px] leading-4 text-ink2">{comp.summary}</p>
                {comp.winnersByConstraint.slice(0, 2).map((w) => (
                  <p key={w.constraint} className="mt-1 text-[11px] text-ink3">
                    <strong className="text-ink2">{w.constraint}:</strong> {w.rationale}
                  </p>
                ))}
              </div>
            ))
          )}
          {stacks.length > 0 ? (
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink3">
                Reference stacks using {skill.name}
              </p>
              {stacks.map((st) => (
                <div key={st.id} className="rounded-md border border-edge bg-panel px-2 py-1.5">
                  <p className="font-medium text-ink">{st.title}</p>
                  <p className="text-[11px] text-ink3">{st.tagline}</p>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === 'playbooks' ? (
        <div className="space-y-2">
          {skill.incidentPlaybooks && skill.incidentPlaybooks.length > 0
            ? skill.incidentPlaybooks
                .filter((pb) => pb.rootCause && pb.mitigation)
                .slice(0, 2)
                .map((pb) => (
                  <div key={pb.symptom} className="rounded-lg border border-edge bg-panel p-2">
                    <p className="font-semibold text-ink">{pb.symptom}</p>
                    <p className="mt-0.5 text-[11px] text-ink3">Cause: {pb.rootCause}</p>
                    <p className="mt-0.5 text-[11px] text-good">Fix: {pb.mitigation}</p>
                  </div>
                ))
            : null}
          {skill.pitfalls && skill.pitfalls.length > 0
            ? skill.pitfalls.slice(0, 3).map((pf) => (
                <div
                  key={pf.title}
                  className="border-l-2 border-[color-mix(in_oklab,var(--warn)_60%,transparent)] pl-2 text-[11px]"
                >
                  <p className="font-semibold text-ink">{pf.title}</p>
                  {pf.detail ? <p className="text-ink2">{pf.detail}</p> : null}
                </div>
              ))
            : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 border-t border-edge pt-2 text-[11px]">
        <a
          href={techHref}
          onClick={(e) => openEncyclopediaRoute(e, techHref)}
          className="inline-flex items-center gap-1 font-medium text-ink2 hover:text-ink hover:underline"
        >
          Open in Encyclopedia
          <ArrowUpRightIcon className="h-3 w-3" aria-hidden />
        </a>
        <a
          href={practiceHref}
          onClick={(e) => openEncyclopediaRoute(e, practiceHref)}
          className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
        >
          Practice Qs
          <ArrowUpRightIcon className="h-3 w-3" aria-hidden />
        </a>
      </div>
    </div>
  );
}
