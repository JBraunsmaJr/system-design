import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, FolderOpen, LogIn, LogOut } from 'lucide-react';
import { useOutsideClick } from '../../common/hooks/useOutsideClick';
import { usePositionedDropdown } from '../../common/hooks/usePositionedDropdown';
import { initials } from '../../common/utils/string';

interface AccountMenuProps {
  /**
   * Set when this editor has a store that people can sign in to and nobody
   * is signed in. Without a store, or with one that offers no way to sign
   * in, there is nothing to offer and this is left out.
   */
  onSignIn?: () => void;
  /** The person signed in, or null. */
  signedInAs: string | null;
  /** The workspace the open document is in, to say where it is kept. */
  workspaceName?: string | null;
  /** Opens the workspaces and their documents. */
  onOpenDocuments: () => void;
  onSignOut: () => void;
}

const DROPDOWN_WIDTH = 230;

/**
 * Signing in, where people look for it: in the toolbar, by name.
 *
 * It used to be reached only through File > Documents or the "saved in this
 * browser" indicator, neither of which says "sign in". Signed out, this is
 * a button that says so. Signed in, it is the person's name, with the way to
 * their workspaces and the way out under it.
 *
 * It renders nothing at all unless signing in is possible: an editor with no
 * store, or a store with no identity provider, has no account to show.
 */
export function AccountMenu({
  onSignIn,
  signedInAs,
  workspaceName,
  onOpenDocuments,
  onSignOut,
}: AccountMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const { position } = usePositionedDropdown({ triggerRef, dropdownRef, isOpen });
  const close = () => setIsOpen(false);
  useOutsideClick({ refs: [triggerRef, dropdownRef], isOpen, onClose: close });

  if (signedInAs === null) {
    if (!onSignIn) return null;
    return (
      <button
        type="button"
        className="account-menu__sign-in"
        onClick={onSignIn}
        title="Sign in to open your organization's workspaces and keep documents there"
      >
        <LogIn size={14} />
        <span>Sign in</span>
      </button>
    );
  }

  return (
    <div className="account-menu">
      <button
        ref={triggerRef}
        type="button"
        className="account-menu__trigger"
        onClick={() => setIsOpen((open) => !open)}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        title={`Signed in as ${signedInAs}`}
      >
        <span className="account-menu__avatar" aria-hidden="true">
          {initials(signedInAs)}
        </span>
        <span className="toolbar__label account-menu__name">{signedInAs}</span>
        <ChevronDown size={12} />
      </button>
      {isOpen &&
        position &&
        createPortal(
          <div
            ref={dropdownRef}
            className="export-menu__dropdown account-menu__dropdown"
            role="menu"
            style={{
              position: 'fixed',
              top: position.top,
              left: position.left,
              minWidth: DROPDOWN_WIDTH,
            }}
          >
            <div className="account-menu__who">
              <span>Signed in as</span>
              <strong>{signedInAs}</strong>
              <span className="account-menu__where">
                {workspaceName
                  ? `This document is in the workspace ${workspaceName}.`
                  : 'This document is kept in this browser only.'}
              </span>
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onOpenDocuments();
                close();
              }}
            >
              <FolderOpen size={13} />
              Workspaces and documents...
            </button>
            <button
              type="button"
              role="menuitem"
              className="account-menu__sign-out"
              onClick={() => {
                onSignOut();
                close();
              }}
            >
              <LogOut size={13} />
              Sign out
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
}
