import { useCanEdit } from './canEditContext';
import { useFollowingDraft } from '../../common/hooks/useFollowingDraft';
import type { RequirementItem } from '../../domain/requirements/requirementsTypes';
import {
  BUSINESS_VALUE_CHOICES,
  businessValueOf,
  cleanBusinessValueNote,
  getObjectiveCommitmentMeta,
  MAX_BUSINESS_VALUE_NOTE,
  OBJECTIVE_COMMITMENTS,
  REALIZED_BUSINESS_VALUE_CHOICES,
  realizedBusinessValueOf,
} from '../../domain/requirements/objectives';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements';
import type { MenuOption } from './MenuPicker';
import { ValuePicker } from './ValuePicker';

interface ObjectiveFieldsProps {
  item: RequirementItem;
  programIncrements: readonly ProgramIncrement[];
  onUpdateItem: (id: string, patch: Partial<RequirementItem>) => void;
}

const NONE = '__none__';

const BUSINESS_VALUE_OPTIONS: MenuOption[] = [
  ...BUSINESS_VALUE_CHOICES.map((value) => ({ id: String(value), label: String(value) })),
  { id: NONE, label: 'Not set' },
];

const REALIZED_VALUE_OPTIONS: MenuOption[] = [
  ...REALIZED_BUSINESS_VALUE_CHOICES.map((value) => ({
    id: String(value),
    label: String(value),
    description: value === 0 ? 'Nothing of value was delivered' : undefined,
  })),
  { id: NONE, label: 'Not evaluated', description: 'The PI has not been scored yet' },
];

/**
 * What is set on a PI objective - its program increment, whether it is
 * committed or a stretch, the business value given at planning and the value
 * realized at the end - as the same row of labeled menus a requirement's
 * attributes use, each written the moment it changes. The note on why the
 * realized value is what it is is written when you leave the box.
 *
 * Nothing is locked by date: the realized value and its note are simply
 * empty until someone enters them. See objectives.ts.
 */
export function ObjectiveFields({ item, programIncrements, onUpdateItem }: ObjectiveFieldsProps) {
  const canEdit = useCanEdit();
  const [noteDraft, setNoteDraft] = useFollowingDraft(item.businessValueNote ?? '');
  const commitNote = () => {
    const note = cleanBusinessValueNote(noteDraft);
    setNoteDraft(note ?? '');
    if (note !== item.businessValueNote) onUpdateItem(item.id, { businessValueNote: note });
  };

  const piOptions: MenuOption[] = [
    ...programIncrements.map((pi) => ({ id: pi.id, label: pi.name || 'Unnamed PI' })),
    { id: NONE, label: 'No PI' },
  ];
  const planned = businessValueOf(item);
  const realized = realizedBusinessValueOf(item);

  return (
    <>
      <div className="requirement-attributes">
        <div className="requirement-attributes__field">
          <span title="The program increment this is an objective of. Program increments are created on the Plan tab.">
            Program increment
          </span>
          <ValuePicker
            labeled
            label="Program increment"
            value={item.objectivePiId ?? ''}
            options={piOptions}
            placeholder={programIncrements.length === 0 ? 'No PIs yet' : 'No PI'}
            width={220}
            onChange={(id) =>
              onUpdateItem(item.id, { objectivePiId: id === NONE ? undefined : id })
            }
          />
        </div>

        <div className="requirement-attributes__field">
          <span title="A committed objective counts toward the PI's planned value. A stretch objective counts only toward what was realized.">
            Commitment
          </span>
          <ValuePicker
            labeled
            label="Commitment"
            value={getObjectiveCommitmentMeta(item.objectiveCommitment).id}
            options={OBJECTIVE_COMMITMENTS}
            placeholder="Committed"
            width={150}
            onChange={(id) =>
              onUpdateItem(item.id, {
                objectiveCommitment: id as RequirementItem['objectiveCommitment'],
              })
            }
          />
        </div>

        <div className="requirement-attributes__field">
          <span title="Given by the business owners at PI planning, from 1 (lowest) to 10 (highest)">
            Business value
          </span>
          <ValuePicker
            labeled
            label="Business value"
            value={planned === undefined ? '' : String(planned)}
            options={BUSINESS_VALUE_OPTIONS}
            placeholder="Not set"
            width={110}
            onChange={(id) =>
              onUpdateItem(item.id, { businessValue: id === NONE ? undefined : Number(id) })
            }
          />
        </div>

        <div className="requirement-attributes__field">
          <span title="Scored at the end of the PI, from 0 (nothing delivered) to 10">
            Realized value
          </span>
          <ValuePicker
            labeled
            label="Realized value"
            value={realized === undefined ? '' : String(realized)}
            options={REALIZED_VALUE_OPTIONS}
            placeholder="Not evaluated"
            width={150}
            onChange={(id) =>
              onUpdateItem(item.id, {
                realizedBusinessValue: id === NONE ? undefined : Number(id),
              })
            }
          />
        </div>
      </div>
      {(canEdit || noteDraft !== '') && (
        <input
          type="text"
          className="requirement-detail__note"
          readOnly={!canEdit}
          value={noteDraft}
          maxLength={MAX_BUSINESS_VALUE_NOTE}
          placeholder="Why the realized value is what it is"
          aria-label={`Business value note for ${item.id}`}
          onChange={(e) => setNoteDraft(e.target.value)}
          onBlur={commitNote}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
      )}
    </>
  );
}
