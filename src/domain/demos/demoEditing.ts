/**
 * Edits to a demo (pure). Each returns a new demo and leaves the one it was
 * given untouched; ids are supplied by the caller so these stay
 * deterministic and testable.
 */
import type {
  CodeSegment,
  CodeState,
  Demo,
  DemoSegment,
  DemoSegmentKind,
  PlanSegment,
  SlideLayout,
} from './demoTypes.ts';
import type { ReleaseNext, ReleaseSecurityChoice } from './planViews.ts';
import type { Milestone } from '../timeline/milestones.ts';
import { releaseAfter, releaseLabel, releasesOf } from '../timeline/releases.ts';

export function newDemo(id: string, title: string, createdAt: string): Demo {
  return { id, title, createdAt, segments: [] };
}

/** Marks a demo; undefined has it follow its workspace again. */
export function withClassification(demo: Demo, classification: string | undefined): Demo {
  const { classification: _was, ...rest } = demo;
  return classification === undefined ? rest : { ...rest, classification };
}

export interface NewSegmentOptions {
  id: string;
  /** For a code segment's first state. */
  stateId: string;
  /** Required for a scenario segment. */
  scenarioId?: string;
  layout?: SlideLayout;
}

export function newSegment(kind: DemoSegmentKind, options: NewSegmentOptions): DemoSegment {
  switch (kind) {
    case 'scenario':
      return { id: options.id, kind, title: '', scenarioId: options.scenarioId ?? '' };
    case 'slide':
      return { id: options.id, kind, title: '', layout: options.layout ?? 'content', body: '' };
    case 'code':
      return {
        id: options.id,
        kind,
        title: '',
        language: 'typescript',
        states: [{ id: options.stateId, code: '' }],
      };
    case 'image':
      return { id: options.id, kind, title: '', mediaId: null };
    case 'timeline':
      return { id: options.id, kind, title: '', entries: '' };
    case 'plan':
      // The whole plan as a Gantt chart: the one that needs nothing chosen.
      return { id: options.id, kind, title: '', view: 'gantt' };
  }
}

/** A plan segment showing what a release delivered. */
export const newReleaseSegment = (
  id: string,
  releaseId: string,
  next: ReleaseNext,
): PlanSegment => ({
  id,
  kind: 'plan',
  title: '',
  view: 'release',
  releaseId,
  ...next,
});

/** The choices for what a release segment ends on that name no release. */
const NEXT_NONE = 'none';
const NEXT_FOLLOWING = 'following';

/** What a release segment can end on: the release that follows, one that is
 * chosen, or nothing. For a menu, each with the id it is chosen by. */
export function releaseNextOptions(
  milestones: readonly Milestone[],
  releaseId: string | undefined,
): { id: string; label: string }[] {
  const releases = releasesOf(milestones);
  const release = releases.find((r) => r.id === releaseId);
  const following = release && releaseAfter(milestones, release);
  return [
    {
      id: NEXT_FOLLOWING,
      label: following ? `Next release (${releaseLabel(following)})` : 'Next release (none yet)',
    },
    ...releases
      .filter((r) => r.id !== releaseId)
      .map((r) => ({ id: r.id, label: releaseLabel(r) })),
    { id: NEXT_NONE, label: 'Nothing' },
  ];
}

/** Which of those options is chosen. A release that is no longer one of them
 * is shown as what it falls back to. */
export function releaseNextChoice(next: ReleaseNext, options: readonly { id: string }[]): string {
  if (!next.next) return NEXT_NONE;
  return options.find((option) => option.id === next.nextReleaseId)?.id ?? NEXT_FOLLOWING;
}

/** What choosing one of those options makes of a segment. */
export const releaseNextFrom = (choice: string): ReleaseNext =>
  choice === NEXT_NONE
    ? {}
    : { next: true, ...(choice === NEXT_FOLLOWING ? {} : { nextReleaseId: choice }) };

/** A release segment ending on something else. */
export function withReleaseNext(segment: PlanSegment, next: ReleaseNext): PlanSegment {
  const { next: _next, nextReleaseId: _id, ...rest } = segment;
  return { ...rest, ...next };
}

/** A release segment saying something else about security. */
export function withReleaseSecurity(
  segment: PlanSegment,
  { security, resolved }: ReleaseSecurityChoice,
): PlanSegment {
  const { security: _security, resolved: _resolved, ...rest } = segment;
  return {
    ...rest,
    ...(security === false ? { security } : {}),
    ...(resolved ? { resolved } : {}),
  };
}

/** Adds a segment after `afterSegmentId`, or at the end. */
export function withSegmentAdded(
  demo: Demo,
  segment: DemoSegment,
  afterSegmentId?: string | null,
): Demo {
  const at = afterSegmentId ? demo.segments.findIndex((s) => s.id === afterSegmentId) : -1;
  const segments = [...demo.segments];
  segments.splice(at === -1 ? segments.length : at + 1, 0, segment);
  return { ...demo, segments };
}

export function withSegmentUpdated(
  demo: Demo,
  segmentId: string,
  update: (segment: DemoSegment) => DemoSegment,
): Demo {
  let changed = false;
  const segments = demo.segments.map((s) => {
    if (s.id !== segmentId) return s;
    const next = update(s);
    if (next !== s) changed = true;
    return next;
  });
  return changed ? { ...demo, segments } : demo;
}

export function withSegmentRemoved(demo: Demo, segmentId: string): Demo {
  const segments = demo.segments.filter((s) => s.id !== segmentId);
  return segments.length === demo.segments.length ? demo : { ...demo, segments };
}

export function withSegmentMoved(demo: Demo, segmentId: string, direction: 'up' | 'down'): Demo {
  const index = demo.segments.findIndex((s) => s.id === segmentId);
  const swapWith = direction === 'up' ? index - 1 : index + 1;
  if (index === -1 || swapWith < 0 || swapWith >= demo.segments.length) return demo;
  const segments = [...demo.segments];
  [segments[index], segments[swapWith]] = [segments[swapWith], segments[index]];
  return { ...demo, segments };
}

/** Moves a segment so that it ends up at index `to`, the others closing up
 * around it - what dropping it there does. */
export function withSegmentMovedTo(demo: Demo, segmentId: string, to: number): Demo {
  const from = demo.segments.findIndex((s) => s.id === segmentId);
  const target = Math.max(0, Math.min(demo.segments.length - 1, Math.trunc(to)));
  if (from === -1 || from === target) return demo;
  const segments = [...demo.segments];
  const [moved] = segments.splice(from, 1);
  segments.splice(target, 0, moved);
  return { ...demo, segments };
}

/** A copy of a segment, placed right after it. A code segment's states get
 * new ids too, so the copy and the original never share one. */
export function withSegmentDuplicated(
  demo: Demo,
  segmentId: string,
  ids: { segmentId: string; nextStateId: () => string },
): Demo {
  const source = demo.segments.find((s) => s.id === segmentId);
  if (!source) return demo;
  const copy: DemoSegment =
    source.kind === 'code'
      ? {
          ...source,
          id: ids.segmentId,
          states: source.states.map((st) => ({ ...st, id: ids.nextStateId() })),
        }
      : { ...source, id: ids.segmentId };
  return withSegmentAdded(demo, copy, segmentId);
}

// --- Code states -----------------------------------------------------------

const onCode = (
  demo: Demo,
  segmentId: string,
  update: (segment: CodeSegment) => CodeSegment,
): Demo => withSegmentUpdated(demo, segmentId, (s) => (s.kind === 'code' ? update(s) : s));

/**
 * Adds a state after `afterStateId` (or at the end), starting as a copy of
 * the one before it: the next beat of a walkthrough is nearly always the
 * same code with a few lines changed. Its title, narration and output start
 * empty - those belong to the beat, not the code.
 */
export function withCodeStateAdded(
  demo: Demo,
  segmentId: string,
  stateId: string,
  afterStateId?: string | null,
): Demo {
  return onCode(demo, segmentId, (segment) => {
    const at = afterStateId ? segment.states.findIndex((s) => s.id === afterStateId) : -1;
    const insertAt = at === -1 ? segment.states.length : at + 1;
    const previous = segment.states[insertAt - 1];
    const state: CodeState = {
      id: stateId,
      code: previous?.code ?? '',
      ...(previous?.emphasis ? { emphasis: previous.emphasis } : {}),
    };
    const states = [...segment.states];
    states.splice(insertAt, 0, state);
    return { ...segment, states };
  });
}

export function withCodeStateUpdated(
  demo: Demo,
  segmentId: string,
  stateId: string,
  patch: Partial<Omit<CodeState, 'id'>>,
): Demo {
  return onCode(demo, segmentId, (segment) => ({
    ...segment,
    states: segment.states.map((s) => (s.id === stateId ? { ...s, ...patch } : s)),
  }));
}

/** Removes a state. The last one stays: a code segment always has a state. */
export function withCodeStateRemoved(demo: Demo, segmentId: string, stateId: string): Demo {
  return onCode(demo, segmentId, (segment) => {
    if (segment.states.length <= 1) return segment;
    const states = segment.states.filter((s) => s.id !== stateId);
    return states.length === segment.states.length ? segment : { ...segment, states };
  });
}

export function withCodeStateMoved(
  demo: Demo,
  segmentId: string,
  stateId: string,
  direction: 'up' | 'down',
): Demo {
  return onCode(demo, segmentId, (segment) => {
    const index = segment.states.findIndex((s) => s.id === stateId);
    const swapWith = direction === 'up' ? index - 1 : index + 1;
    if (index === -1 || swapWith < 0 || swapWith >= segment.states.length) return segment;
    const states = [...segment.states];
    [states[index], states[swapWith]] = [states[swapWith], states[index]];
    return { ...segment, states };
  });
}

/** A scenario as a list offers it: with its document, where scenarios of
 * more than one document are offered together. */
export function scenarioOptionLabel(title: string, documentTitle?: string | null): string {
  const name = title || 'Untitled scenario';
  return documentTitle ? `${documentTitle}: ${name}` : name;
}
