# Requirements Management

The **Requirements** module provides a structured, searchable, and collaborative system for managing architectural specifications, engineering requirements, constraints, goals, and delivery tickets. It bridges the gap between high-level architectural designs and low-level task tracking by enabling bi-directional traceability directly on the diagram canvas.

---

## 1. Creating & Editing Requirements

Every item in the requirements catalog represents a specific architectural artifact or engineering task with a persistent, unique identifier.

![New Requirement](../images/requirement/new-requirement.png)

### Adding a Requirement Item

1. Click the **+ Requirement** (or dropdown arrow) in the top toolbar.
2. Select the type of item to create (e.g., _Requirement_, _Goal_, _Constraint_, _Risk_, _Ticket_, _Bug_, or custom types).
3. The new item is generated with an automatic, sequential ID (such as `REQ-1`, `GOAL-1`, `CON-1`, or `TICKET-1`).
4. Enter a descriptive title and double-click the body area to write specifications.

A new item starts with its type's [template](./team#templates), if your team has written one.

### Workable Items vs. Descriptive Items

The requirements engine distinguishes between two fundamental classes of artifacts:

- **Descriptive Artifacts** (_Requirements_, _Goals_, _Constraints_, _Assumptions_, _Risks_, _Epics_): Focus on documenting intent, design constraints, and technical scope.
- **Workable Artifacts** (_Tickets_, _Bugs_ or custom workable types): Represent actionable work items. These surface additional planning controls:
  - **Status Picker**: Track progress across `Backlog`, `To Do`, `In Progress`, `In Review` and `Done` - or across
    [your team's own statuses](./team#statuses).
  - **Story Points**: Estimate effort using point values.
  - **Sprint / Program Increment**: Schedule work into active team sprints.
  - **Assignee**: Assign team members directly from the project team roster.

  A **Bug** is planned exactly as a ticket is. It has its own ids (`BUG-1`), carries a bug mark ahead of its id on
  the board, in the backlog and under **What's next**, and has a **Found in** menu for the release it was found in.
  Change a ticket into a bug, or back, with the type menu at the top of the item.

---

## 2. Managing Types & Relationships

Requirements rarely exist in a silo. The editor supports extensible item types and directional relationships to model dependencies and hierarchy.

### Managing Item Types

Click **Types** in the toolbar to open the item type manager.

![Manage Types](../images/requirement/manage-types.png)

- **Built-in Types**: Default types include _Requirement (`REQ`)_, _Goal (`GOAL`)_, _Constraint (`CON`)_, _Assumption (`ASM`)_, _Risk (`RISK`)_, _Epic (`EPIC`)_, _Dependency (`DEP`)_, and _Ticket (`TICKET`)_.
- **Custom Types**: Define your own item types with custom labels, ID prefixes (e.g., `SEC` for Security), badge colors, and workable status toggles.
- **Color Coding**: Each type has a distinct color used across requirement cards, diagram badges, and filter views.

### Managing Relationship Types

Click **Relationships** in the toolbar to view and customize relationship types.

![Manage Relationships](../images/requirement/manage-relationships.png)

- **Relationship Semantics**: Define directed relationships with forward and inverse labels (e.g., `Blocks` / `Is blocked by`, `Parent of` / `Child of`, `Depends on` / `Depended on by`, `Relates to`, `Duplicates`).
- **Which Item Comes First**: `A blocks B` means A has to be finished before B. `A depends on B` is the other way round: B has to be finished before A. A custom **Blocking** type says which of the two it means when you create it, and you can change it afterwards under **Manage relationship types**: every relationship of that type is then read the new way. The change is refused if it would make items wait on each other in a circle.
- **Dependency & Cycle Prevention**: Relationship types marked as **Blocking** participate in automatic cycle detection, preventing circular dependency chains (e.g., `A blocks B blocks C blocks A`).

### Linking Items Together

Inside any requirement card, expand the relationship section to establish links between items.

![Add Relationship](../images/requirement/add-relationship.png)

1. Select the relationship type (e.g., _Blocks_, _Depends on_, _Parent of_).
2. Search and select the target requirement item by ID or title.
3. The relationship appears on both items automatically, displaying the proper forward or inverse label.
4. Click any linked item ID to jump directly to that requirement card.

---

## 3. Categorization & Grouping

Organize large requirement catalogs into functional domains and toggle view layouts.

![Add to Category](../images/requirement/add-to-category.png)

### Assigning Categories

- Click the **Category** pill on any requirement card.
- Select an existing category or type a new name to create and assign it immediately.
- Categories help group requirements by functional subsystem (e.g., _Authentication_, _Payments_, _Data Pipeline_, _Infrastructure_).

### Grouping Views

Choose how items are grouped with **Group by** in the toolbar:

- **Type**: by artifact type (_Requirements_, _Goals_, _Tickets_, etc.).
- **Category**: by assigned functional category, with an _Uncategorized_ section for unsorted items.
- **Epic**: each epic with its children nested beneath it, and a _No epic_ section for the rest.
- **Status**, **Sprint** or **Assignee**: work items under each of the team's statuses, sprints or people. Ones in no
  sprint are under _Backlog_, ones nobody has under _Unassigned_, and requirements, epics and the like at the end under
  _Everything else_. The current sprint is first, then the ones ahead, then the ones that are over.

### Layouts

The **Table / Cards / Split** buttons in the toolbar choose how the items are laid out:

- **Table** (the default): one line per item with its type, priority, status, the components linked to it and how
  it is verified. Each group's heading shows how much of it is verified. Click a line to open the item beneath it;
  click the line again to close it. When grouping by epic, children are indented under their epic and the count beside
  an epic's title folds them away. A workspace's **Tickets** have
  [columns of their own](./workspaces#the-workspace-s-own-view).
  - **Sort** by clicking a column's name. Click it again to turn the order around, and a third time to put it back.
    Items with nothing in that column come last either way. **Sort by** in the toolbar does the same for cards and the
    split view.
  - **Change** a priority or a work item's status by clicking it in its line. In a workspace's **Tickets**, that goes
    for the sprint, assignee and points too.
- **Cards**: every item as a full card in one scrolling column.
- **Split**: an outline on the left and the open item as a page on the right, with its children listed below; click
  a child to open it. Outline rows show whether a descriptive item is on the diagram, and the status of work items,
  decisions and verification.

Your layout is remembered for each document in this browser.

### Editing an Open Item

In the table and the split view an open item is edited where it stands; there is no edit mode to enter or leave.

- **Title**: type in it.
- **Type, category, tags**: the pickers at the top. The bin beside them deletes the item.
- **Description**: click the pencil beside **Description**, or double-click the text. Click away when you are done.
- **Acceptance criteria**: click one to check it, hover it and click the cross to remove it, or type a new one in the
  box beneath and press Enter.
- **Relationships**: **Add relationship** adds one; the cross on a relationship removes it.
- **On the diagram**: click a component to go to it. **New component** adds one to the diagram, linked to the item.
- **Verification**, and a requirement's **status, priority, owner and target**: their menus.

### Merge Requests and Links

Tickets, bugs and other work items have a **Merge requests and links** part, on the open item here and in the ticket's
dialog on the Plan tab. Paste the address of a pull request, a merge request or anything else worth a click, and press
Enter. The cross on a link removes it. An item holds up to 20.

In a workspace connected to GitLab, merge requests can be [linked by their title](./workspaces#link-by-title), and
tickets can [move with them](./workspaces#move-tickets). Otherwise a link never changes a ticket's status. The ticket, the board and the scrum also show
[what its merge requests are waiting for](./workspaces#merge-requests). A pipeline can add the links for you: see
[Automation & CI](./automation).

### Linking to an Item

The link button on an open item, and in a ticket's dialog on the Plan tab, copies a link that opens the notebook on
that item. Paste it into a chat, a pull request or a commit message.

- **A workspace ticket** opens in the [workspace's view](./workspaces#the-workspace-s-own-view), whichever document
  you copied the link from. Anyone in the workspace can open it.
- **An item of a document in a workspace** opens in that document, for anyone in the workspace.
- **An item of a document kept only in this browser** opens only in this browser. The button's tooltip says so. Put
  the document in a workspace to share links to its items.

Someone who is signed out is asked to sign in, and then arrives at the item. If a filter was hiding it, the filter is
cleared. A link made before a ticket moved to the workspace still opens it.

A workspace never uses a ticket id twice. A document does: delete `TICKET-4` and the next new ticket takes that id,
and an old link opens the new one. Changing an item's type in a document also gives it a new id, which old links do
not follow.

### Coverage

The line above the items shows how complete the document is:

- **On the diagram**: how many requirements, goals and other descriptive items have a component linked to them. Work
  items and epics are not counted, since they aren't expected on the diagram.
- **Acceptance criteria**: how many requirements and constraints have at least one acceptance criterion.
- **Verified**: how many requirements and constraints are marked verified.
- **Work done**: how many work items are done.

At the right of that line is a button for each gap that exists, with how many items have it: **Not on diagram**,
**Not verified**, **No acceptance criteria** and **No description** (finished work isn't counted there). Click one to show only those items, and again to
show everything. In the table, a descriptive item with no component reads **Not linked**.

### Status, Priority, Owner and Target

Requirements and constraints, and items of any descriptive type you add yourself, carry four values. Set them from
the menus under an open item's title:

- **Status**: _Draft_, _In review_, _Approved_ or _Implemented_. This is the requirement's own status. A ticket's
  _Backlog / To Do / In Progress / In Review / Done_ is separate.
- **Priority**: one of the team's priority levels, the same ones tickets and epics use (see [Priority](#priority)).
- **Owner**: the stakeholder accountable for the requirement, who says whether it is right and whether it has been
  met. Choose a team member, or **Someone else...** to type the name of a person or team outside it. Who does the work
  is the assignee on a ticket.
- **Target**: the milestone the requirement is due for. Milestones are created on the Plan tab.

### Priority

Requirements, tickets, other work items and epics share one set of priority levels, so a requirement and the work
that delivers it are ranked on the same scale. Set it from the **Priority** menu on the item.

- The levels start as _Critical_, _High_, _Medium_, _Low_ and _Lowest_. A team can rename, recolor, reorder, add and
  remove them under **Team → Settings → Priorities**; in a workspace every document shares the same levels.
- A priority is optional. An item with none, or one whose level has since been removed, shows as having no priority.
- **Sort by → Priority** in the toolbar puts the most urgent items first within each group, and among the items under
  each epic. Items at the same priority keep their usual order, and items with no priority come last. The sort is
  remembered for each document in this browser.
- A requirement that was given _Must_, _Should_ or _Could_ before the levels were shared shows as _High_, _Medium_
  or _Low_. Nothing is rewritten until you set its priority again; if your team has replaced those levels, it shows
  as not set.

### Objectives and Business Value

An **Objective** is what a team intends to deliver in one program increment (PI). Add one from **Add item**, or from
the **Objectives** section of a PI on the Plan tab. An open objective has four menus and a note:

- **Program increment**: the PI it is an objective of.
- **Commitment**: _Committed_, or _Stretch_ for an objective the team will attempt if there is room.
- **Business value**: a whole number from 1 to 10, given by the business owners at PI planning.
- **Realized value**: a whole number from 0 to 10, scored at the end of the PI. Leave it at _Not evaluated_ until then;
  0 is a score and means nothing of value was delivered.
- The **note** under the menus says why the realized value is what it is.

Nothing is locked by date: enter the business value when you plan and the realized value whenever the PI is reviewed.
Make an objective the **Parent of** the epics and tickets that deliver it, from the item or in
[Plan > Breakdown](timeline.md#the-breakdown-section), which shows them under it. Deleting a PI leaves its
objectives in place with no PI.

### Comments

Every open item has a **Comments** section where the team can discuss it. Type a comment and press **Comment**
(or `Ctrl+Enter`); use **Reply** to answer inside a thread. Threads go one level deep, and a comment is not edited
once it is posted.

- **Comment type**: the menu beside the Comment button. A plain _Comment_ is a note. _Needs resolution_ marks a
  question or a concern that stays **open** until someone presses **Resolve**; it can be reopened later. The type of
  an existing thread can be changed from the same menu on the thread.
- **Who can do what**: anyone who can see the document can comment and reply, including people who may only view a
  workspace document. An editor, or whoever started a thread, can resolve it or change its type. Only editors can
  delete.
- **Deleting**: deleting a thread deletes its replies with it, and deleting an item deletes its comments. You are
  asked to confirm first, because comments are **not** brought back by undo.
- **Finding what is waiting**: rows show a comment count, highlighted when something is unresolved, and the
  **Unresolved comments** chip above the list shows only those items.
- **Mentions**: in a workspace document or the workspace's own view, type `@` in a comment or a reply to list the people it is shared
  with, and choose one (arrow keys, then `Enter` or `Tab`). Their name is highlighted in the comment and they get a
  notification. People added to the workspace by name can always be mentioned; someone who has access only through
  a group can be mentioned once they have opened the workspace or one of its documents, until they haven't for 90 days.
- **Notifications**: the bell in the toolbar counts what you have not read: mentions, and
  [news about your workspaces](./workspaces#notifications). Choosing a mention opens its item and
  comment, in the document or the workspace it was written in, and marks it read. Each can also be marked read or unread, or dismissed, and **Mark all as
  read** and **Clear all** do the same for the whole list. Dismissing a notification changes nothing else.
  The store keeps your notifications, so they are the same wherever you sign in. Deleting a comment removes its
  notifications, and you only see notifications for documents you can still open.
- **Demo feedback**: when a requirement was made from feedback on a demo, that feedback is shown with the item's
  comments, marked _Demo feedback_. It stays with the demo; resolving it here resolves it there.

Comments are not included in the Markdown, SRD or PDF exports. In a workspace they are kept by the store beside the
document; in a local document or a shared session they are saved in the document file. Mentions and notifications
need people the store knows, so they are only available in a workspace.

### Verification and Acceptance Criteria

Requirements and constraints, and items of any descriptive type you add yourself, can be verified. Goals, risks,
assumptions, decisions, epics and work items are not.

- **Acceptance criteria** are task-list lines in the description. Write `- [ ] Checkout completes without an account`
  for each thing that must hold, or add them from the open item's **Acceptance criteria** list. Check one by clicking
  it there, or by changing `[ ]` to `[x]` in the description. The item's header shows how many are checked, or **No criteria** when there are none.
- **Verification** is the control beside the type in the item's header. Choose where it stands (**Not verified**,
  **Verified** or **Failing**) and how it is checked (**Test**, **Demonstration**, **Inspection** or **Analysis**).

- A **note** under the verification control holds one line on what verifies it: a suite's name, a
  link, or the last result.

The table's **Verification** column shows the method and status for every item, and the Markdown export includes each
item's verification and its note.

### Tags

Tags are free-form labels (_security_, _tech-debt_, _q3_) for anything a category or type doesn't capture - an item
can have any number of them, and every item type can be tagged. Click **+ Tag** under a card's title, type, and press
**Enter** (or a comma to add several). Tags already used in the document are suggested as you type, and they match
ignoring case. Click a tag's **×** to remove it.

### Filtering

Click **Filter** in the toolbar to filter by **Status**, **Priority**, **Assignee**, **Sprint** and **Tag**. Each opens a
checklist:

- Values within one filter are alternatives (_To Do_ or _In Progress_); different filters must all match (_In Progress_
  and assigned to Ana).
- **Unassigned**, **Backlog** (no sprint) and **Untagged** find what hasn't been planned yet. An item assigned to a
  removed team member, or planned into a deleted sprint, counts as unassigned or backlog.
- **Merge requests** is there when the workspace is connected to GitLab. It finds open tickets by
  [what their merge requests need](./workspaces#merge-requests): _Blocked_ (failed pipeline or conflicts), _In review_
  (changes asked for, unresolved threads or missing approvals), _Ready to merge_, _Merged_ with the ticket still open,
  or _No merge request_. One that needs nothing right now, such as a draft or a running pipeline, is under none of them.
- Status, assignee and sprint only apply to work items, so filtering on any of them hides requirements and goals.
- **Priority** shows the requirements, work items and epics at the chosen levels. **No priority** finds the ones
  nobody has prioritized yet.

Filters combine with the search box and with every grouping and layout. The filter row stays visible while a filter is
on, with a count of what's shown and **Clear filters**. Your filter is remembered for each document in this browser and
doesn't change what collaborators see.

### Changing Many Items at Once

Click **Select** in the toolbar. Each card (and, in the split view, each outline row) gets a checkbox; **Shift**-click
a second one to select everything in between, or use **Select all**. Then, in the bar that appears:

- **Status…**, **Sprint…** (including _Backlog_) and **Assignee…** set work items; requirements and goals in the
  selection are left alone.
- **Priority…** sets the priority of the requirements, work items and epics selected.
- **Category…** sets the category of every selected item.
- **Add tag** and **Remove tag…** change tags on every selected item.

Each change applies to all of them at once and is a single undo step. Only selected items that are currently shown are
changed, so what's checked on screen is exactly what changes. Click **×** or **Select** again to finish.

---

## 4. Rich Markdown & Cross-References

Requirement descriptions support full GitHub Flavored Markdown (GFM) alongside inline reference linking.

### Markdown Capabilities

- **Formatting**: Headers, bold, italics, strikethrough, blockquotes, and ordered/unordered lists.
- **Tables & Task Lists**: Create comparison tables and task checklists (`- [x] Done`).
- **Code Blocks**: Formatted syntax blocks for schemas, JSON payloads, and API signatures.
- **Soft Breaks**: Intuitive newline handling without requiring double trailing spaces.

### Images

Paste an image into a description, drop one on it, or click the image button in the toolbar. Comments and slides take
images the same way. PNG, JPEG, WebP and GIF work.

- The text shows where the image is, as `![Login page](image:…)`. Move or delete it like any other text. The name in
  the brackets is what is read out, and what is shown when the image cannot be.
- **Large images are scaled down** to at most 2560 pixels on the longer side. GIFs are left as they are.
- **In a workspace** the image is kept with the document, and anyone who can see the document can see it: up to 10 MB
  each. Images in a document you add to a workspace move there with it.
- **Otherwise** it is kept inside the document: up to 1 MB each and 20 MB in all.
- The SRD's PDF and both Markdown exports include the images.

**Saving a file with images**: **Save** asks whether you want a zip, with the images in a folder beside the document, or
one `.json` file with everything in it. Both open again from **File**, for anyone, with or without your workspace.
Whoever you give the file to can see its images.

### Attached Files

Attach a file of any kind to a description or a comment: a test report, a log, an archive, a screen recording. Drop it
on the text, or click the paperclip. Its name and size show in the text, and clicking them downloads it.

- An image that is dropped or pasted is shown. To attach one as it is, at its full size, use the paperclip.
- **In a workspace** a file can be up to 50 MB unless your administrator chose another limit, and anyone who can see
  the document can download it. Files follow the document into a workspace, and a ticket that moves to the workspace.
- **Otherwise** it is kept inside the document, within the same limits as images: up to 1 MB each and 20 MB in all.
- **Exports leave files out.** The SRD's PDF and the Markdown exports say "trace.zip (attached file)" in the file's
  place. A file saved with **Save**, and a copy of the document made in the browser, do not take along the files a
  workspace keeps either; download those from the workspace.

Files are not checked for viruses. Treat one as you would an attachment in an email.

### Cross-Referencing Items (`#REQ-ID`)

- Type `#` in the markdown editor to trigger auto-complete for any existing requirement ID.
- The editor resolves references like `#REQ-1` or `#TICKET-4` into interactive navigation buttons.
- Clicking a reference in rendered markdown instantly scrolls to and highlights the target requirement card.

---

## 5. Searching & Quick Navigation

The toolbar search filter provides fast lookup across the entire requirements repository.

- **Multi-Field Search**: Filters items instantly by ID, title text, body content, category name and tags.
- **Match Counter & Navigation**: Displays matching result counts (`3 of 12`) with `▲` Prev and `▼` Next buttons.
- **Keyboard Shortcuts**:
  - `Ctrl + F` / `Cmd + F`: Focus the search input.
  - `Enter` / `F3` / `Cmd + G`: Jump to next match.
  - `Shift + Enter` / `Shift + F3`: Jump to previous match.
  - `Escape`: Clear search query.
- **Visual Highlight**: Matched terms are highlighted across card headers and descriptions.

---

## 6. Diagram Traceability & Linked Nodes

The requirements view is tightly integrated with the diagram canvas, ensuring every architectural decision maps to concrete system requirements.

![Add to Diagram](../images/requirement/add-to-diagram.png)

### Viewing Connected Components

Each requirement card includes a **Linked Diagrams & Components** section displaying all canvas nodes associated with that requirement.

- Click any linked component pill to switch directly to the diagram view, automatically navigating to and framing that node (even inside nested sub-diagrams).

### Adding Requirements Directly to the Canvas

- In the **Linked Diagrams** section, click **+ Add to diagram** (or **+ New linked node**).
- This creates a new node on the active diagram canvas that is pre-linked to the requirement.
- Alternatively, you can link existing canvas nodes from the diagram's Inspector panel (see [Diagrams Guide](/guide/diagram#linking-to-requirements)).

---

## 7. Collaborative Editing & Presence

When collaborating in real-time sessions:

- **Active Editors**: Visual peer avatar dots indicate when another team member is actively editing a specific requirement.
- **Live Sync**: Changes to titles, descriptions, categories, and relationships synchronize across connected peers with automatic conflict resolution.
