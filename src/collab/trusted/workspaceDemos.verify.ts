/**
 * Workspace demos: the scenarios of a workspace's documents, as a workspace
 * demo is offered them, and the demos' own replica following the store.
 *
 *   node node_modules/tsx/dist/cli.mjs --tsconfig tsconfig.app.json src/collab/trusted/workspaceDemos.verify.ts
 */
import * as Y from 'yjs';
import { createYjsDocumentMetaStore } from '../stores/yjsDocumentMetaStore.ts';
import { createYjsDiagramStore } from '../stores/yjsDiagramStore.ts';
import type { DocumentLog } from '../sync/documentSync.ts';
import type { Scenario } from '../../domain/canvas/types.ts';
import { planDemoFrames } from '../../domain/demos/demoExportPlan.ts';
import { planDemoBeats } from '../../domain/demos/demoBeats.ts';
import {
  loadWorkspaceScenarios,
  openWorkspaceDemos,
  scenariosOfDocument,
  workspaceScenarioId,
} from './workspaceDemos.ts';

let failures = 0;
function check(condition: boolean, label: string) {
  if (condition) console.log(`  ✓ ${label}`);
  else {
    failures++;
    console.log(`  FAIL: ${label}`);
  }
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A document's stored content: a diagram of one node, and one scenario. */
function documentBlobs(nodeLabel: string, scenarioTitle: string) {
  const doc = new Y.Doc();
  const diagram = createYjsDiagramStore(doc);
  const nodeId = diagram.addNode([], 'service', { x: 0, y: 0 }, { label: nodeLabel } as never);
  const meta = createYjsDocumentMetaStore(doc);
  const scenario = {
    id: 'scenario-1',
    title: scenarioTitle,
    steps: [{ id: 'step-1', path: [], focusNodeIds: [nodeId], focusEdgeIds: [], title: 'First' }],
  } as unknown as Scenario;
  meta.setScenarios([scenario]);
  return [{ kind: 'update', bytes: Y.encodeStateAsUpdate(doc) }];
}

/** An update log held in memory, as the store keeps one. */
function memoryLog(): DocumentLog {
  const blobs: { kind: string; bytes: Uint8Array }[] = [];
  return {
    all: async () => ({ version: blobs.length, blobs: [...blobs] }),
    since: async (version) => ({
      version: blobs.length,
      updates: blobs.slice(version).map((blob) => blob.bytes),
    }),
    append: async (update, expectedVersion) => {
      if (expectedVersion !== blobs.length) throw new Error('conflict');
      blobs.push({ kind: 'update', bytes: update });
      return blobs.length;
    },
    compact: async (state) => {
      blobs.splice(0, blobs.length, { kind: 'snapshot', bytes: state });
      return blobs.length;
    },
  };
}

async function run() {
  console.log('\n=== The scenarios of a workspace’s documents ===');
  const a = documentBlobs('Cart', 'Checkout');
  const b = documentBlobs('Ledger', 'Refund');
  const ofA = scenariosOfDocument('doc-a', 'Shop', a);
  check(ofA.length === 1, 'a document gives the scenarios in its stored content');
  check(
    ofA[0].scenario.id === workspaceScenarioId('doc-a', 'scenario-1') &&
      ofA[0].scenario.title === 'Checkout',
    'each under an id that names its document',
  );
  check(
    ofA[0].diagram.nodes.length === 1 && ofA[0].diagram.nodes[0].data.label === 'Cart',
    'with the diagram of that document',
  );

  const all = await loadWorkspaceScenarios({
    listDocuments: async () => [
      { docId: 'doc-a', title: 'Shop' },
      { docId: 'doc-b', title: 'Billing' },
      { docId: 'doc-c', title: 'Gone' },
    ],
    documentLog: (docId) => ({
      all: async () => {
        if (docId === 'doc-c') throw new Error('unreadable');
        return { version: 1, blobs: docId === 'doc-a' ? a : b };
      },
    }),
  });
  check(
    all.length === 2 && all[0].documentTitle === 'Shop' && all[1].documentTitle === 'Billing',
    'every document in the workspace is asked, and one that cannot be read is left out',
  );
  check(
    all[0].scenario.id !== all[1].scenario.id,
    'two documents’ scenarios with the same id stay apart',
  );
  check(
    all[1].diagram.nodes[0].data.label === 'Ledger',
    'and each keeps its own document’s diagram',
  );

  console.log('\n=== Exporting a demo of them ===');
  const beats = planDemoBeats(
    {
      id: 'demo',
      title: 'Demo',
      segments: [
        { id: 's1', title: '', kind: 'scenario', scenarioId: all[0].scenario.id },
        { id: 's2', title: '', kind: 'scenario', scenarioId: all[1].scenario.id },
      ],
    } as never,
    { scenarios: all.map((one) => one.scenario), media: {} },
  );
  const byId = new Map(all.map((one) => [one.scenario.id, one.diagram]));
  const seen: string[] = [];
  const frames = planDemoFrames(
    beats,
    [],
    [],
    (_path, nodes) => {
      seen.push(String((nodes[0]?.data as { label?: string } | undefined)?.label));
      return 'Root';
    },
    (id) => byId.get(id) ?? null,
  );
  check(
    frames.length === 2 && frames.every((frame) => frame.source === 'diagram'),
    'each scenario step is a frame drawn on a diagram',
  );
  check(
    frames[0].frame.focusNodeIds.length === 1 && frames[1].frame.focusNodeIds.length === 1,
    'planned against its own document’s diagram, not the one on screen',
  );
  check(seen.includes('Cart') && seen.includes('Ledger'), 'and labeled from it');

  console.log('\n=== The workspace’s demos follow the store ===');
  const log = memoryLog();
  const first = openWorkspaceDemos({ workspaceId: 'w', log, readOnly: false, debounceMs: 10 });
  await sleep(50);
  check(first.isSynced(), 'they are open once the store has answered');
  first.store.setDemo({ id: 'd1', title: 'For stakeholders', segments: [] } as never);
  await sleep(150);
  const second = openWorkspaceDemos({ workspaceId: 'w', log, readOnly: true, debounceMs: 10 });
  await sleep(50);
  check(
    second.store.getSnapshot().demos.some((demo) => demo.title === 'For stakeholders'),
    'a demo made by one person is there for the next to open them',
  );
  first.close();
  second.close();

  console.log(failures === 0 ? '\nAll workspace demo checks passed.' : `\n${failures} failed.`);
  if (failures > 0) throw new Error(`${failures} workspace demo check(s) failed`);
}

void run();
