import { useCallback, useMemo, type MutableRefObject } from 'react';
import { useToast } from '@linearbits/shared/ui/toast';
import type { JobsUiPrefsState } from '@jobs/hooks/useJobsUiPrefs';
import type { JobSummary } from '@jobs/shell/jobs/data/jobsApi';

/** The key a hidden company is stored under: its lower-cased name. */
function companyKey(name: string | null | undefined): string {
  return (name ?? '').trim().toLowerCase();
}

export function useJobSearchVisibility({
  jobs,
  prefs,
  unseenOnly,
  selectedJobId,
  selectedJobIdRef,
  hideJob,
  unhideJob,
  updateUiPrefs,
  setSelectedJobId,
}: {
  jobs: JobSummary[];
  prefs: JobsUiPrefsState;
  unseenOnly: boolean;
  selectedJobId: string | null;
  selectedJobIdRef: MutableRefObject<string | null>;
  hideJob: (id: string) => void;
  unhideJob: (id: string) => void;
  updateUiPrefs: (updater: (prev: JobsUiPrefsState) => JobsUiPrefsState) => void;
  setSelectedJobId: (id: string | null, replace?: boolean) => void;
}) {
  const { push: toast } = useToast();
  const hiddenSet = useMemo(() => new Set(prefs.hiddenJobIds), [prefs.hiddenJobIds]);
  const viewedSet = useMemo(() => new Set(prefs.viewedJobIds), [prefs.viewedJobIds]);
  const hiddenCompanySet = useMemo(
    () => new Set(prefs.hiddenCompanies.map(companyKey)),
    [prefs.hiddenCompanies],
  );
  // The catalog already excludes hidden companies on the server; this also
  // drops them from the page on screen the moment one is hidden.
  const companyVisibleJobs = useMemo(
    () =>
      hiddenCompanySet.size === 0
        ? jobs
        : jobs.filter(
            (job) =>
              !hiddenCompanySet.has(companyKey(job.companyName)) &&
              !hiddenCompanySet.has(companyKey(job.companySlug)),
          ),
    [jobs, hiddenCompanySet],
  );
  const visibleJobs = useMemo(
    () =>
      hiddenSet.size === 0
        ? companyVisibleJobs
        : companyVisibleJobs.filter((job) => !hiddenSet.has(job.id)),
    [companyVisibleJobs, hiddenSet],
  );

  const displayJobs = useMemo(
    () => (unseenOnly ? visibleJobs.filter((job) => !viewedSet.has(job.id)) : visibleJobs),
    [unseenOnly, viewedSet, visibleJobs],
  );
  const drawerJobs = useMemo(
    () =>
      unseenOnly
        ? visibleJobs.filter((job) => job.id === selectedJobId || !viewedSet.has(job.id))
        : visibleJobs,
    [selectedJobId, unseenOnly, viewedSet, visibleJobs],
  );

  const selectedIndex = selectedJobId
    ? drawerJobs.findIndex((job) => job.id === selectedJobId)
    : -1;
  const selectedPosition = useMemo(
    () => (selectedIndex >= 0 ? { index: selectedIndex, total: drawerJobs.length } : null),
    [drawerJobs.length, selectedIndex],
  );
  const handleStepJob = useCallback(
    (direction: 1 | -1) => {
      const target = selectedIndex >= 0 ? drawerJobs[selectedIndex + direction] : undefined;
      if (target) setSelectedJobId(target.id, true);
    },
    [drawerJobs, selectedIndex, setSelectedJobId],
  );

  const handleNotInterested = useCallback(
    (job: JobSummary) => {
      const index = drawerJobs.findIndex((item) => item.id === job.id);
      const next = index >= 0 ? drawerJobs[index + 1] : undefined;
      hideJob(job.id);
      if (next) setSelectedJobId(next.id, true);
      else setSelectedJobId(null);
      toast('Role hidden from your results', 'info', {
        label: 'Undo',
        onClick: () => {
          unhideJob(job.id);
          if (selectedJobIdRef.current) setSelectedJobId(job.id, true);
        },
      });
    },
    [drawerJobs, hideJob, selectedJobIdRef, setSelectedJobId, toast, unhideJob],
  );
  const hiddenVisibleCount = companyVisibleJobs.length - visibleJobs.length;

  const unhideCompany = useCallback(
    (name: string) => {
      const key = companyKey(name);
      updateUiPrefs((prev) => ({
        ...prev,
        hiddenCompanies: prev.hiddenCompanies.filter((item) => item !== key),
      }));
    },
    [updateUiPrefs],
  );
  const unhideAllCompanies = useCallback(
    () => updateUiPrefs((prev) => ({ ...prev, hiddenCompanies: [] })),
    [updateUiPrefs],
  );
  const handleHideCompany = useCallback(
    (job: JobSummary) => {
      const key = companyKey(job.companyName);
      if (!key) return;
      updateUiPrefs((prev) =>
        prev.hiddenCompanies.includes(key)
          ? prev
          : { ...prev, hiddenCompanies: [...prev.hiddenCompanies, key].slice(-100) },
      );
      toast(`Hiding roles from ${job.companyName}`, 'info', {
        label: 'Undo',
        onClick: () => unhideCompany(key),
      });
    },
    [toast, unhideCompany, updateUiPrefs],
  );
  const handleHideSelected = useCallback(
    (jobIds: string[]) => {
      const added = jobIds.filter((id) => !prefs.hiddenJobIds.includes(id));
      if (added.length === 0) return;
      updateUiPrefs((prev) => ({
        ...prev,
        hiddenJobIds: Array.from(new Set([...prev.hiddenJobIds, ...added])).slice(-200),
      }));
      toast(
        added.length === 1 ? 'Role hidden from your results' : `${added.length} roles hidden`,
        'info',
        {
          label: 'Undo',
          onClick: () =>
            updateUiPrefs((prev) => ({
              ...prev,
              hiddenJobIds: prev.hiddenJobIds.filter((id) => !added.includes(id)),
            })),
        },
      );
    },
    [prefs.hiddenJobIds, toast, updateUiPrefs],
  );

  return {
    viewedSet,
    visibleJobs,
    displayJobs,
    selectedPosition,
    hiddenVisibleCount,
    handleStepJob,
    handleNotInterested,
    unhideCompany,
    unhideAllCompanies,
    handleHideCompany,
    handleHideSelected,
  };
}
