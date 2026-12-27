import { cn } from '@/lib/utils/cn';
import { ListSuggestions, SuggestionChips } from '@jobs/shell/hub/templates/Suggestions';
import type { ApplicationRoute, EmployerJobInput } from '@jobs/platform/api/employerApi';
import { EmployerField, EmployerPanel, inputClass, textareaClass } from './employerUi';
import {
  applicationEmailError,
  applicationUrlError,
  JOB_FIELD_LIMITS,
  screeningQuestions,
  splitTokens,
} from './employerJobsHelpers';
import {
  BENEFIT_SUGGESTIONS,
  SCREENING_SUGGESTIONS,
  skillSuggestions,
} from './jobPosts/jobPostSuggestions';

const STANDARD_QUESTIONS = [
  'Are you legally authorized to work in the target location without visa sponsorship?',
  'What is your earliest available start date or notice period?',
  'Briefly describe one production system you owned and its measurable impact.',
] as const;
/** The readiness check asks for one to four, so suggestions stop there. */
const MAX_SUGGESTED_QUESTIONS = 4;

type UpdateField = <K extends keyof EmployerJobInput>(key: K, value: EmployerJobInput[K]) => void;

/** The description with its skills and benefits. */
export function EmployerJobDescriptionPanel({
  editor,
  skillsText,
  benefitsText,
  onSkillsTextChange,
  onBenefitsTextChange,
  onUpdateField,
}: {
  readonly editor: EmployerJobInput;
  readonly skillsText: string;
  readonly benefitsText: string;
  readonly onSkillsTextChange: (value: string) => void;
  readonly onBenefitsTextChange: (value: string) => void;
  readonly onUpdateField: UpdateField;
}) {
  const changeSkills = (value: string) => {
    onSkillsTextChange(value);
    onUpdateField('skills', splitTokens(value));
  };
  const changeBenefits = (value: string) => {
    onBenefitsTextChange(value);
    onUpdateField('benefits', splitTokens(value));
  };

  return (
    <EmployerPanel title="Job description">
      <div className="grid gap-3 p-3">
        <EmployerField label="Description" required>
          <textarea
            className={cn(textareaClass, 'min-h-64')}
            value={editor.description}
            maxLength={JOB_FIELD_LIMITS.description}
            onChange={(event) => onUpdateField('description', event.target.value)}
            placeholder="What this engineer will own, the stack and team, and what success looks like in six months…"
          />
        </EmployerField>
        <div className="grid items-start gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <EmployerField label="Skills" hint="Three to eight, separated by commas">
              <input
                className={inputClass}
                value={skillsText}
                onChange={(event) => changeSkills(event.target.value)}
                placeholder="Go, PostgreSQL, Kubernetes"
              />
            </EmployerField>
            <ListSuggestions
              label="Skill suggestions"
              options={skillSuggestions(editor.department)}
              value={skillsText}
              onChange={changeSkills}
            />
          </div>
          <div className="grid gap-1.5">
            <EmployerField label="Benefits" hint="Separated by commas">
              <input
                className={inputClass}
                value={benefitsText}
                onChange={(event) => changeBenefits(event.target.value)}
                placeholder="Health insurance, Learning budget"
              />
            </EmployerField>
            <ListSuggestions
              label="Benefit suggestions"
              options={BENEFIT_SUGGESTIONS}
              value={benefitsText}
              onChange={changeBenefits}
            />
          </div>
        </div>
      </div>
    </EmployerPanel>
  );
}

/** Where people apply and what they are asked. */
export function EmployerJobApplicationPanel({
  editor,
  questionsText,
  onQuestionsTextChange,
  onUpdateField,
}: {
  readonly editor: EmployerJobInput;
  readonly questionsText: string;
  readonly onQuestionsTextChange: (value: string) => void;
  readonly onUpdateField: UpdateField;
}) {
  const changeQuestions = (value: string) => {
    onQuestionsTextChange(value);
    onUpdateField('screeningQuestions', screeningQuestions(value, editor.screeningQuestions));
  };
  const asked = questionsText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  return (
    <EmployerPanel title="Application">
      <div className="grid gap-3 p-3">
        <EmployerField label="Application route">
          <select
            className={inputClass}
            value={editor.applicationRoute}
            onChange={(event) =>
              onUpdateField('applicationRoute', event.target.value as ApplicationRoute)
            }
          >
            <option value="internal">Apply on LinearBits</option>
            <option value="email">Company email</option>
            <option value="external">External ATS</option>
          </select>
        </EmployerField>
        {editor.applicationRoute === 'email' ? (
          <EmployerField
            label="Application email"
            required
            error={applicationEmailError(editor.applicationEmail)}
          >
            <input
              className={inputClass}
              type="email"
              value={editor.applicationEmail ?? ''}
              maxLength={JOB_FIELD_LIMITS.applicationEmail}
              onChange={(event) => onUpdateField('applicationEmail', event.target.value)}
            />
          </EmployerField>
        ) : null}
        {editor.applicationRoute === 'external' ? (
          <EmployerField
            label="External application URL"
            required
            error={applicationUrlError(editor.applicationUrl)}
          >
            <input
              className={inputClass}
              type="url"
              value={editor.applicationUrl ?? ''}
              maxLength={JOB_FIELD_LIMITS.applicationUrl}
              onChange={(event) => onUpdateField('applicationUrl', event.target.value)}
            />
          </EmployerField>
        ) : null}
        <EmployerField
          label="Screening questions"
          hint="One question per line. New questions are required. Answers are kept as the candidate wrote them, with consent."
        >
          <textarea
            className={textareaClass}
            value={questionsText}
            onChange={(event) => changeQuestions(event.target.value)}
            placeholder={
              'Are you authorized to work in the United States?\nWhich system you built are you proudest of, and why?'
            }
          />
        </EmployerField>
        {!questionsText.trim() ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              tabIndex={0}
              type="button"
              data-testid="insert-standard-screening-questions"
              onClick={() => changeQuestions(STANDARD_QUESTIONS.join('\n'))}
              className="rounded-md border border-[var(--jobs-hairline)] bg-[var(--jobs-muted-fill)] px-2.5 py-1 text-xs font-medium text-ink2 transition-colors hover:text-ink"
            >
              + Insert 3 standard engineering questions
            </button>
          </div>
        ) : asked.length < MAX_SUGGESTED_QUESTIONS ? (
          <SuggestionChips
            label="Question suggestions"
            options={SCREENING_SUGGESTIONS.filter((question) => !asked.includes(question))}
            onPick={(question) => changeQuestions(`${questionsText.trimEnd()}\n${question}`)}
          />
        ) : null}
      </div>
    </EmployerPanel>
  );
}
