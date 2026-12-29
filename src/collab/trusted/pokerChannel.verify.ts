/**
 * Run with: npx tsx --tsconfig tsconfig.app.json src/collab/trusted/pokerChannel.verify.ts
 */
import { StoreClientError } from '../access/storeErrors';
import { createPokerChannel, POKER_HEARTBEAT_MS } from './pokerChannel';
import type { TrustedPoker, TrustedPokerAction } from './trustedStoreClient';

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
const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** A store of one session and one person, with timers run by hand. */
function setup() {
  let version = 0;
  let people: { userId: string; name: string; me: boolean; voted: boolean; value: unknown }[] = [];
  let itemId: string | null = null;
  let revealed = false;
  let round = 0;
  const reply = (): TrustedPoker => ({
    docId: 'doc',
    version,
    live: people.length > 0,
    itemId,
    round,
    revealed,
    decided: null,
    people: people.map((person) => ({ ...person })),
    joined: people.some((person) => person.me),
  });
  const actions: (TrustedPokerAction & { keepalive?: boolean })[] = [];
  /** Held reads, answered when the test says so. */
  const held: { resolve: (poker: TrustedPoker) => void; signal?: AbortSignal }[] = [];
  let reads = 0;
  let refuse: StoreClientError | null = null;
  const timers: { run: () => void; ms: number }[] = [];
  const me = () => people.find((person) => person.me);

  const channel = createPokerChannel({
    place: { docId: 'doc' },
    setTimeout: (run, ms) => {
      const timer = { run, ms };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (handle) => {
      const index = timers.indexOf(handle as (typeof timers)[number]);
      if (index !== -1) timers.splice(index, 1);
    },
    client: {
      async poker(_place, options = {}) {
        reads++;
        if (refuse) throw refuse;
        if (!options.waitSeconds) return reply();
        return new Promise<TrustedPoker>((resolve) =>
          held.push({ resolve, signal: options.signal }),
        );
      },
      async pokerAct(_place, action, options = {}) {
        actions.push({ ...action, keepalive: options.keepalive });
        if (refuse) throw refuse;
        version++;
        if (action.action === 'leave') {
          people = people.filter((person) => !person.me);
          return reply();
        }
        if (!me()) people.push({ userId: 'me', name: 'Me', me: true, voted: false, value: null });
        if (action.action === 'estimate') {
          itemId = action.itemId;
          round++;
          revealed = false;
        }
        if (action.action === 'vote') {
          me()!.voted = action.value !== null;
          me()!.value = action.value;
        }
        if (action.action === 'reveal') revealed = true;
        return reply();
      },
      async endPoker() {
        version++;
        people = [];
        itemId = null;
        return reply();
      },
    },
  });
  return {
    channel,
    actions,
    held,
    timers,
    reads: () => reads,
    refuseWith: (error: StoreClientError | null) => (refuse = error),
    /** Something another person did. */
    others(change: () => void) {
      version++;
      change();
      const waiting = held.splice(0);
      for (const read of waiting) if (!read.signal?.aborted) read.resolve(reply());
    },
    addOther: () =>
      people.push({ userId: 'other', name: 'Other', me: false, voted: false, value: null }),
    kick: () => (people = people.filter((person) => !person.me)),
    endForAll: () => (people = []),
    fire(ms: number) {
      const due = timers.filter((timer) => timer.ms === ms);
      for (const timer of due) {
        timers.splice(timers.indexOf(timer), 1);
        timer.run();
      }
      return due.length;
    },
  };
}

async function main() {
  // === Watching ===
  {
    const t = setup();
    assert(!t.channel.getState().live && t.reads() === 0, 'nothing is read until someone watches');
    let changes = 0;
    t.channel.subscribe(() => changes++);
    t.channel.setWatching(true);
    await settle();
    assert(
      t.reads() === 2 && t.held.length === 1,
      'the first read answers at once; the next is held',
    );
    t.others(() => t.addOther());
    await settle();
    assert(
      t.channel.getState().live && t.channel.getState().people.length === 1 && changes === 1,
      'a session someone else starts is seen, and said once',
    );
    assert(!t.channel.getState().joined, 'without this browser being in it');
    assert(t.held.length === 1, 'and another read is held');
    const read = t.held[0];
    t.channel.setWatching(false);
    assert(read.signal?.aborted === true, 'a page nobody is looking at gives up its read');
    t.channel.dispose();
  }

  // === Taking part ===
  {
    const t = setup();
    await t.channel.join();
    assert(t.channel.getState().joined, 'joining is confirmed by the store');
    assert(
      t.timers.some((timer) => timer.ms === POKER_HEARTBEAT_MS),
      'and starts the heartbeat',
    );
    assert(t.fire(POKER_HEARTBEAT_MS) === 1, 'which fires');
    await settle();
    assert(
      t.actions.filter((action) => action.action === 'join').length === 2 &&
        t.timers.some((timer) => timer.ms === POKER_HEARTBEAT_MS),
      'says "still here", and is set again',
    );

    await t.channel.estimate('TICKET-1');
    await t.channel.vote(5);
    const vote = t.actions[t.actions.length - 1];
    assert(
      vote.action === 'vote' && vote.value === 5 && vote.round === 1,
      'a vote names the round it is for',
    );
    assert(
      t.channel.getState().people[0].value === 5,
      "and this person's own vote is in what they see",
    );
    await t.channel.reveal();
    assert(t.channel.getState().revealed, 'revealing is seen');

    await t.channel.leave();
    assert(
      !t.channel.getState().joined && t.actions[t.actions.length - 1].action === 'leave',
      'leaving tells the store',
    );
    assert(!t.timers.some((timer) => timer.ms === POKER_HEARTBEAT_MS), 'and stops the heartbeat');
    t.channel.dispose();
  }

  // === Starting with an action other than "join" ===
  {
    const t = setup();
    await t.channel.estimate('TICKET-9');
    assert(
      t.channel.getState().joined && t.timers.some((timer) => timer.ms === POKER_HEARTBEAT_MS),
      'any action takes part, heartbeat and all',
    );
    t.channel.dispose();
    await settle();
    assert(
      t.actions[t.actions.length - 1].action === 'leave' &&
        t.actions[t.actions.length - 1].keepalive === true,
      'going away while in a session leaves it, in a way that survives the page closing',
    );
  }

  // === Counted out, or ended by someone else ===
  {
    const t = setup();
    t.channel.setWatching(true);
    await t.channel.join();
    await settle();
    t.others(() => t.endForAll());
    await settle();
    assert(!t.channel.getState().live, 'a session ended by someone else is over here too');
    assert(
      t.fire(POKER_HEARTBEAT_MS) === 0,
      'and this browser does not walk back in on the next heartbeat',
    );
    t.channel.dispose();
  }

  // === Refused ===
  {
    const t = setup();
    t.refuseWith(new StoreClientError('This round has been revealed.', 'conflict', 409));
    let reason = '';
    await t.channel.vote(3).catch((error: Error) => (reason = error.message));
    assert(reason === 'This round has been revealed.', "a refused action says the store's reason");
    t.refuseWith(new StoreClientError('No.', 'forbidden', 403));
    t.channel.setWatching(true);
    await settle();
    assert(
      t.reads() === 1 && t.timers.length === 0 && !t.channel.getState().live,
      'someone not allowed to read is told there is no session, and it is not asked again',
    );
    t.channel.dispose();
  }

  // === An older reply arriving late ===
  {
    const t = setup();
    t.channel.setWatching(true);
    await settle();
    const stale = t.held[0];
    await t.channel.estimate('TICKET-1');
    await t.channel.vote(8);
    stale.resolve({
      docId: 'doc',
      version: 1,
      live: true,
      itemId: 'TICKET-1',
      round: 1,
      revealed: false,
      decided: null,
      people: [{ userId: 'me', name: 'Me', me: true, voted: false, value: null }],
      joined: true,
    });
    await settle();
    assert(
      t.channel.getState().people[0].value === 8,
      'a held read answering with an older state does not undo a newer one',
    );
    t.channel.dispose();
  }

  if (failures > 0) console.error(`${failures} failure(s)`);
}

void main();
