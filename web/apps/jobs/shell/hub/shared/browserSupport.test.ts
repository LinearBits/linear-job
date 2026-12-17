import { describe, expect, it } from 'vitest';
import {
  companionBrowser,
  companionBrowserWithStores,
  companionStoreBrowser,
  unsupportedBrowserName,
} from './browserSupport';

const UA = {
  chromeMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  edgeWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  firefox: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:133.0) Gecko/20100101 Firefox/133.0',
  safari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  iphoneChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1',
  androidChrome:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
};

describe('companionBrowser', () => {
  it('distinguishes desktop Edge from Chrome for marketplace links', () => {
    expect(companionStoreBrowser({ userAgent: UA.chromeMac })).toBe('chrome');
    expect(companionStoreBrowser({ userAgent: UA.edgeWindows })).toBe('edge');
    const brands = [{ brand: 'Chromium' }, { brand: 'Microsoft Edge' }];
    expect(companionStoreBrowser({ userAgentData: { brands } })).toBe('edge');
    expect(companionStoreBrowser({ userAgentData: { brands, mobile: true } })).toBe('mobile');
  });

  it('runs the Companion in desktop Chromium browsers', () => {
    expect(companionBrowser({ userAgent: UA.chromeMac })).toBe('supported');
    expect(companionBrowser({ userAgent: UA.edgeWindows })).toBe('supported');
    expect(
      companionBrowser({
        userAgent: UA.safari,
        userAgentData: { mobile: false, brands: [{ brand: 'Chromium' }] },
      }),
    ).toBe('supported');
  });

  it('names Firefox, Safari and phones as unable to run it', () => {
    expect(companionBrowser({ userAgent: UA.firefox })).toBe('firefox');
    expect(companionBrowser({ userAgent: UA.safari })).toBe('safari');
    expect(companionBrowser({ userAgent: UA.iphoneChrome })).toBe('mobile');
    expect(companionBrowser({ userAgent: UA.androidChrome })).toBe('mobile');
    expect(companionBrowser({ userAgent: UA.chromeMac, userAgentData: { mobile: true } })).toBe(
      'mobile',
    );
  });

  it('treats an iPad asking for the desktop site as a tablet', () => {
    expect(
      companionBrowser({ userAgent: UA.safari, platform: 'MacIntel', maxTouchPoints: 5 }),
    ).toBe('mobile');
  });

  it('gives an engine it does not recognise the benefit of the doubt', () => {
    expect(companionBrowser({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) HappyDOM/1.0' })).toBe(
      'supported',
    );
  });

  it('counts a Firefox or Safari whose own listing is published as able to run it', () => {
    const firefoxListed = [{ label: 'Chrome' }, { label: 'Firefox' }];
    expect(companionBrowserWithStores(firefoxListed, { userAgent: UA.firefox })).toBe('supported');
    expect(companionBrowserWithStores(firefoxListed, { userAgent: UA.safari })).toBe('safari');
    expect(companionBrowserWithStores([{ label: 'Safari' }], { userAgent: UA.safari })).toBe(
      'supported',
    );
    expect(companionBrowserWithStores([{ label: 'Chrome' }], { userAgent: UA.firefox })).toBe(
      'firefox',
    );
    expect(companionBrowserWithStores(firefoxListed, { userAgent: UA.iphoneChrome })).toBe(
      'mobile',
    );
  });

  it('names the browser it cannot run in', () => {
    expect(unsupportedBrowserName('firefox')).toBe('Firefox');
    expect(unsupportedBrowserName('mobile')).toBe('this phone or tablet');
  });
});
