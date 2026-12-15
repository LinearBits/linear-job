/** The interview prep pad: pitch cues and questions to ask (the cheatsheet), and the debrief. */
export interface InterviewPrepPadState {
  mode: 'cheatsheet' | 'debrief';
  pitchNotes: string;
  questionsToAsk: string;
  confidence: number;
  debriefTakeaways: string;
}

export const DEFAULT_PAD: InterviewPrepPadState = {
  mode: 'cheatsheet',
  pitchNotes: '',
  questionsToAsk:
    '1. What does success look like in the first 90 days?\n2. What is the toughest technical bottleneck the team is tackling next?',
  confidence: 4,
  debriefTakeaways: '',
};

/** The server's limit for each text field of the pad, in characters. */
export const PAD_TEXT_LIMIT = 10_000;

const PAD_TEXT_FIELDS = ['pitchNotes', 'questionsToAsk', 'debriefTakeaways'] as const;

/** A pad read from storage or the server, with every field defaulted. */
export function normalizePad(raw: unknown): InterviewPrepPadState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return DEFAULT_PAD;
  const parsed = raw as Partial<Record<keyof InterviewPrepPadState, unknown>>;
  return {
    mode: parsed.mode === 'debrief' ? 'debrief' : 'cheatsheet',
    pitchNotes: typeof parsed.pitchNotes === 'string' ? parsed.pitchNotes : '',
    questionsToAsk:
      typeof parsed.questionsToAsk === 'string'
        ? parsed.questionsToAsk
        : DEFAULT_PAD.questionsToAsk,
    confidence:
      typeof parsed.confidence === 'number' && parsed.confidence >= 1 && parsed.confidence <= 5
        ? Math.round(parsed.confidence)
        : 4,
    debriefTakeaways: typeof parsed.debriefTakeaways === 'string' ? parsed.debriefTakeaways : '',
  };
}

export function samePad(a: InterviewPrepPadState, b: InterviewPrepPadState): boolean {
  return (
    a.mode === b.mode &&
    a.confidence === b.confidence &&
    PAD_TEXT_FIELDS.every((field) => a[field] === b[field])
  );
}

/** Whether the pad holds anything the member wrote (the default questions do not count). */
export function padHasContent(pad: InterviewPrepPadState): boolean {
  return PAD_TEXT_FIELDS.some(
    (field) => pad[field].trim() !== '' && pad[field].trim() !== DEFAULT_PAD[field].trim(),
  );
}

/**
 * Two copies of a note made apart (a guest's and the account's, or an older
 * device's and the server's): one that already holds the other wins, otherwise
 * both are kept, `base` first. Untouched default text counts as empty.
 */
export function mergeNoteText(base: string, extra: string, untouched = ''): string {
  const empty = (text: string) => !text.trim() || text.trim() === untouched.trim();
  if (empty(extra)) return base;
  if (empty(base)) return extra;
  if (`\n\n${base.trim()}\n\n`.includes(`\n\n${extra.trim()}\n\n`)) return base;
  if (`\n\n${extra.trim()}\n\n`.includes(`\n\n${base.trim()}\n\n`)) return extra;
  return `${base.trimEnd()}\n\n${extra.trim()}`;
}

/**
 * The pad with `extra`'s writing kept alongside `base`'s; `base` keeps its mode
 * and rating. Nothing is cut: a field joined past the limit stays on this
 * device until the member trims it.
 */
export function mergePads(
  base: InterviewPrepPadState,
  extra: InterviewPrepPadState,
): InterviewPrepPadState {
  const merged = { ...base };
  for (const field of PAD_TEXT_FIELDS) {
    merged[field] = mergeNoteText(base[field], extra[field], DEFAULT_PAD[field]);
  }
  return merged;
}
