import {
  platformAuthRequest,
  platformFetchStatus,
  type FetchResult,
} from '@linearbits/shared/api/client';

export interface AdminAIProviderStats {
  totalProfilesWithKeys: number;
  byProvider: Record<string, number>;
  usage24h: {
    totalCalls: number;
    totalErrors: number;
    byProvider: Record<string, { calls: number; errors: number }>;
  };
}

/** One provider members can connect, as the server's catalog lists it. */
export interface AdminAIProviderDefinition {
  id: string;
  label: string;
  description: string;
}

export interface AdminAISettingsResponse {
  platformFallbackEnabled: boolean;
  disabledProviders: string[];
  /** Every provider the server supports; the switches list exactly these. */
  catalog?: AdminAIProviderDefinition[];
  stats: AdminAIProviderStats;
}

export interface UpdateAdminAISettingsInput {
  platformFallbackEnabled: boolean;
  disabledProviders: string[];
}

export async function fetchAdminAIProviders(): Promise<FetchResult<AdminAISettingsResponse>> {
  return platformFetchStatus<AdminAISettingsResponse>('/api/admin/ai-providers');
}

export async function updateAdminAIProviders(
  input: UpdateAdminAISettingsInput,
): Promise<FetchResult<AdminAISettingsResponse>> {
  return platformAuthRequest<AdminAISettingsResponse>('/api/admin/ai-providers', {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}
