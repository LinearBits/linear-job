import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangleIcon,
  BookOpenIcon,
  LayersIcon,
  SearchIcon,
  SparklesIcon,
  WrenchIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useToast } from '@linearbits/shared/ui/toast';
import type { ResumeMapping } from '../data/resumesApi';
import type { TargetKeyword } from '../studio/targetJob';
import { useSkillVocabulary } from '@jobs/shell/jobs/detail/TechSkillHover';
import { StudioCard } from '../workspace/ResumeStudioPanels';
import {
  auditResumeWithEncyclopedia,
  canonicalizeSkillsWithEncyclopedia,
  type ResumeEncyclopediaAudit,
} from './encyclopediaEngine';
import { useEncyclopediaCatalog } from './encyclopediaLoader';
import { EncyclopediaSkillDetail } from './EncyclopediaSkillDetail';

type FilterMode = 'resume' | 'gaps' | 'all';

/**
 * Dedicated Encyclopedia Studio dock panel: searchable 160-skill Tech
 * Encyclopedia tightly integrated with the résumé's skills, bullets, proof
 * depth, canonicalization, transferable JD matches, and reference stacks.
 */
export function EncyclopediaPanel({
  mapping,
  readOnly,
  missingTargetKeywords = [],
  onAddSkills,
  onChangeMapping,
  onJump,
  initialSkillId = null,
}: {
  mapping: ResumeMapping;
  readOnly: boolean;
  missingTargetKeywords?: readonly TargetKeyword[];
  onAddSkills?: ((names: string[]) => void) | undefined;
  onChangeMapping?: ((next: ResumeMapping) => void) | undefined;
  onJump?: ((fieldPath: string) => void) | undefined;
  initialSkillId?: string | null | undefined;
}) {
  const { push: toast } = useToast();
  useSkillVocabulary();
  const { catalog, ready } = useEncyclopediaCatalog(true);
  const deferredMapping = useDeferredValue(mapping);
  const [filter, setFilter] = useState<FilterMode>('resume');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(initialSkillId);

  useEffect(() => {
    if (initialSkillId) setSelectedId(initialSkillId);
  }, [initialSkillId]);

  const audit: ResumeEncyclopediaAudit = useMemo(
    () => auditResumeWithEncyclopedia(deferredMapping, catalog, missingTargetKeywords),
    [catalog, deferredMapping, missingTargetKeywords],
  );

  const selectedSkill = selectedId ? (catalog.byId.get(selectedId) ?? null) : null;

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base =
      filter === 'resume'
        ? catalog.skills.filter((s) => audit.detectedSkillIds.has(s.id))
        : filter === 'gaps'
          ? catalog.skills.filter((s) =>
              missingTargetKeywords.some(
                (kw) =>
                  s.id === kw.key ||
                  s.name.toLowerCase() === kw.label.toLowerCase() ||
                  (s.aliases ?? []).some((a: string) => a.toLowerCase() === kw.label.toLowerCase()),
              ),
            )
          : catalog.skills;

    if (!q) return base.slice(0, 48);
    return base
      .filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.id.includes(q) ||
          s.summary.toLowerCase().includes(q) ||
          (s.aliases ?? []).some((a: string) => a.toLowerCase().includes(q)),
      )
      .slice(0, 48);
  }, [audit.detectedSkillIds, catalog.skills, filter, missingTargetKeywords, query]);

  const handleCanonicalize = () => {
    if (readOnly || !onChangeMapping) return;
    const { mapping: next, changedCount } = canonicalizeSkillsWithEncyclopedia(mapping, catalog);
    if (changedCount === 0) {
      toast('All skills already use canonical Encyclopedia names and categories.', 'info');
      return;
    }
    onChangeMapping(next);
    toast(
      `Standardized ${changedCount} ${changedCount === 1 ? 'skill' : 'skills'} with Tech Encyclopedia.`,
      'good',
    );
  };

  if (!ready) {
    return (
      <div className="resume-studio-panel text-[length:var(--fs-xs)] text-ink3">
        Loading Tech Encyclopedia entries…
      </div>
    );
  }

  if (catalog.skills.length === 0) {
    return (
      <div className="resume-studio-panel text-[length:var(--fs-xs)] text-ink3">
        Tech Encyclopedia catalog is temporarily unavailable.
      </div>
    );
  }

  if (selectedSkill) {
    return (
      <div className="resume-studio-panel">
        <EncyclopediaSkillDetail
          skill={selectedSkill}
          catalog={catalog}
          inResume={audit.detectedSkillIds.has(selectedSkill.id)}
          readOnly={readOnly}
          onBack={() => setSelectedId(null)}
          onAddSkill={onAddSkills ? (name) => onAddSkills([name]) : undefined}
          onSelectSkill={setSelectedId}
        />
      </div>
    );
  }

  return (
    <div className="resume-studio-panel space-y-2.5">
      <StudioCard
        title="Skill proof audit"
        aside={
          <span
            className={cn(
              'text-[11px] font-semibold tabular-nums',
              audit.bulletProofPercent >= 75 ? 'text-good' : 'text-warn',
            )}
          >
            {audit.bulletProofPercent}% backed
          </span>
        }
      >
        <div className="grid grid-cols-3 gap-1.5 text-center text-[11px]">
          <div className="rounded-md border border-edge bg-panel px-1.5 py-1">
            <strong className="block tabular-nums text-ink">{audit.backedSkills.length}</strong>
            <span className="text-[11px] text-ink3">Backed</span>
          </div>
          <div className="rounded-md border border-edge bg-panel px-1.5 py-1">
            <strong className="block tabular-nums text-warn">{audit.unbackedSkills.length}</strong>
            <span className="text-[11px] text-ink3">Unbacked</span>
          </div>
          <div className="rounded-md border border-edge bg-panel px-1.5 py-1">
            <strong className="block tabular-nums text-accent">
              {audit.implicitSkills.length}
            </strong>
            <span className="text-[11px] text-ink3">In bullets</span>
          </div>
        </div>

        {!readOnly && audit.aliasNormalizations.length > 0 && onChangeMapping ? (
          <button
            tabIndex={0}
            type="button"
            onClick={handleCanonicalize}
            className="jobs-btn-soft rstudio-mini mt-1.5 w-full justify-center"
          >
            <WrenchIcon className="h-3 w-3" aria-hidden />
            Canonicalize {audit.aliasNormalizations.length} skill{' '}
            {audit.aliasNormalizations.length === 1 ? 'name/group' : 'names/groups'}
          </button>
        ) : null}

        {audit.implicitSkills.length > 0 ? (
          <div className="mt-2 space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-ink3">
              Mentioned in bullets · missing from Skills
            </p>
            <div className="flex flex-wrap gap-1">
              {audit.implicitSkills.slice(0, 8).map((item) => (
                <span
                  key={item.entry.id}
                  className="inline-flex items-center gap-1 rounded border border-edge bg-panel px-1.5 py-0.5 text-[11px]"
                >
                  <button
                    tabIndex={0}
                    type="button"
                    onClick={() => setSelectedId(item.entry.id)}
                    className="font-medium text-ink hover:underline"
                  >
                    {item.entry.lexiconName ?? item.entry.name}
                  </button>
                  {!readOnly && onAddSkills ? (
                    <button
                      tabIndex={0}
                      type="button"
                      onClick={() => onAddSkills([item.entry.lexiconName ?? item.entry.name])}
                      aria-label={`Add ${item.entry.name} to Skills`}
                      className="text-accent hover:underline"
                    >
                      +
                    </button>
                  ) : null}
                </span>
              ))}
            </div>
          </div>
        ) : null}

        {audit.unbackedSkills.length > 0 ? (
          <div className="mt-2 space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-ink3">
              Listed with zero bullet evidence
            </p>
            <div className="flex flex-wrap gap-1">
              {audit.unbackedSkills.slice(0, 8).map((sk) => (
                <button
                  tabIndex={0}
                  key={sk.id}
                  type="button"
                  onClick={() => setSelectedId(sk.id)}
                  className="inline-flex items-center gap-1 rounded border border-[color-mix(in_oklab,var(--warn)_40%,var(--border))] bg-panel px-1.5 py-0.5 text-[11px] text-ink2 hover:text-ink"
                  title="Listed in Skills only — open Encyclopedia vocabulary to write concrete bullet proof"
                >
                  <AlertTriangleIcon className="h-2.5 w-2.5 text-warn" aria-hidden />
                  {sk.name}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </StudioCard>

      {audit.transferableMatches.length > 0 ? (
        <StudioCard
          title="Transferable JD matches"
          aside={
            <span className="resume-studio-card__count">{audit.transferableMatches.length}</span>
          }
        >
          <ul className="space-y-1.5 text-[11px]">
            {audit.transferableMatches.slice(0, 5).map((m) => (
              <li key={m.missingEntry.id} className="rounded-md border border-edge bg-panel p-2">
                <div className="flex items-center justify-between gap-1">
                  <button
                    tabIndex={0}
                    type="button"
                    onClick={() => setSelectedId(m.missingEntry.id)}
                    className="font-semibold text-ink hover:underline"
                  >
                    {m.missingLabel}
                  </button>
                  <span className="text-[11px] text-good">via {m.viaEntry.name}</span>
                </div>
                <p className="mt-0.5 text-[11px] leading-4 text-ink3">{m.bridgeTip}</p>
              </li>
            ))}
          </ul>
        </StudioCard>
      ) : null}

      {audit.stackAlignments.length > 0 ? (
        <StudioCard
          title="Reference stacks"
          collapsible
          defaultOpen={false}
          summary={`${audit.stackAlignments[0]!.matchPercent}% top match`}
        >
          <div className="space-y-1.5 text-[11px]">
            {audit.stackAlignments.slice(0, 3).map((align) => (
              <div key={align.stack.id} className="rounded-md border border-edge bg-panel p-2">
                <div className="flex items-center justify-between gap-2">
                  <strong className="truncate text-ink">{align.stack.title}</strong>
                  <span className="shrink-0 font-semibold tabular-nums text-accent">
                    {align.matchPercent}%
                  </span>
                </div>
                {align.missingIds.length > 0 ? (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {align.missingIds.slice(0, 4).map((id) => {
                      const def = catalog.byId.get(id);
                      if (!def) return null;
                      return (
                        <button
                          tabIndex={0}
                          key={id}
                          type="button"
                          onClick={() => setSelectedId(id)}
                          className="rounded border border-edge px-1.5 py-0.5 text-[11px] text-ink3 hover:text-ink"
                        >
                          <LayersIcon className="mr-0.5 inline h-2.5 w-2.5" aria-hidden />
                          {def.name}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </StudioCard>
      ) : null}

      <StudioCard title={`Browse (${catalog.skills.length})`}>
        <label className="rstudio-picker__search mb-1.5">
          <SearchIcon className="h-3.5 w-3.5" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${catalog.skills.length} tech skills, terms…`}
            aria-label="Search Tech Encyclopedia"
          />
        </label>
        <div className="rstudio-enc-filters mb-2" role="group" aria-label="Encyclopedia filter">
          <button
            tabIndex={0}
            type="button"
            aria-pressed={filter === 'resume'}
            onClick={() => setFilter('resume')}
          >
            On CV ({audit.detectedSkillIds.size})
          </button>
          <button
            tabIndex={0}
            type="button"
            aria-pressed={filter === 'gaps'}
            onClick={() => setFilter('gaps')}
          >
            JD Gaps ({missingTargetKeywords.length})
          </button>
          <button
            tabIndex={0}
            type="button"
            aria-pressed={filter === 'all'}
            onClick={() => setFilter('all')}
          >
            All {catalog.skills.length}
          </button>
        </div>

        {filteredEntries.length === 0 ? (
          <p className="text-[11px] text-ink3">
            {filter === 'gaps'
              ? 'Set a target job in Tailor to inspect missing JD skills here.'
              : 'No matching Encyclopedia entries.'}
          </p>
        ) : (
          <ul className="space-y-1">
            {filteredEntries.map((skill) => {
              const backed = audit.backedSkills.find((s) => s.id === skill.id);
              const unbacked = audit.unbackedSkills.find((s) => s.id === skill.id);
              return (
                <li
                  key={skill.id}
                  className="flex items-center justify-between gap-1.5 rounded-md border border-edge bg-panel px-2 py-1"
                >
                  <button
                    tabIndex={0}
                    type="button"
                    onClick={() => setSelectedId(skill.id)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    <BookOpenIcon className="h-3 w-3 shrink-0 text-ink3" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <strong className="block truncate text-[11px] text-ink">{skill.name}</strong>
                      <span className="block truncate text-[11px] text-ink3">{skill.summary}</span>
                    </span>
                  </button>
                  {backed ? (
                    <button
                      tabIndex={0}
                      type="button"
                      onClick={() => backed.samplePath && onJump?.(backed.samplePath)}
                      className="shrink-0 rounded bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[11px] font-medium text-good"
                      title={`Backed by ${backed.bulletMentions} bullet mention(s)`}
                    >
                      {backed.bulletMentions}× proof
                    </button>
                  ) : unbacked ? (
                    <span className="shrink-0 text-[11px] font-medium text-warn">Unbacked</span>
                  ) : !readOnly && onAddSkills ? (
                    <button
                      tabIndex={0}
                      type="button"
                      onClick={() => onAddSkills([skill.lexiconName ?? skill.name])}
                      className="jobs-btn-soft rstudio-mini shrink-0"
                      aria-label={`Add ${skill.name} to Skills`}
                    >
                      <SparklesIcon className="h-2.5 w-2.5" aria-hidden />+
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </StudioCard>
    </div>
  );
}
