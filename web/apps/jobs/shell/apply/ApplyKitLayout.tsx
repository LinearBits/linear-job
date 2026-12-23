import { Suspense } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import {
  FileTextIcon,
  FolderLockIcon,
  LayoutTemplateIcon,
  MailIcon,
  PackagePlusIcon,
  SendIcon,
  SparklesIcon,
  UserCheckIcon,
  Wand2Icon,
} from 'lucide-react';
import { Skeleton } from '@linearbits/design/components';
import { ProductAuthGate } from '@/shell/auth/ProductAuthGate';
import { useAuth } from '@/platform/session/authContext';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { JobsRedirect } from '@jobs/shell/layout/JobsRedirect';
import { JobsSectionFrame } from '@jobs/shell/layout/JobsSectionFrame';

function guestGateCopy(pathname: string) {
  if (pathname.startsWith(JOBS_PATHS.applyProfile)) {
    return {
      icon: <UserCheckIcon className="h-6 w-6" strokeWidth={1.5} />,
      eyebrow: 'Profile & answers',
      title: 'Save your applicant details and screening answers',
      lede: 'Keep contact info, work authorization, links, and reusable answers synced across your account for faster applications.',
      features: [
        { icon: <UserCheckIcon className="h-4 w-4" />, label: 'Contact & work-auth details' },
        { icon: <FolderLockIcon className="h-4 w-4" />, label: 'Reusable answer library' },
        { icon: <SendIcon className="h-4 w-4" />, label: 'One-click copy on portals' },
      ],
    };
  }
  if (pathname.startsWith(JOBS_PATHS.applyCoverLetters)) {
    return {
      icon: <MailIcon className="h-6 w-6" strokeWidth={1.5} />,
      eyebrow: 'Cover letters',
      title: 'Draft and tailor cover letters for every role',
      lede: 'Write once, reuse your best paragraphs, and save tailored versions tied directly to tracked applications.',
      features: [
        { icon: <FileTextIcon className="h-4 w-4" />, label: 'Saved cover letter drafts' },
        { icon: <Wand2Icon className="h-4 w-4" />, label: 'Role-specific tailoring' },
        { icon: <MailIcon className="h-4 w-4" />, label: 'Linked to pipeline entries' },
      ],
    };
  }
  if (pathname.startsWith(JOBS_PATHS.applyTemplates)) {
    return {
      icon: <LayoutTemplateIcon className="h-6 w-6" strokeWidth={1.5} />,
      eyebrow: 'Templates',
      title: 'Start from proven hiring and outreach templates',
      lede: 'Save personal templates for cover letters, recruiter outreach, thank-you notes, and follow-ups.',
      features: [
        {
          icon: <LayoutTemplateIcon className="h-4 w-4" />,
          label: 'Outreach & follow-up starters',
        },
        { icon: <MailIcon className="h-4 w-4" />, label: 'Thank-you & offer scripts' },
        { icon: <FileTextIcon className="h-4 w-4" />, label: 'Reusable variable placeholders' },
      ],
    };
  }
  if (pathname.startsWith(JOBS_PATHS.applyKits)) {
    return {
      icon: <PackagePlusIcon className="h-6 w-6" strokeWidth={1.5} />,
      eyebrow: 'Application kits',
      title: 'Bundle a tailored résumé and letter per role',
      lede: 'Build role-specific application kits and review every detail before you apply.',
      features: [
        { icon: <PackagePlusIcon className="h-4 w-4" />, label: 'One kit per job description' },
        { icon: <FileTextIcon className="h-4 w-4" />, label: 'Paired résumé & cover letter' },
        { icon: <Wand2Icon className="h-4 w-4" />, label: 'Pre-submit keyword checklist' },
      ],
    };
  }
  return {
    icon: <SparklesIcon className="h-6 w-6" strokeWidth={1.5} />,
    eyebrow: 'AI Apply',
    title: 'Apply faster without giving up control',
    lede: 'Keep your applicant details, screening answers, and cover letters in one place. Build a kit for each role and review it before anything is sent.',
    features: [
      { icon: <Wand2Icon className="h-4 w-4" />, label: 'Queue & review before submit' },
      { icon: <SendIcon className="h-4 w-4" />, label: 'Assisted and email apply' },
      { icon: <FolderLockIcon className="h-4 w-4" />, label: 'Saved site accounts & rules' },
    ],
  };
}

/**
 * Apply Kit: AI Apply (queue, activity, setup) and the Writing Kit
 * (profile & answers, cover letters, templates, kits) — everything that goes
 * into an application and the agent that submits the jobs the candidate approves.
 */
export function ApplyKitLayout() {
  const signedIn = useSignedIn();
  const { loading, userId, impersonating } = useAuth();
  const { pathname } = useLocation();
  if ((pathname.replace(/\/+$/, '') || '/') === JOBS_PATHS.apply) {
    return <JobsRedirect to={JOBS_PATHS.applyAI} />;
  }
  const gated = !loading && !signedIn;
  const accountKey = `${userId ?? 'anon'}:${impersonating ? 'imp' : 'self'}`;
  const gate = guestGateCopy(pathname);

  return (
    <JobsSectionFrame title="Apply Kit" width="wide">
      {loading ? (
        <Skeleton className="h-64 w-full" />
      ) : gated ? (
        <ProductAuthGate
          variant="pipeline"
          icon={gate.icon}
          eyebrow={gate.eyebrow}
          title={gate.title}
          lede={gate.lede}
          features={gate.features}
        />
      ) : (
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          <Outlet key={accountKey} />
        </Suspense>
      )}
    </JobsSectionFrame>
  );
}
