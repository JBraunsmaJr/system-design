import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ScrumStore } from '../../../collab/stores/scrumStore';
import { type MergeRequestAnswers, NO_ANSWERS } from '../../../domain/requirements/mergeRequests';
import type { RequirementsDocument } from '../../../domain/requirements/requirementsTypes';
import { loadPlanBoardPrefs, savePlanBoardPrefs } from '../../../domain/timeline/planBoardPrefs';
import { type ProgramIncrement, todayISO } from '../../../domain/timeline/programIncrements';
import {
  computeScrumBoard,
  lastScrumAt,
  nextPerson,
  orderForTeam,
  previousPerson,
  reorderRemaining,
  type ScrumMode,
  startingOrder,
  stuckTickets,
  ticketsOf,
  timeOffOn,
  WRAP_UP,
} from '../../../domain/timeline/scrum';
import type { ScrumPosition } from '../../../domain/timeline/scrumLive';
import type { TeamDocument } from '../../../domain/timeline/teamTypes';

const TICK_MS = 60_000;

/**
 * A scrum in this browser: where it is, and moving through it. Who has gone
 * and in what order is the workspace's (scrumStore.ts). Someone who may only
 * view moves through it too, and marks nobody; nor does anyone while someone
 * else is presenting it, who does the marking.
 *
 * `follow` is where that presenter is, while this browser goes along: it is
 * taken there on every move of theirs. Moving here calls `onStep`, and what
 * is shown stays put when `follow` goes.
 */
export function useScrum({
  store,
  canEdit,
  isPresentedByOther = false,
  follow = null,
  onStep,
  requirements,
  programIncrements,
  team,
  documentId,
  mergeRequests = NO_ANSWERS,
}: {
  store: ScrumStore;
  canEdit: boolean;
  isPresentedByOther?: boolean;
  follow?: ScrumPosition | null;
  onStep?: () => void;
  requirements: RequirementsDocument;
  programIncrements: readonly ProgramIncrement[];
  team: TeamDocument;
  documentId?: string;
  mergeRequests?: MergeRequestAnswers;
}) {
  const { shuffle, rounds, notes } = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  // Left open overnight, it is the next day's scrum in the morning.
  const [clock, setClock] = useState(() => ({ today: todayISO(), now: Date.now() }));
  useEffect(() => {
    const timer = setInterval(() => setClock({ today: todayISO(), now: Date.now() }), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const { today, now } = clock;

  const [mode, setModeState] = useState<ScrumMode>(
    () => loadPlanBoardPrefs(documentId).scrumMode ?? 'status',
  );
  const setMode = useCallback(
    (next: ScrumMode) => {
      setModeState(next);
      savePlanBoardPrefs(documentId, { scrumMode: next });
      onStep?.();
    },
    [documentId, onStep],
  );

  const since = useMemo(() => lastScrumAt(rounds, today, team), [rounds, today, team]);
  const board = useMemo(
    () =>
      computeScrumBoard({
        requirements,
        programIncrements,
        team,
        today,
        now,
        since,
        mergeRequests,
      }),
    [requirements, programIncrements, team, today, now, since, mergeRequests],
  );

  const { members } = team;
  const round = rounds.find((candidate) => candidate.date === today) ?? null;
  const order = useMemo(
    () => (round ? orderForTeam(round.order, members) : startingOrder(members, shuffle, today)),
    [round, members, shuffle, today],
  );
  const gone = useMemo(() => new Set(round?.gone ?? []), [round]);
  const away = useMemo(
    () =>
      new Map(
        members.flatMap((member) => {
          const off = timeOffOn(member, today);
          return off > 0 ? [[member.id, off] as const] : [];
        }),
      ),
    [members, today],
  );
  const stuckCount = useMemo(
    () =>
      new Map(
        members.map((member) => [member.id, stuckTickets(ticketsOf(board, member.id)).length]),
      ),
    [members, board],
  );
  const isSkipped = (memberId: string) =>
    (away.get(memberId) ?? 0) >= 1 || (mode === 'stuck' && !stuckCount.get(memberId));

  // Where this browser is, once it has moved. Until then, where the scrum is.
  const [position, setPosition] = useState<{ day: string; at: string } | null>(null);
  const [followed, setFollowed] = useState<ScrumPosition | null>(null);
  if (follow !== followed) {
    setFollowed(follow);
    if (follow) {
      setPosition({ day: today, at: follow.at });
      setModeState(follow.mode);
    }
  }
  const isStop = (at: string | null | undefined): at is string =>
    at === WRAP_UP || (typeof at === 'string' && order.includes(at));
  const moved = position?.day === today ? position.at : null;
  const current = isStop(moved)
    ? moved
    : isStop(round?.current)
      ? round.current
      : (nextPerson(order, null, gone, isSkipped) ?? WRAP_UP);

  const marks = canEdit && !isPresentedByOther;
  const goTo = (at: string) => {
    onStep?.();
    setPosition({ day: today, at });
    if (marks && round) store.setCurrent(today, at);
  };
  // Someone who marks nobody goes once through the order.
  const passed = marks ? gone : new Set([...gone, ...order.slice(0, order.indexOf(current) + 1)]);
  const upNext =
    current === WRAP_UP && !marks
      ? null
      : nextPerson(order, current === WRAP_UP ? null : current, passed, isSkipped);
  const next = () => {
    if (current === WRAP_UP) {
      if (upNext) goTo(upNext);
      return;
    }
    const target = upNext ?? WRAP_UP;
    if (marks) {
      if (round) store.setGone(today, current, true);
      else {
        store.startRound({
          date: today,
          startedAt: new Date().toISOString(),
          order,
          gone: [current],
          current: target,
        });
      }
    }
    goTo(target);
  };
  const before = previousPerson(order, current, isSkipped);
  const back = () => {
    if (before) goTo(before);
  };

  const setShuffle = (on: boolean) => {
    store.setShuffle(on);
    if (round)
      store.setOrder(today, reorderRemaining(order, new Set([...gone, current]), members, on));
    // Nobody has gone: it starts with whoever is first now.
    else setPosition(null);
  };
  const startOver = () => {
    store.startRound({
      date: today,
      startedAt: new Date().toISOString(),
      order: reorderRemaining([], new Set(), members, shuffle),
      gone: [],
      current: null,
    });
    setPosition(null);
  };

  return {
    today,
    notes,
    board,
    mode,
    setMode,
    shuffle,
    setShuffle,
    order,
    gone,
    away,
    stuckCount,
    isSkipped,
    current,
    goTo,
    upNext,
    next,
    canGoBack: before !== null,
    back,
    clearGone: (memberId: string) => store.setGone(today, memberId, false),
    hasStarted: round !== null && round.gone.length > 0,
    startOver,
  };
}
