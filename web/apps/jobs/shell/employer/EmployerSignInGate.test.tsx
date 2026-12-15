/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { authDialogRequest, closeAuthDialog } from '@/platform/session/authDialogStore';
import { EmployerSignInGate } from './EmployerSignInGate';

describe('EmployerSignInGate', () => {
  afterEach(() => closeAuthDialog({ signedIn: false }));

  it('presents the complete employer workflow without implying access to private candidates', () => {
    render(<EmployerSignInGate />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Sign in to hire engineers' }),
    ).toBeTruthy();
    expect(screen.getByText('Verified job publishing')).toBeTruthy();
    expect(screen.getByText('Consent-based candidate review')).toBeTruthy();
    expect(screen.getByText('Interview Room and team inbox')).toBeTruthy();
    expect(screen.getByText('Publish a verified tech role')).toBeTruthy();
    expect(screen.getByText('Review engineers who chose to apply')).toBeTruthy();
    expect(
      screen.getByText(/Candidate documents stay private until the candidate applies/i),
    ).toBeTruthy();
  });

  it('opens the app sign-in dialog from its call to action', () => {
    render(<EmployerSignInGate />);

    fireEvent.click(screen.getByRole('button', { name: 'Sign in free' }));

    expect(authDialogRequest()).not.toBeNull();
  });
});
