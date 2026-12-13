/**
 * Checks for mentioning people in comments. Run with:
 *
 *   npx tsx src/domain/requirements/mentions.verify.ts
 */
import { parseItemComment } from './comments.ts';
import {
  describeUnread,
  matchMentions,
  MAX_MENTIONS,
  mentionQueryAt,
  mentionSegments,
  mentionsIn,
  parseMentionNotifications,
  parseMentions,
  takeCommentTarget,
  withCommentTarget,
  withMentionInserted,
} from './mentions.ts';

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

const ed = { id: 'u-ed', name: 'Ed' };
const edNg = { id: 'u-edng', name: 'Ed Ng' };
const dee = { id: 'u-dee', name: 'Dee Okafor' };
const people = [dee, ed, edNg];

console.log('=== Typing one ===');
assert(mentionQueryAt('@', 1)?.query === '', 'an "@" starts a mention');
assert(
  mentionQueryAt('Ask @de', 7)?.start === 4 && mentionQueryAt('Ask @de', 7)?.query === 'de',
  'what follows it is who is meant',
);
assert(mentionQueryAt('Ask @Dee Ok', 11)?.query === 'Dee Ok', 'a name can have a space in it');
assert(mentionQueryAt('mail dee@example.com', 20) === null, 'an email address is not a mention');
assert(mentionQueryAt('@Dee\nnext', 9) === null, 'nor is an "@" on an earlier line');
assert(mentionQueryAt('no at sign', 5) === null, 'nor text without one');
assert(mentionQueryAt('(@e', 3)?.query === 'e', 'one can open a bracket');
assert(
  matchMentions(people, 'e')
    .map((p) => p.name)
    .join() === 'Ed,Ed Ng',
  'the people whose name starts with what was typed',
);
assert(
  matchMentions(people, 'ok')
    .map((p) => p.name)
    .join() === 'Dee Okafor',
  'or who have a word that does',
);
assert(matchMentions(people, '').length === 3, 'everyone, before anything is typed');
assert(matchMentions(people, 'Dee is right').length === 0, 'nobody once the typing has moved on');
{
  const next = withMentionInserted('Ask @de about it', { start: 4, caret: 7 }, dee);
  assert(
    next.text === 'Ask @Dee Okafor about it' && next.caret === 16,
    'choosing someone puts their name in, with the caret after it',
  );
}

console.log('\n=== In a comment ===');
assert(
  JSON.stringify(mentionSegments('Hi @Ed Ng and @Ed.', [ed, edNg])) ===
    JSON.stringify([
      { text: 'Hi ' },
      { text: '@Ed Ng', mention: edNg },
      { text: ' and ' },
      { text: '@Ed', mention: ed },
      { text: '.' },
    ]),
  'each name is found, the longer one first',
);
assert(
  mentionSegments('@Edward and me@Ed', [ed]).every((s) => !s.mention),
  'a name inside a longer word, or after one, is not a mention',
);
assert(mentionSegments('plain', undefined).length === 1, 'a comment with none is one piece');
assert(
  mentionsIn('Thanks @Dee Okafor', [ed, dee])
    .map((p) => p.id)
    .join() === 'u-dee',
  'someone chosen and then deleted from the text is not mentioned',
);
assert(
  parseMentions([ed, ed, { id: 'x' }, null, { id: 'u-dee', name: 'Dee Okafor' }])
    .map((p) => p.id)
    .join() === 'u-ed,u-dee',
  'mentions are checked: whole, and each person once',
);
assert(
  parseMentions(Array.from({ length: 30 }, (_, i) => ({ id: `u${i}`, name: `N${i}` }))).length ===
    MAX_MENTIONS,
  `and no more than ${MAX_MENTIONS}`,
);
{
  const raw = {
    id: 'c1',
    itemId: 'REQ-1',
    text: '@Ed see this',
    author: { id: 'u-dee', name: 'Dee Okafor' },
    createdAt: '2026-01-05T10:00:00.000Z',
    mentions: [ed],
  };
  assert(
    parseItemComment(raw)?.mentions?.[0].id === 'u-ed' &&
      parseItemComment({ ...raw, parentId: 't1' })?.mentions?.length === 1,
    'a comment or a reply keeps who it mentions',
  );
  assert(
    !('mentions' in parseItemComment({ ...raw, mentions: [] })!),
    'and one that mentions nobody has no list',
  );
}

console.log('\n=== Being told ===');
{
  const sent = {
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
  const list = parseMentionNotifications([
    sent,
    sent,
    { ...sent, id: 'n2', from: { id: 'x', name: null }, read: true },
    { ...sent, id: 'n3', kind: 'something-else' },
    { ...sent, id: 'n4', commentId: '' },
    'nonsense',
  ]);
  assert(list.map((n) => n.id).join() === 'n1,n2', 'notifications are checked, each once');
  assert(
    list[0].fromName === 'Dee Okafor' && list[0].docTitle === 'Checkout' && !list[0].read,
    'one says who, where and whether it was read',
  );
  const onPlan = parseMentionNotifications([
    { ...sent, id: 'p1', place: 'plan', docId: null, docTitle: 'Workspace plan', itemId: 'ENG-4' },
    { ...sent, id: 'p2', place: 'plan', docId: null, workspaceId: '' },
    { ...sent, id: 'p3', place: 'document' },
  ]);
  assert(
    onPlan.map((n) => n.id).join() === 'p1,p3' &&
      onPlan[0].planWorkspaceId === 'w1' &&
      onPlan[0].docId === '' &&
      onPlan[0].docTitle === 'Workspace plan' &&
      onPlan[1].planWorkspaceId === null &&
      onPlan[1].docId === 'd1' &&
      list[0].planWorkspaceId === null,
    "one about an item with no document leads to its workspace's plan",
  );
  assert(list[1].fromName === 'Someone' && list[1].read, 'someone with no name is "Someone"');
  assert(parseMentionNotifications(null).length === 0, 'nothing is no notifications');
}
assert(
  describeUnread(0) === 'Notifications' &&
    describeUnread(1) === '1 unread notification' &&
    describeUnread(4) === '4 unread notifications',
  'the bell says how many are unread',
);
{
  const href = withCommentTarget('https://app.example/?doc=d1#x', {
    itemId: 'REQ-3',
    commentId: 'c 1',
  });
  const taken = takeCommentTarget(href);
  assert(
    taken.target?.itemId === 'REQ-3' &&
      taken.target.commentId === 'c 1' &&
      taken.href === 'https://app.example/?doc=d1#x',
    'a comment to open travels in the address, and is taken out of it',
  );
  assert(
    takeCommentTarget('https://app.example/?doc=d1&item=REQ-3').target === null &&
      takeCommentTarget('not an address').target === null,
    'half of one, or no address, is none',
  );
}

if (failures > 0) console.error(`\n${failures} assertion(s) failed`);
else console.log('\nAll mention checks passed.');
