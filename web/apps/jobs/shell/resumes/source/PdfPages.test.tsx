/**
 * @vitest-environment happy-dom
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAppRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';

const pdf = vi.hoisted(() => ({ getDocument: vi.fn() }));
vi.mock('./pdfjsLoader', () => ({
  loadPdfJs: async () => ({
    getDocument: pdf.getDocument,
    TextLayer: class {
      private readonly options: {
        textContentSource: { items: { str: string }[] };
        container: HTMLElement;
      };
      constructor(options: {
        textContentSource: { items: { str: string }[] };
        container: HTMLElement;
      }) {
        this.options = options;
      }
      async render() {
        for (const item of this.options.textContentSource.items) {
          const run = document.createElement('span');
          run.textContent = item.str;
          this.options.container.append(run);
        }
      }
      cancel() {}
    },
  }),
}));

import { PdfPages } from './PdfPages';

/** Two uploads of one template share a fingerprint, as pdf.js reports it. */
function fakeDocument(words: string) {
  const page = {
    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
    getTextContent: async () => ({ items: [{ str: words }] }),
    render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
  };
  return {
    page,
    doc: {
      fingerprints: ['same-fingerprint'],
      numPages: 1,
      getPage: vi.fn(async () => page),
      destroy: vi.fn(async () => undefined),
    },
  };
}

let runtime = createAppRuntime();
const wrapper = ({ children }: { children: ReactNode }) => (
  <RuntimeProvider runtime={runtime}>{children}</RuntimeProvider>
);
const opens = (doc: object) => ({ promise: Promise.resolve(doc), destroy: vi.fn() });
const words = () => document.querySelector('[data-text-runs]')?.textContent;

beforeEach(() => {
  runtime = createAppRuntime();
  pdf.getDocument.mockReset();
});
afterEach(() => {
  cleanup();
  runtime.dispose();
});

it('keeps the words over a page once they are laid out', async () => {
  pdf.getDocument.mockReturnValue(opens(fakeDocument('Led payments').doc));
  render(<PdfPages data={new Blob(['a'])} filename="cv.pdf" onFailure={vi.fn()} />, { wrapper });
  await waitFor(() => expect(document.querySelector('[data-pdf-page-text]')).toBeTruthy());
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(words()).toBe('Led payments');
});

it('draws the file on screen, not pages kept from a closed one', async () => {
  const first = fakeDocument('First file');
  const second = fakeDocument('Second file');
  pdf.getDocument.mockReturnValueOnce(opens(first.doc)).mockReturnValueOnce(opens(second.doc));
  const view = render(<PdfPages data={new Blob(['a'])} filename="cv.pdf" onFailure={vi.fn()} />, {
    wrapper,
  });
  await waitFor(() => expect(first.page.render).toHaveBeenCalled());

  view.rerender(<PdfPages data={new Blob(['b'])} filename="cv.pdf" onFailure={vi.fn()} />);
  await waitFor(() => expect(second.page.render).toHaveBeenCalled());
  await waitFor(() =>
    expect(document.querySelector('[data-pdf-page-text]')?.textContent).toBe('Second file'),
  );
});

it('opens each of two files shown side by side', async () => {
  pdf.getDocument
    .mockReturnValueOnce(opens(fakeDocument('Left file').doc))
    .mockReturnValueOnce(opens(fakeDocument('Right file').doc));
  render(
    <>
      <PdfPages data={new Blob(['a'])} filename="left.pdf" onFailure={vi.fn()} />
      <PdfPages data={new Blob(['b'])} filename="right.pdf" onFailure={vi.fn()} />
    </>,
    { wrapper },
  );
  await waitFor(() => {
    const pages = [...document.querySelectorAll('[data-pdf-page-text]')];
    expect(pages.map((page) => page.textContent)).toEqual(['Left file', 'Right file']);
  });
});
