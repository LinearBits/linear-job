/** @vitest-environment happy-dom */
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  EMPTY_MANUAL_LEAD,
  ManualLeadFields,
  manualLeadPayload,
  type ManualLeadDraft,
} from './ManualLeadFields';

function Harness() {
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState('');
  const [location, setLocation] = useState('');
  const [link, setLink] = useState('');
  const [draft, setDraft] = useState<ManualLeadDraft>(EMPTY_MANUAL_LEAD);
  return (
    <ManualLeadFields
      title={title}
      company={company}
      location={location}
      link={link}
      onTitle={setTitle}
      onCompany={setCompany}
      onLocation={setLocation}
      onLink={setLink}
      draft={draft}
      onDraft={setDraft}
    />
  );
}

afterEach(cleanup);

describe('ManualLeadFields', () => {
  it('defaults to Full-time, Remote, /year and replaces filter word Any with Not specified', () => {
    render(<Harness />);
    const jobType = screen.getByLabelText('Job type') as HTMLSelectElement;
    const workMode = screen.getByLabelText('Work mode') as HTMLSelectElement;
    const unit = screen.getByLabelText('Unit') as HTMLSelectElement;

    expect(jobType.value).toBe('full_time');
    expect(workMode.value).toBe('remote');
    expect(unit.value).toBe('year');
    expect(Array.from(jobType.options).map((o) => o.textContent)).toContain('Not specified');
    expect(Array.from(jobType.options).map((o) => o.textContent)).not.toContain('Any');
    expect(manualLeadPayload(EMPTY_MANUAL_LEAD)).toMatchObject({
      employmentType: 'full_time',
      workMode: 'remote',
      leadSource: 'recruiter_inbound',
      priority: 'medium',
    });
  });

  it('applies quick-fill presets for Hourly contract, Full-time role, and Recruiter inbound', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Hourly contract' }));
    expect((screen.getByLabelText('Job type') as HTMLSelectElement).value).toBe('contract');
    expect((screen.getByLabelText('Contract subtype') as HTMLSelectElement).value).toBe('w2');
    expect((screen.getByLabelText('Lead source') as HTMLSelectElement).value).toBe(
      'staffing_agency',
    );
    expect((screen.getByLabelText('Unit') as HTMLSelectElement).value).toBe('hour');

    fireEvent.click(screen.getByRole('button', { name: 'Full-time role' }));
    expect((screen.getByLabelText('Job type') as HTMLSelectElement).value).toBe('full_time');
    expect((screen.getByLabelText('Contract subtype') as HTMLSelectElement).value).toBe('');
    expect((screen.getByLabelText('Lead source') as HTMLSelectElement).value).toBe('company_site');
    expect((screen.getByLabelText('Unit') as HTMLSelectElement).value).toBe('year');
  });

  it('sets a follow-up day with a ready next action, and keeps a day already chosen', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('Job details, pay and follow-up'));
    const next = screen.getByRole('group', { name: 'Common next actions' });
    const chips = within(next).getAllByRole('button');
    const followUp = screen.getByLabelText('Follow-up date') as HTMLInputElement;

    fireEvent.click(chips[0]!);
    expect((screen.getByLabelText('Next action (optional)') as HTMLInputElement).value).toBe(
      chips[0]!.textContent,
    );
    expect(followUp.value).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    fireEvent.change(followUp, { target: { value: '2027-03-01' } });
    fireEvent.click(chips[1]!);
    expect(followUp.value).toBe('2027-03-01');
  });
});
