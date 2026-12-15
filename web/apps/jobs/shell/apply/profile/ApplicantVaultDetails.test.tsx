/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApplicantProfile } from '@jobs/lib/types/jobTypes';
import {
  ApplicantVaultDetails,
  MAX_LANGUAGES,
  validCertificationYear,
} from './ApplicantVaultDetails';

const PROFILE = {
  profileId: 'p1',
  fullName: 'Sam Rivera',
  firstName: 'Sam',
  lastName: 'Rivera',
  noticePeriod: '2 weeks',
  languages: [{ language: 'Spanish', proficiency: 'Fluent' }],
  certifications: [{ name: 'CKA', issuer: 'CNCF', year: '2023' }],
} as unknown as ApplicantProfile;

function renderDetails(profile: ApplicantProfile = PROFILE) {
  const onChange = vi.fn();
  render(
    <ApplicantVaultDetails profile={profile} onChange={onChange} idFor={(key) => `f-${key}`} />,
  );
  return onChange;
}

afterEach(() => cleanup());

describe('ApplicantVaultDetails', () => {
  it('edits split names and the notice period', () => {
    const onChange = renderDetails();
    expect((screen.getByLabelText('First name') as HTMLInputElement).value).toBe('Sam');
    fireEvent.change(screen.getByLabelText('Preferred name (optional)'), {
      target: { value: 'Sammy' },
    });
    fireEvent.change(screen.getByLabelText('Notice period'), { target: { value: '1 month' } });
    expect(onChange).toHaveBeenCalledWith('preferredName', 'Sammy');
    expect(onChange).toHaveBeenCalledWith('noticePeriod', '1 month');
  });

  it('adds, edits and removes languages', () => {
    const onChange = renderDetails();
    const select = screen.getByLabelText('Proficiency for language 1') as HTMLSelectElement;
    expect(Array.from(select.options).some((opt) => opt.value === '')).toBe(false);
    fireEvent.change(select, {
      target: { value: 'Native' },
    });
    expect(onChange).toHaveBeenLastCalledWith('languages', [
      { language: 'Spanish', proficiency: 'Native' },
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Add language' }));
    expect(onChange).toHaveBeenLastCalledWith('languages', [
      { language: 'Spanish', proficiency: 'Fluent' },
      { language: '', proficiency: 'Professional' },
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove language 1' }));
    expect(onChange).toHaveBeenLastCalledWith('languages', []);
  });

  it('stops offering more languages at the server cap', () => {
    renderDetails({
      ...PROFILE,
      languages: Array.from({ length: MAX_LANGUAGES }, (_, i) => ({
        language: `L${i}`,
        proficiency: '',
      })),
    });
    expect(screen.queryByRole('button', { name: 'Add language' })).toBeNull();
  });

  it('adds certifications and flags a year the server would refuse', () => {
    const onChange = renderDetails({
      ...PROFILE,
      certifications: [{ name: 'CKA', issuer: 'CNCF', year: '23' }],
    });
    expect(screen.getByText('Enter a year like 2021.')).toBeTruthy();
    expect(screen.getByLabelText('Year for certification 1').getAttribute('aria-invalid')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add certification' }));
    expect(onChange).toHaveBeenLastCalledWith('certifications', [
      { name: 'CKA', issuer: 'CNCF', year: '23' },
      { name: '', issuer: '', year: '' },
    ]);
  });

  it('accepts a blank year or a four-digit year from 1900 to 2099', () => {
    expect(validCertificationYear('')).toBe(true);
    expect(validCertificationYear(' 2021 ')).toBe(true);
    expect(validCertificationYear('1899')).toBe(false);
    expect(validCertificationYear('21')).toBe(false);
  });
});
