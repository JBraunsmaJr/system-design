import { type CSSProperties, useMemo } from 'react';
import {
  groupByStrength,
  highlightLines,
  splitRunsAtMarks,
} from '../../../common/utils/prismLines';
import { getCodeLanguage } from '../../../domain/canvas/codeRegistry';
import { codeFrameAt, marksByLine, splitLines } from '../../../domain/demos/codeMorph';
import { changedRanges } from '../../../domain/demos/outputChanges';
import type { CodeSegment, CodeState } from '../../../domain/demos/demoTypes';

/** Line height of the code, in em. */
const LINE_EM = 1.6;
/** Width of one monospace character, in em (JetBrains Mono). */
const CHAR_EM = 0.6;
const OUTPUT_LINE_EM = 1.5;
/** The panel's own header (the language) and padding, in em. */
const PANEL_CHROME_EM = 3.4;
/** The output panel's label and padding, in em of the code's font size. */
const OUTPUT_CHROME_EM = 3.4;

export interface CodeStageProps {
  segment: CodeSegment;
  state: CodeState;
  /** The state this one is arriving from, when the move is animated. */
  before: CodeState | null;
  /** 0 to 1 of the way from `before` to `state`. */
  progress: number;
}

/**
 * One size for the whole segment, chosen so its longest and widest state
 * fits: the code does not grow and shrink as the states go by.
 */
function metricsFor(segment: CodeSegment): { fontSize: string; columns: number } {
  let rows = 1;
  let cols = 20;
  let outputRows = 0;
  for (const state of segment.states) {
    const lines = splitLines(state.code);
    rows = Math.max(rows, lines.length);
    for (const line of lines) cols = Math.max(cols, line.length);
    if (state.output) {
      const out = splitLines(state.output);
      outputRows = Math.max(outputRows, out.length);
      for (const line of out) cols = Math.max(cols, line.length);
    }
  }
  const heightEm =
    rows * LINE_EM +
    PANEL_CHROME_EM +
    (outputRows > 0 ? outputRows * OUTPUT_LINE_EM + OUTPUT_CHROME_EM : 0);
  // Room for the line-number gutter and the panel's padding.
  const widthEm = (cols + 6) * CHAR_EM + 2;
  return {
    fontSize: `min(2.3cqw, ${(84 / heightEm).toFixed(3)}cqh, ${(90 / widthEm).toFixed(3)}cqw)`,
    // The lines are positioned, so they give the panel no width of their
    // own: the gutter (3 + 2) and the longest line.
    columns: cols + 5,
  };
}

/**
 * A code snippet at one moment of a move between two of its states. Drawn
 * entirely from `progress` (see codeMorph.ts), with no CSS transitions, so a
 * frame captured at any progress is exactly what was on screen there.
 */
export function CodeStage({ segment, state, before, progress }: CodeStageProps) {
  const language = segment.language;
  const after = useMemo(() => highlightLines(state.code, language), [state.code, language]);
  const previous = useMemo(
    () => (before ? highlightLines(before.code, language) : null),
    [before, language],
  );
  const frame = codeFrameAt(before, state, progress);
  const { fontSize, columns } = useMemo(() => metricsFor(segment), [segment]);
  const outputLanguage = segment.outputLanguage ?? 'plaintext';
  const outputAfter = useMemo(
    () => highlightLines(state.output ?? '', outputLanguage),
    [state.output, outputLanguage],
  );
  const outputPrevious = useMemo(
    () => highlightLines(before?.output ?? '', outputLanguage),
    [before?.output, outputLanguage],
  );
  // What the output of this state changed from the state before it in the
  // segment - whichever beat the audience arrived from.
  const changed = useMemo(() => {
    if (!segment.outputChanges || !state.output) return null;
    const earlier = segment.states[segment.states.findIndex((s) => s.id === state.id) - 1];
    return earlier?.output
      ? marksByLine(state.output, changedRanges(earlier.output, state.output))
      : null;
  }, [segment.outputChanges, segment.states, state.id, state.output]);

  return (
    <div className="demo-code" style={{ fontSize }}>
      <div className="demo-code__column">
        <div className="demo-code__panel">
          <div className="demo-code__language">{getCodeLanguage(language).label}</div>
          <div
            className="demo-code__lines"
            style={{ height: `${frame.rows * LINE_EM}em`, width: `${columns}ch` }}
          >
            {frame.lines.map((line) => {
              const runs =
                (line.source.state === 'after' ? after : previous)?.[line.source.row] ?? [];
              const style: CSSProperties = {
                transform: `translateY(${line.row * LINE_EM}em)`,
                opacity: line.opacity,
              };
              // Dimming is per stretch of text, not on the line: a mark is
              // lit inside a line that is otherwise dimmed.
              const groups = groupByStrength(splitRunsAtMarks(runs, line.marks));
              return (
                <div key={line.key} className="demo-code__line" style={style}>
                  <span
                    className="demo-code__number"
                    aria-hidden="true"
                    style={{ opacity: line.emphasis }}
                  >
                    {line.source.state === 'after' ? line.source.row + 1 : ''}
                  </span>
                  <span className="demo-code__text">
                    {groups.length === 0
                      ? ' '
                      : groups.map((group, g) => {
                          const strength = group[0].strength;
                          const opacity = line.emphasis + (1 - line.emphasis) * strength;
                          const text = group.map((run, i) => (
                            <span key={i} className={run.className || undefined}>
                              {run.text}
                            </span>
                          ));
                          return strength > 0 ? (
                            <span
                              key={g}
                              className="demo-code__mark"
                              style={{ opacity, '--mark': strength } as CSSProperties}
                            >
                              {text}
                            </span>
                          ) : (
                            <span key={g} style={{ opacity }}>
                              {text}
                            </span>
                          );
                        })}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
        {frame.output && (
          <div
            className="demo-code__output-wrap"
            style={{
              height: `${frame.output.reveal * (frame.output.rows * OUTPUT_LINE_EM + OUTPUT_CHROME_EM)}em`,
              opacity: frame.output.reveal,
            }}
          >
            <div className="demo-code__output">
              <div className="demo-code__output-label">Output</div>
              <div
                className="demo-code__output-text"
                style={{ height: `${frame.output.rows * OUTPUT_LINE_EM}em` }}
              >
                {frame.output.lines.map((line) => {
                  const fromAfter = line.source.state === 'after';
                  const runs = (fromAfter ? outputAfter : outputPrevious)[line.source.row] ?? [];
                  // Only this state's own lines can be new; a line on its
                  // way out belongs to the state being left.
                  const marks = (fromAfter && changed?.[line.source.row]) || [];
                  return (
                    <div
                      key={line.key}
                      className="demo-code__output-line"
                      style={{
                        transform: `translateY(${line.row * OUTPUT_LINE_EM}em)`,
                        opacity: line.opacity,
                      }}
                    >
                      {runs.length === 0
                        ? ' '
                        : groupByStrength(splitRunsAtMarks(runs, marks)).map((group, g) => {
                            const text = group.map((run, i) => (
                              <span key={i} className={run.className || undefined}>
                                {run.text}
                              </span>
                            ));
                            return group[0].strength > 0 ? (
                              <span key={g} className="demo-code__output-change">
                                {text}
                              </span>
                            ) : (
                              text
                            );
                          })}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
