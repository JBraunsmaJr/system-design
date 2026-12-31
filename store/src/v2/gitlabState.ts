/**
 * What is kept of a workspace's connection to GitLab besides its token
 * (gitlabToken.ts): how it is set up, and what GitLab last said about the
 * merge requests on its tickets.
 *
 * Two logs beside the workspace's work. That puts what GitLab said in front
 * of everyone in the workspace whoever asked, through every instance of the
 * store and after a restart. It is states, counts, who asked for changes
 * and the name of the source branch, which is not given out.
 */
import type { MergeRequestAnswer } from '../gitlab.ts';
import { workspaceGitlabLogId } from '../documentCatalog.ts';
import type { V2Context } from './context.ts';
import { createEventLog } from './eventLog.ts';
import type { Need, Stage } from './gitlabRules.ts';

export interface GitlabSettings {
  /** What GitLab signs its calls with, sealed. Null until an owner gives it. */
  webhook: {
    sealed: string;
    setAt: string;
    setBy: { userId: string; name: string | null };
  } | null;
  /** Merge requests are linked to the tickets their titles begin with. */
  linkByTitle: boolean;
  /** Tickets are moved as their merge requests are. */
  moveStatus: boolean;
  /** The status for each stage, where an owner chose one. */
  statuses: Partial<Record<Stage, string>>;
}

const NOT_SET: GitlabSettings = {
  webhook: null,
  linkByTitle: false,
  moveStatus: false,
  statuses: {},
};

type SettingsEvent = { t: 'settings'; settings: GitlabSettings };
const settingsLog = createEventLog<SettingsEvent, GitlabSettings>({
  kind: 'gitlab-settings',
  fold: (events) => ({ ...NOT_SET, ...events[events.length - 1]?.settings }),
  snapshot: (settings) => ({ t: 'settings', settings }),
  // One entry only: a secret that was replaced is not kept.
  compactAfter: 1,
});
// Under the token's own prefix, which no document id may start with. No
// workspace has such an id.
const settingsLogId = (workspaceId: string) => workspaceGitlabLogId(`settings:${workspaceId}`);

export const readSettings = async (
  context: V2Context,
  workspaceId: string,
): Promise<GitlabSettings> => (await settingsLog.read(context, settingsLogId(workspaceId))).state;

export const saveSettings = (
  context: V2Context,
  workspaceId: string,
  settings: GitlabSettings,
): Promise<void> =>
  settingsLog.append(context, settingsLogId(workspaceId), { t: 'settings', settings });

/** An answer as it is kept: with the address the ticket has for it. */
export interface SavedAnswer extends MergeRequestAnswer {
  /** When GitLab gave it, as a time. */
  at: number;
  branch?: string;
}
/** A merge request on a ticket, by its key (gitlab.ts, keyOf). */
export interface Pair {
  itemId: string;
  key: string;
}

interface Snapshot {
  answers: SavedAnswer[];
  stale: string[];
  linked: Pair[];
  dismissed: Pair[];
  stages: [string, Stage | null][];
  /** Absent in one written before needs were kept. */
  needs?: [string, Need[]][];
  problem: string | null;
  eventAt: number | null;
  searchedAt: number | null;
}

export interface GitlabState {
  /** By the address on the ticket. */
  answers: Map<string, SavedAnswer>;
  /** Addresses GitLab is to be asked about again however new the answer is:
   * something happened to them and it could not be asked then. */
  stale: Set<string>;
  /** The links that were added for a title. */
  linked: Pair[];
  /** Ones of those a person took away, which are not added again. */
  dismissed: Pair[];
  /** Where each ticket's merge requests last put it. */
  stages: Map<string, Stage | null>;
  /** What each ticket's merge requests need of whoever has it. */
  needs: Map<string, Need[]>;
  /** Why GitLab could not be asked, the last time it was. */
  problem: string | null;
  /** When GitLab last called. */
  eventAt: number | null;
  /** When titles were last searched. */
  searchedAt: number | null;
}

export type GitlabEvent =
  | { t: 'answers'; answers: SavedAnswer[] }
  | { t: 'forget'; urls: string[] }
  | { t: 'stale'; urls: string[] }
  | { t: 'linked'; pairs: Pair[] }
  | { t: 'unlinked'; pairs: Pair[]; dismissed: boolean }
  | { t: 'stages'; stages: [string, Stage | null][]; all?: boolean }
  | { t: 'needs'; needs: [string, Need[]][] }
  | { t: 'said'; problem?: string | null; eventAt?: number; searchedAt?: number }
  /** The token is another one: what the last was told is not its to give. */
  | { t: 'clear' }
  | { t: 'snapshot'; state: Snapshot };

const samePair = (a: Pair) => (b: Pair) => a.itemId === b.itemId && a.key === b.key;

function fold(events: GitlabEvent[]): GitlabState {
  let state: GitlabState = {
    answers: new Map(),
    stale: new Set(),
    linked: [],
    dismissed: [],
    stages: new Map(),
    needs: new Map(),
    problem: null,
    eventAt: null,
    searchedAt: null,
  };
  for (const event of events) {
    switch (event.t) {
      case 'snapshot':
        state = {
          ...event.state,
          answers: new Map(event.state.answers.map((answer) => [answer.url, answer])),
          stale: new Set(event.state.stale),
          linked: [...event.state.linked],
          dismissed: [...event.state.dismissed],
          stages: new Map(event.state.stages),
          needs: new Map(event.state.needs),
        };
        break;
      case 'answers':
        for (const answer of event.answers) {
          state.answers.set(answer.url, answer);
          state.stale.delete(answer.url);
        }
        break;
      case 'forget':
        for (const url of event.urls) {
          state.answers.delete(url);
          state.stale.delete(url);
        }
        break;
      case 'stale':
        for (const url of event.urls) state.stale.add(url);
        break;
      case 'linked':
        state.linked.push(...event.pairs.filter((pair) => !state.linked.some(samePair(pair))));
        break;
      case 'unlinked': {
        const gone = (pair: Pair) => event.pairs.some(samePair(pair));
        state.linked = state.linked.filter((pair) => !gone(pair));
        if (event.dismissed) state.dismissed.push(...event.pairs);
        break;
      }
      case 'stages':
        if (event.all) state.stages.clear();
        for (const [itemId, stage] of event.stages) state.stages.set(itemId, stage);
        break;
      case 'needs':
        for (const [itemId, needs] of event.needs) {
          if (needs.length > 0) state.needs.set(itemId, needs);
          else state.needs.delete(itemId);
        }
        break;
      case 'said':
        if (event.problem !== undefined) state.problem = event.problem;
        if (event.eventAt !== undefined) state.eventAt = event.eventAt;
        if (event.searchedAt !== undefined) state.searchedAt = event.searchedAt;
        break;
      case 'clear':
        state.answers.clear();
        state.stale.clear();
        state.problem = null;
        state.searchedAt = null;
        break;
    }
  }
  return state;
}

const stateLog = createEventLog<GitlabEvent, GitlabState>({
  kind: 'gitlab-state',
  fold,
  snapshot: (state) => ({
    t: 'snapshot',
    state: {
      ...state,
      answers: [...state.answers.values()],
      stale: [...state.stale],
      stages: [...state.stages],
      needs: [...state.needs],
    },
  }),
  compactAfter: 100,
});
const stateLogId = (workspaceId: string) => workspaceGitlabLogId(`state:${workspaceId}`);

export const readState = (
  context: V2Context,
  workspaceId: string,
): Promise<{ version: number; state: GitlabState }> =>
  stateLog.read(context, stateLogId(workspaceId));

export const stateVersion = (context: V2Context, workspaceId: string): Promise<number> =>
  stateLog.version(context, stateLogId(workspaceId));

export const changeState = (
  context: V2Context,
  workspaceId: string,
  ...events: GitlabEvent[]
): Promise<void> => stateLog.append(context, stateLogId(workspaceId), ...events);
