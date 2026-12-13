# Workspace plan: design and progress

This is the working design for promoting a document's plan into official, workspace-wide work. It records what was decided and why, what is still open, and the order to build it in, so the work can be picked up from the repository alone.

Status: built, steps 1 to 4. Each "As built" heading says where the code differs from the design and what is still left out. The PostgreSQL stores pass the same contract suites as the in-memory ones (`scripts/verify-workspace-plan-contract.ts`, `scripts/verify-work-items-contract.ts`, with `DATABASE_URL` set).

## Why

A document's plan is good for planning and poor for tracking. Its work items, sprints and program increments live inside the document, so:

- an item's id (`TICKET-3`) is unique only inside its document, is reused after a delete, and changes when the item's type is converted,
- nothing outside the document can refer to an item or a sprint,
- the store keeps a document as bytes it does not parse, so it cannot answer "what is assigned to me" or "what is in this sprint" across documents,
- there is no record of who changed what.

Once planning is done, a team needs work that is official: one id that never changes, one place to see all of it, and a history. Teams have used an external tracker for that. This design keeps it in the application.

An integration with an external tracker (Jira) was considered and set aside. The aim is to hold as much as possible in the application before adding integrations. Importing from a tracker is expected to follow this work; see [What is left out](#what-is-left-out).

## The model

A workspace is one team's. It has one team (already the case), and with this work it also has **one cadence** and **one plan**.

- **The cadence** is the workspace's program increments, their sprints, capacity reservations and milestones. Documents in the workspace adopt it, as they adopt the workspace's team.
- **Official items** are work items the workspace owns. Each has an id minted by the store that never changes and is never reused.
- **Promotion** moves a document's workable items, and its epics, to the workspace. It transfers ownership: the workspace's copy is the only copy, and the document refers to it.
- **Drafts** are workable items added to a document after it was promoted, and not yet promoted themselves. They are marked as drafts wherever they appear. A document that has never been promoted has no drafts: its items are its plan, as today.
- **Descriptive items** (requirements, goals, constraints, assumptions, risks, objectives, decisions) stay in the document. They are the deliverable, not the work. An official item can point back at the ones it came from.
- **The workspace plan** is a second page of the application that shows the workspace's official items across every document, using the Plan views the editor already has.

All of this exists only with a store, and only for a document in a workspace. Without one, a document plans as it does today.

### What was decided, and why

| Decision                                                           | Why                                                                                                                                                                                                   |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Promotion transfers ownership; it does not copy                    | A copy drifts from the plan within a sprint. Features, feature health, the SRD and demo plan segments all read the plan live and must read one source.                                                |
| Official items are relational rows, not a CRDT or an event log     | The store has to mint ids, keep history and answer queries. The event log (`store/src/v2/eventLog.ts`) folds the whole log on every read, compacts history away, and appends without a version check. |
| Editing an official item needs a connection to the store           | The workspace is the source of truth. An offline change that lands days later, silently, is wrong for an official record. Offline, official items are read-only from the last copy fetched.           |
| Edits are patches to single fields; the last write to a field wins | The same merge behavior the document's flat item fields have today, without a CRDT.                                                                                                                   |
| One cadence per workspace                                          | One team per workspace. Another team is another workspace.                                                                                                                                            |
| The cadence is adopted, not promoted                               | Two documents with different PI dates cannot both become the official PI. The workspace defines it; documents take it up.                                                                             |
| One id sequence per workspace, with the type left out of the id    | An id that carries its type changes when the type does. Per-project keys bring "moved, so renumbered".                                                                                                |
| The whole plan is promoted, not single items                       | An epic carries the champions and the feature health of everything beneath it; blocking links feed Dependencies. A feature split across two sources breaks both.                                      |
| Promotion is one-way; official items are canceled, never deleted   | An id is never reused and an item outlives the document it came from.                                                                                                                                 |
| Editors and owners can promote and manage the cadence              | The same people who can edit the documents the plan comes from.                                                                                                                                       |

## Official items

### Ids

`<KEY>-<n>`, for example `ENG-412`.

- `KEY` is the workspace's: short, upper case, unique in the store. It is chosen when the workspace is made and fixed once the first item is minted. A workspace made before this work has none; an owner sets it before the first promotion.
- `n` comes from a counter on the workspace row, taken in the same transaction that inserts the item. Numbers are never reused, including after a cancel.
- The id does not carry the item's type. Converting a ticket to a bug changes its type and nothing else.

### Fields

The fields a workable item has today, plus:

- `status`: `todo`, `in-progress`, `done`, `canceled`. `canceled` is new and exists only for official items.
- `origin`: optional. The document the item was promoted from and the item's **storage key** there (`item-<ts36>-<rand>`), never its display id, which can change.
- `refs`: the descriptive items it came from or satisfies, each as (document, storage key).

An item made directly in the workspace plan (a bug, a chore) has no origin.

An epic has no status of its own once official. Its health is computed from the work beneath it, as today, and a champion's stated override stays beside the computed one.

### When a document goes

Official items outlive the document they came from. Deleting the document leaves them in the workspace, with an origin that says the document is gone.

An official item is normally canceled, not deleted. It can be deleted only when its originating document has been deleted and nothing refers to it any longer: no link from another official item, and no reference from a document. Its number is still never reused.

An item made in the workspace plan never had a document, so it can only be canceled.

A document that has been promoted stays in its workspace: the store refuses to move it to another. Its official items belong to the workspace that minted them, and people in another workspace may have no access to them. A document that has not been promoted can still move.

One that has adopted the cadence and then moves adopts the destination's cadence on arrival, by the same step: its sprints are mapped by date, and an item with no match goes to the backlog.

`assigneeId`, `championIds` and `workPriorityId` refer to the workspace team, which is a Yjs document the store does not parse. The store keeps them as text and does not check them; the editor already handles a member or level that no longer exists.

### Types

Workable types are defined per document today. Official items need a list the workspace owns. On promotion a document's workable types are matched to the workspace's by name, and added where there is no match.

### Links

Parent-of and the blocking relationships between two official items are rows of their own. A link from an official item to a descriptive item is a `ref` on the official item.

### History

Every change to an official item appends a row: who, when, which field, from what, to what. It is never compacted. This is separate from `audit_log`, which records requests.

### Comments

Comments on official items are rows in a table beside the items, whether or not the item has a document. On promotion an item's comments move there from the document's comment log, and mentions and notifications follow the official id. Comments and history can then be shown as one timeline for an item, and a view can ask about the comments of many items in one query.

Comments on descriptive items and on drafts stay in the document's log, as today.

### As built

See "A workspace's work items" in [trusted-store.md](trusted-store.md). Where it differs from the above:

- **Comments** are in a table beside the items (`work_item_comments`), with the threads, kinds, resolution and mentions a document's comments have. When items are promoted, what the document's comments said about them moves there (`POST .../plan/comments/adoptions`), authors and times as they were. The document and the workspace plan then show the same discussion. A mention always notifies. The notification leads to the document the item came from, which shows the discussion; for an item with no document it leads to the workspace plan, which opens the item at the comment (`place: "plan"` in `GET /v2/me/notifications`). The plan page has the notifications bell too.
- **`refs` are kept on the item** (in its `fields`), not in a table of their own: nothing looks an item up by them yet.
- **The item sequence is its own counter** (`item_seq`), separate from the cadence's `plan_seq`, so a change to one does not wake readers of the other.
- **The key** can be given when the workspace is created, and otherwise is asked of an owner at the first promotion.
- **An item's type is not changed from a document** once it is official, and an official item is not deleted from a document; the editor says so. Both belong to the workspace plan page.
- **Deleting** checks that the originating document is gone and that no other item links to the one being deleted. It cannot check for references from other documents, which the store does not read.
- **A draft's id** is the document's own (`TICKET-7`) until it is promoted.

### Storage sketch

Not final; column lists are indicative.

```sql
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS item_key         TEXT;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS next_item_number BIGINT NOT NULL DEFAULT 1;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS plan_seq         BIGINT NOT NULL DEFAULT 0;

work_item_types   (workspace_id, type_id, name, prefix, is_epic, position)
work_items        (workspace_id, number, type_id, title, body, status, sprint_id,
                   assignee_id, points, priority_id, milestone_id, fields JSONB,
                   origin_doc_id, origin_item_key, version, changed_seq,
                   created_by, created_at, updated_at)   -- PK (workspace_id, number)
work_item_links   (workspace_id, from_number, to_number, relationship)
work_item_refs    (workspace_id, number, doc_id, item_key)
work_item_history (id, workspace_id, number, at, user_id, field, old_value, new_value)
work_item_comments(id, workspace_id, number, at, user_id, body, edited_at, resolved_at, ...)

plan_increments   (workspace_id, pi_id, name, start_date, goal, notes, position)
plan_sprints      (workspace_id, sprint_id, pi_id, name, duration_days, goal, notes, position)
plan_reservations (workspace_id, reservation_id, pi_id, sprint_id, ...)
plan_milestones   (workspace_id, milestone_id, name, kind, date, ...)
```

`plan_seq` increases on every change to the workspace's plan; each changed row records the value it changed at. A client asks for everything after the value it last saw, and can hold the request open with the existing `wait=` long poll (`holdUntilChanged.ts`).

As with workspaces, there is a storage contract with an in-memory implementation and a PostgreSQL one, and one suite run against both.

## The cadence

Program increments, sprints, reservations and milestones move to the workspace. They are relational because official items refer to them.

**Adoption** comes before promotion and is a separate step, as team adoption is:

- The first document to adopt, in a workspace with no cadence, seeds it from its own PIs, sprints and milestones.
- A later document that has its own PIs maps its sprints onto the workspace's by date. An item whose sprint has no match goes to the backlog. The person adopting sees the mapping before it is applied.
- After adoption the document has no PIs of its own. Its drafts are planned against the workspace's sprints.

A document that has not adopted the cadence cannot be promoted. This is what lets promotion carry sprint assignments across with nothing to map.

Changing the cadence needs a connection, as official items do.

As built (see "A workspace's cadence" in [trusted-store.md](trusted-store.md)):

- An adopted document keeps a **copy** of the workspace's cadence in itself, under the same ids, brought up to date by whichever editor has it open. It is what the document shows when the store cannot be reached, what a saved file contains, and what a moved document adopts its new workspace's cadence from.
- A milestone's **related items** stay in the document. Item ids are per document until promotion, so the workspace's milestone holds the name, date and kind, and each document holds its own list against it.
- A document that has nothing of its own adopts without asking; only one whose items would change sprint asks.
- A program increment is stored whole and the last write to it wins. Two people editing different sprints of one increment at the same moment can lose one edit; the loser sees the other's result within a second.

## Promotion

### The first promotion

Promotes every workable item and every epic in the document, in one request:

1. The store mints an id for each, inserts the rows, their links and their refs, and writes the history's first entries.
2. The document replaces each item with a stub: its storage key, its official id, and the display id it used to have.
3. References are re-pointed: `#TICKET-3` in text becomes `#ENG-412`; diagram nodes' `linkedRequirementIds` and milestones' `relatedItemIds` follow the stub; the item's comments and any notifications about it move to the official id.

Step 1 is one transaction. Steps 2 and 3 are applied by the editor that asked. If it stops between them, the store already holds the items with their origin, so any editor that next opens the document can finish from that: promotion must be safe to repeat for an item that already has an official id.

### After it: drafts

A workable item added to a promoted document starts as a draft. A draft:

- lives in the document, is editable offline, and has a document id as today,
- is marked as a draft wherever it appears: on the board, in the backlog, in Features, in the SRD and in demos,
- counts toward capacity and feature health, flagged as a draft where it does.

Drafts are promoted two ways:

- **Promote**, on the document: sends every draft, through the promotion dialog.
- **Promote**, on one draft: sends that draft without the dialog. Its draft ancestors go with it, because an official item cannot sit under a draft epic.

### Keeping drafts in view

A document with drafts shows how many it has on the Plan tab, with Promote beside the count, for as long as there are any.

Asking on the way out ("promote, or keep as a draft?") was considered and set aside. The application can ask when someone switches document, but not when they close the tab: the browser shows its own wording and no choice. And offline there is nothing to promote to. A count that is always there covers every case.

### What it does not undo

The document's undo covers the document. A change to an official item is a request to the store and is not on that stack. Promotion itself is not undoable. Both need saying in the interface where they happen.

## Reading the plan

The Plan views, Features, feature health, Dependencies, the SRD and demo plan segments read items and sprints from the document's Yjs stores. They need to read through one interface with two sources behind it:

- the document's own items (descriptive items and drafts),
- the workspace's official items and cadence.

This is built first, with the document as its only source and no change in behavior. It is what makes "the workspace plan reuses the editor's views" true, and it carries the editor's performance rules (`src/app/README.md`): stable callbacks, module-level projection caches, the perf gate.

Offline, the official source is the last copy fetched, read-only.

## The workspace plan page

A second entry in the Vite build (`plan.html`), not a path the server has to route: the application has no client-side routing and nginx has no fallback, by design. It takes the workspace from a query parameter, as the editor takes `?doc=`.

It shows the workspace's official items across all documents with the views the editor has: board, backlog, Gantt, Features, Dependencies, team capacity, My work. It is where the cadence is managed and where an item with no document is made. It shows no drafts: those belong to their documents.

It is offered only when the store is present, signed in to, and new enough. A store that does not know these routes answers 404 and the editor leaves the feature out, as it does for the workspace team.

### As built

`plan.html` and `src/plan/` (`PlanApp.tsx`), opened as `plan.html?workspace=<id>` from the button beside a workspace's settings in the location menu, in a tab of its own.

- **The views are the editor's, given a document.** The page keeps a document in memory that holds a copy of every official item (`mirrorWorkspacePlan` in `documentItems.ts`) and is never saved. Board, Gantt, Features, Dependencies and Team read it unchanged; a change goes to the workspace through the store a promoted document uses (`officialItemsStore.ts`). The sprints, milestones and team are the workspace's own.
- **New item** makes an item with no document: a type, a title, and for an owner the key if the workspace has none yet. A type the workspace does not have is added by name.
- **An item's type can be changed here**, to a type the workspace already has.
- **History and origin.** An official item shows a History list (every change, who made it, when) and, on the plan page, a link to the document it came from. Both are asked of the store when looked at.
- **Item types** are managed on the plan page: added, renamed, recolored, and removed while nothing has them.
- **My work** works when the person signed in is already a member of the workspace's team, which happens when they open a document there; the page does not enroll anyone.
- **Drafts** are flagged where they count: under a sprint's capacity bar ("Includes 2 drafts (5 pts)") and on a feature's row.
- **Not there yet:** deleting an official item from the page (the store allows an owner to, once the item's document is gone). The plan button is left out for a store without these routes.
- The service worker is told that `plan.html` is not the editor (`navigateFallbackDenylist`), and to match it whatever `workspace` it is opened for, so it opens offline with the last copy of the plan, read-only.

## Permissions

| Action                                            | Viewer | Editor | Owner |
| ------------------------------------------------- | :----: | :----: | :---: |
| See the workspace plan, official items, history   |   ✓    |   ✓    |   ✓   |
| Adopt the cadence, promote, edit and cancel items |        |   ✓    |   ✓   |
| Change the cadence, the item types                |        |   ✓    |   ✓   |
| Set the workspace's item key                      |        |        |   ✓   |

An archived workspace's plan is read-only, as the workspace is. These go in `store/src/permissions.ts` as new actions; route handlers do not decide access themselves.

## What is left out

Deliberately, for the first version:

- custom statuses and workflows (the status column is text so a workspace's own list can come later),
- permissions on a single item,
- search beyond the views' filters, and reporting,
- hooks for source control and CI,
- retention and legal hold for official items and their history (documents keep theirs),
- import from, or sync with, an external tracker. Import is the expected next step: the first team to use this is coming from Jira.

## Build order

1. **The read interface in the editor.** Built: the plan views already read through the stores in `src/collab/stores`, so this needed no new layer.
2. **The workspace cadence.** Built. Tables, routes, adoption, and the cadence as a second source behind the read interface.
3. **Official items.** Built, but for the comments table (see "As built"). Tables, history, routes, permissions, promotion, drafts, and official items behind the read interface.
4. **The workspace plan page.** Built, but for what its "As built" lists. The second Vite entry.

Each step ships on its own. Steps 2 to 4 are hidden unless the store supports them.

## Open questions

None. The questions raised while this was designed are settled above.
