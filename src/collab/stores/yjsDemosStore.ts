/**
 * Demos and their images, stored in the document (docs/demos.md).
 *
 * Two maps:
 *
 *  - `demos`: demo id -> the demo, as ONE plain JSON value. Two people
 *    editing different demos at the same moment both keep their work; two
 *    editing the same demo resolve last-writer-wins for that demo. That is
 *    the same first step scenarios took (yjsDocumentMetaStore.ts), one level
 *    finer: modeling segments as shared types is a schema decision worth
 *    making once it is clear how demos are edited together. Every write
 *    replaces the value atomically, so a peer never sees half a demo.
 *
 *  - `demoMedia`: content hash -> the image. Kept apart from the demos so
 *    that editing a demo never rewrites its images: a value in a Y.Map is
 *    sent whole on every change, and an image written once stays written
 *    once. Entries are immutable - the key is the hash of the bytes.
 *
 *  - `demoFeedback`: item id -> one piece of feedback (feedback.ts), where
 *    the document is the only place to keep it. One value per item, so two
 *    people leaving feedback at once both keep theirs.
 *
 * There is no order array. Demos are listed by when they were made
 * (sortDemos), which needs no shared state to agree on.
 */
import * as Y from 'yjs';
import {
  type Demo,
  type DemoMedia,
  type DemosDocument,
  EMPTY_DEMOS_DOCUMENT,
  parseDemo,
  parseDemoMedia,
  referencedMediaIds,
  sortDemos,
} from '../../domain/demos/demoTypes.ts';
import {
  type FeedbackItem,
  type FeedbackStatus,
  parseFeedbackItem,
  sortFeedback,
} from '../../domain/demos/feedback.ts';

export const DEMOS_MAP = 'demos';
export const DEMO_MEDIA_MAP = 'demoMedia';
export const DEMO_FEEDBACK_MAP = 'demoFeedback';

export interface DemosStore {
  getSnapshot(): DemosDocument;
  subscribe(listener: () => void): () => void;
  /**
   * Adds a demo, or replaces the one with its id. `newMedia` is written in
   * the same transaction, so an image and the segment that shows it arrive
   * together everywhere - and one undo takes back both.
   *
   * Images no demo points at any more are removed in that transaction too.
   */
  setDemo(demo: Demo, newMedia?: readonly DemoMedia[]): void;
  deleteDemo(demoId: string): void;
  /** Adds a piece of feedback. One already there under its id is kept. */
  addFeedback(item: FeedbackItem): void;
  /** Resolves or reopens an item, or records the requirement made from it. */
  updateFeedback(
    itemId: string,
    change: { status?: FeedbackStatus; requirementId?: string | null },
  ): void;
  removeFeedback(itemId: string): void;
  destroy(): void;
}

export function createYjsDemosStore(doc: Y.Doc): DemosStore {
  // Concrete types, never bare doc.get() - see undoManager.ts on placeholders.
  const demos = doc.getMap<unknown>(DEMOS_MAP);
  const media = doc.getMap<unknown>(DEMO_MEDIA_MAP);
  const feedback = doc.getMap<unknown>(DEMO_FEEDBACK_MAP);
  const listeners = new Set<() => void>();
  let cached: DemosDocument | null = null;

  // Per transaction rather than per map: a demo and its image are written
  // together, and that is one change to tell listeners about, not two.
  const onTransaction = (transaction: Y.Transaction) => {
    // `changed` is keyed by the shared types themselves; its declared key type
    // is wider than a map of unknowns, hence the casts.
    const changed = transaction.changed as Map<unknown, unknown>;
    if (!changed.has(demos) && !changed.has(media) && !changed.has(feedback)) return;
    // Snapshot identity drives rendering downstream, so it only changes when
    // one of the maps does.
    cached = null;
    for (const listener of listeners) listener();
  };
  doc.on('afterTransaction', onTransaction);

  const read = (): DemosDocument => {
    if (demos.size === 0 && media.size === 0 && feedback.size === 0) return EMPTY_DEMOS_DOCUMENT;
    const list: Demo[] = [];
    // Read through the same normalizer a file goes through: what is in the
    // map may have been written by another build.
    for (const value of demos.values()) {
      const demo = parseDemo(value);
      if (demo) list.push(demo);
    }
    const images: Record<string, DemoMedia> = {};
    for (const [id, value] of media.entries()) {
      const entry = parseDemoMedia(value);
      if (entry && entry.id === id) images[id] = entry;
    }
    const said: FeedbackItem[] = [];
    for (const [id, value] of feedback.entries()) {
      const item = parseFeedbackItem(value);
      if (item && item.id === id) said.push(item);
    }
    return { demos: sortDemos(list), media: images, feedback: sortFeedback(said) };
  };

  /** Call inside a transaction, after the demos map holds its new contents. */
  const pruneMedia = () => {
    if (media.size === 0) return;
    const current: Demo[] = [];
    for (const value of demos.values()) {
      const demo = parseDemo(value);
      if (demo) current.push(demo);
    }
    const used = referencedMediaIds(current);
    for (const id of [...media.keys()]) {
      if (!used.has(id)) media.delete(id);
    }
  };

  let destroyed = false;
  return {
    getSnapshot: () => (cached ??= read()),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setDemo(demo, newMedia = []) {
      doc.transact(() => {
        for (const entry of newMedia) {
          // Same hash, same bytes: there is nothing to replace.
          if (!media.has(entry.id)) media.set(entry.id, entry);
        }
        demos.set(demo.id, demo);
        pruneMedia();
      });
    },
    deleteDemo(demoId) {
      if (!demos.has(demoId)) return;
      doc.transact(() => {
        demos.delete(demoId);
        pruneMedia();
      });
    },
    addFeedback(item) {
      if (feedback.has(item.id)) return;
      doc.transact(() => feedback.set(item.id, item));
    },
    updateFeedback(itemId, change) {
      const current = parseFeedbackItem(feedback.get(itemId));
      if (!current) return;
      const { requirementId: _linked, ...rest } = current;
      const requirementId =
        change.requirementId === undefined ? current.requirementId : change.requirementId;
      const next: FeedbackItem = {
        ...rest,
        status: change.status ?? current.status,
        ...(requirementId ? { requirementId } : {}),
      };
      doc.transact(() => feedback.set(itemId, next));
    },
    removeFeedback(itemId) {
      if (!feedback.has(itemId)) return;
      doc.transact(() => feedback.delete(itemId));
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      doc.off('afterTransaction', onTransaction);
      listeners.clear();
    },
  };
}

/**
 * Fills in the demos and images the document does not have yet.
 *
 * Per entry rather than all-or-nothing, and safe against a populated
 * document (WS1-R6): an entry already present is left as it is.
 */
export function seedYjsDemos(doc: Y.Doc, initial: DemosDocument): void {
  const demos = doc.getMap<unknown>(DEMOS_MAP);
  const media = doc.getMap<unknown>(DEMO_MEDIA_MAP);
  const newDemos = initial.demos.filter((d) => !demos.has(d.id));
  const newMedia = Object.values(initial.media).filter((m) => !media.has(m.id));
  const feedback = doc.getMap<unknown>(DEMO_FEEDBACK_MAP);
  const newFeedback = initial.feedback.filter((item) => !feedback.has(item.id));
  if (newDemos.length === 0 && newMedia.length === 0 && newFeedback.length === 0) return;
  doc.transact(() => {
    for (const item of newFeedback) feedback.set(item.id, item);
    for (const entry of newMedia) media.set(entry.id, entry);
    for (const demo of newDemos) demos.set(demo.id, demo);
  });
}
