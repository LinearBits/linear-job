/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NetworkContactOverview } from '@jobs/shell/jobs/data/featuresApi';

vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => ({ push: vi.fn() }) }));
vi.mock('@jobs/shell/apply/templates/useTemplateProfile', async () => {
  const { EMPTY_PROFILE } = await import('@jobs/shell/apply/templates/writingContext');
  return { useTemplateProfile: () => ({ ...EMPTY_PROFILE, name: 'Sam Lee' }) };
});

import { OutreachDialog } from './NetworkOutreachDialog';

const contact = {
  id: 'c1',
  fullName: 'Dana Wu',
  companyName: 'Acme',
  relationship: 'referral',
  matchingApplications: [],
  suggestedMessage: 'Hi Dana, how are you?',
} as unknown as NetworkContactOverview;

const note = () => screen.getByLabelText('Message or note') as HTMLTextAreaElement;

afterEach(cleanup);

describe('OutreachDialog templates', () => {
  it('replaces the untouched suggestion, and keeps words the person typed', async () => {
    render(<OutreachDialog contact={contact} onClose={vi.fn()} onLogged={vi.fn()} />);
    const pick = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Insert template' }));
      const menu = await screen.findByRole('menu', { name: 'Templates' }, { timeout: 30_000 });
      fireEvent.click(within(menu).getAllByRole('menuitem')[0]!);
      const add = screen.queryByRole('button', { name: 'Add to message' });
      if (add) fireEvent.click(add);
    };
    await pick();
    await waitFor(() => expect(note().value).toMatch(/^Hi Dana,/));
    expect(note().value).not.toContain('how are you?');
    expect(note().value).toMatch(/Sam Lee$/);

    fireEvent.change(note(), { target: { value: 'My own words.' } });
    await pick();
    await waitFor(() => expect(note().value).toMatch(/^My own words\.\n\nHi Dana,/));
  }, 60_000);

  it('points at gaps left in the message', () => {
    render(<OutreachDialog contact={contact} onClose={vi.fn()} onLogged={vi.fn()} />);
    fireEvent.change(note(), { target: { value: 'Hi [[first name]], hello.' } });
    expect(screen.getByRole('status').textContent).toContain('[[first name]]');
  });
});
