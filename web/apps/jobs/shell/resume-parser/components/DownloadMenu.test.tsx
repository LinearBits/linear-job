// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { parseResume } from '../engine';
import { SAMPLE_RESUME } from '../lib/resumeUtils';
import { readExportPreferences, writeExportPreferences } from '../templates/preferences';
import { RESUME_WIDGET_IDS } from '../templates/types';
import { DownloadMenu } from './DownloadMenu';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('DownloadMenu', () => {
  it('chooses which sections go into a download', () => {
    render(<DownloadMenu result={parseResume(SAMPLE_RESUME, 'unified-v1')} />);
    fireEvent.click(screen.getByRole('button', { name: /Download/ }));

    fireEvent.click(screen.getByRole('checkbox', { name: /Skills/ }));
    expect(readExportPreferences().widgetIds).not.toContain('skills');
    fireEvent.click(screen.getByRole('checkbox', { name: /Skills/ }));
    expect(readExportPreferences().widgetIds).toEqual(
      RESUME_WIDGET_IDS.filter((id) => readExportPreferences().widgetIds.includes(id)),
    );
    expect(readExportPreferences().widgetIds).toContain('skills');
  });

  it('blocks downloads until a section is selected, and Reset restores them', () => {
    writeExportPreferences({ ...readExportPreferences(), widgetIds: [] });
    render(<DownloadMenu result={parseResume(SAMPLE_RESUME, 'unified-v1')} />);
    fireEvent.click(screen.getByRole('button', { name: /Download/ }));

    expect(screen.getByText('Select at least one section to export.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /PDF/ }).hasAttribute('disabled')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(readExportPreferences().widgetIds).toEqual([...RESUME_WIDGET_IDS]);
    expect(screen.getByRole('button', { name: /PDF/ }).hasAttribute('disabled')).toBe(false);
  });

  it('closes after a download and hands focus back to the Download button', async () => {
    render(<DownloadMenu result={parseResume(SAMPLE_RESUME, 'unified-v1')} />);
    const trigger = screen.getByRole('button', { name: /Download/ });
    fireEvent.click(trigger);
    const json = screen.getByRole('button', { name: /JSON/ });
    json.focus();
    fireEvent.click(json);

    await waitFor(() => expect(screen.queryByRole('button', { name: /JSON/ })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});
