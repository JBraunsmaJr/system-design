/**
 * Which member of a workspace's team each signed-in person is, for React:
 * putting people on the team, knowing which member is the person here,
 * letting an owner correct it, and moving work off merged members. The
 * rules are in workspaceTeam.ts.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { mergedMemberUpdates } from '../../domain/requirements/mergedMembers.ts';
import type { TeamDocument } from '../../domain/timeline/teamTypes.ts';
import type { RequirementsStore } from '../stores/requirementsStore.ts';
import type { TrustedStoreClient } from './trustedStoreClient.ts';
import {
  accountLinks,
  duplicateMemberOf,
  linkAccount,
  NO_ACCOUNT_LINKS,
  type AccountLinks,
  type WorkspacePerson,
  type WorkspaceTeam,
} from './workspaceTeam.ts';

export interface WorkspacePeople {
  workspaceId: string;
  myUserId: string;
  list: WorkspacePerson[];
}

/**
 * The people who can change this workspace's documents: whoever is signed in
 * here, and everyone added to the workspace by name as an editor or owner.
 * People who have their role through a group are not listed by the store, so
 * each of them joins the team when they first open the workspace or one of
 * its documents. Null until known.
 */
export function useWorkspacePeople(
  client: TrustedStoreClient | null,
  workspaceId: string | null,
): WorkspacePeople | null {
  const [people, setPeople] = useState<WorkspacePeople | null>(null);
  useEffect(() => {
    if (!client || !workspaceId) return;
    let canceled = false;
    void Promise.all([client.me(), client.listMembers(workspaceId).catch(() => ({ members: [] }))])
      .then(([me, { members }]) => {
        if (canceled) return;
        const list: WorkspacePerson[] = [me.user];
        for (const member of members) {
          if (member.role !== 'viewer' && member.userId !== me.user.userId) list.push(member);
        }
        setPeople({ workspaceId, myUserId: me.user.userId, list });
      })
      .catch(() => {
        // Unreachable: they join the team the next time it is opened.
      });
    return () => {
      canceled = true;
    };
  }, [client, workspaceId]);
  return people?.workspaceId === workspaceId ? people : null;
}

const neverChanges = () => () => {};
const noLinks = () => NO_ACCOUNT_LINKS;

export function useAccountLinks(team: WorkspaceTeam | null): AccountLinks {
  const links = useMemo(() => (team ? accountLinks(team.doc) : null), [team]);
  return useSyncExternalStore(
    links ? links.subscribe : neverChanges,
    links ? links.getSnapshot : noLinks,
  );
}

/** Which member of the team is the person signed in here, if any. */
export function useMyMemberId(
  links: AccountLinks,
  team: TeamDocument,
  people: WorkspacePeople | null,
): string | null {
  const recorded = people ? links.memberOf.get(people.myUserId) : undefined;
  return recorded !== undefined && team.members.some((m) => m.id === recorded) ? recorded : null;
}

/**
 * Gives what a merged member had to who they turned out to be, in a store
 * whose items may still name them: now, and when a change made elsewhere
 * brings the old name back.
 */
export function useMergedMembers(
  merged: ReadonlyMap<string, string>,
  /** Unwrapped: this is not an undo step. */
  store: RequirementsStore | null,
  canChange: boolean,
): void {
  useEffect(() => {
    if (!store || !canChange || merged.size === 0) return;
    let queued = false;
    let closed = false;
    // Not inside the change being told about.
    const soon = () => {
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        if (closed) return;
        const updates = mergedMemberUpdates(store.getSnapshot().items, merged);
        if (updates.length > 0) store.updateItems(updates);
      });
    };
    soon();
    const stop = store.subscribe(soon);
    return () => {
      closed = true;
      stop();
    };
  }, [merged, store, canChange]);
}

/** Where a team's accounts come from, for the Team page. */
export interface TeamAccountsSource {
  client: TrustedStoreClient;
  team: WorkspaceTeam;
  /** An owner of the workspace, once its team has arrived. */
  canLink: boolean;
}

export interface TeamAccount {
  userId: string;
  name: string;
  /** The person signed in here. */
  me: boolean;
  /** Which member it is now, or null for nobody. */
  memberId: string | null;
}

export interface TeamAccounts {
  /** Everyone known to use the workspace, by name. */
  list: TeamAccount[];
  canLink: boolean;
  /** The member who would be merged away by `link`, to ask about first. */
  duplicateOf(userId: string, memberId: string): string | null;
  link(userId: string, memberId: string | null): void;
}

/** Null where there are no accounts to show: a document's own team, or a
 * store that could not say who uses the workspace. */
export function useTeamAccounts(
  source: TeamAccountsSource | null,
  members: TeamDocument['members'],
): TeamAccounts | null {
  const client = source?.client ?? null;
  const team = source?.team ?? null;
  const canLink = source?.canLink ?? false;
  const links = useAccountLinks(team);
  const [known, setKnown] = useState<{
    team: WorkspaceTeam;
    people: { userId: string; displayName: string; me: boolean }[];
  } | null>(null);
  useEffect(() => {
    if (!client || !team) return;
    const controller = new AbortController();
    client.mentionablePeople({ workspaceId: team.workspaceId }, controller.signal).then(
      (people) => setKnown({ team, people }),
      () => {},
    );
    return () => controller.abort();
  }, [client, team]);

  const list = useMemo<TeamAccount[] | null>(() => {
    if (!known || known.team !== team) return null;
    const onTeam = new Set(members.map((member) => member.id));
    const memberOf = (userId: string) => {
      const memberId = links.memberOf.get(userId);
      return memberId !== undefined && onTeam.has(memberId) ? memberId : null;
    };
    const seen = new Set(known.people.map((person) => person.userId));
    return [
      ...known.people.map(({ userId, displayName, me }) => ({
        userId,
        name: displayName,
        me,
        memberId: memberOf(userId),
      })),
      // Someone who has not come for a long time is still who they were.
      ...[...links.memberOf.keys()]
        .filter((userId) => !seen.has(userId) && memberOf(userId) !== null)
        .map((userId) => ({
          userId,
          name: 'Someone not here lately',
          me: false,
          memberId: memberOf(userId),
        })),
    ];
  }, [known, team, members, links]);

  const duplicateOf = useCallback(
    (userId: string, memberId: string) =>
      team
        ? (duplicateMemberOf(team.doc, team.store.getSnapshot(), userId, memberId)?.name ?? null)
        : null,
    [team],
  );
  const link = useCallback(
    (userId: string, memberId: string | null) => {
      if (team && canLink) linkAccount(team.doc, team.store, userId, memberId);
    },
    [team, canLink],
  );
  return useMemo(
    () => (list ? { list, canLink, duplicateOf, link } : null),
    [list, canLink, duplicateOf, link],
  );
}
