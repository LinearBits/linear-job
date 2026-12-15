// @vitest-environment happy-dom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { EditorSection, Entry } from './EditorFields';

function Harness() {
  const [entries, setEntries] = useState(['a', 'b']);
  return (
    <EditorSection title="Experience" count={entries.length}>
      {entries.map((entry, index) => (
        <Entry
          key={entry}
          legend={`Experience ${index + 1}`}
          onRemove={() => setEntries((current) => current.filter((item) => item !== entry))}
        >
          <span>{entry}</span>
        </Entry>
      ))}
    </EditorSection>
  );
}

afterEach(cleanup);

describe('EditorFields', () => {
  it('moves focus to the section heading, with the new count, when an entry is removed', () => {
    render(<Harness />);
    const remove = screen.getByRole('button', { name: 'Remove experience 1' });
    remove.focus();
    fireEvent.click(remove);

    const heading = screen.getByRole('heading', { name: 'Experience (1 entry)' });
    expect(document.activeElement).toBe(heading);
    expect(screen.getAllByRole('group')).toHaveLength(1);
  });
});
