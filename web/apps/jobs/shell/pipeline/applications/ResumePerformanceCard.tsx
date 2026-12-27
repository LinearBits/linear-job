import { useMemo, useState } from 'react';
import { FileTextIcon, Loader2Icon } from 'lucide-react';
import {
  getResumeApplicationStats,
  type ResumeApplicationStat,
} from '@jobs/shell/apply/ai-apply/aiApplyApi';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { listResumesResult, type ResumeSummary } from '@jobs/shell/resumes/data/resumesApi';

function statsFromApplications(applications: readonly Application[]): ResumeApplicationStat[] {
  const byResume = new Map<string, ResumeApplicationStat>();
  for (const app of applications) {
    if (app.status === 'tentative' || !app.resumeId) continue;
    let row = byResume.get(app.resumeId);
    if (!row) {
      row = {
        resumeId: app.resumeId,
        total: 0,
        saved: 0,
        applied: 0,
        interviewing: 0,
        offer: 0,
        accepted: 0,
        rejected: 0,
        withdrawn: 0,
        noResponse: 0,
        submitted: 0,
        responseRate: 0,
        interviewRate: 0,
      };
      byResume.set(app.resumeId, row);
    }
    row.total += 1;
    if (app.status === 'saved') row.saved += 1;
    else if (app.status === 'applied') row.applied += 1;
    else if (app.status === 'interviewing') row.interviewing += 1;
    else if (app.status === 'offer') row.offer += 1;
    else if (app.status === 'accepted') row.accepted += 1;
    else if (app.status === 'rejected') row.rejected += 1;
    else if (app.status === 'withdrawn') row.withdrawn += 1;
    else if (app.status === 'no_response') row.noResponse += 1;
  }
  const list = [...byResume.values()];
  for (const row of list) {
    row.submitted =
      row.applied +
      row.interviewing +
      row.offer +
      row.accepted +
      row.rejected +
      row.withdrawn +
      row.noResponse;
    if (row.submitted > 0) {
      const responded = row.interviewing + row.offer + row.accepted + row.rejected;
      const interviews = row.interviewing + row.offer + row.accepted;
      row.responseRate = Math.round((responded / row.submitted) * 1000) / 10;
      row.interviewRate = Math.round((interviews / row.submitted) * 1000) / 10;
    }
  }
  return list.sort((a, b) => b.total - a.total);
}

/**
 * Displays per-résumé conversion performance so Senior SWEs juggling multiple
 * role resumes can compare which version earns the highest reply and interview
 * rates, with an on-demand server refresh for full paginated history.
 */
export function ResumePerformanceCard({
  applications = [],
  resumes = [],
  signedIn = false,
}: {
  applications?: readonly Application[];
  resumes?: readonly ResumeSummary[];
  signedIn?: boolean;
}) {
  const localStats = useMemo(() => statsFromApplications(applications), [applications]);
  const [serverStats, setServerStats] = useState<ResumeApplicationStat[] | null>(null);
  const [loadedResumes, setLoadedResumes] = useState<readonly ResumeSummary[]>(resumes);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const stats = serverStats ?? localStats;
  const titleById = new Map(
    loadedResumes.map((r) => [r.id, r.title || r.originalFilename || 'Résumé']),
  );

  const refreshFromServer = async () => {
    if (loading || !signedIn) return;
    setLoading(true);
    setFailed(false);
    try {
      const [rows, listRes] = await Promise.all([
        typeof getResumeApplicationStats === 'function'
          ? getResumeApplicationStats().catch(() => null)
          : Promise.resolve([]),
        loadedResumes.length > 0
          ? Promise.resolve({ ok: true as const, data: loadedResumes })
          : listResumesResult().catch(() => ({ ok: false as const, data: [] })),
      ]);
      if (rows === null) setFailed(true);
      else if (rows.length > 0) setServerStats(rows);
      if (listRes.ok && listRes.data.length > 0) setLoadedResumes(listRes.data);
    } finally {
      setLoading(false);
    }
  };

  if (stats.length === 0) return null;

  return (
    <section className="grid gap-2 border-t border-[var(--jobs-hairline)] pt-3">
      <div className="flex items-center justify-between gap-2 text-xs font-semibold text-ink">
        <span className="inline-flex items-center gap-1.5">
          <FileTextIcon className="h-3.5 w-3.5 text-accent" aria-hidden />
          Résumé version performance
        </span>
        {signedIn && !serverStats ? (
          <button
            tabIndex={loading ? -1 : 0}
            type="button"
            disabled={loading}
            onClick={() => void refreshFromServer()}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-ink3 hover:text-ink hover:underline"
          >
            {loading ? <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden /> : null}
            All history
          </button>
        ) : null}
      </div>
      {failed ? (
        <p role="alert" className="text-[12px] text-bad">
          Could not load all history. These figures cover the roles loaded here.
        </p>
      ) : null}
      <div className="grid gap-1.5">
        {stats.map((row, index) => (
          <div
            key={row.resumeId}
            className="grid gap-0.5 rounded-lg border border-edge bg-panel2/40 px-2.5 py-2 text-xs"
          >
            <p className="truncate font-medium text-ink">
              {titleById.get(row.resumeId) ?? `Résumé version ${index + 1}`}
            </p>
            <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-ink3">
              <span>{row.submitted} sent</span>
              <span>{row.responseRate}% reply</span>
              <span>{row.interviewRate}% interview</span>
              {row.offer + row.accepted > 0 ? (
                <span className="font-medium text-good">
                  {row.offer + row.accepted} offer{row.offer + row.accepted === 1 ? '' : 's'}
                </span>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
