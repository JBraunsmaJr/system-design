import {
  type KeyboardEvent,
  type Ref,
  type UIEvent,
  useCallback,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  applyTextEdit,
  indentEdit,
  newlineEdit,
  outdentEdit,
  type TextEdit,
} from '../../../common/utils/codeEditing';
import {
  groupByStrength,
  highlightLines,
  splitRunsAtMarks,
} from '../../../common/utils/prismLines';
import { marksByLine } from '../../../domain/demos/codeMarks';

export interface CodeFieldHandle {
  /** The selection as it is now, in offsets into the text. */
  selection(): { start: number; end: number };
}

export interface CodeFieldProps {
  value: string;
  onChange: (value: string) => void;
  /** A Prism language id; anything unknown is drawn as plain text. */
  language: string;
  /** Names the field for assistive technology. */
  label: string;
  readOnly?: boolean;
  /** Emphasized stretches, drawn behind the text. Offsets into `value`. */
  marks?: readonly { from: number; to: number }[];
  /** Emphasized lines (1-based), drawn with a bar. */
  litLines?: ReadonlySet<number>;
  /** Fewest lines the field is tall when it first appears. */
  minLines?: number;
  onSelectionChange?: (start: number, end: number) => void;
  /** Ctrl/Cmd+E. */
  onEmphasize?: () => void;
  ref?: Ref<CodeFieldHandle>;
}

/** Line height of the field, in em. Matches .code-field in DemosView.css. */
const LINE_EM = 1.5;
const MAX_INITIAL_LINES = 20;

/**
 * A text area that behaves like a code editor: syntax colors, line numbers,
 * Tab and Shift+Tab indent, and Enter keeps the indentation.
 *
 * It is still a real text area - the colored text is a layer drawn behind
 * it, scrolled in step - so selection, the clipboard, undo, spell-check
 * settings and screen readers all work as they do in any other field.
 *
 * Tab would otherwise trap the keyboard in the field: Escape, then Tab,
 * moves on.
 */
export function CodeField({
  value,
  onChange,
  language,
  label,
  readOnly = false,
  marks,
  litLines,
  minLines = 6,
  onSelectionChange,
  onEmphasize,
  ref,
}: CodeFieldProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const layerRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  // Set by Escape: the next Tab leaves the field instead of indenting.
  const releaseTab = useRef(false);

  useImperativeHandle(
    ref,
    () => ({
      selection: () => ({
        start: inputRef.current?.selectionStart ?? 0,
        end: inputRef.current?.selectionEnd ?? 0,
      }),
    }),
    [],
  );

  const lines = useMemo(() => highlightLines(value, language), [value, language]);
  const lineMarks = useMemo(() => marksByLine(value, marks), [value, marks]);

  // Decided once, when the field appears: after that its height is the
  // author's (it can be dragged taller), not something that jumps as they type.
  const [initialHeight] = useState(
    () => `${Math.min(MAX_INITIAL_LINES, Math.max(minLines, lines.length + 1)) * LINE_EM + 1.2}em`,
  );

  const onScroll = useCallback((event: UIEvent<HTMLTextAreaElement>) => {
    const { scrollTop, scrollLeft } = event.currentTarget;
    if (layerRef.current)
      layerRef.current.style.transform = `translate(${-scrollLeft}px, ${-scrollTop}px)`;
    if (gutterRef.current) gutterRef.current.style.transform = `translateY(${-scrollTop}px)`;
  }, []);

  /** Makes an edit the way typing would, so the field's own undo covers it. */
  const apply = (edit: TextEdit) => {
    const input = inputRef.current;
    if (!input) return;
    input.setSelectionRange(edit.from, edit.to);
    const typed =
      typeof document.execCommand === 'function' &&
      (edit.insert === ''
        ? document.execCommand('delete')
        : document.execCommand('insertText', false, edit.insert));
    // Where that is not supported the text is replaced directly.
    if (!typed) onChange(applyTextEdit(input.value, edit));
    // After React has written the new text, when it was replaced directly.
    const select = () => input.setSelectionRange(edit.selectionStart, edit.selectionEnd);
    if (typed) select();
    else requestAnimationFrame(select);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    const input = event.currentTarget;
    const { selectionStart: start, selectionEnd: end } = input;
    const modifier = event.ctrlKey || event.metaKey;

    if (modifier && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'e') {
      if (onEmphasize) {
        event.preventDefault();
        onEmphasize();
      }
      return;
    }
    if (event.key === 'Escape') {
      releaseTab.current = true;
      return;
    }
    const release = releaseTab.current;
    if (event.key !== 'Shift') releaseTab.current = false;
    if (readOnly || modifier || event.altKey) return;

    if (event.key === 'Tab') {
      if (release) return;
      event.preventDefault();
      const edit = event.shiftKey
        ? outdentEdit(input.value, start, end)
        : indentEdit(input.value, start, end);
      if (edit) apply(edit);
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      apply(newlineEdit(input.value, start, end));
    }
  };

  return (
    <div className="code-field" style={{ height: initialHeight }}>
      <div className="code-field__gutter" aria-hidden="true">
        <div ref={gutterRef}>
          {lines.map((_, row) => (
            <div
              key={row}
              className={`code-field__number${litLines?.has(row + 1) ? ' is-lit' : ''}`}
            >
              {row + 1}
            </div>
          ))}
        </div>
      </div>
      <div className="code-field__body">
        <pre ref={layerRef} className="code-field__layer" aria-hidden="true">
          {lines.map((runs, row) => (
            <div key={row} className={`code-field__line${litLines?.has(row + 1) ? ' is-lit' : ''}`}>
              {groupByStrength(splitRunsAtMarks(runs, lineMarks[row] ?? [])).map((group, g) => {
                const text = group.map((run, i) => (
                  <span key={i} className={run.className || undefined}>
                    {run.text}
                  </span>
                ));
                return group[0].strength > 0 ? (
                  <span key={g} className="code-field__mark">
                    {text}
                  </span>
                ) : (
                  text
                );
              })}
            </div>
          ))}
        </pre>
        <textarea
          ref={inputRef}
          className="code-field__input demo-field__textarea--code"
          value={value}
          readOnly={readOnly}
          aria-label={label}
          aria-description="Tab indents. Press Escape, then Tab, to move to the next field."
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          wrap="off"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onScroll={onScroll}
          onBlur={() => {
            releaseTab.current = false;
          }}
          onSelect={(e) =>
            onSelectionChange?.(e.currentTarget.selectionStart, e.currentTarget.selectionEnd)
          }
        />
      </div>
    </div>
  );
}
