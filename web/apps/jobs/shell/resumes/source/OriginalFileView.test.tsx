/**
 * @vitest-environment happy-dom
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { queryClient } from '@/platform/api/query/queryClient';
import type { Resume, ResumeMapping } from '../data/resumesApi';
import { OriginalFileView } from './OriginalFileView';

const LINE = 'Wrote the React console that support uses';

vi.mock('../data/resumesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/resumesApi')>()),
  fetchResumeSource: () =>
    Promise.resolve({ ok: true, data: new Blob([LINE], { type: 'text/plain' }) }),
}));

type CaretDoc = Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
const nativeRects = Range.prototype.getClientRects;

const RESUME = {
  id: 'r1',
  title: 'Main',
  originalFilename: 'maya.txt',
  contentType: 'text/plain',
  fileSizeBytes: 40,
} as Resume;
const MAPPING = {
  skills: [{ name: 'React', category: 'Frontend', tags: [], weight: 1 }],
  experience: [
    { company: 'Acme', role: 'Engineer', start: '', end: '', bullets: [{ text: LINE, tags: [] }] },
  ],
  glossary: [{ term: 'React', what: 'A UI library.', ask: ['What re-renders?'] }],
} as unknown as ResumeMapping;

afterEach(() => {
  queryClient.clear();
  Range.prototype.getClientRects = nativeRects;
  Reflect.deleteProperty(document, 'caretRangeFromPoint');
});

describe('OriginalFileView', () => {
  it('explains the word under the pointer in the file as uploaded', async () => {
    render(
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <OriginalFileView resume={RESUME} mapping={MAPPING} />
        </QueryClientProvider>
      </MemoryRouter>,
    );
    const page = await screen.findByLabelText('Your file: maya.txt');
    (document as CaretDoc).caretRangeFromPoint = () => {
      const range = document.createRange();
      range.setStart(page.firstChild!, LINE.indexOf('React') + 1);
      return range;
    };
    Range.prototype.getClientRects = () => [new DOMRect(40, 10, 40, 14)] as unknown as DOMRectList;

    fireEvent.pointerMove(page, { clientX: 50, clientY: 16 });

    const card = await screen.findByRole('dialog', { name: 'About React' });
    expect(card.textContent).toContain('A UI library.');
    expect(card.textContent).toContain('Used in 1 role');
    expect(page.querySelector('[data-entity]')).toBeNull();
  });
});
