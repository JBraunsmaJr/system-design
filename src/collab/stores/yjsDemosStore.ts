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

export const DEMOS_MAP = 'demos';
export const DEMO_MEDIA_MAP = 'demoMedia';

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
  destroy(): void;
}

export function createYjsDemosStore(doc: Y.Doc): DemosStore {
  // Concrete types, never bare doc.get() - see undoManager.ts on placeholders.
  const demos = doc.getMap<unknown>(DEMOS_MAP);
  const media = doc.getMap<unknown>(DEMO_MEDIA_MAP);
  const listeners = new Set<() => void>();
  let cached: DemosDocument | null = null;

  // Per transaction rather than per map: a demo and its image are written
  // together, and that is one change to tell listeners about, not two.
  const onTransaction = (transaction: Y.Transaction) => {
    // `changed` is keyed by the shared types themselves; its declared key type
    // is wider than a map of unknowns, hence the casts.
    const changed = transaction.changed as Map<unknown, unknown>;
    if (!changed.has(demos) && !changed.has(media)) return;
    // Snapshot identity drives rendering downstream, so it only changes when
    // one of the maps does.
    cached = null;
    for (const listener of listeners) listener();
  };
  doc.on('afterTransaction', onTransaction);

  const read = (): DemosDocument => {
    if (demos.size === 0 && media.size === 0) return EMPTY_DEMOS_DOCUMENT;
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
    return { demos: sortDemos(list), media: images };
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
  if (newDemos.length === 0 && newMedia.length === 0) return;
  doc.transact(() => {
    for (const entry of newMedia) media.set(entry.id, entry);
    for (const demo of newDemos) demos.set(demo.id, demo);
  });
}
