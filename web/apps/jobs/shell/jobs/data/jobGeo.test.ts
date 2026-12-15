import { describe, expect, it } from 'vitest';
import { jobCountry, resolveIsoCountryCode } from './jobGeo';

describe('resolveIsoCountryCode', () => {
  it('maps ISO alpha-2 codes', () => {
    expect(resolveIsoCountryCode('CA')).toBe('Canada');
    expect(resolveIsoCountryCode('gb')).toBe('United Kingdom');
    expect(resolveIsoCountryCode('US')).toBe('United States');
    expect(resolveIsoCountryCode('ZZ')).toBeNull();
  });
});

describe('jobCountry', () => {
  it('maps classic city/state/country forms', () => {
    expect(jobCountry('San Francisco, CA', false)).toBe('United States');
    expect(jobCountry('Toronto, ON, CA', false)).toBe('Canada');
    expect(jobCountry('Austin, TX, US', false)).toBe('United States');
    expect(jobCountry('Berlin, Germany', false)).toBe('Germany');
  });

  it('maps city-only hubs', () => {
    expect(jobCountry('London', false)).toBe('United Kingdom');
    expect(jobCountry('Paris', false)).toBe('France');
    expect(jobCountry('Toronto', false)).toBe('Canada');
    expect(jobCountry('Sydney', false)).toBe('Australia');
    expect(jobCountry('Frankfurt am Main', false)).toBe('Germany');
  });

  it('uses last-token-wins for multi-country strings', () => {
    expect(jobCountry('US, Canada', false)).toBe('United States');
    expect(jobCountry('Remote (US/Canada only)', true)).toBe('United States');
  });

  it('maps Canadian cities before treating CA as California', () => {
    expect(jobCountry('Toronto, CA', false)).toBe('Canada');
    expect(jobCountry('Vancouver, CA', false)).toBe('Canada');
    expect(jobCountry('Greater Toronto Area, CA', false)).toBe('Canada');
    expect(jobCountry('Montréal (CA)', false)).toBe('Canada');
  });

  it('returns empty instead of a Remote/Other pseudo-country, first site first', () => {
    expect(jobCountry('Remote', true)).toBe('');
    expect(jobCountry('', true)).toBe('');
    expect(jobCountry('Somewhere obscure', false)).toBe('');
    expect(jobCountry('Austin, TX; London, UK', false)).toBe('United States');
    expect(jobCountry('Remote - Anywhere; Berlin, Germany', true)).toBe('Germany');
    // A US site anywhere makes it a US role (migration 391).
    expect(jobCountry('London, UK; SF; Austin, TX; Remote in USA; Remote in Canada', true)).toBe(
      'United States',
    );
    expect(jobCountry('Sunnyvale, CA; Remote in Canada', true)).toBe('United States');
    expect(jobCountry('Europe, LATAM, APAC, the U.S., Canada', true)).toBe('United States');
    expect(jobCountry('United States, Norway, United Kingdom, Canada', true)).toBe('United States');
    expect(jobCountry('Toronto, ON; Vancouver, BC', false)).toBe('Canada');
  });

  it('maps unambiguous ISO tokens', () => {
    expect(jobCountry('Berlin, DE', false)).toBe('Germany');
    expect(jobCountry('Tokyo, JP', false)).toBe('Japan');
  });

  it('uses known German cities instead of Delaware', () => {
    expect(jobCountry('Garching b. München (DE)', false)).toBe('Germany');
    expect(jobCountry('Garching b. Munchen (DE)', false)).toBe('Germany');
    expect(jobCountry('München (DE)', false)).toBe('Germany');
    expect(jobCountry('Berlin Mitte, DE', false)).toBe('Germany');
    expect(jobCountry('Köln (DE)', false)).toBe('Germany');
    expect(jobCountry('Cologne, DE', false)).toBe('Germany');
    expect(jobCountry('Stuttgart, DE', false)).toBe('Germany');
    expect(jobCountry('Düsseldorf (DE)', false)).toBe('Germany');
    expect(jobCountry('Wilmington, DE', false)).toBe('United States');
  });

  it('does not treat US state codes as ISO countries', () => {
    expect(jobCountry('Chicago, IL', false)).toBe('United States');
    expect(jobCountry('Springfield, IL', false)).toBe('United States');
    expect(jobCountry('Little Rock, AR', false)).toBe('United States');
    expect(jobCountry('Denver, CO', false)).toBe('United States');
    expect(jobCountry('Boise, ID', false)).toBe('United States');
    expect(jobCountry('Indianapolis, IN', false)).toBe('United States');
  });

  it('keeps real ISO uses of colliding codes', () => {
    expect(jobCountry('Tel Aviv, IL', false)).toBe('Israel');
    expect(jobCountry('Jerusalem (IL)', false)).toBe('Israel');
    expect(jobCountry('Buenos Aires, AR', false)).toBe('Argentina');
    expect(jobCountry('Bogotá, CO', false)).toBe('Colombia');
    expect(jobCountry('Bogota (CO)', false)).toBe('Colombia');
    expect(jobCountry('Jakarta, ID', false)).toBe('Indonesia');
  });

  it('leaves bare state/ISO collisions unclassified without a place', () => {
    for (const code of ['CA', 'IN', 'DE', 'IL', 'AR', 'CO', 'ID']) {
      expect(jobCountry(code, false)).toBe('');
      expect(jobCountry(`Remote - ${code}`, true)).toBe('');
      expect(jobCountry(`Remote (${code})`, true)).toBe('');
      expect(jobCountry(`WFH - ${code}`, true)).toBe('');
      expect(jobCountry(`Remote-first - ${code}`, true)).toBe('');
      expect(jobCountry(`${code} · Remote`, true)).toBe('');
    }
    expect(jobCountry('IL, Israel', false)).toBe('Israel');
    expect(jobCountry('IL, United States', false)).toBe('United States');
    expect(jobCountry('Chicago (IL)', false)).toBe('');
    expect(jobCountry('Springfield (IL)', false)).toBe('');
    expect(jobCountry('Unknownstadt (DE)', false)).toBe('');
    expect(jobCountry('Unknownville (CA)', false)).toBe('');
    expect(jobCountry('IL, Chicago', false)).toBe('');
    expect(jobCountry('DE, Berlin', false)).toBe('Germany');
    expect(jobCountry('Canada, Chicago (IL)', false)).toBe('Canada');
    expect(jobCountry('Germany, Unknownstadt (DE)', false)).toBe('Germany');
    expect(jobCountry('Deutschland, Birmingham (IL)', false)).toBe('Germany');
    expect(jobCountry('UK, Paris (IL)', false)).toBe('United Kingdom');
    expect(jobCountry('Birmingham (IL)', false)).toBe('');
    expect(jobCountry('Paris (IL)', false)).toBe('');
    expect(jobCountry('IL, Berlin', false)).toBe('');
    expect(jobCountry('IL, CA', false)).toBe('');
    expect(jobCountry('IL, TX', false)).toBe('United States');
  });

  it('does not mistake unsupported ISO/state collisions for a US location', () => {
    for (const code of [
      'AL',
      'AZ',
      'GA',
      'KY',
      'LA',
      'MA',
      'MD',
      'ME',
      'MN',
      'MO',
      'MS',
      'MT',
      'NC',
      'NE',
      'PA',
      'SC',
      'SD',
      'TN',
      'VA',
    ]) {
      expect(jobCountry(code, false)).toBe('');
      expect(jobCountry(`Remote - ${code}`, true)).toBe('');
      expect(jobCountry(`Unknown (${code})`, false)).toBe('');
    }
    expect(jobCountry('Birmingham, AL', false)).toBe('United States');
    expect(jobCountry('AL, Berlin', false)).toBe('');
    expect(jobCountry('AL, GA', false)).toBe('');
    expect(jobCountry('TX', false)).toBe('United States');
  });
});
