import { useEffect } from 'react';

/**
 * Ctrl+K (Command+K): opens the "Jump to" dialog, or closes it. Also while
 * typing in a field, since it types nothing there. Not over another dialog
 * or something being presented, which would be left behind on the way out.
 *
 * `onOpen` and `onClose` must be stable.
 */
export function useJumpShortcut({
  enabled,
  isOpen,
  onOpen,
  onClose,
}: {
  enabled: boolean;
  isOpen: boolean;
  onOpen: () => void;
  onClose: () => void;
}): void {
  useEffect(() => {
    if (!enabled) return;
    const handler = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'k') return;
      event.preventDefault(); // the browser's own search box
      if (isOpen) onClose();
      else if (!document.querySelector('[aria-modal="true"]')) onOpen();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [enabled, isOpen, onOpen, onClose]);
}
