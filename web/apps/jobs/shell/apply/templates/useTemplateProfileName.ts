import { useTemplateProfile } from './useTemplateProfile';

/** The applicant profile's full name, to sign drafts. Empty when it may not be loaded. */
export function useTemplateProfileName(): string {
  return useTemplateProfile().name;
}
