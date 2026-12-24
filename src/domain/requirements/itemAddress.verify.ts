/**
 * Links to an item.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/requirements/itemAddress.verify.ts
 */
import {
  documentItemHref,
  findAddressedItem,
  readItemAddress,
  withoutItemAddress,
  workspaceItemHref,
} from './itemAddress.ts';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`ok: ${message}`);
  else {
    failures++;
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1; // run-tests.ts reads the exit status
    console.error(`FAIL: ${message}`);
  }
}

const APP = 'https://app.example/notes/';
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const inDocument = documentItemHref(APP, 'd1', { itemId: 'REQ-3', commentId: null });
assert(inDocument === `${APP}?doc=d1&item=REQ-3`, 'an item of a document has an address');
assert(
  same(readItemAddress(inDocument), { itemId: 'REQ-3', commentId: null, workspaceId: null }),
  'which says which item it is',
);
const withComment = documentItemHref(APP, 'd1', { itemId: 'REQ-3', commentId: 'c 1' });
assert(readItemAddress(withComment)?.commentId === 'c 1', 'and can carry a comment to show');
const inWorkspace = workspaceItemHref(APP, 'w 1', 'PLAT-12');
assert(
  same(readItemAddress(inWorkspace), { itemId: 'PLAT-12', commentId: null, workspaceId: 'w 1' }),
  'an item of a workspace has one too',
);
assert(!inWorkspace.includes('doc='), 'which names no document: the reader has their own');

assert(
  documentItemHref(`${APP}?doc=other&item=X-1&comment=c#session=secret&key=k`, 'd1', {
    itemId: 'REQ-3',
    commentId: null,
  }) === inDocument,
  'nothing else in the address bar goes into a link, a session key above all',
);
assert(
  documentItemHref('https://app.example/notes', 'd1', { itemId: 'REQ-3', commentId: null }) ===
    inDocument,
  'a folder without its slash is given it',
);
assert(
  workspaceItemHref('https://app.example/index.html', 'w', 'A-1').startsWith(
    'https://app.example/index.html?',
  ) && workspaceItemHref('https://app.example', 'w', 'A-1').startsWith('https://app.example/?'),
  'a page is not',
);

assert(
  withoutItemAddress(`${APP}?doc=d1&workspace=w&item=REQ-3&comment=c#x`) === `${APP}?doc=d1#x`,
  'once shown, the item is taken out of the address and the rest is left',
);
assert(withoutItemAddress(`${APP}?a=%20`) === `${APP}?a=%20`, 'an address with none is untouched');
for (const none of [
  'not an address',
  APP,
  `${APP}?item=`,
  `${APP}?comment=c`,
  `${APP}?workspace=w`,
])
  assert(readItemAddress(none) === null, `points at no item: ${none}`);
assert(
  readItemAddress(`${APP}?item=${'x'.repeat(500)}`) === null,
  'nor does something far too long to be an id',
);

const items = [
  { id: 'WORK-1', formerIds: ['TICKET-2', 'TICKET-3'] },
  { id: 'TICKET-3' },
  { id: 'REQ-1' },
];
assert(findAddressedItem(items, 'REQ-1')?.id === 'REQ-1', 'an item is found by its id');
assert(
  findAddressedItem(items, 'TICKET-2')?.id === 'WORK-1',
  'and by the id it had before it moved to the workspace',
);
assert(
  findAddressedItem(items, 'TICKET-3')?.id === 'TICKET-3',
  'but an item that has the id now comes first',
);
assert(findAddressedItem(items, 'REQ-9') === null, 'one that is not there is not found');

if (failures > 0) console.error(`${failures} failure(s)`);
