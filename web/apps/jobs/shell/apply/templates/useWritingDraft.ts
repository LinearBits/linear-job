import { useCallback, useMemo, useState } from 'react';
import {
  parseTemplate,
  plainTemplateValues,
  renderTemplateSegments,
  resolveTemplateValues,
  templateVariables,
  type ResolvedTemplateValue,
  type TemplateNode,
  type TemplateSegment,
  type TemplateValues,
  type TemplateVariable,
} from '@linearbits/shared/templates';
import { letterPlaceholderFields } from '../cover-letters/letterPlaceholders';
import type { JobTemplate, WritingPayload } from './jobTemplates';
import { withReadyAnswers } from './readyAnswers';
import { filledValues, withOriginNotes } from './writingContext';

/** Text the person changed by hand, with the values the form held at that moment. */
interface HandEdit {
  readonly text: WritingPayload;
  readonly values: Readonly<Record<string, string>>;
}

export interface WritingGap {
  readonly key: string | null;
  readonly label: string;
}

export interface WritingDraft {
  /** The fields that matter right now: a closed branch's fields are left out. */
  readonly variables: readonly TemplateVariable[];
  readonly resolved: Readonly<Record<string, ResolvedTemplateValue>>;
  readonly values: Readonly<Record<string, string>>;
  readonly segments: Readonly<Record<keyof WritingPayload, readonly TemplateSegment[]>>;
  readonly text: WritingPayload;
  /** The text with its gaps still open as variables, to keep as a template. */
  readonly source: WritingPayload;
  readonly gaps: readonly WritingGap[];
  readonly editedByHand: boolean;
  /** A field changed after the text was edited by hand, and the text could not take it in. */
  readonly behind: boolean;
  /** Something was typed or edited here. */
  readonly touched: boolean;
  setValue(key: string, value: string): void;
  resetValue(key: string): void;
  edit(patch: Partial<WritingPayload>): void;
  /** Write the text from the template again. Returns a function that brings the edits back. */
  refill(): () => void;
}

const EMPTY_TEMPLATE: Pick<JobTemplate, 'id' | 'payload' | 'variables'> = {
  id: '',
  payload: { subject: '', body: '' },
};

const PARTS = ['subject', 'body'] as const;
const GAP = /\[\[([^[\]\n]+)\]\]/g;
const TAG = /\\?\{\{[^{}\n]*\}\}/g;

/** How each gap was written in the template, so a value typed later keeps its format. */
function gapTags(
  payload: WritingPayload,
  variables: readonly TemplateVariable[] | undefined,
): ReadonlyMap<string, string> {
  const labels = new Map((variables ?? []).map((variable) => [variable.key, variable.label]));
  const tags = new Map<string, string>();
  const walk = (nodes: readonly TemplateNode[]) => {
    for (const node of nodes) {
      if (node.kind === 'if') {
        walk(node.then);
        walk(node.otherwise);
      } else if (node.kind === 'variable') {
        const label = labels.get(node.key) ?? node.label;
        if (!tags.has(label)) tags.set(label, node.raw);
      }
    }
  };
  for (const part of PARTS) walk(parseTemplate(payload[part]).nodes);
  return tags;
}

/** Hand-edited text as a template again: its known gaps still follow the form. */
function asSource(text: string, tags: ReadonlyMap<string, string>): string {
  return text
    .replace(TAG, (tag) => (tag.startsWith('\\') ? tag : `\\${tag}`))
    .replace(GAP, (gap, label: string) => tags.get(label.trim()) ?? gap);
}

const join = (segments: readonly TemplateSegment[]) =>
  segments.map((segment) => segment.text).join('');

const changed = (a: TemplateValues, b: TemplateValues, key: string) =>
  (a[key] ?? '') !== (b[key] ?? '');

/** The same in every template, because they name one job, one person and one writer. */
const SHARED_KEYS: ReadonlySet<string> = new Set(['role', 'company', 'contact', 'myName']);
const SHARED = 'shared';

/**
 * What was typed. An answer stays with its template: two templates may both ask
 * for a `reason`, and the reason for one message is a false claim in another.
 */
function useTypedValues(id: string) {
  const [typedIn, setTypedIn] = useState<Readonly<Record<string, TemplateValues>>>({});
  const setValue = useCallback(
    (key: string, value: string) => {
      const place = SHARED_KEYS.has(key) ? SHARED : id;
      setTypedIn((prev) => ({ ...prev, [place]: { ...prev[place], [key]: value } }));
    },
    [id],
  );
  const resetValue = useCallback(
    (key: string) => {
      const place = SHARED_KEYS.has(key) ? SHARED : id;
      setTypedIn((prev) => ({
        ...prev,
        [place]: Object.fromEntries(
          Object.entries(prev[place] ?? {}).filter(([item]) => item !== key),
        ),
      }));
    },
    [id],
  );
  const typed = useMemo(() => ({ ...typedIn[id], ...typedIn[SHARED] }), [id, typedIn]);
  return { typed, setValue, resetValue };
}

export interface WritingDraftOptions {
  /** From the screen: the role, company and person this is about. */
  readonly context: TemplateValues;
  readonly profile: TemplateValues;
  readonly salary?: string | undefined;
  readonly remembered?: TemplateValues | undefined;
}

/**
 * One piece of writing: a template, the form that fills it, and the text. The
 * text can be edited freely. After that the form only fills the gaps still in
 * it, and anything more waits until the person asks for it.
 */
export function useWritingDraft(
  template: Pick<JobTemplate, 'id' | 'payload' | 'variables'> | null | undefined,
  { context, profile, salary, remembered }: WritingDraftOptions,
): WritingDraft {
  const { id, payload, variables: described } = template ?? EMPTY_TEMPLATE;
  // Kept per template, so looking at another one and coming back loses nothing.
  const [edits, setEdits] = useState<Readonly<Record<string, HandEdit>>>({});
  const handEdit = edits[id];

  const tags = useMemo(() => gapTags(payload, described), [described, payload]);
  const source = useMemo<WritingPayload>(
    () =>
      handEdit
        ? {
            subject: asSource(handEdit.text.subject, tags),
            body: asSource(handEdit.text.body, tags),
          }
        : payload,
    [handEdit, payload, tags],
  );
  const { typed, setValue, resetValue } = useTypedValues(id);
  const variables = useMemo(
    () =>
      templateVariables({
        payload: handEdit ? { fresh: payload, source } : payload,
        variables: withReadyAnswers(described, { salary }),
      }),
    [described, handEdit, payload, salary, source],
  );
  // A blank from the screen must not hide what the profile knows.
  const known = useMemo(() => ({ ...profile, ...filledValues(context) }), [context, profile]);
  const { resolved, values } = useMemo(() => {
    const found = resolveTemplateValues({ variables, typed, context: known, remembered });
    return { resolved: found, values: plainTemplateValues(found) };
  }, [known, remembered, typed, variables]);

  const view = useMemo(() => {
    const segmentsOf = (part: string) => renderTemplateSegments(part, values, { variables });
    const segments = { subject: segmentsOf(source.subject), body: segmentsOf(source.body) };
    const sourceKeys = new Set(
      handEdit
        ? PARTS.flatMap((part) => parseTemplate(source[part]).nodes).flatMap((node) =>
            node.kind === 'variable' ? [node.key] : [],
          )
        : [],
    );
    const moved = handEdit
      ? variables.filter((item) => changed(handEdit.values, values, item.key))
      : [];
    // Exactly what was typed until a value changes, so the cursor never jumps.
    const text: WritingPayload =
      handEdit && moved.length === 0
        ? handEdit.text
        : { subject: join(segments.subject), body: join(segments.body) };

    const used = new Set(
      [
        ...segments.subject,
        ...segments.body,
        ...(handEdit ? [...segmentsOf(payload.subject), ...segmentsOf(payload.body)] : []),
      ].flatMap((segment) => (segment.key ? [segment.key] : [])),
    );
    const shown = variables.filter(
      (item) =>
        item.optional || item.type === 'choice' || item.type === 'toggle' || used.has(item.key),
    );
    const missing = new Map(
      [...segments.subject, ...segments.body].flatMap((segment) =>
        segment.kind === 'missing' && segment.key ? [[segment.text, segment.key] as const] : [],
      ),
    );
    // The finished words decide: `[Company Name]` or `{{role}}` typed by hand is a gap too.
    const gaps = letterPlaceholderFields(`${text.subject}\n${text.body}`).map(
      (token): WritingGap => ({
        key: missing.get(token) ?? null,
        label: token.startsWith('[[') ? token.slice(2, -2).trim() : token,
      }),
    );
    return {
      segments,
      text,
      variables: withOriginNotes(shown, resolved, profile),
      gaps,
      behind: moved.some((item) => !sourceKeys.has(item.key)),
    };
  }, [handEdit, payload, profile, resolved, source, values, variables]);

  const { text } = view;
  const edit = useCallback(
    (patch: Partial<WritingPayload>) =>
      setEdits((prev) => ({ ...prev, [id]: { text: { ...text, ...patch }, values } })),
    [id, text, values],
  );
  const refill = useCallback(() => {
    setEdits((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== id)));
    return () => {
      if (handEdit) setEdits((prev) => ({ ...prev, [id]: handEdit }));
    };
  }, [handEdit, id]);

  return {
    ...view,
    source,
    resolved,
    values,
    editedByHand: handEdit !== undefined,
    touched:
      handEdit !== undefined ||
      view.variables.some((item) => resolved[item.key]?.origin === 'typed'),
    setValue,
    resetValue,
    edit,
    refill,
  };
}
