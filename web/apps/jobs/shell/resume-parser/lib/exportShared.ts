import type { ExpandedResumeTemplate, ResumeWidget } from '../templates/types';

export function visibleWidgets(document: ExpandedResumeTemplate): ResumeWidget[] {
  return document.widgets.filter((widget) => !widget.empty);
}

export function stripHash(color: string): string {
  return color.replace(/^#/, '').toUpperCase();
}

function normalizeHex(hex: string): string {
  const clean = hex.replace('#', '');
  return clean.length === 3
    ? clean
        .split('')
        .map((part) => `${part}${part}`)
        .join('')
    : clean;
}

export function withAlpha(hex: string, alphaHex: string): string {
  return `#${normalizeHex(hex)}${alphaHex}`;
}

/** Mix accent toward white for fills that require opaque 6-digit hex (DOCX/PDF). */
export function softTint(hex: string, amount = 0.86): string {
  const [r, g, b] = parseHex(hex);
  const mix = (channel: number) =>
    Math.round(channel + (255 - channel) * amount)
      .toString(16)
      .padStart(2, '0');
  return `${mix(r)}${mix(g)}${mix(b)}`.toUpperCase();
}

export function parseHex(color: string): [number, number, number] {
  const full = normalizeHex(color);
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
}
