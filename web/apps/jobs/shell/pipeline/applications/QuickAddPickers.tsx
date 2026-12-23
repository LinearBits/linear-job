import type { ReactNode } from 'react';
import { BookmarkIcon, SendIcon, SparklesIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { FIELD, LABEL } from './ManualLeadFields';
import type { ResumeSummary } from '@jobs/shell/resumes/data/resumesApi';

export const QUICK_ADD_STAGES = [
  { value: 'saved', label: 'Saved', icon: BookmarkIcon },
  { value: 'applied', label: 'Applied', icon: SendIcon },
  { value: 'ai_apply', label: 'Import & AI Apply', icon: SparklesIcon },
] as const;

export type QuickAddMode = (typeof QUICK_ADD_STAGES)[number]['value'];

export function StagePicker({
  id,
  stages,
  mode,
  onChange,
}: {
  id: string;
  stages: ReadonlyArray<(typeof QUICK_ADD_STAGES)[number]>;
  mode: QuickAddMode;
  onChange: (next: QuickAddMode) => void;
}) {
  return (
    <fieldset className="grid gap-1.5">
      <legend className={cn(LABEL, 'mb-1.5')}>Stage</legend>
      <div className={cn('grid gap-2', stages.length === 3 ? 'grid-cols-3' : 'grid-cols-2')}>
        {stages.map((option) => (
          <label
            key={option.value}
            className={cn(
              'flex h-10 cursor-pointer items-center gap-1.5 rounded-theme border px-2.5 text-[length:var(--fs-xs)] transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--jh-glow)]',
              mode === option.value
                ? 'border-edge2 bg-panel2 font-medium text-ink'
                : 'border-edge text-ink2 hover:border-edge2',
            )}
          >
            <input
              type="radio"
              name={`${id}-status`}
              value={option.value}
              checked={mode === option.value}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            <option.icon className="h-3.5 w-3.5 shrink-0 text-ink2" aria-hidden />
            <span className="truncate">{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function ResumePicker({
  id,
  resumes,
  resumeId,
  recommending,
  canRecommend,
  recommendHint,
  onRecommend,
  onSelect,
}: {
  id: string;
  resumes: readonly ResumeSummary[];
  resumeId: string;
  recommending: boolean;
  canRecommend: boolean;
  recommendHint: string;
  onRecommend: () => void;
  onSelect: (next: string) => void;
}) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={`${id}-resume`} className={LABEL}>
          Résumé version
        </label>
        <button
          tabIndex={0}
          type="button"
          disabled={recommending || !canRecommend}
          onClick={onRecommend}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline disabled:opacity-50"
        >
          <SparklesIcon className="h-3 w-3" aria-hidden />
          {recommending ? 'Matching…' : 'Auto-pick best fit'}
        </button>
      </div>
      {resumes.length > 0 ? (
        <select
          id={`${id}-resume`}
          value={resumeId}
          onChange={(e) => onSelect(e.target.value)}
          className={FIELD}
        >
          <option value="">Auto-match best résumé</option>
          {resumes.map((r) => (
            <option key={r.id} value={r.id}>
              {r.title || r.originalFilename || 'Résumé'}
            </option>
          ))}
        </select>
      ) : (
        <p className="text-[11px] text-ink3">
          The best-matching résumé is selected automatically on import, or click “Auto-pick best
          fit” to preview and override.
        </p>
      )}
      {recommendHint ? <p className="text-[11px] text-good">{recommendHint}</p> : null}
    </div>
  );
}

export function ExternalLinkFields({
  id,
  title,
  company,
  location,
  description,
  onTitle,
  onCompany,
  onLocation,
  onDescription,
  resumePicker,
  stagePicker,
}: {
  id: string;
  title: string;
  company: string;
  location: string;
  description: string;
  onTitle: (value: string) => void;
  onCompany: (value: string) => void;
  onLocation: (value: string) => void;
  onDescription: (value: string) => void;
  resumePicker: ReactNode;
  stagePicker: ReactNode;
}) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-title`} className={LABEL}>
            Role
          </label>
          <input
            id={`${id}-title`}
            value={title}
            onChange={(event) => onTitle(event.target.value)}
            placeholder="e.g. Senior Backend Engineer"
            className={FIELD}
          />
        </div>
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-company`} className={LABEL}>
            Company
          </label>
          <input
            id={`${id}-company`}
            value={company}
            onChange={(event) => onCompany(event.target.value)}
            className={FIELD}
          />
        </div>
      </div>
      <div className="grid gap-1.5">
        <label htmlFor={`${id}-location`} className={LABEL}>
          Location <span className="font-normal text-ink3">(optional)</span>
        </label>
        <input
          id={`${id}-location`}
          value={location}
          onChange={(event) => onLocation(event.target.value)}
          placeholder="e.g. Berlin, or Remote"
          className={FIELD}
        />
      </div>
      {resumePicker}
      <details className="rounded-theme border border-edge bg-panel2/30 px-2.5 py-2">
        <summary className="cursor-pointer text-[length:var(--fs-xs)] font-medium text-ink2">
          Paste job description (optional — improves résumé auto-match &amp; tailoring)
        </summary>
        <textarea
          rows={4}
          value={description}
          onChange={(e) => onDescription(e.target.value)}
          placeholder="Paste key responsibilities and skills…"
          className="mt-2 w-full rounded-theme border border-edge bg-panel p-2 text-[length:var(--fs-xs)] text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]"
        />
      </details>
      {stagePicker}
    </>
  );
}
