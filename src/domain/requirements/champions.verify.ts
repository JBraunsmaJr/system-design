/**
 * Checks for feature champions: who champions what through the hierarchy,
 * the team's limit, and how both are stored. Run with:
 *
 *   npx tsx src/domain/requirements/champions.verify.ts
 */
import * as Y from 'yjs';
import {
  canAddChampion,
  canHaveChampions,
  DEFAULT_MAX_CHAMPIONS,
  descendantIdsOf,
  maxChampionsOf,
  normalizeChampionIds,
  resolveChampions,
  withChampionAdded,
  withChampionRemoved,
} from './champions.ts';
import { buildHierarchyIndex } from './requirementsHierarchy.ts';
import { BUILT_IN_ITEM_TYPES, BUILT_IN_RELATIONSHIP_TYPES } from './requirementsRegistry.ts';
import type { RequirementItem, RequirementsDocument } from './requirementsTypes.ts';
import {
  createYjsRequirementsStore,
  seedYjsRequirementsDoc,
} from '../../collab/stores/yjsRequirementsStore.ts';
import { createYjsTeamStore } from '../../collab/stores/yjsTeamStore.ts';
import { createLocalTeamStore, seedTeamStore } from '../../collab/stores/teamStore.ts';
import { EMPTY_TEAM_DOCUMENT } from '../timeline/teamTypes.ts';
import { parseDiagramFile, toDiagramFile } from '../canvas/serialization.ts';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

const item = (
  id: string,
  typeId: string,
  extra: Partial<RequirementItem> = {},
): RequirementItem => ({
  id,
  typeId,
  title: id,
  body: '',
  ...extra,
});
const parent = (from: string, to: string) => ({
  id: `${from}>${to}`,
  typeId: 'parent-of',
  fromItemId: from,
  toItemId: to,
});
function doc(items: RequirementItem[], links: [string, string][]): RequirementsDocument {
  return {
    itemTypes: BUILT_IN_ITEM_TYPES,
    categories: [],
    items,
    relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
    relationships: links.map(([from, to]) => parent(from, to)),
    nextSequence: {},
  };
}

console.log('\n=== Who champions what ===');
{
  // EPIC-1 (ada, ben) > EPIC-2 > TICKET-1 > TICKET-2
  //                   > EPIC-3 (cy) > TICKET-3
  // EPIC-4 (dee) > TICKET-4 ; EPIC-1 > TICKET-4 too
  // EPIC-5 > TICKET-5 (nobody)
  const d = doc(
    [
      item('EPIC-1', 'epic', { championIds: ['ada', 'ben'] }),
      item('EPIC-2', 'epic'),
      item('EPIC-3', 'epic', { championIds: ['cy'] }),
      item('EPIC-4', 'epic', { championIds: ['dee', 'ada'] }),
      item('EPIC-5', 'epic'),
      item('TICKET-1', 'ticket', { championIds: ['zed'] }),
      item('TICKET-2', 'ticket'),
      item('TICKET-3', 'ticket'),
      item('TICKET-4', 'ticket'),
      item('TICKET-5', 'ticket'),
    ],
    [
      ['EPIC-1', 'EPIC-2'],
      ['EPIC-2', 'TICKET-1'],
      ['TICKET-1', 'TICKET-2'],
      ['EPIC-1', 'EPIC-3'],
      ['EPIC-3', 'TICKET-3'],
      ['EPIC-4', 'TICKET-4'],
      ['EPIC-1', 'TICKET-4'],
      ['EPIC-5', 'TICKET-5'],
    ],
  );
  const champions = resolveChampions(d);
  const of = (id: string) => champions.get(id)?.championIds.join(',');
  assert(
    of('EPIC-1') === 'ada,ben' && champions.get('EPIC-1')?.inherited === false,
    "an epic's champions are the ones set on it, the first of them first",
  );
  assert(
    of('EPIC-2') === 'ada,ben' && champions.get('EPIC-2')?.inherited === true,
    'an epic beneath it without its own has the same ones',
  );
  assert(
    of('TICKET-1') === 'ada,ben' && of('TICKET-2') === 'ada,ben',
    'and so does every ticket beneath that, however far down',
  );
  assert(
    champions.get('TICKET-1')?.fromEpicIds.join() === 'EPIC-1',
    'each knowing which epic they come from',
  );
  assert(
    of('TICKET-3') === 'cy' && of('EPIC-3') === 'cy',
    'a championed epic nearer than another is the one that counts',
  );
  assert(
    of('TICKET-4') === 'dee,ada,ben',
    'under two championed epics, it has both sets, once each',
  );
  assert(
    !champions.has('EPIC-5') && !champions.has('TICKET-5'),
    'with no championed epic above, there is no champion - which is not a fault',
  );
  assert(
    !canHaveChampions(d, d.items[5]) && canHaveChampions(d, d.items[0]),
    'champions are set on epics, not on tickets: what a ticket was given is ignored',
  );
  const index = buildHierarchyIndex(d);
  assert(
    descendantIdsOf('EPIC-1', index).join() === 'EPIC-2,TICKET-1,TICKET-2,EPIC-3,TICKET-3,TICKET-4',
    'everything beneath an epic is found, at any depth',
  );

  const looped = doc(
    [item('EPIC-1', 'epic'), item('EPIC-2', 'epic'), item('TICKET-1', 'ticket')],
    [
      ['EPIC-1', 'EPIC-2'],
      ['EPIC-2', 'EPIC-1'],
      ['EPIC-2', 'TICKET-1'],
    ],
  );
  assert(resolveChampions(looped).size === 0, 'a loop left by an old document ends the search');
  looped.items[0].championIds = ['ada'];
  assert(
    resolveChampions(looped).get('TICKET-1')?.championIds.join() === 'ada' &&
      descendantIdsOf('EPIC-1', buildHierarchyIndex(looped)).join() === 'EPIC-2,TICKET-1',
    'and is still walked through once',
  );
}

console.log('\n=== The list and the limit ===');
{
  assert(
    normalizeChampionIds(['ada', 'ada', '', 4, 'ben'])?.join() === 'ada,ben' &&
      normalizeChampionIds([]) === undefined &&
      normalizeChampionIds('ada') === undefined,
    'a list from a file or a peer keeps member ids once each, or is nobody',
  );
  assert(
    maxChampionsOf(undefined) === DEFAULT_MAX_CHAMPIONS &&
      DEFAULT_MAX_CHAMPIONS === 3 &&
      maxChampionsOf({ maxChampions: 5 }) === 5,
    'a feature may have three champions until the team says otherwise',
  );
  assert(
    maxChampionsOf({ maxChampions: 0 }) === 1 &&
      maxChampionsOf({ maxChampions: 99 }) === 10 &&
      maxChampionsOf({ maxChampions: 'many' }) === 3 &&
      maxChampionsOf({ maxChampions: 2.6 }) === 3,
    'and a limit that makes no sense is brought to one that does',
  );
  assert(
    withChampionAdded(['ada'], 'ben', 3)?.join() === 'ada,ben' &&
      withChampionAdded(['ada', 'ben', 'cy'], 'dee', 3)?.join() === 'ada,ben,cy' &&
      withChampionAdded(['ada'], 'ada', 3)?.join() === 'ada' &&
      !canAddChampion(['ada', 'ben', 'cy'], 3),
    'a champion is added at the end, unless already one or the limit is reached',
  );
  assert(
    withChampionRemoved(['ada', 'ben'], 'ada')?.join() === 'ben' &&
      withChampionRemoved(['ada'], 'ada') === undefined,
    'and removed, leaving nobody when they were the last',
  );
  assert(
    normalizeChampionIds(['a', 'b', 'c', 'd', 'e'])?.length === 5,
    'lowering the limit drops nobody who already is one',
  );
}

console.log('\n=== Stored with the document ===');
{
  const initial = doc(
    [item('EPIC-1', 'epic', { championIds: ['ada', 'ben'] }), item('TICKET-1', 'ticket')],
    [['EPIC-1', 'TICKET-1']],
  );
  const ydoc = new Y.Doc();
  seedYjsRequirementsDoc(ydoc, initial);
  const store = createYjsRequirementsStore(ydoc);
  const read = (id: string) => store.getSnapshot().items.find((i) => i.id === id)!;
  assert(read('EPIC-1').championIds?.join() === 'ada,ben', 'champions survive into the document');
  assert(
    !('championIds' in read('TICKET-1')),
    'and an item without any has exactly the keys it always had',
  );
  store.updateItem('EPIC-1', { championIds: ['ben'] });
  assert(read('EPIC-1').championIds?.join() === 'ben', 'they are changed as one value');
  store.updateItem('EPIC-1', { championIds: undefined });
  assert(!('championIds' in read('EPIC-1')), 'and cleared');

  const peer = new Y.Doc();
  store.updateItem('EPIC-1', { championIds: ['cy'] });
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(ydoc));
  assert(
    createYjsRequirementsStore(peer).getSnapshot().items[0].championIds?.join() === 'cy',
    'another person sees them',
  );

  const file = toDiagramFile('t', [], [], [], initial, [], {
    ...EMPTY_TEAM_DOCUMENT,
    settings: { ...EMPTY_TEAM_DOCUMENT.settings, maxChampions: 5 },
  });
  const reread = parseDiagramFile(JSON.stringify(file));
  assert(
    reread.requirements?.items[0].championIds?.join() === 'ada,ben',
    'a saved file keeps them',
  );
  assert(reread.team?.settings.maxChampions === 5, "and the team's limit");
  assert(
    !(
      'maxChampions' in
      parseDiagramFile(
        JSON.stringify(toDiagramFile('t', [], [], [], initial, [], EMPTY_TEAM_DOCUMENT)),
      ).team!.settings
    ),
    'which is left out of a file whose team never set it',
  );
}

console.log("\n=== The team's limit, stored ===");
{
  const ydoc = new Y.Doc();
  const team = createYjsTeamStore(ydoc);
  assert(
    !('maxChampions' in team.getSnapshot().settings) &&
      maxChampionsOf(team.getSnapshot().settings) === 3,
    'a team that has not set a limit has the default, and nothing stored',
  );
  team.updateSettings({ maxChampions: 2 });
  assert(maxChampionsOf(team.getSnapshot().settings) === 2, 'setting it is kept');
  const peer = new Y.Doc();
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(ydoc));
  assert(
    createYjsTeamStore(peer).getSnapshot().settings.maxChampions === 2,
    'for everyone on the team',
  );
  const local = createLocalTeamStore();
  seedTeamStore(local, {
    ...EMPTY_TEAM_DOCUMENT,
    settings: { ...EMPTY_TEAM_DOCUMENT.settings, maxChampions: 4 },
  });
  assert(local.getSnapshot().settings.maxChampions === 4, 'and comes in with a loaded document');
}

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} check(s) failed`);
if (failures > 0) throw new Error(`${failures} check(s) failed`);
