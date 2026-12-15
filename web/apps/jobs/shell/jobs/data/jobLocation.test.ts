import { describe, expect, it } from 'vitest';
import { formatJobLocation, primaryCountry, jobWorkMode } from './jobLocation';

describe('formatJobLocation', () => {
  it.each([
    ['Austin, TX; REMOTE (US)', 'Austin, TX', 'remote'],
    ['San Francisco; ONSITE (5 days), United States', 'San Francisco', 'on_site'],
    ['Remote - USA', 'United States', 'remote'],
    ['New York, NY (HQ)', 'New York, NY', null],
    ['San Francisco, CA | New York City, NY | Seattle, WA', 'San Francisco, CA +2', null],
    ['Boston, Massachusetts, USA; New York, New York, USA', 'Boston, Massachusetts +1', null],
    [
      'Redwood City, CA, United States, San Francisco, CA, United States',
      'Redwood City, CA +1',
      null,
    ],
    ['Australia, Canada, Germany, India, United Kingdom, United States', 'Australia +5', null],
    [
      'Remote-Friendly (Travel-Required) | San Francisco, CA | Seattle, WA',
      'San Francisco, CA +1',
      'remote',
    ],
    ['San Francisco, CA or Remote, US', 'San Francisco, CA', 'remote'],
    ['Texas, USA, Remote', 'Texas', 'remote'],
    ['Hybrid', '', 'hybrid'],
  ])('%s → %s', (raw, label, mode) => {
    const view = formatJobLocation(raw);
    expect(view.label).toBe(label);
    expect(view.mode).toBe(mode);
  });

  it('renders nothing for empty or "null" text', () => {
    expect(formatJobLocation('').label).toBe('');
    expect(formatJobLocation(null).label).toBe('');
    expect(formatJobLocation('null').label).toBe('');
  });
});

describe('jobWorkMode', () => {
  it('prefers the server field, then the location text, then the remote flag', () => {
    expect(jobWorkMode({ workMode: 'hybrid', location: 'Remote - US', remote: true })).toBe(
      'hybrid',
    );
    expect(jobWorkMode({ workMode: 'onsite' })).toBe('on_site');
    expect(jobWorkMode({ location: 'Paris; ONSITE (5 days)', remote: false })).toBe('on_site');
    expect(jobWorkMode({ location: 'Berlin', remote: true })).toBe('remote');
    expect(jobWorkMode({ location: 'Berlin', remote: false })).toBeNull();
  });
});

describe('location review fixes', () => {
  it('keeps Oregon whole and drops ZIP codes and lone separators', () => {
    expect(formatJobLocation('Beaverton, OR / Remote').label).toBe('Beaverton, OR');
    expect(formatJobLocation('Portland, OR 97201').label).toBe('Portland, OR');
    expect(formatJobLocation('Portland, OR - Remote').label).toBe('Portland, OR');
    expect(formatJobLocation('Seattle, WA or Remote').label).toBe('Seattle, WA');
  });

  it('reads "Remote in the US" as a place, not a phrase', () => {
    expect(formatJobLocation('Remote in the US').label).toBe('United States');
    expect(formatJobLocation('Remote within the United States').label).toBe('United States');
    expect(formatJobLocation('USA Only').label).toBe('United States');
  });

  it('pairs the first place with its own country', () => {
    expect(primaryCountry('San Francisco, CA / London, UK')).toBe('United States');
    expect(primaryCountry('Remote - Canada; Austin, TX')).toBe('United States');
    expect(primaryCountry('Dublin, Ireland or Remote (US)')).toBe('Ireland');
    expect(primaryCountry('United States')).toBe('');
    expect(primaryCountry('IL')).toBe('');
    expect(primaryCountry('Remote - IL')).toBe('');
    expect(primaryCountry('Chicago (IL)')).toBe('');
  });
});
