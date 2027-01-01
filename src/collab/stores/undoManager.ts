/**
 * Undo/redo backed by Y.UndoManager (WS3-R1, WS3-R2, WS3-R3, WS3-R4).
 *
 * Replaces the snapshot-stack approach, which could not work during a session:
 * remote edits arrive as Yjs updates rather than as local state transitions, so
 * the app's own history was simply frozen while collaborating. From the user's
 * side that meant Ctrl+Z silently did nothing - the worst kind of failure,
 * since there is no error to notice and no reason to stop trying.
 *
 * The mechanism that makes this work is origin scoping. Every local edit is
 * tagged with a single origin object, and the UndoManager is told to track only
 * that origin. Remote peers' updates carry their own origins, so they are never
 * candidates for this user's undo. Without this, pressing undo could revert a
 * collaborator's work, which is worse than undo not working at all.
 *
 * Because tracking is by origin rather than by transport, the same code runs
 * whether or not a session is active: solo editing is simply the case where no
 * other origin ever appears.
 */
import * as Y from 'yjs';

/**
 * Root collections the UndoManager watches, split by concrete type.
 *
 * The split is not cosmetic. `doc.get(name)` without a type constructor
 * returns a placeholder, and Yjs REPLACES that placeholder with a real
 * instance the first time the collection is accessed as a concrete type. A
 * scope built from placeholders therefore holds objects that are no longer the
 * live shared types, and the UndoManager silently tracks nothing.
 *
 * That failure is invisible on a document this browser seeded - seeding calls
 * getArray/getMap first, so the concrete types already exist. It appears only
 * on a document populated purely by incoming updates, which is exactly the
 * case of a peer who joined a session. Undo then works for whoever started the
 * session and does nothing for everyone else.
 *
 * A collection omitted here is simply not undoable, so this list is kept in
 * step with the seeds it mirrors.
 */
const TRACKED_ARRAYS = [
  'nodeOrder',
  'edgeOrder',
  'itemTypeOrder',
  'categoryOrder',
  'itemOrder',
  'piOrder',
  'milestoneOrder',
  'memberOrder',
] as const;

const TRACKED_MAPS = [
  'nodes',
  'edges',
  'itemTypes',
  'categories',
  'items',
  'relationshipTypes',
  'relationships',
  'nextSequence',
  'pis',
  'milestones',
  'members',
  'extraDaysOff',
  'settings',
  // The team's priority levels (yjsTeamStore.ts).
  'priorityLevels',
  // The team's workflow statuses (yjsTeamStore.ts).
  'workflowStatuses',
  // Title and scenarios (yjsDocumentMetaStore.ts).
  'meta',
  // SRD settings and snapshot framing (yjsSrdStore.ts).
  'srd',
  'srdFraming',
  // Demos and their images (yjsDemosStore.ts).
  'demos',
  'demoMedia',
  'demoFeedback',
  // A workspace's security record (yjsSecurityStore.ts).
  'securityServices',
  'securityAliases',
  'securityScans',
  'securityDecisions',
  'securityExclusions',
] as const;

export interface UndoController {
  /** The origin every local edit must be made under to be undoable. */
  readonly origin: object;
  /** Runs `fn` in a transaction tagged with the local origin. All local
   * mutations must go through this, or they will not be undoable. */
  transact<T>(fn: () => T): T;
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;
  /** Fires whenever undo/redo availability changes, so a toolbar can enable
   * and disable without polling. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /**
   * When the step `undo` would take back was made, and when the step `redo`
   * would bring back was undone; 0 when there is none. For two controllers
   * behind one pair of buttons (see `combineUndo`), which need to know whose
   * step is the more recent.
   */
  undoTopAt(): number;
  redoTopAt(): number;
  /** WS3-R4: clears history at a document boundary, so undo cannot cross from
   * one document into another's past. */
  clear(): void;
  /**
   * Stops local edits, for someone who may read this document but not
   * change it. While set, `transact` does not run what it is given, and
   * undo and redo do nothing.
   *
   * It is done here because this is the one place every local edit passes
   * through (see `undoableStore`): the canvas, the requirements, the plan,
   * the keyboard, a paste. Refusing the edit before it reaches the document
   * is also the only sound way to do it. A change taken back after the
   * fact is still a change this browser made, and when it touches a value
   * someone else then changes, the two are concurrent and either can win -
   * leaving a viewer looking at something the workspace no longer holds.
   */
  setReadOnly(readOnly: boolean): void;
  isReadOnly(): boolean;
  /** True, and tells the listeners, when the document is read-only. For an
   * edit that does not go through `transact`. */
  refuseIfReadOnly(): boolean;
  /** Fires each time an edit is refused. Returns an unsubscribe function. */
  onRefused(listener: () => void): () => void;
  destroy(): void;
}

export interface UndoControllerOptions {
  /**
   * Edits closer together than this collapse into one undo entry
   * (WS3-R3). Matches the 500ms debounce the previous implementation used,
   * so a single drag still takes one press to reverse rather than dozens.
   */
  captureTimeout?: number;
  /** Overridable for tests that need to observe collapsing precisely. */
  trackedOrigins?: Set<unknown>;
}

const STAMP = 'at';
let lastStamp = 0;
/** Later than every stamp before it, across all controllers. */
function nextStamp(): number {
  lastStamp = Math.max(lastStamp + 1, Date.now());
  return lastStamp;
}

export function createUndoController(
  doc: Y.Doc,
  options: UndoControllerOptions = {},
): UndoController {
  // A plain object as a sentinel: identity is what matters, and a unique
  // object per controller means two controllers on one doc (which should not
  // happen, but is cheap to be safe about) cannot undo each other's work.
  const origin = { local: true };

  // Accessed as concrete types so the scope holds the live shared types rather
  // than placeholders - see the comment on TRACKED_ARRAYS.
  const scope: Y.AbstractType<unknown>[] = [
    ...TRACKED_ARRAYS.map((name) => doc.getArray(name) as Y.AbstractType<unknown>),
    ...TRACKED_MAPS.map((name) => doc.getMap(name) as Y.AbstractType<unknown>),
  ];

  const manager = new Y.UndoManager(scope, {
    captureTimeout: options.captureTimeout ?? 500,
    trackedOrigins: options.trackedOrigins ?? new Set([origin]),
  });

  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };

  let readOnly = false;
  const refusedListeners = new Set<() => void>();
  const refuseIfReadOnly = () => {
    if (!readOnly) return false;
    for (const listener of refusedListeners) listener();
    return true;
  };

  // Each step is stamped with when it was last added to. A counter breaks
  // ties, so two steps in the same millisecond still have an order.
  const stamp = (event: { stackItem: { meta: Map<unknown, unknown> } }) => {
    event.stackItem.meta.set(STAMP, nextStamp());
  };
  const topAt = (stack: { meta: Map<unknown, unknown> }[]) =>
    (stack[stack.length - 1]?.meta.get(STAMP) as number | undefined) ?? 0;

  manager.on('stack-item-added', stamp);
  manager.on('stack-item-updated', stamp);
  manager.on('stack-item-added', notify);
  manager.on('stack-item-popped', notify);
  manager.on('stack-cleared', notify);

  return {
    origin,
    transact<T>(fn: () => T): T {
      // Nothing is run, so nothing is written. Edits return nothing useful
      // to wait for; the few that return a value return undefined here.
      if (refuseIfReadOnly()) return undefined as T;
      // A store method's own doc.transact nests inside this one and inherits
      // its origin, which is what makes wrapping at the seam sufficient.
      return doc.transact(fn, origin);
    },
    undo() {
      // Undoing is an edit too.
      if (!refuseIfReadOnly()) manager.undo();
    },
    redo() {
      if (!refuseIfReadOnly()) manager.redo();
    },
    canUndo: () => !readOnly && manager.undoStack.length > 0,
    canRedo: () => !readOnly && manager.redoStack.length > 0,
    undoTopAt: () => topAt(manager.undoStack),
    redoTopAt: () => topAt(manager.redoStack),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    clear() {
      manager.clear();
      notify();
    },
    setReadOnly(value) {
      if (readOnly === value) return;
      readOnly = value;
      // Undo and redo availability follow.
      notify();
    },
    isReadOnly: () => readOnly,
    refuseIfReadOnly,
    onRefused(listener) {
      refusedListeners.add(listener);
      return () => refusedListeners.delete(listener);
    },
    destroy() {
      refusedListeners.clear();
      manager.off('stack-item-added', stamp);
      manager.off('stack-item-updated', stamp);
      manager.off('stack-item-added', notify);
      manager.off('stack-item-popped', notify);
      manager.off('stack-cleared', notify);
      listeners.clear();
      manager.destroy();
    },
  };
}

/**
 * Methods that are not local edits, and so are never run under
 * `undo.transact`.
 *
 * `replaceAll` is a whole-document replacement - a file load or a perf fixture
 * - which is a document boundary (WS3-R4), not something to undo back across.
 * It still changes the document, so it is refused when that is read-only.
 */
const NOT_EDITS = new Set(['getSnapshot', 'subscribe', 'destroy', 'replaceAll']);
/** What reads and does not write. */
const READS = new Set(['getSnapshot', 'subscribe', 'destroy']);
/**
 * The writes that are not undo steps. Comments on requirement items are
 * among them (comments.ts): one is not taken back with Ctrl+Z, and removing
 * one is confirmed first instead.
 */
const UNDOLESS_WRITES = new Set([
  'replaceAll',
  'addComment',
  'updateComment',
  'removeComments',
  'moveComments',
]);

/**
 * Returns `store` with every mutating method run under `undo.transact`.
 *
 * Wrapping the seam, rather than each call site, is what makes "every local
 * mutation is undoable" structural instead of a discipline: App.tsx and every
 * view receive only wrapped stores, so there is no call site that can forget.
 * An edit made through an UNWRAPPED store is not undoable, by design - that is
 * how seeding, persistence replay and file loads stay out of history.
 *
 * `getSnapshot` and `subscribe` are passed through by identity, since
 * useSyncExternalStore resubscribes whenever they change.
 */
export function undoableStore<S extends object>(
  store: S,
  undo: Pick<UndoController, 'transact'> & Partial<Pick<UndoController, 'refuseIfReadOnly'>>,
): S {
  const wrapped = {} as Record<string, unknown>;
  for (const [key, value] of Object.entries(store)) {
    if (typeof value !== 'function') {
      wrapped[key] = value;
    } else if (UNDOLESS_WRITES.has(key)) {
      wrapped[key] = (...args: unknown[]) =>
        undo.refuseIfReadOnly?.() ? undefined : (value as (...a: unknown[]) => unknown)(...args);
    } else if (NOT_EDITS.has(key)) {
      wrapped[key] = value;
    } else {
      wrapped[key] = (...args: unknown[]) =>
        undo.transact(() => (value as (...a: unknown[]) => unknown)(...args));
    }
  }
  return wrapped as S;
}

/** What a pair of undo and redo buttons needs. */
export type UndoButtons = Pick<
  UndoController,
  'undo' | 'redo' | 'canUndo' | 'canRedo' | 'subscribe'
>;

/**
 * One undo and redo over two documents: the one on screen, and something
 * kept beside it that the same person edits in the same sitting (the team
 * its workspace shares). Undo takes back whichever of the two was changed
 * most recently, so the buttons go back through the person's own steps in
 * the order they made them, whichever document each landed in.
 */
export function combineUndo(
  first: UndoController,
  ...others: (UndoController | null)[]
): UndoButtons {
  const rest = others.filter((other): other is UndoController => other !== null);
  if (rest.length === 0) return first;
  const all = [first, ...rest];
  // The one changed most recently among those with something to take back;
  // the document itself when none has.
  const latest = (can: (c: UndoController) => boolean, at: (c: UndoController) => number) =>
    all.reduce(
      (best, candidate) => (can(candidate) && at(candidate) > at(best) ? candidate : best),
      first,
    );
  return {
    undo: () =>
      latest(
        (c) => c.canUndo(),
        (c) => c.undoTopAt(),
      ).undo(),
    redo: () =>
      latest(
        (c) => c.canRedo(),
        (c) => c.redoTopAt(),
      ).redo(),
    canUndo: () => all.some((c) => c.canUndo()),
    canRedo: () => all.some((c) => c.canRedo()),
    subscribe(listener) {
      const offs = all.map((c) => c.subscribe(listener));
      return () => offs.forEach((off) => off());
    },
  };
}

/**
 * `store` for someone who may read it and not change it: what reads still
 * reads, and anything that would write calls `onRefused` and does nothing.
 */
export function readOnlyStore<S extends object>(store: S, onRefused: () => void): S {
  const wrapped = {} as Record<string, unknown>;
  for (const [key, value] of Object.entries(store)) {
    wrapped[key] = typeof value !== 'function' || READS.has(key) ? value : () => void onRefused();
  }
  return wrapped as S;
}

const controllers = new WeakMap<Y.Doc, UndoController>();

/**
 * The one undo controller for `doc`, created on first request.
 *
 * Cached per document so that a render which is thrown away (StrictMode,
 * interrupted renders) cannot leave a second UndoManager observing the same
 * document - two controllers would each track only their own origin, and
 * edits made under one would be invisible to the other's undo.
 */
export function undoControllerFor(doc: Y.Doc, options?: UndoControllerOptions): UndoController {
  let controller = controllers.get(doc);
  if (!controller) {
    controller = createUndoController(doc, options);
    controllers.set(doc, controller);
  }
  return controller;
}

/** Destroys and forgets `doc`'s controller, when the document is closed. */
export function releaseUndoController(doc: Y.Doc): void {
  const controller = controllers.get(doc);
  if (!controller) return;
  controllers.delete(doc);
  controller.destroy();
}
