import { type ReactNode, useEffect, useEffectEvent } from 'react';
import { BaseModal } from '../../common/components/modal/BaseModal';

/**
 * A dialog opened from another one: Escape closes this and not what is under
 * it, which listens for the same key.
 */
export function SecurityDialog({
  title,
  width = 560,
  onClose,
  footer,
  children,
}: {
  title: string;
  width?: number;
  onClose: () => void;
  footer: ReactNode;
  children: ReactNode;
}) {
  const close = useEffectEvent(onClose);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopImmediatePropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  return (
    <BaseModal
      isOpen
      onClose={onClose}
      title={title}
      ariaLabel={title}
      className="security-dialog"
      width={width}
      maxWidth="calc(100vw - 32px)"
      closeOnEscape={false}
      footer={footer}
    >
      {children}
    </BaseModal>
  );
}
