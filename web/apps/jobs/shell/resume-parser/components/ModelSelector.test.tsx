// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PARSER_CATALOG } from '../engine';
import { ModelSelector } from './ModelSelector';

afterEach(cleanup);

function renderSelector(direction: 'ltr' | 'rtl') {
  const onSelect = vi.fn();
  const first = PARSER_CATALOG[0]!;
  render(
    <div dir={direction} style={{ direction }}>
      <ModelSelector parsers={PARSER_CATALOG} selectedId={first.id} onSelect={onSelect} />
    </div>,
  );
  return { onSelect, radio: screen.getByRole('radio', { checked: true }) };
}

describe('ModelSelector', () => {
  it('moves to the next model with the arrow that points along the reading direction', () => {
    const [first, second] = PARSER_CATALOG;
    expect(second).toBeDefined();

    const ltr = renderSelector('ltr');
    fireEvent.keyDown(ltr.radio, { key: 'ArrowRight' });
    expect(ltr.onSelect).toHaveBeenLastCalledWith(second?.id);
    cleanup();

    const rtl = renderSelector('rtl');
    fireEvent.keyDown(rtl.radio, { key: 'ArrowLeft' });
    expect(rtl.onSelect).toHaveBeenLastCalledWith(second?.id);
    fireEvent.keyDown(rtl.radio, { key: 'Home' });
    expect(rtl.onSelect).toHaveBeenLastCalledWith(first?.id);
  });
});
