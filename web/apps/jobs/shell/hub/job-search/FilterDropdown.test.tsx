/**
 * @vitest-environment happy-dom
 */
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DropdownList, DropdownOption, FilterDropdown } from './FilterDropdown';

afterEach(cleanup);

function Picker({ onClear }: { onClear?: () => void }) {
  const [value, setValue] = useState<string | null>(null);
  return (
    <>
      <FilterDropdown
        label="Level"
        value={value}
        active={value != null}
        onClear={() => {
          setValue(null);
          onClear?.();
        }}
      >
        {(close) => (
          <DropdownList ariaLabel="Levels">
            {['Junior', 'Senior'].map((level) => (
              <DropdownOption
                key={level}
                selected={value === level}
                label={level}
                onSelect={() => {
                  setValue(level);
                  close();
                }}
              />
            ))}
          </DropdownList>
        )}
      </FilterDropdown>
      <button tabIndex={0} type="button">
        Outside
      </button>
    </>
  );
}

describe('FilterDropdown', () => {
  it('returns focus to the pill after a pick, and keeps it there when the value is cleared', async () => {
    const onClear = vi.fn();
    render(<Picker onClear={onClear} />);

    fireEvent.click(screen.getByRole('button', { name: 'Level' }));
    fireEvent.click(screen.getByRole('button', { name: 'Senior' }));
    expect(screen.queryByRole('dialog', { name: 'Level' })).toBeNull();
    const pill = screen.getByRole('button', { name: 'Level: Senior' });
    await waitFor(() => expect(document.activeElement).toBe(pill));

    const clear = screen.getByRole('button', { name: 'Clear level filter' });
    clear.focus();
    fireEvent.click(clear);
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Clear level filter' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Level' }));
  });

  it('opens its panel in the hue of the row it sits in', () => {
    render(
      <div data-hue="emerald">
        <Picker />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Level' }));
    const panel = screen.getByRole('dialog', { name: 'Level' });
    expect(panel.parentElement?.getAttribute('data-hue')).toBe('emerald');
  });

  it('closes on an outside press without pulling focus back to the pill', async () => {
    render(<Picker />);
    const pill = screen.getByRole('button', { name: 'Level' });
    fireEvent.click(pill);
    expect(screen.getByRole('dialog', { name: 'Level' })).toBeTruthy();

    const outside = screen.getByRole('button', { name: 'Outside' });
    fireEvent.pointerDown(outside);
    outside.focus();
    expect(screen.queryByRole('dialog', { name: 'Level' })).toBeNull();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(document.activeElement).toBe(outside);
  });

  it('dismisses the panel if a responsive layout hides its trigger', async () => {
    render(<Picker />);
    const pill = screen.getByRole('button', { name: 'Level' });
    fireEvent.click(pill);
    expect(screen.getByRole('dialog', { name: 'Level' })).toBeTruthy();
    Object.defineProperty(pill, 'checkVisibility', { value: () => false });
    fireEvent.resize(window);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Level' })).toBeNull());
  });

  it('commits a half-typed field when the pill itself closes the panel', () => {
    const onCommit = vi.fn();
    render(
      <FilterDropdown label="Pay">
        {() => <input aria-label="Pay from" onBlur={(event) => onCommit(event.target.value)} />}
      </FilterDropdown>,
    );
    const pill = screen.getByRole('button', { name: 'Pay' });
    fireEvent.click(pill);
    const field = screen.getByLabelText('Pay from');
    field.focus();
    fireEvent.change(field, { target: { value: '120000' } });

    fireEvent.click(pill);
    expect(screen.queryByRole('dialog', { name: 'Pay' })).toBeNull();
    expect(onCommit).toHaveBeenCalledWith('120000');
  });

  it('gives a read-only panel focus so Tab closes it and returns to the pill', async () => {
    render(<FilterDropdown label="Shortcuts">{() => <p>Press / to search</p>}</FilterDropdown>);
    const pill = screen.getByRole('button', { name: 'Shortcuts' });
    fireEvent.click(pill);
    const panel = screen.getByRole('dialog', { name: 'Shortcuts' });
    await waitFor(() => expect(document.activeElement).toBe(panel));

    fireEvent.keyDown(panel, { key: 'Tab' });
    expect(screen.queryByRole('dialog', { name: 'Shortcuts' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(pill));
  });

  it('lands on the first enabled option when the first one is disabled', async () => {
    render(
      <FilterDropdown label="Follow-ups">
        {() => (
          <DropdownList ariaLabel="Contacts">
            <DropdownOption selected label="Loading role" disabled onSelect={vi.fn()} />
            <DropdownOption selected={false} label="Ada" onSelect={vi.fn()} />
            <DropdownOption selected={false} label="Grace" onSelect={vi.fn()} />
          </DropdownList>
        )}
      </FilterDropdown>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Follow-ups' }));
    const ada = screen.getByRole('button', { name: 'Ada' });
    await waitFor(() => expect(document.activeElement).toBe(ada));

    fireEvent.keyDown(ada, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Grace' }));
  });

  it('jumps to the first and last option with Home and End', async () => {
    render(
      <FilterDropdown label="Follow-ups">
        {() => (
          <DropdownList ariaLabel="Contacts">
            <DropdownOption selected={false} label="Ada" onSelect={vi.fn()} />
            <DropdownOption selected={false} label="Grace" onSelect={vi.fn()} />
            <DropdownOption selected={false} label="Linus" onSelect={vi.fn()} />
          </DropdownList>
        )}
      </FilterDropdown>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Follow-ups' }));
    const ada = screen.getByRole('button', { name: 'Ada' });
    await waitFor(() => expect(document.activeElement).toBe(ada));

    fireEvent.keyDown(ada, { key: 'End' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Linus' }));
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Home' });
    expect(document.activeElement).toBe(ada);
  });

  it('focuses the panel itself when every option is disabled', async () => {
    render(
      <FilterDropdown label="Follow-ups">
        {() => (
          <DropdownList ariaLabel="Contacts">
            <DropdownOption selected={false} label="Loading role" disabled onSelect={vi.fn()} />
          </DropdownList>
        )}
      </FilterDropdown>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Follow-ups' }));
    const panel = screen.getByRole('dialog', { name: 'Follow-ups' });
    await waitFor(() => expect(document.activeElement).toBe(panel));
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Follow-ups' })).toBeNull();
  });

  it('closes when the path changes under it, but not for a query-only change', () => {
    let go: ReturnType<typeof useNavigate> = () => undefined;
    function Nav() {
      go = useNavigate();
      return null;
    }
    render(
      <MemoryRouter initialEntries={['/search']}>
        <Nav />
        <Picker />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Level' }));
    expect(screen.getByRole('dialog', { name: 'Level' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Junior' }));
    fireEvent.click(screen.getByRole('button', { name: 'Level: Junior' }));
    act(() => {
      void go('/search?seniority=junior');
    });
    expect(screen.getByRole('dialog', { name: 'Level' })).toBeTruthy();

    act(() => {
      void go('/companies');
    });
    expect(screen.queryByRole('dialog', { name: 'Level' })).toBeNull();
  });
});
