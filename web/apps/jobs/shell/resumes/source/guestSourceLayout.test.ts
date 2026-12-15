/**
 * @vitest-environment happy-dom
 */
import { describe, expect, it } from 'vitest';
import {
  getResumeSourceLayout,
  rememberGuestSourceLayout,
  type ResumeSourceLayout,
} from '../data/resumesApi';

const layout = {
  format: 'pdf',
  pageCount: 1,
  pages: [{ width: 612, height: 792, lines: [] }],
  fonts: [],
  colors: [],
  sections: [],
  style: { bodySize: 11 },
  presentation: null,
  templateId: 'original',
  notes: [],
} satisfies ResumeSourceLayout;

describe('guest source layouts', () => {
  it('keeps the reading from a guest upload for the File panel', async () => {
    expect(await getResumeSourceLayout('local-none')).toEqual({ ok: false, error: 'not found' });
    rememberGuestSourceLayout('local-kept', layout);
    expect(await getResumeSourceLayout('local-kept')).toEqual({ ok: true, data: layout });
    expect(JSON.parse(sessionStorage.getItem('jobs.resume-source-layout.local-kept')!)).toEqual(
      layout,
    );
  });
});
