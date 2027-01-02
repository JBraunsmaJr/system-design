/**
 * A demo resolved into beats (pure).
 *
 * A beat is one stop of the presentation: what Next advances to. Segments
 * hold references, so this is where they are looked up - and where a
 * reference to something that no longer exists becomes a placeholder beat
 * instead of a hole in the demo.
 */
import type { Scenario, ScenarioStep } from '../canvas/types.ts';
import type {
  CodeSegment,
  CodeState,
  Demo,
  DemoMedia,
  DemoSegment,
  ImageSegment,
  PlanSegment,
  SlideSegment,
  TimelineSegment,
} from './demoTypes.ts';
import {
  parseTimeline,
  timelineEntryLabel,
  type TimelinePage,
  timelinePages,
  todayBefore,
} from './timelineEntries.ts';
import {
  featurePages,
  flaggedParts,
  ganttInSprint,
  type PlanSources,
  type PlanRelease,
  type PlanView,
  planSegmentTitle,
  releaseEpicPages,
  releaseNextPages,
  releaseSecurityPages,
  releaseOverviewPages,
  resolveFeatureGroups,
  resolvePlanView,
  retroListPages,
} from './planViews.ts';

interface BeatBase {
  /** Unique within the demo, and stable while the demo is edited around it. */
  key: string;
  /** Position in the demo, from 0. */
  index: number;
  segmentId: string;
  segmentIndex: number;
  /** The segment's name, for the header: "Sign-in flow". */
  segmentTitle: string;
  /** The caption. */
  title: string;
  narration: string;
  /** The other demo this is from, when a release plays one. */
  demoId?: string;
}

export interface ScenarioBeat extends BeatBase {
  kind: 'scenario';
  scenario: Scenario;
  step: ScenarioStep;
  stepIndex: number;
}

export interface SlideBeat extends BeatBase {
  kind: 'slide';
  segment: SlideSegment;
  /** The image beside its text; null when it has none, or none here. */
  media: DemoMedia | null;
}

export interface CodeBeat extends BeatBase {
  kind: 'code';
  segment: CodeSegment;
  state: CodeState;
  stateIndex: number;
}

export interface ImageBeat extends BeatBase {
  kind: 'image';
  segment: ImageSegment;
  media: DemoMedia;
}

/**
 * What a plan beat draws attention to: one sprint or one row of a chart, a
 * feature alone ('row'), a feature opened where it is listed to show the
 * work flagged beneath it ('flagged'), one of a retrospective's lists with
 * the stage to itself ('list'), or a release's epics ('overview'), one of
 * them ('epic') and the release after it ('next').
 */
export interface PlanFocus {
  type: 'sprint' | 'row' | 'flagged' | 'list' | 'overview' | 'epic' | 'security' | 'next';
  id: string;
  /** All but 'sprint' and 'row': which run of the work, from 0, when there
   * is more than fits at once. */
  part?: number;
}

export interface PlanBeat extends BeatBase {
  kind: 'plan';
  segment: PlanSegment;
  /** The plan as it stood when the beats were worked out. */
  plan: PlanView;
  focus: PlanFocus | null;
}

export interface TimelineBeat extends BeatBase {
  kind: 'timeline';
  segment: TimelineSegment;
  shown: TimelinePage;
  /** The entry of the page being talked about; null for all of them. */
  active: number | null;
  /** The entry of the page that today comes before, if it is on it. */
  todayAt: number | null;
  /** ISO date, for which entries have begun. */
  today: string;
}

/** Stands in for a segment that has nothing to show, and says why. */
export interface PlaceholderBeat extends BeatBase {
  kind: 'placeholder';
  /** True when a reference no longer resolves, as opposed to the segment
   * simply not being filled in yet. */
  missing: boolean;
  message: string;
}

export type DemoBeat =
  ScenarioBeat | SlideBeat | CodeBeat | ImageBeat | PlanBeat | TimelineBeat | PlaceholderBeat;

export interface DemoSources {
  scenarios: readonly Scenario[];
  media: Readonly<Record<string, DemoMedia>>;
  /** The document's plan, for plan segments. Without it they have nothing
   * to show. */
  plan?: PlanSources;
  /** The document's demos, for the ones a release's epics play. */
  demos?: readonly Demo[];
}

/** One stop on the way through a release. */
export interface ReleaseStop {
  /** Unique within the release; empty for the first. */
  key: string;
  focus: PlanFocus;
  title: string;
  narration: string;
  /** The demo to play after this stop. */
  demoId?: string;
}

/** A release as the stops it makes: its figures and epics, each epic with
 * all that was delivered of it, and the release after. `title` is what the
 * overview goes by. */
export function releaseStops(plan: PlanRelease, title: string): ReleaseStop[] {
  /** A stop per page, saying which of how many when there are several. */
  const paged = (
    pages: readonly unknown[],
    key: string,
    focus: Pick<PlanFocus, 'type' | 'id'>,
    name: string,
  ) =>
    pages.map((_, part): ReleaseStop => ({
      key: part > 0 ? `${key || 'overview'}:${part}` : key,
      focus: { ...focus, part },
      title: name + (pages.length > 1 ? ` (${part + 1} of ${pages.length})` : ''),
      narration: '',
    }));
  /** Security: where the services stand, then what was resolved, the work and
   * what is left, each a part of its own. */
  const securityStops = (): ReleaseStop[] => {
    const { security } = plan;
    if (!security) return [];
    const pages = releaseSecurityPages(security);
    const stops = [
      ...paged(pages.services, 'security', { type: 'security', id: 'services' }, 'Security'),
      ...paged(
        pages.resolved,
        'security:resolved',
        { type: 'security', id: 'resolved' },
        'Vulnerabilities resolved',
      ),
      ...paged(
        pages.delivered,
        'security:delivered',
        { type: 'security', id: 'delivered' },
        'Security work delivered',
      ),
      ...paged(
        pages.packages,
        'security:outstanding',
        { type: 'security', id: 'outstanding' },
        'Still outstanding',
      ),
    ];
    return stops.map((stop, i) => ({
      ...stop,
      narration: i === 0 ? security.note : '',
      ...(security.demoId && i === stops.length - 1 ? { demoId: security.demoId } : {}),
    }));
  };
  return [
    ...paged(releaseOverviewPages(plan), '', { type: 'overview', id: 'overview' }, title),
    ...plan.epics.flatMap((epic) => {
      const pages = releaseEpicPages(epic);
      return paged(pages, `epic:${epic.key}`, { type: 'epic', id: epic.key }, epic.title).map(
        (stop, part) => ({
          ...stop,
          narration: part === 0 ? epic.note : '',
          ...(epic.demoId && part === pages.length - 1 ? { demoId: epic.demoId } : {}),
        }),
      );
    }),
    ...securityStops(),
    ...paged(
      releaseNextPages(plan),
      'next',
      { type: 'next', id: 'next' },
      `What’s next: ${plan.next?.heading}`,
    ),
  ];
}

/** What a segment is called in lists and headers. */
export function segmentDisplayTitle(
  segment: DemoSegment,
  scenarios: readonly Scenario[],
  index: number,
  plan?: PlanSources,
): string {
  const own = segment.title.trim();
  if (own) return own;
  if (segment.kind === 'scenario') {
    const scenario = scenarios.find((s) => s.id === segment.scenarioId);
    return scenario?.title.trim() || 'Scenario';
  }
  // Named for what it shows: "PI 2026.1 plan", "Sprint 3 summary".
  if (segment.kind === 'plan') return planSegmentTitle(segment, plan);
  const noun = { slide: 'Slide', code: 'Code', image: 'Image', timeline: 'Timeline' }[segment.kind];
  return `${noun} ${index + 1}`;
}

type Unplaced<B extends DemoBeat = DemoBeat> = B extends DemoBeat
  ? Omit<B, 'index' | 'segmentId' | 'segmentIndex' | 'segmentTitle'>
  : never;

function segmentBeats(segment: DemoSegment, sources: DemoSources, title: string): Unplaced[] {
  switch (segment.kind) {
    case 'scenario': {
      const scenario = sources.scenarios.find((s) => s.id === segment.scenarioId);
      if (!scenario) {
        return [
          {
            kind: 'placeholder',
            key: segment.id,
            missing: true,
            title,
            narration: '',
            message: 'This scenario no longer exists',
          },
        ];
      }
      if (scenario.steps.length === 0) {
        return [
          {
            kind: 'placeholder',
            key: segment.id,
            missing: false,
            title,
            narration: '',
            message: 'This scenario has no steps yet',
          },
        ];
      }
      return scenario.steps.map((step, stepIndex) => ({
        kind: 'scenario',
        key: `${segment.id}:${step.id}`,
        scenario,
        step,
        stepIndex,
        title: step.title?.trim() || `Step ${stepIndex + 1}`,
        narration: step.narration?.trim() ?? '',
      }));
    }
    case 'slide':
      return [
        {
          kind: 'slide',
          key: segment.id,
          segment,
          media:
            (segment.layout === 'split' && segment.mediaId && sources.media[segment.mediaId]) ||
            null,
          title,
          narration: segment.narration?.trim() ?? '',
        },
      ];
    case 'code':
      return segment.states.map((state, stateIndex) => ({
        kind: 'code',
        key: `${segment.id}:${state.id}`,
        segment,
        state,
        stateIndex,
        title:
          state.title?.trim() ||
          (segment.states.length > 1 ? `${title} (${stateIndex + 1})` : title),
        narration: state.narration?.trim() ?? '',
      }));
    case 'image': {
      const narration = segment.narration?.trim() ?? '';
      if (!segment.mediaId) {
        return [
          {
            kind: 'placeholder',
            key: segment.id,
            missing: false,
            title,
            narration,
            message: 'No image or video chosen yet',
          },
        ];
      }
      const media = sources.media[segment.mediaId];
      if (!media) {
        return [
          {
            kind: 'placeholder',
            key: segment.id,
            missing: true,
            title,
            narration,
            message: 'What this showed is not available here',
          },
        ];
      }
      return [{ kind: 'image', key: segment.id, segment, media, title, narration }];
    }
    case 'timeline': {
      const narration = segment.narration?.trim() ?? '';
      const entries = parseTimeline(segment.entries);
      if (entries.length === 0) {
        return [
          {
            kind: 'placeholder',
            key: segment.id,
            missing: false,
            title,
            narration,
            message: 'This timeline has no entries yet',
          },
        ];
      }
      const today = sources.plan?.today ?? '';
      const next = today ? todayBefore(entries, today) : -1;
      return timelinePages(entries).flatMap((shown): Unplaced<TimelineBeat>[] => {
        const isFirst = shown.page === 1;
        const from = entries.indexOf(shown.entries[0]);
        const isTodayHere = next >= from && next < from + shown.entries.length;
        const whole: Unplaced<TimelineBeat> = {
          kind: 'timeline',
          key: isFirst ? segment.id : `${segment.id}:page:${shown.page}`,
          segment,
          shown,
          active: null,
          todayAt: isTodayHere ? next - from : null,
          today,
          title: shown.pages > 1 ? `${title} (${shown.page} of ${shown.pages})` : title,
          narration: isFirst ? narration : '',
        };
        if (!segment.oneAtATime) return [whole];
        return shown.entries.map((entry, i) => ({
          ...whole,
          key: from + i === 0 ? segment.id : `${segment.id}:entry:${from + i}`,
          active: i,
          title: timelineEntryLabel(entry),
          narration: from + i === 0 ? narration : '',
        }));
      });
    }
    case 'plan': {
      const narration = segment.narration?.trim() ?? '';
      const plan = sources.plan
        ? resolvePlanView(segment, sources.plan)
        : { view: null, missing: false, message: 'The plan is not available here' };
      if (plan.view === null) {
        return [
          {
            kind: 'placeholder',
            key: segment.id,
            missing: plan.missing,
            title,
            narration,
            message: plan.message,
          },
        ];
      }
      const whole: Unplaced<PlanBeat> = {
        kind: 'plan',
        key: segment.id,
        segment,
        plan,
        focus: null,
        title,
        narration,
      };
      // A list of features is as many beats as it takes to show them all,
      // a page each; with every champion in turn, one list after another.
      // Stepping follows each page with the features on it: each alone
      // with all that is known of it, or the flagged ones opened where
      // they are listed. A feature's beat says why it stands where it
      // does, in a champion's words when there are some.
      if (plan.view === 'features') {
        const groups = resolveFeatureGroups(segment, sources.plan!);
        if (!Array.isArray(groups)) return [whole];
        const several = groups.length > 1;
        return groups.flatMap((group, groupIndex) => {
          // A feature under two champions has a beat in each of their lists.
          const base = several ? `${segment.id}:${group.group}` : segment.id;
          const heading = several ? group.heading : title;
          return featurePages(group).flatMap((page): Unplaced<PlanBeat>[] => {
            const shown: Unplaced<PlanBeat> = {
              ...whole,
              plan: page,
              key: page.page === 1 ? base : `${base}:page:${page.page}`,
              title: page.pages > 1 ? `${heading} (${page.page} of ${page.pages})` : heading,
              narration: groupIndex === 0 && page.page === 1 ? narration : '',
            };
            const said = (row: (typeof page.rows)[number]) =>
              row.note || `${row.statusLabel}. ${row.done} of ${row.total} done`;
            if (segment.stepping === 'row') {
              return [
                shown,
                ...page.rows.map((row) => ({
                  ...shown,
                  key: `${base}:row:${row.id}`,
                  focus: { type: 'row' as const, id: row.id },
                  title: `${row.id} ${row.title}`,
                  narration: said(row),
                })),
              ];
            }
            if (segment.stepping !== 'flagged') return [shown];
            return [
              shown,
              ...page.rows
                .filter((row) => row.isFlagged)
                .flatMap((row) => {
                  const parts = flaggedParts(row);
                  return Array.from({ length: parts }, (_, part) => ({
                    ...shown,
                    key: `${base}:flagged:${row.id}${part > 0 ? `:${part}` : ''}`,
                    focus: { type: 'flagged' as const, id: row.id, part },
                    title:
                      `${row.id} ${row.title}` + (parts > 1 ? ` (${part + 1} of ${parts})` : ''),
                    narration: part === 0 ? said(row) : '',
                  }));
                }),
            ];
          });
        });
      }
      // A retrospective is its figures; stepping follows them with each list
      // that has anything in it - added late, carried over, removed - a
      // page at a time, saying of the first what the list comes to.
      if (plan.view === 'retro') {
        if (segment.stepping !== 'changes') return [whole];
        return [
          whole,
          ...plan.lists.flatMap((list) => {
            const pages = retroListPages(list);
            return pages.map((_, part): Unplaced<PlanBeat> => ({
              ...whole,
              key: `${segment.id}:list:${list.id}${part > 0 ? `:${part}` : ''}`,
              focus: { type: 'list', id: list.id, part },
              title: list.title + (pages.length > 1 ? ` (${part + 1} of ${pages.length})` : ''),
              narration: part === 0 ? list.said : '',
            }));
          }),
        ];
      }
      // A release is its figures, then every epic with what was delivered.
      // An epic with a demo of its own has it played right after: the demo's
      // own beats, as part of this segment. A demo played this way does not
      // play others in turn, so two that name each other come to an end.
      if (plan.view === 'release') {
        return releaseStops(plan, title).flatMap((stop) => {
          const shown: Unplaced<PlanBeat> = {
            ...whole,
            key: stop.key ? `${segment.id}:${stop.key}` : segment.id,
            focus: stop.focus,
            title: stop.title,
            narration: stop.key ? stop.narration : narration,
          };
          const linked = sources.demos?.find((demo) => demo.id === stop.demoId);
          if (!linked) return [shown];
          return [
            shown,
            ...linked.segments.flatMap((inner, i) =>
              segmentBeats(
                inner,
                { ...sources, demos: undefined },
                segmentDisplayTitle(inner, sources.scenarios, i, sources.plan),
              ).map((beat) => ({
                ...beat,
                key: `${shown.key}:demo:${beat.key}`,
                demoId: linked.id,
              })),
            ),
          ];
        });
      }
      if (plan.view !== 'gantt' || !segment.stepping || segment.stepping === 'none') return [whole];
      // The whole chart first, then each sprint or row in turn. A sprint's
      // beat shows only what is in that sprint and says the sprint's goal -
      // and a sprint with nothing in it has no beat: there is nothing to
      // say about it. A row's beat says how far along it is.
      const steps: Unplaced<PlanBeat>[] =
        segment.stepping === 'sprint'
          ? plan.sprints.flatMap((sprint) => {
              const inSprint = ganttInSprint(plan, sprint.id);
              if (!inSprint) return [];
              return [
                {
                  ...whole,
                  plan: inSprint,
                  key: `${segment.id}:sprint:${sprint.id}`,
                  focus: { type: 'sprint', id: sprint.id },
                  title: sprint.name,
                  narration: sprint.goal,
                },
              ];
            })
          : plan.rows.map((row) => ({
              ...whole,
              key: `${segment.id}:row:${row.id}`,
              focus: { type: 'row', id: row.id },
              title: `${row.id} ${row.title}`,
              narration:
                row.kind === 'epic' && row.total > 0 ? `${row.done} of ${row.total} done` : '',
            }));
      return [whole, ...steps];
    }
  }
}

/** Every beat of a demo, in order. */
export function planDemoBeats(demo: Demo, sources: DemoSources): DemoBeat[] {
  const beats: DemoBeat[] = [];
  // A demo is never played within itself.
  const within = { ...sources, demos: sources.demos?.filter((other) => other.id !== demo.id) };
  demo.segments.forEach((segment, segmentIndex) => {
    const segmentTitle = segmentDisplayTitle(
      segment,
      sources.scenarios,
      segmentIndex,
      sources.plan,
    );
    for (const beat of segmentBeats(segment, within, segmentTitle)) {
      beats.push({
        ...beat,
        index: beats.length,
        segmentId: segment.id,
        segmentIndex,
        segmentTitle,
      } as DemoBeat);
    }
  });
  return beats;
}

/** The other demos played as part of one: those its releases link to. */
export function demosPlayedIn(beats: readonly DemoBeat[], demos: readonly Demo[]): Demo[] {
  const played = new Set(beats.map((beat) => beat.demoId));
  return demos.filter((demo) => played.has(demo.id));
}

/** The first beat of a segment, or -1 when the segment is not in the demo. */
export function firstBeatOfSegment(beats: readonly DemoBeat[], segmentId: string): number {
  return beats.findIndex((b) => b.segmentId === segmentId);
}

/** The beat showing one state of a code segment, or -1. */
export function beatOfCodeState(beats: readonly DemoBeat[], stateId: string): number {
  return beats.findIndex((b) => b.kind === 'code' && b.state.id === stateId);
}

/** Whether what is on the stage says its title itself: a caption under it
 * would say it twice. */
export const showsOwnTitle = (beat: DemoBeat): boolean =>
  beat.kind === 'slide' || beat.kind === 'timeline';

/** Whether a beat shows something that no longer exists, or not here. */
export const isMissingReference = (beat: DemoBeat): boolean =>
  beat.kind === 'placeholder'
    ? beat.missing
    : beat.kind === 'slide' &&
      beat.segment.layout === 'split' &&
      !!beat.segment.mediaId &&
      beat.media === null;

/** How many segments point at something that no longer exists. */
export function countMissingReferences(beats: readonly DemoBeat[]): number {
  return beats.filter(isMissingReference).length;
}

/**
 * The beat a list of features animates from: the previous one, when it is
 * the same page of the same list and a feature opens or closes between the
 * two. Arriving any other way shows the beat as it is.
 */
export function planBeatBefore(
  beats: readonly DemoBeat[],
  fromIndex: number | null,
  toIndex: number,
): PlanBeat | null {
  const to = beats[toIndex];
  const from = fromIndex === null ? undefined : beats[fromIndex];
  if (!to || to.kind !== 'plan' || !from || from.kind !== 'plan') return null;
  if (from.segment.id !== to.segment.id) return null;
  if (from.plan.view !== 'features' || to.plan.view !== 'features') return null;
  if (from.plan.group !== to.plan.group || from.plan.page !== to.plan.page) return null;
  if (from.focus?.type === 'row' || to.focus?.type === 'row') return null;
  return from.focus || to.focus ? from : null;
}

/**
 * The state a code beat animates from: the previous beat's, when that is the
 * state just before it in the same segment. Arriving any other way - from
 * another segment, or by jumping - shows the state as it is.
 */
export function codeStateBefore(
  beats: readonly DemoBeat[],
  fromIndex: number | null,
  toIndex: number,
): CodeState | null {
  const to = beats[toIndex];
  const from = fromIndex === null ? undefined : beats[fromIndex];
  if (!to || to.kind !== 'code' || !from || from.kind !== 'code') return null;
  if (from.segment.id !== to.segment.id) return null;
  return Math.abs(from.stateIndex - to.stateIndex) === 1 ? from.state : null;
}
