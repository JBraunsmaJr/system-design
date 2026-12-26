/**
 * What a program increment is for, and the order its work can be done in
 * (Plan > Breakdown). Pure.
 *
 * Two questions, kept apart. Down is "part of": an objective, the epics
 * that deliver it, their work items, all by the "Parent of" relationship.
 * Across is "comes first": work is in a later column than anything it waits
 * on under the same objective, whichever epic that is in (dependencyGraph.ts).
 *
 *  - Everything appears once, so nothing is counted twice. An epic under two
 *    objectives is shown under the first; the other says where it is.
 *  - A sub-epic is a group of its own, after the epic it is part of.
 *  - Work outside the increment being looked at is there for context: it is
 *    marked as not `here`, and no count includes it.
 *  - Waiting for a blocker is ordinary. A problem is work started before its
 *    blocker was finished, or planned for a sprint the blocker will not be
 *    finished by.
 *  - Work under no objective is listed apart. It is not an error: upkeep
 *    and bugs often serve none.
 *
 * Dropped work is left out, as it is from the dependency graph.
 */
import {
  isObjectiveItem,
  objectivePiIdOf,
  summarizeObjectives,
} from '../requirements/objectives.ts';
import {
  buildHierarchyIndex,
  type HierarchyIndex,
  isEpicItem,
} from '../requirements/requirementsHierarchy.ts';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes.ts';
import { DEFAULT_WORKFLOW, type Workflow } from '../requirements/workflow.ts';
import { computeDependencyGraph, type DependencyNode } from './dependencyGraph.ts';
import { computeSprintDateRanges, type ProgramIncrement } from './programIncrements.ts';
import { describeConflictBriefly, findScheduleConflicts } from './scheduleConflicts.ts';

export type BreakdownState = 'done' | 'in-progress' | 'ready' | 'blocked';

export interface BreakdownProblem {
  kind: 'started-early' | 'planned-early';
  /** The blockers it is about. */
  blockerIds: string[];
  text: string;
}

export interface BreakdownTicket {
  item: RequirementItem;
  state: BreakdownState;
  /** Blockers that are not finished. */
  openBlockerIds: string[];
  problem: BreakdownProblem | null;
  /** Whether it is planned in the increment being looked at. */
  here: boolean;
  /** Its sprint's name, with its increment's when that is another one. */
  when: string | null;
}

export interface PlacedTicket extends BreakdownTicket {
  column: number;
  row: number;
}

export interface BreakdownProgress {
  total: number;
  done: number;
  points: number;
  donePoints: number;
}

export interface BreakdownGroup {
  key: string;
  /** Null for work directly under an objective, or under no epic. */
  epic: RequirementItem | null;
  /** 0 for an epic, 1 for a sub-epic of it, and so on. */
  depth: number;
  /** Work with blocking links, in the order it can be done. */
  ordered: PlacedTicket[];
  columns: number;
  /** Work with none. */
  anyOrder: BreakdownTicket[];
  /** Of the work here, that of its sub-epics included. */
  progress: BreakdownProgress;
  /** Of the work here in this group itself. */
  blocked: number;
  problems: number;
  /** Also part of this, and shown where it was met first. */
  elsewhere: SharedItem[];
}

export interface SharedItem {
  item: RequirementItem;
  /** The objective or epic it is shown under. */
  underId: string;
}

export interface BreakdownObjective {
  objective: RequirementItem;
  groups: BreakdownGroup[];
  elsewhere: SharedItem[];
  progress: BreakdownProgress;
}

export interface UntiedGroup extends BreakdownGroup {
  /** Objectives of other increments it is under. */
  otherObjectives: RequirementItem[];
}

export type BreakdownEdgeKind = 'problem' | 'waiting' | 'done';

export interface BreakdownEdge {
  blockerId: string;
  blockedId: string;
  kind: BreakdownEdgeKind;
  /** Whether its two ends are in different groups. */
  crosses: boolean;
}

export interface Breakdown {
  objectives: BreakdownObjective[];
  untied: UntiedGroup[];
  edges: BreakdownEdge[];
  /** Items in, or waiting on, a circle of blocking links. */
  inCycle: string[];
}

export interface BreakdownOptions {
  requirements: RequirementsDocument;
  programIncrements: readonly ProgramIncrement[];
  /** The increment to look at; null for all of them. */
  piId: string | null;
  workflow?: Workflow;
  hideDone?: boolean;
  /** Only what is blocked or a problem, with what it waits on. */
  onlyBlocked?: boolean;
}

const NO_PROGRESS: BreakdownProgress = { total: 0, done: 0, points: 0, donePoints: 0 };

function addProgress(a: BreakdownProgress, b: BreakdownProgress): BreakdownProgress {
  return {
    total: a.total + b.total,
    done: a.done + b.done,
    points: a.points + b.points,
    donePoints: a.donePoints + b.donePoints,
  };
}

function progressOf(tickets: readonly BreakdownTicket[]): BreakdownProgress {
  let progress = NO_PROGRESS;
  for (const { here, state, item } of tickets) {
    if (!here) continue;
    const points = item.points ?? 0;
    const done = state === 'done';
    progress = addProgress(progress, {
      total: 1,
      done: done ? 1 : 0,
      points,
      donePoints: done ? points : 0,
    });
  }
  return progress;
}

/** A group before it is laid out: what is in it. */
interface Gathered {
  key: string;
  epic: RequirementItem | null;
  depth: number;
  ids: string[];
  elsewhere: SharedItem[];
}

/** Walks down from objectives and epics, putting each item in one place. */
function gatherer(
  doc: RequirementsDocument,
  index: HierarchyIndex,
  isWork: (id: string) => boolean,
) {
  const itemById = new Map(doc.items.map((item) => [item.id, item]));
  /** Everything met so far -> what it is shown under. */
  const placed = new Map<string, string>();

  function epic(item: RequirementItem, depth: number, underId: string, out: Gathered[]): void {
    placed.set(item.id, underId);
    const group: Gathered = { key: item.id, epic: item, depth, ids: [], elsewhere: [] };
    out.push(group);
    below(item.id, item.id, group, depth + 1, out, group.elsewhere);
  }

  /** What is under `parentId`: work into `group`, epics as groups after it. */
  function below(
    parentId: string,
    underId: string,
    group: Gathered,
    epicDepth: number,
    out: Gathered[],
    elsewhere: SharedItem[],
  ): void {
    for (const id of index.childrenByParentId.get(parentId) ?? []) {
      const item = itemById.get(id);
      if (!item || isObjectiveItem(doc, item)) continue;
      const epicItem = isEpicItem(doc, item);
      const already = placed.get(id);
      if (already !== undefined) {
        if (already !== underId && id !== underId && (epicItem || isWork(id))) {
          elsewhere.push({ item, underId: already });
        }
        continue;
      }
      if (epicItem) {
        epic(item, epicDepth, underId, out);
        continue;
      }
      // Work, or something between an epic and its work: a requirement.
      placed.set(id, underId);
      if (isWork(id)) group.ids.push(id);
      below(id, underId, group, epicDepth, out, elsewhere);
    }
  }

  return { placed, epic, below };
}

/** The objectives above an item, at any height. */
function objectivesAbove(
  doc: RequirementsDocument,
  index: HierarchyIndex,
  itemById: ReadonlyMap<string, RequirementItem>,
  id: string,
): RequirementItem[] {
  const seen = new Set([id]);
  const queue = [id];
  const found: RequirementItem[] = [];
  while (queue.length > 0) {
    for (const parentId of index.parentsByChildId.get(queue.pop()!) ?? []) {
      if (seen.has(parentId)) continue;
      seen.add(parentId);
      queue.push(parentId);
      const parent = itemById.get(parentId);
      if (parent && isObjectiveItem(doc, parent)) found.push(parent);
    }
  }
  return found;
}

/**
 * Columns and rows. The column is a ticket's rank: the length of the longest
 * chain under its objective that has to come first. A ticket goes on the row of what it
 * waits on when that is free, so that a chain reads straight across.
 */
function placeInOrder(
  nodeById: ReadonlyMap<string, DependencyNode>,
  tickets: readonly BreakdownTicket[],
): { placed: PlacedTicket[]; columns: number } {
  const rowOf = new Map<string, number>();
  const placed: PlacedTicket[] = [];
  const columns = Math.max(0, ...tickets.map((t) => (nodeById.get(t.item.id)?.rank ?? 0) + 1));
  for (let column = 0; column < columns; column++) {
    const taken = new Set<number>();
    const inColumn = tickets
      .filter((ticket) => nodeById.get(ticket.item.id)?.rank === column)
      .map((ticket) => {
        const rows = nodeById
          .get(ticket.item.id)!
          .blockerIds.map((id) => rowOf.get(id))
          .filter((row): row is number => row !== undefined);
        return { ticket, wanted: rows.length > 0 ? Math.min(...rows) : 0 };
      })
      .sort((a, b) => a.wanted - b.wanted);
    for (const { ticket, wanted } of inColumn) {
      let row = wanted;
      while (taken.has(row)) row++;
      taken.add(row);
      rowOf.set(ticket.item.id, row);
      placed.push({ ...ticket, column, row });
    }
  }
  return { placed, columns };
}

export function computeBreakdown(options: BreakdownOptions): Breakdown {
  const { requirements: doc, programIncrements, piId, hideDone, onlyBlocked } = options;
  const workflow = options.workflow ?? DEFAULT_WORKFLOW;
  const graph = computeDependencyGraph(doc, workflow);
  const nodeById = new Map(graph.nodes.map((node) => [node.item.id, node]));
  const itemById = new Map(doc.items.map((item) => [item.id, item]));
  const index = buildHierarchyIndex(doc);

  // --- Each work item on its own ---
  const sprintById = new Map<
    string,
    { name: string; pi: ProgramIncrement; range: { startDate: string; endDate: string } }
  >();
  for (const pi of programIncrements) {
    const ranges = computeSprintDateRanges(pi);
    pi.sprints.forEach((sprint, i) =>
      sprintById.set(sprint.id, { name: sprint.name, pi, range: ranges[i] }),
    );
  }
  const rangeByItemId = new Map<string, { startDate: string; endDate: string }>();
  for (const { item } of graph.nodes) {
    const sprint = item.sprintId ? sprintById.get(item.sprintId) : undefined;
    if (sprint) rangeByItemId.set(item.id, sprint.range);
  }
  const isDone = (id: string) => nodeById.get(id)?.state === 'done';
  const lateBlockers = new Map<string, { ids: string[]; text: string }>();
  for (const conflict of findScheduleConflicts(
    doc.items,
    doc.relationships,
    doc.relationshipTypes,
    doc.itemTypes,
    rangeByItemId,
  )) {
    // One in the same sprint can still be done first.
    if (conflict.severity !== 'blocked') continue;
    if (!nodeById.has(conflict.blocker.id) || isDone(conflict.blocker.id)) continue;
    const known = lateBlockers.get(conflict.item.id);
    if (known) known.ids.push(conflict.blocker.id);
    else {
      lateBlockers.set(conflict.item.id, {
        ids: [conflict.blocker.id],
        text: describeConflictBriefly(conflict),
      });
    }
  }

  const ticketOf = (node: DependencyNode): BreakdownTicket => {
    const { item } = node;
    const openBlockerIds = [...new Set(node.blockerIds)].filter((id) => !isDone(id));
    const late = lateBlockers.get(item.id);
    let problem: BreakdownProblem | null = null;
    if (node.isBlockedDespiteProgress) {
      problem = {
        kind: 'started-early',
        blockerIds: openBlockerIds,
        text: `Started before ${openBlockerIds.join(', ')} was finished`,
      };
    } else if (node.state === 'locked' && late) {
      problem = { kind: 'planned-early', blockerIds: late.ids, text: late.text };
    }
    const sprint = item.sprintId ? sprintById.get(item.sprintId) : undefined;
    const here = piId === null || sprint?.pi.id === piId;
    return {
      item,
      state: node.state === 'locked' ? 'blocked' : node.state === 'unlocked' ? 'ready' : node.state,
      openBlockerIds: node.state === 'done' ? [] : openBlockerIds,
      problem,
      here,
      when: sprint ? (here ? sprint.name : `${sprint.pi.name} · ${sprint.name}`) : null,
    };
  };
  const tickets = new Map(graph.nodes.map((node) => [node.item.id, ticketOf(node)]));

  // --- What the filters leave ---
  const wanted = new Set<string>();
  for (const [id, ticket] of tickets) {
    if (!onlyBlocked) wanted.add(id);
    else if (ticket.here && (ticket.state === 'blocked' || ticket.problem)) {
      wanted.add(id);
      for (const blockerId of ticket.openBlockerIds) wanted.add(blockerId);
    }
  }
  if (hideDone) for (const id of [...wanted]) if (isDone(id)) wanted.delete(id);

  // --- Where each goes ---
  const linked = new Set(graph.edges.flatMap((edge) => [edge.fromItemId, edge.toItemId]));
  const gather = gatherer(doc, index, (id) => tickets.has(id));
  const groupOf = new Map<string, string>();

  const layOut = (gathered: Gathered[]): BreakdownGroup[] => {
    const own = gathered.map((group) => group.ids.map((id) => tickets.get(id)!));
    // Ranked together, so that the columns of its epics line up.
    const items = own.flat().flatMap(({ item }) => (wanted.has(item.id) ? [item] : []));
    const ranked = new Map(
      computeDependencyGraph({ ...doc, items }, workflow).nodes.map((n) => [n.item.id, n]),
    );
    return gathered
      .map((group, i): BreakdownGroup => {
        let progress = progressOf(own[i]);
        for (let j = i + 1; group.epic && j < gathered.length; j++) {
          if (gathered[j].depth <= group.depth) break;
          progress = addProgress(progress, progressOf(own[j]));
        }
        const shown = own[i].filter((ticket) => wanted.has(ticket.item.id));
        for (const ticket of shown) groupOf.set(ticket.item.id, group.key);
        const { placed, columns } = placeInOrder(
          ranked,
          shown.filter((ticket) => linked.has(ticket.item.id)),
        );
        const here = own[i].filter((ticket) => ticket.here);
        return {
          key: group.key,
          epic: group.epic,
          depth: group.depth,
          ordered: placed,
          columns,
          anyOrder: shown.filter((ticket) => !linked.has(ticket.item.id)),
          progress,
          blocked: here.filter((ticket) => ticket.openBlockerIds.length > 0).length,
          problems: here.filter((ticket) => ticket.problem !== null).length,
          elsewhere: group.elsewhere,
        };
      })
      .filter((group) => !onlyBlocked || group.ordered.length + group.anyOrder.length > 0);
  };

  const existingPiIds = new Set(programIncrements.map((pi) => pi.id));
  const objectiveItems =
    piId !== null
      ? summarizeObjectives(doc, piId).objectives
      : [
          ...programIncrements.flatMap((pi) => summarizeObjectives(doc, pi.id).objectives),
          ...doc.items.filter(
            (item) => isObjectiveItem(doc, item) && !objectivePiIdOf(item, existingPiIds),
          ),
        ];

  const objectives = objectiveItems
    .map((objective): BreakdownObjective => {
      const direct: Gathered = {
        key: `direct:${objective.id}`,
        epic: null,
        depth: 0,
        ids: [],
        elsewhere: [],
      };
      const epics: Gathered[] = [];
      gather.below(objective.id, objective.id, direct, 0, epics, direct.elsewhere);
      const gathered = direct.ids.length > 0 ? [direct, ...epics] : epics;
      return {
        objective,
        groups: layOut(gathered),
        elsewhere: direct.elsewhere,
        progress: gathered.reduce(
          (sum, group) => addProgress(sum, progressOf(group.ids.map((id) => tickets.get(id)!))),
          NO_PROGRESS,
        ),
      };
    })
    .filter((section) => !onlyBlocked || section.groups.length > 0);

  // Epics under no objective shown: those at the top first, so that a
  // sub-epic comes after its own; then any only reachable through a circle.
  const epics = doc.items.filter((item) => isEpicItem(doc, item));
  const isSubEpic = (item: RequirementItem) =>
    (index.parentsByChildId.get(item.id) ?? []).some((id) => {
      const parent = itemById.get(id);
      return parent !== undefined && isEpicItem(doc, parent);
    });
  const untiedEpics: Gathered[] = [];
  for (const item of [...epics.filter((e) => !isSubEpic(e)), ...epics.filter(isSubEpic)]) {
    if (!gather.placed.has(item.id)) gather.epic(item, 0, '', untiedEpics);
  }
  const loose: Gathered = {
    key: 'loose',
    epic: null,
    depth: 0,
    ids: [...tickets.keys()].filter((id) => !gather.placed.has(id) && tickets.get(id)!.here),
    elsewhere: [],
  };
  const untied = layOut([...untiedEpics, ...(loose.ids.length > 0 ? [loose] : [])])
    // With one increment chosen, only what has work in it.
    .filter((group) => piId === null || group.progress.total > 0)
    .map((group) => ({
      ...group,
      otherObjectives: group.epic ? objectivesAbove(doc, index, itemById, group.epic.id) : [],
    }));

  // --- The lines between them ---
  const shownIds = new Set(
    [...objectives.flatMap((section) => section.groups), ...untied].flatMap((group) => [
      ...group.ordered.map((ticket) => ticket.item.id),
      ...group.anyOrder.map((ticket) => ticket.item.id),
    ]),
  );
  const seen = new Set<string>();
  const edges: BreakdownEdge[] = [];
  for (const { fromItemId: blockerId, toItemId: blockedId } of graph.edges) {
    const key = `${blockerId}>${blockedId}`;
    if (seen.has(key) || !shownIds.has(blockerId) || !shownIds.has(blockedId)) continue;
    seen.add(key);
    const blocked = tickets.get(blockedId)!;
    edges.push({
      blockerId,
      blockedId,
      kind: !blocked.openBlockerIds.includes(blockerId)
        ? 'done'
        : blocked.problem?.blockerIds.includes(blockerId)
          ? 'problem'
          : 'waiting',
      crosses: groupOf.get(blockerId) !== groupOf.get(blockedId),
    });
  }

  return {
    objectives,
    untied,
    edges,
    inCycle: graph.nodes.filter((node) => node.inCycle).map((node) => node.item.id),
  };
}

/** Everything `id` waits on and everything waiting on it, at any distance. */
export function chainOf(
  id: string,
  edges: readonly Pick<BreakdownEdge, 'blockerId' | 'blockedId'>[],
): Set<string> {
  const chain = new Set([id]);
  for (const [from, to] of [
    ['blockedId', 'blockerId'],
    ['blockerId', 'blockedId'],
  ] as const) {
    const queue = [id];
    const seen = new Set(queue);
    while (queue.length > 0) {
      const current = queue.pop()!;
      for (const edge of edges) {
        if (edge[from] !== current || seen.has(edge[to])) continue;
        seen.add(edge[to]);
        chain.add(edge[to]);
        queue.push(edge[to]);
      }
    }
  }
  return chain;
}
