import type { Dispatch, SetStateAction } from 'react';
import { cn } from '@/lib/utils/cn';
import type { JobScreeningQuestion } from '@jobs/shell/jobs/data/jobsApi';
import {
  isBooleanQuestion,
  isMultiSelectQuestion,
  screeningQuestionKey,
  screeningQuestionText,
  type ScreeningAnswerValue,
} from '../jobApplyScreening';

export interface FirstPartyScreeningFieldsProps {
  questions: JobScreeningQuestion[];
  answers: Record<string, ScreeningAnswerValue>;
  onChangeAnswers: Dispatch<SetStateAction<Record<string, ScreeningAnswerValue>>>;
}

/** Form fields for employer-specific screening questions on first-party job postings. */
export function FirstPartyScreeningFields({
  questions,
  answers,
  onChangeAnswers,
}: FirstPartyScreeningFieldsProps) {
  if (questions.length === 0) return null;
  const fieldClass =
    'mt-1 w-full rounded-lg border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] text-ink focus:border-[var(--jh-line)] focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]';

  return (
    <fieldset className="mb-3 border-t border-[var(--jobs-hairline)] pt-3">
      <legend className="mb-2 text-[length:var(--fs-sm)] font-medium text-ink">
        Employer questions
      </legend>
      <div className="grid gap-3">
        {questions.map((question, index) => {
          const key = screeningQuestionKey(question, index);
          const label = screeningQuestionText(question, index);
          const answer = answers[key];
          const value = typeof answer === 'string' ? answer : '';
          const booleanValue = typeof answer === 'boolean' ? String(answer) : '';
          const selectedValues = Array.isArray(answer) ? answer : [];

          if (isMultiSelectQuestion(question)) {
            return (
              <fieldset key={key} aria-required={question.required}>
                <legend className="mb-1 text-[length:var(--fs-xs)] font-medium text-ink">
                  {label}
                  {question.required ? (
                    <span className="ml-1 text-bad" aria-hidden>
                      *
                    </span>
                  ) : null}
                </legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {(question.options ?? []).map((option) => (
                    <label
                      key={option}
                      className="flex min-h-8 items-center gap-2 rounded-md px-2 text-[length:var(--fs-xs)] text-ink transition-colors hover:bg-[var(--jobs-muted-fill)]"
                    >
                      <input
                        type="checkbox"
                        checked={selectedValues.includes(option)}
                        onChange={(event) =>
                          onChangeAnswers((current) => {
                            const currentValues = Array.isArray(current[key]) ? current[key] : [];
                            return {
                              ...current,
                              [key]: event.target.checked
                                ? [...currentValues, option]
                                : currentValues.filter((currentOption) => currentOption !== option),
                            };
                          })
                        }
                      />
                      <span>{option}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            );
          }

          return (
            <label key={key} className="text-[length:var(--fs-xs)] font-medium text-ink">
              {label}
              {question.required && (
                <span className="ml-1 text-bad" aria-hidden>
                  *
                </span>
              )}
              {isBooleanQuestion(question) ? (
                <select
                  aria-label={label}
                  value={booleanValue}
                  required={question.required}
                  onChange={(event) =>
                    onChangeAnswers((current) => ({
                      ...current,
                      [key]: event.target.value === '' ? '' : event.target.value === 'true',
                    }))
                  }
                  className={cn('h-9', fieldClass)}
                >
                  <option value="">Select an answer</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
              ) : question.options?.length ? (
                <select
                  aria-label={label}
                  value={value}
                  required={question.required}
                  onChange={(event) =>
                    onChangeAnswers((current) => ({
                      ...current,
                      [key]: event.target.value,
                    }))
                  }
                  className={cn('h-9', fieldClass)}
                >
                  <option value="">Select an answer</option>
                  {question.options.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              ) : question.type === 'textarea' || question.type === 'long_text' ? (
                <textarea
                  aria-label={label}
                  value={value}
                  required={question.required}
                  rows={3}
                  onChange={(event) =>
                    onChangeAnswers((current) => ({
                      ...current,
                      [key]: event.target.value,
                    }))
                  }
                  className={cn('py-2', fieldClass)}
                />
              ) : (
                <input
                  aria-label={label}
                  type="text"
                  value={value}
                  required={question.required}
                  onChange={(event) =>
                    onChangeAnswers((current) => ({
                      ...current,
                      [key]: event.target.value,
                    }))
                  }
                  className={cn('h-9', fieldClass)}
                />
              )}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
