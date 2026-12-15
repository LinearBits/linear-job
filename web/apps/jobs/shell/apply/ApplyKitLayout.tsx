import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { FolderLock, Send, Sparkles, Wand2 } from 'lucide-react';
import { Skeleton } from '@linearbits/design/components';
import { ProductAuthGate } from '@/shell/auth/ProductAuthGate';
import { useAuth } from '@/platform/session/authContext';
import { JOBS_SECTION_TABS } from '@jobs/jobsPaths';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JobsSectionFrame } from '@jobs/shell/layout/JobsSectionFrame';

/**
 * Apply Kit: AI Apply (match deck, queue, activity, setup) and the Writing Kit
 * (profile & answers, cover letters, templates) — everything that goes into an
 * application and the agent that submits the jobs the candidate approves.
 */
export function ApplyKitLayout() {
  const signedIn = useSignedIn();
  const { loading, userId, impersonating } = useAuth();
  const gated = !loading && !signedIn;
  const accountKey = `${userId ?? 'anon'}:${impersonating ? 'imp' : 'self'}`;

  return (
    <JobsSectionFrame
      title="Apply Kit"
      {...(gated || loading ? {} : { tabs: JOBS_SECTION_TABS.apply })}
      width="wide"
    >
      {loading ? (
        <Skeleton className="h-64 w-full" />
      ) : gated ? (
        <ProductAuthGate
          variant="pipeline"
          icon={<Sparkles className="h-6 w-6" strokeWidth={1.5} />}
          eyebrow="Auto-apply"
          title="Apply faster without giving up control"
          lede="Keep your applicant details, screening answers, and cover letters in one place. Build a kit for each role and review it before anything is sent."
          features={[
            { icon: <Wand2 className="h-4 w-4" />, label: 'A kit for every posting' },
            { icon: <Send className="h-4 w-4" />, label: 'Assisted and email apply' },
            { icon: <FolderLock className="h-4 w-4" />, label: 'Reusable answer library' },
          ]}
        />
      ) : (
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          <Outlet key={accountKey} />
        </Suspense>
      )}
    </JobsSectionFrame>
  );
}
