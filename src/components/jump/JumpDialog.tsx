import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppWindow, Box, FileText, ListChecks, MonitorPlay, Search, Shield } from 'lucide-react';
import { findJumps, type JumpEntry, type JumpKind, MAX_JUMP_RESULTS } from '../../app/jumpTo';
import type { LinkableDocumentList } from '../../collab/sync/linkableDocuments';
import { BaseModal } from '../../common/components/modal/BaseModal';
import { documentEntries } from './jumpEntries';

const ICONS: Readonly<Record<JumpKind, ReactNode>> = {
  page: <AppWindow size={14} aria-hidden />,
  item: <ListChecks size={14} aria-hidden />,
  vulnerability: <Shield size={14} aria-hidden />,
  component: <Box size={14} aria-hidden />,
  demo: <MonitorPlay size={14} aria-hidden />,
  document: <FileText size={14} aria-hidden />,
};

export interface JumpDialogProps {
  /** What can be gone to here. Memoize it: the search runs again when it
   * changes. */
  entries: readonly JumpEntry[];
  /** The other documents, read when the dialog opens. Must be stable. */
  listDocuments: () => Promise<LinkableDocumentList>;
  /** Left out of the documents: it is the one already open. */
  currentDocId: string | null;
  onOpenDocument: (docId: string) => void;
  initialQuery?: string;
  /** Some entries have yet to arrive. */
  isLoading?: boolean;
  onClose: () => void;
}

/**
 * Ctrl+K: type an id or a few words, press Enter, and be there. Mounted
 * only while it is open, so nothing is gathered or searched otherwise.
 */
export function JumpDialog({
  entries,
  listDocuments,
  currentDocId,
  onOpenDocument,
  initialQuery = '',
  isLoading = false,
  onClose,
}: JumpDialogProps) {
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();

  // Where the keyboard was, to give it back when nothing is chosen.
  const [cameFrom] = useState(() => document.activeElement);
  const dismiss = useCallback(() => {
    onClose();
    if (cameFrom instanceof HTMLElement && cameFrom.isConnected) cameFrom.focus();
  }, [onClose, cameFrom]);

  const [listed, setListed] = useState<LinkableDocumentList | null>(null);
  useEffect(() => {
    let canceled = false;
    listDocuments().then(
      (list) => {
        if (!canceled) setListed(list);
      },
      () => {
        // The rest can still be gone to.
      },
    );
    return () => {
      canceled = true;
    };
  }, [listDocuments]);

  const all = useMemo(
    () => [
      ...entries,
      ...documentEntries(
        (listed?.documents ?? []).filter((d) => d.docId !== currentDocId),
        onOpenDocument,
      ),
    ],
    [entries, listed, currentDocId, onOpenDocument],
  );
  const found = useMemo(() => findJumps(all, query), [all, query]);
  // What is found can shrink beneath the highlight as a peer edits.
  const current = Math.min(active, found.length - 1);

  useEffect(() => {
    listRef.current?.children[current]?.scrollIntoView({ block: 'nearest' });
  }, [current, found]);

  const choose = (entry: JumpEntry | undefined) => {
    if (!entry) return;
    onClose();
    entry.go();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (found.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current + step + found.length) % found.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(found[current]);
    } else if (event.key === 'Tab') {
      // The box is the only stop: the arrows move through the list.
      event.preventDefault();
    }
  };

  const optionId = (index: number) => `${listId}-${index}`;
  return (
    <BaseModal
      isOpen
      onClose={dismiss}
      ariaLabel="Jump to"
      className="jump-dialog"
      width="min(640px, calc(100vw - 32px))"
      padding={0}
      style={{ alignSelf: 'flex-start', marginTop: '12vh', maxHeight: '70vh' }}
    >
      <div className="jump-dialog__search">
        <Search size={15} aria-hidden />
        <input
          autoFocus
          className="jump-dialog__input"
          role="combobox"
          aria-expanded={found.length > 0}
          aria-controls={listId}
          aria-activedescendant={found.length > 0 ? optionId(current) : undefined}
          aria-autocomplete="list"
          aria-label="Jump to"
          autoComplete="off"
          spellCheck={false}
          placeholder="An id or a few words: PLAT-12, checkout, CVE-2026-1234"
          value={query}
          onFocus={(event) => event.target.select()}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <ul
        ref={listRef}
        id={listId}
        className="jump-dialog__list"
        role="listbox"
        aria-label="Results"
      >
        {found.map((entry, index) => (
          <li
            key={entry.key}
            id={optionId(index)}
            role="option"
            aria-selected={index === current}
            className={`jump-dialog__option${index === current ? ' is-active' : ''}`}
            onMouseMove={() => setActive(index)}
            // Keeps the keyboard in the box.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(entry)}
          >
            <span className="jump-dialog__icon">{ICONS[entry.kind]}</span>
            {entry.code && <span className="jump-dialog__code">{entry.code}</span>}
            <span className="jump-dialog__title">{entry.title}</span>
            {entry.detail && <span className="jump-dialog__detail">{entry.detail}</span>}
          </li>
        ))}
      </ul>
      <p className="jump-dialog__note" role="status">
        {found.length === 0
          ? 'Nothing here matches.'
          : found.length === MAX_JUMP_RESULTS
            ? `The first ${MAX_JUMP_RESULTS}. Type more to narrow it.`
            : 'Arrow keys to choose, Enter to go, Esc to close.'}
        {isLoading && ' Vulnerabilities are still loading.'}
        {listed?.workspaceUnavailable &&
          ' The workspaces cannot be reached, so their documents are missing.'}
      </p>
    </BaseModal>
  );
}
