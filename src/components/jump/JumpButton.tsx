import { Search } from 'lucide-react';
import { IS_MAC } from '../../common/utils/platform';

const SHORTCUT = IS_MAC ? '⌘K' : 'Ctrl+K';

/** Opens the "Jump to" dialog, and says which keys do. */
export function JumpButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      className="jump-button"
      onClick={onClick}
      title={`Jump to a ticket, component, page or document (${SHORTCUT})`}
      aria-label="Jump to"
    >
      <Search size={13} aria-hidden />
      <span className="jump-button__label">Jump to...</span>
      <kbd className="jump-button__keys">{SHORTCUT}</kbd>
    </button>
  );
}
