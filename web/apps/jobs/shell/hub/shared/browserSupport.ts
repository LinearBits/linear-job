/**
 * Whether this browser can run the Job Companion (a desktop Chromium
 * extension). Firefox, Safari and phones or tablets cannot, so they are offered
 * the autofill bookmarklet and Email Apply instead of a store link that dead-ends.
 * An engine this does not recognise gets the benefit of the doubt.
 */
export type CompanionBrowser = 'supported' | 'firefox' | 'safari' | 'mobile';

interface BrowserHints {
  userAgent?: string;
  maxTouchPoints?: number;
  platform?: string;
  userAgentData?: { mobile?: boolean; brands?: { brand: string }[] } | undefined;
}

type StoreBrowser = 'chrome' | 'edge' | 'firefox' | 'safari' | 'mobile';

export function companionStoreBrowser(hints?: BrowserHints): StoreBrowser {
  const nav: BrowserHints | undefined =
    hints ?? (typeof navigator === 'undefined' ? undefined : (navigator as BrowserHints));
  if (!nav) return 'chrome';
  const ua = nav.userAgent ?? '';
  const ipadAsMac = nav.platform === 'MacIntel' && (nav.maxTouchPoints ?? 0) > 1;
  if (
    nav.userAgentData?.mobile === true ||
    ipadAsMac ||
    /Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(ua)
  ) {
    return 'mobile';
  }
  const brands = nav.userAgentData?.brands?.map((entry) => entry.brand) ?? [];
  if (brands.some((brand) => /Microsoft Edge/i.test(brand)) || /Edg\//.test(ua)) return 'edge';
  if (brands.some((brand) => /Chromium|Google Chrome/i.test(brand))) return 'chrome';
  if (/Firefox\/|FxiOS\//.test(ua)) return 'firefox';
  if (/Safari\//.test(ua) && !/Chrome\/|Chromium\/|OPR\//.test(ua)) return 'safari';
  return 'chrome';
}

export function companionBrowser(hints?: BrowserHints): CompanionBrowser {
  const browser = companionStoreBrowser(hints);
  return browser === 'chrome' || browser === 'edge' ? 'supported' : browser;
}

/**
 * {@link companionBrowser}, except that a Firefox or Safari whose own store
 * listing the operator publishes runs the Companion too.
 */
export function companionBrowserWithStores(
  published: readonly { label: string }[],
  hints?: BrowserHints,
): CompanionBrowser {
  const kind = companionBrowser(hints);
  if (kind !== 'firefox' && kind !== 'safari') return kind;
  return published.some((store) => store.label.toLowerCase() === kind) ? 'supported' : kind;
}

/** A short name for the browser the Companion cannot run in. */
export function unsupportedBrowserName(kind: Exclude<CompanionBrowser, 'supported'>): string {
  switch (kind) {
    case 'firefox':
      return 'Firefox';
    case 'safari':
      return 'Safari';
    case 'mobile':
      return 'this phone or tablet';
  }
}
