# Timeline & PI Planning

The **Timeline** module provides a collaborative Program Increment (PI) planning and sprint scheduling engine. Designed for agile engineering teams, it bridges high-level architectural roadmaps with tactical delivery schedules by combining drag-and-drop sprint boards, real-time team capacity management, date-based milestones, and interactive Gantt charts.

![Timeline Overview](../images/timeline/overview.png)

Planning lives under the **Plan** tab, which has five sections:

| Section       | What it is for                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------------ |
| **Board**     | Program increments, sprint columns and the backlog. This page.                                               |
| **Gantt**     | The same work laid out across sprints. See [Board and Gantt](#_5-board-and-gantt).                           |
| **Retro**     | What happened in a sprint: what was added, carried over, and where time went. See [Retro](#_8-retro).        |
| **Features**  | Where each epic stands, and who champions it. See [Features & Champions](#_7-features-champions).            |
| **Breakdown** | What each objective is made of, in what order, and what is blocked. See [Breakdown](#the-breakdown-section). |
| **Team**      | People, time off and capacity. See [Team & Capacity](/guide/team).                                           |

The Plan tab reopens on whichever section you last used.

---

## 1. Program Increments & Sprints

Program Increments (PIs) provide multi-sprint planning intervals (typically 8–12 weeks) that align engineering delivery with architectural milestones.

### Adding a Program Increment

1. On the **Board**, click **+ Program Increment** in the toolbar.
2. The editor automatically initializes a new planning interval (e.g., `PI 1`, `PI 2`) starting seamlessly on the day following the previous PI's conclusion.
3. Sprints within the PI default to standard two-week (14-day) durations.

### Sprint Management & Cascading Dates

- **Edit sprints**: Sprint names and dates are folded away under **Edit sprints** on each PI, since they are set up once and rarely change. Click it to open the list.
- **Adding Sprints**: Click **+ Sprint** at the bottom of that list to add subsequent sprints.
- **Adjusting Durations**: Modify a sprint's end date from its row in the list.
- **Automatic Cascading**: Start and end dates for subsequent sprints automatically adjust when an earlier sprint is lengthened or shortened, keeping the timeline perfectly contiguous without manual re-calculation.

### Goals & Notes

- **PI goal and notes**: Every PI card has a goal line under its header and a **Notes** toggle for longer context -
  risks, decisions, dependencies.
- **Sprint goal and notes**: Click the target icon on a sprint row to set that sprint's goal and notes. Sprints with a
  goal show it under their name on the Sprint Timeline Board; hover it to read the notes.
- Goals are carried into the SRD roadmap: PI goals are listed above the sprint table and each sprint's goal has its own
  column.

---

### PI Objectives & Business Value

Each program increment has an **Objectives** section listing its objectives with their commitment, business value and
realized value. The heading shows the totals even when the section is folded:

- **Planned** is the business value of the _committed_ objectives.
- **Realized** is the realized value of every objective that has been evaluated, _stretch_ objectives included.
- **Achieved** is realized as a percentage of planned. Delivering a stretch objective can take it above 100%, and
  not delivering one costs nothing.

Click **+ Objective** to add one to the PI, or click an objective to open it and set its values. See
[Objectives and Business Value](requirement.md#objectives-and-business-value).

---

## 2. Milestones & Date-Based Markers

Milestones represent critical temporal events, releases, regulatory checkpoints, and architectural gates across the delivery timeline.

![Add Marker](../images/timeline/add-marker.png)

### Creating a Milestone Marker

1. Click **+ Marker** in the timeline toolbar or click the milestone indicator on any sprint column.
2. Select the milestone category:
   - **Release** (`📦`): Planned software or capability release.
   - **Deadline** (`🚩`): Contractual, regulatory, or external target deadline.
   - **Review** (`📋`): Architecture, security, or stakeholder review gate.
   - **Launch** (`🚀`): Production go-live or public deployment.
   - **Code Freeze** (`❄️`): Stabilization cutoff date prior to deployment.
   - **PI Boundary** (`📅`): Planning interval transition marker.
3. Enter a title, scheduled calendar date, optional version tag (e.g., `v2.4.0`), and descriptive markdown notes.
4. Associate specific requirement items or delivery tickets with the milestone.

Milestones appear as distinctive colored point-in-time indicators on sprint headers and Gantt chart timelines.

### Releases

A marker of the **Release** type is a release: something work ships in. Open
it to see its **Release** section. Its lists open and close from their headers,
which say how much is in each. **In this release** is open to begin with.

- **What ships in it.** A ticket is in at most one release. Choose it with the
  **Release** menu on the ticket, or for many tickets at once with **Select**
  in the Requirements tab. If the marker already has associated items, **Add
  the associated items to this release** puts them in.
- **Epics.** An epic names a **Target release**. The tickets under it take
  that release unless they name their own, or **No release**. This is how an
  epic ships in pieces: it shows how many of its tickets have shipped, reads
  **Complete** when all its tickets are closed, and **Delivered** when all of
  those that have a release have shipped.
- **Done, with no release.** The release lists done tickets that name no
  release. Select some and add them, or choose **No release** to say they
  ship in none; either way they leave the list.
- **Shipping.** **Mark as shipped** sets the shipped date to today; change the
  date if it shipped earlier, or choose **Not shipped** to undo it. A done
  ticket in a shipped release is **Delivered**. Delivered is not a status:
  nobody sets it.
- **Open work.** A ticket still open when its release ships is flagged in the
  release and reads **Missed** on the ticket. Move it to another release
  there, one at a time or all at once.
- **How long done work waited.** A shipped release reports the days between
  each ticket being done and the release shipping: the typical wait and the
  longest. It counts the tickets whose history says when they were done.
- **Found in.** A bug can name the release it was **found in**, apart from
  the release its fix ships in. Each release lists what was found in it.
  Tickets are not asked; change a ticket's type to _Bug_ if it is one.

- **Demo.** **Demo** on a release shows it as a [demo](/guide/demos): an
  overview, what was delivered for each epic, and what's next, on the slides
  your audience will see. It is made from the plan, so it is never out of
  date. **Create demo** makes a demo of it, **Add to a demo** puts it at the
  end of one you have. **What's next** is the next version
  up; choose another release, or **Nothing**. Once the release is in a demo,
  changing it here changes that demo.
  Choose an epic to add a note, shown under its slide, or a demo to play
  right after it. **Copy as Markdown** copies it all for notes or an
  announcement.

In a [workspace](/guide/workspaces), releases belong to the workspace with
the rest of its schedule, so every document in it sees the same ones.

---

## 3. Workable Item Assignment & Scheduling

The board has a backlog column on the left for scheduling unassigned actionable items (_Tickets_, _Workable Requirements_, etc.) into target sprints. It stays beside the sprints however far the board scrolls.

![Assignment](../images/timeline/assignment.png)

### Scheduling Items

- **Backlog column**: Lists every unassigned workable item, with a search box for long backlogs. Click the arrow in its header to fold it down to a narrow rail when you want the width for sprints; the rail still shows how many items are waiting. A long backlog loads more cards as you scroll. The count and the search box always cover all of it.
- **Drag-and-Drop**: Drag tickets directly from the backlog into any sprint column, or drag items between sprints to re-sequence work. Drop a card on the backlog, folded or not, to take it out of its sprint.
- **Inline Editing**: Set story point estimates, update status (`Backlog`, `To Do`, `In Progress`, `In Review`, `Done`), and assign team members directly on the sprint card.
- **Sort by Priority**: **Sort by priority** above the board puts the cards in the backlog and in each sprint in
  priority order, most urgent first. Each card shows its priority, which you set by opening the card. The levels are
  the team's own (see [Team & Capacity Management](team.md)).
- **Finished Sprints**: Once a sprint is over, the work finished in it is folded into one line, like _42 done_. Click it to
  see those cards. Work that wasn't finished stays on the board.
- **My Work**: In a workspace, where the editor knows which team member you are, **My work** above the board shows only the items assigned to you, on the board and the Gantt chart alike.

### Planning a sprint from the backlog

At sprint planning the question is which of the backlog should go in next. Choose **Next up** at the top of the
backlog column, or pick a sprint under **Plan for**, and the backlog is read for that sprint. It starts on the sprint
in progress, and offers that sprint and every later one.

- **Next up** lists the work that could start in the sprint, best candidates first. Each card says why it is where
  it is:
  - its **priority**, or its epic's when it has none of its own;
  - **Unblocks**: other work is waiting on it. Work that is already planned into a sprint counts for more;
  - **Continues** an epic that is already under way or already has work in the sprint;
  - **Unblocked**: what it was waiting on is now finished;
  - **After**: something it depends on is in the same sprint, so do that first;
  - **Over room**: its points are more than the sprint has left.

  Hover a reason to see the detail, such as which tickets it unblocks. **Add** on a card puts it into the sprint;
  dragging works as before.

- **Waiting on other work** lists what cannot start yet, with what it waits on: something unfinished that is not
  planned to be done before the sprint begins.
- **Deprioritized** lists work that has been set aside, which is not offered. See below.

The line above the list says how many points of room the sprint has left. Choose **Backlog order** under **Plan
for** to see the backlog as it was.

### What to work on next

Mid-sprint, when someone finishes a ticket and wonders what to pick up, **What's next** answers (under
**Meetings** above the board, in a workspace). It
looks at the sprint in progress (or, between sprints, the next one) and lists, in the order worth looking:

1. **Ready in the sprint**: work in the sprint that has not been started and has nothing in its way, most urgent
   first. Finishing what the team committed to comes before pulling in anything new.
2. **From the backlog**: work that could start now and fits the room that is left. It is ranked the same way as
   **Next up** - priority, what it unblocks, the epic it continues - and **Add** puts it into the sprint. A full
   sprint is offered only critical security tickets.
3. **Waiting on other work**: work in the sprint that cannot start yet, with what it waits on. Helping to finish
   that is often the most useful thing to do.

**For** narrows it to one person; in a workspace it starts on you. Their own unstarted work comes first (after critical security tickets), then work
nobody has taken, and never someone else's. The line at the top says how many points of room the sprint has, how
many that person has, and how much they already have under way. Work bigger than their room is not offered from the
backlog, unless it is a critical security ticket. **Start** assigns a ticket to them and moves it to the first in-progress status.

Within each list, security tickets come before all other work of the same priority: critical ones at the top of the
critical work, high ones at the top of the high. **Next up** in the backlog does the same. Critical security tickets
also come before a person's own work, and are offered from the backlog even when the sprint or the person has no room;
those say **No room left**, so you can move something else out.

Click any ticket to open it. Deprioritized work is never offered.

### Deprioritizing work

When something is set aside for now, open it and choose **Deprioritized** under **Scope**. You can add a line saying
why. This works on tickets and on epics, and it is separate from status: a half-built ticket keeps its status.

- **What follows.** Everything beneath a deprioritized item, and everything that depends on it, is deprioritized
  with it. Deprioritize an epic and its open tickets follow; so does work in other epics that depends on those
  tickets. Finished work is left alone. Nothing is written on the items that follow, so taking the mark off the one
  item takes it off them all.
- **Overriding it.** Open an item that follows and choose **Keep in scope**. It is in scope again whatever it hangs
  off, and so is what depends on it.
- **On the board.** A deprioritized card has a dashed outline and a **Deprioritized** badge; hover the badge to see
  what it follows from and why. A sprint with deprioritized work in it says how much at the top, with **Move to
  backlog** to take all of it out of the sprint at once.
- **In planning and the retro.** Deprioritized work is not offered under **Next up**, and the
  [Retro](#_8-retro) lists what was deprioritized during a sprint.

### Showing certain people's work

**Assignee** and **Champion** above the board narrow the cards to the people you check, in the backlog, on the board
and on the Gantt chart:

- **Assignee** shows work assigned to any of the people checked. **Unassigned** shows work nobody has, including work
  left with someone no longer on the team.
- **Champion** shows the [features](#_7-features-champions) of any of the people checked: their epics and everything
  beneath them, whoever the work is assigned to.
- With both set, a card has to pass both - for example, one person's work on another person's feature. They combine
  with the **Epic** filter and **My work** in the same way.

A sprint whose cards are partly hidden counts them as **3 of 14**. Only the cards are filtered: each sprint's capacity
bar and its release progress still describe the whole sprint, so a filter never makes a sprint look
emptier than it is. The choice is remembered per document in your browser and is not shared with collaborators.

### Choosing which sprints to show

The board shows every program increment and every sprint by default. To narrow it:

1. Pick a program increment from **Show** in the toolbar. Only that PI is shown.
2. **Sprints** next to it lists that PI's sprints. Check one to show that sprint alone, then check others to put them
   beside it. Uncheck a sprint to hide it.
3. **Clear sprints filter** in that list shows the whole PI again; **Show all program increments** under **Show**
   shows everything.

This suits teams that plan one sprint at a time as well as teams that plan several ahead. The choice is yours alone:
it is remembered per document in your browser, is not shared with collaborators, and only changes which columns the
board draws - capacity totals and the Gantt chart still cover every sprint.

### Focus mode

**Focus** above the board gives the whole window to the tickets, the way a sprint board in a ticket tracker does:

- The app's header and tabs are covered, and the board shows **one program increment**: the one you picked in
  **Show**, or the one in progress today if you were looking at all of them. Pick another from **Show** at any time.
- The program increment keeps its name, start date, capacity total and **Reserve Capacity**. Its goal, notes,
  objectives and sprint list are left out; hover its header for the goal.
- Markers stay on one line above the sprints, which scrolls sideways when there are many.
- Each sprint scrolls its own cards under a header that stays in place, so its dates, capacity bar and markers are
  always in view. A sprint's goal is shown when you hover its name.
- Filters, **Sort by priority**, **My work**, the backlog and drag-and-drop all work as they do outside it.

Press **Esc** or click **Exit focus** to return. The mode is remembered per document in your browser and is not shared
with collaborators.

### Planning poker

When the document is in a [workspace](/guide/workspaces), **Meetings → Planning poker** above the board lets the team agree on
points together, one item after another:

1. One person clicks **Planning poker** and **Start a session**. That person is the **host**. For everyone else with
   the Plan tab open, a **Join planning poker** button appears with the number of people in it.
2. **Going through** chooses the work to estimate: a program increment (the one in progress to begin with), the
   backlog, or all open work. **Start with ...** puts the first item that has no estimate in front of everyone.
3. The item is shown in full: its epic, category, sprint, assignee, what it is blocked by and blocks, and its whole
   description. **Open** opens the item itself, for its comments and links or to fix it on the spot.
4. Everyone picks a card: a number of points, or **?** for "I can't say". You see who has voted, but not what: the
   workspace's store does not send anyone else's vote to your browser until the round is revealed. Click your card
   again to take it back, or another to change it.
5. The host clicks **Reveal votes**, which turns every card over and shows the average and the range.
6. Talk it through, then anyone clicks the number under **Agree on** - the suggestion is outlined. That number becomes
   the item's points for everyone, as one undoable edit. The host can instead call **Vote again**.
7. **Next** moves everyone to the next item with no estimate. The arrows beside the title do the same, and step back
   to an item you want another look at; **See the list** shows the whole queue, to jump anywhere in it.

Items come up an epic at a time, in the document's order, with whatever blocks an item ahead of it - so the team
stays on one subject and sizes what something depends on first. Items that already have points are passed over. Once the
last one has its number, the item is cleared and everyone sees **Nothing left to estimate**; from there, go through
something else, pick an item from the list to estimate again, or end the session.

Only the host reveals votes or calls another round, so the cards are never turned over while someone is still
choosing. Anyone in the session can move to another item, record the agreed number, or **End for everyone**. If the
host leaves, whoever has been in the session longest becomes the host. **Leave** takes you out of the session; it
ends by itself when the last person leaves. Someone who can view the document but not change it can watch a session
but not vote.

The [workspace view](/guide/workspaces#the-workspace-s-own-view) has planning poker on its **Board** and **Gantt** too, for
all of the workspace's tickets. That session is separate from a document's: people join it from the workspace view.

A document that is not in a workspace has no planning poker: keeping votes hidden needs the store.

### Real-Time Impact Preview

When dragging items across the board, the drop target displays a live impact preview.

![Sprint Impact Preview](../images/timeline/sprint-impact-preview.png)

The preview highlights projected point totals, updated capacity percentages, and immediate warning badges if the assignment introduces dependency order violations.

---

## 4. Capacity Planning & Reservations

Effective PI planning requires accounting for operational overhead, maintenance, and uncertainty rather than allocating 100% of raw developer bandwidth to new features.

![Reservations](../images/timeline/reservations.png)

### Configuring Capacity Reservations

Click **Reservations** on any PI to configure capacity buffers.

![Reservation Details](../images/timeline/reservation-details.png)

- **Reservation Units**: Allocate buffers as **Story Points** or as a **Percentage of Total Capacity** (e.g., `20%`).
- **Categories**: Tag reservations for specific operational needs:
  - **Risk Buffer**: Absorbs scope discovery and estimation variance.
  - **Bugs & Maintenance**: Accounts for incoming defect triage and production support.
  - **Technical Debt**: Dedicated refactoring, dependency upgrades, and infrastructure hardening.
  - **Meetings & Ceremonies**: Sprint planning, demos, and organizational overhead.
- **Scope**: Apply reservations globally across all sprints in the PI, or target individual sprints (e.g., reserving extra hardening capacity during a pre-release sprint).

### Live Sprint Capacity Bar

Every sprint column displays a live capacity gauge comparing planned story points against available net capacity. The bar updates dynamically as tickets are added, resized, or reassigned.

---

## 5. Board and Gantt

The Plan tab provides two views of the same schedule, tailored for sprint-level execution and executive roadmapping.

![Swap to Gantt Chart](../images/timeline/swap-to-gantt-chart.png)

### Switching Modes

Click **Board** or **Gantt** in the Plan tab's section links to switch between:

- **Board View**: Columnar view organized by Program Increment and Sprint, optimized for backlog grooming and card dragging.
- **Gantt Chart**: Horizontal timeline visualizing work streams, epics, and milestone deadlines across months and quarters. Group the rows by epic, parent, sprint or type with **Group by**, and fold them all with **Collapse all**. Both are remembered for each document in this browser.

![Gantt Chart](../images/timeline/gantt-chart.png)

### Inferred Epic Scheduling

The Gantt chart automatically computes start and end spans for high-level Epics based on the scheduled dates of their underlying child tickets:

- **Automatic Date Spans**: An Epic's timeline bar spans from the start of its earliest child ticket's sprint to the conclusion of its latest child ticket's sprint.
- **Epic Filtering**: Pick an epic from **Epic** in the toolbar to isolate a single initiative across the timeline. Pick it again, or **Clear epic filter**, to show every epic.

---

## 6. Dependencies & Blockers

Scheduling mistakes, such as scheduling a dependent ticket before its prerequisite is completed, are flagged automatically.

![Visualize Blockers](../images/timeline/visualize-blockers.png)

- **Schedule Conflict Warnings**: If Ticket B depends on Ticket A, but Ticket B is placed in an earlier sprint than Ticket A, the system flags the conflict with a visual warning badge (`⚠️`).
- **Which one comes first**: _B depends on A_ and _A blocks B_ say the same thing: A is the prerequisite, and can be scheduled freely; B has to come in the same sprint or a later one. A custom blocking relationship type says which of its two items comes first when you [create it](/guide/requirement).
- **On the Gantt chart**: a blocked or at-risk item says why under its title in the item column, for example _Blocked by TICKET-26, not finished until 2026-11-15_. The banner above the chart counts them; click it for the full explanations and a link to each blocker.
- **Risk Indicators**: Hovering over conflict badges displays the exact relationship chain and recommends re-scheduling adjustments.

![Visualize Risks](../images/timeline/visualize-risks.png)

### The Breakdown section

The **Breakdown** section of the Plan tab shows what a program increment is meant to achieve and how its work gets
there. It opens on the increment under way; choose another, or all of them, under **Show**.

- **Top to bottom is what belongs to what**: each [objective](#pi-objectives-business-value), the epics that deliver
  it, and their tickets. This follows the _Parent of_ relationship and no other.
- **Left to right is what comes first**: a ticket is always to the right of what it waits on under the same objective.
  Tickets with no blocking relationships are beside them, under **Any order**.
- **Lines run from each blocker to what waits on it.** Bright red is out of order: work started before its blocker was
  finished, or planned for a sprint its blocker will not be finished by. Dark red is ordinary waiting. Gray is a
  blocker that is finished.

Epics start folded, except those with something out of order. Point at a ticket to pick out everything it waits on and
everything waiting on it; click it to open it. **Only blocked** leaves what is blocked and what it waits on.

**Tying work to objectives.** Click **Link an epic** on an objective, or **Link to objective** on an epic or ticket
listed under **Not tied to an objective**. That list is not a list of mistakes: upkeep and bugs often serve no
objective. An epic that supports two objectives is shown and counted under the first, and the second says where it is.

Tickets of the same epic that are planned in another increment, or in none, are shown with a dashed border and are not
counted.

A workspace has a Breakdown of its own, across all of its documents: see
[The workspace's own view](/guide/workspaces#the-workspace-s-own-view).

---

## 7. Features & Champions

A **feature** is an epic together with everything beneath it: sub-epics, tickets and their children. The **Features**
section of the Plan tab lists every feature with where it stands and why, so it can be walked through at a stand-up
or shown at a stakeholder meeting.

### Champions

A **champion** is the team's go-to person for a feature. A champion does not have to be doing the work (that is the
assignee); they oversee it and can say where it stands.

- Choose champions on the epic itself: in Requirements, in the item's detail in the Plan tab, or directly in the
  Features list. The first one chosen is the primary.
- Everything beneath a championed epic is covered by its champions through the parent/child hierarchy. A ticket is
  never given a champion of its own; its detail shows whose feature it belongs to.
- A sub-epic can have its own champions. For the work beneath it, the nearest championed epic is the one that counts.
- A feature can have up to three champions. The team can change that limit in **Team > Settings > Feature
  Champions**; lowering it removes nobody who already is one.
- Champions are optional. Features without one are listed under **Without a champion**, and nothing is flagged for
  lacking one.

### Status

Each feature's status is worked out from the plan as it is at that moment, so it never needs updating by hand.

| Status        | When                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------ |
| **Off track** | Work is unfinished in a sprint that has ended, or a marker's date has passed with work unfinished.     |
| **At risk**   | Unstarted work no longer fits in its sprint, work is blocked, or work is planned past a marker's date. |
| **On track**  | None of the above.                                                                                     |
| **Done**      | Every work item beneath the epic is done.                                                              |

The reasons are listed under each feature, naming the items involved. In detail, a feature is **at risk** when:

- **Unstarted work no longer fits.** For the sprint under way, each person's _To Do_ points in that sprint are added
  up, across all features, and compared with the points their remaining working days allow (their pace, less
  weekends, holidays, team days off and their own time off). Capacity the sprint
  [reserves](#_4-capacity-planning-reservations) is not room for planned work, so it is taken off: the share of a
  person's sprint capacity that is reserved, as the capacity matrix shows it, is taken from their remaining days too.
  If the work does not fit, their unstarted items are at risk.
  Unassigned work is judged one item at a time at the team's default pace. Work already in progress is not judged,
  because how much of it remains is not known.
- **Work is blocked** by an item that is not scheduled to finish first, or is not in a sprint at all.
- **Work is planned past a marker.** A marker linked to the epic, or to an item beneath it, covers that item and
  everything under it. Work in a sprint that ends after the marker's date, or in no sprint, is at risk.

Use **Championed by** to show one person's features, which is the view for a champion at a stand-up. The counts at
the top follow the filter.

### Stating a status

A champion sometimes knows what the plan does not: the blocker is being lifted today, or the work is in worse shape
than its tickets suggest. Click a feature's status to state it instead: **On track**, **At risk** or **Off track**,
with a one-line note saying why.

- The stated status is the one shown and counted. The row says it was set by hand and when, and shows the note.
- What the plan works out to stays beside it with its reasons, so nobody mistakes one for the other.
- Choose **Calculated** to go back to what the plan works out to.
- Once every item beneath the epic is done the feature is done, whatever was stated before.

### Elsewhere

- **Requirements**: the **Champion** filter shows a person's epics and everything beneath them.
- **Demos**: a Plan segment can show **Feature status** on stage, for every feature or one champion's, optionally
  stepping through a feature at a time. See [Demos](./demos).

---

## 8. Retro

**Plan > Retro** looks back over a sprint or a whole program increment: what the team committed to, what changed
along the way, and where the time went. It opens on the sprint in progress; **Looking at** switches to any other
sprint or program increment.

| It shows                  | Meaning                                                                                   |
| ------------------------- | ----------------------------------------------------------------------------------------- |
| **Committed**             | In the sprint by the end of its first day. Planning on the first morning still counts.    |
| **Added after the start** | Came in after the first day, each with the reason given for it.                           |
| **Removed**               | Taken out before the end.                                                                 |
| **Done**, **Dropped**     | Finished, and closed without being finished.                                              |
| **Carried over**          | Still open when the sprint ended. While it is running this reads **Still open**.          |
| **Deprioritized**         | Set aside while it was in the sprint, whether it was then moved out or left in.           |
| **Points**                | The points at the start against the points at the end, and how many were re-estimated.    |
| **Where time went**       | Working days in each status, for every ticket and in total, and how often work went back. |

**Sprints over time** puts the last six sprints side by side: what was committed, what was finished, and the average
finished. Choose one to look at it. When you're looking at a program increment, it compares program increments
instead. A sprint nothing was recorded for says so and isn't in the average. You can put the same chart
[in a demo](./demos#showing-the-plan).

Work added and finished within the sprint, and work started before it began, are called out as the good signs they are.

- **Working days.** Weekends, holidays and team days off are not counted. Time spent building also leaves out the
  assignee's time off; time waiting on review or testing does not, since anyone could have picked it up.
- **Late additions.** Adding a ticket to a sprint that has already started asks why: _Bug_, _Dependency_, _New
  request_, _Carried over_ or _Other_. **Skip** leaves it for later. The reason can be given, or changed, on the Retro
  at any time, and is never required; work with none is counted as _No reason given_.
- **Each ticket.** A ticket's dialog shows its time in each status, and on the Gantt its bar is marked along the lower
  edge with the same.
- **Pull requests.** A ticket's dialog, or the open item on the Requirements tab, takes links: paste a pull request, a merge request or anything else worth a
  click, and press Enter. Pull and merge requests are named the way their host names them (`acme/api #7`,
  `platform/web !45`). In a workspace connected to GitLab, cards also say
  [what they are waiting for](./workspaces#merge-requests). A link doesn't change the ticket's status, unless the workspace
  [moves tickets with their merge requests](./workspaces#move-tickets).
- **About the work, not the people.** The Retro reports per sprint, per status and per ticket. It never ranks or
  totals by person.

::: info What is recorded
Each ticket keeps a history of its status, sprint, estimate and scope changes, written as part of the change itself, so
undoing a change takes its entry back. It is saved with the document. Recording starts with this version: work that
was already in a sprint counts as committed, and no time is shown for a ticket until its status next changes. The
history is kept by the editor in the document, so it is as reliable as the people who can edit the document.
:::

---

## 9. Collaborative PI Planning

During team-wide PI planning sessions, multiple engineers, architects, and product managers can work on the timeline simultaneously:

- **Live Peer Presence**: Colored presence avatars on sprint cards and detail modals show which items other participants are currently inspecting or editing.
- **Zero-Conflict Sync**: Sprint re-ordering, ticket assignments, and capacity adjustments propagate instantaneously across all connected clients via peer-to-peer WebRTC signaling.
