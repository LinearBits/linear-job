import { useId, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2Icon, Link2Icon, Loader2Icon, SparklesIcon } from 'lucide-react';
import {
  DialogShortcutHint,
  DialogStepFooter,
  DialogStepTabs,
  dialogTabPanelProps,
  FormProgressPill,
  QuickFillChips,
  SyntaxClauseChip,
  useDialogTabs,
  type DialogStepTabItem,
} from '@linearbits/design/ui/DialogStudio';
import { fetchJobUrlPreview } from './urlPreviewApi';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { AlreadyTracked } from '@jobs/shell/pipeline/applications/AlreadyTracked';
import { trackerCardPath } from '@jobs/shell/pipeline/applications/applicationText';
import {
  createManualApplication,
  type TrackedJob,
} from '@jobs/shell/pipeline/applications/manualApplicationsApi';
import { PipelineDialog, PipelineDialogCancel } from '@jobs/shell/pipeline/PipelineDialog';
import {
  createGuestApplicationFromUrl,
  listGuestApplications,
} from '@jobs/store/guestPersistence/applicationsStore';

export interface JobDraft {
  title?: string | undefined;
  company?: string | undefined;
  url?: string | undefined;
  location?: string | undefined;
}

const TENANT_FIRST = [
  'greenhouse.io',
  'lever.co',
  'ashbyhq.com',
  'workable.com',
  'smartrecruiters.com',
];

/** The employer a job board link names, for an empty company field. */
function companyFromLink(link: string): string {
  const url = URL.canParse(link.trim()) ? new URL(link.trim()) : null;
  if (!url) return '';
  const host = url.hostname.toLowerCase();
  const tenant = TENANT_FIRST.some((board) => host.includes(board))
    ? url.pathname.split('/').find(Boolean)
    : host.includes('myworkdayjobs.com')
      ? host.split('.')[0]
      : '';
  return (tenant ?? '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function isWebLink(link: string): boolean {
  const url = URL.canParse(link) ? new URL(link) : null;
  return Boolean(
    url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password,
  );
}

const FIELD =
  'rounded-lg border border-edge bg-bg px-3 py-2 text-sm text-ink placeholder:text-ink3 focus:border-accent focus:outline-none';

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1 text-xs font-medium text-ink2">
      {label}
      {children}
    </label>
  );
}

const DUPLICATE = 'This posting is already in Pipeline. Your saved notes are unchanged.';

/** Saves one posting to the pipeline: a role from the list, or one typed in. */
export function AddJobDialog({ draft, onClose }: { draft: JobDraft; onClose: () => void }) {
  const signedIn = useSignedIn();
  const formId = useId();
  const urlInputId = useId();
  const tabIds = useMemo(() => ['role', 'posting'] as const, []);
  const tabs = useDialogTabs(tabIds);
  /** What the form opened with, or was left with by the last save. */
  const [start, setStart] = useState({
    title: draft.title ?? '',
    url: draft.url ?? '',
    company: draft.company || companyFromLink(draft.url ?? ''),
    location: draft.location ?? '',
  });
  const [title, setTitle] = useState(start.title);
  const [url, setUrl] = useState(start.url);
  const [company, setCompany] = useState(start.company);
  const [location, setLocation] = useState(start.location);
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [fetchingPreview, setFetchingPreview] = useState(false);
  const [previewNote, setPreviewNote] = useState('');
  const [error, setError] = useState('');
  const [tracked, setTracked] = useState<TrackedJob | null>(null);
  const [saved, setSaved] = useState<{ id: string; title: string; company: string } | null>(null);

  const save = async (separate = false) => {
    if (saving) return;
    setSaved(null);
    setTracked(null);
    const input = {
      title: title.trim(),
      company: company.trim(),
      status: 'saved' as const,
      ...(url.trim() ? { url: url.trim() } : {}),
      ...(location.trim() ? { location: location.trim() } : {}),
    };
    if (!input.title || !input.company) {
      tabs.setActiveTab('role');
      setError('Enter a role title and a company name.');
      return;
    }
    if (input.url && !isWebLink(input.url)) {
      tabs.setActiveTab('role');
      setError('Use an http or https posting link without sign-in details.');
      return;
    }
    const notes = description.trim();
    setSaving(true);
    setError('');
    try {
      let id: string;
      if (signedIn) {
        const res = await createManualApplication({
          ...input,
          ...(notes ? { description: notes } : {}),
          ...(separate ? { separate } : {}),
        });
        if (!res.ok && res.tracked) {
          setTracked(res.tracked);
          return;
        }
        if (!res.ok) {
          setError(
            res.status === 409 ? DUPLICATE : res.error || 'Could not save this role. Try again.',
          );
          return;
        }
        id = res.data.id;
      } else {
        if (input.url && listGuestApplications().some((item) => item.sourceUrl === input.url)) {
          setError(DUPLICATE);
          return;
        }
        id = createGuestApplicationFromUrl({ ...input, ...(notes ? { notes } : {}) }).id;
      }
      setSaved({ id, title: input.title, company: input.company });
      setTitle('');
      setUrl('');
      setLocation('');
      setDescription('');
      setStart({ title: '', url: '', company, location: '' });
      tabs.setActiveTab('role');
    } catch {
      setError('Couldn’t confirm the save. Check Pipeline before trying again.');
    } finally {
      setSaving(false);
    }
  };

  const loadPreview = async () => {
    const trimmed = url.trim();
    if (!trimmed || !isWebLink(trimmed) || fetchingPreview || !signedIn) {
      if (!isWebLink(trimmed)) setError('Paste a valid http or https posting link first.');
      return;
    }
    setFetchingPreview(true);
    setError('');
    setPreviewNote('');
    try {
      const res = await fetchJobUrlPreview(trimmed);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const d = res.data;
      if (d.title && !title.trim()) setTitle(d.title);
      if (d.company && !company.trim()) setCompany(d.company);
      if (d.location && !location.trim()) setLocation(d.location);
      if (d.descriptionExcerpt && !description.trim()) setDescription(d.descriptionExcerpt);
      setPreviewNote(
        d.source === 'jsonld'
          ? 'Autofilled from posting Schema.org details. Review before saving.'
          : 'Autofilled from page metadata. Review before saving.',
      );
    } catch {
      setError('Could not load details from that link. You can still enter them by hand.');
    } finally {
      setFetchingPreview(false);
    }
  };

  const edited =
    title !== start.title ||
    url !== start.url ||
    company !== start.company ||
    location !== start.location ||
    Boolean(description.trim());

  const requiredDone = (title.trim() ? 1 : 0) + (company.trim() ? 1 : 0);
  const roleReady = Boolean(title.trim() && company.trim());
  const stepTabItems: readonly DialogStepTabItem<'role' | 'posting'>[] = [
    {
      id: 'role',
      label: 'Role & Link',
      description: error && !roleReady ? 'Required' : roleReady ? company.trim() : 'Required',
      status: error && !roleReady ? 'error' : roleReady ? 'complete' : 'pending',
    },
    {
      id: 'posting',
      label: 'Description & Match',
      description: description.trim() ? `${description.trim().length} chars` : 'Optional',
      status: description.trim() ? 'complete' : 'optional',
    },
  ];

  return (
    <PipelineDialog
      title="Add a job"
      hue="sky"
      loading={saving || fetchingPreview}
      description={
        signedIn
          ? 'Saving is private and sends nothing to the employer.'
          : 'Guest roles stay in this browser until you sign in.'
      }
      icon={Link2Icon}
      className="max-w-xl"
      onClose={onClose}
      onSubmitShortcut={() => {
        if (!saving) void save();
      }}
      dirty={edited && !tracked}
      discardBody="This job has not been saved."
      busy={saving}
      scrollResetKey={tabs.activeTab}
      shortcutHint={null}
      tabs={
        <DialogStepTabs
          idPrefix={formId}
          aria-label="Add job sections"
          items={stepTabItems}
          value={tabs.activeTab}
          onChange={tabs.setActiveTab}
        />
      }
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <DialogStepFooter
            stepIndex={tabs.stepIndex}
            stepCount={tabs.stepCount}
            nextStepLabel={tabs.nextTabId === 'posting' ? 'Description & Match' : undefined}
            onBack={tabs.goBack}
            onNext={tabs.goNext}
            cancel={<PipelineDialogCancel>{saved ? 'Done' : 'Cancel'}</PipelineDialogCancel>}
            leading={<DialogShortcutHint label="to save" />}
            formId={formId}
            submitLabel="Save to Pipeline"
            submittingLabel="Saving…"
            submitting={saving}
            allowEarlySubmit
          />
        </div>
      }
    >
      <form
        id={formId}
        onChange={() => {
          setSaved(null);
          setTracked(null);
          setError('');
        }}
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void save();
        }}
        className="grid min-w-0 gap-3"
      >
        <fieldset disabled={saving} className="grid min-w-0 gap-3">
          {tabs.activeTab === 'role' ? (
            <div className="grid min-w-0 gap-3" {...dialogTabPanelProps(formId, 'role')}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <FormProgressPill
                  completed={requiredDone}
                  total={2}
                  nextLabel={!title.trim() ? 'Role title' : !company.trim() ? 'Company' : undefined}
                />
              </div>
              <div className="grid gap-1 text-xs font-medium text-ink2">
                <div className="inline-flex items-center gap-1.5">
                  <label htmlFor={urlInputId}>Job link</label>
                  <SyntaxClauseChip>autofill</SyntaxClauseChip>
                </div>
                <div className="flex gap-2">
                  <input
                    id={urlInputId}
                    name="url"
                    type="url"
                    autoComplete="url"
                    value={url}
                    onChange={(event) => {
                      setUrl(event.target.value);
                      setPreviewNote('');
                      if (!company.trim()) setCompany(companyFromLink(event.target.value));
                    }}
                    placeholder="https://jobs.ashbyhq.com/..."
                    className={`${FIELD} min-w-0 flex-1`}
                  />
                  {signedIn ? (
                    <button
                      type="button"
                      tabIndex={fetchingPreview || !url.trim() ? -1 : 0}
                      disabled={fetchingPreview || !url.trim()}
                      onClick={() => void loadPreview()}
                      className="jobs-btn-soft shrink-0"
                    >
                      {fetchingPreview ? (
                        <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                      ) : (
                        <SparklesIcon className="size-3.5" aria-hidden />
                      )}
                      {fetchingPreview ? 'Fetching…' : 'Fetch details'}
                    </button>
                  ) : null}
                </div>
                {previewNote ? (
                  <span role="status" className="text-xs text-ink2">
                    {previewNote}
                  </span>
                ) : null}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Labelled label="Role title *">
                  <input
                    name="title"
                    type="text"
                    autoComplete="organization-title"
                    required
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="e.g. Senior Backend Engineer"
                    className={FIELD}
                  />
                </Labelled>
                <Labelled label="Company *">
                  <input
                    name="company"
                    type="text"
                    autoComplete="organization"
                    required
                    value={company}
                    onChange={(event) => setCompany(event.target.value)}
                    placeholder="e.g. Accenture"
                    className={FIELD}
                  />
                </Labelled>
              </div>
              <div className="grid gap-1.5">
                <Labelled label="Location / work mode">
                  <input
                    name="location"
                    type="text"
                    autoComplete="off"
                    value={location}
                    onChange={(event) => setLocation(event.target.value)}
                    placeholder="Remote (US) or Austin, TX"
                    className={FIELD}
                  />
                </Labelled>
                <QuickFillChips
                  label="Quick work modes"
                  activeValue={location}
                  onPick={setLocation}
                  options={[
                    { label: 'Remote (US)', value: 'Remote (US)' },
                    { label: 'Remote (Global)', value: 'Remote (Global)' },
                    { label: 'Hybrid', value: 'Hybrid' },
                    { label: 'On-site', value: 'On-site' },
                  ]}
                />
              </div>
            </div>
          ) : (
            <div className="grid min-w-0 gap-3" {...dialogTabPanelProps(formId, 'posting')}>
              <Labelled label="Job description (scores your match)">
                <textarea
                  name="description"
                  rows={8}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Paste the posting to see matched and missing skills"
                  className={FIELD}
                />
              </Labelled>
            </div>
          )}

          {error ? (
            <p role="alert" className="text-xs text-bad">
              {error}
            </p>
          ) : null}
          {tracked ? (
            <AlreadyTracked
              tracked={tracked}
              busy={saving}
              onAddSeparately={() => void save(true)}
            />
          ) : null}
          {saved ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-good/40 bg-good/10 p-3 text-xs text-ink"
            >
              <span className="inline-flex items-center gap-1.5 font-medium">
                <CheckCircle2Icon className="size-4 text-good" aria-hidden />
                Saved {saved.title} at {saved.company}
              </span>
              <span className="flex flex-wrap items-center gap-3">
                <Link to={trackerCardPath(saved.id)} className="jobs-card__link">
                  Open Pipeline
                </Link>
                {signedIn ? (
                  <Link to={`${JOBS_PATHS.applyAI}?view=saved`} className="jobs-card__link">
                    Review in AI Apply
                  </Link>
                ) : null}
              </span>
            </div>
          ) : null}
        </fieldset>
      </form>
    </PipelineDialog>
  );
}
