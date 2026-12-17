import { Button } from '@linearbits/shared/ui/formControls';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import type {
  NotificationCadence,
  NotificationChannel,
  NotificationPreference,
} from '@jobs/platform/api/employerApi';
import { EmployerPanel, UpdatingNote } from './employerUi';
import { NOTIFICATION_EVENTS } from './employerSettingsHelpers';
import { PanelRowsSkeleton } from './EmployerTeamPanel';

interface EmployerNotificationsPanelProps {
  hasPreferences: boolean;
  preferencesLoading: boolean;
  preferencesRefreshing: boolean;
  preferencesLoadError: string;
  notificationsBusy: boolean;
  preferencesChanged: boolean;
  savingNotifications: boolean;
  preferenceFor: (
    event: string,
    channel: NotificationChannel,
  ) => NotificationPreference | undefined;
  onRetryPreferences: () => void;
  onTogglePreference: (event: string, channel: NotificationChannel, enabled: boolean) => void;
  onSetCadence: (event: string, cadence: NotificationCadence) => void;
  onSavePreferences: () => void;
}

/** Per-user employer notification channel and email digest panel. */
export function EmployerNotificationsPanel({
  hasPreferences,
  preferencesLoading,
  preferencesRefreshing,
  preferencesLoadError,
  notificationsBusy,
  preferencesChanged,
  savingNotifications,
  preferenceFor,
  onRetryPreferences,
  onTogglePreference,
  onSetCadence,
  onSavePreferences,
}: EmployerNotificationsPanelProps) {
  return (
    <EmployerPanel
      title="Notifications"
      description="Choose how you receive hiring updates."
      action={<UpdatingNote active={preferencesRefreshing} />}
    >
      {preferencesLoadError ? (
        <div className="grid min-w-0 gap-2 p-3">
          <JobsInlineError
            message={preferencesLoadError}
            onRetry={onRetryPreferences}
            retryLabel="Retry notifications"
          />
          {hasPreferences ? (
            <p className="text-xs text-ink3">
              Showing the last loaded settings. Retry to make changes.
            </p>
          ) : null}
        </div>
      ) : null}
      {preferencesLoading ? (
        <PanelRowsSkeleton label="Loading notifications" rows={4} />
      ) : hasPreferences ? (
        <>
          <div className="divide-y divide-edge">
            {NOTIFICATION_EVENTS.map(({ event, label, description }) => {
              const inApp = preferenceFor(event, 'in_app');
              const email = preferenceFor(event, 'email');
              return (
                <div
                  key={event}
                  className="grid gap-2 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center"
                >
                  <div>
                    <p className="text-[13px] font-medium text-ink">{label}</p>
                    <p className="mt-0.5 text-xs text-ink3">{description}</p>
                  </div>
                  {/* Phones: both channels share one line; wider, they are the row's own columns. */}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:contents">
                    <label className="flex items-center gap-2 text-xs font-medium text-ink2">
                      <input
                        type="checkbox"
                        aria-label={`${label} in app`}
                        checked={inApp?.enabled ?? false}
                        disabled={notificationsBusy || Boolean(preferencesLoadError)}
                        onChange={(eventValue) =>
                          onTogglePreference(event, 'in_app', eventValue.target.checked)
                        }
                      />
                      In app
                    </label>
                    {/* The cadence select sits beside the checkbox, not inside its label,
                    so the checkbox is named "Email" rather than every cadence option. */}
                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-2 text-xs font-medium text-ink2">
                        <input
                          type="checkbox"
                          aria-label={`${label} by email`}
                          checked={email?.enabled ?? false}
                          disabled={notificationsBusy || Boolean(preferencesLoadError)}
                          onChange={(eventValue) =>
                            onTogglePreference(event, 'email', eventValue.target.checked)
                          }
                        />
                        Email
                      </label>
                      <select
                        aria-label={`${label} email cadence`}
                        className="min-h-8 rounded-md border border-edge bg-panel px-2 py-1 text-xs"
                        value={email?.cadence ?? 'off'}
                        disabled={
                          !email?.enabled || notificationsBusy || Boolean(preferencesLoadError)
                        }
                        onChange={(eventValue) =>
                          onSetCadence(event, eventValue.target.value as NotificationCadence)
                        }
                      >
                        <option value="immediate">Right away</option>
                        <option value="daily">Daily digest</option>
                        <option value="weekly">Weekly digest</option>
                        <option value="off">Off</option>
                      </select>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="flex justify-end border-t border-edge px-3 py-2">
            <Button
              variant="primary"
              loading={savingNotifications}
              disabled={!preferencesChanged || Boolean(preferencesLoadError)}
              onClick={onSavePreferences}
            >
              Save notifications
            </Button>
          </div>
        </>
      ) : null}
    </EmployerPanel>
  );
}
