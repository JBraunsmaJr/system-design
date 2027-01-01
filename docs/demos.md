# Demos

A **demo** is an audience-facing presentation composed from the whole document: scenario walkthroughs, slides, code
and images, played in order. It is presented live to the team and exported as a video for later viewing.

This document records the design and the order of work. It is updated as each step lands.

## Why

Scenarios walk through how the system behaves on the diagram. Teams also need to present things a diagram walkthrough
cannot carry: the context for a decision, a proof of concept, code that shows an approach, and later the delivered
product. Today that means leaving the editor for a slide tool, where the content goes stale and the feedback is
captured somewhere else.

The inspiration is [Motion Canvas](https://motioncanvas.io/), with one difference: nothing is authored in code.

## Decisions

| Topic       | Decision                                                                                            |
| ----------- | --------------------------------------------------------------------------------------------------- |
| Concept     | A demo is a new top-level entity. Scenarios stay as they are; a demo references them.               |
| Content     | References, not copies. A segment that points at something deleted shows a placeholder and says so. |
| Animation   | Authors define states; the editor animates between them. Builds with presets. No free timeline.     |
| Code output | Authored, never executed.                                                                           |
| Media       | Through the store's API to an S3-compatible backend. Optional. Small inline images without a store. |
| Live        | The audience follows the presenter's position, viewers included, through the store.                 |
| Feedback    | Anyone watching can leave feedback, pinned to the beat on screen and to what that beat shows.       |
| Marking     | The workspace's classification unless the demo has its own. A label, never access control.          |
| Saved files | Keep media references. Saving is never refused. Images can be inlined on request.                   |

### Not planned

- A keyframe timeline with arbitrary property curves.
- Executing code.
- Audio or voice-over.
- Recording or replaying interaction with the editor.
- Freeform slide layout (text boxes placed by hand). Slides are templated.

## Model

A demo is an ordered list of **segments**. A segment is one of:

| Kind       | What it shows                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------ |
| `scenario` | An existing scenario, by id. Each of its steps is a beat.                                              |
| `slide`    | A templated slide: a title, a subtitle, a markdown body and, in one layout, an image beside it.        |
| `code`     | A code snippet as a sequence of states. Each state is a beat.                                          |
| `image`    | One image with a caption.                                                                              |
| `timeline` | Dated entries, typed one per line. Six to a beat, or one beat each.                                    |
| `plan`     | Part of the plan: a Gantt chart, a PI or sprint summary, feature status, a retrospective or a release. |

A **beat** is one stop of the presentation: what Next advances to. A slide or an image is one beat; a scenario
segment has one beat per step; a code segment has one beat per state.

### Plan segments

A plan segment (`planViews.ts`) shows part of the Plan tab: a Gantt chart of the whole plan, one PI or one epic; a
summary of one PI (goal, objectives and business value, each sprint's planned points against capacity, markers);
a summary of one sprint (goal, what is done, what is not); or where the features stand (`featureHealth.ts`), for
every feature, one champion's (`championId`) or each champion's in turn (`champions: 'each'`). Like a scenario segment it holds a reference
(`view`, and `piId`, `epicId`, `sprintId` or `championId`) and none of the plan, so it shows the plan as it stands when the demo
is given. There is deliberately no snapshot: a demo is of the current plan.

- **It is drawn for the stage, not reused from the Plan tab.** The working Gantt chart scrolls, is as wide as its
  dates and has a row per item. On stage everything shown shares the width (positions are fractions of the time
  shown), rows are epics plus any work under no epic (an epic's chart, or `rows: 'items'`, has work items instead), and at
  most `MAX_GANTT_ROWS` are drawn - `MAX_GANTT_ITEM_ROWS` when every row is a work item - with the rest counted. The sprint board is not offered: a wall of cards cannot be read by an audience.
- **Markers decide the time shown** as much as sprints do: the whole plan runs from its first sprint or marker to
  its last, and an epic's chart reaches to the markers linked to the epic. A PI's chart keeps to the PI. A plan of
  nothing but markers is still charted.
- **Read-only.** Nothing on the stage changes the plan.
- **Beats.** One beat, unless `stepping` is `sprint` or `row`: then the whole chart is followed by a beat for each
  sprint or row. A sprint's beat draws only the rows with work in that sprint (`ganttInSprint`, chosen from every
  row rather than the ones the whole chart had room for) on the same time axis, and says the sprint's goal; a
  sprint with no rows has no beat. A row's beat picks the row out while the rest step back.
- **Feature status never cuts its list short.** `resolveFeatureGroups` gives the lists (one, or one per champion and
  one for the features nobody champions) and `featurePages` breaks each into pages with room for `MAX_FEATURE_ROWS`,
  shared out evenly; a page is a beat, and lists the features with nothing beneath them. Flagged work
  (`PlanFeatureRow.flagged`, built from each reason's `itemIds` and `label`) is drawn only on a beat that focuses
  the feature, as cards that say what the work is (`title`, `label`, `facts`) rather than as ids. With `stepping: 'row'` each page is followed by a beat per feature on it,
  shown alone. With `stepping: 'flagged'` it is followed by a beat per at-risk or off-track feature
  (`PlanFocus.type === 'flagged'`), which opens in place over its flagged work, `MAX_FLAGGED_ITEMS` cards at a time
  (`focus.part`). The pages then count a feature with flagged work as two rows (`PlanFeatures.opens`), so there is
  room for it to open.
- **Opening and closing are drawn from `progress`**, like code morphs. `planBeatBefore` says when a move is between
  two beats of the same page, `useDemoPlayback` runs the clock for it, and `FeaturesStage` sets each fold's height
  and each row's opacity from that number. There is no CSS transition, so an export or a capture at progress 1 is
  the finished beat.
- **A release** (`view: 'release'`, `PlanRelease`) is `releaseOutline` (`releases.ts`) laid out for the stage.
  `releaseStops` turns it into its beats, which the release's own dialog steps through too: the epics
  (`MAX_RELEASE_EPICS` a page), what was delivered per epic (`MAX_RELEASE_PAGE` a page), and with `next` what is in the
  release after it: `nextReleaseId`, or `releaseAfter`, the next semantic version up, else the next by date.
  The notes stay on the release marker. An epic that names a demo has that demo's beats follow its last page, under the
  release's segment; a demo is never played in itself, and one played this way plays no others, so it always ends.
- **Security in a release** (`PlanRelease.security`) is `securityDemoOf` (`domain/security/releaseSecurityDemo.ts`) over the
  same `releaseSecurity` the release's own view uses, so the figures agree. It lists critical and high only, by package and
  not by vulnerability, and counts everything. `security: false` on the segment leaves out the part and its tickets; with no
  record to read (a document in no workspace) they are ordinary work. Its note is under `SECURITY_WORK` in `demoNotes`.
- **What was delivered** (`view: 'delivered'`) is a sprint or a PI as a `PlanRelease`, so its beats and stage are the
  release's. What counts as done is `computeRetrospective`'s. With nothing chosen it is of `defaultReviewScope`: the sprint
  in progress from its middle on, else the one before, since a review is held at the end of a sprint or just after. Notes and
  linked demos are on the segment (`notes`), by sprint or PI id: a sprint has no marker to keep them on, and what was said at one
  review must not come up at the next.
- **A trend** (`view: 'trend'`, `PlanTrend`) is `computeTrend` (`trend.ts`): a retrospective per sprint, or per PI with
  `trendOf: 'pi'`, for the last `last`. `TrendChart` draws it here and on Plan > Retro, sized in ems. An entry whose work has no
  history from before it ended is `unrecorded`, never zero.
- **A retrospective** (`view: 'retro'`, `PlanRetro`) is `computeRetrospective` (`retrospective.ts`) laid out for
  the stage: the same figures as Plan > Retro, none of its controls. It is of `sprintId`, of `piId`, or with
  neither of `defaultRetroScope` - the sprint in progress, else the last one finished - worked out when the beats
  are, so one segment serves every review. `stepping: 'changes'` follows the figures with a beat per page
  (`MAX_RETRO_PAGE`) of each list that has anything in it (`PlanFocus.type === 'list'`). Time in each status is
  drawn only with `time: true`. It is measured up to `PlanSources.now`, which is now unless `today` is another day.
- **Missing references** (a deleted PI, epic or sprint) become a placeholder beat, as for a scenario. A plan that
  simply has nothing to show yet (no sprints, nothing scheduled) is a placeholder that is not counted as broken.
- **Following a live presentation**, the plan is each follower's own copy of the document, like the diagram.
- **Feedback** on a plan beat is found again by its beat key; it records no subject.

### Code segments

A code segment has a language and an ordered list of states. Each state has:

- the code text,
- what is emphasised (the rest dims) - "what is about to run". One list, kept as the text the author sees:
  whole lines (`2-4, 7`) and parts of a line (`3:54-64`, characters 54 to 64 of line 3). The editor's Selection and
  Lines buttons write entries into it from the text selection, and it is renumbered as the code is edited so entries
  stay on their code (`codeMorph.ts` `parseEmphasis`, `codeMarks.ts`),
- an optional output panel with authored text. The segment chooses the language it is coloured as and whether
  what is new compared with the previous state's output is marked (`outputChanges.ts`: JSON is compared as data,
  anything else word by word),
- an optional title and narration.

Moving between two states animates: lines both states have slide to their new place, new lines fade in, removed lines
fade out, the emphasis moves, and the output is revealed. The author writes the states, never the animation.

### Builds (later)

Ordered sub-steps inside a beat. Each applies a preset (fade, slide, scale, draw, move to) to one element, with a
duration and an easing, and runs with or after the one before it. This is the no-code equivalent of Motion Canvas's
`all`, `sequence` and `waitFor`.

Every animation is a function of (state A, state B, progress from 0 to 1) so that the video exporter can render it
frame by frame and the video matches what was presented live.

### References

A segment holds an id, never a copy. When what it points at no longer exists the beat is still there, shows a
placeholder that names what is missing, and the export dialog counts it - the same treatment scenario export gives a
step whose nodes were deleted.

### Classification

`Demo.classification` is absent when the demo follows the workspace, `''` when it has no marking on purpose, and
otherwise the marking. The workspace's is a field of the workspace in the store (owners change it, the audit trail
records it), never copied into a document, so changing it changes every demo.

`WorkspaceMarking` (`src/domain/classification/marking.ts`) keeps "none" and "not known" apart. An older store, or none
in reach, is not known: the last value seen in this browser is used and said to be old, and without one the banners
read CLASSIFICATION NOT CHECKED. A marked workspace is never shown as unmarked because a request failed.
The export asks again before it starts, and stops if the answer changed.

The banners have their own bands (`BANNER_HEIGHT`, `.demo-stage__area`), so they cover nothing.

### Timelines

The segment keeps the text as typed; `timelineEntries.ts` reads it each time. A date is a start and an end day, so "2024" and
"2024 OCT" can be put in order. A line without a recognized date stays after the line it was typed under.

### Text that does not fit

`useFitToStage` scales a slide's text down to 0.7 of its size and marks what is still cut off (`data-cut-off`), which
the editor and the export report.

## Media

Built for images, as [store-images.md](store-images.md) describes. Where the two differ, that note is right: a saved
file now carries its images.

- With a store, media is uploaded through the store's API and authorised by workspace role, exactly like documents.
  The blob backend (anything S3-compatible) sits behind the store and is never reached by the browser directly.
- The document holds a reference: a content hash, a name, a type and a size. Never the bytes.
- Media is addressed by content hash, so importing a file with inlined images does not create duplicates.
- Without a store, images only, limited in size, kept inline in the document.
- A saved file keeps its references. Opened by someone signed in to the same store with access, they resolve.
  Anywhere else each shows a named placeholder. "Include images in the file" inlines them at save time.
- A rendered PDF or video contains the media. That is how media legitimately leaves the store.

## Live presentation

Viewers are not in a workspace document's live session, and stay out of it: in a peer-to-peer session "read-only" is
a promise made by the client, and an update from a viewer's browser would be merged and saved under an editor's
authority. The audience is served through the store instead, where roles are enforced:

- **Presenter position**: a small resource per document. The presenter's browser writes it; everyone else reads it
  with the hold-until-changed read the team log already uses (`wait=<seconds>`).
- **Feedback**: an append-only log per document that the viewer role may write. It is separate from the document, so
  a viewer can leave feedback and still change nothing else.

Editors use the same two channels. In a link-only session with no store, everyone is a full peer: position travels as
presence and feedback is written into the document.

### Feedback

A feedback item has an author, text and time; the demo and beat it was raised on; what that beat was showing (a
requirement, a node, a scenario step); and whether it is open or resolved. The follow-up to plan for is turning an
item into a requirement, or linking it to one.

## Order of work

Each step is usable without the next.

1. **Demo entity, stage and code beat.** The model above in the document, an editor for demos, a full-screen stage
   that plays scenario, slide, code and image segments, and export with the existing pipeline (stills and
   crossfades). Images are inline and size-limited.
2. **Follow-along.** Presenter position through the store; presence in link-only sessions.
3. **Feedback capture.** The feedback log, the panel to leave and review feedback, and promotion to a requirement.
4. **Media through the store.** Upload and authorised download, the S3-compatible backend, references in saved
   files, and the inline option.

Later: segments that reference requirements and the timeline, builds, animated video export, video media.

## Where the code is

| Part                                   | Location                                                            |
| -------------------------------------- | ------------------------------------------------------------------- |
| Model, beats, edits, code morph, media | `src/domain/demos/`                                                 |
| Document store (Yjs maps)              | `src/collab/stores/yjsDemosStore.ts`                                |
| Stage (what a beat looks like)         | `src/components/demos/stage/`                                       |
| Demos tab, segment editor, presenter   | `src/components/demos/`                                             |
| Code field (highlighting, Tab, marks)  | `src/components/demos/editor/CodeField.tsx`                         |
| Classification (model, banner, select) | `src/domain/classification/`, `src/components/classification/`      |
| Classification: the workspace's        | `src/collab/trusted/useWorkspaceMarking.ts`                         |
| Export (frames, capture, dialog)       | `src/components/demos/export/`, `demoExportPlan`                    |
| Browser checks                         | `scripts/verify-demos-browser.ts`, `verify-demo-slides-browser.ts`  |
| Classification: browser checks         | `scripts/verify-classification-browser.ts`                          |
| Live position (model, checks)          | `src/domain/demos/livePresentation.ts`                              |
| Live: the store's routes               | `store/src/v2/presentationRoutes.ts`                                |
| Live: following and presenting         | `liveChannel.ts`, `presentationChannel.ts` in `src/collab/trusted/` |
| Live: choosing store or session, UI    | `src/components/demos/live/`                                        |
| Live: browser checks                   | `scripts/verify-demos-live-browser.ts`                              |
| Feedback (model, checks)               | `src/domain/demos/feedback.ts`                                      |
| Feedback: the store's routes           | `store/src/v2/feedbackRoutes.ts`                                    |
| Feedback: store or document, UI        | `src/components/demos/feedback/`                                    |

Step 1 as built: the exported video is stills with crossfades. The code morph is drawn from
`codeFrameAt(before, after, progress)`, so a frame-by-frame export can call it with its own progress later.

Step 2 as built:

- **What is sent** is a position: a demo id, a beat key and the beat's place. No content. A follower shows the beat
  from their own copy, so following never shows anyone something they could not already open.
- **Through the store** (workspace documents): `GET /v2/documents/:doc/presentation` for anyone who may read the
  document, held open with `wait=` until the presenter moves; `PUT` and `DELETE` for anyone who may change it. The
  presenter is the caller, from their sign-in, never from the request. It is kept as a hidden log beside the
  document (`presentation:<doc id>`), so it has a version to wait on and works through every instance of the store;
  it is not part of the document and does not change its version. A position is live for 45 seconds after its last
  write and the presenter's browser rewrites it every 15, so a presenter who vanishes stops being followed. Viewers
  are not in the document's live session and do not need to be.
- **In a link session** the position is a field of the presenter's presence (`presenting`). Of several people
  presenting, the one who started last is followed and the others stop.
- **In the editor** the two are one interface (`useLivePresentation`), null when there is nobody to present to.
  Presenting is a rehearsal until **Go live**. Followers are offered the presentation by a notice in any view, can
  browse on their own and rejoin, and are told when it ends.
- A page that is not visible does not hold a read open: browsers allow few connections per server, shared by all
  tabs.

Not built: a count of who is following, and following for people who are not signed in (deliberately - the store
answers them 401).

Step 3 as built:

- **An item** is text (2000 characters at most), its author and time, open or resolved, the requirement made from
  it if any, and a place: the demo and beat by id, what they were called at the time, and what the beat showed (a
  scenario step and its highlighted nodes, a code state, a slide or an image). A beat is found again by its key; if
  it has been removed the item says so and is not guessed at from its position.
- **A quote**: text selected on the beat (code, output, a slide, the caption) when the feedback is written is
  kept with the place, 500 characters at most, and shown with the item. It is the text only, not a position in it.
- **Through the store** (workspace documents): `GET` and `POST /v2/documents/:doc/feedback` for anyone who may read
  the document, `PATCH .../feedback/:item` (resolve, reopen, record a requirement) for anyone who may change it,
  `DELETE` for the author or an editor. The id, author, time and state are the store's; a draft carries only text
  and place, and the place is filtered field by field. It is a hidden event log beside the document
  (`feedback:<doc id>`), folded on read and replaced by a snapshot now and then; it is not part of the document
  and does not change its version. Because viewers can write it, it is capped: 1000 items a document, 200 a
  person. The audit trail records who left, changed or removed feedback, not what it said.
- **Without a store** items are a third map in the document (`demoFeedback`, one value per item), saved in the
  file as `demoFeedback`, and everyone in the session can leave, resolve and remove them, as with anything else
  in a document shared by link. The author is the name the person goes by, which nothing verifies.
- **In the editor** the two are one interface (`useDemoFeedback`). Feedback is left from the presenter's top bar,
  rehearsing, live or following, and from the panel in the Demos view, which lists it and goes to the beat. In
  the presentation the Feedback button counts the open items on the beat on screen and its box lists them, so
  everyone sees what has been said already. The store is asked when the document opens and every 4 seconds while
  the Demos view or a followed presentation is open, with the version held so an unchanged list is not resent. It is not held open: one held read per document is enough for a browser.
- **A requirement** made from an item takes its first line as title and the whole text, with who said it and
  where, as its description. The item records the requirement's id. Making one is an edit to the document, so it
  is offered to editors only.

Not built: selecting a node of a scenario's diagram or part of an image to give feedback on (a scenario beat
already records the nodes its step highlights), linking an item to a requirement that already exists, replies to an item, and a notice when feedback
arrives while the Demos view is closed.

## Status

| Step | State       |
| ---- | ----------- |
| 1    | Done        |
| 2    | Done        |
| 3    | Done        |
| 4    | Not started |
