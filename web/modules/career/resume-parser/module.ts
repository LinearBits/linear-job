import { LayoutTemplateIcon, ScanTextIcon } from 'lucide-react';
import { defineModule } from '@linearbits/sdk';

/**
 * Résumé parser: upload or paste a résumé, parse it with the configured LLM
 * reader (`readResumeFile`), review readiness, correct the details, and export
 * a classic résumé or CV. Its screens live in Linear Jobs (`apps/jobs/shell/resume-parser`);
 * with the ERP on, a parsed résumé is handed to Recruitment's intake to file
 * as an applicant.
 */
export default defineModule({
  id: 'resume-parser',
  suite: 'kernel',
  title: 'Résumé Parser',
  description:
    'Turn résumés into structured candidate details, readiness insights, and polished CVs.',
  icon: ScanTextIcon,
  category: 'Career',
  order: 20,
  scope: 'both',
  featureFlag: 'jobs',
  access: 'jobs',
  backendModules: [],
  basePath: '/jobs/resumes',
  pages: [
    { path: '', href: '/jobs/resumes?view=parser', title: 'Parser', icon: ScanTextIcon },
    {
      path: 'templates',
      href: '/jobs/resumes?view=templates',
      title: 'Templates',
      icon: LayoutTemplateIcon,
    },
  ],
});
