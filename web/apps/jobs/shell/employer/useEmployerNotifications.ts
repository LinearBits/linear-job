import { useCallback, useRef, useState, type MutableRefObject } from 'react';
import {
  getEmployerNotificationPreferences,
  putEmployerNotificationPreferences,
  type NotificationCadence,
  type NotificationChannel,
  type NotificationPreference,
} from '@jobs/platform/api/employerApi';
import { localTimezone } from '@jobs/lib/format';
import { compactError } from './employerUi';
import { defaultPreferences, NOTIFICATION_EVENTS } from './employerSettingsHelpers';

function materializeWildcard(
  current: NotificationPreference[],
  event: string,
  channel: NotificationChannel,
): NotificationPreference[] {
  const hasSpecific = current.some(
    (preference) => preference.event === event && preference.channel === channel,
  );
  if (hasSpecific) return current;
  const wildcard = current.find(
    (preference) => preference.event === '*' && preference.channel === channel,
  );
  if (!wildcard) return current;
  const explicit = NOTIFICATION_EVENTS.filter(
    (candidate) =>
      !current.some(
        (preference) => preference.event === candidate.event && preference.channel === channel,
      ),
  ).map((candidate) => ({ ...wildcard, event: candidate.event }));
  return [
    ...current.filter(
      (preference) => !(preference.event === '*' && preference.channel === channel),
    ),
    ...explicit,
  ];
}

export function useEmployerNotifications({
  organizationId,
  saving,
  preferencesDirtyRef,
  setSaving,
  setError,
  setSuccess,
  setSettingsDirty,
  syncSettingsDirty,
}: {
  organizationId: string;
  saving: string;
  preferencesDirtyRef: MutableRefObject<boolean>;
  setSaving: (value: string) => void;
  setError: (value: string) => void;
  setSuccess: (value: string) => void;
  setSettingsDirty: (dirty: boolean) => void;
  syncSettingsDirty: () => void;
}) {
  const [preferences, setPreferences] = useState<NotificationPreference[]>([]);
  const [preferencesLoading, setPreferencesLoading] = useState(true);
  const [preferencesRefreshing, setPreferencesRefreshing] = useState(false);
  const [preferencesLoadError, setPreferencesLoadError] = useState('');
  const [preferencesChanged, setPreferencesChanged] = useState(false);
  const preferencesEditRevisionRef = useRef(0);
  const preferencesRequestRef = useRef(0);
  const preferencesLoadedRef = useRef(false);
  const notificationsBusy = saving === 'notifications';

  const loadPreferences = useCallback(async () => {
    const requestId = ++preferencesRequestRef.current;
    const editRevision = preferencesEditRevisionRef.current;
    if (preferencesLoadedRef.current) setPreferencesRefreshing(true);
    else setPreferencesLoading(true);
    setPreferencesLoadError('');
    try {
      const nextPreferences = await getEmployerNotificationPreferences(organizationId);
      if (
        requestId !== preferencesRequestRef.current ||
        editRevision !== preferencesEditRevisionRef.current
      ) {
        return;
      }
      setPreferences(nextPreferences.length ? nextPreferences : defaultPreferences());
      preferencesDirtyRef.current = false;
      setPreferencesChanged(false);
      preferencesLoadedRef.current = true;
    } catch (nextError) {
      if (
        requestId === preferencesRequestRef.current &&
        editRevision === preferencesEditRevisionRef.current
      ) {
        setPreferencesLoadError(
          compactError(nextError, 'Couldn’t load your notification settings.'),
        );
      }
    } finally {
      if (requestId === preferencesRequestRef.current) {
        setPreferencesLoading(false);
        setPreferencesRefreshing(false);
      }
    }
  }, [organizationId]);

  function preferenceFor(event: string, channel: NotificationChannel) {
    return (
      preferences.find(
        (preference) => preference.event === event && preference.channel === channel,
      ) ??
      preferences.find((preference) => preference.event === '*' && preference.channel === channel)
    );
  }

  function togglePreference(event: string, channel: NotificationChannel, enabled: boolean) {
    preferencesDirtyRef.current = true;
    setPreferencesChanged(true);
    preferencesEditRevisionRef.current += 1;
    setSettingsDirty(true);
    setPreferences((current) => {
      const next = materializeWildcard(current, event, channel);
      const existing = next.find(
        (preference) => preference.event === event && preference.channel === channel,
      );
      if (existing) {
        return next.map((preference) =>
          preference === existing
            ? {
                ...preference,
                enabled,
                cadence: enabled
                  ? preference.cadence === 'off'
                    ? 'immediate'
                    : preference.cadence
                  : 'off',
              }
            : preference,
        );
      }
      return [
        ...next,
        {
          workspace: 'employer',
          event,
          channel,
          cadence: enabled ? 'immediate' : 'off',
          timezone: localTimezone(),
          enabled,
        },
      ];
    });
  }

  function setCadence(event: string, cadence: NotificationCadence) {
    preferencesDirtyRef.current = true;
    setPreferencesChanged(true);
    preferencesEditRevisionRef.current += 1;
    setSettingsDirty(true);
    setPreferences((current) => {
      const next = materializeWildcard(current, event, 'email');
      const existing = next.find(
        (preference) => preference.event === event && preference.channel === 'email',
      );
      if (existing) {
        return next.map((preference) =>
          preference === existing
            ? { ...preference, cadence, enabled: cadence !== 'off' }
            : preference,
        );
      }
      return [
        ...next,
        {
          workspace: 'employer',
          event,
          channel: 'email',
          cadence,
          timezone: localTimezone(),
          enabled: cadence !== 'off',
        },
      ];
    });
  }

  async function savePreferences() {
    if (notificationsBusy) return;
    const editRevision = preferencesEditRevisionRef.current;
    setSaving('notifications');
    setError('');
    setSuccess('');
    try {
      const saved = await putEmployerNotificationPreferences(organizationId, preferences);
      if (editRevision === preferencesEditRevisionRef.current) {
        setPreferences(saved.length ? saved : preferences);
        preferencesDirtyRef.current = false;
        setPreferencesChanged(false);
        setSuccess('Notification preferences saved.');
      } else {
        preferencesDirtyRef.current = true;
        setSuccess('Notifications saved. Your newer changes are still unsaved.');
      }
      syncSettingsDirty();
    } catch (nextError) {
      setError(compactError(nextError, 'Couldn’t save your notification settings. Try again.'));
    } finally {
      setSaving('');
    }
  }

  return {
    preferences,
    setPreferences,
    preferencesLoading,
    setPreferencesLoading,
    preferencesRefreshing,
    preferencesLoadError,
    preferencesChanged,
    setPreferencesChanged,
    notificationsBusy,
    loadPreferences,
    preferenceFor,
    togglePreference,
    setCadence,
    savePreferences,
  };
}
