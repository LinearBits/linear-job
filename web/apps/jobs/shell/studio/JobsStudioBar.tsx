import { useCallback, useEffect, useState } from 'react';
import { JobsQuickPalette, useJobsPaletteHotkey } from '@jobs/shell/layout/JobsQuickPalette';
import { JobsShortcutsSheet, useJobsShortcutsHotkey } from '@jobs/shell/layout/JobsShortcutsSheet';
import { useJobsStudio } from './JobsStudioContext';

/**
 * The Jump palette and the keyboard-shortcuts sheet, with their hotkeys. The
 * header's tools (JobsHeaderTools) open them through the studio context. Jobs
 * has no footer: Pipeline, Writing Kit and the role search ride in the header.
 */
export function JobsStudioBar() {
  const { paletteOpenRequested, shortcutsOpenRequested } = useJobsStudio();

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const togglePalette = useCallback(() => {
    setShortcutsOpen(false);
    setPaletteOpen((v) => !v);
  }, []);
  const openShortcuts = useCallback(() => {
    setPaletteOpen(false);
    setShortcutsOpen(true);
  }, []);
  const closeShortcuts = useCallback(() => setShortcutsOpen(false), []);
  useJobsPaletteHotkey(togglePalette);
  useJobsShortcutsHotkey(openShortcuts);

  useEffect(() => {
    if (paletteOpenRequested === 0) return;
    setShortcutsOpen(false);
    setPaletteOpen(true);
  }, [paletteOpenRequested]);
  useEffect(() => {
    if (shortcutsOpenRequested > 0) openShortcuts();
  }, [shortcutsOpenRequested, openShortcuts]);

  useEffect(() => {
    const onRequest = (event: Event) => {
      event.preventDefault();
      openShortcuts();
    };
    window.addEventListener('lb:jobs:open-shortcuts', onRequest);
    return () => window.removeEventListener('lb:jobs:open-shortcuts', onRequest);
  }, [openShortcuts]);

  return (
    <>
      <JobsQuickPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onOpenShortcuts={openShortcuts}
      />
      <JobsShortcutsSheet open={shortcutsOpen} onClose={closeShortcuts} />
    </>
  );
}
