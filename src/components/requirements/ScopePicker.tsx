import { useCanEdit } from './canEditContext';
import { useMemo, useState } from 'react';
import { CircleSlash } from 'lucide-react';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import {
  computeDeprioritized,
  deprioritizedLabel,
  describeDeprioritized,
  MAX_SCOPE_NOTE,
  scopePatch,
} from '../../domain/requirements/scope';
import type { MenuOption } from './MenuPicker';
import { ValuePicker } from './ValuePicker';
import { useWorkflow } from './workflowContext';

/** The color deprioritized work is marked with wherever it shows. */
export const DEPRIORITIZED_COLOR = '#F2994A';

interface ScopePickerProps {
  doc: RequirementsDocument;
  item: RequirementItem;
  onChange: (patch: Partial<RequirementItem>) => void;
  /** Also offer a line for why it was set aside, while it is. */
  withNote?: boolean;
}

/**
 * Says whether a ticket or an epic is in scope (scope.ts): deprioritizes
 * it, with everything beneath it and everything that depends on it, or -
 * for one that is deprioritized only because of something it hangs off -
 * keeps it in scope anyway. The same menu every other value on an item uses.
 */
export function ScopePicker({ doc, item, onChange, withNote = false }: ScopePickerProps) {
  const workflow = useWorkflow();
  const canEdit = useCanEdit();
  // What it would be if it said nothing itself: what it follows.
  const followed = useMemo(() => {
    const without = {
      ...doc,
      items: doc.items.map((other) =>
        other.id === item.id ? { ...other, scope: undefined } : other,
      ),
    };
    return computeDeprioritized(without, workflow).get(item.id);
  }, [doc, item.id, workflow]);
  const titleOf = (id: string) => doc.items.find((other) => other.id === id)?.title;
  const [note, setNote] = useState(item.scopeNote ?? '');
  const [noteFor, setNoteFor] = useState(item.id);
  if (noteFor !== item.id) {
    setNoteFor(item.id);
    setNote(item.scopeNote ?? '');
  }

  const options: MenuOption[] = followed
    ? [
        {
          id: 'follow',
          label: deprioritizedLabel(followed),
          color: DEPRIORITIZED_COLOR,
          description: describeDeprioritized(followed, titleOf),
        },
        {
          id: 'kept',
          label: 'Keep in scope',
          description: `In scope anyway, and so is what depends on it or is beneath it`,
        },
        ...(item.scope === 'deprioritized'
          ? [{ id: 'deprioritized', label: 'Deprioritized', color: DEPRIORITIZED_COLOR }]
          : []),
      ]
    : [
        { id: 'in', label: 'In scope', description: 'Planned as usual' },
        {
          id: 'deprioritized',
          label: 'Deprioritized',
          color: DEPRIORITIZED_COLOR,
          description:
            'Set aside for now, with everything beneath it and everything that depends on it',
        },
      ];
  const value =
    item.scope === 'deprioritized'
      ? 'deprioritized'
      : item.scope === 'kept' && followed
        ? 'kept'
        : followed
          ? 'follow'
          : '';

  return (
    <>
      <ValuePicker
        label="Scope"
        value={value}
        options={options}
        placeholder="In scope"
        icon={<CircleSlash size={10} aria-hidden />}
        width={230}
        onChange={(id) =>
          onChange(
            scopePatch(
              id === 'deprioritized' ? 'deprioritized' : id === 'kept' ? 'kept' : undefined,
              // Choosing it again keeps the reason already given.
              item.scopeNote,
            ),
          )
        }
      />
      {withNote && item.scope === 'deprioritized' && (canEdit || note !== '') && (
        <input
          className="scope-note"
          readOnly={!canEdit}
          aria-label="Why it was deprioritized"
          placeholder="Why? (optional)"
          value={note}
          maxLength={MAX_SCOPE_NOTE}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => {
            if (note.trim() !== (item.scopeNote ?? '')) {
              onChange(scopePatch('deprioritized', note));
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
      )}
    </>
  );
}
