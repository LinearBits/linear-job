// Canonical ATS hostname & adapter registry shared by fill.js, ai-apply-page.js,
// and backend/jobs/ats_registry.go.
// registerAtsRegistry is a self-contained pageDep registrar serialized by
// chrome.scripting.executeScript — do not reference module-scope bindings inside it.
export function registerAtsRegistry() {
  const ns = (globalThis.__ljPage = globalThis.__ljPage || {});
  if (ns.isKnownAtsHost && ns.getAtsAdapter) return ns;
  const ADAPTERS = [
    { id: 'linearbits', label: 'LinearBits Hiring', tier: 'native', suffixes: ['linearbits.com'] },
    { id: 'greenhouse', label: 'Greenhouse', tier: 'full', suffixes: ['greenhouse.io', 'grnh.se'] },
    { id: 'lever', label: 'Lever', tier: 'full', suffixes: ['lever.co'] },
    { id: 'ashby', label: 'Ashby', tier: 'full', suffixes: ['ashbyhq.com'] },
    { id: 'workday', label: 'Workday', tier: 'full', suffixes: ['myworkdayjobs.com', 'myworkdaysite.com'] },
    { id: 'smartrecruiters', label: 'SmartRecruiters', tier: 'full', suffixes: ['smartrecruiters.com'] },
    { id: 'bamboohr', label: 'BambooHR', tier: 'full', suffixes: ['bamboohr.com'] },
    { id: 'workable', label: 'Workable', tier: 'full', suffixes: ['workable.com'] },
    { id: 'rippling', label: 'Rippling ATS', tier: 'full', suffixes: ['rippling.com'] },
    { id: 'icims', label: 'iCIMS', tier: 'assisted', suffixes: ['icims.com'] },
    { id: 'taleo', label: 'Oracle Taleo', tier: 'assisted', suffixes: ['taleo.net'] },
    { id: 'oraclehcm', label: 'Oracle Cloud HCM', tier: 'assisted', suffixes: ['oraclecloud.com'] },
    {
      id: 'successfactors',
      label: 'SAP SuccessFactors',
      tier: 'assisted',
      suffixes: ['successfactors.com', 'successfactors.eu', 'sapsf.com', 'sapsf.eu'],
    },
    { id: 'jobvite', label: 'Jobvite', tier: 'assisted', suffixes: ['jobvite.com'] },
    { id: 'breezy', label: 'Breezy HR', tier: 'full', suffixes: ['breezy.hr'] },
    { id: 'recruitee', label: 'Recruitee', tier: 'full', suffixes: ['recruitee.com'] },
    { id: 'personio', label: 'Personio', tier: 'full', suffixes: ['personio.de', 'personio.com'] },
    { id: 'pinpoint', label: 'Pinpoint', tier: 'full', suffixes: ['pinpointhq.com'] },
    { id: 'dover', label: 'Dover', tier: 'full', suffixes: ['dover.com', 'dover.io'] },
    { id: 'gem', label: 'Gem', tier: 'full', suffixes: ['gem.com'] },
    { id: 'eightfold', label: 'Eightfold AI', tier: 'assisted', suffixes: ['eightfold.ai'] },
    { id: 'jazzhr', label: 'JazzHR', tier: 'full', suffixes: ['applytojob.com'] },
    { id: 'teamtailor', label: 'Teamtailor', tier: 'full', suffixes: ['teamtailor.com'] },
    { id: 'comeet', label: 'Comeet', tier: 'full', suffixes: ['comeet.com'] },
  ];
  const BOARD_RE = /(^|\.)(ziprecruiter\.com|glassdoor\.[a-z]+(?:\.[a-z]+)?|indeed\.com)$/i;
  ns.getAtsAdapter = function getAtsAdapter(hostname) {
    const host = String(hostname || '')
      .trim()
      .toLowerCase();
    if (!host) return null;
    for (const adapter of ADAPTERS) {
      for (const suffix of adapter.suffixes) {
        if (host === suffix || host.endsWith('.' + suffix)) return adapter;
      }
    }
    return null;
  };
  ns.isKnownAtsHost = function isKnownAtsHost(hostname) {
    const host = String(hostname || '')
      .trim()
      .toLowerCase();
    if (!host) return false;
    return Boolean(ns.getAtsAdapter(host)) || BOARD_RE.test(host);
  };
  ns.atsAdapters = ADAPTERS;
  return ns;
}
registerAtsRegistry.isPageDep = true;
registerAtsRegistry.provides = '__ljPage.isKnownAtsHost';

export function isKnownAtsHost(hostname) {
  return registerAtsRegistry().isKnownAtsHost(hostname);
}

export function getAtsAdapter(hostname) {
  return registerAtsRegistry().getAtsAdapter(hostname);
}

export function listAtsAdapters() {
  return registerAtsRegistry().atsAdapters.slice();
}
