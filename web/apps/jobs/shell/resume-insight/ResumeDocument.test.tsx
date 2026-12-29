/** @vitest-environment happy-dom */
import { useRef, type ReactNode } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useFocusTrap } from '@/lib/utils/useFocusTrap';
import type { ResumeMapping } from '@/platform/api/resumesApi';
import { ResumeDocument } from './ResumeDocument';

const RESUME: Partial<ResumeMapping> = {
  contact: {
    name: 'Sam Doe',
    headline: 'Charge Nurse',
    email: 'sam@example.test',
    phone: '',
    location: 'Leeds',
    links: [],
  },
  summary: '',
  skills: [{ name: 'Telemetry', category: 'Clinical', tags: [], weight: 1 }],
  experience: [
    {
      company: 'City Hospital',
      role: 'Charge Nurse',
      start: '2020',
      end: 'Present',
      bullets: [{ text: 'Led ACLS response for 32 beds.', tags: [] }],
    },
  ],
  projects: [],
  education: [],
  certifications: ['ACLS'],
  glossary: [
    {
      term: 'ACLS',
      what: 'Training in treating cardiac arrest.',
      ask: ['Walk me through your last code.'],
    },
  ],
};

function ResumeDialog({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(true, ref, { onEscape: onClose });
  return (
    <div ref={ref} role="dialog" aria-label="Candidate">
      {children}
    </div>
  );
}

const mark = (key: string) =>
  document.querySelector<HTMLElement>(`[data-entity-key="${key}"]`) as HTMLElement;

afterEach(() => vi.useRealTimers());

describe('ResumeDocument', () => {
  it('reads as a document', () => {
    render(<ResumeDocument resume={RESUME} audience="interviewer" />);
    expect(screen.getByRole('heading', { level: 2, name: 'Sam Doe' })).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Experience',
      'Skills',
      'Certifications',
    ]);
    expect(screen.getByText('Leeds · sam@example.test')).toBeTruthy();
  });

  it('explains a term on hover and lets the interviewer keep a question', () => {
    vi.useFakeTimers();
    const added: string[] = [];
    render(
      <ResumeDocument
        resume={RESUME}
        audience="interviewer"
        onAddQuestion={(question) => added.push(question)}
        isAdded={(question) => added.includes(question)}
      />,
    );
    fireEvent.pointerOver(mark('ACLS'));
    act(() => void vi.advanceTimersByTime(260));
    const card = within(screen.getByRole('dialog', { name: 'About ACLS' }));
    expect(card.getByText('Training in treating cardiac arrest.')).toBeTruthy();
    expect(card.getByText('Questions to ask')).toBeTruthy();
    fireEvent.click(
      card.getByRole('button', { name: 'Add question: Walk me through your last code.' }),
    );
    expect(added).toEqual(['Walk me through your last code.']);
  });

  it('sets code as code, and keeps the marks out of the question it adds', () => {
    const added: string[] = [];
    const glossary = [{ term: 'ACLS', what: '', ask: ['When do you reach for `useMemo`?'] }];
    render(
      <ResumeDocument
        resume={{ ...RESUME, glossary }}
        audience="interviewer"
        onAddQuestion={(question) => added.push(question)}
      />,
    );
    fireEvent.click(mark('ACLS'));
    const card = within(screen.getByRole('dialog', { name: 'About ACLS' }));
    expect(card.getByText('useMemo').tagName).toBe('CODE');
    fireEvent.click(
      card.getByRole('button', { name: 'Add question: When do you reach for useMemo?' }),
    );
    expect(added).toEqual(['When do you reach for useMemo?']);
  });

  it('frames the same questions as preparation for the candidate', () => {
    render(<ResumeDocument resume={RESUME} audience="candidate" />);
    fireEvent.click(mark('ACLS'));
    const card = within(screen.getByRole('dialog', { name: 'About ACLS' }));
    expect(card.getByText('Be ready to answer')).toBeTruthy();
    expect(card.queryByRole('button', { name: /^Add question/ })).toBeNull();
  });

  it('opens from the keyboard, and explains a listed skill nobody described', () => {
    render(<ResumeDocument resume={RESUME} audience="interviewer" />);
    fireEvent.keyDown(mark('Telemetry'), { key: 'Enter' });
    const card = within(screen.getByRole('dialog', { name: 'About Telemetry' }));
    expect(
      card.getByText('Listed as a skill. No role or project describes using it.'),
    ).toBeTruthy();
    expect(card.getByText('There is no explanation of Telemetry yet.')).toBeTruthy();
  });

  it('closes the card on Escape before the dialog around the résumé', () => {
    const closeDialog = vi.fn();
    render(
      <ResumeDialog onClose={closeDialog}>
        <ResumeDocument resume={RESUME} audience="interviewer" />
      </ResumeDialog>,
    );
    fireEvent.click(mark('ACLS'));
    const card = screen.getByRole('dialog', { name: 'About ACLS' });
    expect(mark('ACLS').getAttribute('aria-controls')).toBe(card.id);

    fireEvent.keyDown(mark('ACLS'), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'About ACLS' })).toBeNull();
    expect(closeDialog).not.toHaveBeenCalled();

    fireEvent.keyDown(mark('ACLS'), { key: 'Escape' });
    expect(closeDialog).toHaveBeenCalledTimes(1);
  });
});
