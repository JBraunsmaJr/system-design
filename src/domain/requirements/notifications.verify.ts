/**
 * Notifications, as the store sends them.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/requirements/notifications.verify.ts
 */
import { describeUnread, notificationHref, parseNotifications } from './notifications.ts';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`ok: ${message}`);
  else {
    failures++;
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1; // run-tests.ts reads the exit status
    console.error(`FAIL: ${message}`);
  }
}

const mention = {
  id: 'n1',
  kind: 'mention',
  docId: 'd1',
  docTitle: 'Checkout',
  workspaceId: 'w1',
  workspaceName: 'Platform',
  itemId: 'REQ-3',
  commentId: 'c1',
  threadId: 'c1',
  from: { id: 'u-dee', name: 'Dee Okafor' },
  excerpt: '@Ed see this',
  createdAt: '2026-01-05T10:00:00.000Z',
  read: false,
};
const assigned = {
  id: 'w1',
  kind: 'assigned',
  workspaceId: 'w1',
  workspaceName: 'Platform',
  itemId: 'PLAT-2',
  from: { id: 'u-dee', name: null },
  excerpt: 'Cart API',
  createdAt: '2026-01-05T10:00:00.000Z',
  read: true,
};
const token = {
  id: 't1',
  kind: 'gitlab-token',
  workspaceId: 'w1',
  workspaceName: 'Platform',
  expiresAt: '2026-02-01',
  createdAt: '2026-01-20T10:00:00.000Z',
  read: false,
};
const list = parseNotifications([
  mention,
  mention,
  assigned,
  { ...assigned, id: 'w2', kind: 'unblocked' },
  { ...assigned, id: 'g1', kind: 'pipeline-failed' },
  { ...assigned, id: 'g2', kind: 'changes-requested' },
  { ...assigned, id: 'g3', kind: 'ready-to-merge' },
  { ...mention, id: 'n3', kind: 'something-else' },
  { ...mention, id: 'n4', commentId: '' },
  { ...assigned, id: 'w3', workspaceId: undefined },
  { ...assigned, id: 'w4', createdAt: 'soon' },
  { ...mention, id: 'n5', docId: undefined, docTitle: undefined },
  { ...token, id: 't1' },
  { ...token, id: 't2', expiresAt: 'soon' },
  'nonsense',
]);
assert(
  list.map((n) => n.id).join() === 'n1,w1,w2,g1,g2,g3,n5,t1',
  'they are checked, each once, and a kind this editor does not know is left out',
);
const [first, second, , , , , inView, runsOut] = list;
assert(
  first.kind === 'mention' &&
    first.docId !== null &&
    first.fromName === 'Dee Okafor' &&
    first.docTitle === 'Checkout' &&
    !first.read,
  'one says who, where and whether it was read',
);
assert(
  second.kind === 'assigned' && second.fromName === 'Someone' && second.read,
  'someone with no name is "Someone"',
);
assert(parseNotifications(null).length === 0, 'nothing is no notifications');
assert(
  first.kind !== 'gitlab-token' &&
    second.kind !== 'gitlab-token' &&
    notificationHref('https://n.example/app/?doc=x#y', first) ===
      'https://n.example/app/?doc=d1&item=REQ-3&comment=c1' &&
    notificationHref('https://n.example/app/', second) ===
      'https://n.example/app/?workspace=w1&item=PLAT-2',
  "a mention leads to its comment, and news of a ticket to the workspace's view",
);
assert(
  inView.kind === 'mention' &&
    inView.docId === null &&
    notificationHref('https://n.example/app/', inView) ===
      'https://n.example/app/?workspace=w1&item=REQ-3',
  "one from the workspace's own view, with no document, leads there",
);
assert(
  runsOut.kind === 'gitlab-token' && runsOut.expiresAt === '2026-02-01',
  'a token running out is about a workspace, and no item',
);
assert(
  describeUnread(0) === 'Notifications' &&
    describeUnread(1) === '1 unread notification' &&
    describeUnread(4) === '4 unread notifications',
  'the bell says how many are unread',
);

if (failures > 0) console.error(`${failures} failure(s)`);
