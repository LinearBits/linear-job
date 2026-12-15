/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Resume, ResumeSourceLayout } from '../data/resumesApi';
import { SourcePanel } from './SourcePanel';

const mockGetLayout = vi.hoisted(() => vi.fn());

vi.mock('../data/resumesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/resumesApi')>()),
  getResumeSourceLayout: mockGetLayout,
}));

const layout: ResumeSourceLayout = {
  format: 'pdf',
  pageCount: 1,
  pages: [
    {
      width: 612,
      height: 792,
      lines: [
        {
          text: 'Ada Lovelace',
          x: 54,
          y: 50,
          w: 140,
          size: 22,
          font: 'Garamond',
          family: 'serif',
          bold: true,
          role: 'name',
          section: 'header',
        },
        {
          text: 'EXPERIENCE',
          x: 54,
          y: 120,
          w: 80,
          size: 12,
          font: 'Garamond',
          family: 'serif',
          bold: true,
          role: 'heading',
          section: 'experience',
        },
        {
          text: 'Engineer, Analytical Engines   2020 – Present',
          x: 54,
          y: 140,
          w: 504,
          size: 10.5,
          font: 'Garamond',
          family: 'serif',
          role: 'entry',
          section: 'experience',
        },
        {
          text: '• Built the first program.',
          x: 60,
          y: 156,
          w: 200,
          size: 10.5,
          font: 'Garamond',
          family: 'serif',
          role: 'bullet',
          section: 'experience',
        },
      ],
      rules: [{ x: 54, y: 134, w: 504, thickness: 0.75 }],
    },
  ],
  fonts: [
    {
      name: 'Garamond',
      family: 'serif',
      share: 1,
      roles: ['name', 'heading', 'body'],
      sizes: [22, 12, 10.5],
    },
  ],
  colors: [{ hex: '#111111', share: 1, roles: ['body'] }],
  sections: [{ title: 'EXPERIENCE', id: 'experience', page: 0, line: 1, lines: 3 }],
  style: {
    bodyFont: 'Garamond',
    bodyFamily: 'serif',
    bodySize: 10.5,
    headingSize: 12,
    headingRule: true,
    headingCase: 'upper',
    dateAlign: 'right',
  },
  presentation: { headingStyle: 'rule', fontFamily: 'serif' },
  templateId: 'original',
  notes: ['Your file uses Garamond; we use it when your device has it, else a close serif.'],
};

const resume: Resume = {
  id: 'r1',
  ownerProfileId: 'me',
  title: 'Ada',
  originalFilename: 'ada.pdf',
  contentType: 'application/pdf',
  mapping: {
    contact: { name: 'Ada Lovelace', email: '', phone: '', location: '', links: [] },
    summary: '',
    skills: [],
    experience: [],
    projects: [],
    education: [],
    certifications: [],
    templateId: 'modern',
  },
  isPublic: false,
  parseStatus: 'ready',
  createdAt: '2026-11-15T00:00:00Z',
  updatedAt: '2026-11-15T00:00:00Z',
};

describe('SourcePanel', () => {
  beforeEach(() => {
    mockGetLayout.mockReset();
  });

  it.each(['resume.txt', 'seed.txt', ' SEED.TXT '])(
    'does not advertise %s as an uploaded original',
    (originalFilename) => {
      render(
        <SourcePanel
          resume={{ ...resume, originalFilename, contentType: 'text/plain' }}
          mapping={resume.mapping}
          isGuest={false}
          readOnly={false}
          onDownloadOriginal={vi.fn()}
        />,
      );
      expect(screen.queryByText(originalFilename)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Download your original file' })).toBeNull();
      expect(screen.queryByText('Received your file')).toBeNull();
      expect(screen.getByText('Started from text')).toBeTruthy();
      expect(mockGetLayout).not.toHaveBeenCalled();
    },
  );

  it('tells how the file was read, redraws the page by role, and restores the look', async () => {
    mockGetLayout.mockResolvedValue({ ok: true, data: layout });
    const onRestore = vi.fn();
    const onSelect = vi.fn();
    const onHover = vi.fn();
    render(
      <SourcePanel
        resume={resume}
        mapping={resume.mapping}
        isGuest={false}
        readOnly={false}
        onRestoreOriginal={onRestore}
        onSelectSection={onSelect}
        onHoverSection={onHover}
      />,
    );

    const steps = screen.getByRole('list', { name: 'How we read your résumé' });
    expect(within(steps).getAllByRole('listitem')).toHaveLength(7);
    const page = await screen.findByRole('group', { name: /^Page 1 of your file, as read/ });
    expect(mockGetLayout).toHaveBeenCalledWith('r1');

    // Each line of the page can be pointed at and chosen.
    const heading = screen.getByRole('button', {
      name: /^EXPERIENCE — section heading in Experience/,
    });
    fireEvent.mouseEnter(heading);
    expect(onHover).toHaveBeenLastCalledWith('experience');
    fireEvent.keyDown(heading, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('experience');

    // One tab stop for the page; the arrow keys walk its lines.
    const lines = within(page).getAllByRole('button');
    expect(lines.filter((line) => line.getAttribute('tabindex') === '0')).toHaveLength(1);
    lines[0]!.focus();
    fireEvent.keyDown(lines[0]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(lines[1]);
    // Leaving the page clears the lit section.
    fireEvent.focusOut(lines[1]!, { relatedTarget: null });
    expect(onHover).toHaveBeenLastCalledWith(null);

    expect(screen.getByRole('list', { name: 'Fonts in your file' }).textContent).toContain(
      'Garamond',
    );
    expect(screen.getByText(/close serif/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Use original look' }));
    expect(onRestore).toHaveBeenCalledWith(layout);
  });

  it('opens the original and the rebuilt page side by side', async () => {
    mockGetLayout.mockResolvedValue({ ok: true, data: layout });
    render(
      <SourcePanel resume={resume} mapping={resume.mapping} isGuest={false} readOnly={false} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: /Side by side/ }));
    const dialog = screen.getByRole('dialog', { name: 'Your file and the rebuilt page' });
    expect(within(dialog).getByRole('region', { name: 'Your file' })).toBeTruthy();
    expect(within(dialog).getByRole('region', { name: 'Rebuilt page' })).toBeTruthy();
  });

  it('offers another try when the reading fails', async () => {
    mockGetLayout
      .mockResolvedValueOnce({ ok: false, error: 'Service unavailable' })
      .mockResolvedValueOnce({ ok: true, data: layout });
    render(
      <SourcePanel
        resume={{ ...resume, id: 'r-retry' }}
        mapping={resume.mapping}
        isGuest={false}
        readOnly={false}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('img', { name: 'Page 1 of your file, as read' })).toBeTruthy();
    expect(mockGetLayout).toHaveBeenCalledTimes(2);
  });

  it('shows a guest the reading kept from their upload', async () => {
    mockGetLayout.mockResolvedValue({ ok: true, data: layout });
    render(
      <SourcePanel
        resume={{ ...resume, id: 'local-guest' }}
        mapping={resume.mapping}
        isGuest
        readOnly={false}
      />,
    );
    expect(await screen.findByRole('img', { name: 'Page 1 of your file, as read' })).toBeTruthy();
    expect(mockGetLayout).toHaveBeenCalledWith('local-guest');
  });

  it('tells a guest whose reading is gone that the design is still kept', async () => {
    mockGetLayout.mockResolvedValue({ ok: false, error: 'not found' });
    render(
      <SourcePanel
        resume={{ ...resume, id: 'local-reloaded' }}
        mapping={{
          ...resume.mapping,
          templateId: 'original',
          presentation: { sourceStyle: layout.style },
        }}
        isGuest
        readOnly={false}
      />,
    );
    expect(
      await screen.findByText('Your file’s design is kept; sign in to see how each line was read.'),
    ).toBeTruthy();
  });

  it('asks for nothing on a plain-text résumé and says there is no design to keep', async () => {
    render(
      <SourcePanel
        resume={{ ...resume, originalFilename: 'cv.txt', contentType: 'text/plain' }}
        mapping={resume.mapping}
        isGuest={false}
        readOnly={false}
      />,
    );
    expect(screen.getByText('This format carries no page design to keep.')).toBeTruthy();
    await waitFor(() => expect(mockGetLayout).not.toHaveBeenCalled());
  });
});
