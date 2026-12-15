/** A date-only follow-up means 9am on that day where the user is. */
export function followUpInstant(day: string): string | null {
  if (!day) return null;
  const at = new Date(`${day}T09:00:00`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/** The user's local calendar day (YYYY-MM-DD) of an instant, for date inputs. */
export function localDay(iso: string | null | undefined): string {
  if (!iso) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** The local calendar day `days` from today. */
export function localDayAfter(days: number): string {
  const at = new Date();
  at.setDate(at.getDate() + days);
  return localDay(at.toISOString());
}
