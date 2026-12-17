import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';

export interface ConnectedApp {
  clientId: string;
  clientName: string;
  scopes: string[];
  connectedAt: string;
  lastUsedAt?: string;
}

export async function listConnectedApps(): Promise<{ apps: ConnectedApp[]; mcpUrl: string }> {
  const res = await apiRequestOrThrow<{ apps?: ConnectedApp[]; mcpUrl?: string }>(
    '/api/jobs/connected-apps',
  );
  return { apps: res?.apps ?? [], mcpUrl: res?.mcpUrl ?? '' };
}

export async function disconnectApp(clientId: string): Promise<void> {
  const url = clientId.includes('/')
    ? `/api/jobs/connected-apps?client_id=${encodeURIComponent(clientId)}`
    : `/api/jobs/connected-apps/${encodeURIComponent(clientId)}`;
  await apiRequestOrThrow(url, {
    method: 'DELETE',
  });
}

export interface TelegramLink {
  linked: boolean;
  dailySummary: boolean;
  summaryHour: number;
}

export interface TelegramStatus {
  configured: boolean;
  botUsername?: string;
  link: TelegramLink;
}

export async function getTelegram(): Promise<TelegramStatus> {
  return apiRequestOrThrow<TelegramStatus>('/api/jobs/telegram');
}

export async function createTelegramLinkCode(): Promise<{
  code: string;
  expiresAt: string;
  expiresInSeconds?: number;
  deepLink?: string;
}> {
  return apiRequestOrThrow('/api/jobs/telegram/link-code', { method: 'POST' });
}

export async function updateTelegram(
  patch: Partial<Pick<TelegramLink, 'dailySummary' | 'summaryHour'>>,
): Promise<TelegramLink> {
  const res = await apiRequestOrThrow<{ link: TelegramLink }>('/api/jobs/telegram', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  return res.link;
}

export async function unlinkTelegram(): Promise<void> {
  await apiRequestOrThrow('/api/jobs/telegram', { method: 'DELETE' });
}

/** RFC 7591 / CIMD client metadata, so snake_case. */
export interface OAuthClientInfo {
  client_id: string;
  client_name: string;
  client_kind?: string;
  redirect_uris: string[];
  scopes_supported?: string[];
}

export async function getOAuthClient(clientId: string): Promise<OAuthClientInfo> {
  const url = clientId.includes('/')
    ? `/api/jobs/oauth/client?client_id=${encodeURIComponent(clientId)}`
    : `/api/jobs/oauth/clients/${encodeURIComponent(clientId)}`;
  const res = await apiRequestOrThrow<{ client: OAuthClientInfo }>(url);
  return res.client;
}

export async function approveOAuth(input: {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope: string;
  state: string;
  resource?: string;
}): Promise<string> {
  const res = await apiRequestOrThrow<{ redirect: string }>('/api/jobs/oauth/authorize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return res.redirect;
}
