// Body of the job-title hover popover: role header and search shortcut.

import { Link } from 'react-router-dom';
import { ArrowRightIcon } from 'lucide-react';
import { AnalysisDebugFooter } from '@jobs/components/AnalysisDebugFooter';
import { searchPath } from '@jobs/jobsPaths';
import { roleIcon } from './entityIcons';
import { intelCtaClass } from './intelUi';

export function TitleIntelCard({ title }: { title: string }) {
  const HeaderIcon = roleIcon(null);

  return (
    <div className="w-full">
      <div className="flex items-start gap-2.5 border-b border-edge px-3.5 py-2.5">
        <HeaderIcon className="mt-0.5 h-4 w-4 shrink-0 text-ink3" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[length:var(--fs-sm)] font-semibold tracking-[-0.01em] text-ink">
            {title}
          </p>
          <p className="mt-0.5 text-[length:var(--fs-2xs)] text-ink3">Tech role</p>
        </div>
      </div>

      <div className="space-y-2.5 px-3 py-2.5">
        <Link to={searchPath(`?q=${encodeURIComponent(title)}`)} className={intelCtaClass}>
          Search “{title}” jobs
          <ArrowRightIcon className="h-3 w-3" aria-hidden />
        </Link>

        <AnalysisDebugFooter
          method="Résumé title entity"
          detail="Links directly to role search for this job title."
        />
      </div>
    </div>
  );
}
