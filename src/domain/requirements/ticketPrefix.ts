/**
 * What the ids of a workspace's tickets start with: AR of AR-12. The store
 * makes sure no two workspaces have the same.
 *
 * Pure: no React, no store.
 */

/** A letter, then letters and digits: 2 to 10 in all. As the store has it. */
export const isTicketPrefix = (text: string): boolean => /^[A-Z][A-Z0-9]{1,9}$/.test(text);

export const TICKET_PREFIX_HINT = '2 to 10 letters and digits, starting with a letter: PLAT, OPS2';

/** A prefix for a workspace of that name: its initials, or the start of a
 * single word. Empty when the name has too little to go by. */
export function suggestTicketPrefix(name: string): string {
  const words = name
    .normalize('NFD')
    .toUpperCase()
    .replace(/[^A-Z0-9\s-]/g, '')
    .split(/[\s-]+/)
    .filter(Boolean);
  const short =
    words.length > 1 ? words.map((word) => word[0]).join('') : (words[0] ?? '').slice(0, 4);
  const prefix = short.replace(/^[0-9]+/, '').slice(0, 5);
  return isTicketPrefix(prefix) ? prefix : '';
}

/** A new workspace's: what was typed, or while nothing was, what its name
 * suggests. */
export const newWorkspacePrefix = (typed: string | null, name: string): string =>
  typed ?? suggestTicketPrefix(name);
