/**
 * Checks for PI objectives and their business value. Run with:
 *
 *   npx tsx src/domain/requirements/objectives.verify.ts
 */
import * as Y from 'yjs';
import {
  businessValueOf,
  describeObjective,
  describeObjectivesSummary,
  getObjectiveCommitmentMeta,
  isObjectiveItem,
  objectivePiIdOf,
  realizedBusinessValueOf,
  summarizeObjectives,
} from './objectives.ts';
import { toMarkdownDocument } from './requirementsExport.ts';
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
  builtInTypesToAdd,
} from './requirementsRegistry.ts';
import type { RequirementItem, RequirementsDocument } from './requirementsTypes.ts';
import { isVerifiable } from './verification.ts';
import { hasWorkPriority } from './workPriority.ts';
import { isExpectedOnDiagram } from './requirementsFilter.ts';
import {
  createYjsRequirementsStore,
  seedYjsRequirementsDoc,
} from '../../collab/stores/yjsRequirementsStore.ts';
import { aggregateSrdData } from '../srd/srdDataAggregator.ts';
import { parseDiagramFile, toDiagramFile } from '../canvas/serialization.ts';
import type { ProgramIncrement } from '../timeline/programIncrements.ts';
import { EMPTY_TEAM_DOCUMENT } from '../timeline/teamTypes.ts';

let failures = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1;
    console.error('FAIL:', msg);
    failures++;
  } else {
    console.log('ok:', msg);
  }
}

const objective = (id: string, extra: Partial<RequirementItem> = {}): RequirementItem => ({
  id,
  typeId: 'objective',
  title: `Objective ${id}`,
  body: '',
  ...extra,
});

const doc: RequirementsDocument = {
  itemTypes: BUILT_IN_ITEM_TYPES,
  categories: [],
  items: [
    objective('OBJ-1', { objectivePiId: 'pi-1', businessValue: 8, realizedBusinessValue: 6 }),
    objective('OBJ-2', {
      objectivePiId: 'pi-1',
      objectiveCommitment: 'stretch',
      businessValue: 5,
      realizedBusinessValue: 5,
      businessValueNote: 'Delivered early.',
    }),
    objective('OBJ-3', { objectivePiId: 'pi-1', businessValue: 10 }),
    objective('OBJ-4', { objectivePiId: 'pi-1', businessValue: 2, realizedBusinessValue: 0 }),
    objective('OBJ-5', { objectivePiId: 'pi-2', businessValue: 7 }),
    objective('OBJ-6', { objectivePiId: 'deleted-pi', businessValue: 4 }),
    // Not an objective: the same fields on it mean nothing.
    {
      id: 'TICKET-1',
      typeId: 'ticket',
      title: 'T',
      body: '',
      objectivePiId: 'pi-1',
      businessValue: 9,
    },
  ],
  relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
  relationships: [],
  nextSequence: {},
};
const byId = (id: string) => doc.items.find((i) => i.id === id)!;
const programIncrements: ProgramIncrement[] = [
  { id: 'pi-1', name: 'PI 2026.1', startDate: '2026-01-05', sprints: [] },
  { id: 'pi-2', name: 'PI 2026.2', startDate: '2026-04-06', sprints: [] },
];

console.log('=== The type ===');
assert(
  BUILT_IN_ITEM_TYPES.some((t) => t.id === 'objective' && t.prefix === 'OBJ' && !t.isWorkable),
  'Objective is a built-in type, and is not work',
);
assert(isObjectiveItem(doc, byId('OBJ-1')), 'an objective is one');
assert(!isObjectiveItem(doc, byId('TICKET-1')), 'a ticket is not');
assert(!isVerifiable(doc, byId('OBJ-1')), 'an objective is not verified');
assert(!hasWorkPriority(doc, byId('OBJ-1')), 'and has no work priority');
assert(!isExpectedOnDiagram(doc, byId('OBJ-1')), 'nor is it expected on the diagram');
{
  // A document that made its own OBJ type before the built-in existed.
  const own = { id: 'custom-3', label: 'Team objective', prefix: 'obj', color: '#fff' };
  const custom: RequirementsDocument = {
    ...doc,
    itemTypes: [{ ...own, isBuiltIn: false, isWorkable: false }],
  };
  assert(
    !builtInTypesToAdd([own]).some((t) => t.id === 'objective'),
    'the built-in is not added beside a type that already uses OBJ',
  );
  assert(
    isObjectiveItem(custom, { typeId: 'custom-3' }),
    'so that type is treated as the objective type',
  );
}

console.log('\n=== Values ===');
assert(businessValueOf({ businessValue: 1 }) === 1, 'business value starts at 1');
assert(businessValueOf({ businessValue: 10 }) === 10, 'and goes to 10');
assert(businessValueOf({ businessValue: 0 }) === undefined, '0 is not a business value');
assert(businessValueOf({ businessValue: 11 }) === undefined, 'nor is 11');
assert(businessValueOf({ businessValue: 7.5 }) === undefined, 'nor a fraction');
assert(realizedBusinessValueOf({ realizedBusinessValue: 0 }) === 0, 'realized value can be 0');
assert(realizedBusinessValueOf({}) === undefined, 'which is not the same as not evaluated');
assert(realizedBusinessValueOf({ realizedBusinessValue: 11 }) === undefined, 'and stops at 10');
assert(
  getObjectiveCommitmentMeta(undefined).id === 'committed',
  'no commitment reads as committed',
);
assert(
  objectivePiIdOf(byId('OBJ-6'), new Set(['pi-1', 'pi-2'])) === undefined,
  'an objective whose PI was deleted is in no PI, and keeps its values',
);

console.log('\n=== What a PI adds up to ===');
const pi1 = summarizeObjectives(doc, 'pi-1');
assert(
  pi1.objectives.map((i) => i.id).join() === 'OBJ-1,OBJ-3,OBJ-4,OBJ-2',
  'its objectives, committed first; a ticket pointing at the PI is not one',
);
assert(pi1.committedCount === 3 && pi1.stretchCount === 1, 'three committed and one stretch');
assert(pi1.plannedValue === 20, 'planned is the committed ones only: 8 + 10 + 2');
assert(pi1.realizedValue === 11, 'realized counts the stretch one too: 6 + 0 + 5');
assert(pi1.evaluatedCount === 3, 'a score of 0 is an evaluation; no score is not');
assert(pi1.achievedPercent === 55, 'achieved is realized over planned: 11 / 20');
assert(
  describeObjectivesSummary(pi1) === 'Planned 20 · Realized 11 · 55% achieved (3 of 4 evaluated)',
  'in one line',
);
const pi2 = summarizeObjectives(doc, 'pi-2');
assert(
  pi2.plannedValue === 7 && pi2.evaluatedCount === 0 && pi2.achievedPercent === undefined,
  'nothing is achieved until something is evaluated',
);
assert(describeObjectivesSummary(pi2) === 'Planned 7 (not yet evaluated)', 'and the line says so');
{
  const over: RequirementsDocument = {
    ...doc,
    items: [
      objective('OBJ-1', { objectivePiId: 'p', businessValue: 5, realizedBusinessValue: 5 }),
      objective('OBJ-2', {
        objectivePiId: 'p',
        objectiveCommitment: 'stretch',
        businessValue: 4,
        realizedBusinessValue: 4,
      }),
    ],
  };
  assert(
    summarizeObjectives(over, 'p').achievedPercent === 180,
    'delivering a stretch objective takes a PI above 100%',
  );
  const stretchOnly: RequirementsDocument = { ...over, items: [over.items[1]] };
  assert(
    summarizeObjectives(stretchOnly, 'p').achievedPercent === undefined,
    'with nothing committed there is nothing to measure against',
  );
}
assert(summarizeObjectives(doc, 'nope').objectives.length === 0, 'a PI with none has none');

console.log('\n=== Stored ===');
{
  const ydoc = new Y.Doc();
  seedYjsRequirementsDoc(ydoc, doc);
  const store = createYjsRequirementsStore(ydoc);
  const read = (id: string) => store.getSnapshot().items.find((i) => i.id === id)!;
  const seeded = read('OBJ-2');
  assert(
    seeded.objectivePiId === 'pi-1' &&
      seeded.objectiveCommitment === 'stretch' &&
      seeded.businessValue === 5 &&
      seeded.realizedBusinessValue === 5 &&
      seeded.businessValueNote === 'Delivered early.',
    'every objective field is seeded',
  );
  assert(read('OBJ-4').realizedBusinessValue === 0, 'a realized value of 0 is kept');
  assert(!('realizedBusinessValue' in read('OBJ-3')), 'and one never given is absent');
  store.updateItem('OBJ-3', { realizedBusinessValue: 9, businessValueNote: 'Shipped.' });
  assert(
    read('OBJ-3').realizedBusinessValue === 9 && read('OBJ-3').businessValueNote === 'Shipped.',
    'evaluated later, with a note',
  );
  store.updateItem('OBJ-3', { realizedBusinessValue: undefined });
  assert(read('OBJ-3').realizedBusinessValue === undefined, 'and cleared again');
  store.destroy();
}
{
  const file = toDiagramFile('Objectives', [], [], [], doc, programIncrements, EMPTY_TEAM_DOCUMENT);
  const loaded = parseDiagramFile(JSON.stringify(file)).requirements.items;
  assert(
    JSON.stringify(loaded.find((i) => i.id === 'OBJ-2')) === JSON.stringify(byId('OBJ-2')),
    'an objective survives a save and a load unchanged',
  );
}

console.log('\n=== Exported ===');
const piNameById = new Map(programIncrements.map((pi) => [pi.id, pi.name]));
assert(
  describeObjective(byId('OBJ-1'), piNameById) ===
    'PI 2026.1 · Committed · Business value 8 · Realized 6',
  'an objective in one line',
);
assert(
  describeObjective(byId('OBJ-6'), piNameById) === 'Committed · Business value 4',
  'without a PI or a score, those are left out',
);
const markdown = toMarkdownDocument('Doc', doc, { piNameById });
assert(
  markdown.includes('*PI 2026.1 · Stretch · Business value 5 · Realized 5*') &&
    markdown.includes('*Realized value note: Delivered early.*'),
  'the Markdown export has each objective, its values and its note',
);
const srd = aggregateSrdData({ title: 'Doc', doc, programIncrements });
const rows = srd.roadmap.objectives;
assert(
  rows.map((r) => r.key).join() === 'OBJ-1,OBJ-3,OBJ-4,OBJ-2,total:pi-1,OBJ-5,total:pi-2,OBJ-6',
  'the SRD lists each PI objectives then its total, and objectives in no PI last',
);
const total = rows.find((r) => r.key === 'total:pi-1')!;
assert(
  total.businessValue === 20 &&
    total.realizedValue === 11 &&
    total.commitment === '55% achieved' &&
    total.note === '3 of 4 evaluated',
  'a PI total carries planned, realized and achieved',
);
assert(rows.find((r) => r.key === 'OBJ-6')?.piName === '', 'an objective in no PI names none');

if (failures > 0) console.error(`\n${failures} assertion(s) failed`);
else console.log('\nAll objective checks passed.');
