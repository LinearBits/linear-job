/** `[[detail]]` and `{{token}}` gaps. Kept apart from the samples, which are large. */
export function hasTemplateFields(value: string): boolean {
  return /\[\[|\]\]|\{\{|\}\}/.test(value);
}

export function templateFields(value: string): string[] {
  return [...new Set(value.match(/\[\[[^\[\]\n]+\]\]|\{\{[^{}\n]+\}\}/g) ?? [])];
}
