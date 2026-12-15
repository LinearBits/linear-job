/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

vi.mock('@/lib/utils/useMediaQuery', () => ({ useMediaQuery: () => true }));

const flags = vi.hoisted(() => ({ off: new Set<string>() }));
vi.mock('@/platform/config/useSiteConfigFeatures', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/platform/config/useSiteConfigFeatures')>();
  return {
    ...actual,
    useFeatureFlagReader: () => (flag: string) => !flags.off.has(flag),
  };
});

import { JobsQuickPalette } from './JobsQuickPalette';

function Where() {
  const { pathname, search } = useLocation();
  return <p data-testid="where">{`${pathname}${search}`}</p>;
}

function renderPalette(onClose = vi.fn()) {
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="*" element={<Where />} />
      </Routes>
      <JobsQuickPalette open onClose={onClose} />
    </MemoryRouter>,
  );
  return onClose;
}

function search(text: string) {
  fireEvent.change(screen.getByRole('combobox', { name: 'Jump to a page or action' }), {
    target: { value: text },
  });
}

describe('JobsQuickPalette mail entries', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => cleanup());

  it('opens compose in the inbox', () => {
    const onClose = renderPalette();
    search('compose');
    fireEvent.click(screen.getByRole('option', { name: /Compose email/ }));
    expect(onClose).toHaveBeenCalled();
    expect(screen.getByTestId('where').textContent).toBe('/jobs/pipeline/inbox?compose=1');
  });

  it.each([
    ['unread', 'Inbox · Unread', '/jobs/pipeline/inbox?folder=unread'],
    ['starred', 'Inbox · Starred', '/jobs/pipeline/inbox?folder=starred'],
    ['no response', 'Inbox · Waiting on reply', '/jobs/pipeline/inbox?folder=awaiting'],
  ])('finds "%s" and opens that inbox folder', (query, label, path) => {
    renderPalette();
    search(query);
    fireEvent.click(screen.getByRole('option', { name: new RegExp(label) }));
    expect(screen.getByTestId('where').textContent).toBe(path);
  });

  it('matches every word in any order and points the input at the highlighted row', () => {
    renderPalette();
    search('unread inbox');
    const input = screen.getByRole('combobox', { name: 'Jump to a page or action' });
    const [first] = screen.getAllByRole('option');
    expect(first?.textContent).toContain('Inbox · Unread');
    expect(input.getAttribute('aria-activedescendant')).toBe(first?.id);
    search('zzz nothing');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByRole('status').textContent).toContain('zzz nothing');
  });

  it('opens the site-wide search, which Learn’s header leaves out in Jobs', async () => {
    const opened = vi.fn();
    window.addEventListener('linear-pad:open-search', opened);
    const onClose = renderPalette();
    search('search all');
    fireEvent.click(screen.getByRole('option', { name: /Search all of LinearBits/ }));
    expect(onClose).toHaveBeenCalled();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(opened).toHaveBeenCalledOnce();
    window.removeEventListener('linear-pad:open-search', opened);
  });

  it('opens the Writing Kit pages and settings by their header names', () => {
    renderPalette();
    search('application kits');
    fireEvent.click(screen.getByRole('option', { name: /Writing Kit · Application kits/ }));
    expect(screen.getByTestId('where').textContent).toBe('/jobs/apply/kits');
  });

  it('groups pages before actions and never shows internal addresses', () => {
    renderPalette();
    const list = screen.getByRole('listbox', { name: 'Pages and actions' });
    const groups = within(list).getAllByRole('group');
    expect(
      groups.map(
        (group) => group.getAttribute('aria-labelledby') && group.textContent?.slice(0, 7),
      ),
    ).toEqual(['PagesHo', 'Actions']);
    expect(list.textContent).not.toMatch(/\/jobs|\?folder=|\?view=/);
    // Raw preference values read as words.
    expect(list.textContent).not.toMatch(/Current:/);
    expect(
      within(list).getByRole('option', { name: /Switch to comfortable density/ }),
    ).toBeTruthy();
  });

  it('hides actions that open a switched-off module', () => {
    flags.off = new Set(['jobs_inbox']);
    renderPalette();
    search('compose');
    expect(screen.queryByRole('option', { name: /Compose email/ })).toBeNull();
    search('unread');
    expect(screen.queryByRole('option', { name: /Inbox · Unread/ })).toBeNull();
    flags.off = new Set();
  });
});
