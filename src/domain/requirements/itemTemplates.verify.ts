/**
 * Templates for new items: the rules, the stores that keep them, and what
 * creating and converting an item does with them.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/requirements/itemTemplates.verify.ts
 */
import * as Y from 'yjs';
import {
  adoptTeam,
  createLocalTeamStore,
  seedTeamStore,
  type TeamStore,
} from '../../collab/stores/teamStore.ts';
import { createYjsTeamStore } from '../../collab/stores/yjsTeamStore.ts';
import { createLocalRequirementsStore } from '../../collab/stores/requirementsStore.ts';
import {
  createYjsRequirementsStore,
  seedYjsRequirementsDoc,
} from '../../collab/stores/yjsRequirementsStore.ts';
import { withItemTemplates } from '../../collab/stores/withItemTemplates.ts';
import { BUILT_IN_ITEM_TYPES } from './requirementsRegistry.ts';
import { EMPTY_REQUIREMENTS_DOCUMENT } from './requirementsTypes.ts';
import {
  bodyWithTemplate,
  defaultTemplateFor,
  type ItemTemplate,
  parseItemTemplates,
  templatesFor,
} from './itemTemplates.ts';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`ok: ${message}`);
  else {
    failures++;
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1; // run-tests.ts reads the exit status
    console.error(`FAIL: ${message}`);
  }
}

const template = (id: string, typeId: string, more: Partial<ItemTemplate> = {}): ItemTemplate => ({
  id,
  name: id,
  typeId,
  typeLabel: typeId,
  body: `## ${id}`,
  isDefault: false,
  ...more,
});
const bug = template('steps', 'bug', { isDefault: true });
const crash = template('crash', 'bug');
const ticket = template('story', 'ticket', { isDefault: true });
const all = [bug, crash, ticket];
const type = (id: string, label = id, isBuiltIn = true) => ({ id, label, isBuiltIn });

console.log('--- Which template ---');
assert(
  defaultTemplateFor(all, type('bug', 'Defect'))?.id === 'steps',
  'a built-in type is known by its id, whatever it is called here',
);
const spike = template('spike', 'custom-1', { typeLabel: 'Spike' });
assert(
  templatesFor([spike], type('custom-4', 'spike', false)).length === 1 &&
    templatesFor([spike], type('custom-1', 'Chore', false)).length === 0,
  "a team's own type is known by its name, not by an id another document reuses",
);
assert(
  bodyWithTemplate(all, '  ', crash) === '## crash' &&
    bodyWithTemplate(all, '## steps\n', crash) === '## crash',
  'choosing one replaces nothing, or another template as it came',
);
assert(
  bodyWithTemplate(all, 'It broke.\n', crash) === 'It broke.\n\n## crash',
  'and goes after what someone wrote',
);

console.log('--- Items ---');
const doc = { ...EMPTY_REQUIREMENTS_DOCUMENT, itemTypes: [...BUILT_IN_ITEM_TYPES] };
const stores = {
  local: () => createLocalRequirementsStore(doc),
  yjs: () => {
    const ydoc = new Y.Doc();
    seedYjsRequirementsDoc(ydoc, doc);
    return createYjsRequirementsStore(ydoc);
  },
};
for (const [kind, make] of Object.entries(stores)) {
  let templates: ItemTemplate[] | undefined = all;
  const store = withItemTemplates(make(), () => templates);
  const bodyOf = (id: string | null | undefined) =>
    store.getSnapshot().items.find((item) => item.id === id)?.body;
  const made = store.addItem('bug');
  assert(bodyOf(made) === '## steps', `${kind}: a new item starts with its type's default`);
  assert(bodyOf(store.addItem('goal')) === '', `${kind}: and empty where there is none`);
  const epic = store.addItem('epic');
  assert(
    bodyOf(store.addChildItem(epic, 'ticket', 'Child')) === '## story',
    `${kind}: so does one added under an epic`,
  );
  const converted = store.convertItemType(made, 'ticket');
  assert(bodyOf(converted) === '## story', `${kind}: an untouched one takes its new type's`);
  store.updateItem(converted!, { body: '## story\nWritten.' });
  const kept = store.convertItemType(converted!, 'bug');
  assert(bodyOf(kept) === '## story\nWritten.', `${kind}: what someone wrote is never replaced`);
  store.updateItem(kept!, { body: '## steps' });
  assert(
    bodyOf(store.convertItemType(kept!, 'goal')) === '',
    `${kind}: an untouched one goes when the new type has none`,
  );
  templates = undefined;
  assert(bodyOf(store.addItem('bug')) === '', `${kind}: templates are read at each change`);
}

console.log('--- Kept by the team ---');
const ids = (store: TeamStore) =>
  (store.getSnapshot().settings.itemTemplates ?? [])
    .map((t) => t.id + (t.isDefault ? '*' : ''))
    .join(' ');
for (const [kind, store] of [
  ['local', createLocalTeamStore()],
  ['yjs', createYjsTeamStore(new Y.Doc())],
] as const) {
  assert(!('itemTemplates' in store.getSnapshot().settings), `${kind}: none to begin with`);
  for (const t of all) store.saveItemTemplate(t);
  store.saveItemTemplate({ ...crash, isDefault: true });
  assert(
    ids(store) === 'steps crash* story*',
    `${kind}: one default for each type (${ids(store)})`,
  );
  for (const t of all) store.deleteItemTemplate(t.id);
  assert(!('itemTemplates' in store.getSnapshot().settings), `${kind}: and none once removed`);
}

const a = new Y.Doc();
const b = new Y.Doc();
const storeA = createYjsTeamStore(a, { writeDefaults: false });
const storeB = createYjsTeamStore(b, { writeDefaults: false });
const sync = () => {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
};
storeA.saveItemTemplate(bug);
sync();
storeA.saveItemTemplate({ ...bug, name: 'Bug report' });
storeB.saveItemTemplate({ ...bug, body: 'New text' });
sync();
const merged = storeA.getSnapshot().settings.itemTemplates![0];
assert(
  merged.name === 'Bug report' && merged.body === 'New text',
  'two people changing the name and the text of one keep both',
);

console.log('--- Moving between documents ---');
const source = createLocalTeamStore();
for (const t of all) source.saveItemTemplate(t);
const seeded = createYjsTeamStore(new Y.Doc());
seedTeamStore(seeded, source.getSnapshot());
assert(ids(seeded) === 'steps* crash story*', 'they go into a session with the team');
const workspace = createYjsTeamStore(new Y.Doc(), { writeDefaults: false });
adoptTeam(workspace, source.getSnapshot());
assert(ids(workspace) === 'steps* crash story*', 'and into a workspace that has no team yet');
const other = createLocalTeamStore();
other.saveItemTemplate(template('theirs', 'bug'));
adoptTeam(workspace, other.getSnapshot());
assert(ids(workspace) === 'steps* crash story*', 'whose own then stand');

const parsed = parseItemTemplates([bug, bug, { id: 'x' }, null, { ...crash, name: '  ' }]);
assert(
  parsed?.length === 1 && parseItemTemplates([]) === undefined,
  'what is not a template is dropped from a file',
);

if (failures > 0) console.error(`${failures} failure(s)`);
