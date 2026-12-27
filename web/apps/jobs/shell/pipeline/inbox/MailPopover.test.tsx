// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MailPopover } from './MailPopover';

const rect = (left: number, right: number) =>
  ({ left, right, width: right - left, top: 0, bottom: 0, height: 0, x: left, y: 0 }) as DOMRect;

function openAt(panel: DOMRect, column: DOMRect) {
  vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1536);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains('mx-col') ? column : panel;
  });
  render(
    <div className="mx-col">
      <MailPopover
        open
        onClose={() => {}}
        label="Forward to your email"
        trigger={(props) => (
          <button type="button" tabIndex={0} {...props}>
            Forward
          </button>
        )}
      >
        Body
      </MailPopover>
    </div>,
  );
  return screen.getByRole('dialog', { name: 'Forward to your email' }).style.transform;
}

afterEach(() => vi.restoreAllMocks());

it('moves back inside the reading pane, which cuts off what leaves it', () => {
  // The window still has a 340px dock to the right of the pane.
  expect(openAt(rect(957, 1230), rect(765, 1182))).toBe('translateX(-56px)');
});

it('stays under its button while it fits', () => {
  expect(openAt(rect(800, 1073), rect(765, 1182))).toBe('');
});
