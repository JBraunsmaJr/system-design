# Workspace ticketing

A workspace becomes the place a team's work lives: tickets and epics that belong to the workspace, not to one
document, with a workflow the team defines, a record of what happened to each ticket, and releases that work ships in.

This document records the design, the questions still open, and the order of work. It is updated as each step lands:
see [Order of work](#order-of-work) for what is built.

## Why

The Plan view, planning poker, feature champions and demos cover how a team plans and presents its work. The team that
uses them still keeps its tickets in a separate tracker, for three reasons the editor does not yet answer:

- **Work spans documents.** A team has a document for the program increment, others for a spike, a sub-feature or a
  breakdown, and each champion may keep one for what they own. Tickets inside one document cannot be planned together
  or referenced from another.
- **The workflow is fixed.** Items are to do, in progress or done. The team works to do, in progress, in review,
  testing, then done, cancelled or duplicate - and another team will work differently.
- **Nothing remembers.** A retrospective needs to know what was added to a sprint after it started, what was added to
  a program increment after it started, where a ticket spent its time, and what carried over. None of that can be
  answered from the current state of a board.

Nobody outside the team reads the separate tracker, and it is not mandated. So the aim is to replace it, not to sync
with it.

## Decisions

| Topic               | Decision                                                                                                                                                                                                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| External tracker    | No sync, in either direction. Export stays good enough to leave.                                                                                                                                                                                                                                                                                        |
| Where work lives    | Tickets and epics can belong to the workspace. Documents reference them. The workspace is the source of truth.                                                                                                                                                                                                                                          |
| What moves          | Workable items and epics (with their champions). Requirements, decisions, risks and the rest stay in documents.                                                                                                                                                                                                                                         |
| Creating            | Work can be created in the workspace with no document, or planned in a document and promoted.                                                                                                                                                                                                                                                           |
| Promotion           | One way. A promoted item cannot go back into a document.                                                                                                                                                                                                                                                                                                |
| Offline             | Workspace items cannot be changed without the store. A document shows what it last knew of them, read-only.                                                                                                                                                                                                                                             |
| Standalone files    | A document in no workspace keeps today's in-document tickets. Team features need a workspace.                                                                                                                                                                                                                                                           |
| Team                | Members and time off are the workspace's, as they already are.                                                                                                                                                                                                                                                                                          |
| Workflow            | Statuses are a team setting, named and ordered by the team: the workspace's when the document is in one, the document's own otherwise. Nothing about a team's workflow is built in.                                                                                                                                                                     |
| Categories          | Every status belongs to one of five categories the editor understands (below).                                                                                                                                                                                                                                                                          |
| Transitions         | Any status to any status. Moving backward is counted, never prevented.                                                                                                                                                                                                                                                                                  |
| History             | The store records status changes, sprint and program increment membership, and estimate changes. People cannot edit it.                                                                                                                                                                                                                                 |
| Durations           | Counted in work days. Building time also leaves out the assignee's time off.                                                                                                                                                                                                                                                                            |
| Late additions      | Adding to a running sprint asks for a reason. It can be skipped and filled in later; "no reason given" is reported as its own.                                                                                                                                                                                                                          |
| Releases            | Their own kind of thing, in the workspace. Only a release holds tickets and ships. It also appears on the plan as a marker.                                                                                                                                                                                                                             |
| Delivered           | Not a status. A ticket is delivered when it is done and its release has shipped.                                                                                                                                                                                                                                                                        |
| Ticket's release    | One. Assigned in bulk from a list of done tickets with no release; "no release" is a valid answer.                                                                                                                                                                                                                                                      |
| Epics, releases     | An epic may ship in pieces across several releases. It is complete when all its tickets are closed.                                                                                                                                                                                                                                                     |
| Bugs                | A bug can name the release it was **found in**, separately from the release its fix ships in.                                                                                                                                                                                                                                                           |
| Reporting           | Per sprint, per stage, per release, per epic. Never per person.                                                                                                                                                                                                                                                                                         |
| Where it shows      | In the same app: a workspace-level place beside the document view. Not a separate application.                                                                                                                                                                                                                                                          |
| Ids                 | Promotion gives an item a new, stable id from the workspace's own sequence, with a prefix the team sets (`PLAT-12`). The document's references are rewritten in the same edit; the old id stays searchable.                                                                                                                                             |
| References          | A document keeps a small snapshot of each workspace item it references (id, title, type, status, points, when taken): shown, read-only and marked as possibly out of date, only when the store cannot be reached.                                                                                                                                       |
| Plan tab            | A workspace document's Plan tab shows the work that document references. Only the workspace view shows everything.                                                                                                                                                                                                                                      |
| Schedule            | Program increments, sprints, markers and releases are the workspace's, referenced by every document in it. A document's own move into the workspace when it has none yet.                                                                                                                                                                               |
| Editing together    | Workspace items are edited together as documents are, with the same conflict-free merging. Not last-save-wins.                                                                                                                                                                                                                                          |
| Partly promoted     | An epic in the workspace with tickets still in a document works: it counts both and says how many are not yet promoted. Promoting an epic offers to promote its tickets.                                                                                                                                                                                |
| Release demo        | An outline generated per release - epics, what shipped, what slipped, what is next - with an optional note per epic and a link to an existing document demo.                                                                                                                                                                                            |
| Schedule on joining | Once a workspace has program increments and sprints, they are the ones used. A document joining later does not add its own.                                                                                                                                                                                                                             |
| Cross links         | A workspace item may link to an item inside one document. It is shown as "in _document name_" and opens that document.                                                                                                                                                                                                                                  |
| Size                | One log for the workspace to begin with. Closed work from finished program increments moves to an archive log, loaded on request.                                                                                                                                                                                                                       |
| Store reads edits   | The store applies collaborative edits to its own copy of the workspace's items, to record history.                                                                                                                                                                                                                                                      |
| Pull requests       | A workspace item can carry links to pull requests: set by hand, or through the store's API by automation, which may also move the item's status.                                                                                                                                                                                                        |
| Joining later       | A document created in a workspace uses its schedule from the start. One that joins later with its own is walked through placing its scheduled tickets: same-dated sprints are matched, the rest are chosen or left unscheduled.                                                                                                                         |
| Automation          | Service accounts, per workspace: created by its administrators, holding a token the workspace can revoke, limited to named actions, and named as themselves in history.                                                                                                                                                                                 |
| Automation, status  | A service account sets a status only when told which, and only one the workspace allows automation to set. The store infers nothing from a pull request: a draft is not a review, and the pipeline knows the difference.                                                                                                                                |
| History, when       | Sooner: recorded first for the tickets documents have today, so the first team has a retrospective before workspace items exist. Part of it is built again when items move to the workspace.                                                                                                                                                            |
| History, by whom    | Until items live in the workspace, the editor records history in the document, in the same edit as the change: it works for a standalone file, and is only as trustworthy as the document's editors. For workspace items the store records it. What a document recorded goes with its tickets when they are promoted, marked as recorded by the editor. |

### Not planned

- Two-way sync with another tracker.
- Enforced transitions between statuses, or required fields per status.
- A "blocked" status. Blocking is a relationship the editor already knows; a status would lose where the ticket was.
- A "backlog" status. Being in no sprint already says it.
- Tracking deployment environments. A release ships once.
- A ticket in several releases.
- Reports that rank people.

## Status categories

A team names its own statuses. The editor reasons about them through the category each belongs to.

| Category        | What the editor takes it to mean                       | The first team's statuses |
| --------------- | ------------------------------------------------------ | ------------------------- |
| Not started     | Queued. No clock is running.                           | To do                     |
| In progress     | Someone is building it.                                | In progress               |
| In verification | Built, and waiting on someone else to check it.        | In review, Testing        |
| Done            | The team's work is finished. Counts toward velocity.   | Done                      |
| Dropped         | Closed without being delivered. Counts toward nothing. | Cancelled, Duplicate      |

Each status keeps its own name, order and time: "In review" and "Testing" are reported separately although they share a
category. A workspace must have at least one status in Not started and one in Done.

## History and the retrospective

The store appends an entry whenever a workspace item's status, sprint, or estimate changes, with when and who. From
that log:

- **Scope.** What a sprint or program increment held when it started, what was added after and why, what was removed,
  and the points at the start against the points at the end.
- **Where time went.** Work days in each status, per ticket and totaled per sprint, and how many times a ticket went
  backward. On the Gantt, a ticket's bar is divided by status.
- **Carry-over.** Tickets that left a sprint unfinished for the next one.
- **Good signs, shown as such.** Tickets added to a sprint and finished within it, and work started early from the
  next sprint.

"Took longer than expected" means one of two things, and nothing else: the ticket carried over, or its building time
was well above what is typical for its size in this workspace.

History begins when this ships. It cannot be reconstructed for earlier work.

## Releases

- A release has a name, a planned date, and - once it ships - a shipped date. Marking it shipped is one action.
- A ticket belongs to at most one release. A done ticket in a shipped release is delivered; the time between the two is
  reported per release.
- A ticket still open when its release ships is flagged, to be moved to another release.
- An epic may name a target release. Its tickets take that as their default and can each be given another, which is how
  a feature ships in pieces: the epic is **complete** when all its tickets are closed, and **delivered** when all of
  those that have a release are delivered. Until then it shows how much has shipped.
- A bug may name the release it was found in. Reported as bugs found per release.

## How workspace items are stored

A workspace's team is already kept this way: one collaboratively edited log for the workspace, which every document
in it follows, and which a document's own team is moved into when it joins. Workspace items, the schedule and releases
follow the same pattern, so two people editing one ticket merge as they do in a document.

Three things that pattern does not give, which the store must add:

- **Ids.** Two browsers must never mint the same `PLAT-12`. The store hands out the next number; the item is created
  with it.
- **History.** The store relays collaborative edits without reading them, so it cannot stamp "moved to In review at
  14:02" unless it does read them. The store keeps its own copy of the workspace's items, applies each edit as it
  arrives, and records what changed. History written by browsers instead could be edited by them.
- **No offline edits.** Collaborative logs merge offline work by design. For workspace items the editor does not
  offer it: without the store they are read-only.

## Order of work

1. **Workflow.** Done. Statuses with categories, as a team setting (`workflow.ts`): a workspace's team defines them
   for all its documents, a standalone document's team for itself.
2. **History for document tickets.** Done. Each item carries its own history (`itemHistory.ts`): created, status,
   sprint and estimate changes, written by the stores in the same edit as the change, with the reason for a late
   addition set on the sprint entry. It says when, never who.
3. **Retrospective.** Done. Per sprint and program increment (`retrospective.ts`, Plan > Retro), with time in each
   status on the ticket's dialog and its Gantt bar. "Committed" means in by the end of the first day. The prompt for
   a late addition is asked on the Plan board; a sprint set from the Requirements view is recorded the same way and
   its reason given on the Retro. Not yet built: flagging a ticket whose building time is well above what is typical
   for its size.
4. **One plan source.** Done. The Plan tab and the Requirements view are handed one `PlanSource` (`planSource.ts`),
   built in one place, which says whose the work, the schedule and the team are. Nothing visible changes.
5. **Workspace items.** In progress.
   - Done: the store keeps a workspace's work in a log of its own and hands out its ids (`workRoutes.ts`): `PREFIX-n`,
     a prefix an owner sets, numbers never reused. The workspace schedule (`workspaceWork.ts`,
     `useWorkspaceWork.ts`): program increments, sprints and markers are the workspace's; a document's own move in
     when it has none, and a document that joins later is walked through placing its tickets
     (`scheduleAdoption.ts`).
   - Not yet: creating tickets and epics in the workspace, referencing them from documents with a snapshot,
     promotion, setting the prefix from the editor.
6. **Workspace view.** Documents, plan, and the landing preference.
7. **History by the store** for workspace items, carrying over what documents recorded.
8. **Releases**, delivered, and "found in".
9. **Release demo.**
10. **Pull request links.** By hand: done, for any ticket (`itemLinks.ts`), in a document or - once they exist - in
    the workspace. A link never moves a status. Not yet: service accounts and setting links through the store's API.
