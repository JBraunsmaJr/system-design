/**
 * Where a scrum's presenter is, as it is sent to the people following on
 * their own screens (pure). It names people and tickets by id: a follower
 * shows them from their own copy of the workspace. It arrives from outside,
 * so it is checked before it is used.
 */
import type { ScrumMode } from './scrum.ts';

export interface ScrumPosition {
  /** Whose turn it is, or WRAP_UP. */
  at: string;
  mode: ScrumMode;
  /** The ticket the presenter has open. */
  itemId: string | null;
}

/** The store's limit (store/src/v2/presentationRoutes.ts). */
const MAX_ID_LENGTH = 200;
const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH;

/** A position, or null when `value` is not one. */
export function parseScrumPosition(value: unknown): ScrumPosition | null {
  if (!value || typeof value !== 'object') return null;
  const { at, mode, itemId } = value as Record<string, unknown>;
  if (!isId(at) || (mode !== 'status' && mode !== 'stuck')) return null;
  return { at, mode, itemId: isId(itemId) ? itemId : null };
}

export const sameScrumPosition = (a: ScrumPosition, b: ScrumPosition): boolean =>
  a.at === b.at && a.mode === b.mode && a.itemId === b.itemId;
