import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ATS_SOURCE_KEYS,
  AUTOPILOT_SOURCE_KEYS,
  FEED_SOURCE_KEYS,
  SOURCE_LABELS,
} from './jobLabels';

const ingestDir = new URL('../../../../../../backend/jobs/ingest/', import.meta.url);
const atsFile = new URL('board_provider.go', ingestDir);
const feedsFile = new URL('aggregators_feeds.go', ingestDir);

/** The quoted strings of a Go `var name = []string{ ... }` literal. */
function goStringList(source: string, name: string): string[] {
  const body = source.match(new RegExp(`var ${name} = \\[\\]string\\{([^}]*)\\}`))?.[1];
  if (!body) throw new Error(`${name} not found`);
  return [...body.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
}

describe('job source vocabulary', () => {
  it.skipIf(!existsSync(atsFile))('lists every board provider the backend polls', () => {
    const registry = readFileSync(atsFile, 'utf8')
      .split('range []boardProvider{')[1]
      ?.split('} {')[0];
    expect(registry).toBeTruthy();
    const providers = [...registry!.matchAll(/^\s*\{"([^"]+)",/gm)].map((match) => match[1]!);
    expect([...ATS_SOURCE_KEYS]).toEqual(providers);
  });

  it.skipIf(!existsSync(feedsFile))('lists every job feed the backend polls', () => {
    expect([...FEED_SOURCE_KEYS]).toEqual(
      goStringList(readFileSync(feedsFile, 'utf8'), 'aggregatorSources'),
    );
  });

  it('labels every source autopilot offers', () => {
    expect(AUTOPILOT_SOURCE_KEYS.filter((key) => !SOURCE_LABELS[key])).toEqual([]);
    expect(AUTOPILOT_SOURCE_KEYS).not.toContain('linkedin');
    expect(AUTOPILOT_SOURCE_KEYS).toContain('icims');
  });
});
