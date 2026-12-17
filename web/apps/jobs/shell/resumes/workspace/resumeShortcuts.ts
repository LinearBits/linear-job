/**
 * The résumé studio's key bindings as data (useResumeShortcuts owns the
 * listener). Keys are spelled `Mod`, `Shift`, `Alt`, or a character. Kept
 * free of UI imports so the Jobs-wide shortcuts sheet can list them without
 * pulling the studio into its chunk.
 */
export const RESUME_SHORTCUTS: readonly { label: string; keys: readonly string[] }[] = [
  { label: 'All résumé actions', keys: ['Mod', '/'] },
  { label: 'Save', keys: ['Mod', 'S'] },
  { label: 'Take a snapshot', keys: ['Mod', 'Shift', 'S'] },
  { label: 'Export PDF', keys: ['Mod', 'Shift', 'E'] },
  { label: 'Find & replace', keys: ['Mod', 'Shift', 'F'] },
  { label: 'Focus mode', keys: ['Mod', '.'] },
  // Alt+N opens the strip's Nth tool as shown (Edit · Improve · Tailor ·
  // Prepare · Encyclopedia · Design · History; a read-only résumé has fewer),
  // so the sheet names positions, not tools; each tool's tooltip shows its key.
  { label: 'Open the side tools, top to bottom', keys: ['Alt', '1–7'] },
  { label: 'Pin or unpin the left outline rail', keys: ['['] },
  { label: 'Toggle the right side inspector', keys: [']'] },
];
