type NotificationWorkspace = 'candidate' | 'employer';
export type NotificationChannel = 'in_app' | 'email' | 'web_push';
export type NotificationCadence = 'immediate' | 'daily' | 'weekly' | 'off';

export interface NotificationPreference {
  id?: string;
  profileId?: string;
  organizationId?: string;
  workspace: NotificationWorkspace;
  event: string;
  channel: NotificationChannel;
  cadence: NotificationCadence;
  enabled: boolean;
  timezone: string;
  quietHoursStart?: string | null;
  quietHoursEnd?: string | null;
}
