/**
 * How the plan's days are written, wherever they are shown. They are kept as
 * YYYY-MM-DD, and are the same day in every time zone.
 *
 * Pure: no React, no store.
 */
export const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** "Jan 5" */
export function formatPlanDate(iso: string): string {
  const [, month, day] = iso.split('-').map(Number);
  return `${MONTHS[month - 1] ?? ''} ${day}`.trim();
}

/** "Jan 5, 2026" */
export const formatPlanDateInFull = (iso: string): string =>
  `${formatPlanDate(iso)}, ${iso.slice(0, 4)}`;

/** Someone's own text, with a date in it written out: "Jan 5, 2026". Anything
 * else is left as it is. */
export function formatIfPlanDate<T extends string | undefined>(text: T): T | string {
  const isDate = text !== undefined && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(text);
  return isDate ? formatPlanDateInFull(text) : text;
}

/** "Jan 5 – Mar 1, 2026", with both years when they differ. */
export function formatPlanDateRange(startDate: string, endDate: string): string {
  const isOneYear = startDate.slice(0, 4) === endDate.slice(0, 4);
  return `${isOneYear ? formatPlanDate(startDate) : formatPlanDateInFull(startDate)} – ${formatPlanDateInFull(endDate)}`;
}

/** As the browser's own date box writes it, for a date beside one. */
export function formatLikeDateInput(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}
