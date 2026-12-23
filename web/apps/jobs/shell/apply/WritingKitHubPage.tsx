import { useEffect, useId, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { LayoutTemplateIcon, MailIcon, PackagePlusIcon, UserRoundIcon } from 'lucide-react';
import {
  JobsCommandRow,
  JobsSegmented,
  type JobsSegment,
} from '@jobs/design/components/JobsCommandRow';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { confirmLeaveUnsaved } from '@jobs/hooks/useUnsavedEdits';
import { CoverLettersPage } from './CoverLettersPage';
import { KitsPage } from './kits/KitsPage';
import { ProfileAnswersPage } from './ProfileAnswersPage';
import { TemplatesPage } from './templates/TemplatesPage';
import { allJobTemplates } from './templates/jobTemplates';
import { WritingKitToolbarProvider } from './writing-kit/WritingKitToolbar';
// Filter pills and their popovers (the pill's on-state and panel styles).
import '@jobs/shell/hub/shared/jobSearch.css';

type KitTabId = 'profile' | 'cover-letters' | 'templates' | 'kits';

const TABS: readonly (JobsSegment<KitTabId> & { to: string; subtitle: string })[] = [
  {
    id: 'profile',
    label: 'Profile & answers',
    to: JOBS_PATHS.applyProfile,
    icon: UserRoundIcon,
    subtitle: 'What autofill uses, and your reusable answers',
  },
  {
    id: 'cover-letters',
    label: 'Cover letters',
    to: JOBS_PATHS.applyCoverLetters,
    icon: MailIcon,
    subtitle: 'Write and keep letters for your kits',
  },
  {
    id: 'templates',
    label: 'Templates',
    to: JOBS_PATHS.applyTemplates,
    icon: LayoutTemplateIcon,
    badge: allJobTemplates().length,
    subtitle: 'Emails, answers and snippets ready to fill in',
  },
  {
    id: 'kits',
    label: 'Application kits',
    to: JOBS_PATHS.applyKits,
    icon: PackagePlusIcon,
    subtitle: 'One job description in; résumé, letter and follow-up out',
  },
];

function resolveTabId(pathname: string): KitTabId {
  if (pathname.startsWith(JOBS_PATHS.applyCoverLetters)) return 'cover-letters';
  if (pathname.startsWith(JOBS_PATHS.applyTemplates)) return 'templates';
  if (pathname.startsWith(JOBS_PATHS.applyKits)) return 'kits';
  return 'profile';
}

/**
 * Writing Kit: Profile & answers, Cover letters and Templates as one page with
 * a view switch in its command row. Deep links (`/apply/profile`,
 * `/apply/cover-letters`, `/apply/templates`) and anchors (`#answers`,
 * `?family=`, `?t=`) keep working; each view lifts its own search, filters and
 * primary action into the same row through the toolbar slot.
 */
export function WritingKitHubPage() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const baseId = useId();
  const activeId = resolveTabId(pathname);
  const active = TABS.find((tab) => tab.id === activeId) ?? TABS[0]!;
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const viewsRef = useRef<HTMLDivElement>(null);

  // On a phone the view switch scrolls sideways; bring the open view's tab into
  // sight (opening /apply/kits would otherwise show three other tabs and no current one).
  useEffect(() => {
    const list = viewsRef.current?.querySelector<HTMLElement>('[role="tablist"]');
    const tab = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!list || !tab || list.scrollWidth <= list.clientWidth) return;
    const listBox = list.getBoundingClientRect();
    const tabBox = tab.getBoundingClientRect();
    list.scrollLeft += tabBox.left - listBox.left - (listBox.width - tabBox.width) / 2;
  }, [activeId]);

  return (
    <div className="space-y-3">
      <JobsCommandRow
        title="Writing Kit"
        hue="indigo"
        headingLevel={2}
        subtitle={active.subtitle}
        views={
          <div ref={viewsRef} className="contents">
            <JobsSegmented
              label="Writing kit views"
              className="max-w-full overflow-x-auto [scrollbar-width:none]"
              value={activeId}
              options={TABS}
              idPrefix={baseId}
              onChange={(id) => {
                const next = TABS.find((tab) => tab.id === id);
                if (next && id !== activeId && confirmLeaveUnsaved()) void navigate(next.to);
              }}
            />
          </div>
        }
        actions={<div ref={setSlot} className="contents" />}
      />

      <div
        id={`${baseId}-panel-${activeId}`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${activeId}`}
      >
        <WritingKitToolbarProvider value={slot}>
          {activeId === 'cover-letters' ? (
            <CoverLettersPage />
          ) : activeId === 'templates' ? (
            <TemplatesPage />
          ) : activeId === 'kits' ? (
            <KitsPage />
          ) : (
            <ProfileAnswersPage />
          )}
        </WritingKitToolbarProvider>
      </div>
    </div>
  );
}
