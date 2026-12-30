/**
 * A workspace's team: one roster, shared by every document in the
 * workspace, and what happens to the roster a document was carrying.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/collab/trusted/workspaceTeam.verify.ts
 */
import * as Y from 'yjs';
import { StoreClientError } from '../access/storeErrors.ts';
import type { DocumentLog } from '../sync/documentSync.ts';
import { replaceDocumentContents, seedDocument } from '../sync/localDocument.ts';
import { createYjsTeamStore } from '../stores/yjsTeamStore.ts';
import { combineUndo, createUndoController, undoableStore } from '../stores/undoManager.ts';
import { adoptTeam, readOnlyTeamStore, WORKSPACE_TEAM_ADOPTED_MAP } from '../stores/teamStore.ts';
import type { TeamDocument, TeamMember } from '../../domain/timeline/teamTypes.ts';
import {
  accountLinks,
  adoptDocumentTeam,
  duplicateMemberOf,
  enrollWorkspacePeople,
  linkAccount,
  openWorkspaceTeam,
  workspacePersonMember,
  type WorkspaceTeam,
} from './workspaceTeam.ts';
import type { DiagramFile } from '../../domain/canvas/serialization.ts';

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

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(condition: () => boolean, ms = 2000): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (condition()) return true;
    await wait(10);
  }
  return condition();
}

/** A team log as the store keeps one: versioned, append-only, refusing an
 * append against a version someone has moved past. */
function memoryLog() {
  let version = 1;
  let blobs: { kind: string; bytes: Uint8Array; version: number }[] = [];
  const state = { reachable: true, appends: 0 };
  const reach = () => {
    if (!state.reachable) throw new StoreClientError('The store could not be reached.', 'offline');
  };
  const log: DocumentLog = {
    async all() {
      reach();
      return { version, blobs: blobs.map(({ kind, bytes }) => ({ kind, bytes })) };
    },
    async since(after) {
      reach();
      return {
        version,
        updates: blobs.filter((blob) => blob.version > after).map((blob) => blob.bytes),
      };
    },
    async append(update, expectedVersion) {
      reach();
      if (expectedVersion !== version) {
        throw new StoreClientError('Someone else wrote first.', 'conflict');
      }
      version += 1;
      state.appends += 1;
      blobs.push({ kind: 'update', bytes: update, version });
      return version;
    },
    async compact(snapshot, expectedVersion) {
      reach();
      if (expectedVersion !== version) {
        throw new StoreClientError('Someone else wrote first.', 'conflict');
      }
      version += 1;
      blobs = [{ kind: 'snapshot', bytes: snapshot, version }];
      return version;
    },
  };
  return { log, state };
}

const FAST = { persist: false, pollMs: 15, debounceMs: 10, retryMs: 20 } as const;
const open = (log: DocumentLog, readOnly = false, workspaceId = 'ws_a'): WorkspaceTeam =>
  openWorkspaceTeam({ workspaceId, log, readOnly, ...FAST });

const member = (id: string, extra: Partial<TeamMember> = {}): TeamMember => ({
  id,
  name: `Member ${id}`,
  ptoSpans: [],
  ...extra,
});
const names = (team: WorkspaceTeam) =>
  team.store
    .getSnapshot()
    .members.map((m) => m.id)
    .join(',');

// === Part 1: one team, whoever has it open ===
{
  const { log } = memoryLog();
  const ada = open(log);
  const ben = open(log);
  await until(() => ada.isSynced() && ben.isSynced());
  assert(ada.isSynced() && ben.isSynced(), 'two editors open the same workspace team');

  ada.store.addMember(member('m1'));
  assert(await until(() => names(ben) === 'm1'), 'a member one of them adds reaches the other');

  // At the same moment, to different parts of it.
  ada.store.updateMember('m1', { role: 'Backend' });
  ben.store.addMember(member('m2'));
  ben.store.updateSettings({ defaultPointsPerDay: 2 });
  const merged = await until(() => {
    const a = ada.store.getSnapshot();
    const b = ben.store.getSnapshot();
    return (
      JSON.stringify(a) === JSON.stringify(b) &&
      a.members.length === 2 &&
      a.members[0].role === 'Backend' &&
      a.settings.defaultPointsPerDay === 2
    );
  });
  assert(merged, 'changes made at the same moment merge: both end with all of them');

  // === Part 2: a browser opening it for the first time changes nothing ===
  const cal = open(log);
  await until(() => cal.isSynced());
  await wait(80);
  const seen = cal.store.getSnapshot();
  assert(
    seen.settings.defaultPointsPerDay === 2 && seen.members.length === 2,
    'a third browser is shown the team as it stands',
  );
  assert(
    ada.store.getSnapshot().settings.defaultPointsPerDay === 2,
    'and opening it does not put the settings back to the defaults for everyone else',
  );

  await Promise.all([ada.close(), ben.close(), cal.close()]);
}

// === Part 3: opening a team sends nothing when there is nothing to send ===
{
  const { log, state } = memoryLog();
  const ada = open(log);
  await until(() => ada.isSynced());
  ada.store.addMember(member('m1'));
  await until(() => state.appends === 1);
  await ada.close();

  const before = state.appends;
  const ben = open(log);
  await until(() => ben.isSynced());
  await wait(80);
  assert(state.appends === before, 'a browser with nothing new appends nothing on opening');
  assert(names(ben) === 'm1', 'and has the team');
  await ben.close();
}

// === Part 4: someone who may only view follows, and sends nothing ===
{
  const { log, state } = memoryLog();
  const ada = open(log);
  const vic = open(log, true);
  await until(() => ada.isSynced() && vic.isSynced());
  ada.store.addMember(member('m1'));
  assert(await until(() => names(vic) === 'm1'), 'a viewer sees the team change');

  let refused = 0;
  const forVic = readOnlyTeamStore(vic.store, () => {
    refused += 1;
  });
  forVic.addMember(member('m9'));
  forVic.deleteMember('m1');
  forVic.updateSettings({ defaultPointsPerDay: 9 });
  await wait(60);
  assert(
    refused === 3 && names(vic) === 'm1' && state.appends === 1,
    'changes a viewer tries are refused, each one said so, and nothing is sent',
  );
  assert(forVic.getSnapshot() === vic.store.getSnapshot(), 'while reading goes straight through');
  await Promise.all([ada.close(), vic.close()]);
}

// === Part 5: the store being unreachable ===
{
  const { log, state } = memoryLog();
  state.reachable = false;
  const ada = open(log);
  await wait(50);
  assert(!ada.isSynced(), 'with the store unreachable the team is not yet known to be current');
  ada.store.addMember(member('m1'));
  assert(names(ada) === 'm1', 'but it can still be changed in this browser');
  state.reachable = true;
  assert(await until(() => ada.isSynced()), 'it catches up when the store returns');
  assert(
    await until(() => state.appends === 1),
    'and what was changed meanwhile goes up, without waiting for another change',
  );
  const ben = open(log);
  assert(await until(() => names(ben) === 'm1'), 'where everyone else then has it');
  await Promise.all([ada.close(), ben.close()]);
}

// === Part 5b: a store that has no team to give ===
{
  const refusing = (status: number): DocumentLog => {
    const refuse = async (): Promise<never> => {
      throw new StoreClientError('No route.', 'store-error', status);
    };
    return { all: refuse, since: refuse, append: refuse, compact: refuse };
  };
  const old = open(refusing(404));
  assert(
    (await until(() => old.isUnavailable())) && !old.isSynced(),
    'a store that predates workspace teams is noticed, so the document can keep its own',
  );
  const broken = open(refusing(500));
  await wait(80);
  assert(
    !broken.isUnavailable() && !broken.isSynced(),
    'a store that is merely failing is asked again rather than given up on',
  );
  await Promise.all([old.close(), broken.close()]);
}

// === Part 5c: the people in a workspace are put on its team, once ===
{
  const teamDoc = new Y.Doc();
  const team = createYjsTeamStore(teamDoc, { writeDefaults: false });
  team.addMember({ id: 'm_old', name: 'Ben ', ptoSpans: [] });
  const people = [
    { userId: 'ada', displayName: 'Ada' },
    { userId: 'ben', displayName: 'ben' },
    { userId: 'sub-123', displayName: null },
  ];
  const added = enrollWorkspacePeople(teamDoc, team, people);
  const names = () =>
    team
      .getSnapshot()
      .members.map((m) => m.name)
      .sort()
      .join(',');
  assert(
    added === 2 && names() === 'Ada,Ben ,sub-123',
    'people in the workspace join its team; one it already lists by name is not added twice',
  );
  assert(
    workspacePersonMember(teamDoc, team.getSnapshot(), 'ben') === 'm_old' &&
      workspacePersonMember(teamDoc, team.getSnapshot(), 'ada') === 'user:ada' &&
      workspacePersonMember(teamDoc, team.getSnapshot(), 'nobody') === null,
    'and each person is known as the member they became, or were already',
  );
  assert(
    enrollWorkspacePeople(teamDoc, team, [{ userId: 'ben-2', displayName: 'Ben' }]) === 1,
    'a second person with the same name is a second member, not mistaken for the first',
  );
  assert(enrollWorkspacePeople(teamDoc, team, people) === 0, 'and nobody is added a second time');
  team.deleteMember('user:ada');
  assert(
    enrollWorkspacePeople(teamDoc, team, people) === 0 &&
      names() === 'Ben,Ben ,sub-123' &&
      workspacePersonMember(teamDoc, team.getSnapshot(), 'ada') === null,
    'someone taken off the team afterwards is not put back',
  );

  // An owner says who is who.
  {
    const doc = new Y.Doc();
    const roster = createYjsTeamStore(doc, { writeDefaults: false });
    const links = accountLinks(doc);
    let told = 0;
    const stop = links.subscribe(() => told++);
    const day = { startDate: '2026-12-01', endDate: '2026-12-01', startHalfDay: 'full' as const };
    roster.addMember({ id: 'm_jon', name: 'Jonathan', ptoSpans: [] });
    roster.addMember({ id: 'm_ann', name: 'Ann', ptoSpans: [] });
    enrollWorkspacePeople(doc, roster, [
      { userId: 'jon', displayName: 'jon.b' },
      { userId: 'ann', displayName: 'Ann' },
    ]);
    roster.addPtoSpan('user:jon', { id: 'p1', endHalfDay: 'full', ...day });
    const memberOf = (userId: string) => workspacePersonMember(doc, roster.getSnapshot(), userId);
    const ids = () =>
      roster
        .getSnapshot()
        .members.map((m) => m.id)
        .sort()
        .join();
    assert(
      duplicateMemberOf(doc, roster.getSnapshot(), 'jon', 'm_jon')?.name === 'jon.b' &&
        duplicateMemberOf(doc, roster.getSnapshot(), 'ann', 'm_jon') === null,
      'the member added for an account nobody matched is the one that would be merged',
    );
    told = 0;
    linkAccount(doc, roster, 'jon', 'm_jon');
    assert(
      memberOf('jon') === 'm_jon' && ids() === 'm_ann,m_jon' && told > 0,
      'linked to a member already there, the one of their own is gone',
    );
    assert(
      roster.getSnapshot().members.find((m) => m.id === 'm_jon')?.ptoSpans[0]?.id === 'p1' &&
        links.getSnapshot().merged.get('user:jon') === 'm_jon',
      'its time off has moved over, and it is recorded whose work to move',
    );
    const carried = new Y.Doc();
    adoptDocumentTeam(
      carried,
      { ...roster.getSnapshot(), members: [{ id: 'user:jon', name: 'jon.b', ptoSpans: [] }] },
      'ws',
      roster,
      links.getSnapshot().merged,
    );
    assert(ids() === 'm_ann,m_jon', 'a document that still lists it does not bring it back');
    linkAccount(doc, roster, 'jon', 'm_ann');
    assert(
      memberOf('jon') === 'm_ann' && memberOf('ann') === null && ids() === 'm_ann,m_jon',
      'a member has one account: whoever it was before is nobody',
    );
    linkAccount(doc, roster, 'jon', null);
    assert(
      memberOf('jon') === null &&
        enrollWorkspacePeople(doc, roster, [
          { userId: 'jon', displayName: 'Jonathan' },
          { userId: 'ann', displayName: 'Ann' },
        ]) === 0 &&
        memberOf('jon') === null &&
        ids() === 'm_ann,m_jon',
      'someone said to be nobody is not put back, even with a name that matches',
    );
    stop();
  }

  // Two browsers enrolling the same person before either has heard of the other.
  const one = new Y.Doc();
  const two = new Y.Doc();
  const teamOne = createYjsTeamStore(one, { writeDefaults: false });
  const teamTwo = createYjsTeamStore(two, { writeDefaults: false });
  enrollWorkspacePeople(one, teamOne, [people[0]]);
  enrollWorkspacePeople(two, teamTwo, [people[0]]);
  Y.applyUpdate(one, Y.encodeStateAsUpdate(two));
  Y.applyUpdate(two, Y.encodeStateAsUpdate(one));
  assert(
    teamOne.getSnapshot().members.length === 1 && teamTwo.getSnapshot().members.length === 1,
    'two browsers adding the same person at once add one member',
  );
}

// === Part 5d: one undo over the document and the workspace's team ===
{
  const documentDoc = new Y.Doc();
  const teamDoc = new Y.Doc();
  const documentUndo = createUndoController(documentDoc, { captureTimeout: 0 });
  const teamUndo = createUndoController(teamDoc, { captureTimeout: 0 });
  const meta = documentDoc.getMap<string>('meta');
  const team = undoableStore(createYjsTeamStore(teamDoc, { writeDefaults: false }), teamUndo);
  const buttons = combineUndo(documentUndo, teamUndo);
  const names = () =>
    team
      .getSnapshot()
      .members.map((m) => m.name)
      .join(',');

  documentUndo.transact(() => meta.set('title', 'One'));
  team.addMember({ id: 'm1', name: 'Ada', ptoSpans: [] });
  documentUndo.transact(() => meta.set('title', 'Two'));
  assert(buttons.canUndo() && !buttons.canRedo(), 'a change to either can be undone');

  buttons.undo();
  assert(
    meta.get('title') === 'One' && names() === 'Ada',
    'undo takes back the most recent step first: here the document',
  );
  buttons.undo();
  assert(
    meta.get('title') === 'One' && names() === '',
    'then the one before it, which was to the team',
  );
  buttons.undo();
  assert(meta.get('title') === undefined && !buttons.canUndo(), 'then the first');
  buttons.redo();
  buttons.redo();
  assert(
    meta.get('title') === 'One' && names() === 'Ada' && buttons.canRedo(),
    'redo brings them back in the order they were made',
  );
  assert(combineUndo(documentUndo, null) === documentUndo, 'with no team it is the document alone');
  documentUndo.destroy();
  teamUndo.destroy();
}

// === Part 6: a document's own team moves into the workspace's, once ===
const pto = { id: 'p1', startDate: '2026-03-02', endDate: '2026-03-03' } as const;
const documentTeam = (members: TeamMember[], settings = {}): TeamDocument => ({
  members,
  settings: { defaultPointsPerDay: 1, excludeUsHolidays: true, extraDaysOff: [], ...settings },
});
{
  const workspaceDoc = new Y.Doc();
  const workspaceTeam = createYjsTeamStore(workspaceDoc, { writeDefaults: false });
  const doc = new Y.Doc();
  const carried = documentTeam(
    [
      member('m1', {
        role: 'Backend',
        ptoSpans: [{ ...pto, startHalfDay: 'full', endHalfDay: 'morning' }],
      }),
      member('m2'),
    ],
    {
      defaultPointsPerDay: 1.5,
      excludeUsHolidays: false,
      extraDaysOff: [{ id: 'x1', name: 'Summit', date: '2026-05-01' }],
    },
  );

  const first = adoptDocumentTeam(doc, carried, 'ws_a', workspaceTeam);
  const after = workspaceTeam.getSnapshot();
  assert(
    first?.members === 2 &&
      after.members.map((m) => m.id).join(',') === 'm1,m2' &&
      after.members[0].role === 'Backend' &&
      after.members[0].ptoSpans.length === 1 &&
      after.members[0].ptoSpans[0].endHalfDay === 'morning',
    "a document's members come across with their roles and time off",
  );
  assert(
    first?.settings === true &&
      after.settings.defaultPointsPerDay === 1.5 &&
      after.settings.excludeUsHolidays === false &&
      after.settings.extraDaysOff.length === 1,
    'and, into a workspace with no team yet, so do its settings and extra days off',
  );
  assert(doc.getMap(WORKSPACE_TEAM_ADOPTED_MAP).get('ws_a') === true, 'the document records it');

  // Someone leaves the team. The document still lists them.
  workspaceTeam.deleteMember('m2');
  const again = adoptDocumentTeam(doc, carried, 'ws_a', workspaceTeam);
  assert(
    again === null &&
      workspaceTeam
        .getSnapshot()
        .members.map((m) => m.id)
        .join(',') === 'm1',
    'a member taken off the workspace team is not put back the next time the document opens',
  );

  // A second document, a copy of the first with one more person and its own settings.
  const other = new Y.Doc();
  workspaceTeam.updateMember('m1', { role: 'Staff' });
  const second = adoptDocumentTeam(
    other,
    documentTeam([member('m1', { role: 'Backend' }), member('m3')], { defaultPointsPerDay: 5 }),
    'ws_a',
    workspaceTeam,
  );
  const combined = workspaceTeam.getSnapshot();
  assert(
    second?.members === 1 &&
      combined.members.map((m) => m.id).join(',') === 'm1,m3' &&
      combined.members[0].role === 'Staff',
    'another document adds only the people the workspace lacks, and overwrites nobody',
  );
  assert(
    second?.settings === false && combined.settings.defaultPointsPerDay === 1.5,
    "and leaves the workspace's settings alone once it has a team",
  );

  // Moved to another workspace, the document brings its people there too.
  const elsewhere = createYjsTeamStore(new Y.Doc(), { writeDefaults: false });
  const moved = adoptDocumentTeam(doc, carried, 'ws_b', elsewhere);
  assert(
    moved?.members === 2 && elsewhere.getSnapshot().members.length === 2,
    'a document moved to another workspace brings its team to that one',
  );
}

// === Part 7: two people opening the same document at the same moment ===
{
  const a = new Y.Doc();
  const b = new Y.Doc();
  const teamA = createYjsTeamStore(a, { writeDefaults: false });
  const teamB = createYjsTeamStore(b, { writeDefaults: false });
  const carried = documentTeam([member('m1'), member('m2')]);
  adoptTeam(teamA, carried);
  adoptTeam(teamB, carried);
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
  assert(
    teamA
      .getSnapshot()
      .members.map((m) => m.id)
      .join(',') === 'm1,m2' &&
      JSON.stringify(teamA.getSnapshot()) === JSON.stringify(teamB.getSnapshot()),
    'each member is listed once, though both browsers added them',
  );
  teamA.deleteMember('m1');
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  assert(
    teamB
      .getSnapshot()
      .members.map((m) => m.id)
      .join(',') === 'm2' && a.getArray('memberOrder').toArray().join(',') === 'm2,m2',
    'and removing one removes them for good',
  );
}

// === Part 8: a file loaded into a workspace document brings its team ===
{
  const file = (team: TeamDocument): DiagramFile =>
    ({
      title: 'Loaded',
      nodes: [],
      edges: [],
      scenarios: [],
      requirements: {
        itemTypes: [],
        categories: [],
        items: [],
        relationshipTypes: [],
        relationships: [],
        nextSequence: {},
      },
      team,
    }) as unknown as DiagramFile;
  const doc = new Y.Doc();
  seedDocument(doc, file(documentTeam([member('m1')])));
  const documentStore = createYjsTeamStore(doc);
  const workspaceTeam = createYjsTeamStore(new Y.Doc(), { writeDefaults: false });
  adoptDocumentTeam(doc, documentStore.getSnapshot(), 'ws_a', workspaceTeam);

  replaceDocumentContents(doc, file(documentTeam([member('m7')])));
  const loaded = adoptDocumentTeam(doc, documentStore.getSnapshot(), 'ws_a', workspaceTeam);
  assert(
    loaded?.members === 1 &&
      workspaceTeam
        .getSnapshot()
        .members.map((m) => m.id)
        .join(',') === 'm1,m7',
    "the loaded file's people join the workspace team",
  );
}

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
// Timers from the sync's polling would otherwise keep the process alive.
(globalThis as unknown as { process: { exit(code: number): void } }).process.exit(
  failures === 0 ? 0 : 1,
);
