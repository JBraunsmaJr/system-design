import { isoDateOf } from '../../../domain/timeline/retrospective';
import { parseISODate } from '../../../domain/timeline/teamCapacity';

/** The day an instant is on here, as YYYY-MM-DD. */
export const localDay = (iso: string): string => isoDateOf(Date.parse(iso));

/** "Today", "Yesterday" or "Mon, Dec 28". */
export function dayLabel(day: string, today: string): string {
  const ago = parseISODate(today) - parseISODate(day);
  if (ago === 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
  });
}
