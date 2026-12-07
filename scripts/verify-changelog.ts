/**
 * CHANGELOG.md drives the version, and releases are cut from it.
 *
 * Developers mark Unreleased items [MAJOR], [MINOR] or [PATCH]; the release
 * workflow bumps by the highest marker, turns the section into the release
 * notes, and opens a new one. These checks cover the rules that decide the
 * version, and keep the real changelog, the package versions and the
 * release workflow in a state the next release can run from.
 */
import { readdirSync, readFileSync } from 'fs';
import {
  bumpVersion,
  cutRelease,
  highestBump,
  latestReleasedVersion,
  openUnreleased,
  setPackageVersion,
  stripMarkers,
  unreleasedBody,
  VERSIONED_FILES,
} from './lib/changelog';

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

function throws(fn: () => unknown, pattern: RegExp): boolean {
  try {
    fn();
    return false;
  } catch (error) {
    return pattern.test((error as Error).message);
  }
}

console.log('=== Bumping the version ===');
check(bumpVersion('0.97.3', 'patch') === '0.97.4', 'a patch bump moves only the patch');
check(bumpVersion('0.97.3', 'minor') === '0.98.0', 'a minor bump resets the patch');
check(bumpVersion('0.97.3', 'major') === '1.0.0', 'a major bump resets minor and patch');
check(bumpVersion('1.9.9', 'minor') === '1.10.0', 'parts are numbers, not digits');
check(
  throws(() => bumpVersion('0.97', 'patch'), /not a MAJOR\.MINOR\.PATCH/),
  'a malformed version is refused',
);

console.log('=== Reading the markers ===');
check(
  highestBump(['- [PATCH] a', '- [MINOR] b', '- [PATCH] c']) === 'minor',
  'the highest marker wins',
);
check(highestBump(['- [MINOR] a', '* [MAJOR] b']) === 'major', 'any list bullet carries a marker');
check(highestBump(['- plain item', '- another']) === null, 'items without markers ask for no bump');
check(
  highestBump(['- mentions [MAJOR] mid-line']) === null,
  'a marker counts only at the start of an item',
);
check(highestBump(['- [major] lower case']) === null, 'markers are upper case');
check(
  stripMarkers(['- [MINOR] Sprint markers', '  - [PATCH] nested', '- plain']).join('|') ===
    '- Sprint markers|  - nested|- plain',
  'stripping removes the marker and keeps the bullet and indentation',
);

console.log('=== Markers without subheadings or bullets ===');
check(
  highestBump(['[PATCH] Tweak to release pipeline']) === 'patch',
  'a plain line can carry a marker',
);
check(
  highestBump(['[PATCH] a', '', '### Other', '', '- [MINOR] b']) === 'minor',
  'plain lines, list items and subheadings are weighed together',
);
check(highestBump(['Something [PATCH] mid-line']) === null, 'a plain line needs the marker first');
check(
  stripMarkers(['[PATCH] Tweak to release pipeline', '[MINOR]', '- [PATCH]']).join('|') ===
    'Tweak to release pipeline',
  'stripping a plain line keeps its text and drops lines left empty',
);
const plainRelease = cutRelease(
  '# Changelog\n\n## [Unreleased]\n\n[PATCH] Tweak to release pipeline\n\n## [0.98.0] - 2026-10-12\n\n- x\n',
  '0.98.0',
  '2026-10-20',
);
check(
  plainRelease.version === '0.98.1' && plainRelease.notes === 'Tweak to release pipeline\n',
  'a section with only a plain marked line releases',
);
check(
  throws(
    () =>
      cutRelease(
        '# Changelog\n\n## [Unreleased]\n\n### Fixes\n\n- Tweak\n\nNotes\n\n## [0.98.0] - x\n',
        '0.98.0',
        'd',
      ),
    /no line .* is marked/,
  ),
  'no marker in the section, its subheadings or its items is refused',
);

console.log('=== Markers on subheadings ===');
const grouped = [
  '### [MAJOR]',
  '',
  '- Drop the v1 store API',
  '',
  '### [PATCH] Fixes',
  '',
  '- Fix PDF font fallback',
  '',
  '### Notes',
  '',
  '- Docs tidy-up',
];
check(highestBump(grouped) === 'major', 'a marker on a subheading counts');
check(
  highestBump(['#### [MINOR] Deeper']) === 'minor',
  'any subheading level from ### down counts',
);
check(
  highestBump(['# [MAJOR] Title', '## [MAJOR] x']) === null,
  'top-level and ## headings do not',
);
check(highestBump(['### Breaking [MAJOR]']) === null, 'the marker must start the heading text');
check(
  stripMarkers(grouped).join('|') ===
    '### Major||- Drop the v1 store API||### Fixes||- Fix PDF font fallback||### Notes||- Docs tidy-up',
  'stripping keeps a heading title, and names a heading that was only a marker',
);
const groupedRelease = cutRelease(
  `# Changelog\n\n## [Unreleased]\n\n${grouped.join('\n')}\n\n## [0.97.0] - 2026-10-12\n\n- Baseline.\n`,
  '0.97.0',
  '2026-10-20',
);
check(groupedRelease.version === '1.0.0', 'a release can be driven by a subheading marker alone');
check(
  groupedRelease.changelog.includes('## [1.0.0] - 2026-10-20\n\n### Major\n') &&
    groupedRelease.changelog.includes('### Notes\n\n- Docs tidy-up\n\n## [0.97.0]'),
  'subheadings stay inside the released section',
);

console.log('=== Cutting a release ===');
const sample = `# Changelog

Intro text.

## [Unreleased]

- [PATCH] Fix PDF font fallback
- [MINOR] Timeline supports sprint markers
- Docs tidy-up

## [0.97.0] - 2026-10-12

- Baseline.
`;
const release = cutRelease(sample, '0.97.0', '2026-10-20');
check(
  release.version === '0.98.0' && release.bump === 'minor',
  'the highest marker sets the version',
);
check(
  release.notes === '- Fix PDF font fallback\n- Timeline supports sprint markers\n- Docs tidy-up\n',
  'the notes are the Unreleased items, markers stripped, unmarked items kept',
);
check(!release.changelog.includes('[Unreleased]'), 'the Unreleased section becomes the release');
check(
  release.changelog.includes(
    '## [0.98.0] - 2026-10-20\n\n- Fix PDF font fallback\n- Timeline supports sprint markers\n- Docs tidy-up\n\n## [0.97.0] - 2026-10-12',
  ),
  'the release is headed with its version and date, above the previous one',
);
check(
  release.changelog.startsWith('# Changelog\n\nIntro text.\n\n'),
  'text above the section is untouched',
);
check(
  latestReleasedVersion(release.changelog) === '0.98.0',
  'the new release reads back as the latest',
);

check(
  throws(
    () => cutRelease(sample.replace(/\[(PATCH|MINOR)\] /g, ''), '0.97.0', '2026-10-20'),
    /no line .* is marked/,
  ),
  'a section with items but no marker is refused',
);
check(
  throws(
    () => cutRelease('# Changelog\n\n## [Unreleased]\n\n## [0.97.0] - x\n', '0.97.0', 'd'),
    /no line/,
  ),
  'an empty section is refused',
);
check(
  throws(() => cutRelease('# Changelog\n', '0.97.0', 'd'), /has no/),
  'a missing section is refused',
);
check(
  throws(() => cutRelease(`${sample}\n## [Unreleased]\n`, '0.97.0', 'd'), /expected one/),
  'two Unreleased sections are refused',
);

console.log('=== Opening the next Unreleased section ===');
const reopened = openUnreleased(release.changelog);
check(
  reopened.includes('Intro text.\n\n## [Unreleased]\n\n## [0.98.0] - 2026-10-20'),
  'a new, empty section goes above the latest release',
);
check(openUnreleased(reopened) === reopened, 'opening it again changes nothing');
check(unreleasedBody(reopened).length === 0, 'the new section is empty');

console.log('=== Setting package versions ===');
const pkg =
  '{\n  "name": "x",\n  "version": "0.97.0",\n  "dependencies": {\n    "y": "^1.0.0"\n  }\n}\n';
check(
  setPackageVersion(pkg, '0.98.0') === pkg.replace('0.97.0', '0.98.0'),
  'package.json changes only on its version line',
);
const lock =
  '{\n  "name": "x",\n  "version": "0.97.0",\n  "lockfileVersion": 3,\n  "packages": {\n    "": {\n' +
  '      "name": "x",\n      "version": "0.97.0",\n      "dependencies": {\n        "y": "^1.0.0"\n      }\n' +
  '    },\n    "node_modules/y": {\n      "version": "1.2.3"\n    }\n  }\n}\n';
const lockNext = setPackageVersion(lock, '0.98.0');
check(
  lockNext === lock.replace(/0\.97\.0/g, '0.98.0'),
  'a lockfile changes at the top and under packages[""], not its dependencies',
);

console.log('=== The repository as it stands ===');
const changelog = readFileSync('CHANGELOG.md', 'utf8');
const rootVersion = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string })
  .version;
// The release commit - the one the tag points at - has no [Unreleased]
// section: the workflow adds the next one in a separate commit after the
// release is published. So the section is optional, but there is never
// more than one, and when present it comes first.
const unreleasedCount = changelog
  .split('\n')
  .filter((line) => line.trim() === '## [Unreleased]').length;
check(
  unreleasedCount <= 1,
  `CHANGELOG.md has at most one [Unreleased] section (${unreleasedCount})`,
);
let body: string[] = [];
if (unreleasedCount === 1) {
  body = unreleasedBody(changelog);
  check(
    // \r?\n: a checkout on Windows may have CRLF line endings.
    changelog.split(/\r?\n/).find((line) => line.startsWith('## ')) === '## [Unreleased]',
    '[Unreleased] is the first section',
  );
}
check(
  latestReleasedVersion(changelog) === rootVersion,
  `the latest release in CHANGELOG.md matches package.json (${latestReleasedVersion(changelog)} vs ${rootVersion})`,
);
const unmarked =
  body.filter((line) => /^\s*[-*+]\s/.test(line)).length > 0 && highestBump(body) === null;
if (unmarked)
  console.log('  note: [Unreleased] has items but no marker yet; a release would be refused');
for (const file of VERSIONED_FILES) {
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
    version?: string;
    packages?: Record<string, { version?: string }>;
  };
  const versions = [parsed.version, ...(parsed.packages ? [parsed.packages['']?.version] : [])];
  check(
    versions.every((v) => v === rootVersion),
    `${file} is at ${rootVersion}`,
  );
}

console.log('=== Nothing is published before everything has passed ===');
const workflowDir = '.github/workflows';
const workflowNames = readdirSync(workflowDir).filter((n) => /\.ya?ml$/.test(n));
const workflow = (name: string) => readFileSync(`${workflowDir}/${name}`, 'utf8');
const releaseWorkflow = workflow('release.yml');
/** A job's block in a workflow: from its key to the next job's. */
const jobOf = (text: string, job: string) =>
  new RegExp(`^ {2}${job}:\\n((?: {4}.*\\n|\\s*\\n)*)`, 'm').exec(text)?.[1] ?? '';
/** The jobs a job waits for. */
const needsOf = (text: string, job: string) =>
  (/^ {4}needs: \[?([^\]\n]+)\]?/m.exec(jobOf(text, job))?.[1] ?? '')
    .split(/[,\s]+/)
    .filter(Boolean);

// A workflow that published on its own `release` event would run outside
// the release's checks, and could publish one piece while another failed.
for (const name of workflowNames) {
  const triggers = /^on:\s*\n((?:[ \t]+.*\n|\s*\n)*)/m.exec(workflow(name))?.[1] ?? '';
  check(!/^ {2}release:/m.test(triggers), `${name} does not run on a release event`);
}
// The suite runs once, and the builds wait for it.
for (const caller of ['release.yml', 'rebuild-images.yml']) {
  const text = workflow(caller);
  check(
    (text.match(/uses: \.\/\.github\/workflows\/test\.yml/g) ?? []).length === 1 &&
      !/npm (run )?tests?\b/.test(text),
    `${caller} runs the suite once, through test.yml`,
  );
  check(
    needsOf(text, 'images').includes('checks'),
    `${caller} builds images only after the checks`,
  );
  for (const used of text.matchAll(/uses: \.\/\.github\/workflows\/(\S+)/g)) {
    check(
      workflowNames.includes(used[1]) && /^ {2}workflow_call:/m.test(workflow(used[1])),
      `${used[1]}, used by ${caller}, exists and can be called`,
    );
  }
}
check(
  ['images', 'site'].every((job) => needsOf(releaseWorkflow, 'publish').includes(job)),
  'release.yml publishes only after every image and the site have been built',
);
check(
  needsOf(releaseWorkflow, 'site').includes('checks') &&
    needsOf(releaseWorkflow, 'images').includes('perf'),
  'release.yml builds only after the checks and the performance gate',
);
// main and the tag move in the publish job and nowhere else.
check(
  !/refs\/heads\/main|refs\/tags\//.test(
    releaseWorkflow.replace(jobOf(releaseWorkflow, 'publish'), '').replace(/git ls-remote.*/g, ''),
  ) &&
    /git push --atomic origin "\$SHA:refs\/heads\/main" "refs\/tags\/\$TAG"/.test(releaseWorkflow),
  'release.yml puts the release on main and tags it in one push, in the publish job only',
);
for (const file of ['CHANGELOG.md', ...VERSIONED_FILES]) {
  check(releaseWorkflow.includes(` ${file}`), `release.yml commits ${file}`);
}

// Images are pushed in one place, under a candidate tag; the tags people
// pull are set for all three at once by the promote script.
const promote = readFileSync('.github/scripts/promote-images.sh', 'utf8');
for (const name of workflowNames) {
  if (!/push: true/.test(workflow(name))) continue;
  check(name === 'build-images.yml', `${name} is the only workflow that pushes an image`);
}
const buildImages = workflow('build-images.yml');
check(
  /:candidate-\$\{\{ github\.run_id \}\}/.test(buildImages) &&
    !/:latest\b/.test(buildImages.replace(/image-under-test:latest/g, '')),
  'build-images.yml pushes candidates only, never a tag people pull',
);
const matrixSuffixes = [...buildImages.matchAll(/^ {12}suffix: '(.*)'$/gm)].map((m) => m[1]);
const promoteSuffixes = [.../^suffixes=\((.*)\)$/m.exec(promote)![1].matchAll(/'([^']*)'/g)].map(
  (m) => m[1],
);
check(
  matrixSuffixes.length === 3 && matrixSuffixes.join('|') === promoteSuffixes.join('|'),
  `the promote script tags the images build-images.yml builds (${matrixSuffixes.join(', ')})`,
);
// Release images carry the release tag (v1.2.3) as well as the date and
// `latest`, so a deployment can pin to a version.
check(
  /promote-images\.sh "candidate-\$GITHUB_RUN_ID" "\$TAG" "\$\(date -u \+'%Y-%m-%d'\)" latest/.test(
    releaseWorkflow,
  ),
  'release.yml tags the images with the release tag, the date and latest',
);

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nAll changelog checks passed.');
