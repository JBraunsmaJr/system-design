/**
 * What the board says about its cards' merge requests, and a scrum
 * presenter's position.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/timeline/boardMergeRequests.verify.ts
 */
import type { MergeRequestAnswer, MergeRequestStatus } from '../requirements/mergeRequests.ts';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes.ts';
import { DEFAULT_WORKFLOW } from '../requirements/workflow.ts';
import { boardMergeRequestItems, mergeRequestBadge } from './boardMergeRequests.ts';
import { parseScrumPosition, sameScrumPosition } from './scrumLive.ts';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`ok: ${message}`);
  else {
    failures++;
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1; // run-tests.ts reads the exit status
    console.error(`FAIL: ${message}`);
  }
}

const url = (n: number) => `https://gitlab.example/a/b/-/merge_requests/${n}`;
const links = (...ns: number[]) => ns.map((n) => ({ id: `l-${n}`, url: url(n) }));
const calm: MergeRequestStatus = {
  state: 'opened',
  draft: false,
  pipeline: 'passed',
  conflicts: false,
  unresolvedThreads: 0,
  changesRequestedBy: [],
  approvalsLeft: 0,
  mergeable: true,
};
const answers = new Map<string, MergeRequestAnswer>(
  (
    [
      [1, { ...calm, unresolvedThreads: 2 }],
      [2, { ...calm, pipeline: 'failed' }],
      [3, calm],
      [4, { ...calm, state: 'merged' }],
      [5, { ...calm, draft: true }],
    ] as [number, MergeRequestStatus][]
  ).map(([n, status]) => [url(n), { url: url(n), status }]),
);
answers.set(url(6), { url: url(6), status: null, problem: 'unreachable' });
const badge = (...ns: number[]) => mergeRequestBadge({ links: links(...ns) }, answers);

const both = badge(1, 2)!;
assert(
  both.tone === 'stop' && both.label === 'Pipeline failed' && both.more === 1,
  'a card says the worst of its merge requests, and how many more there are',
);
const lines = both.detail.split('\n');
assert(
  lines.length === 2 &&
    /2 unresolved threads$/.test(lines[0]) &&
    /Pipeline failed$/.test(lines[1]) &&
    lines[0].split(':')[0] !== lines[1].split(':')[0],
  'pointed at, it says which merge request each is about',
);
assert(
  badge(3)?.label === 'Ready to merge' && badge(3)?.tone === 'ready',
  'ready to merge is said',
);
assert(badge(3, 5) === null, 'not while another of them is a draft');
assert(badge(4)?.label === 'Merged', 'as is one that is merged under an open ticket');
assert(badge(4, 3)?.label === 'Ready to merge', 'but not while another is still open');
assert(badge(5) === null && badge(6) === null && badge(9) === null, 'and nothing else is');

const item = (id: string, extra: Partial<RequirementItem>): RequirementItem =>
  ({ id, typeId: 'ticket', title: id, status: 'in-progress', ...extra }) as RequirementItem;
const asked = boardMergeRequestItems(
  {
    items: [
      item('NOW', { sprintId: 's2', links: links(1) }),
      item('BEFORE', { sprintId: 's1', links: links(1) }),
      item('LATER', { sprintId: 's3', links: links(1) }),
      item('BACKLOG', { links: links(1) }),
      item('DONE', { sprintId: 's2', status: 'done', links: links(1) }),
      item('NONE', { sprintId: 's2' }),
      item('DOC', { sprintId: 's2', links: [{ id: 'l', url: 'https://example.com/design' }] }),
    ],
  } as unknown as RequirementsDocument,
  [
    {
      id: 'pi',
      name: 'PI',
      startDate: '2027-01-04',
      sprints: ['s1', 's2', 's3'].map((id) => ({ id, name: id, durationDays: 14 })),
    },
  ],
  DEFAULT_WORKFLOW,
  '2027-01-20',
);
assert(
  asked.map(({ id }) => id).join() === 'NOW,BEFORE',
  `GitLab is asked about open tickets with one, in sprints that have started (${asked.map(({ id }) => id).join()})`,
);

const position = { at: 'm-1', mode: 'stuck', itemId: 'PLAT-1' };
assert(
  sameScrumPosition(parseScrumPosition({ ...position, more: 1 })!, position as never),
  'a presenter\u2019s position is read',
);
assert(
  parseScrumPosition({ ...position, itemId: 4 })?.itemId === null &&
    [null, 'x', { ...position, at: '' }, { ...position, mode: 'x' }].every(
      (bad) => parseScrumPosition(bad) === null,
    ),
  'and one that is not one is not used',
);

if (failures > 0) console.error(`${failures} failure(s)`);
