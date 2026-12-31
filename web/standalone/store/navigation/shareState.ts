import { publicAppUrl } from '@linearbits/shared/api/config';

export interface ShareState {
  id?: string;
  mode?: string;
  [key: string]: unknown;
}

export function buildInterviewInviteUrl(
  _state: ShareState,
  room: string,
  guestToken?: string,
): string {
  const origin =
    typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
      ? window.location.origin
      : publicAppUrl().replace(/\/+$/, '');
  const params = new URLSearchParams();
  if (room.trim()) params.set('room', room.trim());
  params.set('sessionKind', 'interview');
  const qs = params.toString();
  const token = guestToken?.trim();
  const fragment = token ? `#guestToken=${encodeURIComponent(token)}` : '';
  return `${origin}/interview${qs ? `?${qs}` : ''}${fragment}`;
}
