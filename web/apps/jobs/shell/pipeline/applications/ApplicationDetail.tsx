import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Award,
  BadgeCheck,
  Banknote,
  Bookmark,
  Bot,
  CalendarClock,
  CalendarPlus,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileText,
  History,
  KeyRound,
  Link2,
  MapPin,
  MessagesSquare,
  MousePointerClick,
  NotebookPen,
  PanelRightOpen,
  Paperclip,
  PenLine,
  Pencil,
  Send,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { relativeTime } from '@linearbits/shared/ui/relativeTime';
import type { Credential } from '@linearbits/shared/api/credentialsApi';
import { Button } from '@linearbits/shared/ui/formControls';
import { useEntitlements } from '@/hooks/useEntitlements';
import { useToast } from '@linearbits/shared/ui/toast';
import { useUpgradeCheckout } from '@jobs/hooks/useUpgradeCheckout';
import {
  dispatchAIApply,
  formatDispatchToast,
  isAIApplyUpgradeError,
} from '@jobs/shell/apply/ai-apply/aiApplyActions';
import { queueSkipReason } from '@jobs/shell/apply/ai-apply/aiApplyReasonCopy';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import {
  companionCanOpenJob,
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
import { useEditBase } from './useEditBase';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { JOBS_PATHS, jobsHref, searchJobPath } from '@jobs/jobsPaths';
import { salaryLabel } from '@jobs/lib/format/formatSalary';
import { notifyCreditsChanged } from '@jobs/shell/hub/shared/creditsSignal';
import { CompanyAvatar } from '@jobs/shell/hub/shared/hubUi';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { PinButton } from '@jobs/shell/studio/PinButton';
import { ApplicationOfferCard } from './ApplicationOfferCard';
import { useReportUnsavedEdits } from '@jobs/hooks/useUnsavedEdits';
import { useScrollRow } from '@jobs/lib/dom/useScrollRow';
import { ApplicationDetailFeatures } from './ApplicationWorkspaceFeatures';
import {
  APPLICATION_STATUSES,
  stageOf,
  statusLabel,
} from '@jobs/shell/hub/applications/pipelineMeta';
import { SideSheet } from '../SideSheet';
import { useSchedulingAvailable } from '../useSchedulingAvailable';
import { downloadInterviewIcs } from '../interviews/interviewIcs';
import { ApplicationContactsPanel } from './ApplicationContactsPanel';
import { ApplicationMailPanel } from './ApplicationMailPanel';
import { ApplicationPortalCard } from './ApplicationPortalCard';
import { AcceptOfferDialog } from './AcceptOfferDialog';
import { ApplicationLinkList, NotesReader } from './ApplicationNotesView';
import { GlanceGrid, StageTrack, type GlanceItem } from './ApplicationOverview';
import { downloadTrackerCsv } from './trackerCsv';
import { TentativeApplicationReview } from './TentativeApplicationReview';
import { useWithdrawByEmail } from './WithdrawByEmail';
import { ApplicationTimeline } from './ApplicationTimeline';
import { CredentialPicker, credentialNoteLine } from './CredentialPicker';
import { parseApplicationNotes, type NoteFactKey } from './applicationNotes';
import {
  APPLY_METHOD_LABEL,
  exactDate,
  NOTE_ONLY_FACTS,
  scrollParent,
  Section,
  SECTION_TAB_LABELS,
} from './applicationDetailParts';
import { applicationCompany, applicationPlace, applicationTitle } from './applicationText';
import { PostingNoticeTag } from './PostingNoticeTag';
import { safeExternalUrl } from '@jobs/lib/utils/url';
import { isPlainKey, openModalCount } from './trackerKeys';
import { isTypingTarget } from '@jobs/lib/dom/typingTarget';
import { interviewWhen } from './trackerSignals';
import type { PipelineMutationResult } from './usePipelineApplications';
import './applicationDetail.css';

/** Where the open card sits in the list on screen, and how to step to its neighbours. */
export interface ApplicationDetailNav {
  index: number;
  total: number;
  onStep: (direction: -1 | 1) => void;
}

const NAV_BUTTON =
  'grid size-8 shrink-0 place-items-center rounded-lg text-ink3 transition hover:bg-panel2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] disabled:pointer-events-none disabled:opacity-40';

const TemplateComposerDialog = lazy(() =>
  import('@jobs/shell/apply/templates/TemplateComposerDialog').then((m) => ({
    default: m.TemplateComposerDialog,
  })),
);

const ScheduleInterviewDrawer = lazy(() =>
  import('../interviews/ScheduleInterviewDrawer').then((m) => ({
    default: m.ScheduleInterviewDrawer,
  })),
);

const MOD_KEY =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl';

/** Everything about one application: stage, links, notes, messages, timeline, contacts. */
export function ApplicationDetail({
  app,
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
    ((patch: ApplicationPatch, base?: Application) => Promise<PipelineMutationResult>) | undefined;
  onRemove: () => Promise<PipelineMutationResult>;
}) {
  const { push } = useToast();
  const { can } = useEntitlements();
  const hasAutoApply = can('auto_apply');
  const { startUpgrade: startAIApplyUpgrade, available: aiApplyUpgradeAvailable } =
    useUpgradeCheckout('auto_apply', 'application-detail');
  const companion = useCompanionBridge();
  const contentRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const notesId = useId();
  const stageId = useId();
  const schedulingAvailable = useSchedulingAvailable();
  const [notes, setNotes] = useState(app.notes);
  // Saved notes read as prose; the raw text is one click away. Empty notes open ready to type.
  const [editingNotes, setEditingNotes] = useState(!app.notes.trim());
  const [savingNotes, setSavingNotes] = useState(false);
  const [reviewDirty, setReviewDirty] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [composing, setComposing] = useState(false);
  const [acceptingOffer, setAcceptingOffer] = useState(false);
  const [portalOpen, setPortalOpen] = useState(false);
  const [queuingAI, setQueuingAI] = useState(false);
  const [aiQueued, setAiQueued] = useState(false);
  const [timelineKey, setTimelineKey] = useState(0);
  const [activeSection, setActiveSection] = useState('Overview');
  const jumpedRef = useRef<{ name: string; until: number } | null>(null);

  // A save from elsewhere (an attached credential, another tab's edit) must not
  // wipe what the reader is typing; only a clean draft follows the stored notes.
  const synced = useRef({ id: app.id, notes: app.notes });
  // Set by a failed notes save: the rollback render must restore this draft,
  // not read it as unedited and replace it with the rolled-back notes.
  const keepDraftRef = useRef<string | null>(null);
  const pendingNotes = useRef<{ draft: string } | null>(null);
  useEffect(() => {
    const previous = synced.current;
    synced.current = { id: app.id, notes: app.notes };
    if (previous.id !== app.id) keepDraftRef.current = null;
    if (keepDraftRef.current !== null) {
      const draft = keepDraftRef.current;
      keepDraftRef.current = null;
      setNotes(draft);
      return;
    }
    if (previous.id !== app.id) {
      pendingNotes.current = null;
      setSavingNotes(false);
      setAiQueued(false);
      setQueuingAI(false);
      setConfirmRemove(false);
      setScheduling(false);
      setEditingNotes(!app.notes.trim());
    }
    setNotes((draft) =>
      previous.id !== app.id || draft.trim() === previous.notes.trim() ? app.notes : draft,
    );
  }, [app.id, app.notes]);

  const title = applicationTitle(app);
  const company = applicationCompany(app);
  const place = applicationPlace(app);
  const sourceUrl = safeExternalUrl(app.sourceUrl);
  const notesDirty = notes.trim() !== app.notes.trim();
  const notesBase = useEditBase(app, notesDirty || savingNotes);
  const stage = stageOf(app.status);
  const unsavedNotes = canWrite && (notesDirty || reviewDirty);
  useReportUnsavedEdits(unsavedNotes);
  useEffect(() => {
    if (!unsavedNotes) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [unsavedNotes]);

  const parsed = useMemo(
    () =>
      parseApplicationNotes(app.notes, {
        title,
        company,
        listingUrls: [app.sourceUrl, app.canonicalUrl],
      }),
    [app.notes, app.sourceUrl, app.canonicalUrl, title, company],
  );
  const noteFact = (key: NoteFactKey) => parsed.facts.find((fact) => fact.key === key);
  const hasNotes = app.notes.trim().length > 0;
  const showEditor = canWrite && (editingNotes || !hasNotes || notesDirty);

  const saveNotes = async (next: string) => {
    if (pendingNotes.current) return;
    const pending = { draft: next };
    pendingNotes.current = pending;
    keepDraftRef.current = null;
    setSavingNotes(true);
    const result = await onSaveNotes(next.trim(), notesBase.get());
    const stillEditing = pendingNotes.current === pending;
    if (stillEditing) {
      pendingNotes.current = null;
      setSavingNotes(false);
    }
    if (result.ok) {
      notesBase.rebase(result.application);
      push(
        result.resolution === 'theirs' ? 'Kept the notes saved elsewhere.' : 'Notes saved.',
        'good',
      );
      if (stillEditing && pending.draft === next && next.trim()) setEditingNotes(false);
    } else {
      if (stillEditing) {
        keepDraftRef.current = pending.draft;
        setNotes(pending.draft);
      }
      push(result.error, 'bad');
    }
  };

  const startEditing = (append?: string) => {
    setEditingNotes(true);
    if (append !== undefined) {
      const draft = `${notes.trimEnd()}${notes.trim() ? '\n\n' : ''}${append}`;
      if (pendingNotes.current) pendingNotes.current.draft = draft;
      setNotes(draft);
    }
    requestAnimationFrame(() => {
      const field = notesRef.current;
      if (!field) return;
      field.focus({ preventScroll: true });
      field.setSelectionRange(field.value.length, field.value.length);
    });
  };

  const discardNotes = () => {
    if (pendingNotes.current) pendingNotes.current.draft = app.notes;
    setNotes(app.notes);
    if (hasNotes) setEditingNotes(false);
  };

  const attachCredential = async (credential: Credential) => {
    const line = credentialNoteLine(credential);
    const draft = notes.trim();
    const next = draft ? `${draft}\n${line}` : line;
    const appId = app.id;
    const result = await onSaveNotes(next, notesBase.get());
    if (result.ok) {
      notesBase.rebase(result.application);
      // Stepped to another role meanwhile: this role's notes are not that editor's draft.
      if (synced.current.id === appId) setNotes(next);
      push('Credential attached. Its verify link is under Links.', 'good');
    } else push(result.error, 'bad');
  };

  const sendWithAIApply = async () => {
    if (queuingAI) return;
    if (!hasAutoApply) {
      if (aiApplyUpgradeAvailable) startAIApplyUpgrade();
      else push('AI Apply is a Pro feature. Upgrade to Pro to automate applications.', 'info');
      return;
    }
    setQueuingAI(true);
    // j/k can step to another role while this queues; its result is this role's.
    const appId = app.id;
    const stillThisRole = () => synced.current.id === appId;
    try {
      const res = await dispatchAIApply({
        applicationIds: [appId],
        autoEnableIfPaused: true,
        bridge: companion,
      });
      const skip = res.skipped[0];
      const run = res.queued[0];
      if (!run) {
        push(
          skip
            ? `AI Apply skipped this role: ${queueSkipReason(skip.reason)}.`
            : 'AI Apply could not queue this role.',
          'bad',
        );
        return;
      }
      notifyCreditsChanged();
      if (stillThisRole()) {
        setAiQueued(true);
        setTimelineKey((n) => n + 1);
      }
      const toast = formatDispatchToast(res);
      push(toast.text, toast.tone === 'bad' ? 'bad' : 'good');
    } catch (err) {
      if (isAIApplyUpgradeError(err) && aiApplyUpgradeAvailable) {
        startAIApplyUpgrade();
      } else {
        push(err instanceof Error ? err.message : 'AI Apply could not queue this role.', 'bad');
      }
    } finally {
      if (stillThisRole()) setQueuingAI(false);
    }
  };

  const keepDraft = () => unsavedNotes && !window.confirm('Discard your unsaved changes?');

  const requestClose = () => {
    if (savingNotes || removing || keepDraft()) return;
    onClose();
  };

  const step = (direction: -1 | 1) => {
    if (!nav || savingNotes || removing || keepDraft()) return;
    const target = nav.index + direction;
    if (target >= 0 && target < nav.total) nav.onStep(direction);
  };
  const stepRef = useRef(step);
  stepRef.current = step;
  const hasNav = Boolean(nav);
  useEffect(() => {
    if (!hasNav) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'j' && event.key !== 'k') return;
      if (!isPlainKey(event) || isTypingTarget(event.target) || openModalCount() > 1) return;
      event.preventDefault();
      stepRef.current(event.key === 'j' ? 1 : -1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasNav]);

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
    ...(signedIn && canWrite ? ['Messages'] : []),
    'Timeline',
    'Contacts & follow-ups',
    // ApplicationDetailFeatures and the credential picker render for signed-in readers only.
    ...(signedIn ? ['Reminders', 'Interview prep', 'Credentials'] : []),
  ];
  const sectionsKey = sections.join('|');
  const jumpToSection = (name: string) => {
    const section = contentRef.current?.querySelector<HTMLElement>(
      `[data-application-section="${name}"]`,
    );
    setActiveSection(name);
    // The tab clicked stays lit while the smooth scroll runs, even when the
    // section sits too low to reach the top of the sheet.
    jumpedRef.current = { name, until: Date.now() + 900 };
    // Scroll the sheet body only: scrollIntoView would also shift the
    // overflow-hidden sheet itself and push its header off screen.
    const scroller = scrollParent(contentRef.current);
    if (section && scroller) {
      const bar =
        contentRef.current?.querySelector('.ad-tabs')?.getBoundingClientRect().height ?? 0;
      const top =
        name === sections[0]
          ? 0
          : scroller.scrollTop +
            section.getBoundingClientRect().top -
            scroller.getBoundingClientRect().top -
            bar -
            8;
      scroller.scrollTo?.({ top: Math.max(0, top), behavior: 'smooth' });
    }
    section?.focus({ preventScroll: true });
  };

  // Light the tab of the last section whose top has passed under the tab bar.
  useEffect(() => {
    const root = contentRef.current;
    const scroller = scrollParent(root);
    if (!root || !scroller) return;
    const names = sectionsKey.split('|');
    let frame = 0;
    const update = () => {
      frame = 0;
      const jumped = jumpedRef.current;
      if (jumped && Date.now() < jumped.until) return;
      jumpedRef.current = null;
      const bar = root.querySelector('.ad-tabs')?.getBoundingClientRect().bottom ?? 0;
      const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
      let current = names[0]!;
      for (const name of names) {
        const node = root.querySelector<HTMLElement>(`[data-application-section="${name}"]`);
        if (!node) continue;
        const { top, bottom } = node.getBoundingClientRect();
        if (top <= bar + 24 || (atEnd && bottom <= scroller.getBoundingClientRect().bottom)) {
          current = name;
          if (atEnd && top > bar + 24) break;
        }
      }
      setActiveSection(current);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [app.id, sectionsKey]);

  // The tabs scroll sideways when the sections outgrow the sheet: fade the edge
  // that hides tabs, and keep the lit tab in view as the reader scrolls.
  useScrollRow(tabsRef, { selector: '.ad-tab[aria-current="true"]', key: activeSection });

  const glance: GlanceItem[] = [];
  {
    const at = app.appliedAt || app.createdAt;
    glance.push({
      key: 'when',
      icon: app.appliedAt ? Send : Bookmark,
      label: app.appliedAt ? 'Applied' : 'Saved',
      value: exactDate(at) ?? 'Not recorded',
      hint: at ? relativeTime(at) : undefined,
    });
    const channel = noteFact('channel');
    const method = APPLY_METHOD_LABEL[app.applyMethod ?? ''];
    if (channel || method) {
      glance.push({
        key: 'channel',
        icon: MousePointerClick,
        label: 'Applied via',
        value: channel?.value ?? method,
        fromNotes: Boolean(channel),
      });
    }
    const resume = noteFact('resume');
    if (resume || app.resumeVariantId || app.resumeId) {
      glance.push({
        key: 'resume',
        icon: resume ? Paperclip : FileText,
        label: 'Résumé',
        value: resume?.value ?? (app.resumeVariantId ? 'Tailored résumé' : 'Résumé on file'),
        hint: resume && app.resumeVariantId ? 'Tailored for this role' : undefined,
        fromNotes: Boolean(resume),
      });
    }
    const cover = noteFact('coverLetter');
    if (cover || app.coverLetterId) {
      glance.push({
        key: 'cover',
        icon: FileText,
        label: 'Cover letter',
        value: cover?.value ?? 'Cover letter on file',
        fromNotes: Boolean(cover),
      });
    }
    const noteLocation = noteFact('location');
    if (place || noteLocation) {
      glance.push({
        key: 'location',
        icon: MapPin,
        label: 'Location',
        value: place || noteLocation!.value,
        fromNotes: !place,
      });
    }
    const notePay = noteFact('salary');
    const postedPay = app.job ? salaryLabel(app.job) : null;
    if (notePay || postedPay) {
      glance.push({
        key: 'pay',
        icon: Banknote,
        label: 'Pay',
        value: notePay?.value ?? postedPay,
        hint: !notePay ? 'As posted' : postedPay ? `Posted ${postedPay}` : undefined,
        fromNotes: Boolean(notePay),
      });
    }
    if (interview) {
      glance.push({
        key: 'interview',
        icon: CalendarClock,
        label: 'Interview',
        value: (
          <>
            <span className="block">{interviewWhen(interview.startsAt)}</span>
            <Button
              size="xs"
              variant="quiet"
              className="mt-1 -ml-1.5"
              onClick={addToCalendar}
              aria-label={`Add to calendar: ${interview.title}`}
            >
              <CalendarPlus className="h-3.5 w-3.5" aria-hidden />
              Add to calendar
            </Button>
          </>
        ),
      });
    }
    for (const { key, icon } of NOTE_ONLY_FACTS) {
      const fact = noteFact(key);
      if (!fact) continue;
      glance.push({
        key,
        icon,
        label: fact.label,
        value:
          key === 'email' ? (
            <a className="text-[var(--jh-ink)] hover:underline" href={`mailto:${fact.value}`}>
              {fact.value}
            </a>
          ) : key === 'phone' ? (
            <a
              className="text-[var(--jh-ink)] hover:underline"
              href={`tel:${fact.value.replace(/[^\d+]/g, '')}`}
            >
              {fact.value}
            </a>
          ) : (
            fact.value
          ),
        fromNotes: true,
      });
    }
    glance.push({
      key: 'updated',
      icon: History,
      label: 'Last updated',
      value: exactDate(app.updatedAt) ?? 'Not recorded',
      hint: app.updatedAt ? relativeTime(app.updatedAt) : undefined,
    });
  }

  const channelText = noteFact('channel')?.value ?? APPLY_METHOD_LABEL[app.applyMethod ?? ''];
  const summaryAt =
    app.status === 'saved' || app.status === 'tentative'
      ? app.createdAt
      : app.status === 'applied'
        ? app.appliedAt || app.updatedAt
        : app.updatedAt;
  const summary = (
    <>
      <strong>{statusLabel(app.status)}</strong>
      {summaryAt ? (
        <>
          {' · '}
          {app.status === 'saved' || app.status === 'applied' || app.status === 'tentative'
            ? relativeTime(summaryAt)
            : `updated ${relativeTime(summaryAt)}`}
        </>
      ) : null}
      {app.status === 'applied' && channelText ? <> via {channelText}</> : null}
      <PostingNoticeTag app={app} className="jobs-tag ml-2 align-middle" hue="amber" />
    </>
  );

  const canSchedule =
    signedIn &&
    canWrite &&
    schedulingAvailable &&
    app.job &&
    (app.status === 'applied' || app.status === 'interviewing');
  const companionReady = Boolean(sourceUrl && companionCanOpenJob(companion.state, sourceUrl));
  const withdrawal = useWithdrawByEmail(app, signedIn && canWrite, onReviewed);

  const detailActions = (
    <>
      <PinButton
        item={{
          id: `application:${app.id}`,
          kind: 'application',
          label: title,
          subtitle: company,
          to: `${JOBS_PATHS.pipeline}?app=${encodeURIComponent(app.id)}`,
          badge: statusLabel(app.status),
        }}
      />
      {nav ? (
        <>
          <span className="text-[length:var(--fs-2xs)] tabular-nums text-ink3 max-sm:sr-only">
            {nav.index + 1} of {nav.total}
          </span>
          <button
            type="button"
            onClick={() => step(-1)}
            disabled={savingNotes || removing || nav.index === 0}
            aria-label="Previous application"
            aria-keyshortcuts="k"
            title="Previous application (k)"
            className={NAV_BUTTON}
          >
            <ChevronUp className="h-4 w-4" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => step(1)}
            disabled={savingNotes || removing || nav.index >= nav.total - 1}
            aria-label="Next application"
            aria-keyshortcuts="j"
            title="Next application (j)"
            className={NAV_BUTTON}
          >
            <ChevronDown className="h-4 w-4" aria-hidden />
          </button>
        </>
      ) : null}
    </>
  );

  // Removing starts from the More menu; the sheet grows a footer only to confirm it.
  const detailFooter =
    canWrite && confirmRemove ? (
      <div role="alert" className="flex flex-wrap items-center justify-end gap-2">
        <span className="mr-auto text-[length:var(--fs-xs)] text-ink2">
          Remove this application permanently? This can’t be undone.
        </span>
        <Button variant="quiet" size="xs" onClick={() => setConfirmRemove(false)}>
          Keep
        </Button>
        <Button variant="danger" size="xs" loading={removing} onClick={() => void remove()}>
          Remove
        </Button>
      </div>
    ) : null;

  const notesEditor = (
    <>
      <label htmlFor={notesId} className="sr-only">
        Notes
      </label>
      <textarea
        ref={notesRef}
        id={notesId}
        value={notes}
        onChange={(event) => {
          keepDraftRef.current = null;
          const draft = event.target.value;
          if (pendingNotes.current) pendingNotes.current.draft = draft;
          setNotes(draft);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
          event.preventDefault();
          if (canWrite && notesDirty && !savingNotes) void saveNotes(notes);
        }}
        aria-keyshortcuts="Control+Enter Meta+Enter"
        rows={Math.min(16, Math.max(5, notes.split('\n').length + 1))}
        placeholder="Next steps, pay range, who you spoke to… Paste links freely — they show up under Links."
        className="w-full resize-y rounded-[calc(var(--radius)+0.25rem)] border border-edge bg-panel px-3 py-2.5 text-[length:var(--fs-sm)] leading-relaxed text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[length:var(--fs-2xs)] text-ink3">
          {notesDirty ? 'Unsaved changes' : 'Saved'} · {notes.length.toLocaleString()} characters ·{' '}
          <kbd className="jobs-kbd">{MOD_KEY}</kbd>
          <kbd className="jobs-kbd">↵</kbd> to save
        </span>
        <div className="flex flex-wrap justify-end gap-2">
          {notesDirty ? (
            <Button variant="quiet" size="xs" onClick={discardNotes}>
              Discard
            </Button>
          ) : hasNotes ? (
            <Button variant="quiet" size="xs" onClick={() => setEditingNotes(false)}>
              Done
            </Button>
          ) : null}
          <Button
            variant="primary"
            size="xs"
            disabled={!notesDirty}
            loading={savingNotes}
            title="Save notes (⌘/Ctrl+Enter)"
            onClick={() => void saveNotes(notes)}
          >
            Save notes
          </Button>
        </div>
      </div>
    </>
  );

  const liftedSomething =
    parsed.liftedLines > 0 || parsed.facts.length > 0 || parsed.links.some((link) => !link.listing);

  const notesBody = showEditor ? (
    notesEditor
  ) : hasNotes ? (
    <>
      {parsed.blocks.length > 0 ? (
        <NotesReader key={app.id} blocks={parsed.blocks} />
      ) : (
        <p className="ad-notes-empty">
          Everything in these notes is shown above, under Overview and Links.
        </p>
      )}
      {liftedSomething && parsed.blocks.length > 0 ? (
        <p className="ad-notes-foot">
          <span className="ad-notes-foot__hint">
            <Sparkles aria-hidden />
            Links and details found in these notes are shown above.
          </span>
        </p>
      ) : null}
    </>
  ) : (
    <p className="ad-notes-empty">No notes yet.</p>
  );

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

      <section data-application-section="Overview" tabIndex={-1} className="ad-section">
        <div className="ad-overview" data-hue={stage.hue}>
          <div className="ad-overview__top">
            <p className="ad-overview__summary">{summary}</p>
            <label htmlFor={stageId} className="sr-only">
              Stage
            </label>
            {/* The select sits invisibly over its pill: phones force controls to 16px. */}
            <span className="ad-stage-select">
              <span aria-hidden>{statusLabel(app.status)}</span>
              <ChevronDown aria-hidden />
              <select
                id={stageId}
                value={app.status}
                disabled={!canWrite || app.status === 'tentative'}
                onChange={(event) => onMove(event.target.value as ApplicationStatus)}
                title="Move this application to another stage"
              >
                {APPLICATION_STATUSES.filter(
                  (status) => status !== 'tentative' || app.status === 'tentative',
                ).map((status) => (
                  <option key={status} value={status}>
                    {statusLabel(status)}
                  </option>
                ))}
              </select>
            </span>
          </div>
          <StageTrack status={app.status} appliedAt={app.appliedAt} />
          <GlanceGrid items={glance} />
          <div className="flex flex-wrap items-center gap-2">
            {app.job ? (
              <Button asChild size="sm">
                <Link to={searchJobPath(app.job.id)}>
                  <FileText className="h-3.5 w-3.5" aria-hidden />
                  View posting
                </Link>
              </Button>
            ) : sourceUrl ? (
              <Button asChild size="sm">
                <a href={sourceUrl} target="_blank" rel="noreferrer noopener">
                  Open listing
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                </a>
              </Button>
            ) : null}
            {signedIn && canWrite && app.status === 'saved' ? (
              aiQueued ? (
                <Button asChild size="sm" variant="primary">
                  <Link to={JOBS_PATHS.applyAI}>
                    <Bot className="h-3.5 w-3.5" aria-hidden />
                    Open AI Apply
                  </Link>
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="primary"
                  loading={queuingAI}
                  onClick={() => void sendWithAIApply()}
                >
                  <Bot className="h-3.5 w-3.5" aria-hidden />
                  {hasAutoApply ? 'Send with AI Apply' : 'Send with AI Apply · Pro'}
                </Button>
              )
            ) : null}
            <Button size="sm" variant="quiet" onClick={() => setComposing(true)}>
              <PenLine className="h-3.5 w-3.5" aria-hidden />
              Draft a message
            </Button>
            <MoreMenu label="More actions" iconOnly width={260} hue={stage.hue}>
              {(close) => (
                <>
                  <MenuItem
                    icon={MessagesSquare}
                    label="Practice a mock interview"
                    to={`${JOBS_PATHS.mockInterviews}?applicationId=${encodeURIComponent(app.id)}`}
                    close={close}
                  />
                  {canSchedule ? (
                    <MenuItem
                      icon={CalendarPlus}
                      label="Interview booking link…"
                      hint="Let the employer pick a time"
                      opensDialog
                      close={close}
                      onClick={() => setScheduling(true)}
                    />
                  ) : null}
                  {companionReady && sourceUrl ? (
                    <MenuItem
                      icon={PanelRightOpen}
                      label="Open with Companion"
                      hint="The listing with the Companion side panel"
                      close={close}
                      onClick={() =>
                        void openJobWithCompanion(companion.openJob, sourceUrl, {
                          jobId: app.jobId || undefined,
                          applicationId: app.id,
                          title,
                          company,
                          employmentType: app.employmentType || app.job?.employmentType,
                          contractType: app.contractType || app.job?.contractType,
                          resumeId: app.resumeId ?? undefined,
                          tab: 'job',
                        })
                      }
                    />
                  ) : null}
                  <MenuItem icon={Copy} label="Copy title" close={close} onClick={copyTitle} />
                  <MenuItem
                    icon={Link2}
                    label="Copy application link"
                    close={close}
                    onClick={copyLink}
                  />
                  <MenuItem
                    icon={Download}
                    label="Export this application"
                    hint="CSV, one row"
                    close={close}
                    onClick={() => downloadTrackerCsv([app])}
                  />
                  {withdrawal.menuItem(close)}
                  {canWrite ? (
                    <MenuItem
                      icon={Trash2}
                      label="Remove from tracker…"
                      close={close}
                      onClick={() => setConfirmRemove(true)}
                    />
                  ) : null}
                </>
              )}
            </MoreMenu>
          </div>
        </div>
      </section>

      {app.status === 'tentative' && signedIn && canWrite ? (
        <TentativeApplicationReview
          key={app.id}
          app={app}
          onReviewed={onReviewed}
          onDirtyChange={setReviewDirty}
        />
      ) : null}
      {app.forwardedEmail ? (
        <div className="grid gap-1 rounded-xl border border-edge bg-panel2 p-3 text-xs text-ink2">
          <span className="font-medium text-ink">
            Original forwarded email · unverified headers
          </span>
          <span className="break-words">From: {app.forwardedEmail.sender}</span>
          <span className="break-words">Subject: {app.forwardedEmail.subject}</span>
          {app.forwardedEmail.date ? (
            <span className="break-words">Date: {app.forwardedEmail.date}</span>
          ) : null}
        </div>
      ) : null}
      {app.status === 'accepted' ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-good/30 bg-good/10 px-3 py-2 text-[length:var(--fs-xs)] text-ink"
        >
          <Award className="h-4 w-4 shrink-0 text-good" aria-hidden />
          <span>
            <strong className="font-semibold">Offer accepted.</strong> Recorded as hired.
          </span>
        </div>
      ) : null}
      {app.status === 'offer' && signedIn && canWrite ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-good/30 bg-good/5 px-3 py-2">
          <span className="min-w-0 text-[length:var(--fs-xs)] text-ink2">
            <strong className="font-semibold text-ink">Ready to accept?</strong> Marks it hired and
            pauses AI Apply.
          </span>
          <Button variant="primary" size="xs" onClick={() => setAcceptingOffer(true)}>
            <Award className="h-3.5 w-3.5" aria-hidden />
            Accept offer
          </Button>
        </div>
      ) : null}
      {signedIn && (app.status === 'offer' || app.status === 'accepted') ? (
        <ApplicationOfferCard
          key={app.id}
          applicationId={app.id}
          companyName={company}
          roleTitle={title}
          canWrite={canWrite}
        />
      ) : null}
      {app.status === 'no_response' ? (
        <p className="text-[length:var(--fs-xs)] text-ink3">
          Closed without a reply, not a rejection. Move it back to Applied, or a recruiter reply
          reopens it.
        </p>
      ) : null}

      {signedIn ? (
        <ApplicationLeadMetadataPanel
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
        <Section title="Links" icon={Link2}>
          <ApplicationLinkList links={parsed.links} />
        </Section>
      ) : null}

      <Section
        title="Notes"
        icon={NotebookPen}
        actions={
          canWrite ? (
            <>
              <Button
                variant="quiet"
                size="xs"
                disabled={savingNotes}
                onClick={() =>
                  startEditing(
                    `${new Intl.DateTimeFormat(undefined, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    }).format(new Date())} — `,
                  )
                }
              >
                <CalendarPlus className="h-3.5 w-3.5" aria-hidden />
                Add dated note
              </Button>
              {!showEditor ? (
                <Button variant="quiet" size="xs" onClick={() => startEditing()}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden />
                  Edit
                </Button>
              ) : null}
            </>
          ) : null
        }
      >
        {notesBody}
      </Section>

      {/* Its own key: ApplicationDetailFeatures below is keyed by the bare id, and
          two siblings sharing a key make React leak a copy on every render. */}
      {signedIn && app.status !== 'tentative' ? (
        <Section
          title="Employer portal"
          icon={KeyRound}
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

      <Section title="Timeline" icon={History}>
        <ApplicationTimeline
          key={app.id}
          app={app}
          signedIn={signedIn}
          canWrite={canWrite}
          refreshKey={timelineKey}
        />
      </Section>

      <Section title="Contacts & follow-ups" icon={Users}>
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
      />

      {signedIn ? (
        <Section title="Credentials" icon={BadgeCheck}>
          <CredentialPicker notes={notes} disabled={!canWrite} onAttach={attachCredential} />
        </Section>
      ) : null}
    </div>
  );

  const dialogs = (
    <>
      {withdrawal.dialog}
      {composing ? (
        <Suspense fallback={null}>
          <TemplateComposerDialog
            status={app.status}
            context={{ role: title, company }}
            onClose={() => setComposing(false)}
          />
        </Suspense>
      ) : null}

      {scheduling && app.job ? (
        <Suspense fallback={null}>
          <ScheduleInterviewDrawer
            job={app.job}
            application={app}
            onClose={() => setScheduling(false)}
          />
        </Suspense>
      ) : null}
      {acceptingOffer ? (
        <AcceptOfferDialog
          app={app}
          otherOpenCount={otherOpenCount}
          onClose={() => setAcceptingOffer(false)}
          onAccepted={(res) => {
            setAcceptingOffer(false);
            const parts = ['Offer accepted — congratulations!'];
            if (res.aiApplyPaused) parts.push('AI Apply paused.');
            if (res.withdrawnCount > 0) {
              parts.push(
                `Withdrew ${res.withdrawnCount} other open role${res.withdrawnCount === 1 ? '' : 's'}.`,
              );
            }
            push(parts.join(' '), 'good');
            onOfferAccepted?.();
            onReviewed?.();
          }}
        />
      ) : null}
    </>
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
      onClose={requestClose}
      footer={detailFooter}
      size="lg"
    >
      {detailContent}
      {dialogs}
    </SideSheet>
  );
}
