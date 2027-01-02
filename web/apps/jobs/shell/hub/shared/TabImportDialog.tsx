import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeftIcon,
  DownloadIcon,
  Loader2Icon,
  PanelTopIcon,
  RefreshCwIcon,
  ScanSearchIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Notice } from '@linearbits/design/components';
import { notifyApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { APPLICATION_STATUSES, statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';
import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { PipelineDialog } from '@jobs/shell/pipeline/PipelineDialog';
import { MenuItem } from './JobsCondense';
import {
  companionCanImportTabs,
  importPayload,
  parseJobTabs,
  parseTabImportResult,
  parseTabScan,
  pickedByDefault,
  tabImportSummary,
  type CompanionJobTab,
  type ScannedJobMatch,
  type TabImportResult,
  type TabScan,
} from './companionTabImport';
import type { useCompanionBridge } from './useCompanionBridge';

type Bridge = ReturnType<typeof useCompanionBridge>;
export type TabImportBridge = Pick<Bridge, 'listJobTabs' | 'scanTabJobs' | 'importJobs'>;

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

function trackedLabel(status: string): string {
  return APPLICATION_STATUSES.includes(status as ApplicationStatus)
    ? statusLabel(status as ApplicationStatus)
    : status;
}

function MatchBadges({ match }: { match: ScannedJobMatch | undefined }) {
  const badges: string[] = [];
  if (match?.matched) {
    badges.push(match.confidence === 'high' ? 'In catalog' : `In catalog · ${match.confidence}`);
    if (match.postingStatus && match.postingStatus !== 'active') {
      badges.push(`Posting ${match.postingStatus}`);
    }
  } else {
    badges.push('Not in catalog');
  }
  if (match && match.status !== 'untracked') badges.push(`Tracked · ${trackedLabel(match.status)}`);
  return (
    <span className="flex flex-wrap gap-1">
      {badges.map((badge) => (
        <span key={badge} className="jobs-pill text-[length:var(--fs-2xs)]">
          {badge}
        </span>
      ))}
    </span>
  );
}

/**
 * Pipeline › Import from an open tab: lists the job tabs open in this Chrome,
 * reads the one the member picks through Job Companion with a catalog-match
 * preview, and saves the picked jobs. Listing, scanning and importing each
 * start from a click, as the Companion requires.
 */
export function TabImportDialog({
  bridge,
  listing,
  onClose,
  onDone,
}: {
  bridge: TabImportBridge;
  /** The `listJobTabs` call the click that opened the dialog sent. */
  listing: Promise<unknown>;
  onClose: () => void;
  onDone: (result: TabImportResult) => void;
}) {
  const aliveRef = useRef(true);
  // The bridge object is new on every render; the latest one sends each command.
  const bridgeRef = useRef(bridge);
  bridgeRef.current = bridge;
  const firstListing = useRef(listing);
  const [tabs, setTabs] = useState<CompanionJobTab[] | null>(null);
  const [busy, setBusy] = useState<'list' | 'scan' | 'import' | null>('list');
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState<CompanionJobTab | null>(null);
  const [scan, setScan] = useState<TabScan | null>(null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [result, setResult] = useState<TabImportResult | null>(null);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const listTabs = useCallback(async (pending: Promise<unknown>) => {
    setBusy('list');
    setError(null);
    try {
      const data = await pending;
      if (!aliveRef.current) return;
      setTabs(parseJobTabs(data));
    } catch (err) {
      if (!aliveRef.current) return;
      setTabs([]);
      setError(errorText(err, 'Job Companion could not list your tabs.'));
    } finally {
      if (aliveRef.current) setBusy(null);
    }
  }, []);

  useEffect(() => {
    void listTabs(firstListing.current);
  }, [listTabs]);

  // Sent straight from the click: the Companion reads another tab only on a real click.
  const scanTab = async (tab: CompanionJobTab) => {
    const pending = bridgeRef.current.scanTabJobs(tab.id);
    setBusy('scan');
    setError(null);
    setScanning(tab);
    try {
      const next = parseTabScan(await pending);
      if (!aliveRef.current) return;
      setScan(next);
      setPicked(
        new Set(
          next.jobs.filter((job) => pickedByDefault(next.matches.get(job.key))).map((j) => j.key),
        ),
      );
    } catch (err) {
      if (aliveRef.current) setError(errorText(err, `Job Companion could not read ${tab.host}.`));
    } finally {
      if (aliveRef.current) setBusy(null);
    }
  };

  const runImport = async () => {
    if (!scan || picked.size === 0) return;
    const pending = bridgeRef.current.importJobs(importPayload(scan, picked));
    setBusy('import');
    setError(null);
    try {
      const outcome = parseTabImportResult(await pending);
      if (outcome.savedCount > 0) notifyApplicationsChanged();
      if (!aliveRef.current) return;
      setResult(outcome);
    } catch (err) {
      if (aliveRef.current) setError(errorText(err, 'Job Companion could not save those jobs.'));
    } finally {
      if (aliveRef.current) setBusy(null);
    }
  };

  const toggle = (key: string) =>
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const back = () => {
    setScan(null);
    setScanning(null);
    setError(null);
    setPicked(new Set());
  };

  const allPicked = scan !== null && scan.jobs.length > 0 && picked.size === scan.jobs.length;
  const finish = () => (result ? onDone(result) : onClose());

  let body: ReactNode;
  if (result) {
    body = (
      <div className="grid gap-2" role="status" aria-live="polite">
        <p className="text-[length:var(--fs-sm)] font-medium text-ink">
          {tabImportSummary(result).message}
        </p>
        {result.remaining > 0 ? (
          <p className="text-[length:var(--fs-xs)] text-ink3">
            {result.remaining} {result.remaining === 1 ? 'job was' : 'jobs were'} not saved. Let Job
            Companion sync, then import again.
          </p>
        ) : null}
        {result.error ? (
          <Notice compact badge="Not finished" badgeTone="warning" title={result.error} />
        ) : null}
      </div>
    );
  } else if (scan) {
    body = (
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p
            role="status"
            aria-live="polite"
            className="text-[length:var(--fs-xs)] font-medium text-ink2"
          >
            {scan.jobs.length === 0
              ? `No jobs found on ${scan.host || scanning?.host || 'that tab'}.`
              : `${scan.jobs.length} ${scan.jobs.length === 1 ? 'job' : 'jobs'} on ${
                  scan.host || scanning?.host
                } · ${picked.size} picked`}
          </p>
          {scan.jobs.length > 0 ? (
            <Button
              size="xs"
              variant="quiet"
              onClick={() =>
                setPicked(allPicked ? new Set() : new Set(scan.jobs.map((job) => job.key)))
              }
            >
              {allPicked ? 'Pick none' : 'Pick all'}
            </Button>
          ) : null}
        </div>
        {scan.jobs.length > 0 ? (
          <ul className="max-h-80 divide-y divide-[var(--jobs-hairline)] overflow-auto rounded-lg border border-[var(--jobs-hairline)]">
            {scan.jobs.map((job) => (
              <li key={job.key} className="flex items-start gap-2 px-2.5 py-2">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={picked.has(job.key)}
                  onChange={() => toggle(job.key)}
                  aria-label={`Import ${job.title}${job.company ? ` at ${job.company}` : ''}`}
                />
                <span className="grid min-w-0 flex-1 gap-1">
                  <span className="truncate text-[length:var(--fs-xs)] font-medium text-ink">
                    {job.title}
                  </span>
                  <span className="truncate text-[length:var(--fs-2xs)] text-ink3">
                    {[job.company, job.location].filter(Boolean).join(' · ') || 'Company unknown'}
                  </span>
                  <MatchBadges match={scan.matches.get(job.key)} />
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    );
  } else {
    body = (
      <div className="grid gap-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[length:var(--fs-xs)] text-ink3">
            Job Companion lists only the title and site of tabs that look like job pages.
          </p>
          <Button
            size="xs"
            variant="quiet"
            disabled={busy !== null}
            onClick={() => void listTabs(bridgeRef.current.listJobTabs())}
            aria-label="Refresh open tabs"
          >
            <RefreshCwIcon className={`h-3.5 w-3.5 ${busy === 'list' ? 'animate-spin' : ''}`} />
          </Button>
        </div>
        {tabs === null ? (
          <div
            role="status"
            aria-label="Loading open tabs"
            className="grid min-h-10 place-items-center"
          >
            <Loader2Icon className="h-4 w-4 animate-spin text-accent" aria-hidden />
          </div>
        ) : tabs.length === 0 && !error ? (
          <p className="text-[length:var(--fs-xs)] text-ink2">
            No job tabs are open. Open a job list or posting in another Chrome tab, then refresh.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--jobs-hairline)] rounded-lg border border-[var(--jobs-hairline)]">
            {tabs.map((tab) => (
              <li key={tab.id} className="flex items-center justify-between gap-2 px-2.5 py-2">
                <span className="grid min-w-0">
                  <span className="truncate text-[length:var(--fs-xs)] font-medium text-ink">
                    {tab.title}
                  </span>
                  <span className="truncate text-[length:var(--fs-2xs)] text-ink3">{tab.host}</span>
                </span>
                <Button
                  size="xs"
                  disabled={busy !== null}
                  onClick={() => void scanTab(tab)}
                  aria-label={`Scan ${tab.title}`}
                >
                  {busy === 'scan' && scanning?.id === tab.id ? (
                    <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  ) : (
                    <ScanSearchIcon className="h-3.5 w-3.5" aria-hidden />
                  )}
                  Scan
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <PipelineDialog
      title="Import from an open tab"
      description="Save jobs listed in another Chrome tab through Job Companion. Postings already in the LinearBits catalog are linked to it."
      icon={PanelTopIcon}
      hue="amber"
      loading={busy !== null}
      onClose={busy === 'import' ? () => undefined : finish}
      className="max-w-2xl"
    >
      <div className="jobs-dialog__body grid gap-3">
        {body}
        {error ? <Notice compact badge="Not done" badgeTone="warning" title={error} /> : null}
      </div>
      <div className="jobs-dialog__foot">
        {result ? (
          <Button variant="primary" size="sm" onClick={finish}>
            Done
          </Button>
        ) : scan ? (
          <>
            <Button variant="quiet" size="sm" disabled={busy !== null} onClick={back}>
              <ArrowLeftIcon className="h-3.5 w-3.5" aria-hidden />
              Other tabs
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={busy !== null || picked.size === 0}
              onClick={() => void runImport()}
            >
              {busy === 'import' ? (
                <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <DownloadIcon className="h-3.5 w-3.5" aria-hidden />
              )}
              {picked.size === 1 ? 'Import 1 job' : `Import ${picked.size} jobs`}
            </Button>
          </>
        ) : (
          <Button variant="quiet" size="sm" onClick={onClose}>
            Cancel
          </Button>
        )}
      </div>
    </PipelineDialog>
  );
}

/**
 * The tracker's entry point: a menu item, offered only when this Chrome's
 * Companion is paired here and can import tabs, and the dialog it opens.
 */
export function useTabImportFlow(
  bridge: TabImportBridge & { state: Bridge['state'] },
  enabled: boolean,
  onImported: (summary: ReturnType<typeof tabImportSummary>, result: TabImportResult) => void,
) {
  const [listing, setListing] = useState<Promise<unknown> | null>(null);
  const available = enabled && companionCanImportTabs(bridge.state);
  const onImportedRef = useRef(onImported);
  onImportedRef.current = onImported;
  const menuItem = (close: () => void) =>
    available ? (
      <MenuItem
        icon={PanelTopIcon}
        label="Import from an open tab…"
        hint="Jobs listed in another Chrome tab, through Job Companion"
        opensDialog
        close={close}
        onClick={() => {
          // Sent within the click's activation: the Companion lists tabs only for a real click.
          const pending = bridge.listJobTabs();
          pending.catch(() => undefined);
          setListing(pending);
        }}
      />
    ) : null;
  // Once open it stays until closed, even if a missed heartbeat hides the menu item.
  const dialog = listing ? (
    <TabImportDialog
      bridge={bridge}
      listing={listing}
      onClose={() => setListing(null)}
      onDone={(result) => {
        setListing(null);
        onImportedRef.current(tabImportSummary(result), result);
      }}
    />
  ) : null;
  return { menuItem, dialog };
}
