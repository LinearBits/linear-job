// @vitest-environment happy-dom
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PipelineFilters } from './PipelineViewControls';

it('keeps every filter field inside its column, where phones force 16px text', () => {
  render(
    <PipelineFilters
      params={new URLSearchParams()}
      mailEnabled
      onChange={vi.fn()}
      onClear={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Filters/ }));
  const panel = within(screen.getByRole('group', { name: 'Pipeline filters' }));
  const fields = [...panel.getAllByRole('combobox'), panel.getByLabelText('Applied from')];
  expect(fields).toHaveLength(9);
  for (const field of fields) {
    expect(field.className.split(' ')).toEqual(expect.arrayContaining(['w-full', 'min-w-0']));
  }
});
