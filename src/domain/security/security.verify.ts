/**
 * Vulnerability scans: reading Trivy's reports, telling which service one is
 * of, where a release stands, and the tickets made from what was found.
 *
 *   node node_modules/tsx/dist/cli.mjs --tsconfig tsconfig.app.json src/domain/security/security.verify.ts
 */
import * as Y from 'yjs';
import {
  createYjsSecurityStore,
  packFindings,
  unpackFindings,
} from '../../collab/stores/yjsSecurityStore.ts';
import { undoableStore, undoControllerFor } from '../../collab/stores/undoManager.ts';
import {
  BUILT_IN_ITEM_TYPES,
  isSecurityType,
  SECURITY_ITEM_TYPE,
  securityTypeToAdd,
} from '../requirements/requirementsRegistry.ts';
import {
  EMPTY_REQUIREMENTS_DOCUMENT,
  type RequirementItem,
  type RequirementsDocument,
} from '../requirements/requirementsTypes.ts';
import { DEFAULT_WORKFLOW } from '../requirements/workflow.ts';
import { workspaceCopyOf } from '../requirements/workspaceItems.ts';
import { releaseSecurityOf, shippingConcerns, totalOf } from './releaseSecurity.ts';
import { aliasOf, splitArtifact, suggestServiceName } from './scanMatching.ts';
import {
  exposureOf,
  fixedVersions,
  noFixAdvice,
  noFixLabel,
  decisionProblem,
  findingKey,
  type SecurityDocument,
  type SecurityFinding,
  type Severity,
  upgradesOf,
} from './securityTypes.ts';
import {
  planTickets,
  settledTickets,
  stillReported,
  ticketsByFinding,
  ticketTitle,
} from './securityTickets.ts';
import { readTrivyReport } from './trivyImport.ts';
import { serviceHistoryOf } from './serviceHistory.ts';
import { releaseStops } from '../demos/demoBeats.ts';
import { withReleaseSecurity } from '../demos/demoEditing.ts';
import {
  type PlanRelease,
  releaseSecurityMarkdown,
  releaseSecurityPages,
  releaseViewOf,
} from '../demos/planViews.ts';
import { priorityFor, withFixes } from './ticketNotes.ts';
import { byVulnerability, occurrencesOf, vulnerabilitiesOf } from './vulnerabilities.ts';
import {
  filterFindings,
  type FindingsFilter,
  listFindings,
  NO_FINDINGS_FILTER,
} from './findingsFilter.ts';
import { DEFAULT_WORK_PRIORITIES } from '../requirements/workPriority.ts';
import type { Milestone } from '../timeline/milestones.ts';
import { SECURITY_WORK } from '../timeline/releases.ts';

declare const process: { exit(code: number): never };

let failures = 0;
function check(condition: boolean, label: string) {
  if (condition) console.log(`  ✓ ${label}`);
  else {
    failures++;
    console.log(`  FAIL: ${label}`);
  }
}

// --- Reading a report ----------------------------------------------------------
const NOW = '2026-06-01T12:00:00.000Z';
const vulnerability = (id: string, pkg: string, more: object = {}) => ({
  VulnerabilityID: id,
  PkgName: pkg,
  InstalledVersion: '1.0',
  FixedVersion: '1.1',
  Severity: 'HIGH',
  Title: `${id} in ${pkg}`,
  PrimaryURL: `https://avd.aquasec.com/nvd/${id}`,
  ...more,
});
const report = (more: object = {}) =>
  JSON.stringify({
    SchemaVersion: 2,
    CreatedAt: '2026-05-01T10:00:00.123456789-05:00',
    ArtifactName: 'host:5000/acme/Orders:1.4.0',
    ArtifactType: 'container_image',
    Metadata: { RepoDigests: ['host:5000/acme/orders@sha256:abc'] },
    Results: [
      {
        Class: 'os-pkgs',
        Vulnerabilities: [
          vulnerability('CVE-2026-1', 'openssl'),
          vulnerability('CVE-2026-2', 'zlib', { Severity: 'CRITICAL', FixedVersion: undefined }),
        ],
      },
      {
        Class: 'lang-pkgs',
        Vulnerabilities: [
          vulnerability('CVE-2026-1', 'openssl', {
            InstalledVersion: '2.0',
            Severity: 'CRITICAL',
          }),
          vulnerability('GHSA-xxxx', 'left-pad', {
            Severity: 'odd',
            PrimaryURL: 'javascript:alert(1)',
          }),
          { PkgName: 'nameless' },
        ],
      },
    ],
    ...more,
  });
const read = (content: string) => readTrivyReport(content, NOW);
const refused = (content: string) => {
  const reading = read(content);
  return reading.ok ? '' : reading.problem;
};

const whole = read(report());
if (!whole.ok) throw new Error(whole.problem);
const { scan } = whole;
check(
  scan.artifact === 'host:5000/acme/Orders' && scan.tag === '1.4.0' && scan.digest === 'sha256:abc',
  'a report says what was scanned, apart from its tag and digest',
);
check(scan.scannedAt === '2026-05-01T15:00:00.123Z' && !scan.isDateAssumed, 'and when');
check(
  scan.findings.map(findingKey).join() === 'CVE-2026-1|openssl,CVE-2026-2|zlib,GHSA-xxxx|left-pad',
  'each vulnerability and package is there once, most severe first',
);
check(
  scan.findings[0].installed === '1.0, 2.0' && scan.findings[0].severity === 'critical',
  'with every version found and the worst severity given',
);
check(scan.findings[1].fixed === '', 'one with no fix says so');
check(
  scan.findings[2].severity === 'unknown' && scan.findings[2].url === '',
  'an unknown severity is kept, and a link that is not a web address is not',
);
const clean = read(report({ Results: [{ Class: 'os-pkgs', Target: 'alpine' }] }));
check(
  clean.ok && clean.scan.findings.length === 0 && !clean.scan.warning,
  'a clean scan is a scan',
);
const empty = read(report({ Results: undefined }));
check(empty.ok && !!empty.scan.warning, 'one that recognized nothing is, with a warning');
const undated = read(report({ CreatedAt: undefined }));
check(
  undated.ok && undated.scan.isDateAssumed === true && undated.scan.scannedAt === NOW,
  'a report with no date is dated when it was imported, and says so',
);
const tarball = read(
  report({ ArtifactName: 'out/image.tar', Metadata: { RepoTags: ['acme/orders:2.0'] } }),
);
check(
  tarball.ok && tarball.scan.artifact === 'acme/orders' && tarball.scan.tag === '2.0',
  'an image scanned from a file goes by its tag',
);
check(read(`\uFEFF${report()}`).ok, 'a byte order mark does no harm');
check(/JSON/.test(refused('nope')), 'what is not JSON is refused');
check(/Trivy/.test(refused('{"a":1}')) && /Trivy/.test(refused('[]')), 'and other JSON');
check(/SARIF/.test(refused('{"runs":[]}')), 'and SARIF, saying what to do');
check(/version/.test(refused(report({ SchemaVersion: 1 }))), 'and an old schema');
check(
  /--scanners vuln/.test(refused(report({ Results: [{ Class: 'config' }] }))),
  'and a scan for something else, which is not a clean one',
);

// --- What is known of each, for where there is no internet ---------------------------
{
  const told = read(
    report({
      Results: [
        {
          Class: 'lang-pkgs',
          Target: 'app/package-lock.json',
          Vulnerabilities: [
            vulnerability('CVE-2026-7', 'left-pad', {
              Status: 'fixed',
              SeveritySource: 'ghsa',
              Description: '  ### Impact\nIt pads on the right.  ',
              CVSS: {
                nvd: { V3Score: 5.3, V3Vector: 'CVSS:3.1/AV:N' },
                ghsa: { V3Score: 9.8, V3Vector: 'CVSS:3.1/AV:L', V40Score: 9.3 },
              },
              CweIDs: ['CWE-79'],
              PublishedDate: '2026-04-01T00:00:00Z',
              References: ['https://a.example/1', 'javascript:alert(1)', 'https://a.example/1'],
            }),
            vulnerability('CVE-2026-7', 'right-pad', { PkgPath: 'app/vendor/right-pad' }),
            vulnerability('CVE-2026-8', 'bash', {
              FixedVersion: undefined,
              Status: 'will_not_fix',
              Description: 'x'.repeat(20_000),
            }),
          ],
        },
      ],
    }),
  );
  if (!told.ok) throw new Error(told.problem);
  const of = (pkg: string, from = told.scan.findings) => from.find((f) => f.packageName === pkg)!;
  const leftPad = of('left-pad');
  check(
    leftPad.details?.description === '### Impact\nIt pads on the right.' &&
      leftPad.details.weaknesses.join() === 'CWE-79' &&
      leftPad.details.publishedAt === '2026-04-01T00:00:00.000Z',
    'what the report says of a vulnerability is kept',
  );
  check(
    leftPad.details?.cvss?.score === 9.3 && leftPad.details.cvss.source === 'ghsa',
    'with the score of whoever its severity is from, by the newest version',
  );
  check(
    leftPad.details?.references.join() === 'https://a.example/1',
    'and its references once each, only web addresses',
  );
  check(
    of('right-pad').details?.description === leftPad.details?.description,
    'another package with it has the same said of it',
  );
  check(
    leftPad.locations?.join() === 'app/package-lock.json' &&
      of('right-pad').locations?.join() === 'app/vendor/right-pad',
    'each says where it was found',
  );
  check(
    of('bash').details?.description.length === 10_000 && of('bash').details?.isShortened === true,
    'a description too long to keep is cut, and says so',
  );
  check(
    fixedVersions({ fixed: '1.1, 2.3' }).join('|') === '1.1|2.3' &&
      fixedVersions(of('bash')).length === 0,
    'each version that fixes it is told apart',
  );
  check(
    /will not fix/.test(noFixAdvice(of('bash'))) &&
      noFixLabel(of('bash')) === "Won't be fixed" &&
      noFixLabel({ ...of('bash'), fixStatus: 'affected' }) === 'No fix yet',
    'and why there is none, when there is none',
  );
  const exposed = (vector: string) =>
    exposureOf(vector)
      .map(({ value }) => value)
      .join();
  check(
    exposed('CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:H/I:H/A:H') === 'Network,None,Yes' &&
      exposed('CVSS:4.0/AV:L/AC:L/AT:N/PR:H/UI:P') === 'Local,Admin,Passive' &&
      exposed('AV:N/AC:L/Au:N/C:P/I:N/A:N') === 'Network' &&
      exposed('') === '',
    'what an attacker needs is read from any version of CVSS',
  );
  const back = await unpackFindings(await packFindings(told.scan.findings));
  check(
    JSON.stringify(back) === JSON.stringify(told.scan.findings),
    'all of it comes back as it was packed',
  );
  const { deflateSync, strToU8 } = await import('fflate');
  const asBefore = [['CVE-1', 'zlib', '1', '2', 'high', 'A flaw', 'https://a.example']];
  const [old] = await unpackFindings(deflateSync(strToU8(JSON.stringify(asBefore))));
  check(
    old.title === 'A flaw' && old.fixed === '2' && old.details === undefined,
    'a scan kept before there was any still reads',
  );

  // Twice what the store takes, and with nothing in it to compress by.
  let seed = 11;
  const noise = (length: number) =>
    Array.from({ length }, () => {
      seed = (seed * 48271) % 2147483647;
      return String.fromCharCode(33 + (seed % 90));
    }).join('');
  const huge = await packFindings(
    Array.from({ length: 1000 }, (_, n) => ({
      ...of('bash'),
      id: `CVE-2026-${n}`,
      details: { description: noise(10_000), weaknesses: [], references: [] },
    })),
  );
  const cut = await unpackFindings(huge);
  check(
    huge.length < 6 * 1024 * 1024 &&
      cut.length === 1000 &&
      cut.every((f) => f.details?.description.length === 500 && f.details.isShortened),
    'a scan too large to store keeps every finding, with less said of each',
  );
}

// --- Names -----------------------------------------------------------------------
check(
  splitArtifact('host:5000/app').name === 'host:5000/app' &&
    splitArtifact('app:5000').tag === '5000',
  'a port is not a tag',
);
check(splitArtifact('a/b:1@sha256:f').digest === 'sha256:f', 'a tag and a digest together');
check(
  aliasOf('GHCR.io/Acme/Orders:2') === 'ghcr.io/acme/orders' && aliasOf('.') === '',
  'an alias ignores case, and "." is none',
);
check(suggestServiceName('ghcr.io/acme/orders:2') === 'orders', 'a service is named for its image');

// --- The record --------------------------------------------------------------------
const finding = (
  id: string,
  packageName: string,
  severity: Severity = 'high',
): SecurityFinding => ({
  id,
  packageName,
  installed: '1',
  fixed: '2',
  severity,
  title: '',
  url: '',
});
check(
  JSON.stringify(await unpackFindings(await packFindings(scan.findings))) ===
    JSON.stringify(scan.findings),
  'findings come back as they were packed',
);
let threw = false;
try {
  await unpackFindings(new Uint8Array([1, 2]));
} catch {
  threw = true;
}
check(threw, 'what cannot be unpacked is not taken for a clean scan');

/** The store's part: what each scan found. */
const kept = new Map<string, Uint8Array>();
const log = {
  read: async (scanId: string) => {
    const packed = kept.get(scanId);
    if (!packed) throw new Error('offline');
    return packed;
  },
  write: async (scanId: string, packed: Uint8Array) => void kept.set(scanId, packed),
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const doc = new Y.Doc();
const store = createYjsSecurityStore(doc, log);
const made = '2026-01-01T00:00:00.000Z';
const orders = store.addService('Orders', made);
const billing = store.addService('Billing', made);
const importScan = async (
  serviceId: string,
  releaseId: string,
  scannedAt: string,
  findings: SecurityFinding[],
  importedAt = scannedAt,
) => {
  const id = await store.saveFindings(findings);
  const artifact = `acme/${serviceId}`;
  store.importScans([
    { id, serviceId, releaseId, artifact, scanner: 'Trivy', scannedAt, importedAt },
  ]);
};
check(
  store.addAlias(orders, 'acme/orders:1') &&
    !store.addAlias(billing, 'ACME/orders:2') &&
    store.getSnapshot().aliases.get('acme/orders') === orders,
  'a name is one service’s',
);

// Two people name it at once, for different services.
const other = new Y.Doc();
Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
const theirs = createYjsSecurityStore(other, log);
store.addAlias(orders, 'acme/shared');
theirs.addAlias(billing, 'acme/shared');
Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
Y.applyUpdate(doc, Y.encodeStateAsUpdate(other));
check(
  store.getSnapshot().aliases.get('acme/shared') ===
    theirs.getSnapshot().aliases.get('acme/shared'),
  'named by two people at once, both see the same one',
);

// --- A release -----------------------------------------------------------------------
const r1 = { id: 'r1', type: 'release' };
const r2 = { id: 'r2', type: 'release' };
const at = (release: { id: string; type: string; shippedAt?: string }, today?: string) =>
  releaseSecurityOf(store.getSnapshot(), release, today);
const row = (release: Parameters<typeof at>[0], id: string) =>
  at(release).services.find((one) => one.service.id === id)!;

const A = finding('CVE-1', 'openssl', 'critical');
const B = finding('CVE-2', 'openssl');
const C = finding('CVE-3', 'curl', 'low');
const D = finding('CVE-4', 'bash', 'critical');
await importScan(orders, 'r1', '2026-02-01T00:00:00.000Z', [A, B, C]);
check(
  row(r1, orders).counts.critical === 1 && totalOf(at(r1).counts) === 3,
  'a scan’s findings are counted by severity',
);
check(
  row(r1, billing).scan === undefined &&
    at(r1)
      .notScanned.map((s) => s.name)
      .join() === 'Billing',
  'a service with no scan is not scanned, not clean',
);
check(row(r1, orders).added === undefined, 'with nothing to compare with, nothing is new');
await importScan(billing, 'r1', '2026-02-02T00:00:00.000Z', []);
check(
  row(r1, billing).scan !== undefined && at(r1).notScanned.length === 0,
  'a clean scan is scanned',
);

store.decide(orders, [findingKey(A)], { status: 'risk-accepted' });
check(row(r1, orders).undecided === 3, 'accepting a risk takes a reason, an owner and a date');
check(
  decisionProblem({ status: 'not-affected', reason: ' ' }) !== null &&
    decisionProblem({ status: 'fix-planned' }) === null,
  'not affected takes a reason, and a planned fix nothing',
);
const accepted = {
  status: 'risk-accepted' as const,
  reason: 'Not reachable',
  ownerId: 'm1',
  reviewOn: '2026-03-15',
};
store.decide(orders, [findingKey(A)], accepted, 'm1', '2026-02-03T00:00:00.000Z');
store.decide(
  orders,
  [findingKey(C)],
  { status: 'not-affected', reason: 'Unused' },
  'm1',
  '2026-02-03T00:00:00.000Z',
);
check(
  row(r1, orders).undecided === 1 &&
    row(r1, orders).notAffected === 1 &&
    totalOf(row(r1, orders).counts) === 2,
  'decisions count, and what does not affect it is not outstanding',
);
check(
  at(r1, '2026-04-01')
    .services.flatMap((s) => s.findings)
    .filter((f) => f.isReviewDue).length === 1,
  'a review past its date is due',
);

await importScan(orders, 'r2', '2026-04-01T00:00:00.000Z', [A, D]);
const second = row(r2, orders);
check(
  second.added === 1 &&
    second.carriedOver === 1 &&
    second.findings.find((f) => f.isNew)?.finding.id === 'CVE-4',
  'the next release says what is new and what carried over',
);
check(
  second.resolved.map((f) => f.finding.id).join() === 'CVE-2,CVE-3',
  'and what is no longer reported is resolved',
);
check(
  second.findings.find((f) => f.finding.id === 'CVE-1')?.status === 'risk-accepted',
  'a decision carries forward to it',
);
await importScan(orders, 'r2', '2026-04-02T00:00:00.000Z', [A]);
check(
  row(r2, orders).resolved.some((f) => f.finding.id === 'CVE-4'),
  'found and fixed within one release is resolved too',
);
await importScan(
  orders,
  'r2',
  '2026-03-01T00:00:00.000Z',
  [A, B, C, D],
  '2026-04-03T00:00:00.000Z',
);
check(row(r2, orders).findings.length === 1, 'an older scan imported later is not the latest');
check(
  shippingConcerns(at(r2)).join(' ') === 'Not scanned: Billing.',
  'an accepted risk does not count against shipping; a missing scan does',
);

// Once shipped, what stood then is still told, and so is what has come since.
const shipped = { ...r1, shippedAt: '2026-02-10' };
const before = JSON.stringify(at(shipped).atShipping);
store.decide(orders, [findingKey(B)], { status: 'fix-planned' }, 'm1', '2026-05-01T00:00:00.000Z');
store.decide(orders, [findingKey(A)], { status: 'open' }, 'm1', '2026-05-01T00:00:00.000Z');
store.addService('Later', '2026-05-01T00:00:00.000Z');
await importScan(orders, 'r0', '2026-01-15T00:00:00.000Z', [A], '2026-05-01T00:00:00.000Z');
check(
  before === '{"critical":1,"high":1,"medium":0,"low":0,"unknown":0}' &&
    JSON.stringify(at(shipped).atShipping) === before,
  'nothing done since changes what a release shipped with',
);
check(
  row(shipped, orders).findings.find((f) => f.finding.id === 'CVE-2')?.status === 'fix-planned' &&
    row(shipped, orders).sinceShipping === 0,
  'and what is decided since shows on it',
);
check(at(r1).atShipping === undefined, 'one that has not shipped says nothing of it');
{
  // Published after: what shipped is scanned again, later than the next release.
  const next = JSON.stringify([row(r2, orders).added, row(r2, orders).carriedOver]);
  const late = store.getSnapshot().scans.length;
  await importScan(orders, 'r1', '2026-06-01T00:00:00.000Z', [
    A,
    B,
    C,
    finding('CVE-9', 'libssl', 'critical'),
    finding('CVE-9', 'libcrypto', 'critical'),
  ]);
  const now = row(shipped, orders);
  check(
    now.sinceShipping === 2 &&
      now.findings
        .filter((f) => f.isSinceShipping)
        .every((f) => f.finding.id === 'CVE-9' && f.status === 'open') &&
      JSON.stringify(at(shipped).atShipping) === before,
    'a vulnerability published after a release shipped can be added to it, and is told apart',
  );
  check(now.added === 4, 'it is compared with the release before it, not one scanned since');
  check(
    JSON.stringify([row(r2, orders).added, row(r2, orders).carriedOver]) === next,
    'and the next release is compared as it was',
  );
  await importScan(orders, 'r3', '2026-07-01T00:00:00.000Z', [A, B]);
  check(
    row({ id: 'r3', type: 'release' }, orders).added === 1,
    'one after is compared with the latest release, not the one scanned last',
  );

  const { vulnerabilities, isLoading } = vulnerabilitiesOf(store.getSnapshot(), []);
  const nine = vulnerabilities.filter((one) => one.id === 'CVE-9');
  check(
    !isLoading &&
      nine.length === 1 &&
      nine[0].places.length === 1 &&
      nine[0].places[0].findings.length === 2 &&
      nine[0].places[0].releaseIds.join() === 'r1' &&
      !nine[0].isCurrent,
    'to find it by, a vulnerability is there once, with each place it is in',
  );
  check(
    vulnerabilities.find((one) => one.id === 'CVE-1')?.isCurrent === true &&
      vulnerabilitiesOf(store.getSnapshot(), [], 'CVE-1').vulnerabilities.length === 1,
    'and says whether it is still reported',
  );
  for (const scan of store.getSnapshot().scans.slice(0, 2)) store.deleteScan(scan.id);
  check(store.getSnapshot().scans.length === late, 'a scan of a shipped release can be removed');
}
check(
  at(r2).services.some((s) => s.service.name === 'Later') && row(r2, orders).undecided === 1,
  'one that has not ships with all of it',
);
store.decide(orders, [findingKey(A)], { status: 'fix-planned' }, 'm1', '2026-04-01T00:00:00.000Z');
check(
  row(r2, orders).findings[0].status === 'fix-planned',
  'the latest decision stands even where a clock is behind',
);
store.setExpected('r2', billing, false);
check(!at(r2).services.some((s) => s.service.id === billing), 'a release can leave a service out');
store.setArchived(orders, true, '2026-05-02T00:00:00.000Z');
check(row(r2, orders).scan !== undefined, 'an archived service keeps its history');
store.setArchived(orders, false);
store.deleteService(orders);
check(
  store.getSnapshot().services.some((s) => s.id === orders),
  'one with scans is not deleted',
);

const undo = undoControllerFor(doc);
const undoable = undoableStore(store, undo);
const count = store.getSnapshot().scans.length;
undoable.deleteScan(store.getSnapshot().scans[0].id);
undo.undo();
const back = store.getSnapshot();
check(
  back.scans.length === count && back.findingsOf(back.scans[0].id)?.length === 1,
  'a scan taken back comes back whole with undo',
);

// Someone else's browser, which has the record before the findings.
{
  const copy = new Y.Doc();
  const packed = new Map(kept);
  kept.clear();
  const reader = createYjsSecurityStore(copy, log, 5);
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
  const now = () => releaseSecurityOf(reader.getSnapshot(), r2);
  const waiting = now();
  check(
    waiting.isLoading && waiting.services.some((one) => one.isLoading && one.scan),
    'findings that have not arrived are on their way, not none',
  );
  check(
    shippingConcerns(waiting).some((concern) => concern.startsWith('Findings')),
    'and nothing is said to be fine to ship meanwhile',
  );
  for (const [id, bytes] of packed) kept.set(id, bytes);
  await settle();
  check(
    !now().isLoading && JSON.stringify(now()) === JSON.stringify(at(r2)),
    'they are asked for again until they do, and then both see the same',
  );
  reader.destroy();
}

// --- Tickets ------------------------------------------------------------------------
check(
  securityTypeToAdd(BUILT_IN_ITEM_TYPES)?.prefix === 'SEC' &&
    securityTypeToAdd([...BUILT_IN_ITEM_TYPES, SECURITY_ITEM_TYPE]) === null &&
    securityTypeToAdd([{ id: 'custom-1', prefix: 'sec', isWorkable: true }]) === null &&
    securityTypeToAdd([{ id: 'custom-1', prefix: 'SEC', isWorkable: false }])?.prefix === 'SEC2',
  'a workspace gains the security type, unless it has its own',
);
check(!BUILT_IN_ITEM_TYPES.some(isSecurityType), 'a document does not');
const ticket = (id: string, more: Partial<RequirementItem>): RequirementItem => ({
  id,
  typeId: 'security',
  title: '',
  body: '',
  status: 'todo',
  securityServiceId: orders,
  ...more,
});
const plan = (items: RequirementItem[]): RequirementsDocument => ({
  ...EMPTY_REQUIREMENTS_DOCUMENT,
  itemTypes: [...BUILT_IN_ITEM_TYPES, SECURITY_ITEM_TYPE],
  items,
});
const refs = [A, B, D].map((f) => ({ serviceId: orders, key: findingKey(f) }));
const fresh = planTickets(plan([]), DEFAULT_WORKFLOW, refs);
check(
  fresh.length === 2 &&
    fresh[0].keys.length === 2 &&
    ticketTitle(fresh[0], 'Orders') === 'Upgrade openssl in Orders',
  'a ticket for each package, named without its vulnerabilities',
);
check(planTickets(plan([]), DEFAULT_WORKFLOW, refs, 'service').length === 1, 'or for each service');
const open = ticket('W-1', { securityFindings: [findingKey(A)] });
const again = planTickets(plan([open]), DEFAULT_WORKFLOW, refs);
check(
  again.length === 2 && again[0].addTo?.id === 'W-1' && again[0].keys.join() === findingKey(B),
  'what an open ticket has is not asked for twice; more of its package is added to it',
);
const done = { ...open, status: 'done' as const };
check(
  planTickets(plan([done]), DEFAULT_WORKFLOW, refs).every((one) => !one.addTo),
  'a closed ticket is not added to',
);
check(ticketsByFinding(plan([open]))(refs[0])[0]?.id === 'W-1', 'a finding knows its ticket');
check(
  stillReported(plan([done]), DEFAULT_WORKFLOW, at(r2), store.getSnapshot(), [])[0]?.keys.length ===
    1 &&
    stillReported(plan([open]), DEFAULT_WORKFLOW, at(r2), store.getSnapshot(), []).length === 0,
  'a closed ticket whose finding is still reported is flagged',
);
{
  const scanOf = (id: string, releaseId: string, scannedAt: string, serviceId = orders) => ({
    id,
    serviceId,
    releaseId,
    artifact: 'orders',
    scanner: 'Trivy',
    scannedAt,
    importedAt: scannedAt,
  });
  const found: Record<string, SecurityFinding[]> = { s1: [A, B], s2: [B], other: [] };
  const record: SecurityDocument = {
    ...store.getSnapshot(),
    decisions: [],
    scans: [
      scanOf('s1', 'r1', '2026-02-01T00:00:00.000Z'),
      scanOf('s2', 'r2', '2026-03-01T00:00:00.000Z'),
      scanOf('other', 'r2', '2026-04-01T00:00:00.000Z', billing),
    ],
    findingsOf: (id) => found[id] ?? null,
  };
  const release = (id: string, shippedAt?: string): Milestone => ({
    id,
    name: id,
    type: 'release',
    scheduledAt: '2026-06-01',
    ...(shippedAt ? { shippedAt } : {}),
  });
  const toCome = [release('r1'), release('r2')];
  const shippedFirst = [release('r1', '2026-02-10'), release('r2')];
  const settles = (
    more: Partial<RequirementItem>,
    markers = toCome,
    security: SecurityDocument = record,
  ) =>
    settledTickets(
      plan([ticket('W-1', { securityFindings: [findingKey(A)], ...more })]),
      DEFAULT_WORKFLOW,
      security,
      markers,
    ).length === 1;
  check(settles({}) && settles({ releaseId: 'r2' }), 'a ticket no scan reports is settled');
  check(
    !settles({ securityFindings: [findingKey(A), findingKey(B)] }),
    'not while one of its findings is still reported',
  );
  check(
    !settles({ releaseId: 'r1' }) && settles({ releaseId: 'r1' }, shippedFirst),
    'nor by another release, while its own is still to ship',
  );
  check(!settles({ status: 'done' }), 'one that is closed is left alone');
  check(
    !settles({}, toCome, { ...record, findingsOf: () => null }) &&
      !settles({}, toCome, { ...record, scans: [] }) &&
      !settles({ releaseId: 'r3' }, [...toCome, release('r3')]),
    'nothing is settled without a scan to tell by',
  );
  const notAffected: SecurityDocument = {
    ...record,
    decisions: [
      {
        id: 'd1',
        serviceId: orders,
        finding: findingKey(B),
        status: 'not-affected',
        reason: 'Never called.',
        at: NOW,
      },
    ],
  };
  check(
    settles({ securityFindings: [findingKey(A), findingKey(B)] }, toCome, notAffected) &&
      !settles({ securityFindings: [findingKey(B)] }, toCome, notAffected),
    'what does not affect the service does not hold it open, nor close it alone',
  );
  const closed = ticket('W-1', { securityFindings: [findingKey(A)], status: 'done' });
  const flagged = (markers: Milestone[], releaseId: string) =>
    stillReported(
      plan([{ ...closed, releaseId }]),
      DEFAULT_WORKFLOW,
      releaseSecurityOf(record, markers[0]),
      record,
      markers,
    ).length;
  check(
    flagged(shippedFirst, 'r2') === 0 && flagged(toCome, 'r1') === 1,
    'a release that shipped with it does not flag a ticket fixed in a later one',
  );
}
const copy = JSON.stringify(workspaceCopyOf(open, 'security', NOW));
check(!copy.includes('CVE') && !copy.includes(orders), 'a document’s copy of it says none of that');

// --- The demo ------------------------------------------------------------------------
{
  const release = {
    id: 'r2',
    name: 'Orders',
    version: '2.0',
    type: 'release' as const,
    scheduledAt: '2026-06-01',
    demoNotes: { [SECURITY_WORK]: { note: 'Two to go.' } },
  };
  const epic: RequirementItem = { id: 'E-1', typeId: 'epic', title: 'Pay', body: '' };
  const items = [
    epic,
    ticket('W-1', { releaseId: 'r2', status: 'done', points: 3, title: 'Upgrade curl' }),
    ticket('W-2', { releaseId: 'r2', typeId: 'ticket', status: 'done', points: 2, title: 'Pay' }),
  ];
  const view = (more: { security?: false; resolved?: true }, record?: SecurityDocument) => {
    const plans = plan(items);
    const shownView = releaseViewOf(
      plans,
      [release],
      DEFAULT_WORKFLOW,
      { releaseId: 'r2', ...more },
      record,
    );
    if (shownView.view === null) throw new Error(shownView.message);
    return shownView;
  };
  const figures = (one: PlanRelease) => one.tiles.find((tile) => tile.id === 'delivered');
  const record = store.getSnapshot();
  const shownPlan = view({}, record);
  check(
    shownPlan.security?.outstanding === totalOf(at(r2).counts),
    'the demo counts what the release’s own view counts',
  );
  check(
    figures(shownPlan)?.count === 2 &&
      shownPlan.epics.flatMap((one) => one.lines).every((line) => line.id !== 'W-1') &&
      shownPlan.security?.delivered[0]?.id === 'W-1',
    'security work is in the figures and in a part of its own, not under an epic',
  );
  const stops = releaseStops(shownPlan, 'Orders 2.0');
  check(
    stops.map((stop) => stop.key).join() ===
      ',epic:__other,security,security:delivered,security:outstanding' &&
      stops[2].narration === 'Two to go.',
    'it comes after the epics, with its note',
  );
  const off = view({ security: false }, record);
  check(
    off.security === undefined && figures(off)?.count === 1 && !JSON.stringify(off).includes('W-1'),
    'left out, its tickets are in no figure either',
  );
  const unknown = view({});
  check(
    unknown.security === undefined && figures(unknown)?.count === 2,
    'with no record of scans, they are work like any other',
  );
  const markdown = releaseSecurityMarkdown(shownPlan.security!).join('\n');
  check(
    markdown.includes('## Security') &&
      markdown.includes(shownPlan.security!.detail) &&
      !markdown.includes('CVE-') &&
      !JSON.stringify(shownPlan).includes('CVE-'),
    'the Markdown says the same, and neither names a vulnerability',
  );
  const naming = view({ resolved: true }, record);
  const gone = at(r2).services.flatMap((one) => one.resolved);
  check(
    gone.length > 0 &&
      shownPlan.security!.resolvedCount === gone.length &&
      naming.security!.resolved.length === gone.length &&
      gone.every(({ finding: one }) =>
        naming.security!.resolved.some((line) => line.id === one.id),
      ),
    'asked to, it names every vulnerability that was resolved, as many as it counts',
  );
  {
    const X = finding('CVE-9', 'libssl3', 'high');
    const inEach: Record<string, SecurityFinding[]> = {
      // One in three packages of a service and in another service; one that a
      // package still has after.
      o1: [X, { ...X, packageName: 'libcrypto3', severity: 'critical' }, A, B],
      o2: [A],
      b1: [X, { ...B, packageName: 'openssl-dev' }, B],
      b2: [B],
    };
    const scanned = (id: string, serviceId: string, releaseId: string, scannedAt: string) => ({
      id,
      serviceId,
      releaseId,
      artifact: serviceId,
      scanner: 'Trivy',
      scannedAt,
      importedAt: scannedAt,
    });
    const shared = view(
      { resolved: true },
      {
        ...record,
        decisions: [],
        scans: [
          scanned('o1', orders, 'r1', '2026-02-01T00:00:00.000Z'),
          scanned('b1', billing, 'r1', '2026-02-01T00:00:00.000Z'),
          scanned('o2', orders, 'r2', '2026-03-01T00:00:00.000Z'),
          scanned('b2', billing, 'r2', '2026-03-01T00:00:00.000Z'),
        ],
        findingsOf: (id) => inEach[id] ?? null,
      },
    ).security!;
    const nameOf = (id: string) => record.services.find((one) => one.id === id)!.name;
    const both = [nameOf(billing), nameOf(orders)].sort((a, b) => a.localeCompare(b)).join(', ');
    const changes = (id: string) => shared.services.find((one) => one.id === id)!.changes;
    check(
      JSON.stringify(shared.resolved.map(({ id, title, detail }) => [id, title, detail])) ===
        JSON.stringify([
          ['CVE-9', both, 'Critical'],
          ['CVE-2', nameOf(orders), 'High'],
        ]) && shared.resolvedCount === 2,
      'each once, as severe as its worst, with the services it is gone from',
    );
    check(
      changes(orders).includes('2 resolved') && changes(billing).includes('1 resolved'),
      'and counted once for a service, unless a package still has it',
    );
  }
  check(
    releaseStops(naming, 'Orders 2.0')
      .map((stop) => stop.key)
      .join()
      .includes('security,security:resolved,security:delivered') &&
      releaseSecurityMarkdown(naming.security!).join('\n').includes(`- ${gone[0].finding.id} `),
    'on a slide after where the services stand, and in the Markdown',
  );
  const many = {
    ...naming,
    security: {
      ...naming.security!,
      resolved: Array.from({ length: 15 }, (_, i) => ({
        ...naming.security!.resolved[0],
        id: `CVE-${i}`,
      })),
    },
  };
  check(
    releaseStops(many, 'Orders 2.0').filter((stop) => stop.focus.id === 'resolved').length === 2 &&
      releaseSecurityPages(many.security).resolved.flat().length === 15,
    'over as many slides as it takes, with none left out',
  );
  const segment = { id: 's', kind: 'plan', title: '', view: 'release', releaseId: 'r2' } as const;
  check(
    !('security' in withReleaseSecurity({ ...segment, security: false }, {})) &&
      !('resolved' in withReleaseSecurity({ ...segment, resolved: true }, {})) &&
      withReleaseSecurity(segment, { security: false, resolved: true }).security === false &&
      withReleaseSecurity(segment, { security: false, resolved: true }).resolved === true,
    'the switches are kept only when they are not as they start',
  );
  const history = serviceHistoryOf(
    record,
    [release, { ...release, id: 'r1', version: '1.0', scheduledAt: '2026-02-01' }],
    orders,
  );
  check(
    history.releases.map((one) => one.id).join() === 'r1,r2' &&
      history.findings.find((one) => one.finding.id === 'CVE-1')?.releaseIds.size === 2 &&
      history.findings.find((one) => one.finding.id === 'CVE-2')?.releaseIds.size === 1,
    'a service’s history says in which releases each finding was reported',
  );
}

// --- How much there is to store --------------------------------------------------------
{
  // Ten services, twenty releases, a thousand findings in each scan: the
  // store takes a log's snapshot in one piece of at most 8 MB.
  const big = new Y.Doc();
  const sizes: number[] = [];
  const bigStore = createYjsSecurityStore(big, {
    read: log.read,
    write: async (_scanId, packed) => void sizes.push(packed.length),
  });
  const words =
    'heap buffer overflow in parsing crafted input allows remote denial of service via memory'.split(
      ' ',
    );
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let s = 0; s < 10; s++) {
    const serviceId = bigStore.addService(`Service ${s}`);
    for (let r = 0; r < 20; r++) {
      const id = await bigStore.saveFindings(
        Array.from({ length: 1000 }, (_, n): SecurityFinding => {
          const cve = `CVE-20${20 + random(7)}-${10000 + random(50000)}`;
          return {
            ...finding(cve, `package-${n % 180}`),
            installed: `${random(9)}.${random(20)}.${random(20)}-${random(9)}`,
            fixed: `${random(9)}.${random(20)}.${random(20)}`,
            title: Array.from({ length: 10 }, () => words[random(words.length)]).join(' '),
            url: `https://avd.aquasec.com/nvd/${cve.toLowerCase()}`,
          };
        }),
      );
      const scan = { id, serviceId, releaseId: `r${r}`, artifact: `a${s}`, scanner: 'Trivy' };
      bigStore.importScans([{ ...scan, scannedAt: NOW, importedAt: NOW }]);
    }
  }
  const record = Y.encodeStateAsUpdate(big).length / 1024;
  const largest = Math.max(...sizes) / 1024;
  console.log(
    `  200 scans of 1,000 findings: ${record.toFixed(0)} KB, and up to ${largest.toFixed(0)} KB a scan`,
  );
  check(record < 1024 && largest < 1024, 'both are far below what the store accepts');
}

// --- Everything at once ---------------------------------------------------------------
{
  const service = (id: string, archivedAt?: string) => ({
    id,
    name: id,
    createdAt: made,
    components: [],
    ...(archivedAt ? { archivedAt } : {}),
  });
  const found: Record<string, SecurityFinding[] | null> = {
    old: [finding('CVE-OLD', 'zlib'), finding('CVE-LATE', 'openssl', 'critical')],
    used: [finding('CVE-USED', 'curl'), finding('CVE-NA', 'bash', 'low')],
    next: [finding('CVE-NEXT', 'curl', 'critical'), finding('CVE-USED', 'curl')],
    gone: [finding('CVE-GONE', 'curl')],
    pay: [finding('CVE-USED', 'libcurl')],
  };
  const scanOf = (id: string, serviceId: string, releaseId: string, scannedAt: string) => ({
    ...{ id, serviceId, releaseId, scannedAt, importedAt: scannedAt },
    ...{ artifact: id, scanner: 'Trivy' },
  });
  const whole: SecurityDocument = {
    ...store.getSnapshot(),
    services: [service('Orders'), service('Pay'), service('Gone', made)],
    scans: [
      // Scanned again last of all, for what was published since.
      scanOf('old', 'Orders', 'v1', '2026-09-01T00:00:00.000Z'),
      scanOf('used', 'Orders', 'v2', '2026-05-01T00:00:00.000Z'),
      scanOf('next', 'Orders', 'v3', '2026-06-01T00:00:00.000Z'),
      scanOf('pay', 'Pay', 'v2', '2026-05-01T00:00:00.000Z'),
      scanOf('gone', 'Gone', 'v2', '2026-05-01T00:00:00.000Z'),
    ],
    decisions: [
      {
        ...{ id: 'd1', serviceId: 'Orders', finding: 'CVE-NA|bash', at: made },
        ...{ status: 'not-affected', reason: 'Unused' },
      },
    ],
    findingsOf: (scanId) => found[scanId],
  };
  const marker = (id: string, scheduledAt: string, shippedAt?: string): Milestone => ({
    ...{ id, name: id, type: 'release', scheduledAt },
    ...(shippedAt ? { shippedAt } : {}),
  });
  const markers = [
    marker('v1', '2026-03-01', '2026-03-01'),
    marker('v2', '2026-05-10', '2026-05-10'),
    marker('v3', '2026-12-01'),
  ];
  const { occurrences, isLoading, isCut } = occurrencesOf(whole, markers);
  const ticket = { id: 'W-1' } as RequirementItem;
  const listed = listFindings(
    occurrences,
    whole,
    ({ key }) => (key.startsWith('CVE-NEXT') ? [ticket] : []),
    '2026-07-01',
  );
  const ids = (filter: Partial<FindingsFilter> = {}) =>
    [
      ...byVulnerability(filterFindings(listed, { ...NO_FINDINGS_FILTER, ...filter })).keys(),
    ].join();
  check(!isLoading && !isCut, 'every scan is looked through');
  check(
    ids() === 'CVE-NEXT,CVE-USED',
    'outstanding is what the release in use has and the next one will, however late an old one was scanned',
  );
  check(ids({ shown: 'resolved' }) === 'CVE-LATE,CVE-OLD', 'the rest is resolved');
  check(
    ids({ shown: 'all' }).split(',').length === 5 && !ids({ shown: 'all' }).includes('GONE'),
    'everything is both, without archived services',
  );
  check(
    ids({ statuses: ['not-affected'] }) === 'CVE-NA',
    'what does not affect a service is shown when asked for',
  );
  check(
    filterFindings(listed, { ...NO_FINDINGS_FILTER, search: 'cve-used' }).length === 2,
    'one in two services is one line, with both',
  );
  check(
    ids({ serviceIds: ['Pay'] }) === 'CVE-USED' &&
      ids({ severities: ['critical'] }) === 'CVE-NEXT' &&
      ids({ releaseIds: ['v3'] }) === 'CVE-NEXT,CVE-USED' &&
      ids({ hasTicket: true }) === 'CVE-NEXT' &&
      ids({ hasTicket: false }) === 'CVE-USED' &&
      ids({ search: 'PAY libcurl' }) === 'CVE-USED' &&
      ids({ search: 'nothing' }) === '',
    'by service, severity, release, ticket and words',
  );
  found.used = null;
  check(occurrencesOf(whole, markers).isLoading, 'and it says when some have yet to arrive');
  const many = {
    ...whole,
    scans: Array.from({ length: 80 }, (_, n) =>
      scanOf(
        'pay',
        'Pay',
        n === 0 ? 'v2' : `past${n}`,
        new Date(Date.parse(made) + n * 1e7).toISOString(),
      ),
    ),
  };
  const past = many.scans.slice(1).map((one) => marker(one.releaseId, '2026-01-01', '2026-01-01'));
  const cut = occurrencesOf(many, [...past, ...markers]);
  check(
    cut.isCut && cut.occurrences[0].releaseIds.length === 50 && cut.occurrences[0].isCurrent,
    'past releases are read up to a limit, and the one in use always',
  );
}

// --- What to upgrade to ---------------------------------------------------------------
{
  const needs = (packageName: string, fixed: string) => ({
    ...finding('CVE-1', packageName),
    fixed,
    fixStatus: undefined,
  });
  check(
    upgradesOf([needs('libssl3', '1.0.1'), needs('libtls3', '1.0.1')]).join() === '1.0.1',
    'packages fixed alike need only the version',
  );
  check(
    upgradesOf([needs('openssl', '3.0.14, 3.1.6'), needs('curl', '8.9.1'), needs('bash', '')])
      .join('; ')
      .startsWith('openssl 3.0.14 or 3.1.6; curl 8.9.1; bash ('),
    'others say which package each is for, and which has no fix',
  );
}

// --- What a ticket says ----------------------------------------------------------------
{
  const nine = (packageName: string, more: Partial<SecurityFinding> = {}): SecurityFinding => ({
    ...finding('CVE-9', packageName, 'critical'),
    title: 'A *flaw* in [it](https://a.example)',
    installed: '1.0',
    fixed: '1.1',
    ...more,
  });
  const body = withFixes('', [
    { ...finding('CVE-8', 'bash', 'low'), fixed: '', fixStatus: 'will_not_fix' },
    nine('libssl', { locations: ['app.tar'] }),
    nine('libcrypto', { locations: ['app.tar'] }),
    nine('node-ssl', { fixed: '2.1, 3.4' }),
  ]);
  check(
    body ===
      [
        '### CVE-9 (Critical)',
        '',
        'A \\*flaw\\* in \\[it\\](https://a.example)',
        '',
        '- Upgrade `libcrypto`, `libssl` from `1.0` to `1.1` or later. Found in `app.tar`.',
        '- Upgrade `node-ssl` from `1.0` to `2.1` or `3.4`, whichever follows your version.',
        '',
        '### CVE-8 (Low)',
        '',
        '- No fixed version of `bash`. Its maintainers have said they will not fix it in this version. Installed: `1`.',
      ].join('\n'),
    'a ticket says how to fix each vulnerability, once, worst first',
  );
  const noted = body.replace('### CVE-8', 'Ask the platform team.\n\n### CVE-8');
  const more = withFixes(noted, [nine('libssl', { locations: ['app.tar'] }), nine('curl')]);
  check(
    more.includes('Ask the platform team.\n\n- Upgrade `curl`') &&
      more.split('### CVE-9').length === 2 &&
      more.includes('### CVE-8'),
    'what is added to it later goes under its vulnerability, and what was written stays',
  );
  check(
    withFixes('Our notes.', [nine('curl')]).startsWith('Our notes.\n\n### CVE-9'),
    'a description that is there already is kept',
  );
  const levels = DEFAULT_WORK_PRIORITIES;
  const low = finding('CVE-8', 'bash', 'low');
  check(
    priorityFor([low, nine('curl')], levels)?.id === 'critical' &&
      priorityFor([low], levels)?.id === 'low' &&
      priorityFor([finding('X', 'x', 'unknown')], levels) === undefined,
    'its priority is that of the worst of them',
  );
  check(
    priorityFor([low], levels, { workPriorityId: 'high' }) === undefined &&
      priorityFor([nine('curl')], levels, { workPriorityId: 'high' })?.id === 'critical',
    'which is raised by what is added to it, and never lowered',
  );
  const own = [
    { id: 'p1', label: 'P1', color: '' },
    { id: 'p2', label: 'P2', color: '' },
  ];
  check(
    priorityFor([nine('curl')], own)?.id === 'p1' && priorityFor([low], own)?.id === 'p2',
    'a team’s own levels are used from the top down',
  );
}

if (failures > 0) {
  console.log(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nAll security checks passed.');
