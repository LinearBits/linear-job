/** @vitest-environment happy-dom */
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthApi } from '@/platform/session/authContext';

vi.mock('@/shell/auth/ProductAuthGate', () => ({
  ProductAuthGate: ({ title }: { title: string }) => <h2>{title}</h2>,
}));

import { MockInterviewsGate } from './MockInterviewsGate';

function renderAs(auth: Partial<AuthApi>) {
  return render(
    <AuthContext.Provider value={{ configured: true, loading: false, ...auth } as AuthApi}>
      <MemoryRouter>
        <MockInterviewsGate>
          <p>mock list</p>
        </MockInterviewsGate>
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

describe('MockInterviewsGate', () => {
  afterEach(cleanup);

  it('asks a guest to sign in instead of showing a form that cannot save', () => {
    renderAs({ userId: 'anon-1', isAnonymous: true });
    expect(
      screen.getByRole('heading', { name: 'Practice for the interview you have coming up' }),
    ).toBeTruthy();
    expect(screen.queryByText('mock list')).toBeNull();
  });

  it('shows the mock interviews to a signed-in account', () => {
    renderAs({ userId: 'user-1', isAnonymous: false });
    expect(screen.getByText('mock list')).toBeTruthy();
  });
});
