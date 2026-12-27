import type {
  ResolvedTemplateValue,
  TemplateValues,
  TemplateVariable,
} from '@linearbits/shared/templates';

/** What the screen knows about who is being written to, and about what. */
export interface TemplateContext {
  role?: string | undefined;
  company?: string | undefined;
  contact?: string | undefined;
  contactEmail?: string | undefined;
  myName?: string | undefined;
}

/** The writer's own facts, from the applicant profile. */
export interface WriterProfile {
  readonly name: string;
  readonly email: string;
  readonly phone: string;
  readonly location: string;
  readonly linkedin: string;
  readonly portfolio: string;
  readonly noticePeriod: string;
  readonly salary: string;
}

export const EMPTY_PROFILE: WriterProfile = {
  name: '',
  email: '',
  phone: '',
  location: '',
  linkedin: '',
  portfolio: '',
  noticePeriod: '',
  salary: '',
};

/** Only the values that say something. */
export const filledValues = (values: TemplateValues): Record<string, string> =>
  Object.fromEntries(
    Object.entries(values)
      .map(([key, value]) => [key, value?.trim() ?? ''] as const)
      .filter(([, value]) => value !== ''),
  );

export function contextValues({ role, company, contact, myName }: TemplateContext): TemplateValues {
  return filledValues({ role, company, contact, myName });
}

export function profileValues(profile: WriterProfile): TemplateValues {
  return filledValues({
    myName: profile.name,
    my_email: profile.email,
    my_phone: profile.phone,
    my_location: profile.location,
    my_linkedin: profile.linkedin,
    my_portfolio: profile.portfolio,
    notice_period: profile.noticePeriod,
  });
}

/** Say where each value came from: this job, this contact, or the profile. */
export function withOriginNotes(
  variables: readonly TemplateVariable[],
  resolved: Readonly<Record<string, ResolvedTemplateValue>>,
  profile: TemplateValues,
): readonly TemplateVariable[] {
  return variables.map((variable) => {
    if (resolved[variable.key]?.origin !== 'context' || variable.help) return variable;
    const fromProfile = [variable.key, ...(variable.sources ?? [])].some(
      (key) => profile[key] !== undefined && profile[key] === resolved[variable.key]?.value,
    );
    return fromProfile ? { ...variable, help: 'From your profile' } : variable;
  });
}

export function firstName(name: string | undefined): string {
  return name?.trim().split(/\s+/)[0] ?? '';
}
