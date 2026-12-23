import { CheckIcon } from 'lucide-react';
import { roleLabel } from '@jobs/shell/jobs/data/roleTaxonomy';
import { htmlToPlainText } from '@jobs/shell/jobs/data/jobDigest';
import type { EmployerJobInput, EmployerOrganization } from '@jobs/platform/api/employerApi';
import type { assessJobQuality } from './employerIntelligence';
import type { categoryForDepartment } from './roleCategories';
import { EmployerPanel } from './employerUi';
import {
  descriptionWords,
  EMPLOYMENT_TYPE_LABELS,
  previewPay,
  WORK_MODE_LABELS,
} from './employerJobsHelpers';

interface EmployerJobEditorSidebarProps {
  organization: EmployerOrganization;
  editor: EmployerJobInput;
  quality: ReturnType<typeof assessJobQuality> | null;
  category: ReturnType<typeof categoryForDepartment>;
}

/** Publishing readiness checklist and candidate listing preview column. */
export function EmployerJobEditorSidebar({
  organization,
  editor,
  quality,
  category,
}: EmployerJobEditorSidebarProps) {
  return (
    <aside className="xl:sticky xl:top-20">
      {quality ? (
        <EmployerPanel
          title="Ready to publish?"
          action={
            <span
              className={`text-xs font-semibold tabular-nums ${
                quality.ready ? 'text-good' : 'text-warn'
              }`}
            >
              {quality.checks.length - quality.missing.length} of {quality.checks.length} done
            </span>
          }
          className="mb-3"
        >
          <div className="p-3">
            <div className="h-1.5 overflow-hidden rounded-full bg-panel2">
              <div
                className={`h-full rounded-full ${quality.ready ? 'bg-good' : 'bg-warn'}`}
                style={{
                  width: `${Math.round(
                    ((quality.checks.length - quality.missing.length) /
                      Math.max(1, quality.checks.length)) *
                      100,
                  )}%`,
                }}
              />
            </div>
            <div
              data-testid="employer-job-appeal-strip"
              className="mt-2.5 flex flex-wrap items-center gap-1.5 rounded-md border border-[var(--jobs-hairline)] bg-[var(--jobs-muted-fill)] px-2.5 py-1.5 text-[11px] text-ink2"
            >
              <span
                className={
                  editor.salaryMin && editor.salaryMax
                    ? 'font-medium text-good'
                    : 'font-medium text-warn'
                }
              >
                {editor.salaryMin && editor.salaryMax
                  ? 'Pay range shown'
                  : 'Add a pay range: engineers skip roles without one'}
              </span>
              <span className="text-ink3">
                · {descriptionWords(editor.description)}{' '}
                {descriptionWords(editor.description) === 1 ? 'word' : 'words'} in the description
              </span>
            </div>
            {quality.ready ? (
              <p className="mt-2 text-[length:var(--fs-xs)] leading-snug text-ink3">
                Ready to publish. The rest below sharpens candidate fit.
              </p>
            ) : null}
            <ul className="mt-2.5 grid gap-1.5">
              {(quality.missing.length ? quality.missing : quality.checks.slice(0, 4))
                .slice(0, 5)
                .map((check) => (
                  <li
                    key={check.id}
                    className="flex items-start gap-2 text-[length:var(--fs-xs)] text-ink2"
                  >
                    <span
                      className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border ${
                        check.complete
                          ? 'border-good/40 bg-panel text-good'
                          : 'border-warn/40 bg-panel text-warn'
                      }`}
                    >
                      {check.complete ? (
                        <CheckIcon className="size-2.5" aria-hidden />
                      ) : (
                        <span aria-hidden>!</span>
                      )}
                    </span>
                    <span>
                      <span className="font-medium">{check.label}</span>
                      {!check.complete ? (
                        <span className="mt-0.5 block text-ink3">{check.detail}</span>
                      ) : null}
                    </span>
                  </li>
                ))}
            </ul>
          </div>
        </EmployerPanel>
      ) : null}
      <EmployerPanel title="Candidate preview" description="Roughly how the listing reads">
        <div className="p-3">
          <p className="text-[length:var(--fs-xs)] font-medium text-ink3">
            {organization.name}
            {category ? ` · ${roleLabel(category.id)}` : ''}
          </p>
          <h4 className="mt-1 text-balance break-words text-base font-semibold text-ink">
            {editor.title || 'Untitled role'}
          </h4>
          <p className="mt-0.5 text-xs text-ink3">
            {[
              editor.location,
              WORK_MODE_LABELS[editor.workMode] ?? editor.workMode,
              EMPLOYMENT_TYPE_LABELS[editor.employmentType] ?? editor.employmentType,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {editor.salaryMin || editor.salaryMax ? (
            <p className="mt-2 text-xs font-medium text-ink2">{previewPay(editor)}</p>
          ) : null}
          {editor.sponsorship ? (
            <p className="mt-1 text-xs text-ink3">Visa sponsorship available</p>
          ) : null}
          <div className="mt-3 whitespace-pre-wrap border-t border-[var(--jobs-hairline)] pt-3 text-xs leading-6 text-ink2 [overflow-wrap:anywhere]">
            {htmlToPlainText(editor.description) ||
              'Your job description preview will appear here.'}
          </div>
          {editor.skills.length ? (
            <div className="mt-3 flex flex-wrap gap-1">
              {editor.skills.map((skill) => (
                <span key={skill} className="jobs-tag max-w-full truncate" title={skill}>
                  {skill}
                </span>
              ))}
            </div>
          ) : null}
          {editor.benefits.length ? (
            <div className="mt-3">
              <p className="text-[length:var(--fs-xs)] font-medium text-ink3">Benefits</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-ink2 [overflow-wrap:anywhere]">
                {editor.benefits.map((benefit) => (
                  <li key={benefit}>{benefit}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </EmployerPanel>
    </aside>
  );
}
