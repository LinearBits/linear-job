import {
  accountLocalKey,
  createModuleStateStore,
  readAccountLocalItem,
} from '@/lib/persistence/moduleState';
import { DEFAULT_TEMPLATE_ID, RESUME_TEMPLATES } from './catalog';
import { RESUME_WIDGET_IDS, type ResumeWidgetId } from './types';

const RESUME_TEMPLATE_PREFS_CLOUD_EXTENSION = 'erp-resume-parser';
export const EXPORT_PREFERENCES_KEY = 'lb.erp.resume-parser.export-preferences';
export const EXPORT_PREFERENCES_EVENT = 'lb.erp.resume-parser.export-preferences';
const stateStore = createModuleStateStore(RESUME_TEMPLATE_PREFS_CLOUD_EXTENSION);

export interface ExportPreferences {
  templateId: string;
  widgetIds: ResumeWidgetId[];
}

export const DEFAULT_EXPORT_PREFERENCES: ExportPreferences = {
  templateId: DEFAULT_TEMPLATE_ID,
  widgetIds: [...RESUME_WIDGET_IDS],
};

function availableStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function isWidgetId(value: unknown): value is ResumeWidgetId {
  return typeof value === 'string' && RESUME_WIDGET_IDS.includes(value as ResumeWidgetId);
}

export function normalizeExportPreferences(value: unknown): ExportPreferences {
  if (!value || typeof value !== 'object') return { ...DEFAULT_EXPORT_PREFERENCES };
  const candidate = value as Partial<ExportPreferences>;
  const templateId = RESUME_TEMPLATES.some((template) => template.id === candidate.templateId)
    ? candidate.templateId!
    : DEFAULT_TEMPLATE_ID;
  const widgetIds = Array.isArray(candidate.widgetIds)
    ? [...new Set(candidate.widgetIds.filter(isWidgetId))]
    : [...RESUME_WIDGET_IDS];
  return { templateId, widgetIds };
}

export function readExportPreferences(
  storage: Storage | null = availableStorage(),
): ExportPreferences {
  if (!storage) return { ...DEFAULT_EXPORT_PREFERENCES };
  try {
    if (storage.getItem(accountLocalKey(EXPORT_PREFERENCES_KEY)) === null) {
      stateStore.hydrate<unknown>('export-preferences.v1', (remote, accountId) => {
        const key = accountLocalKey(EXPORT_PREFERENCES_KEY, accountId);
        if (storage.getItem(key) !== null) return;
        const hydrated = normalizeExportPreferences(remote);
        try {
          storage.setItem(key, JSON.stringify(hydrated));
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent(EXPORT_PREFERENCES_EVENT, { detail: hydrated }));
          }
        } catch {
          // ignore
        }
      });
    }
    const current = readAccountLocalItem(storage, EXPORT_PREFERENCES_KEY);
    return current === null
      ? { ...DEFAULT_EXPORT_PREFERENCES }
      : normalizeExportPreferences(JSON.parse(current));
  } catch {
    return { ...DEFAULT_EXPORT_PREFERENCES };
  }
}

export function writeExportPreferences(
  preferences: ExportPreferences,
  storage: Storage | null = availableStorage(),
): ExportPreferences {
  const normalized = normalizeExportPreferences(preferences);
  try {
    storage?.setItem(accountLocalKey(EXPORT_PREFERENCES_KEY), JSON.stringify(normalized));
  } catch {
    return normalized;
  }
  stateStore.scheduleWrite('export-preferences.v1', normalized);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EXPORT_PREFERENCES_EVENT, { detail: normalized }));
  }
  return normalized;
}
