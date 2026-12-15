/**
 * @vitest-environment happy-dom
 */
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResumeMapping } from '../data/resumesApi';

const thumbRenders = vi.hoisted(() => [] as string[]);

vi.mock('../ResumeTemplate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ResumeTemplate')>()),
  ResumeTemplate: ({ mapping }: { mapping: ResumeMapping }) => {
    thumbRenders.push(mapping.summary);
    return null;
  },
}));

import { ResumeDesignPanel } from './ResumeStudioPanels';

const mapping = (summary: string): ResumeMapping => ({
  contact: { name: 'Ada', headline: '', email: '', phone: '', location: '', links: [] },
  summary,
  skills: [],
  experience: [],
  projects: [],
  education: [],
  certifications: [],
});

const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined };
const previousActEnvironment = actEnvironment.IS_REACT_ACT_ENVIRONMENT;

afterEach(() => {
  actEnvironment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  thumbRenders.length = 0;
});

describe('ResumeDesignPanel', () => {
  it('lets a keystroke paint before the template thumbnails catch up', async () => {
    // Outside act(), so the keystroke's render and the deferred one run apart.
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const panel = (summary: string) => (
      <ResumeDesignPanel
        mapping={mapping(summary)}
        pageTarget={1}
        pages={1}
        onPageTargetChange={() => {}}
        onTemplateChange={() => {}}
        onPresentationChange={() => {}}
      />
    );
    try {
      flushSync(() => root.render(panel('Builds')));
      const thumbs = host.querySelectorAll('.resume-template-tile__thumb').length;
      expect(thumbs).toBeGreaterThan(0);
      expect(thumbRenders).toHaveLength(thumbs);

      flushSync(() => root.render(panel('Builds p')));
      expect(thumbRenders).toHaveLength(thumbs);

      await vi.waitFor(() => expect(thumbRenders).toHaveLength(thumbs * 2));
      expect(thumbRenders.slice(thumbs).every((summary) => summary === 'Builds p')).toBe(true);
    } finally {
      root.unmount();
      host.remove();
    }
  });
});
