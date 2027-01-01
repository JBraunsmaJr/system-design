/**
 * A workspace's security record: the services it tracks, the scans imported
 * for them and what was decided about what they found
 * (domain/security/securityTypes.ts).
 *
 * Kept as the workspace's demos are (workspaceDemos.ts, and
 * store/src/v2/securityRoutes.ts): a CRDT document of its own, in step with
 * the store, that is shown and changed only once the store has answered. It
 * is never kept in this browser or written into a document.
 */
import * as Y from 'yjs';
import { StoreClientError } from '../access/storeErrors.ts';
import { createDocumentSync, type DocumentLog } from '../sync/documentSync.ts';
import {
  createYjsSecurityStore,
  type ScanFindingsLog,
  type SecurityStore,
} from '../stores/yjsSecurityStore.ts';
import { createYjsDiagramStore } from '../stores/yjsDiagramStore.ts';
import type { ComponentLink } from '../../domain/security/securityTypes.ts';
import { getNodeType } from '../../domain/canvas/nodeRegistry.ts';
import type { ArchNodeData, SubDiagram } from '../../domain/canvas/types.ts';

export interface WorkspaceSecurity {
  workspaceId: string;
  doc: Y.Doc;
  store: SecurityStore;
  /** Whether what the store holds has arrived. */
  isSynced(): boolean;
  /** The store keeps no security record for a workspace: it predates them, or this
   * person is no longer in the workspace. */
  isUnavailable(): boolean;
  subscribe(listener: () => void): () => void;
  flushOnExit(): void;
  close(): void;
}

export interface OpenWorkspaceSecurityOptions {
  workspaceId: string;
  log: DocumentLog;
  /** What each scan found. */
  findings: ScanFindingsLog;
  /** Follow the store without sending to it, for a viewer. */
  readOnly: boolean;
  retryMs?: number;
  pollMs?: number;
  debounceMs?: number;
  longPollSeconds?: number;
}

export function openWorkspaceSecurity(options: OpenWorkspaceSecurityOptions): WorkspaceSecurity {
  const { workspaceId, log, readOnly } = options;
  const retryMs = options.retryMs ?? 5000;
  const doc = new Y.Doc();
  const store = createYjsSecurityStore(doc, options.findings, retryMs);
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

/** What a diagram draws that is not a part of a system: steps in code, and in Git. */
const NOT_COMPONENTS: ReadonlySet<string | undefined> = new Set(['logic', 'vcs']);

/** The components in a diagram and in every diagram inside it, without its
 * boundaries, text and steps. */
function componentsIn(
  diagram: SubDiagram,
  document: Pick<ComponentLink, 'docId' | 'documentTitle'>,
): ComponentLink[] {
  return diagram.nodes.flatMap((node) => {
    const data = node.data as ArchNodeData;
    const label = data.label?.trim();
    return [
      ...(label &&
      node.type === 'typed' &&
      !NOT_COMPONENTS.has(getNodeType(data.nodeType)?.category)
        ? [{ ...document, nodeId: node.id, label }]
        : []),
      ...(data.subDiagram ? componentsIn(data.subDiagram, document) : []),
    ];
  });
}

/**
 * Every named component on the diagrams of a workspace's documents, for a
 * service to be linked to. A document that cannot be read is left out.
 */
export async function loadWorkspaceComponents(source: {
  listDocuments(): Promise<readonly { docId: string; title: string }[]>;
  documentLog(docId: string): Pick<DocumentLog, 'all'>;
}): Promise<ComponentLink[]> {
  const perDocument = await Promise.all(
    (await source.listDocuments()).map(async ({ docId, title }) => {
      const doc = new Y.Doc();
      try {
        const { blobs } = await source.documentLog(docId).all();
        for (const blob of blobs) {
          if (blob.kind === 'update' || blob.kind === 'snapshot') Y.applyUpdate(doc, blob.bytes);
        }
        const store = createYjsDiagramStore(doc);
        const diagram = store.getSnapshot();
        store.destroy();
        return componentsIn(diagram, { docId, documentTitle: title || 'Untitled' });
      } catch {
        return [];
      } finally {
        doc.destroy();
      }
    }),
  );
  return perDocument.flat();
}
