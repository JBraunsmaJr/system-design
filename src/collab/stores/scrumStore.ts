/**
 * What is kept of a workspace's scrums: who has gone today and in what
 * order, whether the order is shuffled, and the team's notes. In the
 * workspace's work (workspaceWork.ts), so everyone in it has the same.
 *
 * Not among what undo tracks (undoManager.ts): Ctrl+Z after a scrum should
 * take back a change to a ticket, not put a person's turn back.
 */
import * as Y from 'yjs';
import type { ScrumNote, ScrumRound } from '../../domain/timeline/scrum.ts';

export interface ScrumState {
  shuffle: boolean;
  /** Oldest first. */
  rounds: readonly ScrumRound[];
  notes: readonly ScrumNote[];
}

export interface ScrumStore {
  getSnapshot(): ScrumState;
  subscribe(listener: () => void): () => void;
  setShuffle(shuffle: boolean): void;
  /** Starts a day's scrum, in place of one already there. */
  startRound(round: ScrumRound): void;
  /** Nothing happens for a day that has no scrum. */
  setOrder(date: string, order: readonly string[]): void;
  setCurrent(date: string, current: string): void;
  setGone(date: string, memberId: string, gone: boolean): void;
  addNote(text: string): void;
  setNoteDone(id: string, done: boolean): void;
  removeNote(id: string): void;
  destroy(): void;
}

/** Days of progress kept. Only the last is ever looked back at. */
const ROUNDS_KEPT = 10;
export const MAX_NOTE = 1000;
/** Each person who has gone is a key of their own, so that two presenters
 * marking different people do not undo each other. */
const GONE = 'gone:';

export function createYjsScrumStore(doc: Y.Doc): ScrumStore {
  const settings = doc.getMap<unknown>('scrumSettings');
  const rounds = doc.getMap<Y.Map<unknown>>('scrumRounds');
  const notes = doc.getMap<Y.Map<unknown>>('scrumNotes');

  const build = (): ScrumState => ({
    shuffle: settings.get('shuffle') === true,
    rounds: [...rounds]
      .flatMap(([date, round]): ScrumRound[] => {
        const startedAt = round.get('startedAt');
        const order = round.get('order');
        const current = round.get('current');
        if (typeof startedAt !== 'string' || !Array.isArray(order)) return [];
        return [
          {
            date,
            startedAt,
            order: order.filter((id): id is string => typeof id === 'string'),
            gone: [...round.keys()]
              .filter((key) => key.startsWith(GONE))
              .map((key) => key.slice(GONE.length)),
            current: typeof current === 'string' ? current : null,
          },
        ];
      })
      .sort((a, b) => a.date.localeCompare(b.date)),
    notes: [...notes].flatMap(([id, note]): ScrumNote[] => {
      const text = note.get('text');
      const createdAt = note.get('createdAt');
      const doneAt = note.get('doneAt');
      if (typeof text !== 'string' || typeof createdAt !== 'string') return [];
      return [{ id, text, createdAt, ...(typeof doneAt === 'string' ? { doneAt } : {}) }];
    }),
  });

  let cached = build();
  const listeners = new Set<() => void>();
  const changed = () => {
    cached = build();
    for (const listener of listeners) listener();
  };
  const observed = [settings, rounds, notes];
  for (const target of observed) target.observeDeep(changed);

  return {
    getSnapshot: () => cached,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setShuffle: (shuffle) => void settings.set('shuffle', shuffle),
    startRound(round) {
      doc.transact(() => {
        const made = new Y.Map<unknown>();
        made.set('startedAt', round.startedAt);
        made.set('order', [...round.order]);
        if (round.current !== null) made.set('current', round.current);
        for (const id of round.gone) made.set(`${GONE}${id}`, true);
        rounds.set(round.date, made);
        const old = [...rounds.keys()].sort().slice(0, -ROUNDS_KEPT);
        for (const date of old) rounds.delete(date);
      });
    },
    setOrder: (date, order) => void rounds.get(date)?.set('order', [...order]),
    setCurrent: (date, current) => void rounds.get(date)?.set('current', current),
    setGone(date, memberId, gone) {
      const round = rounds.get(date);
      if (gone) round?.set(`${GONE}${memberId}`, true);
      else round?.delete(`${GONE}${memberId}`);
    },
    addNote(text) {
      const clean = text.trim().slice(0, MAX_NOTE);
      if (clean === '') return;
      doc.transact(() => {
        const note = new Y.Map<unknown>();
        note.set('text', clean);
        note.set('createdAt', new Date().toISOString());
        notes.set(`n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, note);
      });
    },
    setNoteDone(id, done) {
      const note = notes.get(id);
      if (done) note?.set('doneAt', new Date().toISOString());
      else note?.delete('doneAt');
    },
    removeNote: (id) => void notes.delete(id),
    destroy() {
      listeners.clear();
      for (const target of observed.splice(0)) target.unobserveDeep(changed);
    },
  };
}
