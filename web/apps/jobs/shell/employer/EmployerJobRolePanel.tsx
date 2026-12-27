import { useId } from 'react';
import { roleLabel } from '@jobs/shell/jobs/data/roleTaxonomy';
import { SuggestionChips, SuggestionList } from '@jobs/shell/hub/templates/Suggestions';
import type { EmployerJobInput } from '@jobs/platform/api/employerApi';
import { HIRING_ROLE_CATEGORIES, categoryForDepartment, titlePlaceholder } from './roleCategories';
import { EmployerField, EmployerPanel, inputClass } from './employerUi';
import { JOB_FIELD_LIMITS } from './employerJobsHelpers';
import {
  COMPANY_SIZE_SUGGESTIONS,
  INDUSTRY_SUGGESTIONS,
  LOCATION_SUGGESTIONS,
  SENIORITY_SUGGESTIONS,
} from './jobPosts/jobPostSuggestions';

/** Title, category, place and level of a role, with ready answers for the free-text fields. */
export function EmployerJobRolePanel({
  editor,
  roleError,
  focusTitle,
  onUpdateField,
}: {
  readonly editor: EmployerJobInput;
  readonly roleError: string;
  readonly focusTitle: boolean;
  readonly onUpdateField: <K extends keyof EmployerJobInput>(
    key: K,
    value: EmployerJobInput[K],
  ) => void;
}) {
  const listId = useId();
  const category = categoryForDepartment(editor.department);

  return (
    <EmployerPanel title="Role">
      <div className="grid gap-3 p-3 sm:grid-cols-2 xl:grid-cols-3">
        <EmployerField
          label="Role category"
          required
          hint="Tech roles only; sets where the role shows in search."
        >
          <select
            className={inputClass}
            value={editor.department ?? ''}
            onChange={(event) => onUpdateField('department', event.target.value)}
          >
            {!editor.department ? <option value="">Choose a category</option> : null}
            {editor.department && !category ? (
              <option value={editor.department}>{editor.department} (current)</option>
            ) : null}
            {HIRING_ROLE_CATEGORIES.map((entry) => (
              <option key={entry.id} value={entry.label}>
                {roleLabel(entry.id)}
              </option>
            ))}
          </select>
        </EmployerField>
        <div className="min-w-0 xl:col-span-2">
          <EmployerField
            label="Job title"
            required
            hint={`The title engineers search for, e.g. ${(category ?? HIRING_ROLE_CATEGORIES[0]).titles.join(' or ')}.`}
          >
            <input
              className={inputClass}
              value={editor.title}
              maxLength={JOB_FIELD_LIMITS.title}
              aria-invalid={Boolean(roleError)}
              onChange={(event) => onUpdateField('title', event.target.value)}
              placeholder={titlePlaceholder(editor.department)}
              autoFocus={focusTitle}
            />
          </EmployerField>
        </div>
        <EmployerField label="Location">
          <input
            className={inputClass}
            value={editor.location ?? ''}
            maxLength={JOB_FIELD_LIMITS.location}
            onChange={(event) => onUpdateField('location', event.target.value)}
            placeholder="Chicago, IL"
            list={`${listId}-location`}
          />
        </EmployerField>
        <EmployerField label="Work mode">
          <select
            className={inputClass}
            value={editor.workMode}
            onChange={(event) =>
              onUpdateField('workMode', event.target.value as EmployerJobInput['workMode'])
            }
          >
            <option value="remote">Remote</option>
            <option value="hybrid">Hybrid</option>
            <option value="onsite">On-site</option>
          </select>
        </EmployerField>
        <EmployerField label="Employment type">
          <select
            className={inputClass}
            value={editor.employmentType}
            onChange={(event) =>
              onUpdateField(
                'employmentType',
                event.target.value as EmployerJobInput['employmentType'],
              )
            }
          >
            <option value="full_time">Full time</option>
            <option value="part_time">Part time</option>
            <option value="contract">Contract</option>
            <option value="temporary">Temporary</option>
            <option value="internship">Internship</option>
          </select>
        </EmployerField>
        <EmployerField label="Seniority">
          <input
            className={inputClass}
            value={editor.seniority ?? ''}
            maxLength={JOB_FIELD_LIMITS.seniority}
            onChange={(event) => onUpdateField('seniority', event.target.value)}
            placeholder="Senior"
            list={`${listId}-seniority`}
          />
        </EmployerField>
        <EmployerField label="Industry">
          <input
            className={inputClass}
            value={editor.industry ?? ''}
            maxLength={JOB_FIELD_LIMITS.industry}
            onChange={(event) => onUpdateField('industry', event.target.value)}
            placeholder="Software"
            list={`${listId}-industry`}
          />
        </EmployerField>
        <EmployerField label="Company size">
          <input
            className={inputClass}
            value={editor.companySize ?? ''}
            maxLength={JOB_FIELD_LIMITS.companySize}
            onChange={(event) => onUpdateField('companySize', event.target.value)}
            placeholder="51–200 employees"
            list={`${listId}-size`}
          />
        </EmployerField>
        <SuggestionList id={`${listId}-location`} options={LOCATION_SUGGESTIONS} />
        <SuggestionList id={`${listId}-seniority`} options={SENIORITY_SUGGESTIONS} />
        <SuggestionList id={`${listId}-industry`} options={INDUSTRY_SUGGESTIONS} />
        <SuggestionList id={`${listId}-size`} options={COMPANY_SIZE_SUGGESTIONS} />
        <label className="flex min-h-9 items-center gap-2 self-end rounded-theme border border-[var(--jobs-hairline)] px-3 text-[length:var(--fs-sm)] text-ink2">
          <input
            type="checkbox"
            checked={editor.sponsorship}
            onChange={(event) => onUpdateField('sponsorship', event.target.checked)}
          />
          Visa sponsorship available
        </label>
        {!editor.seniority?.trim() ? (
          <SuggestionChips
            label="Seniority suggestions"
            className="sm:col-span-2 xl:col-span-3"
            options={SENIORITY_SUGGESTIONS.slice(1, 7)}
            value=""
            onPick={(option) => onUpdateField('seniority', option)}
          />
        ) : null}
      </div>
    </EmployerPanel>
  );
}
