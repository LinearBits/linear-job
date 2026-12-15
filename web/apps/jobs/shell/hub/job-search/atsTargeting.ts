export interface AtsInfo {
  name: string;
  /** Short, actionable tips tuned to how this ATS parses résumés. */
  tips: string[];
}

// Baseline advice that holds for every ATS — appended to each platform's list.
const UNIVERSAL_TIPS = [
  'Use a single-column, text-based layout — no tables, columns, images, or text boxes.',
  'Mirror the job description’s exact keywords (skills, tools, titles) where they’re true.',
  'Submit a clean .docx or text-based PDF, not a scanned or image export.',
];

// Detected from the employer's apply-URL host. Ordered most-specific first.
const ATS_PATTERNS: { match: RegExp; name: string; tips: string[] }[] = [
  {
    match: /greenhouse\.io|grnh\.se|boards\.greenhouse/,
    name: 'Greenhouse',
    tips: ['Greenhouse parses PDFs reliably — a clean text PDF or .docx both work well.'],
  },
  {
    match: /lever\.co|jobs\.lever/,
    name: 'Lever',
    tips: [
      'Lever auto-extracts your résumé into fields — keep standard section headings so they map cleanly.',
    ],
  },
  {
    match: /myworkdayjobs\.com|workday/,
    name: 'Workday',
    tips: [
      'Workday parses your résumé into structured fields, then lets you edit — review the auto-filled work history for mistakes.',
      'Standard headings (Experience, Education, Skills) parse far better than creative ones.',
    ],
  },
  {
    match: /icims\.com/,
    name: 'iCIMS',
    tips: [
      'iCIMS is strict on formatting — avoid headers/footers and keep dates in a consistent MM/YYYY format.',
    ],
  },
  {
    match: /taleo\.net|tbe\.taleo|taleo/,
    name: 'Taleo',
    tips: [
      'Taleo is one of the least forgiving parsers — prefer .docx, avoid special characters, and keep it strictly single-column.',
      'Spell out acronyms at least once (e.g. “Search Engine Optimization (SEO)”).',
    ],
  },
  {
    match: /ashbyhq\.com|jobs\.ashby/,
    name: 'Ashby',
    tips: ['Ashby handles modern PDFs well — keyword coverage matters more than formatting here.'],
  },
  {
    match: /smartrecruiters\.com/,
    name: 'SmartRecruiters',
    tips: [
      'SmartRecruiters parses résumés into a profile — keep contact info in the body, not a header/footer.',
    ],
  },
  {
    match: /jobvite\.com/,
    name: 'Jobvite',
    tips: [
      'Jobvite favors standard headings and clean bullet points — avoid graphics and multi-column layouts.',
    ],
  },
  {
    match: /workable\.com/,
    name: 'Workable',
    tips: [
      'Workable extracts skills and history automatically — list skills as plain text, not in a graphic.',
    ],
  },
  {
    match: /bamboohr\.com/,
    name: 'BambooHR',
    tips: ['BambooHR is lightweight — a clean, keyword-aligned résumé passes easily.'],
  },
  {
    match: /breezy\.hr/,
    name: 'Breezy',
    tips: ['Breezy parses standard formats well — focus on matching the role’s keywords.'],
  },
  {
    match: /eightfold\.ai|apply\.careers\.microsoft\.com|explore\.jobs\.netflix\.net/,
    name: 'Eightfold',
    tips: [
      'Eightfold matches your résumé to roles by skills — name the tools and skills you used in each job, not just in a summary.',
    ],
  },
  {
    match: /successfactors\.(?:com|eu)|jobs2web\.com/,
    name: 'SAP SuccessFactors',
    tips: [
      'SuccessFactors copies your résumé into a candidate profile — re-check job titles, dates and education after upload.',
    ],
  },
  {
    match: /oraclecloud\.com/,
    name: 'Oracle Recruiting',
    tips: [
      'Oracle Recruiting parses your résumé into profile fields — check the imported job titles and dates before you submit.',
    ],
  },
  {
    match: /recruitee\.com/,
    name: 'Recruitee',
    tips: [
      'Recruitee handles PDFs and .docx — keep a conventional structure for reliable parsing.',
    ],
  },
];

/**
 * Best-effort detection of the ATS an employer uses, from the apply-URL host.
 * Returns null when the platform can't be recognized (e.g. a company career page).
 */
export function detectAts(url: string | undefined | null): AtsInfo | null {
  if (!url) return null;
  const u = url.toLowerCase();
  for (const p of ATS_PATTERNS) {
    if (p.match.test(u)) return { name: p.name, tips: [...p.tips, ...UNIVERSAL_TIPS] };
  }
  return null;
}
