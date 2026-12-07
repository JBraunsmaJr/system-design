import { useState } from 'react';
import { GitBranch, Lock, Trash2 } from 'lucide-react';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import { blockerSideOf } from '../../domain/requirements/requirementsRegistry';
import { BaseModal } from '../../common/components/modal/BaseModal';
import { Button } from '../../common/components/button/Button';
import { MenuPicker } from './MenuPicker';

const BLOCKER_SIDE_OPTIONS = [
  { id: 'from', label: 'A first' },
  { id: 'to', label: 'B first' },
];

interface ManageRelationshipTypesModalProps {
  doc: RequirementsDocument;
  onAddCustomType: (
    label: string,
    inverseLabel: string,
    color: string,
    isBlocking: boolean,
    blockerSide?: 'from' | 'to',
  ) => void;
  onDeleteCustomType: (typeId: string) => void;
  /** False when turning the type round would make a circular dependency. */
  onSetBlockerSide: (typeId: string, blockerSide: 'from' | 'to') => boolean;
  onClose: () => void;
}

const DEFAULT_CUSTOM_COLOR = '#22B8CF';

export function ManageRelationshipTypesModal({
  doc,
  onAddCustomType,
  onDeleteCustomType,
  onSetBlockerSide,
  onClose,
}: ManageRelationshipTypesModalProps) {
  const [label, setLabel] = useState('');
  const [inverseLabel, setInverseLabel] = useState('');
  const [color, setColor] = useState(DEFAULT_CUSTOM_COLOR);
  const [isBlocking, setIsBlocking] = useState(false);
  // Which end has to be finished first: "from" for a type that reads like
  // "A blocks B", "to" for one that reads like "A depends on B".
  const [blockerSide, setBlockerSide] = useState<'from' | 'to'>('from');
  const [error, setError] = useState<string | null>(null);

  const onSubmit = () => {
    const trimmedLabel = label.trim();
    // A relationship type without an inverse typed in is treated as
    // symmetric (like the built-in "Relates to") rather than requiring
    // the user to retype the same word twice for the common case.
    const trimmedInverse = inverseLabel.trim() || trimmedLabel;
    if (!trimmedLabel) {
      setError('A label is required.');
      return;
    }
    onAddCustomType(
      trimmedLabel,
      trimmedInverse,
      color,
      isBlocking,
      isBlocking ? blockerSide : undefined,
    );
    setLabel('');
    setInverseLabel('');
    setIsBlocking(false);
    setBlockerSide('from');
    setError(null);
  };

  return (
    <BaseModal
      isOpen={true}
      onClose={onClose}
      title="Manage relationship types"
      className="manage-types-modal"
    >
      <div className="manage-types-modal__list">
        {doc.relationshipTypes.map((type) => (
          <div key={type.id} className="manage-types-modal__row">
            <span className="manage-types-modal__swatch" style={{ background: type.color }} />
            <span className="manage-types-modal__label">{type.label}</span>
            <span className="manage-types-modal__prefix">
              {type.inverseLabel !== type.label ? type.inverseLabel : '(symmetric)'}
            </span>
            {type.isBlocking && (
              <GitBranch
                size={12}
                className="manage-types-modal__workable"
                aria-label="Represents a blocking dependency"
              />
            )}
            {type.isBlocking && !type.isBuiltIn && (
              <MenuPicker
                label={`For "A ${type.label} B", which item has to be finished first`}
                value={blockerSideOf(type)}
                options={BLOCKER_SIDE_OPTIONS}
                placeholder="A first"
                width={120}
                title={`For "A ${type.label} B": which of the two has to be finished first. Changing it changes every relationship of this type.`}
                onChange={(side) => {
                  const done = onSetBlockerSide(type.id, side as 'from' | 'to');
                  setError(
                    done
                      ? null
                      : `"${type.label}" cannot be turned round: with the relationships already in this document it would make a circular dependency.`,
                  );
                }}
              />
            )}
            {type.isBuiltIn ? (
              <Lock size={12} className="manage-types-modal__lock" aria-label="Built-in type" />
            ) : (
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                className="manage-types-modal__delete"
                onClick={() => onDeleteCustomType(type.id)}
                aria-label={`Delete ${type.label} relationship type`}
                title="Delete this type (and any relationships using it)"
                icon={<Trash2 size={12} />}
              />
            )}
          </div>
        ))}
      </div>

      <div className="manage-types-modal__form">
        <input
          placeholder="Label, e.g. Depends on"
          value={label}
          onChange={(e) => {
            setLabel(e.target.value);
            setError(null);
          }}
        />
        <input
          placeholder="Inverse (optional), e.g. Is a dependency of"
          value={inverseLabel}
          onChange={(e) => {
            setInverseLabel(e.target.value);
            setError(null);
          }}
        />
        <input
          type="color"
          value={color}
          onChange={(e) => setColor(e.target.value)}
          aria-label="Type color"
        />
        <label
          className="manage-types-modal__workable-toggle"
          title="Treated as an ordering constraint - checked for circular dependencies"
        >
          <input
            type="checkbox"
            checked={isBlocking}
            onChange={(e) => setIsBlocking(e.target.checked)}
          />
          Blocking
        </label>
        {isBlocking && (
          <select
            className="manage-types-modal__blocker-side"
            value={blockerSide}
            onChange={(e) => setBlockerSide(e.target.value as 'from' | 'to')}
            aria-label="Which item has to be finished first"
            title={`For "A ${label.trim() || 'label'} B": which of the two has to be finished first`}
          >
            <option value="from">A comes first (like "Blocks")</option>
            <option value="to">B comes first (like "Depends on")</option>
          </select>
        )}
        <Button variant="primary" size="sm" onClick={onSubmit}>
          Add type
        </Button>
      </div>
      {error && <p className="manage-types-modal__error">{error}</p>}
    </BaseModal>
  );
}
