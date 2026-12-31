import { useCanEdit } from './canEditContext';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { resolveStatus } from '../../domain/requirements/workflow';
import type { RequirementStatus } from '../../domain/requirements/requirementsTypes';
import { useOutsideClick } from '../../common/hooks/useOutsideClick';
import { usePositionedDropdown } from '../../common/hooks/usePositionedDropdown';
import { StatusIcon } from './StatusIcon';
import { useWorkflow } from './workflowContext';

interface StatusPickerProps {
  status: RequirementStatus | undefined;
  onChange: (status: RequirementStatus) => void;
}

const DROPDOWN_WIDTH = 170;

/**
 * Same portal + flip-positioning approach as every other picker in this
 * app (see CategoryPicker for the full reasoning). The statuses offered are
 * the team's own, in the team's order (workflow.ts); the icon says which
 * category each is in, so "Testing" and "In review" look alike and "Done"
 * looks finished whatever a team calls it. An item with no status, or one
 * the team no longer has, shows and behaves as resolveStatus says.
 */
export function StatusPicker({ status, onChange }: StatusPickerProps) {
  const workflow = useWorkflow();
  const canEdit = useCanEdit();
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const meta = resolveStatus(workflow, status);

  const { position: dropdownPos } = usePositionedDropdown({
    triggerRef,
    dropdownRef,
    isOpen,
  });

  useOutsideClick({
    refs: [triggerRef, dropdownRef],
    isOpen,
    onClose: () => setIsOpen(false),
  });

  return (
    <div className="status-picker" onClick={(e) => e.stopPropagation()}>
      <button
        ref={triggerRef}
        type="button"
        className={`status-picker__trigger${canEdit ? '' : ' is-read-only'}`}
        disabled={!canEdit}
        style={{ color: meta.color, borderColor: `${meta.color}66` }}
        onClick={() => setIsOpen((prev) => !prev)}
        title={`Status: ${meta.label}`}
      >
        <StatusIcon category={meta.category} size={11} />
        <span>{meta.label}</span>
        {canEdit && <ChevronDown size={10} className="status-picker__chevron" />}
      </button>

      {isOpen &&
        dropdownPos &&
        createPortal(
          <div
            ref={dropdownRef}
            className="status-picker__dropdown"
            style={{
              position: 'fixed',
              top: dropdownPos.top,
              left: dropdownPos.left,
              width: DROPDOWN_WIDTH,
            }}
          >
            {workflow.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`status-picker__option${s.id === meta.id ? ' is-selected' : ''}`}
                style={{ color: s.color }}
                onClick={() => {
                  onChange(s.id);
                  setIsOpen(false);
                }}
              >
                <StatusIcon category={s.category} size={13} />
                {s.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
