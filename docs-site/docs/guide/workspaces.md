# Workspaces

A **workspace** is shared storage for a team's documents, kept on your
organization's server. Everyone in it can open the same documents from any
browser they have signed in on, and changes are kept without anyone
remembering to save or send a file.

Workspaces are optional. With no store set up, the editor behaves as it
always has: documents live in your browser, sessions are started from a
link, and nothing leaves the machine.

::: tip The short version
A **workspace** is where documents live. A **session** is who is in one right
now. Opening a workspace document puts you in its session automatically.
:::

::: warning Who can read a workspace document
Documents in a workspace are stored on your organization's server as they
are. Its administrators can read them. The editor says so wherever it shows
workspaces. [How your work is protected](/guide/security) has the detail.
:::

## Signing in

Choose **Sign in** in the toolbar. You are sent to your organization's
sign-in page and brought back to the document you had open. The button is
there only when your editor is set up with a store that can sign people in;
without one there is nothing to sign in to, and it is not shown.

Once you are signed in, the button becomes your name, with **Sign out** under
it.

That is all there is to it. There is nothing to set up on each browser, no
code to compare, and nobody has to approve you: the workspaces you can use
are there as soon as you are signed in.

## Finding your documents

The toolbar starts with a breadcrumb: where the open document is kept, then
its title. The first part reads **This browser**, or the name of the
workspace the document is in.

Choose it to open another document. Its menu lists this browser and each of
your workspaces; choose one to see the documents in it, with a search box,
and choose a document to open it. From the same menu you can start a **New
document**, create a **New workspace** if your organization lets you, and
open **Storage and local documents**, where the documents kept in this
browser are renamed, duplicated and removed.

Choose a workspace and then **Workspace settings** to open its **settings**. They have a section for
each thing you can look after: **General**, **Members**, **Documents**, and for owners **GitLab** and **Automation**.

### If your editor has no store

Some copies of the editor are not set up with a store - the public one, for
example. **File → Storage and local documents** then shows **No store**. Choose **Connect to a
store** and type the address your administrator gave you. The editor checks
that a store answers there before remembering it, and reloads.

The address is remembered in this browser only. **Change** lets you point at
a different store or stop using one. Documents already in your browser stay
where they are whichever you choose.

## Which workspaces you have

A workspace is yours in one of two ways, and its settings tell you which:

> You are an editor here, through the group /platform-eng.

- **Through a group.** Your organization's sign-in tells the store which
  groups you are in, and a workspace can give a whole group a role. Join the
  group and you have the workspace the next time you sign in.
- **By name.** An owner of the workspace added you.

If you expected a workspace and it is not there, sign out and in again:
groups are read when you sign in. If it still is not there, ask one of its
owners, or your administrator.

| Role       | You can                                                         |
| :--------- | :-------------------------------------------------------------- |
| **Viewer** | Open the workspace's documents and follow changes to them.      |
| **Editor** | Also create, change, delete and restore documents.              |
| **Owner**  | Also rename the workspace and decide who is in it, and as what. |

## Putting a document in a workspace

Open the document, choose the breadcrumb at the start of the toolbar, pick
the workspace, and choose **Add a copy of this document here**.

The workspace gets a copy, and the editor switches you to it. The original
stays in your browser, untouched; delete it from your documents list if you
no longer want it. From then on the copy saves to the workspace as you work.

## Opening one

Choose the breadcrumb at the start of the toolbar, pick the workspace, and
choose the document. It arrives from the store with everyone's changes.

The "Linked document" field on a diagram node offers workspace documents
too, including ones you have never opened.

## Saving

A workspace document keeps itself up to date. Every change goes to the
workspace within a second or so, and the save indicator says where your work
is.

If the store is unreachable, the editor says so and keeps working. Your
changes stay in your browser and go up when it returns.

## Working together

Opening a workspace document puts you in a live session with everyone else
who can edit it and has it open. You see their cursors, their selections and
their names, and their edits arrive as they type. Nobody shares a link.

Concurrent edits **merge**. Two people editing the same diagram both keep
their work; there is no last-writer-wins and no overwrite. Someone who edits
while disconnected keeps those changes too, and they are merged when they
come back.

**Viewers** are not in the live session. They see changes a few seconds
after they are made. The toolbar shows **View only**, and the document
cannot be changed from their browser: nothing can be dragged, typed or
deleted, and trying says why. To change a document, ask one of the
workspace's owners for the editor role.

## The team

A workspace has one team: its members, their time off, the holidays and the
working-day settings on the [Team](/guide/team) page. Every document in the
workspace uses it, so someone added from one document can be assigned work in
any of them, and their time off counts against every plan.

The first time an editor opens a document in a workspace, whatever team that
document was carrying is added to the workspace's. People the workspace
already has are left as they are, and the workspace's holiday and points
settings are kept unless nobody has set up its team yet. After that the
document uses the workspace's team, and taking someone off it takes them off
for every document.

The people who can edit in the workspace are put on its team for you: you,
when you open the workspace or one of its documents, and everyone added to the workspace by
name as an editor or owner. Each person is added once, so if you take someone
off the team - an owner who does no sprint work, say - they stay off. Someone
the team already lists under the same name is not added again. People who can
only view are not added. Anyone else, you add on the Team page as before.

Viewers see the team and cannot change it. Changes reach everyone else with
the workspace as they are made, whichever of its documents they have open,
and ones made while the store is unreachable go up when it returns.

**Undo** and **Redo** in the toolbar cover the team as well as the document:
they go back through your own changes in the order you made them, whichever
of the two each one was to.

Because the editor knows which team member you are, the assignee list puts
you first, marked **(you)**, and the Plan tab has a **My work** button that
shows only the items assigned to you.

### Who signs in as whom

Each member on the Team page has a **Signs in as** setting: the account of the
person they are. It decides whose tickets are "mine", and who is told when a
ticket is assigned. It fills itself in when the name on the team is the same
as the name your sign-in provider gives, ignoring case.

When the two names differ, the person ends up on the team twice: once as you
typed them, and once under their sign-in name. An owner fixes that by choosing
the account under **Signs in as** on the member you want to keep. You are
asked before the other one is merged into it. Their time off moves over at
once, and their tickets in each document move when an editor next opens it.
Merging can't be undone.

- Someone is in the list once they have opened the workspace. Before that the
  store hasn't heard of them, whatever group they are in.
- A member has one account. Choosing another takes the place of the first.
- **Nobody** is for a member who never signs in. An account set to nobody
  isn't put back on the team.

A file saved from a workspace document carries the workspace's team as it
was at that moment, so the file still opens with the right people somewhere
else.

A document that is not in a workspace keeps a team of its own.

## The schedule

A workspace also has one schedule: its program increments, their sprints and
the markers on the [Plan](/guide/timeline) tab. Every document in the
workspace plans against the same ones, so a sprint means the same two weeks
in each of them, and a change made from one document shows in the others.

- **The first document brings its schedule.** When a workspace has no
  program increments yet, the first document an editor opens there gives it
  its own. Nothing about that document's plan changes.
- **A document that joins later uses the workspace's.** Its markers are
  added to the workspace's. A sprint with the same dates as one of the
  workspace's is taken to be that sprint. For any other sprint that holds
  tickets, you are asked once where those tickets go: choose a sprint of the
  workspace, or leave them unscheduled in the backlog. **Not now** keeps the
  document on its own schedule until it is next opened.
- **A sprint deleted from the workspace** puts its tickets back in the
  backlog, in every document.
- **Viewers** see the schedule and cannot change it. Nobody can change it
  until the store has answered: unlike a document, the workspace's schedule
  is not edited while the store is out of reach.

A document keeps the schedule it came with, and goes back to it if it is
ever opened outside a workspace. Saving a workspace document to a file
writes the workspace's schedule into the file.

## Tickets that belong to the workspace

A ticket, an epic or an objective can belong to the workspace instead of one
document, so that several documents plan the same piece of work and see the
same status.

- **Move one there.** In the Requirements tab, choose **Select**, select the
  work items, epics or objectives, and choose **Move to workspace**; or use the building
  button in a ticket's dialog. Each gets an id from the workspace's own
  numbering (`WORK-12`). References to the old id in the document are
  rewritten, the old id still finds it in search, and its history and
  comments go with it. If its text names something that stays in the
  document (`#ADR-2`), that becomes a link which opens the document on it.
  Moving is one way.
- **Promote the whole document.** Open the document switcher, choose the
  workspace the document is in, and choose **Promote this document**. Every
  ticket, epic and objective the document has moves in one step, with
  the links between them. Requirements, decisions and the rest stay in the
  document. The same action is at the bottom of the workspace tickets dialog
  in the Requirements toolbar, as **Move all to the workspace**.
- **An epic and its tickets.** Moving an epic or an objective offers to move
  what is under it too. If you leave some behind they stay under the epic and still
  count toward it; the epic's **Workspace** mark says how many were not
  moved.
- **Use one in another document.** The building button in the Requirements
  toolbar lists the workspace's tickets this document does not have. Add the
  ones it plans or links to; you can also create a new workspace ticket
  there. A document shows only the workspace tickets it has added.
- **One ticket, everywhere.** A workspace ticket is marked **Workspace**. A
  change to it from any document shows in every document that uses it.
  Deleting it from a document only stops that document using it.
- **Links.** A link between two workspace tickets is the workspace's. A link
  between a workspace ticket and one of the document's own, such as an epic
  and a ticket under it that was not moved, stays in the document. It becomes
  the workspace's once the other end is moved too.
- **Sharing one.** The link button on an open ticket copies a link that
  opens it in the workspace's own view, for anyone in the workspace.
- **Types.** The workspace has one list of item types. A document's type is
  matched to it by name, and added to the workspace when it has none by that
  name.
- **Without the store.** Each document keeps the id, title, status, points,
  sprint and assignee of the workspace tickets it uses. When the store
  cannot be reached they show as **Workspace, not current** and cannot be
  changed until it can.
- **History.** What happens to a workspace ticket - each change of status,
  sprint or estimate - is recorded by the store, with when and who, and
  cannot be edited. The retrospective and a ticket's time in each status are
  worked out from that record. A ticket moved from a document keeps what the
  document had recorded.
- **Viewers** see workspace tickets and can comment on them, and cannot
  change or move them. They aren't offered the controls that would.

### The workspace's own view

A document shows the workspace tickets it uses. To see all of them, choose
**Workspace view** beside the workspace's name at the start of the toolbar. It is
also in the document switcher: choose the workspace, then **Open workspace
view**. The view that opens has:

- **Tickets**: every ticket, epic and objective the workspace has. New ones made here
  belong to the workspace from the start and need no document. Each has its
  [comments](./requirement#comments), here and when opened from the other tabs. They are the
  same ones you see on that ticket in a document. Type `@` to mention someone in the workspace.
  The table has a column each for the sprint, the assignee, the points and
  [what the merge requests are waiting for](#merge-requests). Click a column's name to
  sort by it, and a value to change it. **My work** shows only your tickets.
  Finished tickets are left out until you turn on **Show done**, which says how many there are. Searching, or filtering by
  a finished status, finds them either way.
- **Board**, **Gantt** and **Retro**: the workspace's plan across all of its
  documents, as on a document's [Plan](/guide/timeline) tab, with
  [planning poker](/guide/timeline#planning-poker) for its tickets.
- **Breakdown**: each of the workspace's objectives, the epics under it and
  their tickets in the order they can be done, as in a document's
  [Breakdown](/guide/timeline#the-breakdown-section). It shows what belongs
  to the workspace: move a document's objectives there, or add them here with
  **+ Objective**. An objective still in a document is not shown, and its
  epics are under **Not tied to an objective**.
- **Team**: the workspace's members, their time off and the working-day
  settings. It is the same team every document in the workspace shows on its
  Team page, so time off entered in either place counts everywhere.
- **Demos**: demos that belong to the workspace, to present its plan to
  stakeholders. They work as a document's [demos](/guide/demos) do, with two
  differences: plan segments show the workspace's plan, and a scenario
  segment can be any scenario from any document in the workspace, listed
  with its document's name and drawn on that document's diagram. A
  [release](/guide/timeline) in the workspace's view goes into these demos.
- **Security**: the services the workspace ships, and what was found in them.
  See [Security](#security).
- **Documents**: the documents in the workspace, to open one.

Deleting a ticket here deletes it from the workspace. Documents that used it
show it as **Removed from workspace**, as they last knew it, until it is
deleted there too.

**Open here when I start** makes this browser open on the workspace's view
instead of the last document. A document you choose, there or anywhere else in
the notebook, still opens directly. **Back to the document** closes the view.

What the ids start with is chosen when the workspace is made, and an owner can
change it under **General > Ticket ids** in the workspace's settings. A new prefix applies
to new tickets; existing ones keep their ids, and no number is ever used twice.

No two workspaces can have the same prefix, including one a workspace used
before. Workspaces that already shared one keep working, and their settings say
so. Give each its own.

### Security

Track which services a release ships, which were scanned for vulnerabilities,
and what is being done about what was found. Editors and owners import scans
and decide; everyone in the workspace sees the results. The notebook doesn't
scan anything itself.

1. Scan each service with [Trivy](https://trivy.dev) and save the report as
   JSON: `trivy image --format json --output orders.json ghcr.io/acme/orders:2.0`.
2. Open the release and choose **Import scans** under **Security**. Pick the
   reports, several at once, and confirm the service for each. A name you
   confirm is remembered for next time.

The **Security** tab has two pages:

- **Findings** lists everything scans found in the workspace, each
  vulnerability on one line, most severe first. Search it, or filter by
  severity, service, release, decision or ticket. Select some to create tickets
  or decide, as in a release. It starts with what is **Outstanding**: in the
  release that shipped last, or in one still to come. **Resolved** is what
  only older releases have. **Upgrade to** is the version of the package that
  has the fix, and **Found in** is which of your releases have the vulnerability.
- **Services** is where you rename or archive a service, add names it has in
  scans, link it to components on the workspace's diagrams, and choose
  **History** for its findings in each release.

- **In the release.** Each service shows its latest scan and its findings by
  severity. **Not scanned** is not the same as nothing found. Choose **Not in
  this release** for a service that doesn't ship in it. A scan imported by
  mistake can be removed.
- **About a vulnerability.** Choose its id, in a release or a service's
  **History**, to read its description, what fixes it, its CVSS score and
  where it was found. On a ticket, choose the badge with the shield. All of it
  comes from Trivy's report, so nothing is looked up online. Only the
  references are links to other sites.
- **New, carried over, resolved.** Compared with the service's last scan for an
  earlier release. Nobody sets resolved: a finding is resolved when a scan no
  longer reports it. Scan every severity every time. Comparing a scan of only
  some severities with a full one shows findings as new or resolved that are not.
- **Tickets.** Select findings and choose **Create tickets**: one for each
  service and package. They are numbered like the workspace's other tickets
  and have a shield. The description says how to fix each vulnerability, and
  the priority follows the most severe one. A finding with an open ticket
  doesn't get another. One in a package that has an open ticket is added to
  that ticket, which can raise its priority but never lowers it.
- **Closing tickets.** When a scan you import no longer reports anything a
  ticket covers, the ticket is marked as done. The import lists those tickets
  first; clear the checkbox to leave them open. A ticket planned for a release
  that hasn't shipped needs a scan for that release. A finding decided as **Not
  affected** doesn't keep a ticket open. Open tickets with nothing left to fix
  are also listed in the release and under **Findings**, with **Mark as Done**.
  This is another reason to scan every severity: a scan that leaves some out
  looks as if they were fixed.
- **Decisions.** Choose the decision on a finding to say **Fix planned**, **Not
  affected**, **Risk accepted** or **Deferred**, and why. It stands in later
  releases. Only **Not affected** takes a finding out of the figures.
- **Shipping.** Critical findings that are open or only planned, and services
  not scanned, are warned about beside **Mark as shipped**. They don't stop it.
- **After shipping.** Vulnerabilities are often published later, so you can
  scan and import for a shipped release too, and decide on what is found. It
  marks findings as **Since shipping**, and still says what was outstanding at
  the end of the day it shipped. Tickets made from it go to no release until
  you choose one.
- **Finding one.** Press **Ctrl+K** and type a CVE id, a package or part of
  the title. It opens with the services and releases that have it, the
  decision and the tickets. It looks through the 50 newest scans.

In an air-gapped network, Trivy needs a copy of its vulnerability database
brought in, which is also where the descriptions come from. Scan with
`--skip-db-update --skip-java-db-update --offline-scan` so it doesn't try to
download one. Bring in a new copy regularly: a scan only finds what its
database knows about.

Findings are never written into a document or its file. A
[demo](/guide/demos#showing-the-plan) or its Markdown is different: once you
export or copy it, what is still open in your release leaves the workspace with
it. Turn **Show security** off if it shouldn't.

Removing a scan takes it out of the release; what it found stays on the server.

### Scrum

On the workspace's **Board**, choose **Meetings → Scrum** to go through the team one person at a time, full screen. It always
shows the sprint that is running. If two are, it shows both.

- **Next** marks the person done and goes to whoever is next. **Back**, or choosing someone at the top, marks nobody.
  The left and right arrow keys do the same as **Back** and **Next**. **Clear done mark** is there for a misclick.
- Someone with the whole day off is skipped, but can still be chosen.
- **Shuffle order** mixes the order once per scrum. Turned off, it is the order on the Team page. Changing it partway
  only moves people who haven't gone.
- **Status** shows a person's tickets by status, with anything unfinished from earlier sprints underneath. **Stuck** shows
  only the tickets that need something, with the reason, and skips people who have none. Your browser remembers which
  one you used.
- A tag on a ticket, such as **In Progress → In Review**, is what changed since the last scrum. The first time, it is
  since the previous working day.
- Click a ticket to open it. Comments about that ticket go there.
- **Team notes** are for everything else. A note stays on the list at every scrum until someone checks it off. Older ones
  are under **Earlier notes**.
- **Wrap-up** comes last: tickets nobody has, the notes still open with **Copy as Markdown**, and who hasn't gone.

Who has gone, the order and the notes are saved in the workspace for the day, so you can close it and pick up where you
were. **Start over** clears who has gone. Viewers can open it, move around and read the notes, but only editors
change anything.

#### Following along

Whoever runs the scrum can choose **Go live**, so people can follow on their own screen instead of a shared one. Everyone
else in the workspace's view is offered **Follow along**. Their screen then shows the same person, the same mode and the
same open ticket. A ticket you are writing a comment on stays open.

Move by yourself and you are on your own until you choose **Follow** again. Only the presenter marks people done. Another
editor who chooses **Go live** takes over, and leaving the scrum ends it.

#### Merge requests

If the workspace is connected to GitLab, each ticket that [links to a merge request](./requirement#merge-requests-and-links) shows what that is
waiting for: a failed pipeline, merge conflicts, requested changes, unresolved threads or approvals. It also points out a
ticket that is still open when its merge request was merged. With several merge requests, each has its own list.

You see this wherever a ticket is:

- **the scrum**;
- **a ticket's dialog**, opened from the Board, Gantt or Breakdown;
- **the open ticket** under Tickets, whether in the table or on its own, beneath each link;
- **the list of tickets**: a column in the workspace's table, and an icon beside a ticket in **Split**;
- **the Board**, where a card says the most serious thing and how many more there are. Point at it for all of them. Only
  open tickets in sprints that have started say anything.

It works the same in a document's Requirements and Plan tabs, for tickets that belong to the workspace. Tickets kept in the document only
have the link.

What GitLab said is saved in the workspace, so everyone sees the same thing. An open page picks up changes within 30
seconds.

The board, the scrum and an open ticket say how up to date it is. **Refresh** asks GitLab again about every ticket shown,
or the open one, and everyone else gets the answer too. Viewers can use it. GitLab is also asked when a link is added, when a scrum starts, and when
you open a board or a ticket that wasn't checked in the last five minutes. With a [webhook](#webhook), GitLab says when
something changes and you rarely need **Refresh**.

If GitLab can't be reached, the last answer stays, with a note that says why.

### Notifications

The bell in the toolbar, and in the workspace's own view, tells you when:

- someone **assigns you** a ticket or epic that belongs to the workspace;
- one of yours is **no longer blocked**: everything that had to be finished first is done, dropped, or no longer linked;
- a ticket of yours **needs you in GitLab**: its pipeline failed, someone asked for changes, or it is ready to merge;
- the **GitLab token** of a workspace you own runs out: two weeks before, three days before, and when it has.

You hear about GitLab when the server does: within seconds with a [webhook](#webhook), otherwise when someone next opens
the ticket or uses **Refresh**. What was already so when a merge request was linked isn't news.

Choosing one opens the ticket in the workspace's view. You are not told about changes you make yourself or about work
that is already closed, and a notification goes away when it stops being true, for example because the ticket went to
someone else. Tickets kept in a document do not notify anyone; [move them to the
workspace](#tickets-that-belong-to-the-workspace) for that. Mentions in comments arrive in the same place.

## Automation

A pipeline can set pull request links and statuses on the workspace's tickets
through the store's API. It does so as a **service account**, which an owner
makes under **Automation** in the workspace's settings.

- **Create one.** Give it a name, such as `CI`, and choose what it may do:
  **Set links**, **Set status**, or both. Its token is shown once. Copy it
  into your pipeline's secrets; it cannot be shown again.
- **Links.** A service account with **Set links** adds and removes links on a
  ticket. A link never changes a status.
- **Statuses.** A service account with **Set status** sets a ticket's status
  only when the pipeline names the status, and only to one you have chosen
  under **Statuses automation may set**. With none chosen it sets no status.
- **Its name in history.** What a service account changes is recorded in the
  ticket's history as made by it, such as "CI (automation)".
- **Revoke.** The bin beside a service account revokes it. Its token stops
  working at once. To replace a token, revoke the account and make a new one.

A service account can act only on this workspace's tickets. It cannot open
documents, see members, or do anything else.

The address to call is shown under **Automation**, with the id of each status.
[Automation & CI](./automation) has the calls themselves, with examples for
curl, GitHub Actions and GitLab CI.

## Deleting, and getting a document back

An editor can delete a document from a workspace with the bin beside it in
the workspace's settings. It is gone for everyone in the workspace, but not at once from the store: your
organization keeps deleted documents for a period, so a mistake can be
undone.

Open **Documents** in the workspace's settings and choose **Show** beside **Deleted documents** to see what is being kept and for
how long, and **Restore** to bring one back. If you had it open, saving
resumes when you return to the tab.

## Managing a workspace

A workspace's settings open from **Workspace settings** in the breadcrumb's
menu, after you choose the workspace, or from **Members of …** in the Share panel. Owners can change what is
there.

**Members** lists the people added by name and the groups that have a role.

- **Add someone** by typing their name. They can be found once they have
  signed in at least once.
- **Add a group** by typing its name as your sign-in provider reports it,
  and picking a role. Everyone in it has that role the next time they sign
  in. Your own groups are suggested; any other is typed.
- Change a role with the menu beside a person or group, or remove them with
  the bin.

Someone with more than one role - their own, and one from a group - has the
highest of them. To give someone less than their group has, they have to
come out of the group.

The editor asks before a change that would take away your own access or
leave the workspace with no owner.

The workspace's name is under **General**. Changing it changes it for everyone.

### Classification

Under **General**, an owner can choose a **Classification** for the workspace, such as **CUI**, or type one. Every
[demo](./demos#classification) in the workspace then has it at the top and bottom of its slides unless it sets its own,
and an [SRD](./srd#headers-and-footers) without a banner uses it. The names of the files they are exported to start
with it.

It is a label: it does not change who can see the workspace or what is in it.

### Connecting GitLab

If your server is set up for it, an owner sees **GitLab** in the workspace's settings. Paste an access token there and
the workspace's tickets show [what their merge requests are waiting for](#merge-requests).

Use a **group or project access token** limited to this team's projects, with the `read_api` scope and the
**Reporter** role. A personal token works, but it sees everything that person sees and stops when they leave.

Everyone in the workspace sees merge request summaries through this one token, including people with no access to the
project in GitLab. They see states, counts and who asked for changes, not titles or what was written.

The token is tried before it is saved, and never shown again. If it has an end date, the workspace's owners are
[told before it runs out](#notifications). **Test** tries it, **Replace** swaps it, for example
before it expires, and **Remove** deletes it from the server. It still works in GitLab until you revoke it there.

#### Link by title

Turn on **Link by title** and nobody has to paste links. Start the title with the
ticket's id:

| Title                          | Linked to           |
| ------------------------------ | ------------------- |
| `#PLAT-12 \| Retry on timeout` | PLAT-12             |
| `PLAT-12: Retry on timeout`    | PLAT-12             |
| `Draft: #PLAT-12 \| Retry`     | PLAT-12             |
| `#PLAT-12 #PLAT-13 \| Retry`   | PLAT-12 and PLAT-13 |
| `Undo the change from PLAT-12` | nothing             |

- Only work items that belong to the workspace are linked: tickets, bugs and the like, not epics and not tickets kept in
  a document.
- Correct the title and the link moves to the right ticket.
- Remove a link yourself and it isn't added again. Links you added yourself are never removed.
- The workspace needs a [ticket prefix](#the-workspace-s-own-view) no other workspace shares.
- The token has to be able to see the project.

#### Move tickets

Turn on **Move tickets** and the status follows GitLab:

| Merge requests on the ticket       | Status      |
| ---------------------------------- | ----------- |
| Any is a draft                     | In Progress |
| None is a draft, at least one open | In Review   |
| All are merged                     | Done        |

Before it is turned on, you see which tickets would move and confirm. You can pick another status for each line, such as
Testing for merged, or **Don't move**.

- **The one furthest behind decides.** Two merged and one still a draft is In Progress.
- **Closed without merging doesn't count.** If all of them are closed, the ticket stays where it is.
- **A finished or dropped ticket is never reopened.** If a new merge request really does belong to it, move the ticket
  yourself.
- **Move a ticket by hand** and it stays there until its merge requests reach another line of the table.
- The ticket says when GitLab moved it, and which merge request did.

Don't combine this with a [pipeline that sets statuses](./automation). They would undo each other.

#### Webhook

With a webhook, GitLab tells the server when something changes, usually within seconds. Without one, the same things
happen, but only when someone opens the board, starts a scrum or uses **Refresh**.

1. In GitLab, open the group or project, then **Settings > Webhooks > Add new webhook**. A group webhook covers all its
   projects. It needs GitLab Premium or Ultimate and the Owner role on the group. A project webhook needs Maintainer.
2. Paste the **URL** from the workspace's settings.
3. Select **Comments**, **Merge request events** and **Pipeline events**.
4. Generate a **signing token**, copy it, and add the webhook. GitLab shows it once.
5. Paste the token in the workspace's settings and save.

Then use **Test** in GitLab. The settings say when the last event arrived. If none does, ask whoever runs the server to
check [the network and certificate](/deployment/workspace-store#gitlab-webhooks).

GitLab before 19.1 has no signing token. Type a secret token of at least 16 characters there and paste the same one here.

GitLab doesn't send an event for everything. A conflict caused by someone else's merge, or one thread resolved out of
several, shows up at the next check.

## Losing a laptop

Sign-in is your organization's, so that is where a lost machine is dealt
with: change your password there, and ask your administrator to end your
sessions. Nothing about the workspace needs replacing.

Documents you had open are still in that browser's storage. If that matters,
treat the laptop as you would one holding the files themselves.

## What the server can see

Everything in a workspace. See [How your work is protected](/guide/security).
