// @vitest-environment happy-dom
import { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useNavigate, useSearchParams } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PipelineSearchBox, usePipelineSearch } from './PipelineSearch';

const writes = vi.fn();

function Tracker() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const { search, type, flush, reset } = usePipelineSearch({
    urlQuery: params.get('q') ?? '',
    paged: params.has('page'),
    onWrite: (query) => {
      writes(query);
      setParams(query ? { q: query } : {}, { replace: true });
    },
  });
  return (
    <>
      <PipelineSearchBox search={search} inputRef={inputRef} onType={type} onLeave={flush} />
      <output data-testid="filter">{search.query}</output>
      <output data-testid="url">{params.toString()}</output>
      <button tabIndex={0} onClick={() => reset('')}>
        Clear
      </button>
      <button tabIndex={0} onClick={() => void navigate('?q=linked')}>
        Link
      </button>
      <button tabIndex={0} onClick={() => void navigate(-1)}>
        Back
      </button>
    </>
  );
}

const box = () => screen.getByRole<HTMLInputElement>('searchbox', { name: 'Filter applications' });
const text = (id: string) => screen.getByTestId(id).textContent;
const typeText = (value: string) => {
  for (let end = 1; end <= value.length; end++)
    fireEvent.change(box(), { target: { value: value.slice(0, end) } });
};
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const open = (at = '/') =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <Tracker />
    </MemoryRouter>,
  );

describe('tracker text filter', () => {
  beforeEach(() => {
    writes.mockReset();
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('filters as you type and writes the URL once typing pauses', async () => {
    open();
    typeText('backend');
    expect(box().value).toBe('backend');
    expect(text('filter')).toBe('backend');
    await wait(249);
    expect(writes).not.toHaveBeenCalled();
    await wait(1);
    expect(writes.mock.calls).toEqual([['backend']]);
    expect(text('url')).toBe('q=backend');
    // The write coming back from the URL never replaces what was typed since.
    typeText('backend dev');
    expect(box().value).toBe('backend dev');
  });

  it('writes at once when the box loses focus or a later page is open', () => {
    open();
    typeText('ab');
    fireEvent.blur(box());
    expect(writes.mock.calls).toEqual([['ab']]);
    cleanup();
    writes.mockReset();
    open('/?page=2');
    typeText('ab');
    expect(writes.mock.calls[0]).toEqual(['a']);
    expect(text('url')).not.toContain('page');
  });

  it('follows a link and Back, dropping text that was not written yet', async () => {
    open('/?q=first');
    expect(box().value).toBe('first');
    typeText('typed');
    fireEvent.click(screen.getByText('Link'));
    expect(box().value).toBe('linked');
    expect(text('filter')).toBe('linked');
    await wait(1000);
    expect(writes).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Back'));
    expect(box().value).toBe('first');
  });

  it('clears text that has not reached the URL', async () => {
    open();
    typeText('zebra');
    fireEvent.click(screen.getByText('Clear'));
    expect(box().value).toBe('');
    expect(text('filter')).toBe('');
    await wait(1000);
    expect(writes).not.toHaveBeenCalled();
  });
});
