import { useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Plus,
} from 'lucide-react';
import type { TechSkillDef } from '@/lib/utils/encyclopediaCatalog';
import { useToast } from '@linearbits/shared/ui/toast';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import { encyclopediaHref } from '@jobs/shell/jobs/detail/TechSkillHover';
import type { EncyclopediaCatalog } from './encyclopediaLoader';

type DetailTab = 'vocab' | 'compare' | 'playbooks';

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
  const comparisons = useMemo(
    () => catalog.comparisons.filter((c) => c.skillIds.includes(skill.id)),
    [catalog.comparisons, skill.id],
  );
  const stacks = useMemo(
    () => catalog.stacks.filter((s) => s.skillIds.includes(skill.id)).slice(0, 3),
    [catalog.stacks, skill.id],
  );
  const copyTerm = (term: string) => {
    if (!navigator.clipboard?.writeText) return;
    void navigator.clipboard
      .writeText(term)
      .then(() => toast(`Copied “${term}”.`, 'good'))
      .catch(() => toast('Could not copy to clipboard.', 'bad'));
  };

  return (
    <div className="space-y-2.5 text-[length:var(--fs-xs)]">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="text-[length:var(--fs-2xs)] font-medium text-ink3 hover:text-ink"
        >
          ← All entries
        </button>
        <div className="flex items-center gap-1.5">
          {!readOnly && !inResume && onAddSkill ? (
            <button
              type="button"
              onClick={() => onAddSkill(skill.lexiconName ?? skill.name)}
              className="jobs-btn-hue rstudio-mini"
            >
              <Plus className="h-3 w-3" aria-hidden />
              Add skill
            </button>
          ) : inResume ? (
            <span className="inline-flex items-center gap-1 rounded bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[10px] font-semibold text-good">
              <Check className="h-2.5 w-2.5" aria-hidden />
              On CV
            </span>
          ) : null}
          <LearnLink href={encyclopediaHref(skill.id)} className="jobs-btn-soft rstudio-mini">
            Full guide
            <ArrowUpRight className="h-3 w-3" aria-hidden />
          </LearnLink>
        </div>
      </div>

      <div className="rounded-lg border border-edge bg-panel p-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[length:var(--fs-sm)] font-semibold text-ink">{skill.name}</h3>
          <span className="rounded bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[10px] font-medium text-ink2">
            {skill.kind}
          </span>
        </div>
        <p className="mt-1 text-[length:var(--fs-2xs)] leading-4 text-ink2">{skill.summary}</p>
        {skill.scaleProfile ? (
          <div className="mt-2 flex flex-wrap gap-1 text-[10px] text-ink3">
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
        <button type="button" aria-pressed={tab === 'vocab'} onClick={() => setTab('vocab')}>
          Vocabulary
        </button>
        <button type="button" aria-pressed={tab === 'compare'} onClick={() => setTab('compare')}>
          Compare ({comparisons.length})
        </button>
        <button
          type="button"
          aria-pressed={tab === 'playbooks'}
          onClick={() => setTab('playbooks')}
        >
          Playbooks
        </button>
      </div>

      {tab === 'vocab' ? (
        <div className="space-y-2">
          {skill.cheatSheet && skill.cheatSheet.length > 0 ? (
            <div className="space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-ink3">
                Resume Vocabulary · click to copy
              </p>
              {skill.cheatSheet.slice(0, 6).map((cs) => (
                <button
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
                  <Copy className="mt-0.5 h-3 w-3 shrink-0 text-ink3" aria-hidden />
                </button>
              ))}
            </div>
          ) : null}
          {skill.whenToUse && skill.whenToUse.length > 0 ? (
            <div className="space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-ink3">
                High-signal proof angles
              </p>
              <ul className="space-y-1 text-[11px] leading-4 text-ink2">
                {skill.whenToUse.slice(0, 3).map((item) => (
                  <li key={item} className="flex items-start gap-1.5">
                    <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-good" aria-hidden />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {skill.related && skill.related.length > 0 ? (
            <div className="space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-ink3">
                Ecosystem graph
              </p>
              <div className="flex flex-wrap gap-1">
                {skill.related.slice(0, 8).map((rel) => {
                  const target = catalog.byId.get(rel.toId);
                  if (!target) return null;
                  return (
                    <button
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
              <p className="text-[10px] font-semibold uppercase tracking-wide text-ink3">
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
          {skill.incidentPlaybooks && skill.incidentPlaybooks.length > 0 ? (
            skill.incidentPlaybooks.slice(0, 2).map((pb) => (
              <div key={pb.symptom} className="rounded-lg border border-edge bg-panel p-2">
                <p className="font-semibold text-ink">{pb.symptom}</p>
                <p className="mt-0.5 text-[11px] text-ink3">Cause: {pb.rootCause}</p>
                <p className="mt-0.5 text-[11px] text-good">Fix: {pb.mitigation}</p>
              </div>
            ))
          ) : null}
          {skill.pitfalls && skill.pitfalls.length > 0 ? (
            skill.pitfalls.slice(0, 3).map((pf) => (
              <div
                key={pf.title}
                className="border-l-2 border-[color-mix(in_oklab,var(--warn)_60%,transparent)] pl-2 text-[11px]"
              >
                <p className="font-semibold text-ink">{pf.title}</p>
                {pf.detail ? <p className="text-ink2">{pf.detail}</p> : null}
              </div>
            ))
          ) : null}
          {skill.courseLinks && skill.courseLinks.length > 0 ? (
            <div className="space-y-1 pt-1">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-ink3">
                Related LinearBits courses
              </p>
              {skill.courseLinks.slice(0, 3).map((cl) => (
                <LearnLink
                  key={cl.path}
                  href={cl.path}
                  className="flex items-center justify-between gap-2 rounded-md border border-edge bg-panel px-2 py-1 text-[11px] font-medium text-ink hover:bg-[var(--jobs-muted-fill)]"
                >
                  <span className="truncate">{cl.title}</span>
                  <ArrowRight className="h-3 w-3 shrink-0 text-ink3" aria-hidden />
                </LearnLink>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
