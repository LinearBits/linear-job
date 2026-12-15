/**
 * The Jobs palette: each area of the module owns one hue, set as `data-hue` on
 * a host element. `styles/jobs-design.css` turns it into `--jh` (the hue),
 * `--jh-2` (its gradient partner), and the derived `--jh-soft`, `--jh-line`,
 * and `--jh-ink` tokens, so anything inside picks the hue up without props.
 */
const JOBS_HUES = [
  'teal',
  'sky',
  'amber',
  'indigo',
  'fuchsia',
  'emerald',
  'orange',
  'cyan',
  'violet',
  'rose',
] as const;

export type JobsHue = (typeof JOBS_HUES)[number];

/** A stable hue per name, so a company's logo tile or a person's monogram keeps its colour everywhere. */
export function hueForName(name: string): JobsHue {
  let hash = 0;
  for (const char of name.trim().toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return JOBS_HUES[hash % JOBS_HUES.length] ?? 'emerald';
}
