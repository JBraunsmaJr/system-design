# Demos

A **demo** is a presentation built from your document: scenario walkthroughs, slides, code, images and videos, played in
order. Present it full screen to your team, or export it as a video or slides for people to watch later.

A demo refers to what it shows rather than copying it. When a scenario changes, every demo that includes it shows the
change.

## Building a demo

Open the **Demos** tab and choose **New demo**. A demo is a list of **segments**, shown on the left. Add one with the
buttons under **Add**; it is placed after the segment that is open.

| Segment        | What it shows                                                                                              |
| -------------- | ---------------------------------------------------------------------------------------------------------- |
| Slide          | A title, a subtitle and text written in Markdown. See [Slides](#slides).                                   |
| Scenario       | One of the document's [scenarios](./diagram#_3-scenarios-presentation-mode), by name.                      |
| Code           | A code snippet that changes from one state to the next.                                                    |
| Image or video | One PNG, JPEG, WebP or GIF image, scaled down if it is large, or one MP4 or WebM video.                    |
| Timeline       | Dates and what happened on each. See [Timelines](#timelines).                                              |
| Plan           | Part of the [plan](./timeline): a Gantt chart, a summary of a PI or a sprint, or where the features stand. |

To change the order, drag a segment up or down the list; a line shows where it will land. With the keyboard, focus a
segment and press Alt+Up or Alt+Down. Press Escape while dragging to leave it where it was.

The middle of the tab previews the demo. The right side edits the open segment, and has the buttons to move it
earlier or later, duplicate it and remove it.

Drag the edge of either side panel to make it wider or narrower - useful when you are writing code. Double-click the
edge to put it back. The widths are remembered in your browser.

Each stop of the presentation is a **beat**. A slide, an image or a plan summary is one beat. A scenario has a beat for each of its
steps, a code segment has a beat for each of its states, and a long timeline has a beat for every six entries.

If a scenario or an image a segment refers to is deleted, the segment stays in the demo and shows a placeholder that
names what is missing.

## Slides

A slide has a **Layout**:

- **Title** centers the title and subtitle, for an opening or a new part.
- **Content** has a title, a subtitle and text.
- **Content with an image beside it** has the image on the right, with a caption under it if you want one.

The text is Markdown: lines that start with `- ` become a list, `**bold**` is bold, and tables and
[images](./requirement#images) work too. The look is the same on every slide; there are no fonts to pick or boxes to
place.

Text that is too long for the slide is made a little smaller. If it still doesn't fit, the editor says so: shorten it
or carry on with another slide. An export tells you which slides have text that doesn't fit.

An **Image or video** segment can have a **Caption** as well, when it shows an image. The caption is on the slide,
under the image. **Narration** is what you say about it, and is shown below the slide.

## Timelines

A **Timeline** segment lists dates from top to bottom. Type or paste one entry per line, the date first:

```
2024 OCT: Published prototype MVP
2025 Q2: Pilot with two teams
2025-09-15: Security review
2026: General availability
```

A year, a quarter (`Q2`), a half (`H1`), a month, a day, or a range such as `2024 OCT - DEC` are all understood, with a
colon or a dash before the text. Two columns copied from a spreadsheet work too.

The entries are put in order, and each year is written once. Entries still to come have an open dot, and a line marks
today if it falls between two entries. They are spaced evenly, not by how far apart the dates are. A line whose date
isn't recognized is shown as you typed it, where you typed it, and the editor counts those lines.

Six entries fit on a slide, and a longer list continues on the next one. Turn on the option to go through them **one at
a time** to give each entry a beat of its own, with the others dimmed.

## Classification

A demo can carry a classification marking, such as **CUI**: a thin banner at the top and bottom of every slide. It is
there in the preview, when presenting, for everyone following live, and in every export. The name of an exported file
starts with it too, for example `CUI_sign-in-review.pdf`.

In a workspace, an owner sets the marking once in the
[workspace's settings](./workspaces#classification) and every demo has it. To use another for one demo, choose it under
**Classification**, below the demo's title: a common marking, **Something else…** for your own text, or **No marking**.
Outside a workspace a demo has no marking until you choose one.

You are warned, while editing and again when you export, if:

- the demo has no marking, or a lower one, and the workspace has one. When either isn't one of the common markings the
  editor can't tell which is lower, so it warns whenever they differ;
- it plays another demo that has a different marking;
- the workspace's marking couldn't be checked, for example because you are offline. The last one known is used. If none is
  known, the banners read **CLASSIFICATION NOT CHECKED** until it can be checked or you choose one for the demo.

The marking is a label. It does not limit who can open or export anything. The banners are also the only marking added:
if your security office wants a designation block ("Controlled by…") or portion marks, type them on your slides.

Exporting a scenario by itself or the diagram as an image does not add a marking. To get a marked scenario, put it in a
demo and export that.

## Showing the plan

A **Plan** segment puts part of the Plan tab on stage. It always shows the plan as it is at that moment: there is
nothing to refresh before a review, and nothing on the stage can change the plan. Choose what to **Show**:

- **Gantt chart** of **the whole plan**, **one program increment** or **one epic**. The chart is drawn to fit the
  stage: the sprints share the width, markers sit on their dates, and a line marks today. The whole plan reaches as far as
  its first and last marker, so a release dated after the last sprint is still on it; one PI keeps to its own
  dates, and one epic reaches to the markers linked to it. For the whole plan or a
  PI each row is an epic, spanning the sprints its work is in and saying how much of it is done; an epic that still
  has unscheduled work fades out instead of ending. A ticket or other work item that is under no epic has a row of
  its own, in the sprint it is planned into. Under **Rows**, choose **Work items** to chart every scheduled work
  item instead of the epics. For one epic each row is one of its work items. Up to ten rows are drawn (sixteen when
  every row is a work item) and the rest are counted underneath.
- **PI summary**: the PI's goal, its objectives with their business value, each sprint's planned points against the
  team's capacity, and the markers that fall in it.
- **Sprint summary**: the sprint's goal, how many items are done, and the lists of what is done and what is still to
  do. Once the sprint has ended, what is left is headed **Carried over**.
- **Feature status**: every [feature](./timeline#_7-features-champions) with its status, its champions, how far
  along it is and a line saying why: its champion's note when a status was stated, otherwise how much work the
  plan flags and what for. The list shows the features alone. No feature is left out: a list too long to read at
  once continues on the next beat, shared out evenly (eight features are four and four), and each beat says which
  page it is.
  - **Championed by**: choose a person to show only their features, or **Each champion in turn** for a list per
    champion, in the team's order, followed by the features nobody champions. A feature with two champions is in
    both of their lists.
  - **Step through**: **Features at risk or off track** follows each page with a beat for every flagged feature on
    it. The feature opens where it is listed to show the work flagged beneath it, nested as cards, while the others
    step back; the next beat closes it and opens the next. A card has the work's title, why it is flagged ("Left
    over from Sprint 2", "Blocked by TICKET-7: Payment API"), its status, who it is assigned to, its points and its
    sprint, so nobody has to look an id up to follow along. Four cards show at once, and more continue on the next
    beat; so that there is room to open, a page then holds fewer features. **Each feature** instead gives every
    feature a beat of its own, alone on the stage with its first four cards.
- **Release**: what a [release](./timeline) delivered. It opens on when it shipped, how much was delivered and the
  epics, then gives every epic a beat with the work itself; a long list, of epics or of work, continues on the next
  beat, so nothing is left out. Work under no epic comes last, as **Other work**. A release that hasn't shipped shows what is done so far.
  - **What's next** ends on another release and the work planned into it. **Next release** is the next version up (after
    1.4.0 that's 1.4.1 or 1.5.0, whichever you have), or the next by date when there are no versions to go by, and it
    follows along when you plan a new one. You can also choose a release, or **Nothing**.
  - **Show security** adds where the release stands on [vulnerabilities](/guide/workspaces#security): each service, the
    security work delivered and what is outstanding, by package. It's for a release in a workspace, and on when it has
    scans. Turned off, security tickets are left out of the release's figures too. An exported demo takes what is
    still open with it, so check before sending one outside your team.
  - **List what was resolved** names each vulnerability resolved, once, with its severity and the services it is gone
    from, on slides after where the services stand. One that a service still has in another package isn't resolved there. It's off to begin with, and there when something was resolved.
    Releases you shipped before may still have these, so think about who will see it.
  - A note on an epic is shown under its beat, and an epic can name another demo to play right after it: the work, then
    the work in action. Set both on the release itself, see [Demo](./timeline). A demo played this way doesn't play
    others in turn.
- **What we delivered**: a [release](#showing-the-plan)'s slides for a sprint, or a whole program increment: the goal, how much is
  done and what carried over, then a beat for each epic with the work finished in it. Made for a sprint review: the
  summary and the retrospective say how the sprint went, this shows what came out of it.
  - **Of**: **The latest sprint** is the one in progress once it's past its middle, and the one before it until then. So it's
    right on the last day of a sprint and in the days after, and one demo does for every review. Or choose one yourself.
  - **End on what's planned for the next sprint** adds the next sprint's goal and work.
  - **Epics**: write a note to show under an epic's slide, and choose another demo to play right after it. They are kept for
    that sprint only, so last review's notes don't come up in the next one.
- **Trend**: what was committed and what was finished in the last 4, 6, 8 or 12 sprints, or program increments for a longer
  view, with the average finished. The figures are the retrospective's, in points, or in tickets if nothing is estimated. A
  sprint nothing was recorded for says **Not recorded**. It's left out of the average, and so is the one in progress.
- **Retrospective**: how a sprint, or a whole program increment, went, drawn from the same record as
  [Plan > Retro](./timeline#_8-retro). It shows how many tickets and points were committed, added after the start,
  removed, done and carried over (**Still open** while the sprint is running), the points at the start against the
  points at the end, the good signs, and why work was added, counted by reason. Beside the figures are the first
  four tickets added after the start and the first four carried over, with the rest counted.
  - **Of**: leave it on **The sprint in progress, or the last one finished** and the segment always shows the
    latest sprint, so a demo given every sprint needs no editing. Or choose one sprint, or all of a PI.
  - **Step through**: **What changed** follows the figures with a beat for each list that has anything in it:
    added after the start, carried over, then removed. The list has the stage to itself, seven tickets at a time,
    and says of each one why and when it was added, its points and how it ended up. A longer list continues on the
    next beat, so no ticket is left out.
  - **Show the working days spent in each status** adds one bar of where the time went. It is off unless you turn
    it on.

  Reasons for late additions are given on the Retro tab, not here. In a document that is not in a workspace, the
  retrospective is as complete as the history the editor has recorded; a sprint with no history says so and is
  shown as it stands today.

A Gantt chart is one beat. Under **Step through**, choose **Each sprint** or **Each epic** to follow it with a beat
for every sprint or row. A sprint's beat picks the sprint out, shows only the rows that have work in it, and has
the sprint's goal as its narration; a sprint with nothing in it gets no beat. Because only that sprint's rows are
drawn, tickets the whole chart had no room for are seen when their sprint comes up. A row's beat picks that row
out and the rest step back.

A segment with no title of its own is named for what it shows, such as _PI 2026.1 plan_, _Sprint 3 summary_ or _What we delivered in Sprint 3_. If
the PI, epic or sprint it shows is deleted, it becomes a placeholder like any other broken reference.

The sprint board itself is not offered: it is a working view, too dense to read from a seat in the audience. Use a
sprint summary instead.

## Code that changes

A code segment has a language and one or more **states**. Each state has:

- **Code** - the snippet as it reads at this point.
- **Emphasis** - what to draw attention to. Everything else dims. Use it to show what is about to run.
- **Output** - text shown in a panel under the code. It is what you type; the code is never run.
- **Caption** and **Narration** - shown beneath the stage while the state is on screen.

### Writing the code

The code field colors the code as you type and numbers its lines.

| Key              | Action                                                                  |
| ---------------- | ----------------------------------------------------------------------- |
| Tab              | Indent. With several lines selected, indents all of them.               |
| Shift+Tab        | Remove one level of indentation.                                        |
| Enter            | New line at the same indentation, one level deeper after `{`, `(`, `:`. |
| Ctrl+E           | Emphasize the selected text.                                            |
| Escape, then Tab | Move to the next field.                                                 |

### Emphasis

Each state has one **Emphasis** list that says what to draw attention to. It is a list of entries separated by
commas:

| Entry     | Emphasizes                        |
| --------- | --------------------------------- |
| `7`       | Line 7                            |
| `2-4`     | Lines 2 to 4                      |
| `3:10-24` | Characters 10 to 24 of line 3     |
| `3:10`    | The one character at 10 on line 3 |

For example `2-4, 7, 3:10-24`. Lines and characters count from 1. An emphasized line is lit in full; emphasized
characters are highlighted on stage while the rest of their line dims.

You do not have to count characters. Select text in the code, then choose:

- **Selection** to add exactly that text to the list (or press Ctrl+E). With nothing selected, it adds the word the
  cursor is in.
- **Lines** to add the whole lines the selection touches.

Choose either again to take the entry back out, or the eraser to clear the list. You can also edit or delete entries
in the list by hand.

The list follows the code: when you add or remove a line, or type earlier on a line, the entries are renumbered so
they stay on the code they were put on.

### Output

**Output** is what you type for a state: it is shown in a panel under the code and the code is never run.

- Choose a language beside **Output** - JSON, Bash and so on - to color it. The choice applies to every state of the
  segment. Leave it as **Plain text** for console output.
- Turn on **Highlight what changed since the state before** to mark, in each state, what is new in its output
  compared with the previous state.

When the output is JSON it is compared as data, so only the data that is new is marked. Going from
`{ "something": "nothing" }` to `{ "something": "nothing", "else": "here" }` marks `"else": "here"` - however either is
formatted, and whatever order the properties are in. A changed value marks just the value, and a new item in a list
marks just that item.

Other output, such as console lines, is compared word by word: a new line is marked in full, and a line where some
words changed marks those words.

### Between states

Moving from one state to the next is animated for you: lines that both states share slide to their new place, new
lines fade in, removed lines fade out, the emphasis moves, and the output appears. Output that changes between two states moves the same way. A new state starts as a copy of
the one before it, so you only type what changes.

## Presenting

Choose **Present** to show the demo full screen, starting at the beat that is open.

| Key                                    | Action         |
| -------------------------------------- | -------------- |
| Right arrow, Space, Enter or Page Down | Next beat      |
| Left arrow, Backspace or Page Up       | Previous beat  |
| Home / End                             | First and last |
| Escape                                 | Leave          |

### Presenting live

When other people have the document open, the presenter's top bar has **Go live**. Until you choose it you are
rehearsing: nobody else sees anything. Once live, everyone with the document open sees a notice, _Dana is presenting
Sign-in review_, with **Follow along**, whatever part of the notebook they are in.

Someone following sees the demo full screen and moves with you, beat by beat. They can step through it on their
own with the same keys, which stops their screen following yours until they choose **Rejoin**. When you leave the
presentation or choose **Live - stop sharing**, they are told it has ended and stay on the last beat.

Who can follow depends on where the document is:

| The document is                 | Who can present                  | Who can follow                              |
| ------------------------------- | -------------------------------- | ------------------------------------------- |
| In a workspace                  | Editors and owners               | Everyone who can open it, including viewers |
| In a session you shared by link | Anyone in the session            | Everyone in the session                     |
| Open on its own                 | Nobody: **Go live** is not shown | -                                           |

Only one person presents at a time. If you go live while someone else is presenting, you take over and their
audience follows you. Following shows the demo from each person's own copy of the document, so nobody sees
anything they could not already open; the only thing sent is which beat you are on.

## Feedback

Anyone watching a demo can say something about the beat on screen. In the presentation, whether you are
presenting, rehearsing or following, choose **Feedback** in the top bar, type, and send it (Ctrl+Enter also
sends). The demo stays where it is while you type; Escape puts the box away.

To say exactly what you mean - a typo, a line of code - select the text on the beat first. It is quoted with your
feedback. This works on code and its output, slides and captions.

Feedback appears for everyone within a few seconds. The **Feedback** button shows how many open items there are
on the beat on screen, and its box lists them, so you can see what has already been said before adding to it.

**Feedback** in the Demos view opens everything that has been said: who said it, when, and the beat it was about.
Choosing the beat's name goes to it. From there you can also leave feedback on the beat that is open.

| You can                             | In a workspace                         | In a session shared by link, or alone |
| ----------------------------------- | -------------------------------------- | ------------------------------------- |
| Read feedback and leave your own    | Everyone who can open the document     | Everyone                              |
| Remove feedback                     | Your own; editors and owners, anyone's | Everyone                              |
| Resolve, reopen, make a requirement | Editors and owners                     | Everyone                              |

**Make a requirement** adds a requirement whose title is the first line of the feedback and whose description is
all of it, with who said it and where. The feedback then shows the requirement's id.

In a workspace, feedback is kept by the store beside the document, which is how someone who can only view a
document can still leave some; it is not part of the saved file. Each person can leave up to 200 items on a
document. Without a workspace it is part of the document and saved in its file, and the author is whatever name
the person has given themselves.

## Videos

A video starts by itself when you reach it while presenting. Its controls appear when you point at it. The arrow keys and
Space still move between beats. Everyone following a live presentation plays their own copy, and may have to turn the
sound on themselves: browsers start a video silently for someone who has not clicked anything yet.

MP4 with H.264 video plays almost everywhere. A video your browser cannot play is refused when you choose it.

## Exporting

Choose **Export** to save the demo as an MP4 video, an animated GIF, PDF slides or a PNG image for each beat. The
choices are the same as for exporting a scenario.

A slide or a timeline shows its own title, so its caption carries only the narration, and a slide without narration has no
caption at all.

**Quality** sets how many pixels the pictures are rendered with. The layout is the same at every quality; a higher
one draws it sharper, which shows on large screens and when zooming in.

| Quality  | Video, PNG and PDF images | GIF         |
| -------- | ------------------------- | ----------- |
| Standard | 1920 x 1080               | 960 x 540   |
| High     | 2560 x 1440               | 1280 x 720  |
| Ultra    | 3840 x 2160 (4K)          | 1920 x 1080 |

Higher qualities take longer and make larger files. Video at High and Ultra is also encoded at a higher bit rate.
Text, code and diagrams are drawn fresh at the chosen size; an image you added can be no sharper than the file it
came from.

In a video each beat is a still picture that fades into the next. The movement between code states is shown when
presenting, and is not yet part of the video.

A **video** plays to its end in an MP4 export, with its sound. A GIF, a PDF and PNG images show its first frame. Some
browsers, such as Firefox and Chrome on Linux, cannot write AAC sound and use Opus instead. That plays in browsers but
may be silent in PowerPoint, Keynote or QuickTime. The export says when this happens.

## Saving and sharing

Demos are part of the document. They are saved in its file, kept in step with everyone in a live session, and undo
and redo apply to them. In a workspace the
images and videos are kept beside the document; otherwise they are inside it, up to 1 MB each, which is a few seconds
of video. In a workspace a video can be up to 50 MB unless your administrator chose another limit. A saved file does
not take along the videos a workspace keeps.
