/** @vitest-environment happy-dom */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const companion = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock('@jobs/shell/hub/shared/useCompanionBridge', () => ({
  useCompanionBridge: () => companion,
}));
vi.mock('./settingsContext', () => ({
  useJobsSettingsEnvironment: () => ({ signedIn: true, flags: { companion: true } }),
}));
vi.mock('./useAIProviderStatus', () => ({
  useAIProviderStatus: () => ({ status: null, loading: false }),
}));

import { ConnectionsCardSummary } from './HubSummaries';

afterEach(cleanup);

it.each([
  [{ installed: true, connected: true }, 'Companion linked'],
  [{ installed: true, connected: true, needsReconnect: true }, 'Companion needs reconnecting'],
  [{ installed: true, connected: true, accountMismatch: true }, 'Companion needs reconnecting'],
  [{ installed: true, connected: false, pairingPending: true }, 'Companion needs your OK'],
  [{ installed: false, connected: false }, 'Companion off'],
])('says how the Companion stands (%o)', (state, text) => {
  companion.state = state;
  render(<ConnectionsCardSummary snapshot={{} as never} />);
  expect(screen.getByText(new RegExp(`${text}$`))).toBeTruthy();
});
