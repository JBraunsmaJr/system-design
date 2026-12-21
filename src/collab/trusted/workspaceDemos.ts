/**
 * A workspace's own demos: the ones made in the workspace's view, which
 * show its plan and scenarios from any of its documents and so belong to
 * no one document.
 *
 * Kept as the workspace's team is (workspaceTeam.ts, and
 * store/src/v2/demoRoutes.ts): a CRDT document with only the demos'
 * collections in it, the same Yjs-backed DemosStore a document has, kept in
 * step with the store by the same documentSync. Unlike the team it is not
 * kept in this browser: it is shown and changed only once the store has
 * answered.
 *
 * The scenarios such a demo shows live in the workspace's documents. They
 * are read from the store when asked for (loadWorkspaceScenarios), each
 * with the diagram it is drawn on.
 */
import * as Y from 'yjs';
import type { Edge, Node } from '@xyflow/react';
import { StoreClientError } from '../access/storeErrors.ts';
import { createDocumentSync, type DocumentLog } from '../sync/documentSync.ts';
import { createYjsDemosStore, type DemosStore } from '../stores/yjsDemosStore.ts';
import { createYjsDiagramStore } from '../stores/yjsDiagramStore.ts';
import { createYjsDocumentMetaStore } from '../stores/yjsDocumentMetaStore.ts';
import type { ArchEdgeData, ArchNodeData, Scenario } from '../../domain/canvas/types.ts';

export interface WorkspaceDemos {
  workspaceId: string;
  doc: Y.Doc;
  store: DemosStore;
  /** Whether what the store holds has arrived. */
  isSynced(): boolean;
  /** The store keeps no demos for a workspace: it predates them, or this
   * person is no longer in the workspace. */
  isUnavailable(): boolean;
  subscribe(listener: () => void): () => void;
  flushOnExit(): void;
  close(): void;
}

export interface OpenWorkspaceDemosOptions {
  workspaceId: string;
  log: DocumentLog;
  /** Follow the store without sending to it, for a viewer. */
  readOnly: boolean;
  retryMs?: number;
  pollMs?: number;
  debounceMs?: number;
  longPollSeconds?: number;
}

export function openWorkspaceDemos(options: OpenWorkspaceDemosOptions): WorkspaceDemos {
  const { workspaceId, log, readOnly } = options;
  const retryMs = options.retryMs ?? 5000;
  const doc = new Y.Doc();
  const store = createYjsDemosStore(doc);
  const sync = createDocumentSync({
    log,
    doc,
    readOnly,
    pollMs: options.pollMs,
    debounceMs: options.debounceMs ?? 400,
    longPollSeconds: options.longPollSeconds ?? 20,
  });

  let synced = false;
  let unavailable = false;
  let closed = false;
  let retry: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<() => void>();
  const tell = () => {
    for (const listener of listeners) listener();
  };

  const start = async () => {
    retry = null;
    if (closed) return;
    try {
      await sync.start();
    } catch (error) {
      if (closed) return;
      if (error instanceof StoreClientError && error.status === 404) {
        unavailable = true;
        tell();
        return;
      }
      retry = setTimeout(() => void start(), retryMs);
      return;
    }
    if (closed) {
      sync.stop();
      return;
    }
    synced = true;
    tell();
  };
  void start();

  return {
    workspaceId,
    doc,
    store,
    isSynced: () => synced,
    isUnavailable: () => unavailable,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    flushOnExit: () => sync.flushOnExit(),
    close() {
      if (closed) return;
      closed = true;
      if (retry) clearTimeout(retry);
      listeners.clear();
      if (synced) sync.flushOnExit();
      sync.stop();
      store.destroy();
    },
  };
}

/** A diagram as a demo's stage draws it. */
export interface ScenarioDiagram {
  nodes: Node<ArchNodeData>[];
  edges: Edge<ArchEdgeData>[];
}

/** A scenario of one of a workspace's documents, as a workspace demo names it. */
export interface WorkspaceScenario {
  /** The scenario, under an id no other document's scenario has. */
  scenario: Scenario;
  docId: string;
  documentTitle: string;
  /** The diagram of the document it belongs to. */
  diagram: ScenarioDiagram;
}

/**
 * The id a workspace demo knows a document's scenario by. Two documents can
 * hold scenarios with the same id (one is often a copy of the other), so
 * the document is part of it.
 */
export const workspaceScenarioId = (docId: string, scenarioId: string) => `${docId}/${scenarioId}`;

/** The scenarios in a document's stored content, with its diagram. */
export function scenariosOfDocument(
  docId: string,
  documentTitle: string,
  blobs: readonly { kind: string; bytes: Uint8Array }[],
): WorkspaceScenario[] {
  const doc = new Y.Doc();
  try {
    for (const blob of blobs) {
      if (blob.kind === 'update' || blob.kind === 'snapshot') Y.applyUpdate(doc, blob.bytes);
    }
    const meta = createYjsDocumentMetaStore(doc);
    const diagramStore = createYjsDiagramStore(doc);
    const { scenarios, title } = meta.getSnapshot();
    const diagram = diagramStore.getSnapshot();
    meta.destroy();
    diagramStore.destroy();
    return scenarios.map((scenario) => ({
      scenario: { ...scenario, id: workspaceScenarioId(docId, scenario.id) },
      docId,
      documentTitle: documentTitle || title || 'Untitled',
      diagram,
    }));
  } finally {
    doc.destroy();
  }
}

/**
 * Every scenario in a workspace's documents. A document that cannot be read
 * is left out rather than failing the rest.
 */
export async function loadWorkspaceScenarios(source: {
  listDocuments(): Promise<readonly { docId: string; title: string }[]>;
  documentLog(docId: string): Pick<DocumentLog, 'all'>;
}): Promise<WorkspaceScenario[]> {
  const documents = await source.listDocuments();
  const perDocument = await Promise.all(
    documents.map(async (document) => {
      try {
        const { blobs } = await source.documentLog(document.docId).all();
        return scenariosOfDocument(document.docId, document.title, blobs);
      } catch {
        return [];
      }
    }),
  );
  return perDocument.flat();
}
