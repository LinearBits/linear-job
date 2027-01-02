import { useEffect, useMemo, useRef, useState } from 'react';
import { BadgeCheckIcon, HistoryIcon, KeyRoundIcon, Link2Icon, UsersIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { confirmDiscard } from '@jobs/hooks/confirmDiscard';
import { hasUnsavedEdits } from '@jobs/hooks/useUnsavedEdits';
import { useEntitlements } from '@/shell/jobsHostSeam';
import { useAiApplyPlan } from '@jobs/hooks/useAiApplyPlan';
import { useToast } from '@linearbits/shared/ui/toast';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import {
  companionCanOpenJob,
  encodeCompanionResumeId,
  openJobWithCompanion,
} from '@jobs/shell/hub/shared/companionCapabilities';
import {
  updateApplication,
  type Application,
  type ApplicationPatch,
  type ApplicationStatus,
} from '@jobs/shell/jobs/data/jobsApi';
import { RoleFastTrackPlaybookPanel } from '@jobs/shell/hub/shared/RoleFastTrackPlaybookPanel';
import { ApplicationLeadMetadataPanel } from './ApplicationLeadMetadataPanel';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { JOBS_PATHS, jobsHref } from '@jobs/jobsPaths';
import { CompanyAvatar } from '@jobs/shell/hub/shared/hubUi';
import { ApplicationDetailFeatures } from './ApplicationWorkspaceFeatures';
import { stageOf } from '@jobs/shell/hub/applications/pipelineMeta';
import { SideSheet } from '../SideSheet';
import { useSchedulingAvailable } from '../useSchedulingAvailable';
import { downloadInterviewIcs } from '../interviews/interviewIcs';
import { ApplicationContactsPanel } from './ApplicationContactsPanel';
import { ApplicationMailPanel } from './ApplicationMailPanel';
import { ApplicationPortalCard } from './ApplicationPortalCard';
import { ApplicationLinkList } from './ApplicationNotesView';
import { useApplicationPosting } from './useApplicationPosting';
import { ApplicationResumePicker } from './ApplicationResumePicker';
import { useWithdrawByEmail } from './WithdrawByEmail';
import { ApplicationTimeline } from './ApplicationTimeline';
import { CredentialPicker } from './CredentialPicker';
import { parseApplicationNotes } from './applicationNotes';
import { Section, SECTION_TAB_LABELS } from './applicationDetailParts';
import {
  applicationCompany,
  applicationPlace,
  applicationTemplateContext,
  applicationTitle,
} from './applicationText';
import { safeExternalUrl } from '@jobs/lib/utils/url';
import type { PipelineMutationResult } from './usePipelineApplications';
import {
  useApplicationDetailAIApply,
  useApplicationDetailNavigation,
  useApplicationDetailNotes,
  useApplicationSectionSpy,
} from './useApplicationDetailState';
import {
  ApplicationDetailOverview,
  ApplicationDetailStatusBanners,
} from './ApplicationDetailOverview';
import { ApplicationDetailNotesSection } from './ApplicationDetailNotesSection';
import {
  ApplicationDetailDialogs,
  ApplicationDetailHeaderActions,
  ApplicationDetailRemoveFooter,
  type ApplicationDetailNav,
} from './ApplicationDetailDialogs';
import './applicationDetail.css';
import './applicationFit.css';

export type { ApplicationDetailNav };

/** Everything about one application: stage, links, notes, messages, timeline, contacts. */
export function ApplicationDetail({
  app: row,
  interview,
  nav,
  signedIn,
  canWrite,
  embedded = false,
  otherOpenCount = 0,
  onClose,
  onMove,
  onReviewed,
  onOfferAccepted,
  onSaveNotes,
  onPatch,
  onRemove,
}: {
  app: Application;
  interview?: InterviewEvent | undefined;
  nav?: ApplicationDetailNav | undefined;
  signedIn: boolean;
  canWrite: boolean;
  embedded?: boolean;
  otherOpenCount?: number;
  onClose: () => void;
  onMove: (status: ApplicationStatus) => void;
  onReviewed?: (() => void) | undefined;
  onOfferAccepted?: (() => void) | undefined;
  /** `base`: the row the edit started from, so a save notices changes made elsewhere meanwhile. */
  onSaveNotes: (notes: string, base?: Application) => Promise<PipelineMutationResult>;
  onPatch?:
    | ((patch: ApplicationPatch, base?: Application) => Promise<PipelineMutationResult>)
    | undefined;
  onRemove: () => Promise<PipelineMutationResult>;
}) {
  const posting = useApplicationPosting(row);
  const { app } = posting;
  const { push } = useToast();
  const { can } = useEntitlements();
  const hasAutoApply = useAiApplyPlan(can) !== 'locked';
  const companion = useCompanionBridge();
  const contentRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const schedulingAvailable = useSchedulingAvailable();
  const [reviewDirty, setReviewDirty] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [composing, setComposing] = useState(false);
  const [acceptingOffer, setAcceptingOffer] = useState(false);
  const [portalOpen, setPortalOpen] = useState(true);
  const [timelineKey, setTimelineKey] = useState(0);

  const notesState = useApplicationDetailNotes({
    app,
    canWrite,
    reviewDirty,
    onSaveNotes,
  });

  const { queuingAI, aiQueued, sendWithAIApply } = useApplicationDetailAIApply({
    appId: app.id,
    hasAutoApply,
    companion,
    synced: notesState.synced,
    onQueued: () => setTimelineKey((n) => n + 1),
  });

  const prevAppIdRef = useRef(app.id);
  useEffect(() => {
    if (prevAppIdRef.current === app.id) return;
    prevAppIdRef.current = app.id;
    setConfirmRemove(false);
    setScheduling(false);
    setComposing(false);
    setAcceptingOffer(false);
  }, [app.id]);

  const title = applicationTitle(app);
  const company = applicationCompany(app);
  const templateContext = applicationTemplateContext(app);
  const place = applicationPlace(app);
  const sourceUrl = safeExternalUrl(app.sourceUrl);
  const stage = stageOf(app.status);

  const parsed = useMemo(
    () =>
      parseApplicationNotes(app.notes, {
        title,
        company,
        listingUrls: [app.sourceUrl, app.canonicalUrl],
      }),
    [app.notes, app.sourceUrl, app.canonicalUrl, title, company],
  );

  const step = async (direction: -1 | 1) => {
    if (!nav || notesState.savingNotes || removing) return;
    if (
      hasUnsavedEdits() &&
      !(await confirmDiscard('Your changes to this application have not been saved.'))
    )
      return;
    const target = nav.index + direction;
    if (target >= 0 && target < nav.total) nav.onStep(direction);
  };
  useApplicationDetailNavigation({ hasNav: Boolean(nav), embedded, onStep: step });

  const addToCalendar = () => {
    if (interview && downloadInterviewIcs(interview)) push('Calendar file downloaded.', 'good');
  };

  const remove = async () => {
    setRemoving(true);
    const result = await onRemove();
    setRemoving(false);
    if (result.ok) {
      push('Application removed.', 'good');
      onClose();
    } else {
      push(result.error, 'bad');
      setConfirmRemove(false);
    }
  };

  const copyText = async (text: string, done: string, failed: string) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(text);
      push(done, 'good');
    } catch {
      push(failed, 'bad');
    }
  };
  const copyTitle = () => {
    const label = [title, company].filter(Boolean).join(' · ');
    void copyText(
      label,
      `Copied "${label}".`,
      'Could not copy. Select the title and copy it instead.',
    );
  };
  const copyLink = () => {
    // Outside the router the link needs the module's /jobs base, or it opens a 404.
    const url = new URL(jobsHref(JOBS_PATHS.pipeline), window.location.origin);
    url.searchParams.set('app', app.id);
    void copyText(url.href, 'Application link copied.', 'Could not copy the application link.');
  };

  // One tab per section, in page order (the scroll-spy lights the last one passed).
  const sections = [
    'Overview',
    ...(parsed.links.length ? ['Links'] : []),
    'Notes',
    ...(signedIn && app.status !== 'tentative' ? ['Employer portal'] : []),
    ...(signedIn && canWrite ? ['Messages'] : []),
    'Timeline',
    'Contacts & follow-ups',
    // ApplicationDetailFeatures and the credential picker render for signed-in readers only.
    ...(signedIn ? ['Reminders', 'Interview prep', 'Credentials'] : []),
  ];
  const { activeSection, jumpToSection } = useApplicationSectionSpy({
    appId: app.id,
    sections,
    contentRef,
    tabsRef,
  });

  const canSchedule = Boolean(
    signedIn &&
    canWrite &&
    schedulingAvailable &&
    app.job &&
    (app.status === 'applied' || app.status === 'interviewing'),
  );
  const companionReady = Boolean(sourceUrl && companionCanOpenJob(companion.state, sourceUrl));
  const withdrawal = useWithdrawByEmail(app, signedIn && canWrite, onReviewed);

  const detailActions = (
    <ApplicationDetailHeaderActions
      app={app}
      title={title}
      company={company}
      nav={nav}
      busy={notesState.savingNotes || removing}
      onStep={step}
    />
  );

  // Removing starts from the More menu; the sheet grows a footer only to confirm it.
  const detailFooter =
    canWrite && confirmRemove ? (
      <ApplicationDetailRemoveFooter
        removing={removing}
        onCancel={() => setConfirmRemove(false)}
        onRemove={() => void remove()}
      />
    ) : null;

  const detailContent = (
    <div ref={contentRef} className="grid min-w-0 grid-cols-1 gap-4">
      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--jobs-hairline)] pb-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <CompanyAvatar
              name={company}
              logoUrl={app.job?.companyLogoUrl}
              slug={app.job?.companySlug}
              className="h-8 w-8 rounded-lg"
            />
            <div className="min-w-0">
              <div className="text-sm font-semibold tracking-[-0.01em] text-ink [overflow-wrap:anywhere]">
                {title}
              </div>
              <div className="text-[length:var(--fs-xs)] text-ink3 [overflow-wrap:anywhere]">
                {[company, place].filter(Boolean).join(' · ')}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1">{detailActions}</div>
        </div>
      ) : null}

      <nav
        aria-label="Application sections"
        className="ad-tabs"
        data-hue={stage.hue}
        data-embedded={embedded ? '' : undefined}
      >
        <div ref={tabsRef} className="ad-tabs__row">
          {sections.map((section) => (
            <button
              tabIndex={0}
              key={section}
              type="button"
              className="ad-tab"
              aria-current={activeSection === section ? 'true' : undefined}
              onClick={() => jumpToSection(section)}
            >
              {SECTION_TAB_LABELS[section] ?? section}
              {section === 'Links' ? (
                <span className="ad-tab__count">{parsed.links.length}</span>
              ) : null}
            </button>
          ))}
        </div>
      </nav>

      <ApplicationDetailOverview
        app={app}
        posting={posting}
        place={place}
        sourceUrl={sourceUrl}
        parsed={parsed}
        interview={interview}
        signedIn={signedIn}
        canWrite={canWrite}
        canSchedule={canSchedule}
        companionReady={companionReady}
        hasAutoApply={hasAutoApply}
        aiQueued={aiQueued}
        queuingAI={queuingAI}
        renderWithdrawalMenuItem={withdrawal.menuItem}
        onMove={onMove}
        onArchive={
          onPatch
            ? async (base, archived) => {
                const result = await onPatch({ archived }, base);
                if (!result.ok) push(result.error, 'bad');
                else if (result.resolution !== 'theirs')
                  push(archived ? 'Application archived.' : 'Application restored.', 'info');
              }
            : undefined
        }
        onSendWithAIApply={() => void sendWithAIApply()}
        onOpenComposer={() => setComposing(true)}
        onOpenScheduler={() => setScheduling(true)}
        onOpenWithCompanion={(applyUrl) => {
          const url = applyUrl ?? sourceUrl;
          if (!url) return;
          void openJobWithCompanion(companion.openJob, url, {
            jobId: app.jobId || undefined,
            applicationId: app.id,
            title,
            company,
            employmentType: app.employmentType || app.job?.employmentType,
            contractType: app.contractType || app.job?.contractType,
            resumeId: encodeCompanionResumeId(app.resumeId, app.resumeVariantId),
            tab: applyUrl ? 'apply' : 'job',
          });
        }}
        onCopyTitle={copyTitle}
        onCopyLink={copyLink}
        onConfirmRemove={() => setConfirmRemove(true)}
        onAddToCalendar={addToCalendar}
      />

      <ApplicationDetailStatusBanners
        app={app}
        company={company}
        title={title}
        signedIn={signedIn}
        canWrite={canWrite}
        onReviewed={onReviewed}
        onReviewDirtyChange={setReviewDirty}
        onOpenAcceptOffer={() => setAcceptingOffer(true)}
      />

      {signedIn && canWrite && (app.status === 'saved' || app.status === 'in_progress') && (
        <ApplicationResumePicker
          key={`${app.id}:${app.resumeId}:${app.resumeVariantId}`}
          app={app}
          save={async (patch) => {
            const result = onPatch
              ? await onPatch(patch, app)
              : await updateApplication(app.id, { ...patch, expectedUpdatedAt: app.updatedAt });
            if (!result.ok) {
              push(result.error || 'Could not save the résumé selection.', 'bad');
              return false;
            }
            if (!onPatch) onReviewed?.();
            return true;
          }}
        />
      )}
      {signedIn ? (
        <ApplicationLeadMetadataPanel
          key={app.id}
          app={app}
          canWrite={canWrite}
          onPatch={async (patch, base) => {
            if (onPatch) {
              const res = await onPatch(patch, base);
              if (!res.ok) {
                push(res.error || 'Could not save lead details.', 'bad');
                return false;
              }
              return true;
            }
            const res = await updateApplication(app.id, patch);
            if (!res.ok) {
              push(res.error || 'Could not save lead details.', 'bad');
              return false;
            }
            onReviewed?.();
            return true;
          }}
        />
      ) : null}

      {signedIn && app.status !== 'rejected' && app.status !== 'withdrawn' ? (
        <RoleFastTrackPlaybookPanel
          applicationId={app.id}
          jobId={app.jobId || undefined}
          title={title}
          company={company}
          location={place}
          employmentType={app.employmentType || app.job?.employmentType}
          contractType={app.contractType || app.job?.contractType}
          workMode={app.workMode || app.job?.workMode}
          description={app.capturedDescription}
          status={app.status}
          postedAt={app.job?.postedAt}
          signedIn={signedIn}
        />
      ) : null}

      {parsed.links.length > 0 ? (
        <Section title="Links" icon={Link2Icon}>
          <ApplicationLinkList links={parsed.links} />
        </Section>
      ) : null}

      <ApplicationDetailNotesSection
        appId={app.id}
        notes={notesState.notes}
        notesRef={notesState.notesRef}
        parsed={parsed}
        canWrite={canWrite}
        hasNotes={notesState.hasNotes}
        showEditor={notesState.showEditor}
        notesDirty={notesState.notesDirty}
        savingNotes={notesState.savingNotes}
        templateContext={templateContext}
        onNotesChange={notesState.handleNotesChange}
        onSaveNotes={(next) => void notesState.saveNotes(next)}
        onDiscardNotes={notesState.discardNotes}
        onDoneEditing={() => notesState.setEditingNotes(false)}
        onStartEditing={notesState.startEditing}
      />

      {/* Its own key: ApplicationDetailFeatures below is keyed by the bare id, and
          two siblings sharing a key make React leak a copy on every render. */}
      {signedIn && app.status !== 'tentative' ? (
        <Section
          title="Employer portal"
          icon={KeyRoundIcon}
          actions={
            <Button
              variant="quiet"
              size="xs"
              aria-expanded={portalOpen}
              onClick={() => setPortalOpen((open) => !open)}
            >
              {portalOpen ? 'Hide' : 'Show'}
            </Button>
          }
        >
          {portalOpen ? (
            <ApplicationPortalCard key={`portal:${app.id}`} applicationId={app.id} />
          ) : (
            <p className="text-[length:var(--fs-xs)] text-ink3">
              Portal address, username and password for this role.
            </p>
          )}
        </Section>
      ) : null}

      <div data-application-section="Messages" tabIndex={-1} className="ad-section">
        <ApplicationMailPanel
          key={`mail:${app.id}`}
          app={app}
          signedIn={signedIn}
          canWrite={canWrite}
        />
      </div>

      <Section title="Timeline" icon={HistoryIcon}>
        <ApplicationTimeline
          key={app.id}
          app={app}
          signedIn={signedIn}
          canWrite={canWrite}
          refreshKey={timelineKey}
        />
      </Section>

      <Section title="Contacts & follow-ups" icon={UsersIcon}>
        <ApplicationContactsPanel
          key={app.id}
          applicationId={app.id}
          companyName={company}
          enabled={signedIn}
          canWrite={canWrite}
          onFollowUpScheduled={() => setTimelineKey((value) => value + 1)}
        />
      </Section>

      <ApplicationDetailFeatures
        key={app.id}
        applicationId={app.id}
        status={app.status}
        revision={app.updatedAt}
        signedIn={signedIn}
        canWrite={canWrite}
        templateContext={templateContext}
      />

      {signedIn ? (
        <Section title="Credentials" icon={BadgeCheckIcon}>
          <CredentialPicker
            notes={notesState.notes}
            disabled={!canWrite}
            onAttach={notesState.attachCredential}
          />
        </Section>
      ) : null}
    </div>
  );

  const dialogs = (
    <ApplicationDetailDialogs
      app={app}
      title={title}
      company={company}
      otherOpenCount={otherOpenCount}
      withdrawalDialog={withdrawal.dialog}
      composing={composing}
      scheduling={scheduling}
      acceptingOffer={acceptingOffer}
      onCloseComposer={() => setComposing(false)}
      onCloseScheduler={() => setScheduling(false)}
      onCloseAcceptOffer={() => setAcceptingOffer(false)}
      onOfferAccepted={onOfferAccepted}
      onReviewed={onReviewed}
    />
  );

  if (embedded) {
    return (
      <div className="space-y-4">
        {detailContent}
        {detailFooter ? (
          <div className="border-t border-[var(--jobs-hairline)] pt-3">{detailFooter}</div>
        ) : null}
        {dialogs}
      </div>
    );
  }

  return (
    <SideSheet
      title={title}
      subtitle={[company, place].filter(Boolean).join(' · ')}
      leading={
        <CompanyAvatar
          name={company}
          logoUrl={app.job?.companyLogoUrl}
          slug={app.job?.companySlug}
          className="h-8 w-8 rounded-lg"
        />
      }
      actions={detailActions}
      onClose={onClose}
      dirty={notesState.unsavedNotes}
      discardBody="Your changes to this application have not been saved."
      busy={notesState.savingNotes || removing}
      footer={detailFooter}
      size="lg"
    >
      {detailContent}
      {dialogs}
    </SideSheet>
  );
}
