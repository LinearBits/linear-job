/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ResumeSummary } from '../data/resumesApi';
import { ResumeCard } from './ResumeCard';
import type { ResumeCardInsight } from './useResumeCardInsights';

function summary(over: Partial<ResumeSummary> = {}): ResumeSummary {
  return {
    id: 'r1',
    title: 'Backend résumé',
    originalFilename: 'cv.pdf',
    isPublic: false,
    updatedAt: '2026-11-01T00:00:00Z',
    ...over,
  };
}

function renderCard(s: ResumeSummary, insight?: ResumeCardInsight) {
  return render(
    <ResumeCard
      summary={s}
      insight={insight}
      onOpen={vi.fn()}
      onTailor={vi.fn()}
      onDownloadSource={vi.fn()}
      onDelete={vi.fn()}
      canWrite
      canDownloadSource
      opening={null}
    />,
  );
}

describe('ResumeCard parse signals', () => {
  it('omits the actions menu for a read-only default without an original file', () => {
    render(
      <ResumeCard
        summary={summary({ title: '', originalFilename: 'seed.txt' })}
        insight={undefined}
        onOpen={vi.fn()}
        onTailor={vi.fn()}
        onDownloadSource={vi.fn()}
        onDelete={vi.fn()}
        onMakeDefault={vi.fn()}
        canWrite={false}
        canDownloadSource
        isDefault
        foldActions
        opening={null}
      />,
    );
    expect(screen.getByRole('article', { name: 'Untitled résumé' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /More actions/ })).toBeNull();
  });

  it('flags a new reading of the file that waits for review', () => {
    const { unmount } = renderCard(summary({ hasParseProposal: true }));
    expect(screen.getByText('Review reading')).toBeTruthy();
    expect(screen.getByText(/A new reading of the file is ready to review/)).toBeTruthy();
    unmount();
    renderCard(summary({ hasParseProposal: false }));
    expect(screen.queryByText('Review reading')).toBeNull();
  });

  it('says why a file could not be read', () => {
    renderCard(summary({ parseStatus: 'failed', parseError: 'This PDF is password-protected.' }));
    expect(screen.getByText('Couldn’t read file')).toBeTruthy();
    expect(screen.getByText('This PDF is password-protected.')).toBeTruthy();
  });

  it('keeps the parse share on the status chip tooltip, and nothing when never recorded', () => {
    const { unmount } = renderCard(summary({ parseConfidence: 0.82 }));
    expect(screen.getByTitle('82% of the file became résumé fields')).toBeTruthy();
    expect(screen.queryByText(/% parsed/)).toBeNull();
    unmount();
    renderCard(summary({ parseConfidence: 0 }));
    expect(screen.queryByTitle(/of the file became/)).toBeNull();
  });

  it('never shows parsing-machinery jargon on the card', () => {
    renderCard(
      summary({
        parseStatus: 'needs_review',
        parseError: 'The source is safe, but the Python parser could not finish.',
      }),
    );
    // The status chip carries the note (one status, not a chip and a sentence).
    expect(screen.getByTitle(/^Basic draft ready — open it to check the fields\./)).toBeTruthy();
    expect(screen.queryByText('Basic draft ready — open it to check the fields.')).toBeNull();
    expect(document.body.textContent).not.toMatch(/python|parser/i);
  });

  it('shows a file-derived title as words, with the original on hover', () => {
    renderCard(summary({ title: 'Jane_Doe_Resume_AI.pdf' }));
    const heading = screen.getByRole('heading', { name: 'Jane Doe Resume AI' });
    expect(heading.getAttribute('title')).toBe('Jane_Doe_Resume_AI.pdf');
  });

  it('badges only a public résumé — private is the default', () => {
    const { unmount } = renderCard(summary({ isPublic: false }));
    expect(screen.queryByText('Private')).toBeNull();
    unmount();
    renderCard(summary({ isPublic: true }));
    expect(screen.getByText('Public')).toBeTruthy();
  });
});

describe('ResumeCard studio-built sources', () => {
  it.each(['resume.txt', 'seed.txt', ' SEED.TXT '])(
    'hides the %s placeholder and its download',
    (originalFilename) => {
      renderCard(summary({ title: 'Untitled résumé', originalFilename }));
      expect(screen.getByText('Created in Résumé Studio')).toBeTruthy();
      expect(screen.queryByText(originalFilename)).toBeNull();
      expect(screen.queryByRole('button', { name: /Download original file/ })).toBeNull();
    },
  );

  it('names a copy after the résumé it was copied from', () => {
    renderCard(summary({ title: 'Backend résumé (my copy)', originalFilename: 'resume.txt' }));
    expect(screen.getByText('Copy of Backend résumé')).toBeTruthy();
  });

  it('keeps the download for a real uploaded file', () => {
    renderCard(summary());
    expect(screen.getByText('cv.pdf')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Download original file/ })).toBeTruthy();
  });
});

describe('ResumeCard status for assistive tech', () => {
  it('repeats the thumbnail chips outside the hidden preview', () => {
    renderCard(summary({ parseStatus: 'needs_review', parseConfidence: 0.5, isPublic: true }));
    const text = screen.getByText(/^Status: Needs review/);
    expect(text.closest('[aria-hidden="true"]')).toBeNull();
    expect(text.textContent).toBe('Status: Needs review. 50% of the file parsed. Public');
  });

  it('shows the tailored count without a background match score', () => {
    renderCard(summary({ parseStatus: 'needs_review' }), {
      version: '2026-11-01T00:00:00Z',
      mapping: null,
      strength: null,
      role: '',
      variantCount: 2,
    });
    expect(screen.getByText('Tailored')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
    expect(screen.queryByText(/jobs scoring/i)).toBeNull();
  });
});

describe('ResumeCard rename', () => {
  it('hands focus back to the rename button when the rename is cancelled', () => {
    render(
      <ResumeCard
        summary={summary()}
        insight={undefined}
        onOpen={vi.fn()}
        onTailor={vi.fn()}
        onDownloadSource={vi.fn()}
        onDelete={vi.fn()}
        onRename={vi.fn(async () => true)}
        canWrite
        canDownloadSource
        opening={null}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Rename Backend résumé' }));
    const input = screen.getByRole('textbox', { name: 'Rename Backend résumé' });
    expect(input.getAttribute('maxlength')).toBe('200');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Rename Backend résumé' }),
    );
  });
});
