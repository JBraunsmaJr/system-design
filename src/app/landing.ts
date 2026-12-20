/**
 * Where this browser opens: on the document it had open last, as it always
 * has, or on a workspace's own view - its tickets and plan across every
 * document. A preference of the person at this browser, not of a document
 * or a workspace, so it is kept here and nowhere else.
 */
export const LANDING_KEY = 'system-design:landing';

export interface Landing {
  /** The workspace whose view to open on. */
  workspaceId: string;
  /** Its name when chosen, to show before the store has answered. */
  name: string;
}

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

const storage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

export function readLanding(from: Storage | null = storage()): Landing | null {
  try {
    const raw = from?.getItem(LANDING_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<Landing> | null;
    if (!value || typeof value.workspaceId !== 'string' || value.workspaceId === '') return null;
    return {
      workspaceId: value.workspaceId,
      name: typeof value.name === 'string' ? value.name : '',
    };
  } catch {
    return null;
  }
}

/** Null: open on the last document again. */
export function writeLanding(landing: Landing | null, to: Storage | null = storage()): void {
  try {
    if (landing) to?.setItem(LANDING_KEY, JSON.stringify(landing));
    else to?.removeItem(LANDING_KEY);
  } catch {
    // Storage is full or off: the preference is not kept, and nothing breaks.
  }
}
