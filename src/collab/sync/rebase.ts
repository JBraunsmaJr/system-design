/**
 * Document rebase (WS4-R6, WS4-R7, WS4-R8).
 *
 * Even correct editing accumulates history. Every overwrite leaves its
 * predecessor behind as a tombstone, and Yjs's garbage collection reclaims the
 * CONTENT of a deleted item but not the clock range it occupied. WS4-R1 stops
 * the pathological case - drag frames - but a long-lived document still grows.
 *
 * A rebase is the only way to reclaim it: build a fresh Y.Doc from the current
 * VALUES and discard the old one along with its entire history.
 *
 * The cost is that this is not a background operation. The new document shares
 * no history with the old, so:
 *   - anyone still holding the old document cannot sync with the new one;
 *   - every stored update for the old document becomes dead weight;
 *   - a client that was offline across the rebase would have its work orphaned.
 *
 * That last one is why WS4-R8 bounds this by the reconciliation window and why
 * it is never triggered automatically on a size threshold. Compaction - which
 * preserves document identity and is safe to automate - is a different
 * operation and deliberately not this one.
 */
import * as Y from 'yjs';
import type { SubDiagram } from '../../domain/canvas/types';
import type { Milestone } from '../../domain/timeline/milestones';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import { createYjsDiagramStore, seedYjsDiagramDoc } from '../stores/yjsDiagramStore.ts';
import { createYjsMilestonesStore, seedYjsMilestonesDoc } from '../stores/yjsMilestonesStore.ts';
import {
  createYjsProgramIncrementsStore,
  seedYjsProgramIncrementsDoc,
} from '../stores/yjsProgramIncrementsStore.ts';
import {
  createYjsRequirementsStore,
  seedYjsRequirementsDoc,
} from '../stores/yjsRequirementsStore.ts';
import { createYjsTeamStore } from '../stores/yjsTeamStore.ts';
import { seedTeamStore } from '../stores/teamStore.ts';
import { unflattenToSubDiagram } from '../stores/diagramStore.ts';
import {
  createYjsDocumentMetaStore,
  type DocumentMeta,
  seedYjsDocumentMeta,
} from '../stores/yjsDocumentMetaStore.ts';
import { createYjsSrdStore, seedYjsSrd } from '../stores/yjsSrdStore.ts';
import type { SrdDocumentState } from '../../domain/srd/srdTypes.ts';
import { createYjsDemosStore, seedYjsDemos } from '../stores/yjsDemosStore.ts';
import { createYjsImagesStore, seedYjsImages } from '../stores/yjsImagesStore.ts';
import type { DocumentImages } from '../../domain/images/documentImages.ts';
import type { DemosDocument } from '../../domain/demos/demoTypes.ts';

export interface DocumentContents {
  root: SubDiagram;
  requirements: RequirementsDocument;
  programIncrements: ProgramIncrement[];
  team: TeamDocument;
  milestones: Milestone[];
  meta: DocumentMeta;
  srd: SrdDocumentState;
  demos: DemosDocument;
  images: DocumentImages;
}

/** Reads every collection as plain values, with no CRDT metadata attached. */
export function readDocumentContents(doc: Y.Doc): DocumentContents {
  // Each store attaches observers to the document, which may well stay open,
  // so every one is destroyed once read (WS1 Step 1).
  const read = <T>(store: { getSnapshot(): T; destroy(): void }): T => {
    try {
      return store.getSnapshot();
    } finally {
      store.destroy();
    }
  };
  const snapshot = read(createYjsDiagramStore(doc));
  return {
    root: unflattenToSubDiagram(snapshot.nodes, snapshot.edges),
    requirements: read(createYjsRequirementsStore(doc)),
    programIncrements: read(createYjsProgramIncrementsStore(doc)),
    team: read(createYjsTeamStore(doc)),
    milestones: read(createYjsMilestonesStore(doc)),
    meta: read(createYjsDocumentMetaStore(doc)),
    srd: read(createYjsSrdStore(doc)),
    demos: read(createYjsDemosStore(doc)),
    images: read(createYjsImagesStore(doc)),
  };
}

export interface RebaseResult {
  doc: Y.Doc;
  /** Encoded size before and after, so callers can report what was reclaimed
   * and so the perf harness can assert the reclamation actually happened. */
  bytesBefore: number;
  bytesAfter: number;
}

/**
 * Builds a fresh document holding the same values and none of the history.
 *
 * Does not touch the original: the caller decides when to swap, and keeping
 * the old document intact until that point means a failure part-way through
 * leaves the user with the document they had rather than neither.
 */
export function rebaseDocument(source: Y.Doc): RebaseResult {
  const contents = readDocumentContents(source);
  const bytesBefore = Y.encodeStateAsUpdate(source).byteLength;

  const doc = new Y.Doc();
  // Order matches the session bootstrap so the fresh document is byte-shaped
  // the same way a newly seeded one would be.
  seedYjsRequirementsDoc(doc, contents.requirements);
  seedYjsProgramIncrementsDoc(doc, contents.programIncrements);
  seedYjsDiagramDoc(doc, contents.root);
  seedYjsMilestonesDoc(doc, contents.milestones);
  const team = createYjsTeamStore(doc);
  seedTeamStore(team, contents.team);
  team.destroy();
  seedYjsDocumentMeta(doc, contents.meta);
  seedYjsSrd(doc, contents.srd);
  seedYjsDemos(doc, contents.demos);
  seedYjsImages(doc, contents.images);

  return {
    doc,
    bytesBefore,
    bytesAfter: Y.encodeStateAsUpdate(doc).byteLength,
  };
}

export interface RebaseEligibility {
  allowed: boolean;
  reason?: string;
}

/**
 * WS4-R8. Rebase is blocked while anyone might still hold the old document.
 *
 * `lastSyncedAt` is the most recent time each known client synced. A client
 * inside the reconciliation window may be offline rather than gone, and
 * rebasing would orphan whatever they have done since - the exact data loss
 * this program exists to prevent.
 */
export function canRebase(options: {
  connectedPeerCount: number;
  lastSyncedAt: number[];
  reconciliationWindowMs: number;
  now?: number;
}): RebaseEligibility {
  if (options.connectedPeerCount > 0) {
    return {
      allowed: false,
      reason:
        `${options.connectedPeerCount} other ${options.connectedPeerCount === 1 ? 'person is' : 'people are'} ` +
        `in this session. Rebasing would disconnect them from the document.`,
    };
  }

  const now = options.now ?? Date.now();
  const recent = options.lastSyncedAt.filter((at) => now - at < options.reconciliationWindowMs);
  if (recent.length > 0) {
    const days = Math.ceil(options.reconciliationWindowMs / 86_400_000);
    return {
      allowed: false,
      reason:
        `${recent.length} ${recent.length === 1 ? 'device has' : 'devices have'} synced within the last ` +
        `${days} days and may hold unsynced work. Rebasing would orphan it.`,
    };
  }

  return { allowed: true };
}
