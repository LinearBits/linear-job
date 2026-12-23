import type { ReactNode } from 'react';
import { GaugeIcon, MicIcon, MessagesSquareIcon, SparklesIcon } from 'lucide-react';
import { ProductAuthGate } from '@/shell/auth/ProductAuthGate';
import { useAuthOptional } from '@/platform/session/authContext';
import { JobsPageFallback } from '@jobs/shell/layout/JobsPageFallback';

/**
 * Mock interviews live on the account (questions, answers and scores are saved
 * server-side), so a guest gets the sign-in page instead of a "sign in
 * required" error under an empty form. Rendered without an auth provider (tests,
 * isolated previews) it shows its children.
 */
export function MockInterviewsGate({ children }: { children: ReactNode }) {
  const auth = useAuthOptional();
  if (!auth) return <>{children}</>;
  if (auth.loading) return <JobsPageFallback label="Loading mock interviews…" />;
  const signedIn = auth.configured && Boolean(auth.userId) && !auth.isAnonymous;
  if (signedIn) return <>{children}</>;
  return (
    <ProductAuthGate
      variant="pipeline"
      icon={<MessagesSquareIcon className="h-6 w-6" strokeWidth={1.5} />}
      eyebrow="Mock interviews"
      title="Practice for the interview you have coming up"
      lede="Sign in and get questions written for your résumé and the role, then feedback and a stronger version of every answer."
      features={[
        { icon: <SparklesIcon className="h-4 w-4" />, label: 'Questions for your role' },
        { icon: <MicIcon className="h-4 w-4" />, label: 'Type or speak your answers' },
        { icon: <GaugeIcon className="h-4 w-4" />, label: 'A score and tips for each answer' },
      ]}
    />
  );
}
