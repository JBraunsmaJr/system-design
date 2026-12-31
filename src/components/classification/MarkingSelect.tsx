import { useState } from 'react';
import {
  COMMON_MARKINGS,
  MAX_MARKING_LENGTH,
  normalizeMarking,
} from '../../domain/classification/marking';

const INHERIT = 'inherit';
const NONE = 'none';
const CUSTOM = 'custom';

/**
 * Chooses a classification marking: a common one, one typed in, or none.
 * `inherited`, when given, is the first choice: what applies when nothing is
 * chosen here, by name. It is chosen as undefined; none is empty text.
 */
export function MarkingSelect({
  value,
  inherited,
  disabled,
  className,
  onChange,
}: {
  value: string | undefined;
  inherited?: string;
  disabled: boolean;
  /** For both controls, where they are to look like the ones around them. */
  className?: string;
  onChange: (marking: string | undefined) => void;
}) {
  const isOwn = value !== undefined && value !== '' && !COMMON_MARKINGS.includes(value);
  // What is typed, spaces and all: what is kept has none at its ends. Null
  // unless one is being written.
  const [draft, setDraft] = useState<string | null>(null);
  const isCustom = isOwn || draft !== null;
  return (
    <>
      <select
        aria-label="Classification"
        className={className}
        value={isCustom ? CUSTOM : value === undefined ? INHERIT : value || NONE}
        disabled={disabled}
        onChange={(event) => {
          const choice = event.target.value;
          setDraft(choice === CUSTOM ? '' : null);
          // Nothing changes until something is typed.
          if (choice === CUSTOM) return;
          onChange(choice === INHERIT ? undefined : choice === NONE ? '' : choice);
        }}
      >
        {inherited !== undefined && <option value={INHERIT}>{inherited}</option>}
        <option value={NONE}>No marking</option>
        {COMMON_MARKINGS.map((marking) => (
          <option key={marking} value={marking}>
            {marking}
          </option>
        ))}
        <option value={CUSTOM}>Something else…</option>
      </select>
      {isCustom && (
        <input
          type="text"
          aria-label="Marking"
          className={className}
          placeholder="CUI//SP-PRVCY"
          maxLength={MAX_MARKING_LENGTH}
          value={(draft ?? value ?? '').toUpperCase()}
          readOnly={disabled}
          onChange={(event) => {
            setDraft(event.target.value);
            const marking = normalizeMarking(event.target.value);
            // Emptied on the way to another: not a choice of no marking.
            if (marking) onChange(marking);
          }}
          onBlur={() => setDraft(null)}
        />
      )}
    </>
  );
}
