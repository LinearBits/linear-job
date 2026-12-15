import type { FormId } from './formIds';

export const formTemplateFiles: Record<FormId, string> = {
  AK_WORK_SEARCH_LOG: 'ak-work-search-log.pdf',
  AZ_UB101A: 'az-ub101a.pdf',
  CT_UI230: 'ct-ui230.pdf',
  GA_DOL2798: 'ga-dol2798.pdf',
  IL_ADJ034F: 'il-adj034f.pdf',
  IN_WORK_SEARCH_LOG: 'in-work-search-log.pdf',
  MA_FORM_1750: 'ma-form-1750.pdf',
  MI_UIA1583: 'mi-uia1583.pdf',
  ND_SFN58789: 'nd-sfn58789.pdf',
  NJ_WORK_SEARCH_RECORD: 'nj-work-search-record.pdf',
  NM_WORK_SEARCH_LOG: 'nm-work-search-log.pdf',
  NV_NUCS4482: 'nv-nucs4482.pdf',
  NY_WS5: 'ny-ws5.pdf',
  OK_OES622: 'ok-oes622.pdf',
  PA_UC304: 'pa-uc304.pdf',
  SD_FORM66: 'sd-form66.pdf',
  TN_TUC_LOG: 'tn-tuc-log.pdf',
  TX_BN900E: 'tx-bn900e.pdf',
  WA_EMS10313: 'wa-ems10313.pdf',
  WV_WORK_SEARCH_LOG: 'wv-work-search-log.pdf',
};

const assets = import.meta.glob<string>('../assets/*.pdf', { import: 'default', query: '?url' });

export function hasFormTemplate(id: FormId): boolean {
  return Boolean(assets[`../assets/${formTemplateFiles[id]}`]);
}

export async function loadFormTemplate(id: FormId): Promise<Uint8Array> {
  const loadUrl = assets[`../assets/${formTemplateFiles[id]}`];
  if (!loadUrl) throw new Error(`The ${id} form template is unavailable.`);
  const response = await fetch(await loadUrl());
  if (!response.ok) throw new Error(`Failed to load the ${id} form template (${response.status})`);
  return new Uint8Array(await response.arrayBuffer());
}
