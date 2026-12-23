import { useState } from 'react';
import { cn } from '@/lib/utils/cn';
import { Pager } from '@linearbits/shared/ui/Pager';
import {
  APPLICANT_STAGES,
  type ApplicantStage,
  type ApplicantSummary,
} from '@jobs/platform/api/employerApi';
import {
  EmployerPanel,
  Monogram,
  StageDot,
  compactInputClass,
  formatEmployerDate,
  statusColor,
} from './employerUi';
import {
  applicantId,
  CANDIDATE_PAGE_SIZE,
  isTerminalStage,
  STAGE_LABELS,
} from './employerCandidatesHelpers';

function CandidateStageSelect({
  applicant,
  className,
  mutating,
  onMove,
}: {
  applicant: ApplicantSummary;
  className: string;
  mutating: string;
  onMove: (applicant: ApplicantSummary, stage: ApplicantStage) => void;
}) {
  const id = applicantId(applicant);
  const terminal = isTerminalStage(applicant.stage);
  return (
    <span className="relative flex min-w-0">
      <span
        aria-hidden
        className="pointer-events-none absolute left-2 top-1/2 size-1.5 -translate-y-1/2 rounded-full bg-ink3/50"
        style={
          statusColor(applicant.stage) ? { background: statusColor(applicant.stage) } : undefined
        }
      />
      <select
        aria-label={`Stage for ${applicant.candidateName}${terminal ? ' (final)' : ''}`}
        className={cn(className, 'pl-5')}
        value={applicant.stage}
        disabled={mutating === `stage:${id}` || terminal}
        onChange={(event) => onMove(applicant, event.target.value as ApplicantStage)}
      >
        {APPLICANT_STAGES.map((stage) => (
          <option key={stage} value={stage}>
            {STAGE_LABELS[stage]}
          </option>
        ))}
      </select>
    </span>
  );
}

export function EmployerCandidatesBoard({
  applicants,
  grouped,
  selected,
  focusedCandidateId,
  refreshing,
  mutating,
  onToggleSelected,
  onOpenDetail,
  onMove,
}: {
  applicants: ApplicantSummary[];
  grouped: Record<ApplicantStage, ApplicantSummary[]>;
  selected: ReadonlyMap<string, ApplicantSummary>;
  focusedCandidateId: string;
  refreshing: boolean;
  mutating: string;
  onToggleSelected: (applicant: ApplicantSummary, checked: boolean) => void;
  onOpenDetail: (id: string) => void;
  onMove: (applicant: ApplicantSummary, stage: ApplicantStage) => void;
}) {
  const [draggedId, setDraggedId] = useState('');
  const [dragOverStage, setDragOverStage] = useState<ApplicantStage | ''>('');

  return (
    // Columns run to the bottom of the view, like a real board, not end under the first card.
    <div
      className="grid auto-cols-[minmax(10.5rem,1fr)] grid-flow-col gap-2 overflow-x-auto overscroll-x-contain pb-2 lg:min-h-[calc(100dvh-15.5rem)]"
      role="region"
      aria-label="Candidate pipeline"
      aria-busy={refreshing || undefined}
      tabIndex={0}
    >
      {APPLICANT_STAGES.map((stage) => (
        <section
          key={stage}
          aria-label={`${STAGE_LABELS[stage]}, ${grouped[stage].length}`}
          className={cn(
            'min-h-40 rounded-[calc(var(--radius)+0.25rem)] border bg-[var(--jobs-muted-fill)] transition-colors',
            draggedId && dragOverStage === stage
              ? 'border-accent'
              : 'border-[var(--jobs-hairline)]',
          )}
          onDragOver={(event) => {
            event.preventDefault();
            if (draggedId && dragOverStage !== stage) setDragOverStage(stage);
          }}
          onDragLeave={() => setDragOverStage((s) => (s === stage ? '' : s))}
          onDrop={(event) => {
            event.preventDefault();
            const dragged = applicants.find((item) => applicantId(item) === draggedId);
            if (dragged) onMove(dragged, stage);
            setDraggedId('');
            setDragOverStage('');
          }}
        >
          <header className="sticky top-0 z-[1] flex items-center gap-2 rounded-t-[inherit] bg-[var(--jobs-muted-fill)] px-2.5 py-2">
            <StageDot stage={stage} />
            <h3 className="flex-1 truncate text-xs font-semibold text-ink">
              {STAGE_LABELS[stage]}
            </h3>
            <span className="text-[length:var(--fs-xs)] tabular-nums text-ink3">
              {grouped[stage].length}
            </span>
          </header>
          {/* minmax(0,1fr): a long name or role truncates inside the column instead of widening the card past it. */}
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5 px-1.5 pb-1.5">
            {grouped[stage].map((applicant) => {
              const id = applicantId(applicant);
              const terminal = isTerminalStage(applicant.stage);
              return (
                <li
                  key={id}
                  data-candidate-id={id}
                  draggable={!terminal}
                  onDragStart={() => {
                    if (!terminal) setDraggedId(id);
                  }}
                  onDragEnd={() => {
                    setDraggedId('');
                    setDragOverStage('');
                  }}
                  className={cn(
                    'min-w-0 rounded-lg border bg-panel p-2 transition-colors',
                    selected.has(id) || focusedCandidateId === id
                      ? 'border-accent'
                      : 'border-[var(--jobs-hairline)] hover:border-[color-mix(in_srgb,var(--text)_22%,var(--border))]',
                    focusedCandidateId === id && 'ring-2 ring-accent/30',
                    !terminal && 'cursor-grab active:cursor-grabbing',
                  )}
                >
                  <div className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-2"
                      aria-label={`Select ${applicant.candidateName}`}
                      checked={selected.has(id)}
                      onChange={(event) => onToggleSelected(applicant, event.target.checked)}
                    />
                    <button
                      tabIndex={0}
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-2 rounded-theme text-left outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      onClick={() => onOpenDetail(id)}
                    >
                      <Monogram name={applicant.candidateName} />
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-semibold leading-tight text-ink">
                          {applicant.candidateName}
                        </span>
                        <span className="block truncate text-[length:var(--fs-xs)] text-ink3">
                          {applicant.jobTitle}
                        </span>
                      </span>
                    </button>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--jobs-hairline)] pt-1.5">
                    <span className="shrink-0 whitespace-nowrap text-[length:var(--fs-xs)] text-ink3">
                      {formatEmployerDate(applicant.submittedAt)}
                    </span>
                    <CandidateStageSelect
                      applicant={applicant}
                      className="h-6 min-w-0 max-w-32 rounded-md bg-[var(--jobs-muted-fill)] pr-1.5 text-[11px] font-medium text-ink2 outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-80"
                      mutating={mutating}
                      onMove={onMove}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function EmployerCandidatesList({
  visibleApplicants,
  totalApplicants,
  page,
  selected,
  focusedCandidateId,
  mutating,
  onPageChange,
  onToggleSelected,
  onOpenDetail,
  onMove,
}: {
  visibleApplicants: ApplicantSummary[];
  totalApplicants: number;
  page: number;
  selected: ReadonlyMap<string, ApplicantSummary>;
  focusedCandidateId: string;
  mutating: string;
  onPageChange: (page: number) => void;
  onToggleSelected: (applicant: ApplicantSummary, checked: boolean) => void;
  onOpenDetail: (id: string) => void;
  onMove: (applicant: ApplicantSummary, stage: ApplicantStage) => void;
}) {
  return (
    <EmployerPanel>
      <ul className="divide-y divide-edge" aria-label="Candidates">
        {visibleApplicants.map((applicant) => {
          const id = applicantId(applicant);
          const isFocused = focusedCandidateId === id;
          return (
            <li
              key={id}
              data-candidate-id={id}
              data-focused={isFocused ? 'true' : undefined}
              data-selected={isFocused || undefined}
              className="jobs-row grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-3.5 py-2 sm:grid-cols-[auto_minmax(12rem,1fr)_minmax(8rem,0.5fr)_minmax(9rem,0.45fr)]"
            >
              <input
                type="checkbox"
                aria-label={`Select ${applicant.candidateName}`}
                checked={selected.has(id)}
                onChange={(event) => onToggleSelected(applicant, event.target.checked)}
              />
              <button
                tabIndex={0}
                type="button"
                className="flex min-w-0 items-center gap-2.5 rounded-theme text-left outline-none focus-visible:ring-2 focus-visible:ring-accent"
                onClick={() => onOpenDetail(id)}
              >
                <Monogram name={applicant.candidateName} />
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-semibold leading-tight text-ink">
                    {applicant.candidateName}
                  </span>
                  <span className="block truncate text-[length:var(--fs-xs)] text-ink3">
                    {applicant.jobTitle} · {formatEmployerDate(applicant.submittedAt)}
                  </span>
                </span>
              </button>
              <span className="col-start-2 truncate text-xs text-ink3 sm:col-start-auto">
                {applicant.assigneeName || 'Unassigned'}
              </span>
              <div className="col-start-2 sm:col-start-auto">
                <CandidateStageSelect
                  applicant={applicant}
                  className={compactInputClass}
                  mutating={mutating}
                  onMove={onMove}
                />
              </div>
            </li>
          );
        })}
      </ul>
      {totalApplicants > CANDIDATE_PAGE_SIZE ? (
        <Pager
          className="border-t border-edge p-2"
          page={page}
          pageCount={Math.ceil(totalApplicants / CANDIDATE_PAGE_SIZE)}
          onPageChange={onPageChange}
          label="Candidate pages"
        />
      ) : null}
    </EmployerPanel>
  );
}
