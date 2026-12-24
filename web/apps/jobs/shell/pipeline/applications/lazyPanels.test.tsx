/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const loads = vi.hoisted(() => ({ detail: 0, form: 0, editor: 0 }));
const idle = vi.hoisted(() => ({ task: null as (() => void) | null, stopped: 0 }));
vi.mock('@/lib/runtime/afterRoutePaint', () => ({
  afterRoutePaint: (task: () => void) => {
    idle.task = task;
    return () => {
      idle.stopped += 1;
    };
  },
}));
vi.mock('./ApplicationDetail', () => {
  loads.detail += 1;
  return { ApplicationDetail: () => <p>Detail panel</p> };
});
vi.mock('./PipelineLifecycleForm', () => {
  loads.form += 1;
  return { PipelineLifecycleForm: () => <p>Rules form</p> };
});
vi.mock('@jobs/shell/resumes/ResumeEditor', () => {
  loads.editor += 1;
  return { ResumeEditor: () => <p>Editor</p> };
});

beforeEach(() => {
  vi.resetModules();
  Object.assign(idle, { task: null, stopped: 0 });
});
afterEach(() => cleanup());

const app = { id: 'a1', jobTitle: 'Engineer', jobCompany: 'Acme', status: 'saved', job: null };
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));

describe('panels that load apart from their page', () => {
  it('fetches the detail panel at once for a linked application, else when idle', async () => {
    const { useApplicationDetailPreload } = await import('./ApplicationDetailPanel');
    const { rerender } = renderHook(({ named }) => useApplicationDetailPreload(named), {
      initialProps: { named: false },
    });
    await settle();
    expect(loads.detail).toBe(0);
    rerender({ named: true });
    await settle();
    expect(idle.stopped).toBe(1);
    expect(loads.detail).toBe(1);
  });

  it('names the application while its panel loads, and skips that once it is here', async () => {
    const { ApplicationDetailPanel } = await import('./ApplicationDetailPanel');
    const props = { app, signedIn: true, canWrite: true } as never as Parameters<
      typeof ApplicationDetailPanel
    >[0];
    const { unmount } = render(<ApplicationDetailPanel {...props} />);
    expect(screen.getByRole('status').textContent).toBe('Loading Engineer…');
    expect(await screen.findByText('Detail panel')).toBeTruthy();
    unmount();
    render(<ApplicationDetailPanel {...props} />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByText('Detail panel')).toBeTruthy();
    expect(loads.detail).toBe(1);
  });

  it('fetches the résumé editor at once when one is opening, else when idle', async () => {
    const { useResumeEditorPreload } = await import('@jobs/shell/resumes/ResumeEditorPanel');
    const { unmount } = renderHook(() => useResumeEditorPreload(false));
    await settle();
    expect(loads.editor).toBe(0);
    idle.task?.();
    await settle();
    expect(loads.editor).toBe(1);
    unmount();
    renderHook(() => useResumeEditorPreload(true));
    await settle();
    expect(loads.editor).toBe(1);
  });

  it('fetches the rules form when asked, before its dialog opens', async () => {
    const { PipelineRulesDialog, preloadPipelineRules } = await import('./PipelineRulesMenu');
    await settle();
    expect(loads.form).toBe(0);
    preloadPipelineRules();
    await settle();
    expect(loads.form).toBe(1);
    render(<PipelineRulesDialog onClose={() => {}} />);
    expect(screen.getByRole('dialog', { name: 'Pipeline rules' })).toBeTruthy();
    expect(await screen.findByText('Rules form')).toBeTruthy();
    expect(loads.form).toBe(1);
  });
});
