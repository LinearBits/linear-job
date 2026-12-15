import { countryNamed, jobCountry } from './jobGeo';

export type JobWorkMode = 'remote' | 'hybrid' | 'on_site';

export interface JobLocationView {
  /** First cleaned place ("Austin, TX"); empty when the text names no place. */
  primary: string;
  /** Distinct places after `primary`. */
  more: number;
  /** Every distinct cleaned place, for tooltips. */
  places: string[];
  /** Work mode stated inside the location text ("REMOTE (US)", "ONSITE (5 days)"). */
  mode: JobWorkMode | null;
  /** One-line label: `primary` plus "+N". */
  label: string;
}

const EMPTY: JobLocationView = { primary: '', more: 0, places: [], mode: null, label: '' };

const MODE_WORD =
  /\b(?:fully\s+)?(?:remote(?:[\s-](?:friendly|first|eligible|ok))?|hybrid|on[\s-]?site|in[\s-]office)\b/gi;
const NOISE_PAREN = /\((?:[^)]*\b(?:days?|hq|headquarters|travel|required|preferred)\b[^)]*)\)/gi;
// "or" splits only in lowercase: "Portland, OR" is Oregon, not a list.
const SEGMENT_SPLIT = /\s*(?:[;|•]|\s[-–—]\s|\sor\s|\s\/\s)\s*/;

function modeFromText(raw: string): JobWorkMode | null {
  if (/\bhybrid\b/i.test(raw)) return 'hybrid';
  if (/\bremote\b/i.test(raw)) return 'remote';
  if (/\b(?:on[\s-]?site|in[\s-]office)\b/i.test(raw)) return 'on_site';
  return null;
}

function tidy(segment: string): string {
  return segment
    .replace(/\(\s*\)/g, '')
    .replace(/\s*,\s*(?:,\s*)+/g, ', ')
    .replace(/\s\d{5}(?:-\d{4})?\b/g, '')
    .replace(/^[\s,:\-–—()/]+|[\s,:\-–—(/]+$/g, '')
    .replace(/^(?:based\s+)?(?:in|within|from|across)\s+(?:the\s+)?/i, '')
    .replace(/\s+only$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Split "Redwood City, CA, United States, San Francisco, CA" after each country part. */
function placesInSegment(segment: string): string[] {
  const parts = segment
    .split(',')
    .map((part) => tidy(part))
    .filter(Boolean);
  const places: string[] = [];
  let current: string[] = [];
  for (const part of parts) {
    current.push(part);
    if (countryNamed(part)) {
      places.push(displayPlace(current));
      current = [];
    }
  }
  if (current.length) places.push(displayPlace(current));
  return places;
}

/** "Boston, Massachusetts, USA" → "Boston, Massachusetts"; a lone "USA" → "United States". */
function displayPlace(parts: string[]): string {
  if (parts.length === 1) return countryNamed(parts[0]!) ?? parts[0]!;
  const last = parts[parts.length - 1]!;
  return countryNamed(last) ? parts.slice(0, -1).join(', ') : parts.join(', ');
}

/**
 * Clean, short location for cards and headers. Work-mode words move into
 * `mode`; multi-site lists collapse to the first place plus a count.
 */
export function formatJobLocation(location: string | null | undefined): JobLocationView {
  const raw = (location ?? '').trim();
  if (!raw || raw.toLowerCase() === 'null') return EMPTY;
  const mode = modeFromText(raw);
  const stripped = raw
    .replace(NOISE_PAREN, ' ')
    .replace(/\bremote\s*\(([^)]*)\)/gi, ' $1 ')
    .replace(MODE_WORD, ' ');
  const seen = new Set<string>();
  const all: string[] = [];
  for (const segment of stripped.split(SEGMENT_SPLIT)) {
    const cleaned = tidy(segment.replace(/[()]/g, ' '));
    if (!cleaned) continue;
    for (const place of placesInSegment(cleaned)) {
      const key = place.toLowerCase();
      if (!place || seen.has(key)) continue;
      seen.add(key);
      all.push(place);
    }
  }
  // A bare country next to real cities is a qualifier ("Remote - USA; Austin, TX").
  const cities = all.filter((place) => !countryNamed(place));
  const places = cities.length > 0 ? cities : all;
  const primary = places[0] ?? '';
  const more = Math.max(0, places.length - 1);
  return {
    primary,
    more,
    places,
    mode,
    label: primary ? `${primary}${more ? ` +${more}` : ''}` : '',
  };
}

/** The posting's work mode: the server's field, then the location text, then the remote flag. */
export function jobWorkMode(job: {
  workMode?: string | null;
  location?: string | null;
  remote?: boolean;
}): JobWorkMode | null {
  const stated = (job.workMode ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (stated === 'remote' || stated === 'hybrid') return stated;
  if (stated === 'on_site' || stated === 'onsite' || stated === 'in_office') return 'on_site';
  return formatJobLocation(job.location).mode ?? (job.remote ? 'remote' : null);
}

export const WORK_MODE_LABELS: Record<JobWorkMode, string> = {
  remote: 'Remote',
  hybrid: 'Hybrid',
  on_site: 'On-site',
};

/**
 * The country of the place a card shows first, so "San Francisco, CA +1"
 * never sits beside the second site's country. Empty when it would only
 * repeat the place ("United States").
 */
export function primaryCountry(location: string | null | undefined): string {
  const view = formatJobLocation(location);
  const country = jobCountry(view.primary || (location ?? ''));
  return country && country !== view.primary ? country : '';
}
