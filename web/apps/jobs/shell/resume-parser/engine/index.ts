import type { ParserDescriptor, ParserResult } from '../lib/types';
import { resumeEntities, sentenceCount, tokenCount } from './entities';
import { reflowLayout } from './layout';
import { understandResume } from './understand';

export { EmptyResumeError } from './understand';

interface EngineDefinition {
  readonly descriptor: ParserDescriptor;
  readonly reflow: boolean;
  readonly entities: boolean;
}

const SHARED_CAPABILITIES = [
  'fuzzy-headings',
  'contact-normalization',
  'date-normalization',
  'skill-normalization',
  'deterministic',
  'runs-in-browser',
];

const ENGINES: readonly EngineDefinition[] = [
  {
    descriptor: {
      id: 'unified-v1',
      name: 'Unified',
      version: '1.0.0',
      kind: 'In-browser pipeline',
      description:
        'Reading-order repair, section recovery, education gazetteer, and entity patterns for names, employers, and places.',
      capabilities: [
        'unified-pipeline',
        'reading-order-repair',
        'education-gazetteer',
        'entity-patterns',
        ...SHARED_CAPABILITIES,
      ],
    },
    reflow: true,
    entities: true,
  },
  {
    descriptor: {
      id: 'layout-v1',
      name: 'Layout-aware',
      version: '1.0.0',
      kind: 'In-browser rules',
      description:
        'Repairs multi-column and soft-wrapped text (de-hyphenation, continuation folding) before rule-based parsing.',
      capabilities: ['reading-order-repair', 'dehyphenation', ...SHARED_CAPABILITIES],
    },
    reflow: true,
    entities: false,
  },
  {
    descriptor: {
      id: 'rules-v1',
      name: 'Rules',
      version: '1.0.0',
      kind: 'In-browser rules',
      description:
        'Reads the text exactly as extracted with headings, contact, date, and skill rules only.',
      capabilities: SHARED_CAPABILITIES,
    },
    reflow: false,
    entities: false,
  },
];

/** Every analysis model; all run in this browser tab, so nothing leaves the device. */
export const PARSER_CATALOG: readonly ParserDescriptor[] = ENGINES.map(({ descriptor }) => ({
  ...descriptor,
  capabilities: [...descriptor.capabilities],
}));

export function parseResume(text: string, parserId: string): ParserResult {
  const engine = ENGINES.find(({ descriptor }) => descriptor.id === parserId);
  if (!engine) throw new Error('The selected analysis model is not available.');
  const started = performance.now();
  const prepared = engine.reflow ? reflowLayout(text) : text;
  const entities = engine.entities ? resumeEntities(prepared) : [];
  const { resume, diagnostics } = understandResume(prepared, {
    engineId: engine.descriptor.id,
    tokens: tokenCount(prepared),
    sentences: sentenceCount(prepared),
    entities,
    metrics: engine.reflow ? { layoutReflowApplied: 1 } : {},
  });
  return {
    parser: { ...engine.descriptor, capabilities: [...engine.descriptor.capabilities] },
    resume,
    diagnostics,
    durationMs: performance.now() - started,
  };
}
