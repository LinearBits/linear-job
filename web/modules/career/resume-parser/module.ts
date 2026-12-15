import { LayoutTemplate, ScanText } from 'lucide-react';
import { defineModule } from '@linearbits/sdk';

/**
 * Résumé parser: upload or paste a résumé, analyze it with an in-browser
 * model, review readiness, correct the details, and export a classic résumé
 * or CV. Its screens live in Linear Jobs (`apps/jobs/shell/resume-parser`);
 * with the ERP on, a parsed résumé is handed to Recruitment's intake to file
 * as an applicant.
 */
export default defineModule({
  id: 'resume-parser',
  suite: 'kernel',
  title: 'Résumé Parser',
  description:
    'Turn résumés into structured candidate details, readiness insights, and polished CVs.',
  icon: ScanText,
  category: 'Career',
  order: 20,
  scope: 'both',
  featureFlag: 'jobs',
  access: 'jobs',
  backendModules: [],
  basePath: '/jobs/resume-parser',
  pages: [
    { path: '', href: '/jobs/resume-parser', title: 'Parser', icon: ScanText },
    {
      path: 'templates',
      href: '/jobs/resume-parser/templates',
      title: 'Templates',
      icon: LayoutTemplate,
    },
  ],
});
