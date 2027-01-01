import type { WorkspaceCopy } from './workspaceItems.ts';
import type { ItemLink } from './itemLinks.ts';
import type { ItemHistoryEntry } from './itemHistory.ts';
import type { ItemComment } from './comments.ts';

/** A "kind" of requirements-doc item - Requirement, Goal, Constraint, etc.,
 * or a custom one the user defines. Extensible by design: the built-in set
 * covers common cases, but nothing about the data model assumes only
 * these exist. */
export interface RequirementItemType {
  id: string;
  label: string;
  /** Used in generated ids, e.g. "REQ" -> "REQ-1", "REQ-2"... */
  prefix: string;
  color: string;
  /** Built-in types can't be deleted or have their prefix changed (that
   * would silently break every existing reference using the old prefix) -
   * custom types can be freely edited/removed. */
  isBuiltIn: boolean;
  /** Whether items of this type represent actual work to be done (like a
   * Ticket) versus a descriptive/planning artifact (like a Requirement or
   * Goal) that documents intent but isn't itself a task. Drives which
   * items get a status at all, and later, which nodes appear at all in
   * dependency-order views built on top of this - not everything in the
   * requirements doc is "work", so not everything should compete for
   * space in a view specifically about getting work done. */
  isWorkable: boolean;
}

/** A user-defined grouping for organizing items by functional area (e.g.
 * "Authentication", "Payments") - orthogonal to item type: a Requirement
 * and a Goal can both belong to the same category, and a category has no
 * effect on id generation. Unlike item types, there are no built-in
 * categories - what categories make sense is entirely project-specific,
 * so the list starts empty and is built up by the user. */
export interface RequirementCategory {
  id: string;
  label: string;
  color: string;
}

/** A "kind" of link between two requirement items - Blocks, Relates to,
 * Duplicates, etc., or a custom one the user defines. Extensible by
 * design, same reasoning as RequirementItemType: the built-in set covers
 * common cases (mirroring Jira/GitLab's issue-link conventions) but
 * nothing about the data model assumes only these exist. */
export interface RelationshipType {
  id: string;
  /** Shown when viewing this relationship from its "from" item, e.g.
   * "Blocks". */
  label: string;
  /** Shown when viewing this relationship from its "to" item, e.g. "Is
   * blocked by". For a symmetric type like "Relates to", this is
   * identical to `label` - always populated (never optional) so display
   * code never has to special-case a missing inverse. */
  inverseLabel: string;
  color: string;
  isBuiltIn: boolean;
  /** Whether this type represents an actual ordering/dependency
   * constraint (like "Blocks") rather than a purely informational link
   * (like "Relates to" or "Duplicates"). Drives cycle prevention - every
   * relationship whose type has this set contributes to one shared
   * dependency graph for that check, so a cycle formed by mixing a
   * custom type (e.g. a user-defined "Depends on") with the built-in
   * "Blocks" is caught just as reliably as a cycle within one type
   * alone. A non-blocking type is never checked for cycles at all, since
   * "Relates to" being mutual or circular is completely normal. */
  isBlocking: boolean;
  /** For a blocking type, which end has to be finished first. "from" reads
   * like "Blocks": A blocks B, so A (the from item) comes first. "to" reads
   * like "Depends on": A depends on B, so B (the to item) comes first.
   * Absent on types saved before this existed; read it through
   * blockerSideOf (requirementsRegistry.ts), never directly. */
  blockerSide?: 'from' | 'to';
}

/** A directed link between two requirement items, e.g. REQ-1 "blocks"
 * REQ-5. Stored once, in one direction - which of the type's two labels
 * displays depends on which item you're currently viewing it from, not
 * on storing the same fact twice in both directions. */
export interface RequirementRelationship {
  id: string;
  typeId: string;
  fromItemId: string;
  toItemId: string;
}

/** The id of one of the team's workflow statuses (workflow.ts). Which
 * statuses there are, and what each means, is the team's setting; an item
 * only names one. Read it through resolveStatus and the category helpers
 * there, never by comparing it with a literal. */
export type RequirementStatus = string;

/** Lifecycle of an architecture decision record. Fixed for the same reason
 * RequirementStatus is: these are the states the ADR convention itself
 * defines (Nygard's original set, plus "rejected" for an option that was
 * written up and turned down), not a workflow anyone needs to customize.
 * Only meaningful on a Decision item - see RequirementItem.decisionStatus. */
/** How much a requirement matters - see requirementAttributes.ts. */
export type RequirementPriority = 'must' | 'should' | 'could';

/** Where a requirement stands, from written to built. Separate from a work
 * item's RequirementStatus. */
export type RequirementLifecycle = 'draft' | 'in-review' | 'approved' | 'implemented';

/** How a requirement is checked - see verification.ts. */
export type VerificationMethod = 'test' | 'demonstration' | 'inspection' | 'analysis';

/** Where that check stands. */
export type VerificationStatus = 'not-verified' | 'passing' | 'failing';

/** Whether a PI objective is one the team commits to, or one it will
 * attempt if there is room - see objectives.ts. */
export type ObjectiveCommitment = 'committed' | 'stretch';

export type DecisionStatus = 'proposed' | 'accepted' | 'rejected' | 'deprecated' | 'superseded';

export interface RequirementItem {
  /** The full generated reference id, e.g. "REQ-1" - stable for the life
   * of the item, never reused even after deletion. */
  id: string;
  typeId: string;
  title: string;
  /** Markdown content, may contain #REQ-3 style references to other items. */
  body: string;
  /** References a RequirementCategory.id - undefined means uncategorized,
   * which is a normal, valid state (categorizing everything up front
   * shouldn't be required to start writing). */
  categoryId?: string;
  /** References a ProgramIncrements Sprint.id - undefined means
   * unassigned/backlog, same "not everything has to be scheduled up
   * front" reasoning as categoryId. */
  sprintId?: string;
  /** References a TeamMember.id - undefined means unassigned */
  assigneeId?: string;
  /** Estimated story points / effort */
  points?: number;
  /** Only meaningful for items of a workable type (see
   * RequirementItemType.isWorkable) - a non-workable item (a Requirement,
   * a Goal) simply never has this set, since "status" isn't a concept
   * that applies to a descriptive artifact. Left optional rather than
   * defaulted at the type level so a workable item created before this
   * field existed doesn't need a migration to remain valid - display code
   * treats a missing status on a workable item as "todo". */
  status?: RequirementStatus;
  /**
   * What happened to this item and when: created, moved between statuses
   * and sprints, re-estimated (itemHistory.ts). Added to by the stores as
   * part of each change, never written directly. Absent on an item nothing
   * has been recorded for.
   */
  history?: ItemHistoryEntry[];
  /**
   * Set on a document's copy of an item that belongs to its workspace
   * (workspaceItems.ts). Such an item is changed in the workspace, not here.
   */
  workspace?: WorkspaceCopy;
  /** The ids this item had before it was promoted to the workspace, so it
   * is still found by the one people remember. */
  formerIds?: string[];
  /** Pull requests and other links (itemLinks.ts). Written
   * as one value. Absent when there are none. */
  links?: ItemLink[];
  /** Free-form labels ("security", "tech-debt", "q3") for filtering -
   * orthogonal to both type and category, and any number per item. Kept
   * normalized (trimmed, no duplicates ignoring case) by
   * requirementTags.ts; undefined and [] both mean untagged. Written as one
   * value, so two people retagging the same item at the same moment end
   * with whichever tag set landed last - the same as categoryId. */
  tags?: string[];

  /*
   * Architecture decision record fields - only shown and exported for an
   * item of the built-in Decision type (see decisionRecords.ts). An ADR is
   * context, options considered, the decision, and its consequences; the
   * CONTEXT is the item's ordinary `body`, so everything that already
   * handles bodies (search, #references, exports, converting another item
   * into a decision) keeps working, and only the other three need fields
   * of their own.
   *
   * Kept as separate flat fields rather than one nested object so that
   * two people editing different sections of the same decision at once
   * both keep their changes: the collaborative store writes each item
   * field independently, and a nested object would be replaced wholesale.
   *
   * All optional, and left in place if the item is converted to another
   * type, so converting back restores them rather than losing the write-up.
   */
  /** Undefined reads as "proposed". */
  decisionStatus?: DecisionStatus;
  /** Markdown: the alternatives that were weighed. */
  decisionOptions?: string;
  /** Markdown: what was decided, and why. */
  decisionOutcome?: string;
  /** Markdown: what follows from the decision - good, bad and neutral. */
  decisionConsequences?: string;

  /*
   * Verification - see verification.ts. Only meaningful on a verifiable
   * item (a requirement, a constraint). Flat and optional for the same
   * reasons as the decision fields above. Acceptance criteria are not here:
   * they are the task-list lines of `body`.
   */
  /** How this is checked. Undefined until someone chooses. */
  verificationMethod?: VerificationMethod;
  /** Undefined reads as "not verified". */
  verificationStatus?: VerificationStatus;
  /** One line on what verifies it or where that stands: a suite's name, a
   * link, "failed at 640 orders per second". */
  verificationNote?: string;

  /*
   * What is set on a requirement - see requirementAttributes.ts. Only
   * meaningful on the items verification applies to.
   */
  priority?: RequirementPriority;
  /** Undefined reads as "draft". */
  lifecycle?: RequirementLifecycle;
  /** The accountable stakeholder, as a team member... */
  ownerId?: string;
  /** ...or, for someone outside the team, by name. Only one is set. */
  ownerName?: string;
  /** The milestone this is due for. */
  targetMilestoneId?: string;
  /**
   * The release this work ships in: a release marker's id, or `none` for
   * work said to ship in no release. On an epic, the target release that
   * the work under it takes unless it names its own. See releases.ts.
   */
  releaseId?: string;
  /** The release this was found in, apart from the one its fix ships in. */
  foundInReleaseId?: string;

  /**
   * A security ticket's: the tracked service it is for, and the findings it
   * is to fix, as `findingKey`s (domain/security). Kept only on the
   * workspace's own item; a document's copy of it does not have them.
   */
  securityServiceId?: string;
  securityFindings?: string[];

  /**
   * The item's priority: the id of one of the team's priority levels (see
   * workPriority.ts), on requirements, work and epics alike. It replaces
   * `priority` above, which is only read on an item that has not had its
   * priority set since. Undefined, or an id no level has any more, reads as
   * not set.
   */
  workPriorityId?: string;

  /**
   * What the item says of its own scope - see scope.ts. `deprioritized`:
   * set aside for now, with everything beneath it and everything that
   * depends on it. `kept`: in scope even though something it hangs off is
   * deprioritized. Unset, it follows what it hangs off. Only meaningful on
   * work and epics.
   */
  scope?: 'deprioritized' | 'kept';
  /** Why it was deprioritized, in a line. */
  scopeNote?: string;

  /**
   * The team members who champion this feature - see champions.ts. Only
   * meaningful on an epic; everything beneath it is covered through the
   * hierarchy rather than by a list of its own. The first is the primary.
   * Written as one value, like `tags`. Undefined and [] both mean nobody.
   */
  championIds?: string[];

  /**
   * Where a champion says this feature stands, when that is not what the
   * plan works out to - see featureHealth.ts. Only meaningful on an epic.
   * Unset means the worked-out status stands. The note says why, and the
   * date (ISO, a day) when it was said, so a stale one can be told.
   */
  featureStatus?: 'on-track' | 'at-risk' | 'off-track';
  featureStatusNote?: string;
  featureStatusSetAt?: string;

  /*
   * A PI objective and its business value - see objectives.ts. Only
   * meaningful on an Objective. Flat and optional for the same reasons as
   * the decision fields above.
   */
  /** References a ProgramIncrement.id: the PI this is an objective of.
   * Undefined, or a PI that no longer exists, reads as no PI. */
  objectivePiId?: string;
  /** Undefined reads as "committed". */
  objectiveCommitment?: ObjectiveCommitment;
  /** Whole number from 1 to 10, given at PI planning. */
  businessValue?: number;
  /** Whole number from 0 to 10, scored at the end of the PI. Undefined
   * until then: 0 is a score, not "not evaluated". */
  realizedBusinessValue?: number;
  /** Why the realized value is what it is. */
  businessValueNote?: string;
}

export interface RequirementsDocument {
  itemTypes: RequirementItemType[];
  categories: RequirementCategory[];
  items: RequirementItem[];
  relationshipTypes: RelationshipType[];
  relationships: RequirementRelationship[];
  /** Next sequence number to assign per type id. IDs are never reused
   * after a delete - matching how issue trackers like GitHub/GitLab number
   * things - so a reference already written elsewhere never silently ends
   * up pointing at a different item later. */
  nextSequence: Record<string, number>;
  /**
   * What people said about the items, where it is kept in the document (a
   * workspace document's is kept by the store) - see comments.ts. Absent,
   * not empty, when there is none.
   */
  comments?: ItemComment[];
}

export interface EpicInferredSchedule {
  epicId: string;
  startDate?: string;
  endDate?: string;
  isFullyScheduled: boolean;
  totalChildrenCount: number;
  scheduledChildrenCount: number;
  unscheduledChildrenCount: number;
  completedChildrenCount: number;
  totalPoints: number;
  childItemIds: string[];
  scheduledSprintIds: string[];
}

export const EMPTY_REQUIREMENTS_DOCUMENT: RequirementsDocument = {
  itemTypes: [],
  categories: [],
  items: [],
  relationshipTypes: [],
  relationships: [],
  nextSequence: {},
};
