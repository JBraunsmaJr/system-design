import { type ReactNode, useEffect, useEffectEvent } from 'react';
import { BaseModal } from '../../common/components/modal/BaseModal';

/** The open ones, the one on top last. */
const open: symbol[] = [];

/**
 * A dialog opened from another one: Escape closes this and not what is under
 * it, which listens for the same key.
 */
export function SecurityDialog({
  title,
  heading = title,
  width = 560,
  onClose,
  footer,
  children,
}: {
  title: string;
  /** What to draw for the title, where it is more than words. */
  heading?: ReactNode;
  width?: number;
  onClose: () => void;
  footer: ReactNode;
  children: ReactNode;
}) {
  const close = useEffectEvent(onClose);
  useEffect(() => {
    const me = Symbol();
    open.push(me);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || open.at(-1) !== me) return;
      event.stopImmediatePropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      open.splice(open.indexOf(me), 1);
      window.removeEventListener('keydown', onKey, true);
    };
  }, []);
  return (
    <BaseModal
      isOpen
      onClose={onClose}
      title={heading}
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
