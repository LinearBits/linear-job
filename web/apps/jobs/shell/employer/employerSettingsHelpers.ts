import type {
  EmployerRole,
  NotificationPreference,
} from '@jobs/platform/api/employerApi';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { localTimezone } from '@jobs/lib/format';
import { readSessionDraftParsed } from '@jobs/lib/persistence/sessionDraft';

export const ROLE_LABELS: Record<EmployerRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  recruiter: 'Recruiter',
  hiring_manager: 'Hiring manager',
};

export const ORGANIZATION_SAVING_KEYS = ['organization', 'claim', 'verify', 'manual-verify'];

export function isValidDomain(value: string): boolean {
  return /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(value.trim());
}

export const NOTIFICATION_EVENTS = [
  {
    event: 'new_application',
    label: 'New applications',
    description: 'A candidate applies to a published role.',
  },
  {
    event: 'candidate_reply',
    label: 'Candidate replies',
    description: 'A candidate responds in the employer inbox.',
  },
  {
    event: 'interview',
    label: 'Interview updates',
    description: 'An interview is booked, changed, or cancelled.',
  },
  {
    event: 'stage_change',
    label: 'Pipeline stage changes',
    description: 'An application moves to a new hiring stage.',
  },
] as const;

export function defaultPreferences(): NotificationPreference[] {
  return [
    {
      workspace: 'employer' as const,
      event: '*',
      channel: 'in_app' as const,
      cadence: 'immediate' as const,
      timezone: localTimezone(),
      enabled: true,
    },
    ...NOTIFICATION_EVENTS.map(({ event }) => ({
      workspace: 'employer' as const,
      event,
      channel: 'email' as const,
      cadence: 'immediate' as const,
      timezone: localTimezone(),
      enabled: true,
    })),
    {
      workspace: 'employer' as const,
      event: '*',
      channel: 'web_push' as const,
      cadence: 'off' as const,
      timezone: localTimezone(),
      enabled: false,
    },
  ];
}

export interface StoredEmployerSettingsDraft {
  name: string;
  domain: string;
  website: string;
  preferences: NotificationPreference[];
  organizationDirty: {
    name: boolean;
    website: boolean;
    domain: boolean;
  };
  preferencesDirty: boolean;
}

export function readStoredEmployerSettingsDraft(
  organizationId: string,
): StoredEmployerSettingsDraft | null {
  return readSessionDraftParsed(
    STORAGE_KEYS.EMPLOYER_SETTINGS_DRAFT(organizationId),
    (parsed): StoredEmployerSettingsDraft | null => {
      if (typeof parsed !== 'object' || parsed === null) return null;
      const draft = parsed as Partial<StoredEmployerSettingsDraft>;
      if (
        typeof draft.name !== 'string' ||
        typeof draft.domain !== 'string' ||
        typeof draft.website !== 'string' ||
        !Array.isArray(draft.preferences) ||
        !draft.organizationDirty
      ) {
        return null;
      }
      return {
        name: draft.name,
        domain: draft.domain,
        website: draft.website,
        preferences: draft.preferences,
        organizationDirty: {
          name: Boolean(draft.organizationDirty.name),
          website: Boolean(draft.organizationDirty.website),
          domain: Boolean(draft.organizationDirty.domain),
        },
        preferencesDirty: Boolean(draft.preferencesDirty),
      };
    },
  );
}
