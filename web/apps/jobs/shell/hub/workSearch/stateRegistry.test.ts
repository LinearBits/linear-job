import { expect, it, vi } from 'vitest';
import { stateSpec, WORK_SEARCH_STATE_LIST } from './stateRegistry';

vi.mock('./forms/templateAssets', () => ({ hasFormTemplate: () => false }));

it('keeps the state rules and agency link when a template is unavailable', () => {
  const spec = stateSpec('IL');
  expect(spec.officialForm).toBeNull();
  expect(spec.officialFormUrl).toMatch(/^https:\/\/ides\.illinois\.gov\//);
  expect(spec.weekEndingDay).toBe(6);
  expect(WORK_SEARCH_STATE_LIST.find(({ code }) => code === 'IL')).toEqual(spec);
  expect(WORK_SEARCH_STATE_LIST).toHaveLength(51);
});
