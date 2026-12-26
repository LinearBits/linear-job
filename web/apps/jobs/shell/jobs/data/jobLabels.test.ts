import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ATS_SOURCE_KEYS,
  AUTOPILOT_SOURCE_KEYS,
  FEED_SOURCE_KEYS,
  SOURCE_LABELS,
} from './jobLabels';

const schema = new URL(
  '../../../../../../../linear-bits/backend/db/migrations/jobs/001_jobs_schema.sql',
  import.meta.url,
);

function companySources(): string[] {
  const migration = readFileSync(schema, 'utf8');
  const constraint = migration.match(
    /CONSTRAINT jobtrace_companies_ats_provider_check CHECK \(\(ats_provider = ANY \(ARRAY\[([^\]]+)\]/,
  );
  if (!constraint) throw new Error('Missing company source constraint');
  return Array.from(constraint[1]!.matchAll(/'([^']+)'::text/g), (match) => match[1]!);
}

describe('job source vocabulary', () => {
  it('lists every company board source accepted by the Jobs schema', () => {
    const sources = companySources();
    expect(sources.indexOf('manual')).toBeGreaterThan(0);
    expect([...ATS_SOURCE_KEYS]).toEqual(sources.slice(0, sources.indexOf('manual')));
  });

  it('lists every saved feed source accepted by the Jobs schema', () => {
    const sources = companySources();
    expect(sources.indexOf('extension')).toBeGreaterThan(0);
    expect([...FEED_SOURCE_KEYS].sort()).toEqual(
      sources.slice(sources.indexOf('extension') + 1).sort(),
    );
  });

  it('labels every source autopilot offers', () => {
    expect(AUTOPILOT_SOURCE_KEYS.filter((key) => !SOURCE_LABELS[key])).toEqual([]);
    expect(AUTOPILOT_SOURCE_KEYS).not.toContain('linkedin');
    expect(AUTOPILOT_SOURCE_KEYS).toContain('icims');
  });
});
