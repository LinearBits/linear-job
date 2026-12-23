/**
 * @vitest-environment happy-dom
 */
import { renderHook, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { createAppRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';

const loadEncyclopediaModules = vi.hoisted(() => vi.fn());
vi.mock('@/lib/utils/encyclopediaCatalog', () => ({ loadEncyclopediaModules }));

import { useEncyclopediaCatalog } from './encyclopediaLoader';

it('loads the catalog on the next visit after a failed download', async () => {
  const runtime = createAppRuntime();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <RuntimeProvider runtime={runtime}>{children}</RuntimeProvider>
  );
  loadEncyclopediaModules.mockRejectedValueOnce(new Error('chunk missing'));
  const first = renderHook(() => useEncyclopediaCatalog(), { wrapper });
  await waitFor(() => expect(first.result.current.ready).toBe(true));
  expect(first.result.current.catalog.skills).toHaveLength(0);
  first.unmount();

  loadEncyclopediaModules.mockResolvedValueOnce([
    { TECH_SKILLS: [{ id: 'go', name: 'Go' }], TECH_SKILL_CATEGORIES: [] },
    { TECH_COMPARISONS: [] },
    { REFERENCE_STACKS: [] },
  ]);
  const second = renderHook(() => useEncyclopediaCatalog(), { wrapper });
  await waitFor(() => expect(second.result.current.catalog.skills).toHaveLength(1));
  runtime.dispose();
});
