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

Upgrade the store together with the editor, security is kept there. There's nothing to run.

### Releases

- A release's lists are in boxes you open and close: what's in it, what was found in it, and finished work with no
  release. Each says how much is in it, and shows 10 at a time.

### Security

- [MINOR] A workspace can track the services it ships and what their vulnerability scans found. Import Trivy's JSON
  reports for a release, several at once, and the release shows each service's findings by severity, and which
  services were not scanned.
- Choose a vulnerability to read its description, its fix, its CVSS score and where it was found. It all comes from the
  report, so it works in an air-gapped network. A ticket shows the same for what it is to fix.
- Select findings to make **Security Fix** tickets of them. Each says how to fix what it covers and gets its priority
  from the most severe finding. Importing again never makes a second ticket, and a closed
  ticket whose findings are still reported is flagged.
- Importing a scan marks tickets as done when it no longer reports what they cover. It lists them first, and you can
  turn that off.
- Record a decision on a finding: fix planned, not affected, risk accepted or deferred. It stands in later
  releases until it's changed, and one past its review date is flagged.
- A release says what is new, carried over and resolved since the one before, and warns before you ship with open
  critical findings or services not scanned.
- Import scans for a release that has shipped too, for vulnerabilities published later. It marks what was found since
  and still says what was outstanding when it shipped.
- **Ctrl+K** finds vulnerabilities by id, package or title, and shows every service and release that has them.
- A release's demo and its Markdown have a **Security** part, which you can turn off. Turn on **List what was resolved**
  to name each vulnerability resolved, for stakeholders who need more than the count.
- The new **Security** tab lists every finding in the workspace, each vulnerability on one line. Filter it by severity,
  service, release, decision or ticket, and make tickets or decide from there. It also has each service's history.
- **What's next** and **Next up** put security tickets ahead of other work of the same priority. Critical ones are offered from the backlog even when the sprint is full.
- Filter the board and tickets by service.
- The images are built on Node 26.15.1 with current Alpine packages, which fixes known vulnerabilities in BusyBox,
  OpenSSL, musl and zlib. The store image no longer contains npm.

## [1.10.0] - 2026-12-31

Upgrade the store together with the editor, the new notifications and the workspace's classification come from it. It adds
a column by itself, there's nothing to run.

### Notifications

- With webhook integration, the notification bell now informs you when your ticket(s) need something from you:
  its pipeline failed, or someone asked for changes. It'll go away on its own once resolved.

### GitLab

- A ticket shows what its merge requests are waiting for wherever you open it. Before, you only got that on the
  board, in the scrum and in the ticket's dialog, not under **Tickets** or a document's **Requirements** tab.
- It's right under each link now, so a merge request isn't listed twice. One that's ready to merge is green.
- An open ticket says how long ago GitLab was synced, and has its own **Refresh**.

### Tickets

- The workspace's **Tickets** table shows the sprint, the assignee, the points and what the merge requests are
  waiting for. **On the diagram** and **Verification** columns have been removed. A document's
  **Requirements** table keeps its columns.
- Click a column's name to sort by it, click again to turn it around. Works in a document's **Requirements**
  table too.
- Change the priority, status, sprint, assignee and points right in the table, no need to open the ticket.
- Group by status, sprint or assignee. By sprint, the current one is at the top.
- Finished tickets are left out of the workspace's **Tickets** until you turn on **Show done**. It says how many
  there are, and searching still finds them.
- Filter by what the merge requests need: blocked, in review, ready to merge, merged or none. Only shows up if
  the workspace is connected to GitLab.
- **My work** is on the workspace's **Tickets** tab too.
- The **Cards** view is gone from **Tickets** and **Requirements**, **Table** and **Split** do the job better.
- Performance enhancements have been made to make hundreds to thousands of tickets more scalable.
  - Scroll-based pagination to reduce DOM clutter
  - Memoization enhancements
- In the table, what belongs to the workspace is marked with an icon next to its ID, so the marks line up. Open the
  ticket or point at the icon for the details.
- **No description** only counts work that isn't finished.
- **Promote this document** works with more than 100 tickets. It used to say the store couldn't be reached.
- Long lists of relationships and children scroll on their own now, so an epic with 80 tickets doesn't push its
  comments way down the page. Same for the finished work in a release.
- In **Split**, the list marks the tickets whose merge requests need something.
- The workspace says "tickets" where it used to say "requirements", and a description is called **Description**
  everywhere, not **Statement** in some places.

### Board

- **What's next**, **Planning poker** and **Scrum** are in one **Meetings** menu. When a planning poker session is
  on, it still gets its own button so you can join.
- Once a sprint is over, its finished tickets fold into one line, like "42 done". Click it to see them.
- Gantt has a **Collapse all**, and it remembers how you grouped it and what you folded.
- Dragging a ticket is smooth with 1,000+ tickets in the backlog. The backlog loads more as you scroll, and searching
  it still finds everything.
- Sprint dates read like "Dec 12 – Dec 25, 2026". In the list of sprints, the start matches the date box next to it.
- A ticket that's in no sprint is in the **Backlog** everywhere, not "Unassigned" in the sprint menu.
- A ticket's links are under **Merge requests and links**, it used to say pull requests.

### Releases and demos

- A release can go in a demo: when it shipped, then each epic with the work you delivered, and what's in
  the next release. That's the next version up, or pick one yourself. In a demo, add a **Plan** segment and show a **Release**.
- **Demo outline** on a release is now **Demo**. It shows you the slides instead of a long list, and **Create
  demo** makes a demo out of them.
- The demo you link to an epic plays right after it, and the note you wrote shows under the epic's slide. Before,
  neither made it into a demo.
- Show what a sprint delivered in a demo: add a **Plan** segment and pick **What we delivered**. You get the goal,
  each epic with the work you finished, and what's in the next sprint. Add a note to an epic, or a demo to play right after it.
  It follows the latest sprint, so you can use the same demo every review. Works for a program increment too.
- See how your last sprints went side by side, what you committed to and what you finished. It's on **Plan > Retro**,
  and there's a **Trend** for demos. Use program increments to look further back.
- Mark your demos with a classification, like CUI. It's a thin banner at the top and bottom of every slide, when you
  present and in every export, and the exported file's name starts with it. Set it once in the workspace's settings under
  **General**, or per demo. You get a warning when a demo has less than its workspace. It's only a label, it doesn't
  limit who can see what.
- New **Timeline** segment. Paste your dates one per line, like "2024 OCT: Published prototype MVP", and they're
  put in order by year with a line for today. A long list goes on to the next slide, or show them one at a time.
- Slides have a subtitle, and a layout with an image next to the text. Images can have a caption.
- Text that's too long for a slide gets a bit smaller, and you're told if it still doesn't fit.

### Solution requirement document

- Dates in the PDF and Markdown read like "Dec 12, 2026", same as the rest of the app.
- If you leave the classification banner empty, the PDF uses the workspace's.
- The date that's generated on is local time, no longer a different timezone.

### View only

- View-only users no longer see things they don't have permissions to touch. You're still able to leave comments, though.

## [1.9.0] - 2026-12-30

Upgrade the store together with the editor. It adds a table by itself, there's nothing to run.

### Team

- Each team member in a workspace has a **Signs in as** setting, so you can say which account is which person.
  It's filled in for you when the names match. If someone is on the team twice because their sign-in name is different,
  an owner picks their account on the one to keep and the other is merged into it, tickets and time off included.
- Opening a workspace puts you on its team, not just opening one of its documents. **My work** and **(you)** work in the
  workspace view now.

### Comments

- You can `@mention` people who get into a workspace through a group. They show up once they've opened it, they
  don't have to comment first.
- Typing `@` in a comment only ever found the first 10 people in the workspace. It finds everyone now.

## [1.8.0] - 2026-12-30

Upgrade the store together with the editor. With an older store, **Go live**, `@mentions` in the workspace view, the
token warning and the new GitLab settings aren't there.

### Scrum

- **Go live** lets people follow the scrum on their own screen: same person, same mode, same open ticket. They
  can look around on their own and rejoin. Viewers can follow too.
- In **Stuck**, a ticket with several merge requests now shows which problem belongs to which one.

### GitLab

- Merge requests can link themselves. Start the title with the ticket, like `#PLAT-12 | Retry on timeout`, and it
  shows up on the ticket. Owners turn this on in the workspace's settings.
- Tickets can move with their merge requests: draft is In Progress, open is In Review, merged is Done. You can pick
  other statuses. If a ticket has several, the one furthest behind decides. Finished tickets are never reopened.
- Webhooks. GitLab tells the store when something changes, so tickets update within seconds instead of when someone
  opens the board. GitLab has to be able to reach the store. The docs cover the setup.
- The board has a **Refresh** button and says when GitLab was last checked. A refresh updates it for everyone, and
  open pages pick up changes within 30 seconds.
- Cards on the board now say what their merge requests are waiting for.
- You also see this for workspace tickets in a document's Plan tab. Before, it was only in the workspace view.
- Workspace owners get a notification before the GitLab token expires: two weeks before, three days before, and
  when it has expired.

### Workspaces

- Workspace settings are easier to find your way around. General, Members, Documents, GitLab and Automation each
  have their own page instead of one long scroll.
- Every workspace has its own ticket prefix, and you choose it when you create the workspace. If two of yours
  already share one, they keep working, but you need to change one before linking merge requests by title.
- You can `@mention` people in comments from the workspace view. The notification takes them straight to the
  comment.
- Esc now leaves **Focus** on the board in the workspace view. Before, nothing happened.
- Clicking a notification while another tab of the workspace view was open didn't show the ticket. Now it does.

### Requirements

- You can now add pull request and merge request links to a ticket from the Requirements tab. Before, you could
  only do it in the ticket's dialog on the Plan tab.

## [1.7.0] - 2026-12-29

### Workspaces

- You can now read and write ticket comments in the workspace view. Before, you had to open a document that
  used the ticket.
- Added a scrum mode to the workspace board. Click **Scrum** and go through the team one person at a time, full
  screen, with their tickets for the current sprint.
  - Go next, back, or jump to anyone. It remembers who has gone, so you can close it and pick up where you were.
  - Keep the team's order or shuffle it. People who are off that day get skipped.
  - **Status** shows everything a person has. **Stuck** only shows tickets that need something and why.
  - Tickets that changed since the last scrum are tagged with what changed.
  - Team notes carry over to the next scrum until you check them off.
- Planning poker is now on the workspace board too, so you can estimate the workspace's tickets without opening
  a document.
- Fixed saves and other changes in a workspace sometimes taking up to 20 seconds to go through.
- Tickets can show what their GitLab merge requests are waiting on: failed pipelines, conflicts, unresolved
  threads, requested changes and approvals. It's in the scrum and when you open a ticket. An owner adds a GitLab
  token in the workspace's settings.

### Deployment

- Set `GITLAB_URL` and `SECRETS_KEY` on the store to let workspaces connect to your self-hosted GitLab. Both
  are optional. See [Workspace Store](docs-site/docs/deployment/workspace-store.md#gitlab).
- The example nginx config now turns on HTTP/2. If you copied it earlier, add `http2 on;` under `listen 443 ssl;`
  (needs nginx 1.25.1 or later).
- Added a guide for networks with self-signed certificates or their own CA. See
  [Internal Certificates](docs-site/docs/deployment/internal-certificates.md).

## [1.6.0] - 2026-12-28

### Workspaces

- Tickets, epics and objectives can belong to a workspace, so several documents can plan the same work. Pick some
  with **Select** > **Move to workspace**, or use **Promote this document** in the document switcher to move them all.
  - They get a new id from the workspace. The old id still finds them, and history, comments and references like
    `#ADR-2` come along.
  - Change one from any document and the rest see it. If the store isn't available you get the last known version,
    read-only.
- Workspaces have their own view, with every ticket and epic across all documents plus the board, breakdown,
  Gantt, retro, demos and team. Open it with the **Workspace view** button in the toolbar. Check **Open here when I
  start** if you want to land there.
- Documents in a workspace share one schedule (program increments, sprints and markers), same as they already
  share a team. The first document brings its schedule. When another one joins later, you're asked where the tickets in
  its sprints should go.
- Added planning poker for workspaces. Go through a program increment's unestimated items as a team. Votes stay
  hidden until whoever started the session reveals them, and the number you settle on becomes the points.
- The bell now tells you when someone assigns you a workspace ticket, or when one of yours is no longer blocked.
- Added service accounts, so a pipeline can add pull request links to workspace tickets and set their status if
  you allow it. Owners create them in the workspace's settings. The new Automation & CI page in the guide has examples
  for curl, GitHub Actions and GitLab CI.

### Planning

- **Plan > Breakdown** replaces Dependencies. It goes top-down: objectives, then their epics, then tickets in
  the order they can be done. Lines show what's blocking what, and they're bright red if something was started or planned
  before its blocker is finished.
  - Anything not tied to an objective is listed separately, and you can link it from there.
  - It only follows **Parent of** links. If you linked objectives some other way, you'll need to link them again.
- Added **What's next** above the board for when you need something to pick up mid-sprint. Choose a person to see
  their work first. **Start** assigns the ticket and moves it to in progress, **Add** pulls it into the sprint.
- Added **Next up** in the backlog to help fill the next sprint. It puts the best candidates first and says why,
  and keeps blocked work separate.
- Teams can set their own statuses under **Team > Settings > Statuses**. Each one is marked as not started, in
  progress, in verification, done or dropped, and that's what progress and capacity go by.
  - The defaults are now Backlog, To Do, In Progress, In Review and Done. Work without a status shows as Backlog instead
    of To Do.
- Tickets and epics can be marked **Deprioritized**, which also marks everything under them and everything that
  depends on them. Use **Keep in scope** on anything that should stay. **Move to backlog** on a sprint clears it all out.
- Added a **Bug** type with its own ids (`BUG-1`) and icon. **Found in** is now on bugs instead of tickets, but
  tickets that already have it filled in keep it. Existing workspaces get the type the next time they're opened.
- Teams can set up templates for new items under **Team > Settings > Templates**. A type can have more than one.
  Switching templates or types won't overwrite anything you've written.
- Pull requests, merge requests or any other link can be added to a ticket. They never change its status.
- The board can be filtered by assignee and champion. The other filters are the same kind of menu now, so the
  toolbar fits on one line.
- Added **Focus** on the board, which gives the whole window to one program increment. **Esc** gets you out.
- Sprints no longer list epics above their tickets. Use the **Epic** filter or **Features** for that.
- Cleaned up the ticket dialog. Status, priority, sprint, assignee and points are in a row under the title.
- The list under a sprint's **+** button is wider and no longer cuts off long titles so quickly.

### Retros, releases and demos

- Added **Plan > Retro** for looking back at a sprint or program increment: what was committed, added, removed,
  finished, dropped and carried over, and how long work sat in each status.
  - Adding a ticket to a sprint that's already running asks why. You can skip it and fill it in later.
  - History starts with this version, so older changes won't show up. For workspace tickets the store keeps it, and
    nobody can edit it afterward.
  - It's about the work. There's nothing per person.
- A retro can be shown in a demo's **Plan** segment. Leave it on the latest sprint and it stays up to date.
- Release markers now say what ships in them. Set a release on a ticket, or on an epic to cover its tickets. Mark
  it as shipped and done tickets show as **Delivered**, while anything still open is flagged to be moved.
- A release can build its own demo outline: what shipped, what slipped and what's next for each epic. Add notes,
  link demos and copy it as Markdown.
- Demos can include MP4 and WebM videos. Sound plays when you present and in the MP4 export. PDF, PNG and GIF
  exports use the first frame.

### Images, files and links

- Images can be added to descriptions, comments and slides. Paste, drop or use the image button. They show up in
  the SRD, Markdown exports and demos.
- Any file can be attached to a description or comment. Exports only list its name.
- In a workspace, files can be up to 50 MB and only people who can see the document can see what's in it.
  Outside of one, images and files are limited to 1 MB each. Large images are scaled down.
- Documents with images can be saved as a zip or as a single `.json`. Older versions can't open files saved by
  this one.
- Markdown exports can be a zip too, with an `images` folder instead of thousands of characters stuffed into the
  text.
- Press **Ctrl+K** (**Cmd+K** on macOS) to jump to a ticket, component, page, demo or another document.
- Added a link button to tickets, requirements and other items. The link opens the notebook right on that item.

### Diagram

- You can edit with the Inspector closed. Right-click a node or boundary to rename or tag it, or press **F2** to
  rename.
- Double-click an edge to type its label right there. Double-clicking used to re-center the label. That's now
  **Reset label position** in the right-click menu.
- Sub-diagrams hide inputs and outputs that aren't wired to anything. **Show unwired** at the top brings them
  back.
- Fixed edges inside a boundary not being editable once selected. You can drag the label and bend the line again.
- Fixed description popups opening while you're dragging something and getting in the way.

### If you run a store

- Upgrade the store along with the editor. Most of the workspace features above need it.
- Images and files are kept in PostgreSQL unless you point the store at an S3-compatible bucket with
  `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`. If you use a bucket, back it up too.
  - The workspace deployment files now come with a bucket and need `IMAGE_STORE_SECRET` in `.env`.
  - `MAX_FILE_BYTES` sets the size limit for files and videos (50 MB by default). Your proxy has to allow it as well,
    which is `client_max_body_size` in nginx.
- Fixed the editor constantly asking the store if anyone was presenting when a document had never had a demo
  presented.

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
