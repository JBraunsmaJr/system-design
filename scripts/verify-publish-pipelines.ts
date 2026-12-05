/**
 * Every service image is published, and checked before it is (WS8-R9).
 *
 * Three services, three images: the editor, the relay, the workspace store.
 * The store's had no publish pipeline at all, so anyone deploying
 * workspaces had to build it themselves without being told. And a
 * successful build has twice not meant a working image - the store once
 * died on first run for want of a file, and the relay once ran a different
 * server from the one the tests exercise. So each image must be built
 * from the right place, wait for the tests, and be started before it is
 * pushed.
 *
 * The three are built by one workflow, build-images.yml, which the release
 * and rebuild workflows call after running the suite (test.yml) once.
 * scripts/verify-changelog.ts checks the order those two publish in.
 */
import { readFileSync, readdirSync } from 'fs';

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

const workflows = readdirSync('.github/workflows')
  .filter((name) => name.endsWith('.yml'))
  .map((name) => ({ name, text: readFileSync(`.github/workflows/${name}`, 'utf8') }));

const publishing = (dockerfile: string) =>
  workflows.find(
    (workflow) =>
      workflow.text.includes(`dockerfile: ${dockerfile}`) && /push: true/.test(workflow.text),
  );
/** The workflows that call the given one. */
const callers = (name: string) =>
  workflows.filter((workflow) => workflow.text.includes(`uses: ./.github/workflows/${name}`));
const tests = workflows.find((workflow) => workflow.name === 'test.yml');

for (const [service, dockerfile, suffix, healthPath] of [
  ['store', 'docker/store/Dockerfile', '-store', '/v1/health'],
  ['relay', 'docker/signaling/Dockerfile', '-relay', '/health'],
] as const) {
  console.log(`=== The ${service} ===`);
  const workflow = publishing(dockerfile);
  check(!!workflow, `a workflow publishes ${dockerfile} (${workflow?.name ?? 'none'})`);
  if (!workflow) continue;
  check(
    /context: \.\s*$/m.test(workflow.text),
    'built from the repository root, which its Dockerfile needs',
  );
  check(workflow.text.includes(suffix), `under a name that says which service it is (…${suffix})`);
  const calledBy = callers(workflow.name);
  check(
    !/^ {2}(push|release|workflow_dispatch):/m.test(workflow.text) && calledBy.length > 0,
    'only when called, never on its own',
  );
  check(
    calledBy.every(
      (caller) =>
        caller.text.includes('uses: ./.github/workflows/test.yml') &&
        /^ {2}images:\n(?: {4}.*\n)*? {4}needs: \[?[^\]\n]*\bchecks\b/m.test(caller.text),
    ),
    `and its callers run the tests first (${calledBy.map((caller) => caller.name).join(', ')})`,
  );
  check(
    workflow.text.includes('load: true') && workflow.text.includes(healthPath),
    `and only after the built image has started and served ${healthPath}`,
  );
}

console.log('\n=== The store is tested against its real database first ===');
{
  const workflow = tests;
  check(!!workflow && /postgres:16/.test(workflow.text), 'the tests run PostgreSQL');
  for (const suite of [
    'verify-store-contract',
    'verify-store-http',
    'verify-sessions',
    'verify-store-startup',
  ]) {
    check(!!workflow?.text.includes(suite), `including ${suite}`);
  }
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nAll publish pipeline checks passed.');
