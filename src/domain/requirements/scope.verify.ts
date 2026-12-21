/**
 * Checks for scope (scope.ts): what is deprioritized, how that follows
 * through the hierarchy and through dependencies, and how it is overridden;
 * and that the stores record it.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/requirements/scope.verify.ts
 */
import * as Y from 'yjs';
import {
  createYjsRequirementsStore,
  seedYjsRequirementsDoc,
} from '../../collab/stores/yjsRequirementsStore';
import { BUILT_IN_ITEM_TYPES, BUILT_IN_RELATIONSHIP_TYPES } from './requirementsRegistry';
import type { RequirementItem, RequirementsDocument } from './requirementsTypes';
import {
  computeDeprioritized,
  deprioritizedIn,
  deprioritizedLabel,
  describeDeprioritized,
  hasScope,
  scopePatch,
} from './scope';
import { DEFAULT_WORKFLOW } from './workflow';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`ok: ${message}`);
  else {
    failures++;
    console.error(`FAIL: ${message}`);
  }
}

const item = (id: string, typeId: string, extra: Partial<RequirementItem> = {}): RequirementItem =>
  ({ id, typeId, title: `Title of ${id}`, body: '', ...extra }) as RequirementItem;
const rel = (typeId: string, from: string, to: string) => ({
  id: `${typeId}:${from}:${to}`,
  typeId,
  fromItemId: from,
  toItemId: to,
});
const doc = (items: RequirementItem[], relationships = RELATIONSHIPS): RequirementsDocument =>
  ({
    itemTypes: BUILT_IN_ITEM_TYPES,
    relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
    categories: [],
    items,
    relationships,
    nextSequence: {},
  }) as RequirementsDocument;

// EPIC-1 over T-1, T-2 (done) and T-3. T-4 depends on T-1, T-5 on T-4.
// T-6 is blocked by T-3. EPIC-2 over T-7, and REQ-1 beneath EPIC-1 too.
const RELATIONSHIPS = [
  rel('parent-of', 'EPIC-1', 'T-1'),
  rel('parent-of', 'EPIC-1', 'T-2'),
  rel('parent-of', 'EPIC-1', 'T-3'),
  rel('parent-of', 'EPIC-1', 'REQ-1'),
  rel('depends-on', 'T-4', 'T-1'),
  rel('depends-on', 'T-5', 'T-4'),
  rel('blocks', 'T-3', 'T-6'),
  rel('parent-of', 'EPIC-2', 'T-7'),
];
const items = (changes: Record<string, Partial<RequirementItem>> = {}) =>
  [
    item('EPIC-1', 'epic'),
    item('EPIC-2', 'epic'),
    item('T-1', 'ticket'),
    item('T-2', 'ticket', { status: 'done' }),
    item('T-3', 'ticket', { status: 'in-progress' }),
    item('T-4', 'ticket'),
    item('T-5', 'ticket'),
    item('T-6', 'ticket'),
    item('T-7', 'ticket'),
    item('REQ-1', 'requirement'),
  ].map((entry) => ({ ...entry, ...changes[entry.id] }));
const found = (changes: Record<string, Partial<RequirementItem>> = {}) =>
  computeDeprioritized(doc(items(changes)), DEFAULT_WORKFLOW);
const ids = (map: Map<string, unknown>) => [...map.keys()].sort().join();

console.log('\n=== What is deprioritized ===');
{
  assert(found().size === 0, 'with nothing marked, everything is in scope');
  const epic = found({ 'EPIC-1': { scope: 'deprioritized', scopeNote: ' Budget ' } });
  assert(
    ids(epic) === 'EPIC-1,T-1,T-3,T-4,T-5,T-6',
    `an epic takes the open work beneath it, and what depends on that (${ids(epic)})`,
  );
  assert(
    epic.get('EPIC-1')!.how === 'marked' &&
      epic.get('T-1')!.how === 'inherited' &&
      epic.get('T-1')!.via === 'parent' &&
      epic.get('T-4')!.via === 'dependency' &&
      epic.get('T-5')!.sourceIds.join() === 'EPIC-1',
    'each says whether it was marked or follows, how, and from what',
  );
  assert(
    !epic.has('T-2') && !epic.has('REQ-1') && !epic.has('T-7'),
    'work that is done, things that are not work, and other epics are left alone',
  );
  assert(
    epic.get('EPIC-1')!.note === 'Budget' && epic.get('T-6')!.note === 'Budget',
    'the reason goes with it',
  );

  const ticket = found({ 'T-1': { scope: 'deprioritized' } });
  assert(
    ids(ticket) === 'T-1,T-4,T-5',
    'a ticket takes what depends on it, and what depends on that',
  );
}

console.log('\n=== Overriding it ===');
{
  const kept = found({ 'EPIC-1': { scope: 'deprioritized' }, 'T-1': { scope: 'kept' } });
  assert(
    ids(kept) === 'EPIC-1,T-3,T-6',
    `one kept in scope stays, and so does what depends on it (${ids(kept)})`,
  );
  const both = found({ 'EPIC-1': { scope: 'deprioritized' }, 'T-4': { scope: 'deprioritized' } });
  assert(
    both.get('T-4')!.how === 'marked' && both.get('T-5')!.sourceIds.join() === 'T-4',
    'one marked itself is its own reason, and what lies beyond it follows from it',
  );
  assert(
    found({ 'T-5': { scope: 'kept' } }).size === 0,
    'keeping something that nothing set aside changes nothing',
  );
  assert(
    found({ 'REQ-1': { scope: 'deprioritized' } }).size === 0 &&
      !hasScope(doc(items()), item('REQ-1', 'requirement')) &&
      hasScope(doc(items()), item('EPIC-1', 'epic')),
    'scope is said of work and epics only',
  );
}

console.log('\n=== Saying it ===');
{
  const epic = found({ 'EPIC-1': { scope: 'deprioritized', scopeNote: 'Budget' } });
  const titleOf = (id: string) => (id === 'EPIC-1' ? 'Checkout' : undefined);
  assert(
    deprioritizedLabel(epic.get('EPIC-1')!) === 'Deprioritized' &&
      deprioritizedLabel(epic.get('T-1')!) === 'Deprioritized with EPIC-1',
    'a label says whether it is its own or follows',
  );
  assert(
    describeDeprioritized(epic.get('T-1')!, titleOf) ===
      'Deprioritized because it is under EPIC-1 Checkout, which is deprioritized. Why: Budget' &&
      describeDeprioritized(epic.get('T-4')!, titleOf).startsWith(
        'Deprioritized because it depends on EPIC-1 Checkout',
      ),
    'a sentence says how it follows, and why',
  );
  assert(
    JSON.stringify(scopePatch('deprioritized', '  Later  ')) ===
      JSON.stringify({ scope: 'deprioritized', scopeNote: 'Later' }) &&
      scopePatch('kept', 'x').scopeNote === undefined &&
      'scope' in scopePatch(undefined) &&
      scopePatch(undefined).scope === undefined,
    'the change sets the mark and its reason, and clears both',
  );
  const same = doc(items({ 'T-1': { scope: 'deprioritized' } }));
  assert(
    deprioritizedIn(same, DEFAULT_WORKFLOW) === deprioritizedIn(same, DEFAULT_WORKFLOW),
    'the answer for a document is worked out once',
  );
}

console.log('\n=== In the store ===');
{
  const ydoc = new Y.Doc();
  seedYjsRequirementsDoc(ydoc, doc(items(), []));
  const store = createYjsRequirementsStore(ydoc);
  store.updateItem('T-1', scopePatch('deprioritized', 'Budget'));
  const marked = store.getSnapshot().items.find((entry) => entry.id === 'T-1')!;
  assert(
    marked.scope === 'deprioritized' && marked.scopeNote === 'Budget',
    'the mark and its reason are kept',
  );
  const entry = (marked.history ?? []).find((candidate) => candidate.field === 'scope');
  assert(
    entry !== undefined && entry.to === 'deprioritized' && entry.from === undefined,
    'and written into the history, so a retrospective knows when',
  );
  store.updateItem('T-1', scopePatch(undefined));
  const cleared = store.getSnapshot().items.find((entry2) => entry2.id === 'T-1')!;
  assert(
    cleared.scope === undefined &&
      cleared.scopeNote === undefined &&
      (cleared.history ?? []).filter((candidate) => candidate.field === 'scope').length === 2,
    'taking it off is recorded too',
  );
  const other = new Y.Doc();
  Y.applyUpdate(other, Y.encodeStateAsUpdate(ydoc));
  store.updateItem('T-3', scopePatch('kept'));
  Y.applyUpdate(other, Y.encodeStateAsUpdate(ydoc));
  assert(
    createYjsRequirementsStore(other)
      .getSnapshot()
      .items.find((candidate) => candidate.id === 'T-3')!.scope === 'kept',
    'a collaborator sees it',
  );
}

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
if (failures > 0) throw new Error(`${failures} test(s) failed`);
