import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useRegisterStudioInspector } from '@jobs/shell/studio/JobsStudioContext';

function DockedPreview({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  useRegisterStudioInspector({
    id: 'job-search-preview',
    title: '',
    revision: 0,
    render: () => <div ref={setHost} />,
  });
  return host ? createPortal(children, host) : null;
}

export function JobPreview({ docked, children }: { docked: boolean; children: ReactNode }) {
  const panel = (
    <aside
      aria-label="Quick job preview"
      className={
        docked
          ? 'flex min-w-0 flex-col gap-3 py-2'
          : 'jobs-card jobs-job-preview sticky top-[calc(var(--jobs-deck-h,0px)+0.75rem)] hidden flex-col gap-3 p-4 xl:flex'
      }
    >
      {children}
    </aside>
  );
  return docked ? <DockedPreview>{panel}</DockedPreview> : panel;
}
