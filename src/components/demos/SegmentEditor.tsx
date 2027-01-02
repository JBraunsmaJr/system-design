import {
  releaseNextChoice,
  releaseNextFrom,
  releaseNextOptions,
  scenarioOptionLabel,
  withReleaseNext,
  withReleaseSecurity,
} from '../../domain/demos/demoEditing';
import { useWorkspaceScenarios } from './stage/workspaceScenariosContext';
import { type ChangeEvent, type MouseEvent, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eraser,
  Highlighter,
  ImagePlus,
  Plus,
  Rows3,
  Trash2,
} from 'lucide-react';
import { Button } from '../../common/components/button/Button';
import { CODE_LANGUAGES } from '../../domain/canvas/codeRegistry';
import type { Scenario } from '../../domain/canvas/types';
import {
  isMarked,
  linesOfRange,
  remapEmphasis,
  toggleEmphasisLines,
  toggleEmphasisRange,
  trimRange,
  wordAt,
} from '../../domain/demos/codeMarks';
import { parseEmphasis } from '../../domain/demos/codeMorph';
import { formatBytes, INLINE_IMAGE_TYPES, VIDEO_TYPES } from '../../domain/demos/demoMedia';
import { useAddImages } from '../images/useAddImages';
import type {
  CodeSegment,
  CodeState,
  Demo,
  DemoMedia,
  DemoSegment,
  ImageSegment,
  PlanSegment,
  PlanSegmentView,
  ScenarioSegment,
  SlideLayout,
  SlideSegment,
  TimelineSegment,
} from '../../domain/demos/demoTypes';
import { MAX_TIMELINE_ENTRIES, parseTimeline } from '../../domain/demos/timelineEntries';
import { type PlanSources, resolvePlanView, retroScopeOf } from '../../domain/demos/planViews';
import {
  isShipped,
  MAX_DEMO_NOTE,
  type ReleaseDemoNote,
  releaseLabel,
  releasesOf,
  withDemoNote,
} from '../../domain/timeline/releases';
import { DEFAULT_TREND_LENGTH, TREND_LENGTHS } from '../../domain/timeline/trend';
import { CodeField, type CodeFieldHandle } from './editor/CodeField';

export interface SegmentEditorProps {
  segment: DemoSegment;
  /** What the segment is called when it has no title of its own. */
  fallbackTitle: string;
  scenarios: readonly Scenario[];
  media: Readonly<Record<string, DemoMedia>>;
  /** The document's plan, for a plan segment's choices. */
  plan: PlanSources;
  /** The document's demos but the one edited, for what can play in it. */
  otherDemos: readonly Pick<Demo, 'id' | 'title'>[];
  /** The code state on stage, when the segment is code. */
  activeStateId: string | null;
  readOnly: boolean;
  onChange: (update: (segment: DemoSegment) => DemoSegment) => void;
  onSelectState: (stateId: string) => void;
  onAddState: (afterStateId: string) => void;
  onUpdateState: (stateId: string, patch: Partial<Omit<CodeState, 'id'>>) => void;
  onRemoveState: (stateId: string) => void;
  onMoveState: (stateId: string, direction: 'up' | 'down') => void;
  /** Reads the file and attaches it; reports a refusal itself. */
  onChooseImage: (file: File) => Promise<void>;
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="demo-field">
      <span className="demo-field__label">{label}</span>
      {children}
      {hint && <span className="demo-field__hint">{hint}</span>}
    </label>
  );
}

function Narration({
  value,
  readOnly,
  onChange,
}: {
  value: string | undefined;
  readOnly: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Field label="Narration" hint="Shown under the stage and in exports.">
      <textarea
        className="demo-field__textarea"
        rows={3}
        value={value ?? ''}
        readOnly={readOnly}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

/** Shown on the slide with the image, unlike the narration. */
function Caption({
  value,
  readOnly,
  onChange,
}: {
  value: string | undefined;
  readOnly: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Field label="Caption" hint="Shown under it, on the slide.">
      <textarea
        className="demo-field__textarea"
        rows={2}
        value={value ?? ''}
        readOnly={readOnly}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

/** Chooses the file a segment shows, and says which it is. */
function MediaPicker({
  mediaId,
  media,
  imagesOnly = false,
  readOnly,
  onChooseImage,
}: {
  mediaId: string | null | undefined;
  media: Readonly<Record<string, DemoMedia>>;
  imagesOnly?: boolean;
  readOnly: boolean;
  onChooseImage: (file: File) => Promise<void>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState(false);
  const image = mediaId ? media[mediaId] : undefined;
  const what = imagesOnly ? 'image' : 'image or video';
  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Cleared so choosing the same file again still fires.
    event.target.value = '';
    if (!file) return;
    setAdding(true);
    void onChooseImage(file).finally(() => setAdding(false));
  };
  return (
    <div className="demo-field">
      <span className="demo-field__label">{imagesOnly ? 'Image' : 'Image or video'}</span>
      {image ? (
        <span className="demo-editor__file">
          {image.name} · {formatBytes(image.size)}
        </span>
      ) : mediaId ? (
        <span className="demo-editor__warning">
          What was chosen is not available here. Choose it again to restore it.
        </span>
      ) : null}
      <input
        ref={inputRef}
        type="file"
        accept={[...INLINE_IMAGE_TYPES, ...(imagesOnly ? [] : VIDEO_TYPES)].join(',')}
        className="demo-editor__file-input"
        onChange={onFile}
        aria-label={imagesOnly ? 'Choose an image' : 'Choose an image or a video'}
        tabIndex={-1}
      />
      <Button
        variant="secondary"
        size="sm"
        icon={<ImagePlus size={14} />}
        disabled={readOnly || adding}
        onClick={() => inputRef.current?.click()}
      >
        {adding ? 'Adding…' : image ? 'Replace' : `Choose ${what}`}
      </Button>
      <span className="demo-field__hint">
        PNG, JPEG, WebP or GIF{imagesOnly ? '' : ', or an MP4 or WebM video'}. A large image is
        scaled down.
      </span>
    </div>
  );
}

const SLIDE_LAYOUTS: { id: SlideLayout; label: string }[] = [
  { id: 'title', label: 'Title - centered' },
  { id: 'content', label: 'Content - heading and body' },
  { id: 'split', label: 'Content with an image beside it' },
];

function SlideEditor({
  segment,
  media,
  readOnly,
  onChange,
  onChooseImage,
}: {
  segment: SlideSegment;
  media: Readonly<Record<string, DemoMedia>>;
  readOnly: boolean;
  onChange: (update: (s: SlideSegment) => SlideSegment) => void;
  onChooseImage: (file: File) => Promise<void>;
}) {
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const images = useAddImages({
    textareaRef: bodyRef,
    value: segment.body,
    onChange: (body) => onChange((s) => ({ ...s, body })),
    files: false,
  });
  return (
    <>
      <Field label="Layout">
        <select
          value={segment.layout}
          disabled={readOnly}
          onChange={(e) => onChange((s) => ({ ...s, layout: e.target.value as SlideLayout }))}
        >
          {SLIDE_LAYOUTS.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      {segment.layout !== 'title' && (
        <Field label="Subtitle">
          <input
            type="text"
            value={segment.subtitle ?? ''}
            readOnly={readOnly}
            onChange={(e) => onChange((s) => ({ ...s, subtitle: e.target.value }))}
          />
        </Field>
      )}
      <Field
        label={segment.layout === 'title' ? 'Subtitle' : 'Body'}
        hint="Markdown: lists, **bold**, `code`, tables."
      >
        <textarea
          ref={bodyRef}
          {...images.textareaProps}
          className="demo-field__textarea"
          rows={segment.layout === 'title' ? 3 : 10}
          value={segment.body}
          readOnly={readOnly}
          onChange={(e) => onChange((s) => ({ ...s, body: e.target.value }))}
        />
      </Field>
      {images.input}
      {images.enabled && !readOnly && (
        <div className="demo-field">
          <Button
            variant="secondary"
            size="sm"
            icon={<ImagePlus size={14} />}
            disabled={images.adding}
            onClick={images.choose}
          >
            {images.adding ? 'Adding image…' : 'Add image to the text'}
          </Button>
        </div>
      )}
      {segment.layout === 'split' && (
        <>
          <MediaPicker
            mediaId={segment.mediaId}
            media={media}
            imagesOnly
            readOnly={readOnly}
            onChooseImage={onChooseImage}
          />
          <Caption
            value={segment.caption}
            readOnly={readOnly}
            onChange={(caption) => onChange((s) => ({ ...s, caption }))}
          />
        </>
      )}
      <Narration
        value={segment.narration}
        readOnly={readOnly}
        onChange={(narration) => onChange((s) => ({ ...s, narration }))}
      />
    </>
  );
}

function ScenarioEditor({
  segment,
  scenarios,
  readOnly,
  onChange,
}: {
  segment: ScenarioSegment;
  scenarios: readonly Scenario[];
  readOnly: boolean;
  onChange: (update: (s: ScenarioSegment) => ScenarioSegment) => void;
}) {
  const elsewhere = useWorkspaceScenarios();
  const scenario = scenarios.find((s) => s.id === segment.scenarioId);
  return (
    <>
      <Field label="Scenario">
        <select
          value={scenario ? segment.scenarioId : ''}
          disabled={readOnly}
          onChange={(e) => onChange((s) => ({ ...s, scenarioId: e.target.value }))}
        >
          {!scenario && <option value="">Deleted scenario</option>}
          {scenarios.map((s) => (
            <option key={s.id} value={s.id}>
              {scenarioOptionLabel(s.title, elsewhere?.documentOf(s.id))}
            </option>
          ))}
        </select>
      </Field>
      {scenario ? (
        <p className="demo-editor__note">
          {scenario.steps.length} {scenario.steps.length === 1 ? 'step' : 'steps'}, each a beat. The
          demo follows the scenario: edit its steps under Scenarios on the Diagram tab
          {elsewhere ? ' of its document' : ''}.
        </p>
      ) : (
        <p className="demo-editor__warning">
          The scenario this segment showed has been deleted. Choose another, or remove the segment.
        </p>
      )}
    </>
  );
}

function ImageEditor({
  segment,
  media,
  readOnly,
  onChange,
  onChooseImage,
}: {
  segment: ImageSegment;
  media: Readonly<Record<string, DemoMedia>>;
  readOnly: boolean;
  onChange: (update: (s: ImageSegment) => ImageSegment) => void;
  onChooseImage: (file: File) => Promise<void>;
}) {
  return (
    <>
      <MediaPicker
        mediaId={segment.mediaId}
        media={media}
        readOnly={readOnly}
        onChooseImage={onChooseImage}
      />
      <Caption
        value={segment.caption}
        readOnly={readOnly}
        onChange={(caption) => onChange((s) => ({ ...s, caption }))}
      />
      <Narration
        value={segment.narration}
        readOnly={readOnly}
        onChange={(narration) => onChange((s) => ({ ...s, narration }))}
      />
    </>
  );
}

function TimelineEditor({
  segment,
  readOnly,
  onChange,
}: {
  segment: TimelineSegment;
  readOnly: boolean;
  onChange: (update: (s: TimelineSegment) => TimelineSegment) => void;
}) {
  const entries = useMemo(() => parseTimeline(segment.entries), [segment.entries]);
  const undated = entries.filter((entry) => entry.year === null);
  return (
    <>
      <Field
        label="Entries"
        hint={`One a line, the date first. Dates can be a day, a month, a quarter or a year. They are put in order, ${MAX_TIMELINE_ENTRIES} to a slide.`}
      >
        <textarea
          className="demo-field__textarea"
          rows={12}
          value={segment.entries}
          readOnly={readOnly}
          placeholder={
            '2024 OCT: Published prototype MVP\nQ1 2025: First customers\n2026: General release'
          }
          onChange={(e) => onChange((s) => ({ ...s, entries: e.target.value }))}
        />
      </Field>
      {undated.length > 0 && (
        <p className="demo-editor__note">
          {undated.length === 1
            ? `“${undated[0].text}” has no date that is recognized. It stays`
            : `${undated.length} lines have no date that is recognized. They stay`}{' '}
          where typed.
        </p>
      )}
      <label className="demo-check">
        <input
          type="checkbox"
          checked={segment.oneAtATime === true}
          disabled={readOnly}
          onChange={(e) =>
            onChange((s) => {
              const { oneAtATime: _was, ...rest } = s;
              return e.target.checked ? { ...rest, oneAtATime: true } : rest;
            })
          }
        />
        <span>Go through the entries one at a time</span>
      </label>
      <Narration
        value={segment.narration}
        readOnly={readOnly}
        onChange={(narration) => onChange((s) => ({ ...s, narration }))}
      />
    </>
  );
}

function CodeEditor({
  segment,
  activeStateId,
  readOnly,
  onChange,
  onSelectState,
  onAddState,
  onUpdateState,
  onRemoveState,
  onMoveState,
}: {
  segment: CodeSegment;
  onChange: (update: (s: CodeSegment) => CodeSegment) => void;
} & Pick<
  SegmentEditorProps,
  | 'activeStateId'
  | 'readOnly'
  | 'onSelectState'
  | 'onAddState'
  | 'onUpdateState'
  | 'onRemoveState'
  | 'onMoveState'
>) {
  const index = Math.max(
    0,
    segment.states.findIndex((s) => s.id === activeStateId),
  );
  const state = segment.states[index];
  const field = useRef<CodeFieldHandle>(null);
  // The selection in the code, for what the emphasis buttons will do. Tagged
  // with its state so another state does not inherit it.
  const [selected, setSelected] = useState({ stateId: '', start: 0, end: 0 });
  const selection =
    selected.stateId === state.id ? selected : { stateId: state.id, start: 0, end: 0 };
  // One list says what is emphasized: the Emphasis field. The buttons write
  // entries into it, and the code is drawn from what it parses to.
  const { lines: litLines, marks } = useMemo(
    () => parseEmphasis(state.emphasis, state.code),
    [state.emphasis, state.code],
  );

  /** What "emphasize the selection" applies to: the selected text without
   * the blank space at its ends, or the word the caret is in. */
  const markTarget = (start: number, end: number) =>
    end > start ? trimRange(state.code, start, end) : wordAt(state.code, start);
  const target = markTarget(selection.start, selection.end);
  const targetMarked = !!target && isMarked(marks, target.from, target.to);
  const selectedLines = linesOfRange(state.code, selection.start, selection.end);
  const linesLit = selectedLines.every((n) => litLines.has(n));

  const emphasizeSelection = () => {
    const now = field.current?.selection() ?? selection;
    const range = markTarget(now.start, now.end);
    if (!range || range.to <= range.from) return;
    onUpdateState(state.id, {
      emphasis: toggleEmphasisRange(state.emphasis, state.code, range.from, range.to),
    });
  };
  const emphasizeLines = () => {
    const now = field.current?.selection() ?? selection;
    onUpdateState(state.id, {
      emphasis: toggleEmphasisLines(
        state.emphasis,
        state.code,
        linesOfRange(state.code, now.start, now.end),
      ),
    });
  };
  // The buttons act on the selection, so pressing one must not take the
  // focus (and with it the selection) out of the code.
  const keepSelection = (event: MouseEvent) => event.preventDefault();

  return (
    <>
      <Field label="Language">
        <select
          value={segment.language}
          disabled={readOnly}
          onChange={(e) => onChange((s) => ({ ...s, language: e.target.value }))}
        >
          {CODE_LANGUAGES.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
      </Field>

      <div className="demo-field">
        <span className="demo-field__label">States</span>
        <div className="demo-states" role="tablist" aria-label="Code states">
          {segment.states.map((s, i) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={i === index}
              className={`demo-states__tab${i === index ? ' is-active' : ''}`}
              onClick={() => onSelectState(s.id)}
              title={s.title?.trim() || `State ${i + 1}`}
            >
              {i + 1}
            </button>
          ))}
          <button
            type="button"
            className="demo-states__add"
            onClick={() => onAddState(state.id)}
            disabled={readOnly}
            title="Add a state after this one, starting from its code"
            aria-label="Add a state"
          >
            <Plus size={13} />
          </button>
        </div>
        <span className="demo-field__hint">
          Each state is a beat. Moving to the next one animates what changed.
        </span>
      </div>

      <div className="demo-state">
        <div className="demo-state__header">
          <span>
            State {index + 1} of {segment.states.length}
          </span>
          <span className="demo-state__actions">
            <button
              type="button"
              onClick={() => onMoveState(state.id, 'up')}
              disabled={readOnly || index === 0}
              title="Move earlier"
              aria-label="Move state earlier"
            >
              <ArrowUp size={13} />
            </button>
            <button
              type="button"
              onClick={() => onMoveState(state.id, 'down')}
              disabled={readOnly || index === segment.states.length - 1}
              title="Move later"
              aria-label="Move state later"
            >
              <ArrowDown size={13} />
            </button>
            <button
              type="button"
              onClick={() => onRemoveState(state.id)}
              disabled={readOnly || segment.states.length === 1}
              title="Delete this state"
              aria-label="Delete this state"
            >
              <Trash2 size={13} />
            </button>
          </span>
        </div>
        <Field label="Caption">
          <input
            type="text"
            value={state.title ?? ''}
            readOnly={readOnly}
            placeholder={`State ${index + 1}`}
            onChange={(e) => onUpdateState(state.id, { title: e.target.value })}
          />
        </Field>
        <div className="demo-field">
          <span className="demo-field__label">Code</span>
          <CodeField
            key={state.id}
            ref={field}
            label="Code"
            language={segment.language}
            value={state.code}
            readOnly={readOnly}
            marks={marks}
            litLines={litLines}
            onChange={(code) =>
              onUpdateState(state.id, {
                code,
                // Carried through the edit, so it stays on the code it was put on.
                ...(state.emphasis
                  ? { emphasis: remapEmphasis(state.emphasis, state.code, code) }
                  : {}),
              })
            }
            onSelectionChange={(start, end) => setSelected({ stateId: state.id, start, end })}
            onEmphasize={readOnly ? undefined : emphasizeSelection}
          />
          <span className="demo-field__hint">
            Tab indents. Press Esc, then Tab, to leave the editor.
          </span>
        </div>
        <div className="demo-field">
          <div className="demo-field__row">
            <span className="demo-field__label" id={`emphasis-${state.id}`}>
              Emphasis
            </span>
            <span className="demo-emphasis" role="group" aria-label="Add from the code">
              <button
                type="button"
                className={`demo-emphasis__button${targetMarked ? ' is-on' : ''}`}
                aria-pressed={targetMarked}
                disabled={readOnly || !target}
                onMouseDown={keepSelection}
                onClick={emphasizeSelection}
                title="Add the text selected in the code, or the word the cursor is in (Ctrl+E). Again to remove it."
              >
                <Highlighter size={13} />
                Selection
              </button>
              <button
                type="button"
                className={`demo-emphasis__button${linesLit ? ' is-on' : ''}`}
                aria-pressed={linesLit}
                disabled={readOnly}
                onMouseDown={keepSelection}
                onClick={emphasizeLines}
                title="Add the whole lines the selection in the code touches. Again to remove them."
              >
                <Rows3 size={13} />
                Lines
              </button>
              <button
                type="button"
                className="demo-emphasis__button"
                disabled={readOnly || !state.emphasis}
                onMouseDown={keepSelection}
                onClick={() => onUpdateState(state.id, { emphasis: '' })}
                title="Remove all emphasis from this state"
                aria-label="Clear emphasis"
              >
                <Eraser size={13} />
              </button>
            </span>
          </div>
          <input
            type="text"
            className="demo-emphasis__list"
            aria-labelledby={`emphasis-${state.id}`}
            value={state.emphasis ?? ''}
            readOnly={readOnly}
            spellCheck={false}
            placeholder="2-4, 7, 3:10-24"
            onChange={(e) => onUpdateState(state.id, { emphasis: e.target.value })}
          />
          <span className="demo-field__hint">
            What to draw attention to; everything else dims. A line is <code>7</code>, lines{' '}
            <code>2-4</code>, and part of a line <code>3:10-24</code> (line 3, characters 10 to 24).
            Select code and use the buttons to add entries, or type them.
          </span>
        </div>
        <div className="demo-field">
          <div className="demo-field__row">
            <span className="demo-field__label">Output</span>
            <select
              className="demo-output__language"
              aria-label="Output language"
              title="What the output is colored as, in every state of this segment"
              value={segment.outputLanguage ?? 'plaintext'}
              disabled={readOnly}
              onChange={(e) =>
                onChange((s) => ({
                  ...s,
                  outputLanguage: e.target.value === 'plaintext' ? '' : e.target.value,
                }))
              }
            >
              <option value="plaintext">Plain text</option>
              {CODE_LANGUAGES.filter((l) => l.id !== 'plaintext').map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          <CodeField
            key={state.id}
            label="Output"
            language={segment.outputLanguage || 'plaintext'}
            minLines={3}
            value={state.output ?? ''}
            readOnly={readOnly}
            onChange={(output) => onUpdateState(state.id, { output })}
          />
          <span className="demo-field__hint">
            Typed in, never run. Shown in a panel under the code.
          </span>
          <label className="demo-check">
            <input
              type="checkbox"
              checked={segment.outputChanges === true}
              disabled={readOnly}
              onChange={(e) => onChange((s) => ({ ...s, outputChanges: e.target.checked }))}
            />
            <span>Highlight what changed since the state before</span>
          </label>
        </div>
        <Narration
          value={state.narration}
          readOnly={readOnly}
          onChange={(narration) => onUpdateState(state.id, { narration })}
        />
      </div>
    </>
  );
}

const isEpic = (typeId: string) => typeId === 'epic' || typeId.toLowerCase().includes('epic');

/** What a Gantt chart charts, as one value for its menu. */
/** The "Championed by" choice that is not a team member: all of them, in turn. */
const EACH_CHAMPION = ':each';

const ganttScope = (segment: PlanSegment) =>
  segment.epicId ? `epic:${segment.epicId}` : segment.piId ? `pi:${segment.piId}` : 'all';

/** Which sprint or PI a segment looks back over. */
function LooksBackOver({
  segment,
  pis,
  latest,
  hint,
  readOnly,
  onChange,
}: {
  segment: PlanSegment;
  pis: PlanSources['programIncrements'];
  /** What choosing none comes to. */
  latest: string;
  hint?: string;
  readOnly: boolean;
  onChange: (update: (s: PlanSegment) => PlanSegment) => void;
}) {
  const pi = pis.find((p) => p.id === segment.piId);
  const sprintExists = pis.some((p) => p.sprints.some((s) => s.id === segment.sprintId));
  return (
    <Field label="Of" hint={hint}>
      <select
        value={
          segment.sprintId ? `sprint:${segment.sprintId}` : segment.piId ? `pi:${segment.piId}` : ''
        }
        disabled={readOnly}
        onChange={(e) =>
          onChange((s) => {
            const { piId: _pi, sprintId: _sprint, ...rest } = s;
            const value = e.target.value;
            if (value.startsWith('sprint:')) return { ...rest, sprintId: value.slice(7) };
            if (value.startsWith('pi:')) return { ...rest, piId: value.slice(3) };
            return rest;
          })
        }
      >
        <option value="">{latest}</option>
        {segment.sprintId && !sprintExists && (
          <option value={`sprint:${segment.sprintId}`}>Deleted sprint</option>
        )}
        {!segment.sprintId && segment.piId && !pi && (
          <option value={`pi:${segment.piId}`}>Deleted program increment</option>
        )}
        {pis.map((p) => (
          <optgroup key={p.id} label={p.name}>
            <option value={`pi:${p.id}`}>All of {p.name}</option>
            {p.sprints.map((s) => (
              <option key={s.id} value={`sprint:${s.id}`}>
                {s.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </Field>
  );
}

/** What is said of each epic delivered, and the demo played after it. Kept
 * for the sprint or PI that is shown. */
function DeliveredNotes({
  segment,
  plan,
  demos,
  readOnly,
  onChange,
}: {
  segment: PlanSegment;
  plan: PlanSources;
  demos: readonly Pick<Demo, 'id' | 'title'>[];
  readOnly: boolean;
  onChange: (update: (s: PlanSegment) => PlanSegment) => void;
}) {
  const scope = retroScopeOf(segment, plan);
  const view = resolvePlanView(segment, plan);
  if ('view' in scope || view.view !== 'release' || view.epics.length === 0) return null;
  const notes = segment.notes?.[scope.id];
  const setNote = (key: string, patch: ReleaseDemoNote) =>
    onChange((s) => ({
      ...s,
      notes: { ...s.notes, [scope.id]: withDemoNote(s.notes?.[scope.id], key, patch) },
    }));
  return (
    <div className="demo-field" role="group" aria-label="Epics">
      <span className="demo-field__label">Epics</span>
      <span className="demo-field__hint">
        What to say about each one, and a demo that shows it working. These are for {scope.name}{' '}
        only.
      </span>
      {view.epics.map((epic) => {
        const name = [epic.id, epic.title].filter(Boolean).join(' ');
        const played = notes?.[epic.key]?.demoId ?? '';
        return (
          <div key={epic.key} className="demo-editor__epic">
            <span className="demo-editor__epic-name" title={name}>
              {name}
            </span>
            <textarea
              className="demo-field__textarea"
              rows={2}
              value={notes?.[epic.key]?.note ?? ''}
              readOnly={readOnly}
              maxLength={MAX_DEMO_NOTE}
              placeholder="A note, shown under its slide"
              aria-label={`Note about ${name}`}
              onChange={(e) => setNote(epic.key, { note: e.target.value })}
            />
            {(demos.length > 0 || played) && (
              <select
                value={played}
                disabled={readOnly}
                aria-label={`Demo to play after ${name}`}
                onChange={(e) => setNote(epic.key, { demoId: e.target.value })}
              >
                <option value="">Then play: nothing</option>
                {played && !demos.some((demo) => demo.id === played) && (
                  <option value={played}>Deleted demo</option>
                )}
                {demos.map((demo) => (
                  <option key={demo.id} value={demo.id}>
                    Then play: {demo.title || 'Untitled demo'}
                  </option>
                ))}
              </select>
            )}
          </div>
        );
      })}
    </div>
  );
}

function PlanEditor({
  segment,
  plan,
  demos,
  readOnly,
  onChange,
}: {
  segment: PlanSegment;
  plan: PlanSources;
  demos: readonly Pick<Demo, 'id' | 'title'>[];
  readOnly: boolean;
  onChange: (update: (s: PlanSegment) => PlanSegment) => void;
}) {
  const pis = plan.programIncrements;
  const epics = plan.requirements.items.filter((i) => isEpic(i.typeId));
  const pi = pis.find((p) => p.id === segment.piId);
  const epic = epics.find((e) => e.id === segment.epicId);
  const sprintExists = pis.some((p) => p.sprints.some((s) => s.id === segment.sprintId));
  const releases = releasesOf(plan.milestones);
  const release = releases.find((r) => r.id === segment.releaseId);
  const nextOptions = releaseNextOptions(plan.milestones, segment.releaseId);
  const view = resolvePlanView(segment, plan);

  /** Another view of the plan: what the last one pointed at that this one
   * cannot use is let go, and a summary starts on the first PI or sprint. */
  const setView = (next: PlanSegmentView) =>
    onChange((s) => {
      const {
        epicId: _epic,
        sprintId: _sprint,
        stepping: _stepping,
        rows: _rows,
        championId: _champion,
        champions: _champions,
        time: _time,
        releaseId: _release,
        next: _next,
        nextReleaseId: _nextRelease,
        security: _security,
        resolved: _resolved,
        trendOf: _trendOf,
        last: _last,
        ...rest
      } = s;
      if (next === 'release') {
        // The one most recently shipped, else the first planned: that is
        // the one there is something to show of.
        const { piId: _pi, ...bare } = rest;
        const first = releases.filter(isShipped).at(-1) ?? releases[0];
        return {
          ...bare,
          view: next,
          next: true,
          ...(first ? { releaseId: first.id } : {}),
        };
      }
      if (next === 'gantt') return { ...rest, view: next };
      // What looks back starts on the latest sprint, which needs nothing chosen.
      if (next === 'features' || next === 'retro' || next === 'delivered' || next === 'trend') {
        const { piId: _pi, ...bare } = rest;
        return { ...bare, view: next, ...(next === 'delivered' ? { next: true } : {}) };
      }
      if (next === 'pi') return { ...rest, view: next, piId: s.piId ?? pis[0]?.id };
      const { piId: _pi, ...bare } = rest;
      const first = (pis.find((p) => p.id === s.piId) ?? pis[0])?.sprints[0]?.id;
      return { ...bare, view: next, ...(first ? { sprintId: first } : {}) };
    });

  const setScope = (value: string) =>
    onChange((s) => {
      const { piId: _pi, epicId: _epic, ...rest } = s;
      if (value.startsWith('pi:')) return { ...rest, piId: value.slice(3) };
      if (value.startsWith('epic:')) {
        // An epic's chart is always its work items.
        const { rows: _rows, ...bare } = rest;
        return { ...bare, epicId: value.slice(5) };
      }
      return rest;
    });

  return (
    <>
      <Field label="Show">
        <select
          value={segment.view}
          disabled={readOnly}
          onChange={(e) => setView(e.target.value as PlanSegmentView)}
        >
          <option value="gantt">Gantt chart</option>
          <option value="pi">PI summary - objectives and capacity</option>
          <option value="sprint">Sprint summary - done and still to do</option>
          <option value="features">Feature status - where each epic stands, and why</option>
          <option value="retro">
            Retrospective - what was committed, what changed and what carried over
          </option>
          <option value="delivered">What we delivered - a sprint’s work, epic by epic</option>
          <option value="trend">Trend - the last sprints or PIs side by side</option>
          <option value="release">Release - what was delivered, epic by epic</option>
        </select>
      </Field>

      {segment.view === 'release' && (
        <>
          <Field
            label="Release"
            hint="An overview, then a beat for each epic. An epic’s note, and the demo to play after it, are set on the release: open its marker on the Plan tab and choose Demo."
          >
            <select
              value={release ? release.id : ''}
              disabled={readOnly}
              onChange={(e) => onChange((s) => ({ ...s, releaseId: e.target.value }))}
            >
              {!release && (
                <option value="">{segment.releaseId ? 'Deleted release' : 'None'}</option>
              )}
              {releases.map((r) => (
                <option key={r.id} value={r.id}>
                  {releaseLabel(r)}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="What’s next"
            hint="Ends on the work planned into that release. Next release is the next version up, or the next by date when there are no versions to go by."
          >
            <select
              value={releaseNextChoice(segment, nextOptions)}
              disabled={readOnly}
              onChange={(e) => onChange((s) => withReleaseNext(s, releaseNextFrom(e.target.value)))}
            >
              {nextOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </Field>
          {(segment.security === false || (view.view === 'release' && view.security)) && (
            <label className="demo-check">
              <input
                type="checkbox"
                checked={segment.security !== false}
                disabled={readOnly}
                onChange={(e) =>
                  onChange((s) =>
                    withReleaseSecurity(s, {
                      resolved: s.resolved,
                      ...(e.target.checked ? {} : { security: false }),
                    }),
                  )
                }
              />
              <span>Show security: scans, security tickets and what is outstanding</span>
            </label>
          )}
          {view.view === 'release' &&
            view.security &&
            (segment.resolved || view.security.resolvedCount > 0) && (
              <label className="demo-check">
                <input
                  type="checkbox"
                  checked={segment.resolved === true}
                  disabled={readOnly}
                  onChange={(e) =>
                    onChange((s) =>
                      withReleaseSecurity(s, e.target.checked ? { resolved: true } : {}),
                    )
                  }
                />
                <span>
                  List each vulnerability resolved ({view.security.resolvedCount}), on slides of
                  their own
                </span>
              </label>
            )}
        </>
      )}

      {segment.view === 'features' && (
        <>
          <Field label="Championed by">
            <select
              value={segment.championId ?? (segment.champions === 'each' ? EACH_CHAMPION : '')}
              disabled={readOnly}
              onChange={(e) =>
                onChange((s) => {
                  const { championId: _champion, champions: _champions, ...rest } = s;
                  if (e.target.value === EACH_CHAMPION) return { ...rest, champions: 'each' };
                  return e.target.value ? { ...rest, championId: e.target.value } : rest;
                })
              }
            >
              <option value="">Anyone - every feature in one list</option>
              <option value={EACH_CHAMPION}>Each champion in turn - a list for each</option>
              {segment.championId &&
                !plan.team.members.some((m) => m.id === segment.championId) && (
                  <option value={segment.championId}>Someone no longer on the team</option>
                )}
              {plan.team.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Step through"
            hint="A list too long to read at once continues on the next beat. Flagged features open where they are listed, one at a time, to show the work that is flagged beneath them, a card each; each feature instead gets a beat of its own."
          >
            <select
              value={
                segment.stepping === 'row' || segment.stepping === 'flagged'
                  ? segment.stepping
                  : 'none'
              }
              disabled={readOnly}
              onChange={(e) =>
                onChange((s) => {
                  const { stepping: _stepping, ...rest } = s;
                  const next = e.target.value;
                  return next === 'row' || next === 'flagged' ? { ...rest, stepping: next } : rest;
                })
              }
            >
              <option value="none">Nothing - only the list</option>
              <option value="flagged">Features at risk or off track</option>
              <option value="row">Each feature</option>
            </select>
          </Field>
        </>
      )}

      {segment.view === 'gantt' && (
        <>
          <Field label="Of">
            <select
              value={ganttScope(segment)}
              disabled={readOnly}
              onChange={(e) => setScope(e.target.value)}
            >
              <option value="all">The whole plan</option>
              {segment.piId && !segment.epicId && !pi && (
                <option value={`pi:${segment.piId}`}>Deleted program increment</option>
              )}
              {segment.epicId && !epic && (
                <option value={`epic:${segment.epicId}`}>Deleted epic</option>
              )}
              {pis.length > 0 && (
                <optgroup label="One program increment">
                  {pis.map((p) => (
                    <option key={p.id} value={`pi:${p.id}`}>
                      {p.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {epics.length > 0 && (
                <optgroup label="One epic">
                  {epics.map((e) => (
                    <option key={e.id} value={`epic:${e.id}`}>
                      {e.id} {e.title || 'Untitled'}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </Field>
          {!segment.epicId && (
            <Field label="Rows" hint="Work that is under no epic always has a row of its own.">
              <select
                value={segment.rows ?? 'epics'}
                disabled={readOnly}
                onChange={(e) =>
                  onChange((s) => {
                    const { rows: _rows, ...rest } = s;
                    return e.target.value === 'items' ? { ...rest, rows: 'items' } : rest;
                  })
                }
              >
                <option value="epics">Epics - each one a bar over its work</option>
                <option value="items">Work items - tickets and other work, one by one</option>
              </select>
            </Field>
          )}
          <Field
            label="Step through"
            hint="Each sprint or row gets a beat of its own after the whole chart, and is picked out on it."
          >
            <select
              value={segment.stepping ?? 'none'}
              disabled={readOnly}
              onChange={(e) =>
                onChange((s) => {
                  const { stepping: _stepping, ...rest } = s;
                  const next = e.target.value;
                  return next === 'sprint' || next === 'row' ? { ...rest, stepping: next } : rest;
                })
              }
            >
              <option value="none">Nothing - the chart is one beat</option>
              <option value="sprint">Each sprint</option>
              <option value="row">
                {segment.epicId || segment.rows === 'items' ? 'Each item' : 'Each epic'}
              </option>
            </select>
          </Field>
        </>
      )}

      {segment.view === 'pi' && (
        <Field label="Program increment">
          <select
            value={pi ? pi.id : ''}
            disabled={readOnly}
            onChange={(e) => onChange((s) => ({ ...s, piId: e.target.value }))}
          >
            {!pi && <option value="">{segment.piId ? 'Deleted program increment' : 'None'}</option>}
            {pis.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
      )}

      {segment.view === 'sprint' && (
        <Field label="Sprint">
          <select
            value={sprintExists ? segment.sprintId : ''}
            disabled={readOnly}
            onChange={(e) => onChange((s) => ({ ...s, sprintId: e.target.value }))}
          >
            {!sprintExists && (
              <option value="">{segment.sprintId ? 'Deleted sprint' : 'None'}</option>
            )}
            {pis.map((p) => (
              <optgroup key={p.id} label={p.name}>
                {p.sprints.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </Field>
      )}

      {segment.view === 'retro' && (
        <>
          <LooksBackOver
            {...{ segment, pis, readOnly, onChange }}
            latest="The sprint in progress, or the last one finished"
          />
          <Field
            label="Step through"
            hint="Each list that has anything in it - added after the start, carried over, removed - gets the stage to itself after the figures, and continues on the next beat when it is long."
          >
            <select
              value={segment.stepping === 'changes' ? 'changes' : 'none'}
              disabled={readOnly}
              onChange={(e) =>
                onChange((s) => {
                  const { stepping: _stepping, ...rest } = s;
                  return e.target.value === 'changes' ? { ...rest, stepping: 'changes' } : rest;
                })
              }
            >
              <option value="none">Nothing - the figures are one beat</option>
              <option value="changes">What changed - a list at a time</option>
            </select>
          </Field>
          <label className="demo-check">
            <input
              type="checkbox"
              checked={segment.time === true}
              disabled={readOnly}
              onChange={(e) =>
                onChange((s) => {
                  const { time: _time, ...rest } = s;
                  return e.target.checked ? { ...rest, time: true } : rest;
                })
              }
            />
            <span>Show the working days spent in each status</span>
          </label>
        </>
      )}

      {segment.view === 'delivered' && (
        <>
          <LooksBackOver
            {...{ segment, pis, readOnly, onChange }}
            latest="The latest sprint"
            hint="The latest is the sprint in progress once it is past its middle, and the one before it until then: right for a review on the last day or in the days after."
          />
          <label className="demo-check">
            <input
              type="checkbox"
              checked={segment.next === true}
              disabled={readOnly}
              onChange={(e) =>
                onChange((s) => {
                  const { next: _next, ...rest } = s;
                  return e.target.checked ? { ...rest, next: true } : rest;
                })
              }
            />
            <span>
              End on what’s planned for the next{' '}
              {segment.piId && !segment.sprintId ? 'program increment' : 'sprint'}
            </span>
          </label>
          <DeliveredNotes {...{ segment, plan, demos, readOnly, onChange }} />
        </>
      )}

      {segment.view === 'trend' && (
        <>
          <Field label="Of" hint="Program increments show how things went over a longer time.">
            <select
              value={segment.trendOf ?? 'sprint'}
              disabled={readOnly}
              onChange={(e) =>
                onChange((s) => {
                  const { trendOf: _trendOf, ...rest } = s;
                  return e.target.value === 'pi' ? { ...rest, trendOf: 'pi' } : rest;
                })
              }
            >
              <option value="sprint">Sprints</option>
              <option value="pi">Program increments</option>
            </select>
          </Field>
          <Field
            label="How many"
            hint="The latest ones that have begun. One that nothing was recorded for says so, and the average leaves it out."
          >
            <select
              value={segment.last ?? DEFAULT_TREND_LENGTH}
              disabled={readOnly}
              onChange={(e) => onChange((s) => ({ ...s, last: Number(e.target.value) }))}
            >
              {TREND_LENGTHS.map((length) => (
                <option key={length} value={length}>
                  The last {length}
                </option>
              ))}
            </select>
          </Field>
        </>
      )}

      {view.view === null && view.missing ? (
        <p className="demo-editor__warning">
          {view.message}. Choose another, or remove the segment.
        </p>
      ) : (
        <p className="demo-editor__note">
          {view.view === null ? `${view.message}. ` : ''}
          Shows the plan as it is when the demo is given, and cannot be changed from here: edit it
          on the Plan tab.
        </p>
      )}
      <Narration
        value={segment.narration}
        readOnly={readOnly}
        onChange={(narration) => onChange((s) => ({ ...s, narration }))}
      />
    </>
  );
}

/** The fields of one segment. Every change is written as it is typed. */
export function SegmentEditor(props: SegmentEditorProps) {
  const { segment, fallbackTitle, readOnly, onChange } = props;
  // Each editor updates its own kind; a change that arrives after the
  // segment became another kind is dropped rather than applied to it.
  const changeAs =
    <K extends DemoSegment['kind']>(kind: K) =>
    (update: (s: Extract<DemoSegment, { kind: K }>) => Extract<DemoSegment, { kind: K }>) =>
      onChange((s) => (s.kind === kind ? update(s as Extract<DemoSegment, { kind: K }>) : s));

  return (
    <div className="demo-editor">
      <Field label="Title">
        <input
          type="text"
          value={segment.title}
          readOnly={readOnly}
          placeholder={fallbackTitle}
          onChange={(e) => onChange((s) => ({ ...s, title: e.target.value }))}
        />
      </Field>
      {segment.kind === 'slide' && (
        <SlideEditor
          segment={segment}
          media={props.media}
          readOnly={readOnly}
          onChange={changeAs('slide')}
          onChooseImage={props.onChooseImage}
        />
      )}
      {segment.kind === 'timeline' && (
        <TimelineEditor segment={segment} readOnly={readOnly} onChange={changeAs('timeline')} />
      )}
      {segment.kind === 'scenario' && (
        <ScenarioEditor
          segment={segment}
          scenarios={props.scenarios}
          readOnly={readOnly}
          onChange={changeAs('scenario')}
        />
      )}
      {segment.kind === 'image' && (
        <ImageEditor
          segment={segment}
          media={props.media}
          readOnly={readOnly}
          onChange={changeAs('image')}
          onChooseImage={props.onChooseImage}
        />
      )}
      {segment.kind === 'plan' && (
        <PlanEditor
          segment={segment}
          plan={props.plan}
          demos={props.otherDemos}
          readOnly={readOnly}
          onChange={changeAs('plan')}
        />
      )}
      {segment.kind === 'code' && (
        <CodeEditor
          segment={segment}
          activeStateId={props.activeStateId}
          readOnly={readOnly}
          onChange={changeAs('code')}
          onSelectState={props.onSelectState}
          onAddState={props.onAddState}
          onUpdateState={props.onUpdateState}
          onRemoveState={props.onRemoveState}
          onMoveState={props.onMoveState}
        />
      )}
    </div>
  );
}
