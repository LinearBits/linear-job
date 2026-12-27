import { beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => vi.fn());
vi.mock('@jobs/platform/api/platformClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/platform/api/platformClient')>()),
  apiRequestOrThrow: request,
}));

import { batchAIApplyRuns } from './aiApplyCockpitApi';

const ids = Array.from({ length: 120 }, (_, index) => `run-${index}`);
const sent = () =>
  request.mock.calls.map(
    ([, init]) => (JSON.parse((init as { body: string }).body) as { runIds: string[] }).runIds,
  );
const accept = async (_path: string, init: { body: string }) => {
  const { action, runIds } = JSON.parse(init.body) as { action: string; runIds: string[] };
  return { action, succeeded: runIds, failed: [], runs: [] };
};

describe('batchAIApplyRuns', () => {
  beforeEach(() => {
    request.mockReset();
  });

  it('sends a long selection in groups of 50 and joins the results', async () => {
    request.mockImplementation(accept);
    const result = await batchAIApplyRuns('cancel', ids);
    expect(sent().map((group) => group.length)).toEqual([50, 50, 20]);
    expect(result.succeeded).toEqual(ids);
  });

  it('moves the first runs to the top last, so they end up first', async () => {
    request.mockImplementation(accept);
    await batchAIApplyRuns('prioritize', ids);
    expect(sent().map((group) => group[0])).toEqual(['run-100', 'run-50', 'run-0']);
  });

  it('reports the runs a later failed request left out, and keeps what worked', async () => {
    request.mockImplementationOnce(accept).mockRejectedValueOnce(new Error('Server unavailable'));
    const result = await batchAIApplyRuns('cancel', ids);
    expect(result.succeeded).toHaveLength(50);
    expect(result.failed).toHaveLength(70);
    expect(result.failed[0]).toEqual({ id: 'run-50', error: 'Server unavailable' });
    expect(request).toHaveBeenCalledTimes(2);

    request.mockReset().mockRejectedValueOnce(new Error('Server unavailable'));
    await expect(batchAIApplyRuns('cancel', ids)).rejects.toThrow('Server unavailable');
  });
});
