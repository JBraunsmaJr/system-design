# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/).

Add each change under `[Unreleased]`. Start a line, list item or `###`
subheading with `[MAJOR]`, `[MINOR]` or `[PATCH]` when it should move the
version; the release takes the highest marker present (resetting the lower
parts) and fails if there is none. Lines without a marker are still published. The
markers are removed when the section becomes a release. See
[docs/releasing.md](docs/releasing.md).

This file becomes the GitHub release notes, so write it for people who use or
deploy the notebook: what changed for them, in a line or two, grouped under a
few headings per release. Tests, refactoring, tooling and fixes to things that
were never released do not belong here; the commit history has those. One
entry describes a feature as it ships, not each step that led to it. Use
American English.

## [Unreleased]

- [MINOR] **Images in descriptions, comments and slides.** Paste one, drop it on the text, or choose it with the image
  button. In a workspace images are kept beside the document, and only people who can see the document can see them;
  without one they are kept inside the document, up to 1 MB each. Large images are scaled down. They are included in
  the SRD's PDF, in both Markdown exports, and in demos.
- [MINOR] **Attach any file.** Drop a test report, a log or an archive on a description or a comment, or click the
  paperclip, and anyone who can see the document can download it. In a workspace a file can be up to 50 MB; without one,
  up to 1 MB is kept inside the document. Exports carry images only, and name an attached file in its place.
- [MINOR] **Videos in demos.** A demo's image segment also takes an MP4 or WebM video. It plays with its sound when you
  present and in an MP4 export. PDF, PNG and GIF exports show its first frame.
- [MINOR] **Saved files can be a zip.** Saving a document that has images asks whether you want a zip, with the images
  in a folder, or one `.json` with everything in it. Both open again anywhere. Files saved by this version do not open
  in earlier ones.
- [MINOR] **For administrators: a bucket for images.** The store keeps images in any S3-compatible bucket when
  `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` are set, and in PostgreSQL otherwise, so
  nothing has to change to upgrade. The workspace deployment files now include one, which needs `IMAGE_STORE_SECRET` in
  `.env`. Back the bucket up as well as the database. Attached files and videos are kept there too, up to
  `MAX_FILE_BYTES` each (50 MB). Your proxy has to let bodies of that size through: `client_max_body_size` in nginx.
- [MINOR] **Plan > Breakdown replaces Dependencies.** It shows each objective of a program increment, the epics under it
  and their tickets in the order they can be done, with a line from each blocker to what waits on it. Bright red marks
  work started or planned before its blocker is finished. Link epics and tickets to an objective from there; work tied
  to none is listed apart. It follows **Parent of** links, so objectives linked in another way have to be linked again.
- [MINOR] **Breakdown and objectives in a workspace.** The workspace's view has a Breakdown tab across all of its
  documents. Objectives can now belong to the workspace: move a document's there with its tickets and epics, or add
  them in the workspace's view.
- [PATCH] A ticket moved to the workspace at another time than its epic was not under that epic in the workspace's view
  or in other documents. It is now, also for those moved before, once their document is opened by someone who can edit.
- [MINOR] **Link to a ticket.** The link button on an open ticket, requirement or any other item copies a link that
  opens the notebook on it. A workspace ticket opens in the workspace's view for anyone in the workspace, after
  signing in if they have to, and a link made before a ticket moved to the workspace still finds it.
- [PATCH] With **Open here when I start** checked, choosing a document in the workspace's view opens that document. It
  used to open the workspace's view again.
- [PATCH] The SRD has the descriptions and images of tickets that belong to the workspace, in the preview and in both
  exports. It used to have only their titles. An epic in a demo also shows its workspace tickets again.
- [PATCH] **References survive moving a ticket to the workspace.** A ticket whose text names a decision, a requirement or
  anything else that stays in its document (`#ADR-2`) keeps a working link to it, in the workspace's view and in every
  other document. References in tickets moved before this version become links when their text is next edited in the
  document they came from.
- [MINOR] **Jump to anything.** Press **Ctrl+K** (**Cmd+K** on macOS), type an id or a few words, and press Enter to
  go to a ticket, a component at any depth, a page, a demo or another document. In a workspace it also finds tickets
  the open document does not have. The Requirements view's search has a button that looks everywhere for the same words.
- [MINOR] **Markdown exports with images can be a zip.** The SRD's Markdown export used to put each diagram inside the
  text as thousands of characters. You can now choose a zip with the Markdown file and an `images` folder that it links
  to, or the single file as before. An export with no images is always a single `.md` file. The Requirements view's export
  works the same way.
- [MINOR] **Templates for new items.** Under **Team > Settings > Templates** a team writes the text a bug, a ticket or
  any other type starts with. A type can have several: new items start with the default, and the others are offered
  while the description is being written. In a workspace every document shares them. Choosing a template or changing an
  item's type never replaces something a person has written.
- [MINOR] **Notifications for workspace tickets.** The bell now also says when someone assigns you a workspace ticket,
  and when one of yours is no longer blocked. You are not told about your own changes, and a notification goes away when
  it stops being true. The workspace's own view has the bell too.
- [PATCH] When many people made workspace tickets at the same moment, some were refused an id and had to try again.
- [PATCH] A store that had just restarted could record every workspace ticket as newly created when the workspace's log
  was next tidied. It no longer does.
- [MINOR] **Automation & CI guide.** A new page in the guide shows the calls a pipeline makes, with examples for
  curl, GitHub Actions and GitLab CI. **Workspace settings > Automation** now shows the address to call, with a
  **Copy** button, and the id of each status beside its name.
- [PATCH] The list that opens from a sprint's **+** button is wider, and shows a long title on up to three lines
  instead of cutting it off.
- [PATCH] A workspace made before a built-in type existed, such as **Bug**, now gains it when it is next opened.
- [MINOR] **Bugs.** There is now a **Bug** type beside **Ticket**. A bug is planned like a ticket, has its own ids
  (`BUG-1`), is marked with a bug icon wherever work is listed on the plan, and has **Found in** for the release it
  was found in. Tickets no longer show **Found in** unless one already says where it was found.
- [MINOR] **What to work on next.** **What's next** above the board lists what to pick up mid-sprint: unstarted work
  in the sprint first, then backlog work that could start and fits the room left, then work that is waiting and what
  it waits on. Choose a person to see their own work first and their own room. **Start** takes a ticket and moves it
  to in progress; **Add** pulls one into the sprint.
- [PATCH] **A calmer ticket dialog.** A ticket's dialog now shows only its id, type and category in the header, with
  status, priority, scope, sprint, assignee and points in a row beneath the title, as the Requirements view has them.
- [MINOR] **Plan a sprint from the backlog.** Choose **Next up** in the backlog and it lists what could go into the
  sprint next, best candidates first, saying why: priority, what it unblocks, the epic it continues. Work that is
  waiting on something else is listed apart with what it waits on. **Add** puts a candidate into the sprint.
- [MINOR] **Deprioritize work.** Mark a ticket or an epic **Deprioritized** under **Scope**, and everything beneath it
  and everything that depends on it is marked with it. **Keep in scope** overrides that for one item. A sprint shows
  how much of its work is deprioritized, with **Move to backlog** to take it all out, and the retrospective lists
  what was deprioritized.
- [MINOR] **Five statuses to start with.** A team that has not set its own statuses now has **Backlog**, **To Do**,
  **In Progress**, **In Review** and **Done**. New work starts in **Backlog**, and work with no status now reads as
  **Backlog** instead of **To Do**. Teams that have set their own statuses are not affected.
- [PATCH] **Easier to find the workspace view.** A **Workspace view** button sits beside the workspace's name in the
  toolbar, and the document switcher has **Open workspace view** and **Workspace settings** as named items. Settings
  now use a cog icon.
- [PATCH] The checkboxes under **Statuses automation may set** no longer flicker when one is ticked.
- [MINOR] **A retrospective in a demo.** A **Plan** segment can now show a **Retrospective** of a sprint or a whole
  PI: what was committed, added after the start, removed, done and carried over, and why work was added. Leave it on
  the latest sprint and it stays current from one review to the next. **Step through** what changed to give each
  list of tickets the stage, and optionally show the working days spent in each status. It works in a document's
  demos and in a workspace's.
- [MINOR] **Tickets that belong to a workspace.** Move a document's tickets and epics to its workspace (**Select**,
  then **Move to workspace**) so several documents can plan the same work. Each gets an id from the workspace's own
  numbering, whose prefix an owner sets in the workspace's settings; the old id still finds it, and its history and
  comments move with it. Other documents add it from the workspace's list, where new workspace tickets can also be
  created, and a change made from one document shows in all of them. Without the store, a document shows what it
  last knew of them, read-only. Self-hosted stores need this version of the store.
- [MINOR] **Releases.** A Release marker now says what ships in it. Tickets name a release, epics a target release
  that their tickets take by default, and a release can be marked as shipped in one action. A done ticket in a
  shipped release reads **Delivered**; one still open is flagged to be moved. A shipped release reports how long done
  work waited to ship, and tickets can name the release they were found in.
- [MINOR] **Demos in the workspace view.** The workspace's own view has a **Demos** tab. A workspace demo shows the
  workspace's plan and can include scenarios from any document in the workspace, and a release's demo outline there
  can link to one. Self-hosted stores need this version of the store.
- [MINOR] **Team in the workspace view.** The workspace's own view has a **Team** tab for its members, time off and
  working-day settings: the same team every document in the workspace uses.
- [MINOR] **Promote a whole document to its workspace.** **Promote this document**, in the document
  switcher under the document's workspace, moves every ticket and epic the document has in one step. The workspace
  tickets dialog offers the same as **Move all to the workspace**.
- [MINOR] **Service accounts for automation.** An owner can create service accounts in a workspace's settings. A
  pipeline carrying one's token can add pull request links to the workspace's tickets through the store's API and,
  if allowed, set a ticket to a status the owner has chosen. Tokens are shown once and can be revoked. Changes are
  recorded under the service account's name. Self-hosted stores need this version of the store.
- [MINOR] **Release demo outline.** A release lays out its own demo: per epic, what shipped, what slipped and what is
  next, generated from the plan. Add a note and one of the document's demos to each epic, and copy the outline as
  Markdown.
- [MINOR] **History of workspace tickets is recorded by the store.** Each change to a workspace ticket's status,
  sprint or estimate is written down by the store, with when and who made it, and cannot be edited afterward. The
  retrospective and time in each status use that record. Self-hosted stores need this version of the store.
- [MINOR] **A view of the whole workspace.** From the document switcher, open a workspace's own view: every ticket
  and epic it has, and its board, Gantt and retrospective across all of its documents. Tickets can be created there
  without a document. **Open here when I start** makes a browser open on it.
- [MINOR] **Pull request links on tickets.** Paste a pull request, merge request or any other link into a ticket's
  dialog. Pull requests on GitHub, GitLab, Bitbucket and Azure DevOps are named the way their host names them
  (`acme/api #7`). A link never changes a ticket's status.
- [MINOR] **One schedule per workspace.** A workspace's documents now share their program increments, sprints and
  markers, as they already share a team. The first document in a workspace brings its schedule; one that joins later
  is asked where the tickets of its own sprints go. A change made from one document shows in the others. Self-hosted
  stores need this version of the store; with an older one, documents keep their own schedules.
- [MINOR] **Retrospectives.** **Plan > Retro** looks back over a sprint or a program increment: what was committed
  to, what was added after it started and why, what was removed, finished, dropped and carried over, the points at the
  start against the end, and the working days spent in each status. Adding a ticket to a sprint that is already
  running asks for a reason, which can be skipped and given later. A ticket's dialog and its Gantt bar show its time
  in each status. Tickets now keep a history of their status, sprint and estimate changes, saved with the document;
  it starts with this version, so earlier changes are not shown. Reports are about the work, never per person.
- [MINOR] **Your team's own statuses.** **Team > Settings > Statuses** lets a team name the statuses its tickets move
  through - _In review_, _Testing_, _Cancelled_ - in place of the fixed To Do, In Progress and Done. Each status says
  what it means (not started, in progress, in verification, done or dropped), which is how progress, capacity and
  feature status count it: only done work counts as completed, and dropped work counts toward nothing. In a workspace
  the statuses are shared by every document in it.
- [MINOR] **Edit on the diagram with the Inspector closed.** Right-click a node or boundary and choose **Rename**, or
  select it and press **F2**, to type its name where it sits. **Tags** in the same menu tags every node you
  right-clicked. **Edit details** opens the Inspector on what you right-clicked; if you keep the Inspector closed, it
  closes again when you click back on the diagram.
- [MINOR] **Edge labels are typed on the edge.** Double-click a label, choose **Edit label** in the right-click menu,
  or press **F2** with the edge selected - or double-click the line itself, which also works for an edge with no
  label. Double-clicking a label used to re-center it; that is now **Reset label
  position** in the right-click menu and the Inspector.
- [PATCH] **Edges inside a boundary can be edited again.** Once such an edge was selected, its label could not be
  dragged and it could not be bent: the press landed on the line and moved the canvas instead. On any selected edge,
  the handle for adding a first bend no longer sits on top of the label.
- [MINOR] **Sub-diagrams hide the inputs and outputs you are not using.** Ports that nothing inside is wired to are
  hidden until you choose **Show unwired** next to the path at the top of the canvas, which says how many there are.
  Wired ports always show, and the parent node still counts what is unwired. The choice is per person.
- [MINOR] **Plan board: filter by assignee and champion.** **Assignee** and **Champion** above the board narrow the
  cards, in the backlog, the sprints and the Gantt chart, to the people checked. A sprint with hidden cards counts
  them as "3 of 14"; capacity always describes the whole sprint.
- [MINOR] **Planning poker.** In a workspace, **Planning poker** on the Plan tab lets the team estimate together. You
  go through a program increment's unestimated items one after another - an epic at a time, blockers first - with each
  item shown in full. Votes stay hidden until the person who started the session reveals them, and the number you
  settle on becomes the item's points. Hidden means hidden: the store does not send anyone else's vote to your browser
  before the reveal. Needs the store updated to this version.
- [PATCH] **Fewer requests to the store.** A workspace document that nobody had ever presented a demo of asked the
  store "is anyone presenting?" in a continuous loop. It now waits to be told, as intended.
- [MINOR] **Plan board: focus mode.** **Focus** above the board gives the whole window to one program increment and
  its tickets: the app's header and tabs are covered, the planning detail above the sprints is left out, and each
  sprint scrolls its own cards under a header that stays in place. **Esc** or **Exit focus** returns.
- [PATCH] **Plan board: one kind of filter.** **Show**, **Sprints** and **Epic** above the board are now the same menus as
  **Assignee** and **Champion**. The row of sprint buttons became the **Sprints** checklist, so the toolbar stays on
  one line.
- [MINOR] **Plan board: sprints no longer list their epics.** The stack of epic progress cards under each sprint's
  capacity bar is gone, leaving the column to its markers and its tickets. Each ticket still shows its epic, the
  **Epic** filter narrows the board to one, and **Features** shows where every epic stands.

## [1.5.0] - 2026-12-10

- **Feature champions.** An epic can be given champions: the team's go-to people for that feature, as
  distinct from whoever is assigned the work. Everything beneath the epic is covered by them through the hierarchy.
  A feature has up to three champions unless the team changes the limit in **Team > Settings**.
- **Plan > Features.** A new section of the Plan tab lists every epic with its champions, its progress and
  whether it is on track, at risk or off track, with the reasons: work left over from a sprint that ended, a marker
  date passed or about to be missed, blocked work, and unstarted work that no longer fits in the days its assignee
  has left in the sprint, after the capacity the sprint reserves. It can be narrowed to one champion's features.
  A champion who knows better than the plan can state the status with a note; what the plan works out to stays
  beside it.
- **Features elsewhere.** Requirements has a **Champion** filter that shows a person's epics and everything
  beneath them, and a demo's Plan segment can show **Feature status** on stage: for every feature, one
  champion's, or each champion in turn. A list too long to read at once continues on the next beat, so no feature
  is left out. Stepping can give each feature a beat of its own, or open each at-risk and off-track feature where
  it is listed to show the work flagged beneath it: nested cards, each with the work's title, why it is flagged,
  its status, assignee, points and sprint.

## [1.4.0] - 2026-12-08

- **The plan in a demo.** A new **Plan** segment shows part of the Plan tab on stage, always as the plan
  stands at that moment: a Gantt chart of the whole plan, one PI or one epic, drawn to fit the stage and optionally
  stepped through a sprint or an epic at a time; a PI summary with its goal, objectives, capacity and markers; or a
  sprint summary of what is done and what is not.
- A marker dated at the very start or end of the Gantt chart no longer sits half under the item column.
- **One set of priorities.** Requirements, tickets, other work items and epics can be given a priority: _Critical_, _High_,
  _Medium_, _Low_ or _Lowest_ to start with. A team sets its own levels under **Team → Settings → Priorities**:
  rename, recolor, reorder, add or remove them, and the order is what sorting follows. In a workspace the levels
  are shared by every document. The Requirements view gains a **Priority** filter, a **Sort by** menu and a bulk
  **Priority** action; the Plan board gains **Sort by priority** and shows each card's priority. Priority is included
  in the Markdown and PDF exports. A requirement's earlier _Must / Should / Could_ reads as _High / Medium / Low_.
- **PI objectives and business value.** A new built-in **Objective** item type belongs to a program
  increment, is either _committed_ or a _stretch_, and carries a business value (1 to 10) given at PI planning and a
  realized value (0 to 10) scored at the end, with a note on why. Each program increment on the Plan tab lists its
  objectives and totals planned value, realized value and the percentage achieved; planned counts committed
  objectives only. Objectives and their values are included in the Markdown and PDF exports.
- **Comments on requirement items.** Every item has a Comments section with threads and replies. A thread
  is a plain comment or one that _needs resolution_, which stays open until an editor or its author resolves it;
  rows show a comment count and an **Unresolved comments** chip filters to what is waiting. Viewers of a workspace
  document can comment (comments are kept by the store beside the document, like demo feedback); only editors can
  delete. Deleting a thread or an item asks first and then deletes the comments under it at once; comments are not
  restored by undo and are not part of any export. Feedback from a demo that a requirement was made from is shown
  with that requirement's comments.
- **Mentions and notifications.** In a workspace document, typing `@` in a comment lists the people the
  document is shared with; whoever is mentioned gets a notification under the new bell in the toolbar, which counts
  what is unread and opens the document, item and comment. Notifications can be marked read or unread and
  dismissed; the store keeps that per person (`/v2/me/notifications`).
- The document file format is now schema 0.10 (priority levels, objective fields and in-document comments). Older
  files open unchanged.

## [1.3.0] - 2026-12-07

- **Present a demo live.** While presenting, **Go live** lets everyone who has the document open follow
  along, beat by beat. In a workspace that includes people who can only view the document; only editors and owners
  can present. In a session shared by link, anyone in it can present or follow. Followers can step through on their
  own and rejoin. Deployments: the store gains `GET`, `PUT` and `DELETE /v2/documents/{docId}/presentation`, with no
  change to the database.
- **Feedback on demos.** Anyone watching a demo can leave feedback on the beat on screen, from the
  presentation or the Demos view, and select text on it to say exactly what they mean. Everyone watching sees
  what has been said. In a workspace that includes people who can only view the document. Editors
  review it in the Demos view, go to the beat it is about, resolve it, or turn it into a requirement. Deployments:
  the store gains `GET` and `POST /v2/documents/{docId}/feedback` and `PATCH` and `DELETE
/v2/documents/{docId}/feedback/{itemId}`, with no change to the database.
- **Scenarios could disappear from a shared document.** A browser opening a workspace document, or joining
  a session, for the first time could replace the document's scenarios with none. It no longer does.

- **Sharper exports.** Exporting a scenario has a new **Quality** choice: Standard (1920 x 1080), High
  (2560 x 1440) or Ultra (3840 x 2160). Higher qualities render the same pictures with more pixels, for video, PNG
  and PDF; a GIF goes up to 1920 x 1080.

- **Demos.** A new **Demos** tab builds a presentation from the document: scenario walkthroughs, slides
  written in Markdown, images, and code that changes from one state to the next. In each state you can emphasize
  whole lines or just the text you select, and show its output beneath, colored as JSON or another language, with the lines that
  changed marked if you want. Movement between code states is animated for
  you. Present a demo full screen or export it as an MP4, GIF, PDF or PNGs. A demo refers to its scenarios rather
  than copying them, so it stays current. Demos are saved with the document; files are now schema 0.9, and older
  files open unchanged.

## [1.2.1] - 2026-12-05

- **Releases publish all at once.** The release workflow now runs the test suite once, builds all three images and
  the site, and only then publishes them together. A failed test or build publishes nothing.
- Fixed failing test

## [1.2.0] - 2026-12-05

- **A breadcrumb for finding your documents.** The toolbar now starts with where the open document is kept -
  **This browser** or its workspace - followed by its title. Choose it to open another document: its menu lists this
  browser and your workspaces, shows the documents in whichever you pick, and has **New document**, **New workspace**
  and **Add a copy of this document here**. This replaces opening documents from File > Documents.
- **Workspace settings in their own window.** The cog beside a workspace's name opens its members, documents,
  deleted documents, and for owners its name. **Store administration** moves to the breadcrumb's menu.
- **A tidier toolbar.** The save status is an icon that shows words only when something needs attention,
  Documentation and the GitHub link are together under **Help**, and **Libraries** is in the File menu. File >
  Documents is now **Storage and local documents**: the documents kept in this browser, storage, timed copies and the
  store connection.
- **Sign in from the toolbar.** An editor set up with a store that can sign people in now has a **Sign in**
  button in the toolbar. Signed in, it shows your name, with **Sign out** under it. Editors with no store, or a store
  with no sign-in, show nothing.
- **Workspace teams: undo, instant updates, and "you".** Undo and Redo now cover changes to a workspace's
  team. A team change reaches everyone else as it is made, not a few seconds later. The assignee list puts you first,
  and the Plan tab has a **My work** button showing only what is assigned to you. Two people with the same name are
  now both added to the team.
- **Mermaid diagrams in the SRD's Markdown.** Beside **Export .md**, choose whether diagrams are written as
  embedded images, as before, or as Mermaid flowcharts that GitHub, GitLab and most wikis draw from text. The choice is
  kept with the document.
- **Turn a custom relationship type round.** Under **Manage relationship types**, a custom blocking type now
  has an **A first** / **B first** menu, so you can change which item has to be finished first without creating the
  type again. A change that would make items wait on each other in a circle is refused.
- **A roomier SRD settings panel.** The template menu and tabs stay in place while the settings scroll, the
  JSON save, load and reset buttons sit beside the template menu, and the diagram controls take one row. Its menus
  are now the same ones the rest of the app uses.
- **Consistent controls in File > Documents.** Buttons, menus and text boxes in the documents window and the
  administration page now all look and size the same.
- **Set an edge's line from its right-click menu.** Right-click an edge, or a selection with edges in it, to
  change its **Line type**, **Routing**, **Thickness** and **Direction** without opening the Inspector.
- **Shift + click and Ctrl + click add to the selection.** Shift + click on a node or edge started a selection
  box instead of adding it, and Ctrl/Cmd + click sometimes replaced the selection. Both now add to it, or take the
  clicked item out, every time.
- **Longer titles in Link requirement.** The list under a node's **Link requirement** cut titles well short of
  the panel's edge. Titles now use the full width and end in an ellipsis.
- **Menus close when you click the diagram.** The File menu, the account menu and other pop-up menus stayed
  open when you clicked on the canvas. Clicking anywhere outside one now closes it.
- **Checkboxes in the SRD.** A Markdown task list in the SRD preview and PDF showed its boxes as `[x]` and
  `[ ]`. They are now drawn as ticked and empty checkboxes.
- **Unreadable button on hover.** In a scenario, **New step from selection** turned its label the same blue
  as its background when hovered. The label now stays readable.
- Menus and pickers opened from the canvas now also stay above an open window.
- **If you run a store:** `GET /v2/workspaces/{id}/team/updates` accepts `wait=<seconds>` and holds the request until
  the team changes. A proxy in front of the store must allow a request to stay open for 25 seconds. Upgrade the store
  with the editor; against an older store the editor goes on asking every few seconds.

## [1.1.1] - 2026-12-04

- The workspace's editors and owners are put on its team automatically, once each.

## [1.1.0] - 2026-12-04

- **One team per workspace.** A workspace now has a single team - its members, their time off, holidays and
  working-day settings - shared by every document in it. Change it from any document and every other one has it. The
  first time an editor opens a document in a workspace, the team that document was carrying is added to the
  workspace's; nobody already there is overwritten. Viewers see the team and cannot change it. A document that is not
  in a workspace keeps its own team, as before.
- **"Depends on" was read backwards.** When A depends on B, the sprint board refused to schedule B until A was
  scheduled ahead of it. B is now the one that comes first: on the sprint board, in the Gantt's conflicts and in the
  Dependencies view. A custom blocking relationship type can now say which of its two items has to be finished first.
- **Pickers opened behind the item window.** Viewing an item from the Plan tab, the lists for adding a
  relationship, choosing a sprint, a category, an assignee or points opened underneath it. They now open on top.
- **If you run a store:** it serves each workspace's team under `/v2/workspaces/{id}/team`. Nothing needs migrating,
  and `store/openapi.json` describes the new routes. Upgrade the store with the editor: an editor on this release
  pointed at an older store keeps using each document's own team.

## [1.0.2] - 2026-11-17

- Fixed vite configuration not serving `mjs` file in production environment.

## [1.0.1] - 2026-11-17

- Fixed CSS issue

## [1.0.0] - 2026-11-17

### Workspaces replace the encrypted workspace

- **Workspaces.** When the editor points at a store, **Workspaces** in the document manager lets you sign in, pick or
  create a workspace, add a copy of the open document to it, and open or delete its documents. A workspace document
  saves to the store as you edit. There are no keys, devices or approvals.
- **Roles.** Each person is a viewer, an editor or an owner, set by the workspace's members and by identity-provider
  groups mapped to a role. Owners manage both under **Members**. Viewers see a document and cannot change it; the
  toolbar shows **View only**.
- **Live editing without a link.** Everyone who can edit a workspace document is in one live session when they open
  it, with each other's cursors and changes.
- **Deleted documents.** **Deleted** in the workspace panel lists what was deleted and how long it is kept. Editors
  and owners can restore a document; store administrators can hold one or remove it for good.
- **Administration.** Store administrators get an **Administration** page: every workspace with its people, groups,
  documents, last activity and status; a side panel to manage the selected one; who has access to what across the
  store; and every deleted document still being kept.
- **Choosing a store.** **Store** in File > Documents shows which store this browser uses and lets you point the
  editor at another by its address.
- **The encrypted workspace is removed**, along with device enrollment, comparison codes, recovery codes, key rotation
  and access requests. The store and its administrators can now read workspace documents.
- **Before upgrading**, open each document you want to keep in the previous release and save it to a file (File >
  Save), then import it into a workspace on the upgraded store. There is no migration tool, and this release cannot
  read the old store.
- **If you run a store:**
  - Workspaces and documents are served under `/v2`. The `/v1` routes of the encrypted workspace answer 404; health,
    sign-in and room tokens keep their addresses. `store/openapi.json` describes every route.
  - `CRYPTO_MODE`, `RECOVERY_PUBLIC_KEY`, `RECOVERY_PUBLIC_KEY_FILE`, `AUTO_ACCESS` and `JOIN_EVIDENCE_RETENTION` are no
    longer read. `ADMIN_GROUPS` names the group whose members administer the store, and `WORKSPACE_CREATION` sets who
    may create workspaces.
  - Set `RELAY_TOKEN_SECRET` on the store and the relay, so that someone removed from a workspace cannot rejoin a live
    session.
  - An existing database is upgraded in place and nothing in it is deleted. `docs/trusted-store.md` lists what can be
    dropped afterward.
  - The deployment guides and example deployments are rewritten for workspaces.

### Requirements: a table, verification and requirement details

- **Table.** The Requirements view opens as a table, one line per item. Click a line to open the item beneath it.
  **Cards** and **Split** are still there, and a layout you already chose for a document is kept.
- **Edit in place.** An open item, in the table or as a page in the split view, has no edit mode: change the title,
  type, tags, description, criteria and relationships where they stand.
- **Verification.** Requirements and constraints have a verification status (Not verified, Verified, Failing), a
  method (Test, Demonstration, Inspection, Analysis) and a short note.
- **Acceptance criteria.** Task-list lines in an item's description (`- [ ] ...`) are its acceptance criteria. Check,
  add and remove them from the open item.
- **Priority, status, owner and target.** Requirements have a priority (Must, Should, Could), a status of their own
  (Draft, In review, Approved, Implemented), an owner (the accountable stakeholder: a team member or a typed name) and
  a target milestone.
- **Coverage.** A line above the items shows how many are on the diagram, described, covered by acceptance criteria
  and verified, with buttons that filter to the ones that are not.
- **Who is editing.** In a live session, a table line shows a dot when someone else is working in that item, and the
  open item shows who.
- The toolbar is rearranged as find, arrange, add, and every menu in the view has the same look.
- The Markdown export includes all of the above. Existing documents need no change.

### Diagram: palette, Inspector and zooming out

- **Palette.** The palette is a rail of buttons with the open palette's list beside it. A search box looks through
  every palette at once (`/` jumps to it, `Enter` adds the first match), and the last six things you added are listed
  under **Recently used**.
- **Inspector.** A selected component shows its icon, name and type at the top with **Open sub-diagram** directly
  beneath. The rest is in sections that fold and remember whether you folded them.
- **Zoomed out.** Below 60% zoom each component shows only its name, drawn larger the further out you are. Exported
  images are always drawn at full detail.
- **Boundaries** no longer have a pale gray fill that grew paler where they nest, and their outline sits on their real
  edge.
- **Minimap.** Off until you turn it on from the canvas controls.
- Clicking a node or edge with a mouse selects it without opening the description popup. Hovering, or a tap on a
  touch screen, still opens it.

### Plan tab

- Timeline, Team and Skill Tree are one **Plan** tab with four sections: **Board**, **Gantt**, **Dependencies**
  (formerly Skill Tree) and **Team**.
- The backlog is a column on the left of the board that folds to a rail. Drop a card on it to unschedule the card.
- **Show** narrows the board to one program increment and to any of its sprints.
- Capacity reads as one line and one bar per sprint and per program increment. Click a sprint's capacity for the
  breakdown by person.
- Markers are a strip of chips above the board.
- In the Gantt chart, each blocked or at-risk item says why on its own row.

### Toolbar: Share and one save status

- **Collaborate** is now **Share**. For a workspace document it says which workspace the document is in and opens its
  members; it no longer offers a session link, which could have let someone outside the workspace watch the document.
- The toolbar shows one save status, which says where your work is.
- Filled buttons are darker, so their white text is easier to read.

## [0.98.2] - 2026-10-13

- Fixed duplicate ports in sub-diagrams when a node had multiple edges to the same node.

## [0.98.1] - 2026-10-12

Tweak to release pipeline

## [0.98.0] - 2026-10-12

### Duplicate scenarios and steps

- In the **Scenarios** panel, a new copy button next to **Present** and **Export** copies the whole scenario (every
  step, its narration, levels, and highlights) as "Title (copy)" and opens the copy
- Each step row has its own copy button, which inserts the copy right after that step and opens it.
- Copying a copy is named "(copy 2") and so on, not "(copy) (copy)". The copy shares nothing with the original, so
  editing one never changes the other.

### Reusable diagram fragments

- Select some nodes, right-click and choose **Save as fragment**, then give it a name.
- The palette has a new **Fragments** tab. Drag a fragment onto any diagram in any document: it lands with fresh ids,
  its top-left corner at the drop point.
  - It brings its connections, boundary contents and sub-diagrams with it.
  - You can rename fragments (double click) or delete them (click the bin twice)
- Saving removes things that only make sense in the source document: requirement links, document links, locks, internal
  level data and edge bends
- Fragments are stored in this browser, are checked when loaded, are copied at 1MB each, and stay in sync across tabs

### Filters and bulk edit (Requirements)

- Tags: these didn't exist on requirement items before. Each card has a tag editor that suggests tags already in the
  document, and tags match ignoring case. Search and the Markdown export include them.
- Filter: the toolbar has a filter button that opens Status, Assignee, Sprint and Tag menus
  - Choices within one menu are alternatives, different menus must all match
  - Unassigned, backlog, and untagged options find unplanned work
  - It works with search, every grouping and both layouts, and is remembered per document for each person
- Select: the toolbar's select button adds checkboxes to cards and to the rows in the split view's outline. Shift-click
  selects a range.
  - A bar appears to set status, sprint, category, or assignee, or to add or remove a tag
  - Each change is a single undo step, and in a shared session the whole change arrives together
  - Status, sprint, and assignee only apply to work items, matching what the cards show
  - Only checked items that are currently shown are changed

## [0.97.0] - 2026-10-12

- Baseline for this changelog. Earlier release notes are on the
  [GitHub Releases](https://github.com/JBraunsmaJr/system-design/releases) page.
