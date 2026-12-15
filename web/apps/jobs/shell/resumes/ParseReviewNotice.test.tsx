/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ParseReviewNotice } from './ParseReviewNotice';
import type { Resume, ResumeMapping, ResumeParseDiagnostics } from './data/resumesApi';

function mapping(overrides: Partial<ResumeMapping> = {}): ResumeMapping {
  return {
    contact: { name: 'Maya Chen', email: 'maya@example.test', phone: '', location: '', links: [] },
    summary: '',
    skills: [],
    experience: [],
    projects: [],
    education: [],
    certifications: [],
    ...overrides,
  };
}

function resume(
  diagnostics: ResumeParseDiagnostics | undefined,
  mappingOverrides: Partial<ResumeMapping> = {},
): Resume {
  return {
    id: 'resume-1',
    ownerProfileId: 'owner-1',
    title: 'Maya Chen',
    originalFilename: 'maya.pdf',
    contentType: 'application/pdf',
    mapping: mapping(mappingOverrides),
    isPublic: false,
    createdAt: '2026-07-28T00:00:00Z',
    updatedAt: '2026-07-28T00:00:00Z',
    parseDiagnostics: diagnostics,
  };
}

function diagnostics(missingFields: string[], warnings: string[] = []): ResumeParseDiagnostics {
  return {
    parserId: 'layout-v1',
    parserName: 'Layout-Aware Resume Parser',
    parserKind: 'nlp',
    engine: 'python',
    producedAt: '2026-07-28T00:00:00Z',
    diagnostics: {
      confidence: 0.82,
      recognizedSections: ['contact'],
      missingFields,
      warnings,
      metrics: {},
    },
  };
}

describe('ParseReviewNotice', () => {
  it('renders nothing without diagnostics', () => {
    const { container } = render(<ParseReviewNotice resume={resume(undefined)} />);
    expect(container.textContent).toBe('');
  });

  it('renders nothing when the parse had no complaints', () => {
    const { container } = render(<ParseReviewNotice resume={resume(diagnostics([]))} />);
    expect(container.textContent).toBe('');
  });

  it('stays one collapsed row until asked, without naming the engine', () => {
    render(<ParseReviewNotice resume={resume(diagnostics(['phone']))} />);

    const toggle = screen.getByRole('button', { name: /A few details need review/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.textContent).toContain('1 to check · 1 section found · 82% confidence');
    expect(toggle.textContent).not.toContain('Layout-Aware');
    expect(screen.queryByText(/phone number/)).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/phone number/)).toBeTruthy();
  });

  it('calls onFocusField with the editor path when Fix is pressed', () => {
    const onFocusField = vi.fn();
    render(
      <ParseReviewNotice
        resume={resume(diagnostics(['phone']))}
        onFocusField={onFocusField}
        open
        onOpenChange={vi.fn()}
      />,
    );

    screen.getByRole('button', { name: /Fix/ }).click();
    expect(onFocusField).toHaveBeenCalledWith('contact.phone');
  });

  // Once the user has fixed something the panel must stop presenting itself as
  // outstanding work, or it reads as broken.
  it('switches to parser notes once an item is resolved', () => {
    const liveMapping = mapping({
      contact: { ...mapping().contact, phone: '+1 555 0100' },
    });
    render(
      <ParseReviewNotice
        resume={resume(diagnostics(['phone']))}
        mapping={liveMapping}
        open
        onOpenChange={vi.fn()}
      />,
    );

    expect(screen.getByText('Original parser notes')).toBeTruthy();
    expect(screen.getByText(/All resolved/)).toBeTruthy();
    expect(screen.queryByText('A few details need review')).toBeNull();
    // A resolved item offers no Fix affordance.
    expect(screen.queryByRole('button', { name: /Fix/ })).toBeNull();
  });

  it('shows warnings without a fix target', () => {
    render(
      <ParseReviewNotice
        resume={resume(diagnostics([], ['Dates could not be parsed']))}
        open
        onOpenChange={vi.fn()}
      />,
    );

    expect(screen.getByText('Dates could not be parsed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Fix/ })).toBeNull();
  });
});
