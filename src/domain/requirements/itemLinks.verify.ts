/**
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/requirements/itemLinks.verify.ts
 */
import * as Y from 'yjs';
import { createLocalRequirementsStore } from '../../collab/stores/requirementsStore';
import {
  createYjsRequirementsStore,
  seedYjsRequirementsDoc,
} from '../../collab/stores/yjsRequirementsStore';
import {
  cleanLinkUrl,
  describeLink,
  MAX_ITEM_LINKS,
  parseItemLinks,
  withLinkAdded,
  withLinkRemoved,
} from './itemLinks';
import { BUILT_IN_ITEM_TYPES } from './requirementsRegistry';
import { EMPTY_REQUIREMENTS_DOCUMENT } from './requirementsTypes';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`ok: ${message}`);
  } else {
    failures++;
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1; // run-tests.ts reads the exit status
    console.error(`FAIL: ${message}`);
  }
}

// === Addresses ===
assert(
  cleanLinkUrl(' https://github.com/acme/api/pull/7 ') === 'https://github.com/acme/api/pull/7',
  'an address is kept trimmed',
);
assert(
  cleanLinkUrl('github.com/acme/api/pull/7') === 'https://github.com/acme/api/pull/7',
  'one written without https:// is taken to mean it',
);
assert(
  cleanLinkUrl('javascript:alert(1)') === null &&
    cleanLinkUrl('file:///etc/passwd') === null &&
    cleanLinkUrl('data:text/html,x') === null,
  'only web addresses are links: nothing a browser would run or read from disk',
);
assert(
  cleanLinkUrl('') === null && cleanLinkUrl('not a link') === null && cleanLinkUrl('word') === null,
  'and words are not addresses',
);

// === What a link is called ===
const named = (url: string, title?: string) => {
  const { kind, label } = describeLink({ url, title });
  return `${kind}:${label}`;
};
assert(
  named('https://github.com/acme/api/pull/7') === 'pull-request:acme/api #7',
  'a GitHub pull request is named as GitHub names it',
);
assert(
  named('https://gitlab.example.com/platform/web/-/merge_requests/45/diffs') ===
    'pull-request:platform/web !45',
  'a GitLab merge request likewise, on any host and in any group',
);
assert(
  named('https://bitbucket.org/acme/api/pull-requests/3') === 'pull-request:acme/api #3' &&
    named('https://dev.azure.com/acme/shop/_git/api/pullrequest/12') === 'pull-request:api !12',
  'and Bitbucket and Azure DevOps',
);
assert(
  named('https://grafana.example.com/d/abc/orders') === 'link:grafana.example.com/d/abc/orders',
  'anything else is its host and path',
);
assert(
  named('https://github.com/acme/api/pull/7', 'Retry fix') === 'pull-request:Retry fix',
  'a title, when given, is what it is called',
);

// === The list ===
{
  let links = withLinkAdded(undefined, 'github.com/acme/api/pull/7');
  links = withLinkAdded(links, 'https://github.com/acme/api/pull/7');
  links = withLinkAdded(links, 'nonsense here');
  assert(links.length === 1, 'the same address twice, or no address at all, adds nothing');
  links = withLinkAdded(links, 'https://example.com/design', '  The design  ');
  assert(links[1].title === 'The design' && links[0].id !== links[1].id, 'a link may be named');
  assert(withLinkRemoved(links, links[0].id).length === 1, 'and removed');
  let many = links;
  for (let i = 0; i < MAX_ITEM_LINKS + 5; i++)
    many = withLinkAdded(many, `https://example.com/${i}`);
  assert(many.length === MAX_ITEM_LINKS, 'an item holds a bounded number');

  const parsed = parseItemLinks([
    { id: 'a', url: 'https://example.com/a' },
    { id: 'a', url: 'https://example.com/again' },
    { id: 'b', url: 'https://example.com/a' },
    { id: 'c', url: 'javascript:alert(1)' },
    { id: 'd', url: 'https://example.com/d', title: 7 },
    'text',
  ]);
  assert(
    parsed?.map((link) => link.id).join() === 'a,d' && !('title' in parsed![1]),
    'links from a file are validated: real addresses, once each',
  );
  assert(parseItemLinks([]) === undefined && parseItemLinks('x') === undefined, 'or none');
}

// === Kept with the item ===
{
  const base = { ...EMPTY_REQUIREMENTS_DOCUMENT, itemTypes: BUILT_IN_ITEM_TYPES };
  const local = createLocalRequirementsStore(base);
  const id = local.addItem('ticket');
  local.updateItem(id, { links: withLinkAdded(undefined, 'https://github.com/acme/api/pull/7') });
  const saved = local.getSnapshot();
  assert(saved.items[0].links?.length === 1, 'a ticket keeps its links');
  assert(
    saved.items[0].history!.every((entry) => entry.field === 'created'),
    'adding one is not a change of status, sprint or estimate',
  );

  const doc = new Y.Doc();
  seedYjsRequirementsDoc(doc, saved);
  const shared = createYjsRequirementsStore(doc);
  assert(
    shared.getSnapshot().items[0].links?.[0].url === 'https://github.com/acme/api/pull/7',
    'and so does a collaborative document opened from it',
  );
  shared.updateItem(id, { links: [] });
  assert(shared.getSnapshot().items[0].links === undefined, 'removing the last leaves none');
}

if (failures > 0) console.error(`${failures} failure(s)`);
