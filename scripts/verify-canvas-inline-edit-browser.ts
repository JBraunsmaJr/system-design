/**
 * Editing on the canvas with the Inspector closed, in a real browser:
 *
 *  - an edge that touches a node inside a boundary can still have its label
 *    dragged and be bent once it is selected (its click band used to cover
 *    both);
 *  - double-clicking an edge label, "Edit label" and F2 type the label where
 *    it sits;
 *  - "Rename" and F2 rename a node where it sits, as one undo step;
 *  - "Tags" tags every right-clicked node;
 *  - "Edit details" opens a closed Inspector on the target and closes it
 *    again when the canvas is pressed;
 *  - a sub-diagram hides the inputs and outputs nothing is wired to until
 *    asked for them.
 *
 * Each check reads back what was WRITTEN to the document
 * (window.__PERF__.getDiagram), not only what the canvas drew.
 *
 * Run with: npx tsx scripts/verify-canvas-inline-edit-browser.ts
 * CHROMIUM_PATH may point at a Chromium build other than Playwright's own.
 */
import { type Browser, chromium, type Page } from 'playwright';
import { mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { type DevServers, startDevServers } from './lib/devServers';

// The fixture, with the two nodes that overlap its connected ones removed
// and the connected ones spread out, so presses land where they are aimed.
const fixture = JSON.parse(readFileSync(resolve('fixtures/schema-0.8.json'), 'utf8'));
fixture.nodes = fixture.nodes.filter(
  (n: { id: string }) => !['n-boundary', 'n-note'].includes(n.id),
);
for (const n of fixture.nodes as { id: string; position: { x: number; y: number } }[]) {
  if (n.id === 'n-auth') n.position = { x: 420, y: 0 };
  if (n.id === 'n-db') n.position = { x: 900, y: 0 };
}
const FILE = join(mkdtempSync(join(tmpdir(), 'inline-edit-')), 'diagram.json');
writeFileSync(FILE, JSON.stringify(fixture));

let failures = 0;

function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

interface StoredNode {
  id: string;
  type?: string;
  parentId?: string;
  data: Record<string, unknown>;
}
interface StoredEdge {
  id: string;
  data?: Record<string, unknown>;
}

async function diagram(p: Page): Promise<{ nodes: StoredNode[]; edges: StoredEdge[] }> {
  return p.evaluate(() =>
    (
      window as unknown as {
        __PERF__: { getDiagram: () => { nodes: unknown[]; edges: unknown[] } };
      }
    ).__PERF__.getDiagram(),
  ) as Promise<{ nodes: StoredNode[]; edges: StoredEdge[] }>;
}
const nodeById = async (p: Page, id: string) => (await diagram(p)).nodes.find((n) => n.id === id);
const edgeById = async (p: Page, id: string) => (await diagram(p)).edges.find((e) => e.id === id);

async function select(p: Page, nodeIds: string[], edgeIds: string[] = []) {
  await p.evaluate(
    ([n, e]) => {
      const perf = (
        window as unknown as {
          __PERF__: {
            setSelectedNodes: (ids: string[]) => void;
            setSelectedEdges: (ids: string[]) => void;
          };
        }
      ).__PERF__;
      perf.setSelectedNodes(n);
      perf.setSelectedEdges(e);
    },
    [nodeIds, edgeIds] as const,
  );
  await p.waitForTimeout(150);
}

async function setPath(p: Page, path: string[]) {
  await p.evaluate(
    (next) =>
      (window as unknown as { __PERF__: { setPath: (path: string[]) => void } }).__PERF__.setPath(
        next,
      ),
    path,
  );
  await p.waitForTimeout(400);
}

/** A point a fraction of the way along an edge's drawn line, on screen. */
async function edgePoint(p: Page, id: string, t: number) {
  return p.evaluate(
    ([edgeId, at]) => {
      const path = document.querySelector<SVGPathElement>(
        `.react-flow__edge[data-id="${edgeId}"] path.typed-edge`,
      )!;
      const point = path.getPointAtLength(path.getTotalLength() * at);
      const m = path.getScreenCTM()!;
      return {
        x: m.a * point.x + m.c * point.y + m.e,
        y: m.b * point.x + m.d * point.y + m.f,
      };
    },
    [id, t] as const,
  );
}

async function center(p: Page, selector: string) {
  const box = await p.locator(selector).first().boundingBox();
  if (!box) throw new Error(`Nothing on screen matches ${selector}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function rightClickNode(p: Page, id: string) {
  await p.evaluate((nodeId) => {
    const el = document.querySelector(`.react-flow__node[data-id="${nodeId}"]`)!;
    const r = el.getBoundingClientRect();
    el.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: r.x + 8,
        clientY: r.y + 8,
      }),
    );
  }, id);
  await p.waitForSelector('.canvas-context-menu');
}

async function menuItems(p: Page): Promise<string[]> {
  return p.$$eval('.canvas-context-menu[role="menu"] button span', (els) =>
    els.map((e) => e.textContent?.trim() ?? ''),
  );
}

async function clickMenu(p: Page, label: string) {
  await p.click(`.canvas-context-menu button:has(span:text-is("${label}"))`);
  await p.waitForTimeout(150);
}

const EDITOR = 'input.inline-label-editor';

async function run() {
  let servers: DevServers | undefined;
  let browser: Browser | undefined;
  try {
    servers = await startDevServers({ vitePort: 5213, signalingPort: 14499, quiet: true });
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.CHROMIUM_PATH || undefined,
    });
    const p = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    p.on('pageerror', (e) => {
      failures++;
      console.error(`  FAIL: page threw: ${e.message}`);
    });

    await p.goto(servers.appUrl);
    await p.waitForSelector('.collab-panel__trigger');
    await p.setInputFiles('input[type="file"][accept^="application/json"]', FILE);
    await p.waitForSelector('.react-flow__node[data-id="n-gateway"]');
    await p.waitForTimeout(500);

    console.log('=== An edge inside a boundary, once selected ===');
    // Gateway and Auth go into one boundary, so e1 runs between two of its
    // children and is stacked at their level.
    await select(p, ['n-gateway', 'n-auth']);
    await p.keyboard.press('Control+g');
    await p.waitForTimeout(500);
    const groupId = (await diagram(p)).nodes.find((n) => n.type === 'group')?.id;
    check(Boolean(groupId), 'the two nodes were grouped into a boundary');
    check(
      (await nodeById(p, 'n-gateway'))?.parentId === groupId,
      'the gateway is inside the boundary',
    );
    await select(p, [], ['e1']);

    const label = await center(p, '.typed-edge__label:text-is("authenticates")');
    const hit = await p.evaluate(
      ([x, y]) => document.elementFromPoint(x, y)?.className?.toString() ?? '',
      [label.x, label.y] as const,
    );
    check(
      hit.includes('typed-edge__label'),
      `a press on the selected edge's label lands on the label (${hit.slice(0, 40)})`,
    );
    await p.mouse.move(label.x, label.y);
    await p.mouse.down();
    await p.mouse.move(label.x + 12, label.y + 36, { steps: 6 });
    await p.mouse.up();
    await p.waitForTimeout(300);
    check(
      typeof (await edgeById(p, 'e1'))?.data?.labelAnchorT === 'number',
      'dragging the label moves it',
    );
    check(
      (await p.locator('.react-flow__edge.selected[data-id="e1"]').count()) === 1,
      'the edge is still selected afterwards',
    );

    const dot = await center(p, '.typed-edge__insert-dot');
    await p.mouse.move(dot.x, dot.y);
    await p.mouse.down();
    await p.mouse.move(dot.x + 4, dot.y + 70, { steps: 6 });
    await p.mouse.up();
    await p.waitForTimeout(300);
    check(
      ((await edgeById(p, 'e1'))?.data?.waypoints as unknown[] | undefined)?.length === 1,
      'dragging the bend handle bends the edge',
    );

    console.log('=== Edge label: double-click, menu, F2 ===');
    const moved = await center(p, '.typed-edge__label:text-is("authenticates")');
    await p.mouse.dblclick(moved.x, moved.y);
    await p.waitForSelector(EDITOR);
    check(
      (await p.inputValue(EDITOR)) === 'authenticates',
      'double-clicking the label opens it for typing, with its text',
    );
    await p.fill(EDITOR, 'signs in');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(200);
    check((await edgeById(p, 'e1'))?.data?.label === 'signs in', 'Enter writes the new label');
    check((await p.locator(EDITOR).count()) === 0, 'and the field goes away');
    check(
      typeof (await edgeById(p, 'e1'))?.data?.labelAnchorT === 'number',
      'double-clicking no longer re-centers the label',
    );

    // The line is the bigger target, and the only one on an unlabeled edge.
    await select(p, []);
    const lineOfE1 = await edgePoint(p, 'e1', 0.12);
    await p.mouse.dblclick(lineOfE1.x, lineOfE1.y);
    await p.waitForTimeout(200);
    check(
      (await p.locator(EDITOR).count()) === 1 && (await p.inputValue(EDITOR)) === 'signs in',
      'double-clicking the line itself opens the label too',
    );
    await p.keyboard.press('Escape');
    await p.waitForTimeout(100);
    // Selected and bent, its handles are up: none may sit over the label.
    await select(p, [], ['e1']);
    const again = await center(p, '.typed-edge__label:text-is("signs in")');
    const onTop = await p.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.className ?? '',
      again,
    );
    check(
      String(onTop).includes('typed-edge__label'),
      `a selected edge's label is above its bend handles (${onTop})`,
    );
    await p.mouse.dblclick(again.x, again.y);
    await p.waitForTimeout(200);
    check(
      (await p.locator(EDITOR).count()) === 1,
      'double-clicking the label of a selected, bent edge opens it',
    );
    await p.keyboard.press('Escape');
    await select(p, []);

    const onLine = await edgePoint(p, 'e2', 0.25);
    await p.mouse.click(onLine.x, onLine.y, { button: 'right' });
    await p.waitForSelector('.canvas-context-menu');
    const edgeMenu = await menuItems(p);
    check(edgeMenu[0] === 'Edit label', `an edge's menu starts with Edit label (${edgeMenu[0]})`);
    check(
      !edgeMenu.includes('Reset label position'),
      'an edge whose label was never moved has nothing to reset',
    );
    await clickMenu(p, 'Edit label');
    await p.waitForSelector(EDITOR);
    await p.fill(EDITOR, 'stores');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(200);
    check((await edgeById(p, 'e2'))?.data?.label === 'persists', 'Escape leaves the label alone');

    await select(p, [], ['e2']);
    await p.keyboard.press('F2');
    await p.waitForSelector(EDITOR);
    await p.fill(EDITOR, 'stores');
    // Focus moving elsewhere keeps what was typed.
    await p.mouse.click(1250, 850);
    await p.waitForTimeout(200);
    check((await edgeById(p, 'e2'))?.data?.label === 'stores', 'F2 edits it, and blur keeps it');

    const onE1 = await edgePoint(p, 'e1', 0.1);
    await p.mouse.click(onE1.x, onE1.y, { button: 'right' });
    await p.waitForSelector('.canvas-context-menu');
    check(
      (await menuItems(p)).includes('Reset label position'),
      'a moved label can be reset from the menu',
    );
    await clickMenu(p, 'Reset label position');
    check(
      (await edgeById(p, 'e1'))?.data?.labelAnchorT === undefined,
      'Reset label position re-centers it',
    );

    console.log('=== Node: Rename and F2 ===');
    await rightClickNode(p, 'n-db');
    const nodeMenu = await menuItems(p);
    check(
      nodeMenu.slice(0, 3).join(', ') === 'Rename, Tags, Edit details',
      `a node's menu starts with Rename, Tags, Edit details (${nodeMenu.slice(0, 3).join(', ')})`,
    );
    await clickMenu(p, 'Rename');
    await p.waitForSelector(`.react-flow__node[data-id="n-db"] ${EDITOR}`);
    await p.fill(EDITOR, 'Orders DB');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(200);
    check((await nodeById(p, 'n-db'))?.data.label === 'Orders DB', 'Rename writes the new label');
    await p.keyboard.press('Control+z');
    await p.waitForTimeout(300);
    check(
      (await nodeById(p, 'n-db'))?.data.label === 'Primary Postgres',
      'and it is one undo step',
    );

    await select(p, ['n-db']);
    await p.keyboard.press('F2');
    await p.waitForSelector(`.react-flow__node[data-id="n-db"] ${EDITOR}`);
    await p.keyboard.type('Ledger');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(200);
    check((await nodeById(p, 'n-db'))?.data.label === 'Ledger', 'F2 renames the selected node');
    check(
      (await p.locator('.react-flow__node[data-id="n-db"]').count()) === 1 &&
        (await diagram(p)).nodes.some((n) => n.id === 'n-db'),
      'typing in the field does not reach the canvas shortcuts',
    );

    await rightClickNode(p, groupId!);
    await clickMenu(p, 'Rename');
    await p.waitForSelector(`.react-flow__node[data-id="${groupId}"] ${EDITOR}`);
    await p.fill(EDITOR, 'Edge tier');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(200);
    check((await nodeById(p, groupId!))?.data.label === 'Edge tier', 'a boundary renames too');

    console.log('=== Tags ===');
    await select(p, ['n-gateway', 'n-db']);
    await rightClickNode(p, 'n-db');
    check(!(await menuItems(p)).includes('Rename'), 'several nodes cannot be renamed at once');
    await p.hover('.canvas-context-menu button:has(span:text-is("Tags"))');
    await p.waitForSelector('.canvas-context-menu__tags .tag-editor__input');
    await p.fill('.canvas-context-menu__tags .tag-editor__input', 'tier:1');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(200);
    for (const id of ['n-gateway', 'n-db'])
      check(
        ((await nodeById(p, id))?.data.tags as string[]).includes('tier:1'),
        `${id} got the tag`,
      );
    await p.keyboard.press('Escape');
    await p.waitForTimeout(150);

    console.log('=== Edit details, with the Inspector closed ===');
    // The pointer was left on a node, whose hover card opens after a moment
    // and can cover the button. Moving off the node closes it.
    await p.mouse.move(1000, 850);
    await p.waitForSelector('.doc-popup', { state: 'detached' });
    await p.click('.app__sidebar-toggle--right');
    await p.waitForTimeout(200);
    check((await p.locator('.inspector').count()) === 0, 'the Inspector is closed');
    await select(p, []);
    await rightClickNode(p, 'n-db');
    await clickMenu(p, 'Edit details');
    await p.waitForSelector('.inspector');
    await p.waitForTimeout(200);
    check(
      (await p.textContent('.inspector__identity-name')) === 'Ledger',
      'Edit details opens it on the right-clicked node',
    );
    check(
      await p.evaluate(() => document.activeElement?.hasAttribute('data-inspector-focus') ?? false),
      'with the caret in the description',
    );
    await p.keyboard.type('Money in, money out.');
    await p.waitForTimeout(150);
    const description = String((await nodeById(p, 'n-db'))?.data.description ?? '');
    check(
      description.includes('Money in, money out.'),
      `typing there edits the node (${description})`,
    );
    await p.mouse.click(1000, 850);
    await p.waitForTimeout(300);
    check(
      (await p.locator('.inspector').count()) === 0,
      'pressing the canvas closes it again, as it was',
    );

    await rightClickNode(p, 'n-db');
    await clickMenu(p, 'Edit details');
    await p.waitForSelector('.inspector');
    await p.click('.app__sidebar-toggle--right');
    await p.mouse.click(1000, 850);
    await p.waitForTimeout(300);
    check(
      (await p.locator('.inspector').count()) === 1,
      'its toggle, pressed while it is up, keeps it open',
    );

    console.log('=== Unwired inputs and outputs ===');
    await setPath(p, ['n-auth']);
    check(
      (await p.locator('.react-flow__node-port').count()) === 0,
      'a sub-diagram hides the ports nothing is wired to',
    );
    const toggle = p.locator('.breadcrumb__ports');
    check(
      ((await toggle.textContent()) ?? '').includes('Show unwired (2)'),
      `and says how many there are (${await toggle.textContent()})`,
    );
    await toggle.click();
    await p.waitForTimeout(300);
    check(
      (await p.locator('.react-flow__node-port').count()) === 2,
      'Show unwired draws them, to be wired up',
    );
    check(
      await p.evaluate(
        () => localStorage.getItem('system-design-editor:canvas:unwired-ports') === 'shown',
      ),
      'and the choice is remembered',
    );
    await toggle.click();
    await p.waitForTimeout(300);
    check((await p.locator('.react-flow__node-port').count()) === 0, 'Hide unwired hides them');
    await setPath(p, []);
    check(
      (await p.locator('.breadcrumb__ports').count()) === 0,
      'the top level, which has no ports, has no toggle',
    );
  } finally {
    await browser?.close();
    servers?.stop();
  }

  if (failures > 0) {
    console.error(`\n${failures} check(s) failed.`);
    process.exit(1);
  }
  console.log('\nAll canvas inline editing checks passed.');
  process.exit(0);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
