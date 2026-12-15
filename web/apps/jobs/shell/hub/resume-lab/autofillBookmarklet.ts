import type { ApplicantProfile } from '../auto-apply/autoApplyApi';

/**
 * Assisted-apply autofill bookmarklet. This is intentionally NOT injected
 * automatically anywhere — the user drags it into their bookmarks bar (or
 * runs it from the address bar) and clicks it themselves on the employer's
 * ATS apply page. It only fills blank, visible form fields by matching common
 * name/id/placeholder/label patterns; it never submits a form or navigates on
 * the user's behalf.
 */

/**
 * The generic patterns below are broad, so they must never apply to a field that
 * is plainly asking for somebody else's contact details or name. Mirrors the
 * extension's `notOwnContact` / `notOwnName` guards (extension/fill.js).
 */
const NOT_OWN_CONTACT =
  /school|college|univers|company|employer|organi[sz]ation|institution|reference|referee|supervisor|manager|recruiter|interviewer|emergency/i;
const NOT_OWN_NAME = new RegExp(`${NOT_OWN_CONTACT.source}|user ?name|nickname|file ?name`, 'i');

const FIELD_MATCHERS: {
  value: (p: ApplicantProfile) => string;
  patterns: RegExp[];
  unless?: RegExp;
}[] = [
  {
    value: (p) => p.fullName,
    patterns: [/full[_-]?name/i, /^name$/i, /your[_-]?name/i],
    unless: NOT_OWN_NAME,
  },
  { value: (p) => p.email, patterns: [/e[-]?mail/i], unless: NOT_OWN_CONTACT },
  {
    value: (p) => p.phone,
    patterns: [/phone/i, /mobile/i, /tel(ephone)?/i],
    unless: NOT_OWN_CONTACT,
  },
  {
    value: (p) => p.location,
    patterns: [/location/i, /city/i],
    unless: /preferred|preference|desired|job[\s_-]*location|office[\s_-]*location/i,
  },
  { value: (p) => p.linkedinUrl, patterns: [/linkedin/i] },
  { value: (p) => p.githubUrl, patterns: [/github/i] },
  { value: (p) => p.portfolioUrl, patterns: [/portfolio/i, /website/i, /personal[_-]?site/i] },
  {
    value: (p) => p.salaryExpectation,
    patterns: [
      /salary[\s_-]*expectation|expected[\s_-]*(salary|compensation|pay)|desired[\s_-]*(salary|compensation|pay)|pay[\s_-]*expectation/i,
    ],
    unless: /current|previous|prior|last[\s_-]*(salary|pay|comp)/i,
  },
];

/**
 * The bookmarklet body — walks visible text/email/tel/url inputs + textareas
 * on the current page, matches on name/id/placeholder/aria-label/associated
 * <label>, and fills the first blank match per field. Runs entirely in the
 * ATS page's own context (that's what a bookmarklet is); we ship no remote
 * script, just this literal snippet.
 */
function bookmarkletBody(
  values: string[],
  patternGroups: string[][],
  exclusions: (string | null)[],
): string {
  return `(function(){
  var values = ${JSON.stringify(values)};
  var rules = ${JSON.stringify(patternGroups)};
  var excl = ${JSON.stringify(exclusions)};
  var compiledRules = rules.map(function(group){
    return (group || []).map(function(src){ return new RegExp(src, 'i'); });
  });
  var compiledExcl = excl.map(function(src){
    return src ? new RegExp(src, 'i') : null;
  });
  function labelFor(el){
    if (el.id) {
      var labels = document.getElementsByTagName('label');
      for (var k = 0; k < labels.length; k++) {
        if (labels[k].htmlFor === el.id || labels[k].getAttribute('for') === el.id) return labels[k].textContent||'';
      }
    }
    var p = el.closest('label'); if (p) return p.textContent||'';
    return '';
  }
  function haystack(el){
    return [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), labelFor(el)].join(' ').toLowerCase();
  }
  // Hidden fields are frequently spam honeypots — filling one can get the
  // application flagged — and collapsed multi-step panels aren't ours to touch.
  function visible(el){
    for (var n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (n.hidden || n.getAttribute('aria-hidden') === 'true' || n.hasAttribute('inert')) return false;
      if (typeof getComputedStyle !== 'function') continue;
      var cs = getComputedStyle(n);
      if (!cs) continue;
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' ||
          (cs.opacity !== '' && Number(cs.opacity) === 0) || cs.contentVisibility === 'hidden') return false;
    }
    return true;
  }
  var fields = document.querySelectorAll('input[type="text"], input[type="email"], input[type="tel"], input[type="url"], input:not([type]), textarea');
  var filled = 0;
  fields.forEach(function(el){
    if (el.value || el.disabled || el.readOnly || !visible(el)) return;
    var hay = haystack(el);
    for (var i = 0; i < values.length; i++) {
      var matched = compiledRules[i].some(function(rx){ return rx.test(hay); });
      if (matched && !(compiledExcl[i] && compiledExcl[i].test(hay))) {
        el.value = values[i];
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        filled++;
        break;
      }
    }
  });
  alert('Jobs autofill: filled ' + filled + ' field(s). Review everything before submitting.');
})();`;
}

/** Builds a `javascript:` URI safe to use as an <a href> for drag-to-bookmarks. */
export function buildAutofillBookmarklet(profile: ApplicantProfile): string {
  const values: string[] = [];
  const patternGroups: string[][] = [];
  const exclusions: (string | null)[] = [];
  for (const m of FIELD_MATCHERS) {
    const v = m.value(profile).trim();
    if (!v) continue;
    values.push(v);
    patternGroups.push(m.patterns.map((p) => p.source));
    exclusions.push(m.unless ? m.unless.source : null);
  }
  return `javascript:${encodeURIComponent(bookmarkletBody(values, patternGroups, exclusions))}`;
}

/** True once the vault has at least one autofillable field. */
export function hasAutofillData(profile: ApplicantProfile | null | undefined): boolean {
  if (!profile) return false;
  return FIELD_MATCHERS.some((m) => m.value(profile).trim().length > 0);
}
