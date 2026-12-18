/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchResult = vi.hoisted(() => vi.fn());
vi.mock('@jobs/platform/api/platformClient', () => ({ platformFetchResult: fetchResult }));

import { ReportPostingDialog } from './ReportPostingDialog';
import { LinkOutNotice, linkOutSourceName } from './LinkOutNotice';

describe('ReportPostingDialog', () => {
  beforeEach(() => fetchResult.mockReset());
  afterEach(cleanup);

  it('sends the chosen reason and details, then thanks the member', async () => {
    fetchResult.mockResolvedValue({
      ok: true,
      status: 201,
      data: { jobId: 'job-1', reason: 'scam', ghostScore: 25 },
    });
    const onClose = vi.fn();
    render(<ReportPostingDialog jobId="job 1" company="Acme" onClose={onClose} />);
    const send = screen.getByRole('button', { name: 'Send report' });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('It looks like a scam'));
    fireEvent.change(screen.getByLabelText('Details (optional)'), {
      target: { value: '  asks for a fee  ' },
    });
    fireEvent.click(send);
    await screen.findByRole('status');
    expect(fetchResult).toHaveBeenCalledWith('/api/jobs/jobs/job%201/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'scam', details: 'asks for a fee' }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('explains the rate limit', async () => {
    fetchResult.mockResolvedValue({ ok: false, status: 429, error: 'daily report limit reached' });
    render(<ReportPostingDialog jobId="job-1" company="Acme" onClose={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('The role is closed or filled'));
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('You have sent a lot of reports'),
    );
  });
});

describe('LinkOutNotice', () => {
  afterEach(cleanup);

  it('names the source and links to the full posting', () => {
    render(<LinkOutNotice url="https://www.builtin.com/job/billing-engineer/1" />);
    const link = screen.getByRole('link', { name: /Read the full posting on Built In/ });
    expect(link.getAttribute('href')).toBe('https://www.builtin.com/job/billing-engineer/1');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('falls back to the host and refuses unsafe links', () => {
    expect(linkOutSourceName('https://careers.acme.example/jobs/1')).toBe('careers.acme.example');
    expect(linkOutSourceName('https://uk.indeed.com/viewjob?jk=1')).toBe('Indeed');
    const { container } = render(<LinkOutNotice url="javascript:alert(1)" />);
    expect(container.textContent).toBe('');
  });
});
