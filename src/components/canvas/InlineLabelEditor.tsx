import { type CSSProperties, useEffect, useRef, useState } from 'react';

interface InlineLabelEditorProps {
  /** What the field starts with. */
  value: string;
  /** Shown while the field is empty - e.g. the label an edge falls back to. */
  placeholder?: string;
  className?: string;
  style?: CSSProperties;
  ariaLabel: string;
  /** Called once, with the text as typed, when the edit is kept (Enter, or
   * focus moving elsewhere). Not called when nothing changed. */
  onCommit: (value: string) => void;
  /** Called once when editing ends, kept or not. */
  onDone: () => void;
}

/**
 * A one-line text field drawn in place of a label on the canvas: renaming a
 * node or an edge where it sits, without the Inspector.
 *
 * The text is held here until the edit is kept, so a rename is one write and
 * one undo step rather than one per keystroke, and Escape leaves the label
 * exactly as it was.
 *
 * `nodrag nopan nowheel` keep React Flow from treating a press or a drag
 * inside the field (placing the caret, selecting text) as a move of the node
 * or a pan of the canvas.
 */
export function InlineLabelEditor({
  value,
  placeholder,
  className,
  style,
  ariaLabel,
  onCommit,
  onDone,
}: InlineLabelEditorProps) {
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);
  // Enter and Escape both end in a blur; only the first ending counts.
  const finished = useRef(false);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);

  const finish = (keep: boolean) => {
    if (finished.current) return;
    finished.current = true;
    if (keep && draft !== value) onCommit(draft);
    onDone();
  };

  return (
    <input
      ref={inputRef}
      className={`inline-label-editor nodrag nopan nowheel${className ? ` ${className}` : ''}`}
      style={style}
      value={draft}
      placeholder={placeholder}
      aria-label={ariaLabel}
      // Wide enough for what's typed (or the hint, while empty), without a
      // measuring pass - and no wider, so a node barely changes size.
      size={Math.max(4, Math.min(40, (draft || placeholder || '').length + 1))}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        // Canvas shortcuts (delete, copy, group...) are not for this field.
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          finish(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finish(false);
        }
      }}
      // A double-click here selects a word; it must not open the sub-diagram.
      onDoubleClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    />
  );
}
