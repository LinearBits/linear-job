import type { FormId } from '../stateRegistry';
import type { OfficialFormAdapter } from '../formAdapter';

/**
 * Lazy adapter registry — each entry dynamic-imports its module (and thereby
 * its bundled PDF asset) only when that state's official form is exported, so
 * neither the templates nor pdf-lib land in the main bundle.
 */
const ADAPTER_LOADERS: Record<FormId, () => Promise<OfficialFormAdapter>> = {
  AK_WORK_SEARCH_LOG: () => import('./ak-work-search-log').then((m) => m.akAdapter),
  AZ_UB101A: () => import('./az-ub101a').then((m) => m.azAdapter),
  CT_UI230: () => import('./ct-ui230').then((m) => m.ctUi230Adapter),
  GA_DOL2798: () => import('./ga-dol2798').then((m) => m.gaAdapter),
  IL_ADJ034F: () => import('./il-adj034f').then((m) => m.ilAdj034fAdapter),
  IN_WORK_SEARCH_LOG: () => import('./in-work-search-log').then((m) => m.inAdapter),
  MA_FORM_1750: () => import('./ma-form-1750').then((m) => m.maAdapter),
  MI_UIA1583: () => import('./mi-uia1583').then((m) => m.miAdapter),
  ND_SFN58789: () => import('./nd-sfn58789').then((m) => m.ndAdapter),
  NJ_WORK_SEARCH_RECORD: () => import('./nj-work-search-record').then((m) => m.njAdapter),
  NM_WORK_SEARCH_LOG: () => import('./nm-work-search-log').then((m) => m.nmAdapter),
  NV_NUCS4482: () => import('./nv-nucs4482').then((m) => m.nvAdapter),
  NY_WS5: () => import('./ny-ws5').then((m) => m.nyAdapter),
  OK_OES622: () => import('./ok-oes622').then((m) => m.okAdapter),
  PA_UC304: () => import('./pa-uc304').then((m) => m.paAdapter),
  SD_FORM66: () => import('./sd-form66').then((m) => m.sdAdapter),
  TN_TUC_LOG: () => import('./tn-tuc-log').then((m) => m.tnAdapter),
  TX_BN900E: () => import('./tx-bn900e').then((m) => m.txAdapter),
  WA_EMS10313: () => import('./wa-ems10313').then((m) => m.waAdapter),
  WV_WORK_SEARCH_LOG: () => import('./wv-work-search-log').then((m) => m.wvAdapter),
};

export function loadFormAdapter(id: FormId): Promise<OfficialFormAdapter> {
  return ADAPTER_LOADERS[id]();
}

/**
 * Per-copy capacity for the preview's copy count, without loading the adapter
 * module (and its PDF asset) just to read three values. Must stay in sync with
 * each adapter's own `weeksPerCopy` / `rowsPerWeek` / `printsWeekEnding`.
 */
export const FORM_CAPACITY: Record<
  FormId,
  { weeksPerCopy: number; rowsPerWeek: number; printsWeekEnding: boolean }
> = {
  AK_WORK_SEARCH_LOG: { weeksPerCopy: 1, rowsPerWeek: 6, printsWeekEnding: false },
  AZ_UB101A: { weeksPerCopy: 1, rowsPerWeek: 14, printsWeekEnding: false },
  CT_UI230: { weeksPerCopy: 1, rowsPerWeek: 3, printsWeekEnding: true },
  GA_DOL2798: { weeksPerCopy: 1, rowsPerWeek: 3, printsWeekEnding: false },
  IL_ADJ034F: { weeksPerCopy: 6, rowsPerWeek: 5, printsWeekEnding: true },
  IN_WORK_SEARCH_LOG: { weeksPerCopy: 1, rowsPerWeek: 3, printsWeekEnding: true },
  MA_FORM_1750: { weeksPerCopy: 1, rowsPerWeek: 3, printsWeekEnding: true },
  MI_UIA1583: { weeksPerCopy: 2, rowsPerWeek: 2, printsWeekEnding: true },
  ND_SFN58789: { weeksPerCopy: 1, rowsPerWeek: 8, printsWeekEnding: false },
  NJ_WORK_SEARCH_RECORD: { weeksPerCopy: 1, rowsPerWeek: 20, printsWeekEnding: false },
  NM_WORK_SEARCH_LOG: { weeksPerCopy: 1, rowsPerWeek: 8, printsWeekEnding: false },
  NV_NUCS4482: { weeksPerCopy: 1, rowsPerWeek: 10, printsWeekEnding: false },
  NY_WS5: { weeksPerCopy: 1, rowsPerWeek: 5, printsWeekEnding: true },
  OK_OES622: { weeksPerCopy: 1, rowsPerWeek: 10, printsWeekEnding: false },
  PA_UC304: { weeksPerCopy: 1, rowsPerWeek: 3, printsWeekEnding: true },
  SD_FORM66: { weeksPerCopy: 12, rowsPerWeek: 1, printsWeekEnding: false },
  TN_TUC_LOG: { weeksPerCopy: 1, rowsPerWeek: 3, printsWeekEnding: true },
  TX_BN900E: { weeksPerCopy: 1, rowsPerWeek: 5, printsWeekEnding: true },
  WA_EMS10313: { weeksPerCopy: 1, rowsPerWeek: 3, printsWeekEnding: true },
  WV_WORK_SEARCH_LOG: { weeksPerCopy: 1, rowsPerWeek: 4, printsWeekEnding: false },
};
