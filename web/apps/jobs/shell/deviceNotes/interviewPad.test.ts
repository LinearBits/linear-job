import { describe, expect, it } from 'vitest';
import { DEFAULT_PAD, mergeNoteText, mergePads, normalizePad, padHasContent } from './interviewPad';

describe('interview pad model', () => {
  it('defaults every field a stored pad lacks or garbles', () => {
    expect(normalizePad(null)).toEqual(DEFAULT_PAD);
    expect(normalizePad({ mode: 'debrief', confidence: 9, pitchNotes: 3 })).toEqual({
      ...DEFAULT_PAD,
      mode: 'debrief',
    });
  });

  it('counts only what the member wrote as content', () => {
    expect(padHasContent(DEFAULT_PAD)).toBe(false);
    expect(padHasContent({ ...DEFAULT_PAD, mode: 'debrief', confidence: 2 })).toBe(false);
    expect(padHasContent({ ...DEFAULT_PAD, pitchNotes: 'Led the migration' })).toBe(true);
  });
});

describe('joining two copies of a note', () => {
  it('keeps one copy when the other is empty or already inside it', () => {
    expect(mergeNoteText('Account', '')).toBe('Account');
    expect(mergeNoteText('', 'Guest')).toBe('Guest');
    expect(mergeNoteText('Same', ' Same ')).toBe('Same');
    expect(mergeNoteText('First\n\nSecond', 'Second')).toBe('First\n\nSecond');
    expect(mergeNoteText('Second', 'First\n\nSecond')).toBe('First\n\nSecond');
  });

  it('keeps both copies, the base first, when they differ', () => {
    expect(mergeNoteText('Account note', 'Guest note')).toBe('Account note\n\nGuest note');
    expect(mergeNoteText('Second half', 'Second')).toBe('Second half\n\nSecond');
  });

  it("joins pads field by field and keeps the base's mode and rating", () => {
    const merged = mergePads(
      { ...DEFAULT_PAD, pitchNotes: 'Account pitch', confidence: 2 },
      { ...DEFAULT_PAD, mode: 'debrief', pitchNotes: 'Guest pitch', debriefTakeaways: 'Went well' },
    );

    expect(merged).toEqual({
      ...DEFAULT_PAD,
      pitchNotes: 'Account pitch\n\nGuest pitch',
      confidence: 2,
      debriefTakeaways: 'Went well',
    });
  });

  it('treats the untouched default questions as empty', () => {
    const merged = mergePads({ ...DEFAULT_PAD, questionsToAsk: 'Ask about on-call' }, DEFAULT_PAD);

    expect(merged.questionsToAsk).toBe('Ask about on-call');
  });

  it('cuts nothing from a joined field, even past the server limit', () => {
    const merged = mergePads(
      { ...DEFAULT_PAD, pitchNotes: 'a'.repeat(6000) },
      { ...DEFAULT_PAD, pitchNotes: 'b'.repeat(6000) },
    );

    expect(merged.pitchNotes).toHaveLength(12_002);
  });
});
