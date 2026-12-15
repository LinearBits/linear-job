import { describe, expect, it } from 'vitest';
import { selectParserId } from './parserSelection';
import type { ParserDescriptor } from './types';

function parser(id: string): ParserDescriptor {
  return {
    id,
    name: id,
    version: '1',
    kind: 'nlp',
    description: '',
    capabilities: [],
  };
}

describe('selectParserId', () => {
  const catalog = [parser('education-ner-v1'), parser('unified-v1'), parser('spacy-v1')];

  it('keeps the active selection while it remains available', () => {
    expect(selectParserId(catalog, 'spacy-v1', 'unified-v1')).toBe('spacy-v1');
  });

  it('restores a valid saved selection', () => {
    expect(selectParserId(catalog, 'removed-v1', 'education-ner-v1')).toBe('education-ner-v1');
  });

  it('prefers the unified pipeline over catalog order for new users', () => {
    expect(selectParserId(catalog, '', '')).toBe('unified-v1');
  });
});
