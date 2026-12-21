import type { ResumeMapping } from '@/platform/api/resumesApi';
import { apiRequestOrThrow } from './platformClient';

/** What the candidate's résumé said when they applied, section by section. */
export async function getApplicantResumeSections(
  organizationId: string,
  submissionId: string,
): Promise<ResumeMapping> {
  const { mapping } = await apiRequestOrThrow<{ mapping: ResumeMapping }>(
    `/api/employer/organizations/${encodeURIComponent(organizationId)}/applicants/${encodeURIComponent(submissionId)}/resume?view=sections`,
  );
  return mapping;
}
