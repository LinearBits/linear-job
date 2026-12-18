import { resolveSalary } from '@jobs/lib/format';
import type { Application, JobSummary, MatchMap } from '@jobs/shell/jobs/data/jobsApi';
import { jobEligibility } from '@jobs/shell/jobs/data/jobEligibility';
import { displayMatchScore } from './matchExplain';

const criteria = {
  fit: 'Best résumé fit',
  pay: 'Highest pay ceiling',
  risk: 'Lowest ghost risk',
  posted: 'Newest listing',
};
export type ComparePriority = 'overall' | keyof typeof criteria;

function uniqueLeader(rows: JobSummary[], value: (job: JobSummary) => number | null) {
  const ranked = rows
    .flatMap((job) => {
      const score = value(job);
      return score === null || !Number.isFinite(score) ? [] : [{ id: job.id, score }];
    })
    .sort((a, b) => b.score - a.score);
  const [first, second] = ranked;
  return first && second && first.score > second.score ? first.id : null;
}

export function comparisonModel(
  jobs: JobSummary[],
  matches: MatchMap,
  applications: Map<string, Application>,
  priority: ComparePriority,
  now: number,
) {
  const eligible = (job: JobSummary) => {
    const app = applications.get(job.id);
    return (!app || app.status === 'saved') && jobEligibility(job, now).canApply;
  };
  const candidates = jobs.filter(eligible);
  const salaries = new Map(jobs.map((job) => [job.id, resolveSalary(job)]));
  const pay = candidates.flatMap((job) => {
    const comp = salaries.get(job.id);
    return comp ? [comp] : [];
  });
  const sameUnit =
    pay.length > 1 &&
    pay.every(
      (comp) =>
        comp.currency &&
        comp.currency.toUpperCase() === pay[0]?.currency?.toUpperCase() &&
        comp.unit === pay[0]?.unit,
    );
  const fitOf = (id: string) => displayMatchScore(matches[id] ?? null);
  const winners = {
    fit: uniqueLeader(candidates, (job) => fitOf(job.id)),
    pay: sameUnit ? uniqueLeader(candidates, (job) => salaries.get(job.id)?.max ?? null) : null,
    risk: uniqueLeader(candidates, (job) => -Math.round(job.ghostScore)),
    posted: uniqueLeader(candidates, (job) => {
      const date = Date.parse(job.postedAt ?? '');
      return date <= now ? -Math.floor((now - date) / 86_400_000) : null;
    }),
  };
  const available = (Object.keys(criteria) as (keyof typeof criteria)[]).filter(
    (key) => winners[key],
  );
  const selected = priority !== 'overall' && winners[priority] ? priority : 'overall';
  const reasons = (id: string) =>
    available.filter((key) => winners[key] === id).map((key) => criteria[key]);
  const leaderId =
    selected === 'overall'
      ? uniqueLeader(candidates, (job) => reasons(job.id).length)
      : winners[selected];
  const leader = candidates.find((job) => job.id === leaderId);
  return {
    bestMatchId: winners.fit,
    topPayId: winners.pay,
    lowestGhostId: winners.risk,
    freshestId: winners.posted,
    available,
    criteria,
    selected,
    salaries,
    eligible,
    fitOf,
    payMismatch: pay.length > 1 && !sameUnit,
    decisionLeader: leader ? { job: leader, reasons: reasons(leader.id) } : null,
  };
}
