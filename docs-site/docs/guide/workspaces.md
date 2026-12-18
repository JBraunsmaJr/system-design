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

The cog beside a workspace's name opens its **settings**: who is in it, its
documents, what has been deleted from it, and for owners its name.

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
when you open one of its documents, and everyone added to the workspace by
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

A file saved from a workspace document carries the workspace's team as it
was at that moment, so the file still opens with the right people somewhere
else.

A document that is not in a workspace keeps a team of its own.

## Sprints and milestones

A workspace also has one calendar: its program increments, their sprints and
capacity reservations, and its milestones. Every document in the workspace
plans against it, so "Sprint 3" means the same two weeks in all of them. The
[Plan](/guide/timeline) tab says so under its section links.

How a document comes to use it depends on what it brings:

- **The first document in a workspace** gives the workspace its sprints and
  milestones, exactly as they are. Nothing in the document changes.
- **A document with no sprints of its own** uses the workspace's straight
  away.
- **A document that already has sprints** keeps them until an editor chooses
  **Use the workspace's** on the Plan tab. A dialog shows each of the
  document's sprints, how many items it holds and which of the workspace's
  sprints they will move to, matched by date. Items in a sprint with no match
  go to the backlog. Milestones the workspace does not have are added to it.
  Choosing **Use the workspace's sprints** makes the move, which Undo does not
  reverse; **Not now** leaves the document as it is.

After that, adding a sprint, moving a date or renaming a milestone from any
document changes it for all of them, and other people see it within a second
or so. Which items are related to a milestone stays with each document.

Changing the shared sprints needs a connection to the store. Without one you
can still read the plan and work on the document's items, and the editor says
so if you try. Viewers see the sprints and cannot change them. Undo and Redo
do not cover changes to the workspace's sprints and milestones.

A file saved from a workspace document carries the sprints and milestones as
they were at that moment. A document that is not in a workspace keeps its own.

## Promoting a plan

Planning happens in a document. When the team commits to the plan, an editor
**promotes** it from the [Plan](/guide/timeline) tab: the document's work
items and epics become **official work items** of the workspace.

- Each official item gets an id from the workspace, such as `ENG-412`. The
  `ENG` is the workspace's **key**, which an owner chooses when creating the
  workspace or at the first promotion; it cannot change once an item exists.
  The number is never used again.
- Requirements, goals, risks, decisions and the like stay in the document.
  Relationships, `#references` and comments that pointed at a promoted item
  follow it to its new id.
- The document has to be using the workspace's
  [sprints](#sprints-and-milestones) first, since official items are planned
  against them.

After that the official items still appear in the document, on its board and
in its lists, but they belong to the workspace:

- Changing one needs a connection to the store. Without it you can read them
  and keep working on everything else in the document.
- Every change is kept in the item's **History**, shown on the item with who
  made it and when.
- Comments on an official item are kept by the workspace. Anything said about
  an item before it was promoted moves with it, and the same discussion shows
  in the document and on the [workspace plan](#the-workspace-plan).
- An official item is **canceled**, not deleted: set its status to
  **Canceled**. Canceled work no longer counts toward capacity or a feature's
  progress.
- Undo and Redo do not cover changes to official items.
- The document stays in its workspace; it cannot be moved to another.

### Drafts

Work added to a document after its plan was promoted is a **draft**: planned
here, not official yet. Drafts are marked **Draft** wherever they appear and
still count toward capacity; a sprint that includes drafts says how many, and
so does a feature's row. The Plan tab always shows how many there are,
with **Promote drafts** to make them all official. Each draft also has its own
**Promote** button, which promotes that item at once, along with any draft
epics above it.

Viewers see official items and drafts and cannot promote or change them.

### The workspace plan

Each workspace has a **plan page** that shows its official work items from
every document together. Open the workspace in the location menu and choose
**Workspace plan** at the top of its list, or use **Open workspace plan** on
the Plan tab of any document in the workspace; the page opens in its own tab.

It has the same Board, Gantt, Features, Dependencies and Team sections as a
document's Plan tab, and changes made there reach every document that holds
the item. **New item** makes a work item that belongs to the workspace alone,
with no document behind it. Drafts are not shown: they belong to their
documents until promoted.

Open an item to see its comments, its history, and a link to the document it
came from. Mentioning someone in a comment notifies them; for an item with no
document, the notification opens the item here. **Item types** is where editors add, rename and recolor the types
an official item can have; a type can be removed once no item has it. A
document's own types are matched to these by name when its plan is promoted.

**My work** is offered once you are part of the workspace's team, which
happens the first time you open one of its documents as an editor.

## Deleting, and getting a document back

An editor can delete a document from a workspace with the bin beside it in
the workspace's settings. It is gone for everyone in the workspace, but not at once from the store: your
organization keeps deleted documents for a period, so a mistake can be
undone.

Choose **Deleted documents** in the workspace's settings to see what is being kept and for
how long, and **Restore** to bring one back. If you had it open, saving
resumes when you return to the tab.

## Managing a workspace

A workspace's settings open from the cog beside its name in the breadcrumb's
menu, or from **Members of …** in the Share panel. Owners can change what is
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

**Rename** changes the workspace's name for everyone.

## Losing a laptop

Sign-in is your organization's, so that is where a lost machine is dealt
with: change your password there, and ask your administrator to end your
sessions. Nothing about the workspace needs replacing.

Documents you had open are still in that browser's storage. If that matters,
treat the laptop as you would one holding the files themselves.

## What the server can see

Everything in a workspace. See [How your work is protected](/guide/security).
