import { isLocalId } from '@jobs/lib/persistence/localId';
import type { JobSearchQuery } from '@jobs/lib/types/jobTypes';

export function buildJobSearchQuery(f: JobSearchQuery): string {
  const params = new URLSearchParams();
  if (f.q) params.set('q', f.q);
  if (f.roles?.length) params.set('role', f.roles.join(','));
  if (f.country) params.set('country', f.country);
  if (f.company) params.set('company', f.company);
  if (f.remote) params.set('remote', f.remote);
  if (f.status) params.set('status', f.status);
  if (f.source) params.set('source', f.source);
  if (f.location) params.set('location', f.location);
  if (f.department) params.set('department', f.department);
  if (f.workMode) params.set('workMode', f.workMode);
  const empParam = f.employmentTypes?.length ? f.employmentTypes.join(',') : f.employmentType || '';
  if (empParam) params.set('employmentType', empParam);
  if (f.contractTypes?.length) params.set('contractTypes', f.contractTypes.join(','));
  if (f.payPeriod === 'hour') params.set('payPeriod', 'hour');
  if (f.payUnit) params.set('payUnit', f.payUnit);
  if (f.seniority) params.set('seniority', f.seniority);
  // Whole, ordered int32 bounds: the server answers 400 to anything else.
  const salaryBounds = [f.salaryMin, f.salaryMax].map((value) =>
    value === undefined || !Number.isFinite(value) || value < 0
      ? undefined
      : Math.min(Math.floor(value), 2_147_483_647),
  );
  let [salaryMin, salaryMax] = salaryBounds;
  if (salaryMin !== undefined && salaryMax !== undefined && salaryMin > salaryMax) {
    [salaryMin, salaryMax] = [salaryMax, salaryMin];
  }
  if (salaryMin !== undefined) params.set('salaryMin', String(salaryMin));
  if (salaryMax !== undefined) params.set('salaryMax', String(salaryMax));
  if (f.salaryCurrency) params.set('salaryCurrency', f.salaryCurrency);
  if (f.sponsorship) params.set('sponsorship', f.sponsorship);
  if (f.eligibleOnly !== undefined) params.set('eligibleOnly', String(f.eligibleOnly));
  if (f.excludeClearance !== undefined) params.set('excludeClearance', String(f.excludeClearance));
  if (f.payTransparency) params.set('payTransparency', f.payTransparency);
  if (f.benefits?.length) {
    // "€1,000 referral bonus" would split at its comma in the list form.
    const listed = f.benefits.filter((benefit) => !benefit.includes(','));
    if (listed.length) params.set('benefits', listed.join(','));
    for (const benefit of f.benefits) {
      if (benefit.includes(',')) params.append('benefit', benefit);
    }
  }
  if (f.industry) params.set('industry', f.industry);
  if (f.companySize) params.set('companySize', f.companySize);
  if (f.applicationChannel) params.set('applicationChannel', f.applicationChannel);
  if (f.postedWithinDays) params.set('postedWithinDays', String(f.postedWithinDays));
  if (f.postedWithinHours) params.set('postedWithinHours', String(f.postedWithinHours));
  if (f.excludedCompanies?.length) {
    // "Toast, Inc." would split at its comma in the list form, so such names
    // travel one per `excludeCompany` param.
    const listed = f.excludedCompanies.filter((name) => !name.includes(','));
    if (listed.length) params.set('excludeCompanies', listed.join(','));
    for (const name of f.excludedCompanies) {
      if (name.includes(',')) params.append('excludeCompany', name);
    }
  }
  if (f.excludedSkills?.length) params.set('excludeSkills', f.excludedSkills.join(','));
  if (f.changedWithinDays) params.set('changedWithinDays', String(f.changedWithinDays));
  if (f.ghostRisk) params.set('ghostRisk', f.ghostRisk);
  // The server rejects a floor without a resume, so they travel together or not at all.
  // Guest `local-…` resume pointers must never reach requireOwnedResume.
  const cloudResumeId = f.resumeId && !isLocalId(f.resumeId) ? f.resumeId : undefined;
  if (cloudResumeId) params.set('resumeId', cloudResumeId);
  if (f.matchFloor !== undefined && cloudResumeId) {
    params.set('matchFloor', String(f.matchFloor));
  }
  if (f.skills?.length) params.set('skills', f.skills.join(','));
  if (f.sort) params.set('sort', f.sort);
  if (f.lat !== undefined && f.lng !== undefined && f.radiusKm !== undefined) {
    params.set('lat', String(f.lat));
    params.set('lng', String(f.lng));
    params.set('radiusKm', String(f.radiusKm));
  }
  if (f.includeRemote !== undefined) {
    params.set('includeRemote', String(f.includeRemote));
  }
  if (f.limit !== undefined) params.set('limit', String(f.limit));
  if (f.offset !== undefined) params.set('offset', String(f.offset));
  if (f.cursor) params.set('cursor', f.cursor);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}
