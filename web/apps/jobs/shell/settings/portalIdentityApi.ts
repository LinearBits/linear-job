import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';
import type { AIApplyIdentity, SiteAccount } from '@jobs/shell/apply/ai-apply/aiApplyApi';

export interface PortalIdentityOverview {
  identity: AIApplyIdentity;
  accounts: SiteAccount[];
  accountSites: string[];
}

/** Loads the signed-in candidate's Apply email, username, legacy password status and saved site accounts. */
export async function getPortalIdentity(signal?: AbortSignal): Promise<PortalIdentityOverview> {
  return apiRequestOrThrow<PortalIdentityOverview>(
    '/api/jobs/portal-identity',
    signal ? { signal } : undefined,
  );
}
