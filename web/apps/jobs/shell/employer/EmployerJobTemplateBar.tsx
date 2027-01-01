import { Suspense, lazy, useMemo, useState } from 'react';
import { BookmarkPlusIcon, LayoutTemplateIcon } from 'lucide-react';
import { Btn } from '@linearbits/design/ui/formControls';
import { RecordTemplateDialog } from '@linearbits/shared/templates/ui';
import { useToast } from '@linearbits/shared/ui/toast';
import { useTemplateLibrary } from '@/lib/templates';
import type { EmployerJobInput } from '@jobs/platform/api/employerApi';
import { SuggestionChips } from '@jobs/shell/hub/templates/Suggestions';
import { JOB_POST_TEMPLATES, type JobPostPayload } from './jobPosts';
import { jobPostPayload, jobPostRecordFields, writtenFields } from './jobPosts/applyJobPost';

const JobPostTemplateDialog = lazy(() =>
  import('./jobPosts/JobPostTemplateDialog').then((module) => ({
    default: module.JobPostTemplateDialog,
  })),
);

const QUICK_PICKS = 4;

/** Built-in job posts and the team member's own, with stars and recent use. */
export function useJobPostTemplates() {
  return useTemplateLibrary<JobPostPayload>('jobs', 'employer-job-posts', JOB_POST_TEMPLATES, {
    partial: true,
  });
}

type JobPostView = ReturnType<typeof useJobPostTemplates>;

/** The few posts worth one click: yours and starred first, then recent, then the common ones. */
export function quickJobPosts({ templates, saved, stars, recent }: JobPostView, count: number) {
  const byId = new Map(templates.map((template) => [template.id, template]));
  const wanted = [
    ...templates.filter((template) => stars.has(template.id)).map((template) => template.id),
    ...recent,
    ...saved.map((template) => template.id),
    ...JOB_POST_TEMPLATES.map((template) => template.id),
  ];
  return [...new Set(wanted)].flatMap((id) => byId.get(id) ?? []).slice(0, count);
}

/** Start a post from a template, or keep the open post as one. */
export function EmployerJobTemplateBar({
  editor,
  companyName,
  starting,
  open,
  onOpenChange,
  onFill,
}: {
  readonly editor: EmployerJobInput;
  readonly companyName: string;
  /** The post is new or a draft, so templates come first. */
  readonly starting: boolean;
  readonly open: string | null;
  readonly onOpenChange: (templateId: string | null) => void;
  /** Puts the post in the editor and returns an undo. */
  readonly onFill: (next: EmployerJobInput) => () => void;
}) {
  const { push } = useToast();
  const view = useJobPostTemplates();
  const [saving, setSaving] = useState(false);
  const quick = useMemo(() => quickJobPosts(view, QUICK_PICKS), [view]);
  const written = writtenFields(editor).length > 0;
  if (!starting && !written) return null;

  return (
    <div
      data-testid="employer-job-template-bar"
      className="flex flex-wrap items-center gap-1.5 rounded-theme border border-[var(--jobs-hairline)] bg-panel px-3 py-2"
    >
      <Btn
        size="xs"
        aria-haspopup="dialog"
        icon={<LayoutTemplateIcon className="size-3.5" aria-hidden />}
        onClick={() => onOpenChange('')}
      >
        Job post templates
      </Btn>
      {starting && !written ? (
        <SuggestionChips
          label="Start from"
          options={quick.map((template) => template.title)}
          onPick={(title) =>
            onOpenChange(quick.find((template) => template.title === title)?.id ?? '')
          }
        />
      ) : null}
      {written ? (
        <Btn
          size="xs"
          variant="quiet"
          aria-haspopup="dialog"
          icon={<BookmarkPlusIcon className="size-3.5" aria-hidden />}
          onClick={() => setSaving(true)}
        >
          Save this post as a template
        </Btn>
      ) : null}
      <RecordTemplateDialog
        open={saving}
        onClose={() => setSaving(false)}
        fields={jobPostRecordFields(editor)}
        suggestedTitle={editor.title.trim()}
        noun="job post"
        onSave={({ title, keys }) => {
          const saved = view.library.save<JobPostPayload>({
            title,
            payload: jobPostPayload(editor, keys),
          });
          push(`Saved “${saved.title}” to your templates`, 'good', {
            label: 'See templates',
            onClick: () => onOpenChange(''),
          });
        }}
      />
      {open !== null ? (
        <Suspense
          fallback={
            <span role="status" className="text-[12px] text-ink3">
              Loading template…
            </span>
          }
        >
          <JobPostTemplateDialog
            view={view}
            startId={open}
            editor={editor}
            companyName={companyName}
            onClose={() => onOpenChange(null)}
            onFill={(next, template) => {
              const undo = onFill(next);
              push(`Filled from “${template.title}”`, 'good', { label: 'Undo', onClick: undo });
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
