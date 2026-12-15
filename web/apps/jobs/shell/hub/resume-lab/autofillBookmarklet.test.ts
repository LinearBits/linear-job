/**
 * @vitest-environment happy-dom
 * Tests the assisted-apply bookmarklet snippet by running the exact code the
 * `javascript:` URI carries — the user pastes this into an ATS page, so the
 * emitted body is what has to behave, not the builder around it.
 */
import { describe, expect, it, beforeEach, vi } from 'vitest';
import type { ApplicantProfile } from '../auto-apply/autoApplyApi';
import { buildAutofillBookmarklet } from './autofillBookmarklet';

const vault: ApplicantProfile = {
  profileId: 'p1',
  fullName: 'Sam Rivera',
  email: 's@example.com',
  phone: '+1 555 0100',
  location: 'Remote',
  address: '1 Main St',
  workAuthorized: true,
  needsSponsorship: false,
  willingToRelocate: null,
  salaryExpectation: '$150k',
  linkedinUrl: 'https://linkedin.com/in/sam',
  githubUrl: 'https://github.com/sam',
  portfolioUrl: 'https://sam.dev',
  gender: '',
  veteranStatus: '',
  disabilityStatus: '',
  createdAt: '2026-07-21T00:00:00.000Z',
  updatedAt: '2026-07-21T00:00:00.000Z',
};

/** Decodes the `javascript:` URI and runs its body against the current document. */
function runBookmarklet(profile: ApplicantProfile = vault): void {
  const href = buildAutofillBookmarklet(profile);
  const body = decodeURIComponent(href.slice('javascript:'.length));
  new Function(body)();
}

const byId = (id: string) => document.getElementById(id) as HTMLInputElement;

describe('autofill bookmarklet body', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.stubGlobal('alert', vi.fn());
  });

  it('fills matching blank fields', () => {
    document.body.innerHTML = `
      <label for="e">Email</label><input id="e" type="email">
      <label for="p">Phone</label><input id="p" type="tel">
      <label for="l">LinkedIn URL</label><input id="l" type="url">
    `;
    runBookmarklet();
    expect(byId('e').value).toBe('s@example.com');
    expect(byId('p').value).toBe('+1 555 0100');
    expect(byId('l').value).toBe('https://linkedin.com/in/sam');
  });

  it('skips hidden fields (spam honeypots / collapsed panels)', () => {
    document.body.innerHTML = `
      <input name="email" type="email" style="display:none">
      <input name="phone" style="visibility:hidden">
      <input name="full_name" hidden>
      <div style="display:none"><label for="a">Phone</label><input id="a"></div>
      <section aria-hidden="true"><label for="b">Email</label><input id="b" type="email"></section>
      <div inert><label for="c">Full name</label><input id="c"></div>
      <div style="opacity:0"><label for="d">City</label><input id="d"></div>
    `;
    runBookmarklet();
    for (const input of document.querySelectorAll<HTMLInputElement>('input')) {
      expect(input.value).toBe('');
    }
  });

  it('leaves disabled and read-only controls alone', () => {
    document.body.innerHTML = `
      <label for="e">Email</label><input id="e" type="email" disabled>
      <label for="p">Phone</label><input id="p" type="tel" readonly>
    `;
    runBookmarklet();
    expect(byId('e').value).toBe('');
    expect(byId('p').value).toBe('');
  });

  it('does not leak applicant contact details into third-party fields', () => {
    document.body.innerHTML = `
      <label for="re">Reference email</label><input id="re" type="email">
      <label for="rp">Recruiter phone</label><input id="rp" type="tel">
      <label for="sn">School name</label><input id="sn">
      <label for="me">Your email</label><input id="me" type="email">
    `;
    runBookmarklet();
    expect(byId('re').value).toBe('');
    expect(byId('rp').value).toBe('');
    expect(byId('sn').value).toBe('');
    expect(byId('me').value).toBe('s@example.com');
  });

  it('keeps preference and current-pay fields blank while filling applicant facts', () => {
    document.body.innerHTML = `
      <label for="old-pay">Current salary</label><input id="old-pay">
      <label for="new-pay">Expected salary</label><input id="new-pay">
      <label for="preferred">Preferred job location</label><input id="preferred">
      <label for="city">City</label><input id="city">
    `;
    runBookmarklet();
    expect(byId('old-pay').value).toBe('');
    expect(byId('new-pay').value).toBe('$150k');
    expect(byId('preferred').value).toBe('');
    expect(byId('city').value).toBe('Remote');
  });

  it('handles special characters and quotes in input IDs without throwing selector syntax errors', () => {
    document.body.innerHTML = `
      <label for=":r0:">Email</label><input id=":r0:" type="email">
      <label for='q[0]"phone'>Phone</label><input id='q[0]"phone' type="tel">
    `;
    runBookmarklet();
    expect(byId(':r0:').value).toBe('s@example.com');
    expect(byId('q[0]"phone').value).toBe('+1 555 0100');
  });
});
