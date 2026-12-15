import { useCallback, useEffect, useState } from 'react';
import { subscribeAccountSession } from '@/lib/session/accountSession';
import { getResumeTemplate } from './catalog';
import {
  EXPORT_PREFERENCES_EVENT,
  readExportPreferences,
  writeExportPreferences,
  type ExportPreferences,
} from './preferences';
import type { ResumeTemplate } from './types';

export function useExportPreferences(): [
  ExportPreferences,
  (preferences: ExportPreferences) => void,
] {
  const [preferences, setPreferences] = useState<ExportPreferences>(() => readExportPreferences());

  useEffect(() => {
    const sync = () => setPreferences(readExportPreferences());
    window.addEventListener('storage', sync);
    window.addEventListener(EXPORT_PREFERENCES_EVENT, sync);
    const stopAccountWatch = subscribeAccountSession(sync);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener(EXPORT_PREFERENCES_EVENT, sync);
      stopAccountWatch();
    };
  }, []);

  const update = useCallback((next: ExportPreferences) => {
    setPreferences(writeExportPreferences(next));
  }, []);

  return [preferences, update];
}

/** The template every download uses, and a way to choose another. */
export function useActiveTemplate(): {
  readonly preferences: ExportPreferences;
  readonly template: ResumeTemplate;
  readonly choose: (templateId: string) => void;
} {
  const [preferences, setPreferences] = useExportPreferences();
  const choose = useCallback(
    (templateId: string) => setPreferences({ ...preferences, templateId }),
    [preferences, setPreferences],
  );
  return { preferences, template: getResumeTemplate(preferences.templateId), choose };
}
