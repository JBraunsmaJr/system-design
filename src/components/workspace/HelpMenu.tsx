import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, CircleHelp } from 'lucide-react';
import { faGithub } from '@fortawesome/free-brands-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useOutsideClick } from '../../common/hooks/useOutsideClick';
import { usePositionedDropdown } from '../../common/hooks/usePositionedDropdown';
import { getDocsUrl } from '../../domain/network/docsLocation';

const SOURCE_URL = 'https://github.com/jbraunsmajr/system-design';
const DROPDOWN_WIDTH = 190;

/**
 * Help: the documentation and the source, behind one toolbar button.
 *
 * Both open in a new tab, so reading them never takes anyone away from what
 * they were doing. The documentation is this deployment's own copy, which
 * the image serves beside the editor.
 */
export function HelpMenu() {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const { position } = usePositionedDropdown({ triggerRef, dropdownRef, isOpen });
  const close = () => setIsOpen(false);
  useOutsideClick({ refs: [triggerRef, dropdownRef], isOpen, onClose: close });

  return (
    <div className="export-menu">
      <button
        ref={triggerRef}
        type="button"
        className="toolbar__icon-button"
        title="Help"
        aria-label="Help"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((open) => !open)}
      >
        <CircleHelp size={14} />
      </button>
      {isOpen &&
        position &&
        createPortal(
          <div
            ref={dropdownRef}
            className="export-menu__dropdown help-menu__dropdown"
            role="menu"
            style={{
              position: 'fixed',
              top: position.top,
              left: position.left,
              minWidth: DROPDOWN_WIDTH,
            }}
          >
            <a role="menuitem" href={getDocsUrl()} target="_blank" rel="noopener" onClick={close}>
              <BookOpen size={13} />
              Documentation
            </a>
            <a role="menuitem" href={SOURCE_URL} target="_blank" rel="noopener" onClick={close}>
              <FontAwesomeIcon icon={faGithub} style={{ width: 13, height: 13 }} />
              View source on GitHub
            </a>
          </div>,
          document.body,
        )}
    </div>
  );
}
