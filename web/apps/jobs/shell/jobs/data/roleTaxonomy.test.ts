import { describe, expect, it } from 'vitest';
import { isRoleCategory, parseRoleCategories, ROLE_CATEGORIES, roleLabel } from './roleTaxonomy';

describe('roleTaxonomy', () => {
  it('names the 13 server categories and nothing else', () => {
    expect(ROLE_CATEGORIES).toEqual([
      'software',
      'frontend',
      'backend',
      'fullstack',
      'mobile',
      'data',
      'ai',
      'devops',
      'security',
      'qa',
      'it_ops',
      'architect',
      'leadership',
    ]);
    for (const category of ROLE_CATEGORIES) expect(roleLabel(category)).toBeTruthy();
  });

  it('rejects anything the server never serves', () => {
    expect(isRoleCategory('backend')).toBe(true);
    expect(isRoleCategory('other')).toBe(false);
    expect(isRoleCategory(undefined)).toBe(false);
  });

  it('parses a role list into display order, dropping unknown and duplicate ids', () => {
    expect(parseRoleCategories('qa,backend,other,backend, ai ')).toEqual(['backend', 'ai', 'qa']);
    expect(parseRoleCategories(null)).toEqual([]);
    expect(parseRoleCategories('')).toEqual([]);
  });
});
