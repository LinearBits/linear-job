import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ArrowRightIcon,
  BookOpenIcon,
  CalendarCheckIcon,
  CheckIcon,
  CopyIcon,
  GaugeIcon,
  InfoIcon,
  LayersIcon,
  RocketIcon,
} from 'lucide-react';
import type { ResumeMapping } from '../data/resumesApi';
import { CoachScores, ResumeCoachPanel } from '../coach/ResumeCoachPanel';
import { ResumeStrengthCard } from '../ResumeStrength';
import type { CoachFinding } from '../coach/resumeCoach';
import {
  auditResumeWithEncyclopedia,
  canonicalizeSkillsWithEncyclopedia,
} from '../encyclopedia/encyclopediaEngine';
import { useEncyclopediaCatalog } from '../encyclopedia/encyclopediaLoader';
import { StudioCard } from '../workspace/ResumeStudioPanels';
import {
  dateReport,
  findDuplicateBullets,
  groupSkills,
  METRIC_FRAMES,
  normalizeDates,
  quantifyBulletText,
  setBulletText,
  unquantifiedBullets,
  weakOpenings,
  type DateStyle,
  type MetricFrameId,
} from './resumeFixers';

const SCORES_HELP =
  'Strength is the score your library, Prepare and Learn share. Polish counts the coach findings below.';

/** Repeated-bullet pairs listed when asked; a long résumé can pair up hundreds. */
const DUPLICATES_SHOWN = 6;

const DATE_STYLES: readonly { id: DateStyle; label: string }[] = [
  { id: 'MMM YYYY', label: 'Mar 2024' },
  { id: 'MMMM YYYY', label: 'March 2024' },
  { id: 'MM/YYYY', label: '03/2024' },
];

/**
 * The Improve dock — every tool that makes the résumé better, in one place:
 * the strength score, AI polish (polish, ask, redesign), one-click fixers
 * (dates, skill groups, duplicate bullets, weak openings) and the coach's full
 * findings, each with its own AI fix.
 */
export function ReviewPanel({
  mapping,
  readOnly,
  setMapping,
  onJump,
  onAddSkills,
  onAiFixFinding,
  onToast,
  ai,
  pages,
  pageTarget,
  onOpenEncyclopedia,
}: {
  mapping: ResumeMapping;
  readOnly: boolean;
  setMapping: (mapping: ResumeMapping) => void;
  onJump: (fieldPath: string) => void;
  onAddSkills?: ((names: string[]) => void) | undefined;
  onAiFixFinding?: ((finding: CoachFinding) => void) | undefined;
  onToast: (message: string) => void;
  /** The AI tools, drawn in place between the score and the quick fixes. */
  ai?: ReactNode;
  /** The live page's measured length and the page target, for the Length score. */
  pages?: number | undefined;
  pageTarget?: number | undefined;
  onOpenEncyclopedia?: (() => void) | undefined;
}) {
  const deferred = useDeferredValue(mapping);
  const { catalog: encCatalog } = useEncyclopediaCatalog(true);
  const encAudit = useMemo(
    () => auditResumeWithEncyclopedia(deferred, encCatalog),
    [deferred, encCatalog],
  );
  const dates = useMemo(() => dateReport(deferred), [deferred]);
  const duplicates = useMemo(() => findDuplicateBullets(deferred), [deferred]);
  const openings = useMemo(() => weakOpenings(deferred), [deferred]);
  const ungrouped = useMemo(
    () =>
      (deferred.skills ?? []).filter((skill) => skill.name.trim() && !skill.category?.trim())
        .length,
    [deferred],
  );
  const unquantified = useMemo(() => unquantifiedBullets(deferred), [deferred]);
  const [selectedBulletPath, setSelectedBulletPath] = useState<string>('');
  const activeQuantBullet = useMemo(
    () => unquantified.find((b) => b.path === selectedBulletPath) ?? unquantified[0] ?? null,
    [selectedBulletPath, unquantified],
  );
  const [metricFrame, setMetricFrame] = useState<MetricFrameId>('percentage');
  const [metricValue, setMetricValue] = useState('');
  useEffect(() => {
    if (activeQuantBullet) {
      setMetricFrame(activeQuantBullet.suggestedFrame);
    }
  }, [activeQuantBullet]);
  const activeFrameSpec = useMemo(
    () => METRIC_FRAMES.find((f) => f.id === metricFrame) ?? METRIC_FRAMES[0]!,
    [metricFrame],
  );
  const quantifiedPreview = useMemo(
    () =>
      activeQuantBullet && metricValue.trim()
        ? quantifyBulletText(activeQuantBullet.text, metricFrame, metricValue)
        : '',
    [activeQuantBullet, metricFrame, metricValue],
  );
  const [showAllOpenings, setShowAllOpenings] = useState(false);
  const [showDuplicates, setShowDuplicates] = useState(false);
  // One per kind of fix on offer (a row each), not one per repeated pair or bullet.
  const fixCount =
    (dates.mixed ? 1 : 0) +
    (ungrouped >= 6 ? 1 : 0) +
    (duplicates.length > 0 ? 1 : 0) +
    (openings.length > 0 ? 1 : 0) +
    (encAudit.aliasNormalizations.length > 0 ? 1 : 0) +
    (encAudit.implicitSkills.length > 0 ? 1 : 0) +
    (encAudit.unbackedSkills.length > 0 ? 1 : 0);

  return (
    <div className="resume-studio-panel">
      <StudioCard
        title="Scores"
        aside={
          <span className="inline-flex cursor-help text-ink3 hover:text-ink2" title={SCORES_HELP}>
            <InfoIcon className="h-3.5 w-3.5" aria-hidden />
            <span className="sr-only">{SCORES_HELP}</span>
          </span>
        }
      >
        <CoachScores mapping={deferred} pages={pages} pageTarget={pageTarget} />
        <ResumeStrengthCard mapping={deferred} />
      </StudioCard>

      {ai ? (
        <StudioCard title="Polish with AI" collapsible summary="Reviews before applying">
          {ai}
        </StudioCard>
      ) : null}

      {!readOnly ? (
        <StudioCard
          title="Quick fixes"
          collapsible
          summary={fixCount === 0 ? 'All clear' : fixCount}
          aside={<span className="resume-studio-card__count">{fixCount}</span>}
        >
          {fixCount === 0 ? (
            <p className="resume-panel__hint">
              Dates agree, skills are grouped, no repeats, every bullet opens strong.
            </p>
          ) : null}

          {encAudit.aliasNormalizations.length > 0 ||
          encAudit.implicitSkills.length > 0 ||
          encAudit.unbackedSkills.length > 0 ? (
            <div className="rstudio-fix">
              <BookOpenIcon className="h-4 w-4" aria-hidden />
              <div className="min-w-0 flex-1">
                <strong>Encyclopedia skill check · {encAudit.bulletProofPercent}% backed</strong>
                <span>
                  {encAudit.unbackedSkills.length > 0
                    ? `${encAudit.unbackedSkills.length} listed skill(s) have no bullet proof.`
                    : 'Every listed tech skill is backed in bullets.'}{' '}
                  {encAudit.implicitSkills.length > 0
                    ? `${encAudit.implicitSkills.length} skill(s) found in bullets aren’t in Skills yet.`
                    : ''}
                </span>
                <div className="rstudio-fix__row">
                  {encAudit.aliasNormalizations.length > 0 ? (
                    <button
                      tabIndex={0}
                      type="button"
                      className="resume-focus-chip"
                      onClick={() => {
                        const { mapping: next, changedCount } = canonicalizeSkillsWithEncyclopedia(
                          mapping,
                          encCatalog,
                        );
                        if (changedCount > 0) {
                          setMapping(next);
                          onToast(
                            `Standardized ${changedCount} ${changedCount === 1 ? 'skill' : 'skills'} via Tech Encyclopedia.`,
                          );
                        }
                      }}
                    >
                      Canonicalize {encAudit.aliasNormalizations.length}{' '}
                      {encAudit.aliasNormalizations.length === 1 ? 'skill' : 'skills'}
                    </button>
                  ) : null}
                  {encAudit.implicitSkills.length > 0 && onAddSkills ? (
                    <button
                      tabIndex={0}
                      type="button"
                      className="resume-focus-chip"
                      onClick={() =>
                        onAddSkills(
                          encAudit.implicitSkills
                            .slice(0, 6)
                            .map((i) => i.entry.lexiconName ?? i.entry.name),
                        )
                      }
                    >
                      Add {Math.min(6, encAudit.implicitSkills.length)} bullet skills
                    </button>
                  ) : null}
                  {onOpenEncyclopedia ? (
                    <button
                      tabIndex={0}
                      type="button"
                      className="rstudio-link"
                      onClick={onOpenEncyclopedia}
                    >
                      Open Encyclopedia
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {dates.mixed ? (
            <div className="rstudio-fix">
              <CalendarCheckIcon className="h-4 w-4" aria-hidden />
              <div className="min-w-0 flex-1">
                <strong>Dates use {Object.keys(dates.counts).length} styles</strong>
                <span>Recruiters read mixed formats as carelessness. Pick one:</span>
                <div className="rstudio-fix__row">
                  {DATE_STYLES.map((style) => (
                    <button
                      tabIndex={0}
                      key={style.id}
                      type="button"
                      className="resume-focus-chip"
                      aria-pressed={dates.dominant === style.id}
                      onClick={() => {
                        const { mapping: next, changed } = normalizeDates(mapping, style.id);
                        setMapping(next);
                        onToast(
                          `${changed} ${changed === 1 ? 'date' : 'dates'} now read “${style.label}”.`,
                        );
                      }}
                    >
                      {style.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : null}

          {ungrouped >= 6 ? (
            <div className="rstudio-fix">
              <LayersIcon className="h-4 w-4" aria-hidden />
              <div className="min-w-0 flex-1">
                <strong>{ungrouped} skills in one flat list</strong>
                <span>
                  Group them into Languages, Frameworks, Cloud & DevOps, Data, Databases, Tools.
                </span>
              </div>
              <button
                tabIndex={0}
                type="button"
                className="jobs-btn-soft rstudio-mini"
                onClick={() => {
                  const { mapping: next, grouped } = groupSkills(mapping);
                  setMapping(next);
                  onToast(`Grouped ${grouped} skills.`);
                }}
              >
                Group
              </button>
            </div>
          ) : null}

          {duplicates.length > 0 ? (
            // Near-duplicates pair up fast on a long résumé: one row, the pairs on demand.
            <div className="rstudio-fix">
              <CopyIcon className="h-4 w-4" aria-hidden />
              <div className="min-w-0 flex-1">
                <strong>
                  {duplicates.length} repeated {duplicates.length === 1 ? 'bullet' : 'bullets'}
                </strong>
                <span>Vary the wording or cut the repeats.</span>
                {showDuplicates ? (
                  <ul className="rstudio-fix__list">
                    {duplicates.slice(0, DUPLICATES_SHOWN).map((pair) => (
                      <li key={`${pair.a.path}|${pair.b.path}`}>
                        <span className="truncate" title={pair.b.text}>
                          {Math.round(pair.similarity * 100)}% · “{pair.b.text}”
                        </span>
                        <span className="rstudio-fix__row">
                          <button
                            tabIndex={0}
                            type="button"
                            className="rstudio-link truncate"
                            onClick={() => onJump(pair.a.path)}
                          >
                            {pair.a.owner}
                          </button>
                          <button
                            tabIndex={0}
                            type="button"
                            className="rstudio-link truncate"
                            onClick={() => onJump(pair.b.path)}
                          >
                            {pair.b.owner}
                          </button>
                        </span>
                      </li>
                    ))}
                    {duplicates.length > DUPLICATES_SHOWN ? (
                      <li className="text-ink3">
                        {duplicates.length - DUPLICATES_SHOWN} more{' '}
                        {duplicates.length - DUPLICATES_SHOWN === 1 ? 'pair' : 'pairs'}
                      </li>
                    ) : null}
                  </ul>
                ) : null}
              </div>
              <button
                tabIndex={0}
                type="button"
                className="jobs-btn-soft rstudio-mini"
                aria-expanded={showDuplicates}
                onClick={() => setShowDuplicates((v) => !v)}
              >
                {showDuplicates ? 'Hide' : 'Review'}
              </button>
            </div>
          ) : null}

          {openings.length > 0 ? (
            <div className="rstudio-fix">
              <RocketIcon className="h-4 w-4" aria-hidden />
              <div className="min-w-0 flex-1">
                <strong>
                  {openings.length} weak {openings.length === 1 ? 'opening' : 'openings'}
                </strong>
                <span>Bullets that start with a soft verb.</span>
                {showAllOpenings ? (
                  <ul className="rstudio-fix__list">
                    {openings.map((upgrade) => (
                      <li key={upgrade.path} className="rstudio-fix__swap">
                        <span className="rstudio-fix__after min-w-0 flex-1">
                          <span className="shrink-0 text-ink3">“{upgrade.weak}”</span>
                          <ArrowRightIcon className="h-3 w-3 shrink-0" aria-hidden />
                          <span className="truncate" title={upgrade.after}>
                            {upgrade.after}
                          </span>
                        </span>
                        <button
                          tabIndex={0}
                          type="button"
                          className="rstudio-link shrink-0"
                          onClick={() =>
                            setMapping(setBulletText(mapping, upgrade.path, upgrade.after))
                          }
                          aria-label={`Use: ${upgrade.after}`}
                        >
                          Use
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <span className="rstudio-fix__row">
                  <button
                    tabIndex={0}
                    type="button"
                    className="rstudio-link"
                    aria-expanded={showAllOpenings}
                    onClick={() => setShowAllOpenings((v) => !v)}
                  >
                    {showAllOpenings ? 'Hide' : 'Review each'}
                  </button>
                </span>
              </div>
              <button
                tabIndex={0}
                type="button"
                className="jobs-btn-soft rstudio-mini"
                onClick={() => {
                  let next = mapping;
                  for (const upgrade of openings)
                    next = setBulletText(next, upgrade.path, upgrade.after);
                  setMapping(next);
                  onToast(
                    `Upgraded ${openings.length} ${openings.length === 1 ? 'opening' : 'openings'}.`,
                  );
                }}
              >
                {openings.length === 1 ? 'Upgrade' : 'Upgrade all'}
              </button>
            </div>
          ) : null}
        </StudioCard>
      ) : null}

      {!readOnly ? (
        <StudioCard
          title="Impact quantifier"
          collapsible
          defaultOpen={false}
          summary={
            unquantified.length === 0 ? 'All quantified' : `${unquantified.length} without metrics`
          }
          aside={
            <span className="resume-studio-card__count">
              {unquantified.length === 0
                ? 'All quantified'
                : `${unquantified.length} without metrics`}
            </span>
          }
        >
          {unquantified.length === 0 || !activeQuantBullet ? (
            <p className="resume-panel__hint">
              Every experience and project bullet carries concrete numeric proof.
            </p>
          ) : (
            <div className="grid gap-2.5" data-testid="impact-quantifier-workbench">
              {unquantified.length > 1 ? (
                <label className="grid gap-1 text-[length:var(--fs-2xs)] font-medium text-ink3">
                  <span>Bullet to quantify ({unquantified.length} remaining)</span>
                  <select
                    aria-label="Bullet to quantify"
                    value={activeQuantBullet.path}
                    onChange={(e) => {
                      setSelectedBulletPath(e.target.value);
                      setMetricValue('');
                    }}
                    className="h-8 w-full rounded-lg border border-edge bg-panel px-2 text-[length:var(--fs-xs)] text-ink"
                  >
                    {unquantified.map((item, idx) => (
                      <option key={item.path} value={item.path}>
                        {idx + 1}. {item.owner} — {item.text.slice(0, 62)}
                        {item.text.length > 62 ? '…' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}

              <div className="rounded-lg border border-edge bg-surface/60 p-2.5 text-[length:var(--fs-xs)]">
                <div className="flex items-center justify-between gap-2 text-[length:var(--fs-2xs)] text-ink3">
                  <span className="truncate font-semibold text-ink2">
                    {activeQuantBullet.owner}
                  </span>
                  <button
                    tabIndex={0}
                    type="button"
                    onClick={() => onJump(activeQuantBullet.path)}
                    className="rstudio-link shrink-0"
                  >
                    Locate on page
                  </button>
                </div>
                <p className="mt-1 text-ink">{activeQuantBullet.text}</p>
              </div>

              <div className="flex flex-wrap gap-1" role="group" aria-label="Impact metric frame">
                {METRIC_FRAMES.map((frame) => (
                  <button
                    tabIndex={0}
                    key={frame.id}
                    type="button"
                    aria-pressed={metricFrame === frame.id}
                    onClick={() => setMetricFrame(frame.id)}
                    className="resume-focus-chip"
                  >
                    {frame.label}
                  </button>
                ))}
              </div>

              <div className="grid gap-1.5">
                <div className="flex items-center gap-1.5">
                  <GaugeIcon className="h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
                  <input
                    type="text"
                    aria-label="Your real metric or figure"
                    value={metricValue}
                    onChange={(e) => setMetricValue(e.target.value)}
                    placeholder={activeFrameSpec.placeholder}
                    className="h-8 min-w-0 flex-1 rounded-lg border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] text-ink"
                  />
                  <button
                    tabIndex={!quantifiedPreview ? -1 : 0}
                    type="button"
                    disabled={!quantifiedPreview}
                    onClick={() => {
                      if (!quantifiedPreview) return;
                      setMapping(setBulletText(mapping, activeQuantBullet.path, quantifiedPreview));
                      setMetricValue('');
                      onToast('Added metric proof to bullet.');
                    }}
                    className="jobs-btn-hue rstudio-mini shrink-0"
                  >
                    <CheckIcon className="h-3 w-3" aria-hidden />
                    Apply metric
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[length:var(--fs-2xs)] text-ink3">Quick fill:</span>
                  {activeFrameSpec.samples.map((sample) => (
                    <button
                      tabIndex={0}
                      key={sample}
                      type="button"
                      onClick={() => setMetricValue(sample)}
                      className="resume-chip hover:border-edge2 hover:text-ink"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              </div>

              {quantifiedPreview ? (
                <div className="rounded-lg border border-good/30 bg-good/10 p-2 text-[length:var(--fs-xs)] text-ink">
                  <span className="block text-[length:var(--fs-2xs)] font-semibold text-good">
                    Live preview
                  </span>
                  <p className="mt-0.5">{quantifiedPreview}</p>
                </div>
              ) : null}
            </div>
          )}
        </StudioCard>
      ) : null}

      <ResumeCoachPanel
        mapping={mapping}
        readOnly={readOnly}
        onJump={onJump}
        onAddSkills={onAddSkills}
        onAiFixFinding={onAiFixFinding}
        showScores={false}
      />
    </div>
  );
}
