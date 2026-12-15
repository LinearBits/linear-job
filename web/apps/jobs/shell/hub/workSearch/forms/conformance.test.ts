import { assetBytes } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream, type PDFField } from 'pdf-lib';
import type { Claimant, OfficialFormAdapter } from '../formAdapter';
import { WORK_SEARCH_STATE_LIST, type FormId } from '../stateRegistry';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { FORM_CAPACITY } from './';
import { hasFormTemplate } from './templateAssets';

import { akAdapter } from './ak-work-search-log';
import { azAdapter } from './az-ub101a';
import { ctUi230Adapter } from './ct-ui230';
import { gaAdapter } from './ga-dol2798';
import { ilAdj034fAdapter } from './il-adj034f';
import { inAdapter } from './in-work-search-log';
import { maAdapter } from './ma-form-1750';
import { miAdapter } from './mi-uia1583';
import { ndAdapter } from './nd-sfn58789';
import { njAdapter } from './nj-work-search-record';
import { nmAdapter } from './nm-work-search-log';
import { nvAdapter } from './nv-nucs4482';
import { nyAdapter } from './ny-ws5';
import { okAdapter } from './ok-oes622';
import { paAdapter } from './pa-uc304';
import { sdAdapter } from './sd-form66';
import { tnAdapter } from './tn-tuc-log';
import { txAdapter } from './tx-bn900e';
import { waAdapter } from './wa-ems10313';
import { wvAdapter } from './wv-work-search-log';

/**
 * Cross-adapter safety net. Every bundled official form must obey the same
 * invariants, whatever its layout: the claimant's identity numbers are never
 * written, flattening freezes the record, the declared capacity matches what
 * the preview uses, and the registry wiring resolves. Per-form field mapping is
 * asserted in each adapter's own test.
 */

const ADAPTERS: { adapter: OfficialFormAdapter; asset: string }[] = [
  { adapter: akAdapter, asset: 'ak-work-search-log.pdf' },
  { adapter: azAdapter, asset: 'az-ub101a.pdf' },
  { adapter: ctUi230Adapter, asset: 'ct-ui230.pdf' },
  { adapter: gaAdapter, asset: 'ga-dol2798.pdf' },
  { adapter: ilAdj034fAdapter, asset: 'il-adj034f.pdf' },
  { adapter: inAdapter, asset: 'in-work-search-log.pdf' },
  { adapter: maAdapter, asset: 'ma-form-1750.pdf' },
  { adapter: miAdapter, asset: 'mi-uia1583.pdf' },
  { adapter: ndAdapter, asset: 'nd-sfn58789.pdf' },
  { adapter: njAdapter, asset: 'nj-work-search-record.pdf' },
  { adapter: nmAdapter, asset: 'nm-work-search-log.pdf' },
  { adapter: nvAdapter, asset: 'nv-nucs4482.pdf' },
  { adapter: nyAdapter, asset: 'ny-ws5.pdf' },
  { adapter: okAdapter, asset: 'ok-oes622.pdf' },
  { adapter: paAdapter, asset: 'pa-uc304.pdf' },
  { adapter: sdAdapter, asset: 'sd-form66.pdf' },
  { adapter: tnAdapter, asset: 'tn-tuc-log.pdf' },
  { adapter: txAdapter, asset: 'tx-bn900e.pdf' },
  { adapter: waAdapter, asset: 'wa-ems10313.pdf' },
  { adapter: wvAdapter, asset: 'wv-work-search-log.pdf' },
];

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

/**
 * Field names that must never receive a value, however a form spells them —
 * covers the SSN/claimant-id and signature boxes found across the bundled
 * templates (English and Spanish). `ssn` and `firma` need a leading
 * word-boundary so "BusinessName" and "Confirmation" don't match.
 */
const IDENTITY_PATTERN =
  /(?:^|[^a-z])ssn(?:[^a-z]|$)|idssn|social|seguro|(?:^|[^a-z])firma|declarante|diputado|deputy|signature|mant.?id/i;

/**
 * Documented gaps in the official forms themselves, not adapter bugs: the New
 * Mexico log has no claimant-name box at all (it is a personal-records sheet),
 * and Michigan's UIA 1583 has no position/type-of-work column.
 */
const NO_CLAIMANT_NAME_FIELD = new Set<FormId>(['NM_WORK_SEARCH_LOG']);
const NO_POSITION_COLUMN = new Set<FormId>(['MI_UIA1583']);

/** Templates known to carry identity fields, so the check can't go vacuous. */
const IDENTITY_FIELD_COUNTS: Partial<Record<FormId, number>> = {
  AZ_UB101A: 9,
  GA_DOL2798: 2,
  IL_ADJ034F: 1,
  MA_FORM_1750: 1,
  MI_UIA1583: 9,
  NY_WS5: 4,
  PA_UC304: 2,
  TX_BN900E: 3,
  WA_EMS10313: 1,
};

function row(id: string, weekEnding: string, date: string): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: date,
    weekEnding,
    employerName: 'Acme Corp',
    employerAddress: 'Chicago, IL - acme.com',
    personContacted: '',
    methodOfContact: 'Online',
    typeOfWork: 'Frontend Engineer',
    resultShort: 'Applied',
    resultLong: 'Application submitted',
    warnings: [],
  };
}

/**
 * One full week that fits inside a single copy, so the filled output keeps its
 * form fields and the values can be read back.
 */
function singleCopyFixture(adapter: OfficialFormAdapter): WeekGroup[] {
  return [
    {
      weekEnding: '2026-07-25',
      entries: Array.from({ length: adapter.rowsPerWeek }, (_, i) =>
        row(`a${i}`, '2026-07-25', `2026-07-2${(i % 5) + 1}`),
      ),
      deficient: false,
    },
  ];
}

/**
 * One more week than a copy holds, so the adapter must emit a second copy —
 * whatever its per-copy week capacity.
 */
function multiCopyFixture(adapter: OfficialFormAdapter): WeekGroup[] {
  return Array.from({ length: adapter.weeksPerCopy + 1 }, (_, w) => {
    const day = String(4 + w * 7).padStart(2, '0');
    const weekEnding = `2026-07-${day}`;
    return {
      weekEnding,
      entries: [row(`w${w}`, weekEnding, weekEnding)],
      deficient: false,
    };
  });
}

function drawnPageContents(doc: PDFDocument): string {
  return doc
    .getPages()
    .flatMap((page) => {
      const contents = page.node.Contents();
      const refs = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : [];
      return refs.map((ref) => {
        const stream = doc.context.lookup(ref);
        return stream instanceof PDFRawStream
          ? Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1')
          : '';
      });
    })
    .join('\n');
}

describe('official form adapters — shared invariants', () => {
  it('covers every FormId in the capacity table and the lazy registry', () => {
    const ids = ADAPTERS.map((a) => a.adapter.id).sort();
    expect(Object.keys(FORM_CAPACITY).sort()).toEqual(ids);
  });

  it('has no duplicate form ids or state codes', () => {
    const ids = ADAPTERS.map((a) => a.adapter.id);
    const states = ADAPTERS.map((a) => a.adapter.stateCode);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(states).size).toBe(states.length);
  });

  it('matches every registry officialForm to an adapter for the same state', () => {
    const byId = new Map(ADAPTERS.map((a) => [a.adapter.id, a.adapter]));
    const wired = WORK_SEARCH_STATE_LIST.filter((s) => s.officialForm !== null);
    expect(wired.length).toBe(ADAPTERS.filter(({ adapter }) => hasFormTemplate(adapter.id)).length);
    for (const spec of wired) {
      const adapter = byId.get(spec.officialForm as FormId);
      expect(adapter, `no adapter for ${spec.code} → ${spec.officialForm}`).toBeDefined();
      expect(adapter?.stateCode).toBe(spec.code);
    }
  });

  for (const { adapter, asset } of ADAPTERS) {
    describe(`${adapter.stateCode} (${adapter.id})`, () => {
      const itWithTemplate = it.skipIf(!hasFormTemplate(adapter.id));
      it('declares a capacity matching the shared table', () => {
        expect(FORM_CAPACITY[adapter.id]).toEqual({
          weeksPerCopy: adapter.weeksPerCopy,
          rowsPerWeek: adapter.rowsPerWeek,
          printsWeekEnding: adapter.printsWeekEnding,
        });
        expect(adapter.weeksPerCopy).toBeGreaterThan(0);
        expect(adapter.rowsPerWeek).toBeGreaterThan(0);
      });

      itWithTemplate('ships a blank template — no text or ticked boxes carried over', async () => {
        const doc = await PDFDocument.load(assetBytes(asset));
        const form = doc.getForm();
        const prefilled: string[] = [];
        for (const field of form.getFields()) {
          const text = fieldText(field);
          if (text) prefilled.push(`${field.getName()}="${text}"`);
          if (fieldChecked(field)) prefilled.push(`${field.getName()}=checked`);
        }
        expect(prefilled).toEqual([]);
      });

      itWithTemplate('never writes identity or signature fields', async () => {
        const filled = await adapter.fill(assetBytes(asset), CLAIMANT, singleCopyFixture(adapter), {
          flatten: false,
        });
        const form = (await PDFDocument.load(filled)).getForm();
        const identity = form.getFields().filter((f) => IDENTITY_PATTERN.test(f.getName()));
        const expectedCount = IDENTITY_FIELD_COUNTS[adapter.id];
        if (expectedCount !== undefined) {
          // Guards against a template revision silently renaming these fields
          // and turning the privacy check into a no-op.
          expect(identity.length).toBe(expectedCount);
        }
        const offenders = identity
          .filter((f) => fieldText(f) || fieldChecked(f))
          .map((f) => `${f.getName()}="${fieldText(f)}"`);
        expect(offenders).toEqual([]);
      });

      itWithTemplate('writes the employer into fields or page content', async () => {
        const filled = await adapter.fill(assetBytes(asset), CLAIMANT, singleCopyFixture(adapter), {
          flatten: false,
        });
        const doc = await PDFDocument.load(filled);
        const form = doc.getForm();
        if (adapter.kind === 'overlay') {
          expect(form.getFields()).toHaveLength(0);
          expect(drawnPageContents(doc)).toContain(
            Buffer.from('Acme Corp', 'latin1').toString('hex').toUpperCase(),
          );
          return;
        }
        const values = form.getFields().map(fieldText).filter(Boolean).join(' | ');
        // Every work-search form has an employer column.
        expect(values).toContain('Acme Corp');
        if (!NO_CLAIMANT_NAME_FIELD.has(adapter.id)) expect(values).toContain('Lovelace');
        if (!NO_POSITION_COLUMN.has(adapter.id)) expect(values).toContain('Frontend Engineer');
      });

      itWithTemplate('flattens to a frozen record with no interactive fields', async () => {
        const filled = await adapter.fill(assetBytes(asset), CLAIMANT, singleCopyFixture(adapter), {
          flatten: true,
        });
        const doc = await PDFDocument.load(filled);
        expect(doc.getForm().getFields()).toHaveLength(0);
        expect(doc.getPageCount()).toBeGreaterThan(0);
      });

      itWithTemplate(
        'emits a second copy when the weeks exceed one copy, always flattened',
        async () => {
          const oneCopy = await PDFDocument.load(
            await adapter.fill(assetBytes(asset), CLAIMANT, singleCopyFixture(adapter), {
              flatten: true,
            }),
          );
          // keepFillable is requested here; multi-copy output must flatten
          // regardless, since unflattened copies share field names and would
          // mirror one another's values in most viewers.
          const twoCopies = await PDFDocument.load(
            await adapter.fill(assetBytes(asset), CLAIMANT, multiCopyFixture(adapter), {
              flatten: false,
            }),
          );
          expect(twoCopies.getPageCount()).toBe(oneCopy.getPageCount() * 2);
          expect(twoCopies.getForm().getFields()).toHaveLength(0);
        },
      );
    });
  }
});

/**
 * Read values off field objects rather than re-resolving by name: several
 * templates use names with dots, trailing spaces, or accents that a
 * fully-qualified-name lookup cannot round-trip. Duck-typed rather than
 * `instanceof`, because the adapters load pdf-lib through a dynamic import and
 * may hold a different module instance than this test file.
 */
function fieldText(field: PDFField): string {
  const maybe = field as unknown as { getText?: () => string | undefined };
  if (typeof maybe.getText !== 'function') return '';
  try {
    return maybe.getText() ?? '';
  } catch {
    return '';
  }
}

function fieldChecked(field: PDFField): boolean {
  const maybe = field as unknown as { isChecked?: () => boolean };
  if (typeof maybe.isChecked !== 'function') return false;
  try {
    return maybe.isChecked();
  } catch {
    return false;
  }
}
