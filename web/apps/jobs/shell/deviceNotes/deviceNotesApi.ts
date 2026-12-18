import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { normalizePad, type InterviewPrepPadState } from './interviewPad';

/** The account's copy of a note, with the server's time of the last save. */
export interface ServerNote<T> {
  value: T;
  updatedAt: string;
}

export type NoteRead<T> = { ok: true; note: ServerNote<T> | null } | { ok: false; error: string };
export type NoteWrite<T> =
  | { ok: true; note: ServerNote<T> | null }
  | { ok: false; error: string; status: number };

interface RoleNoteJson {
  jobId?: unknown;
  text?: unknown;
  updatedAt?: unknown;
}

type PadJson = Record<string, unknown> & { updatedAt?: unknown };

const NO_STORE: RequestInit = { cache: 'no-store' };

function roleNotePath(jobId: string): string {
  return `/api/jobs/role-notes/${encodeURIComponent(jobId)}`;
}

function roleNoteFrom(raw: RoleNoteJson | null | undefined): ServerNote<string> | null {
  if (!raw || typeof raw.text !== 'string') return null;
  return { value: raw.text, updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '' };
}

function padFrom(raw: PadJson | null | undefined): ServerNote<InterviewPrepPadState> | null {
  if (!raw || typeof raw !== 'object') return null;
  return {
    value: normalizePad(raw),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
  };
}

export async function fetchRoleNote(jobId: string): Promise<NoteRead<string>> {
  const res = await platformFetchResult<{ note: RoleNoteJson | null }>(
    roleNotePath(jobId),
    NO_STORE,
  );
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, note: roleNoteFrom(res.data?.note) };
}

/** Saves the note; blank text deletes it (`note: null`). */
export async function saveRoleNote(jobId: string, text: string): Promise<NoteWrite<string>> {
  const res = await platformFetchResult<{ note: RoleNoteJson | null }>(roleNotePath(jobId), {
    method: 'PUT',
    body: JSON.stringify({ text }),
  });
  if (!res.ok) return { ok: false, error: res.error, status: res.status };
  return { ok: true, note: roleNoteFrom(res.data?.note) };
}

export async function fetchInterviewPad(): Promise<NoteRead<InterviewPrepPadState>> {
  const res = await platformFetchResult<{ pad: PadJson | null }>(
    '/api/jobs/interview-pad',
    NO_STORE,
  );
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, note: padFrom(res.data?.pad) };
}

export async function saveInterviewPad(
  pad: InterviewPrepPadState,
): Promise<NoteWrite<InterviewPrepPadState>> {
  const res = await platformFetchResult<{ pad: PadJson | null }>('/api/jobs/interview-pad', {
    method: 'PUT',
    body: JSON.stringify(pad),
  });
  if (!res.ok) return { ok: false, error: res.error, status: res.status };
  return { ok: true, note: padFrom(res.data?.pad) };
}
