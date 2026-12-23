import {
  BanIcon,
  BotIcon,
  Columns3Icon,
  ExternalLinkIcon,
  EyeOffIcon,
  Link2Icon,
  Loader2Icon,
  PinIcon,
  PinOffIcon,
} from 'lucide-react';
import { useToast } from '@linearbits/shared/ui/toast';
import { isSafeHttpUrl } from '@jobs/lib/utils/url';
import type { Application, JobMatch, JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import { jobEligibility } from '../../jobs/data/jobEligibility';
import {
  companionCanOpenJob,
  encodeCompanionResumeId,
  openJobWithCompanion,
} from '../shared/companionCapabilities';
import { sourceLabel } from '../shared/hubUi';
import { useCompanionBridge } from '../shared/useCompanionBridge';
import { jobsHref, searchJobPath } from '@jobs/jobsPaths';
import { useJobsStudioOptional } from '@jobs/shell/studio/JobsStudioContext';
import { useJobsStudioStore } from '@jobs/shell/studio/studioStore';
import { MenuItem, MoreMenu } from '../shared/JobsCondense';

export function AIApplyControl({
  job,
  application,
  queued,
  applying,
  onAIApply,
}: {
  job: JobSummary;
  application: Application | null;
  queued: boolean;
  applying: boolean;
  onAIApply: (job: JobSummary) => Promise<void> | void;
}) {
  if (!aiApplyEligible(job, application)) return null;
  return (
    <button
      tabIndex={applying ? -1 : 0}
      type="button"
      disabled={applying}
      onClick={() => void onAIApply(job)}
      aria-label={queued ? `AI Apply queued for ${job.title}` : `AI Apply to ${job.title}`}
      title={
        queued
          ? 'Queued for AI Apply — click to wake Chrome runner'
          : '1-click AI Apply via Chrome Companion'
      }
      className="jobs-btn-soft shrink-0"
    >
      {applying ? (
        <Loader2Icon className="h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden />
      ) : queued ? (
        <span className="jobs-dot jobs-dot--accent" aria-hidden />
      ) : (
        <BotIcon className="h-3.5 w-3.5" aria-hidden />
      )}
      <span>{queued ? 'Queued' : 'AI'}</span>
    </button>
  );
}

/** A role AI Apply can take on: open, not yet applied, and on an employer site. */
export function aiApplyEligible(job: JobSummary, application: Application | null): boolean {
  return (
    jobEligibility(job).canApply &&
    (!application || application.status === 'saved') &&
    job.applicationChannel !== 'internal'
  );
}

/** The card's ⋯ menu: everything past Save and Apply. */
export function CardMoreMenu(props: CardMoreItemsProps) {
  return (
    <MoreMenu iconOnly label={`More actions for ${props.job.title}`} hue="sky" width={288}>
      {(close) => <CardMoreItems {...props} close={close} />}
    </MoreMenu>
  );
}

interface CardMoreItemsProps {
  job: JobSummary;
  match: JobMatch | null;
  application: Application | null;
  selectable: boolean;
  selected: boolean;
  selectDisabled: boolean;
  onToggleSelect?: ((job: JobSummary) => void) | undefined;
  onHide?: ((jobId: string) => void) | undefined;
  onHideCompany?: ((job: JobSummary) => void) | undefined;
  onAIApply?: ((job: JobSummary) => Promise<void> | void) | undefined;
  aiApplyProLocked: boolean;
  aiQueued: boolean;
  aiApplying: boolean;
  close?: () => void;
}

function CardMoreItems({
  job,
  match,
  application,
  selectable,
  selected,
  selectDisabled,
  onToggleSelect,
  onHide,
  onHideCompany,
  onAIApply,
  aiApplyProLocked,
  aiQueued,
  aiApplying,
  close,
}: CardMoreItemsProps) {
  const { push: toast } = useToast();
  const companion = useCompanionBridge();
  const studio = useJobsStudioOptional();
  const fallbackStore = useJobsStudioStore();
  const pins = (studio?.prefs ?? fallbackStore.prefs).pins;
  const pinItem = studio?.pinItem ?? fallbackStore.pinItem;
  const unpinItem = studio?.unpinItem ?? fallbackStore.unpinItem;
  const pinId = `job:${job.id}`;
  const pinned = pins.find((pin) => pin.id === pinId) ?? null;
  const copyLink = async () => {
    const url = `${window.location.origin}${jobsHref(searchJobPath(job.id))}`;
    try {
      await navigator.clipboard.writeText(url);
      toast('Link copied', 'good');
    } catch {
      toast('Couldn’t copy the link', 'bad');
    }
  };
  return (
    <>
      {onAIApply && aiApplyEligible(job, application) ? (
        <MenuItem
          icon={BotIcon}
          hue="fuchsia"
          label={aiQueued ? 'Wake AI Apply' : aiApplyProLocked ? 'AI Apply · Pro' : 'AI Apply'}
          hint={
            aiQueued
              ? 'Queued · wake the Chrome runner'
              : aiApplyProLocked
                ? 'Pro feature · upgrade to automate applications'
                : '1-click via Chrome Companion'
          }
          disabled={aiApplying}
          close={close}
          onClick={() => void onAIApply(job)}
        />
      ) : null}
      {selectable && onToggleSelect ? (
        <MenuItem
          icon={Columns3Icon}
          label={selected ? 'Remove from compare' : 'Add to compare'}
          hint={!selected && selectDisabled ? 'Compare up to 4 roles at once' : 'Shortcut: c'}
          disabled={!selected && selectDisabled}
          close={close}
          onClick={() => onToggleSelect(job)}
        />
      ) : null}
      <MenuItem
        icon={pinned ? PinOffIcon : PinIcon}
        label={pinned ? 'Unpin from the right dock' : 'Pin to Studio'}
        hint={pinned ? undefined : 'Keep it in the Right Dock'}
        close={close}
        onClick={() =>
          pinned
            ? unpinItem(pinId)
            : pinItem({
                id: pinId,
                kind: 'job',
                label: job.title,
                subtitle: job.companyName,
                to: searchJobPath(job.id),
                badge: match ? `${match.score}%` : undefined,
              })
        }
      />
      {jobEligibility(job).canApply && isSafeHttpUrl(job.applyUrl) ? (
        <MenuItem
          icon={ExternalLinkIcon}
          label="Open original posting"
          hint={job.source ? `On ${sourceLabel(job.source)}` : undefined}
          close={close}
          onClick={() => {
            if (!jobEligibility(job).canApply) return;
            if (companionCanOpenJob(companion.state, job.applyUrl)) {
              void openJobWithCompanion(companion.openJob, job.applyUrl, {
                jobId: job.id,
                applicationId: application?.id,
                title: job.title,
                company: job.companyName,
                employmentType: job.employmentType,
                contractType: job.contractType,
                resumeId: encodeCompanionResumeId(
                  application?.resumeId,
                  application?.resumeVariantId,
                ),
                tab: 'job',
              });
            } else {
              window.open(job.applyUrl, '_blank', 'noopener,noreferrer');
            }
          }}
        />
      ) : null}
      <MenuItem icon={Link2Icon} label="Copy link" close={close} onClick={() => void copyLink()} />
      {onHide || (onHideCompany && job.companyName) ? (
        <span aria-hidden className="my-1 h-px shrink-0 bg-edge/70" />
      ) : null}
      {onHide ? (
        <MenuItem
          icon={EyeOffIcon}
          label="Hide this role"
          hint="Shortcut: h"
          close={close}
          onClick={() => onHide(job.id)}
        />
      ) : null}
      {onHideCompany && job.companyName ? (
        <MenuItem
          icon={BanIcon}
          hue="rose"
          label={`Not interested in ${job.companyName}`}
          hint="Hide all its roles"
          close={close}
          onClick={() => onHideCompany(job)}
        />
      ) : null}
    </>
  );
}
