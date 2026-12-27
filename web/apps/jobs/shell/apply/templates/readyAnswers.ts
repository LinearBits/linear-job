import {
  parseIsoDay,
  resolveDynamicValue,
  type TemplateOption,
  type TemplateVariable,
} from '@linearbits/shared/templates';

/** "GMT+2", so a reader somewhere else gets the hour right. */
export function timeZoneLabel(now: Date = new Date(), timeZone?: string): string {
  const parts = new Intl.DateTimeFormat('en', {
    timeZoneName: 'shortOffset',
    ...(timeZone ? { timeZone } : {}),
  }).formatToParts(now);
  return parts.find((part) => part.type === 'timeZoneName')?.value ?? 'GMT';
}

function dayName(token: string, now: Date): string {
  const date = parseIsoDay(resolveDynamicValue(token, { now }));
  return date
    ? new Intl.DateTimeFormat('en', { weekday: 'long', month: 'short', day: 'numeric' }).format(
        date,
      )
    : '';
}

/**
 * Ready answers to "when are you free?", with real days. They are offered,
 * never filled in: only the person knows whether they are free.
 */
export function availabilityAnswers(
  now: Date = new Date(),
  timeZone?: string,
): readonly TemplateOption[] {
  const zone = timeZoneLabel(now, timeZone);
  const second = dayName('@today+2b', now);
  const third = dayName('@today+3b', now);
  return [
    {
      value: `on ${second} or ${third}, between 10 AM and 4 PM (${zone})`,
      label: 'Two days this week or next',
    },
    { value: `any weekday between 10 AM and 4 PM (${zone})`, label: 'Weekdays, 10 to 4' },
    { value: `any weekday after 5 PM (${zone})`, label: 'After work' },
    { value: `any weekday before 9 AM (${zone})`, label: 'Early mornings' },
  ];
}

export interface ReadyAnswerFacts {
  readonly now?: Date | undefined;
  readonly timeZone?: string | undefined;
  /** From the profile. Offered as a choice, because naming a number is a decision. */
  readonly salary?: string | undefined;
}

const PAY_KEYS = new Set(['my_range', 'target_pay', 'expected_pay']);

/** Add the answers that depend on the day or the person to a template's variables. */
export function withReadyAnswers(
  variables: readonly TemplateVariable[] | undefined,
  { now, timeZone, salary }: ReadyAnswerFacts = {},
): readonly TemplateVariable[] | undefined {
  const pay = salary?.trim();
  if (!variables?.some((item) => item.key === 'availability' || (pay && PAY_KEYS.has(item.key)))) {
    return variables;
  }
  return variables.map((variable) => {
    if (variable.key === 'availability') {
      return { ...variable, options: availabilityAnswers(now, timeZone) };
    }
    if (pay && PAY_KEYS.has(variable.key)) {
      return {
        ...variable,
        options: [{ value: pay, label: `${pay} (from your profile)` }, ...(variable.options ?? [])],
      };
    }
    return variable;
  });
}
