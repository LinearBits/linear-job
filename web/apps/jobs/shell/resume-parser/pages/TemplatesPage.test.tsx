// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageKitProvider } from '@linearbits/sdk/ui';
import { parseResume } from '../engine';
import { SAMPLE_RESUME } from '../lib/resumeUtils';
import { applyAnalysis, resetParserSession } from '../lib/session';
import { readExportPreferences } from '../templates/preferences';
import { resumeParserPageKitHost } from '../pageKitHost';
import TemplatesPage from './TemplatesPage';

const broken = vi.hoisted(() => ({ cards: false }));

vi.mock('@/lib/telemetry/crashReporter', () => ({ reportCrash: vi.fn() }));
vi.mock('../components/TemplateCards', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../components/TemplateCards')>();
  return {
    ...actual,
    TemplateCard: (props: Parameters<typeof actual.TemplateCard>[0]) => {
      if (broken.cards) throw new Error('preview exploded');
      return <actual.TemplateCard {...props} />;
    },
  };
});

afterEach(() => {
  cleanup();
  broken.cards = false;
  resetParserSession();
  localStorage.clear();
});

function LocationProbe() {
  return <output data-testid="search">{useLocation().search}</output>;
}

function renderAt(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <PageKitProvider value={resumeParserPageKitHost}>
        <TemplatesPage />
      </PageKitProvider>
      <LocationProbe />
    </MemoryRouter>,
  );
}

const templateNames = () =>
  screen
    .getAllByRole('button', { name: /^Use .* template$/ })
    .map((button) => button.getAttribute('aria-label'));

describe('TemplatesPage', () => {
  it('previews the parsed résumé, filters, and sets the download template', () => {
    applyAnalysis(parseResume(SAMPLE_RESUME, 'unified-v1'));
    render(
      <MemoryRouter>
        <TemplatesPage />
      </MemoryRouter>,
    );
    expect(screen.getByText('Previewing MAYA CHEN’s parsed résumé.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Use Editorial template' }));
    expect(readExportPreferences().templateId).toBe('editorial');
    expect(
      screen.getByRole('button', { name: 'Use Editorial template' }).getAttribute('aria-pressed'),
    ).toBe('true');

    fireEvent.change(screen.getByPlaceholderText('Search by role, style, or goal'), {
      target: { value: 'no such template' },
    });
    expect(screen.getByText('No templates match that search.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getAllByRole('button', { name: /^Use .* template$/ }).length).toBeGreaterThan(5);
  });

  it('keeps the search and category in the URL, and clears both from no matches', async () => {
    renderAt('/?category=classic');
    expect(templateNames()).toEqual([
      'Use Chronicle template',
      'Use Cambridge template',
      'Use Counsel template',
      'Use Ledger template',
    ]);

    fireEvent.click(screen.getByRole('button', { name: /^Technical/ }));
    expect(screen.getByTestId('search').textContent).toBe('?category=technical');
    expect(templateNames()).toEqual(['Use Signal template']);

    const search = screen.getByRole('searchbox', { name: 'Search templates' });
    fireEvent.change(search, { target: { value: 'ledger' } });
    expect(screen.getByText('No templates match that search.')).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByTestId('search').textContent).toBe('?category=technical&q=ledger'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));

    expect(screen.getByTestId('search').textContent).toBe('');
    expect(templateNames()).toHaveLength(8);
    expect(document.activeElement).toBe(search);
  });

  it('reads an unknown category as all templates', () => {
    renderAt('/?category=bogus&q=ledger');
    expect(templateNames()).toContain('Use Ledger template');
    expect(
      (screen.getByRole('searchbox', { name: 'Search templates' }) as HTMLInputElement).value,
    ).toBe('ledger');
  });

  it('lists templates compactly and can preview the sample instead of the parsed résumé', () => {
    applyAnalysis(parseResume(SAMPLE_RESUME, 'unified-v1'));
    render(
      <MemoryRouter>
        <TemplatesPage />
      </MemoryRouter>,
    );
    expect(screen.getAllByLabelText(/ preview$/).length).toBeGreaterThan(5);

    fireEvent.click(screen.getByRole('button', { name: 'Compact list' }));
    expect(screen.getAllByLabelText(/ preview$/)).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Use Editorial template' }));
    expect(readExportPreferences().templateId).toBe('editorial');

    fireEvent.click(screen.getByRole('switch', { name: 'Preview my résumé' }));
    expect(screen.getByText('Using a realistic sample résumé.')).toBeTruthy();
  });

  it('keeps the filters working when the template previews cannot be drawn', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    broken.cards = true;
    renderAt('/');

    expect(screen.getByText('Could not show the template previews.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Compact list' }));
    expect(templateNames()).toHaveLength(8);

    broken.cards = false;
    fireEvent.click(screen.getByRole('button', { name: 'Cards with previews' }));
    expect(screen.getAllByLabelText(/ preview$/).length).toBeGreaterThan(5);
    quiet.mockRestore();
  });
});
