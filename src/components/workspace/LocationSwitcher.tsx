/**
 * Where the open document is kept, and the way to every other document:
 * the first part of the toolbar's breadcrumb, "Workspace / Document title".
 *
 * Its menu lists this browser and the signed-in person's workspaces; choosing
 * one shows the documents in it, in place. From there: open one, start a new
 * one, create a workspace, put a copy of the open document in a workspace,
 * and reach the windows where things are looked after (workspace settings,
 * storage and local documents, store administration).
 *
 * The menu's contents exist only while it is open, so nothing is asked of
 * the store until then.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudOff,
  FilePlus2,
  FileText,
  FolderPlus,
  HardDrive,
  ExternalLink,
  KanbanSquare,
  Loader2,
  LogIn,
  Settings2,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { StoreClientError } from '../../collab/access/storeErrors';
import { workspacePlanUrl } from '../../plan/planPage';
import { Button } from '../../common/components/button/Button';
import { useOutsideClick } from '../../common/hooks/useOutsideClick';
import { usePositionedDropdown } from '../../common/hooks/usePositionedDropdown';
import type { DocumentLibrary } from '../../collab/sync/documentLibrary';
import {
  createTrustedStoreClient,
  type TrustedStoreClient,
  type TrustedWorkspace,
} from '../../collab/trusted/trustedStoreClient';
import {
  addDocumentCopy,
  canEditWorkspace,
  formatWhen,
  messageOf,
  useTrustedWorkspaces,
} from './useTrustedWorkspaces';

export interface LocationSwitcherProps {
  /** The workspace the open document is in, or null when it is only in
   * this browser. */
  workspaceName: string | null;
  /** The store, where there is one that serves workspaces. */
  storeUrl: string | null;
  library: DocumentLibrary;
  currentDocId: string;
  currentTitle: string;
  /** The open document's whole CRDT state, to copy into a workspace. */
  getDocumentState: () => Uint8Array;
  /** In a session, opening another document would end it for everyone. */
  isInSession: boolean;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenDocument: (docId: string) => void;
  onNewDocument: () => void;
  /** Sends the browser to sign in. Absent when the store offers no way to,
   * or someone already is. */
  onSignIn?: () => void;
  onOpenStorage: () => void;
  onOpenWorkspaceSettings: (workspaceId: string) => void;
  onOpenAdministration: () => void;
  /** Injected for tests. */
  client?: TrustedStoreClient;
}

const MENU_WIDTH = 300;
const SESSION_REASON =
  'Disabled during a collaborative session - opening another document would end it';

export function LocationSwitcher(props: LocationSwitcherProps) {
  const { workspaceName, isOpen, onOpenChange } = props;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const { position } = usePositionedDropdown({ triggerRef, dropdownRef, isOpen });
  const close = () => onOpenChange(false);
  useOutsideClick({ refs: [triggerRef, dropdownRef], isOpen, onClose: close });

  const where = workspaceName ?? 'This browser';
  return (
    <div className="location-switcher">
      <button
        ref={triggerRef}
        type="button"
        className="location-switcher__trigger"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        title={
          workspaceName
            ? `This document is in the workspace ${workspaceName}. Open another document or workspace.`
            : 'This document is kept in this browser. Open another document or workspace.'
        }
        onClick={() => onOpenChange(!isOpen)}
      >
        {workspaceName ? <Cloud size={14} /> : <HardDrive size={14} />}
        <span className="location-switcher__name">{where}</span>
        <ChevronDown size={12} />
      </button>
      {isOpen &&
        position &&
        createPortal(
          <div
            ref={dropdownRef}
            className="export-menu__dropdown location-menu"
            role="menu"
            style={{
              position: 'fixed',
              top: position.top,
              left: position.left,
              width: MENU_WIDTH,
            }}
          >
            <LocationMenu {...props} close={close} />
          </div>,
          document.body,
        )}
    </div>
  );
}

type View =
  | { kind: 'root' }
  | { kind: 'local' }
  | { kind: 'workspace'; workspaceId: string }
  | { kind: 'new-workspace' };

interface ListedDocument {
  docId: string;
  title: string;
  updatedAt: string;
}

/** Whether each store keeps official work items: asked once a session. */
const planSupport = new WeakMap<object, Promise<boolean>>();

function LocationMenu({
  storeUrl,
  library,
  currentDocId,
  currentTitle,
  getDocumentState,
  isInSession,
  onOpenDocument,
  onNewDocument,
  onSignIn,
  onOpenStorage,
  onOpenWorkspaceSettings,
  onOpenAdministration,
  client: injectedClient,
  close,
}: LocationSwitcherProps & { close: () => void }) {
  const client = useMemo(
    () => injectedClient ?? (storeUrl ? createTrustedStoreClient({ baseUrl: storeUrl }) : null),
    [injectedClient, storeUrl],
  );
  const { phase, me, workspaces, currentIn, error, setError, load } = useTrustedWorkspaces(
    client,
    currentDocId,
  );
  const [view, setView] = useState<View>({ kind: 'root' });
  const [documents, setDocuments] = useState<ListedDocument[] | null>(null);
  const [query, setQuery] = useState('');
  const [newName, setNewName] = useState('');
  const [newKey, setNewKey] = useState('');

  // The workspace plan is offered only by a store that keeps official work
  // items; one from before them answers 404, and the button is left out.
  const planWorkspaceId = view.kind === 'workspace' ? view.workspaceId : null;
  const [planOffered, setPlanOffered] = useState(false);
  useEffect(() => {
    if (!client || !planWorkspaceId) return;
    let canceled = false;
    const known = planSupport.get(client);
    const asked =
      known ??
      client
        .workItems(planWorkspaceId, { since: Number.MAX_SAFE_INTEGER })
        .then(() => true)
        .catch((cause) => !(cause instanceof StoreClientError && cause.status === 404));
    planSupport.set(client, asked);
    void asked.then((supported) => {
      if (!canceled) setPlanOffered(supported);
    });
    return () => {
      canceled = true;
    };
  }, [client, planWorkspaceId]);
  const [busy, setBusy] = useState(false);

  const workspace =
    view.kind === 'workspace'
      ? (workspaces.find((w) => w.workspaceId === view.workspaceId) ?? null)
      : null;

  const show = (next: View) => {
    setDocuments(null);
    setQuery('');
    setError(null);
    setView(next);
  };

  // The documents of whichever place is being looked at.
  const listedId = view.kind === 'workspace' ? view.workspaceId : view.kind;
  useEffect(() => {
    if (view.kind !== 'local' && view.kind !== 'workspace') return;
    let canceled = false;
    void (async () => {
      try {
        let listed: ListedDocument[];
        if (view.kind === 'local') {
          const result = await library.list();
          if (!result.ok) throw new Error(result.message);
          listed = result.value;
        } else {
          listed = client ? await client.listDocuments(view.workspaceId) : [];
        }
        if (!canceled) setDocuments(listed);
      } catch (cause) {
        if (canceled) return;
        setDocuments([]);
        setError(messageOf(cause));
      }
    })();
    return () => {
      canceled = true;
    };
    // `listedId` stands for `view`, which is a new object on every change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listedId, library, client]);

  /** Runs one change, and shows what went wrong if it fails. */
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  const open = (docId: string) => {
    onOpenDocument(docId);
    close();
  };

  const createWorkspace = () =>
    act(async () => {
      if (!client) return;
      const created = await client.createWorkspace(newName);
      const key = newKey.trim();
      setNewName('');
      setNewKey('');
      await load();
      show({ kind: 'workspace', workspaceId: created.workspaceId });
      // The KEY of the workspace's work item ids (ENG-412). The workspace
      // is made whether or not the key can be: an owner can choose one
      // later, when a plan is first promoted.
      if (key) {
        try {
          await client.setItemKey(created.workspaceId, key);
        } catch (cause) {
          setError(
            `The workspace was created, but its item key was not set: ${messageOf(cause)} An owner can choose one when a plan is first promoted.`,
          );
        }
      }
    });

  const addCurrent = (target: TrustedWorkspace) =>
    act(async () => {
      if (!client) return;
      // The tab moves to the workspace copy; the original stays here.
      open(await addDocumentCopy(client, target.workspaceId, currentTitle, getDocumentState()));
    });

  const item = (
    icon: ReactNode,
    label: ReactNode,
    onClick: () => void,
    options: { trailing?: ReactNode; disabled?: boolean; title?: string; className?: string } = {},
  ) => (
    <button
      type="button"
      role="menuitem"
      className={options.className}
      disabled={options.disabled}
      title={options.title}
      onClick={onClick}
    >
      {icon}
      <span className="location-menu__label">{label}</span>
      {options.trailing}
    </button>
  );

  const problem = error && (
    <p className="location-menu__note location-menu__note--error" role="alert">
      {error}
    </p>
  );

  if (view.kind === 'new-workspace') {
    return (
      <div className="location-menu__view" data-view="new-workspace">
        {item(<ChevronLeft size={14} />, 'New workspace', () => show({ kind: 'root' }), {
          className: 'location-menu__back',
        })}
        <form
          className="location-menu__form"
          onSubmit={(e) => {
            e.preventDefault();
            void createWorkspace();
          }}
        >
          <input
            id="trusted-workspace-name"
            className="location-menu__input"
            aria-label="Workspace name"
            placeholder="Workspace name"
            value={newName}
            maxLength={120}
            autoFocus
            onChange={(e) => setNewName(e.target.value)}
          />
          <input
            id="trusted-workspace-key"
            className="location-menu__input location-menu__input--key"
            aria-label="Item key (optional)"
            title="The prefix of this workspace's work item ids, like ENG in ENG-412. 2 to 10 letters and digits. It can be chosen later."
            placeholder="Key, e.g. ENG"
            value={newKey}
            maxLength={10}
            onChange={(e) => setNewKey(e.target.value.toUpperCase())}
          />
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={
              busy ||
              newName.trim() === '' ||
              (newKey.trim() !== '' && !/^[A-Za-z][A-Za-z0-9]{1,9}$/.test(newKey.trim()))
            }
          >
            Create
          </Button>
        </form>
        {problem}
      </div>
    );
  }

  if (view.kind === 'local' || view.kind === 'workspace') {
    const name = view.kind === 'local' ? 'This browser' : (workspace?.name ?? 'Workspace');
    const needle = query.trim().toLowerCase();
    const matches = (documents ?? []).filter((d) => d.title.toLowerCase().includes(needle));
    return (
      <div className="location-menu__view" data-view={view.kind}>
        <div className="location-menu__title-row">
          {item(<ChevronLeft size={14} />, name, () => show({ kind: 'root' }), {
            className: 'location-menu__back',
            title: 'Back to all workspaces',
          })}
          {view.kind === 'workspace' && (
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              className="location-menu__settings"
              aria-label={`Settings for ${name}`}
              title="Members, deleted documents and other settings for this workspace"
              icon={<Settings2 size={14} />}
              onClick={() => {
                onOpenWorkspaceSettings(view.workspaceId);
                close();
              }}
            />
          )}
        </div>
        {view.kind === 'workspace' &&
          planOffered &&
          item(
            <KanbanSquare size={14} />,
            <>
              <span className="location-menu__document-title">Workspace plan</span>
              <span className="location-menu__meta">Official work items across every document</span>
            </>,
            () => {
              // Its own tab: the open document stays where it is.
              globalThis.open(workspacePlanUrl(view.workspaceId), '_blank', 'noopener');
              close();
            },
            {
              className: 'location-menu__document location-menu__plan',
              title: `Open the plan of ${name} in a new tab`,
              trailing: <ExternalLink size={14} />,
            },
          )}
        {view.kind === 'workspace' && planOffered && <div className="location-menu__divider" />}
        {workspace?.archivedAt && (
          <p className="location-menu__note">
            Archived: its members cannot see it, and nothing in it can be changed.
          </p>
        )}
        <input
          className="location-menu__input"
          aria-label={`Search documents in ${name}`}
          placeholder="Search documents..."
          value={query}
          autoFocus
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="location-menu__list">
          {documents === null ? (
            <p className="location-menu__note">Loading documents...</p>
          ) : matches.length === 0 ? (
            <p className="location-menu__note">
              {documents.length === 0 ? 'No documents here yet.' : 'No matching documents.'}
            </p>
          ) : (
            matches.map((document) => {
              const isCurrent = document.docId === currentDocId;
              return item(
                <FileText size={14} />,
                <>
                  <span className="location-menu__document-title">{document.title}</span>
                  <span className="location-menu__meta">
                    {isCurrent ? 'Open now' : `Edited ${formatWhen(document.updatedAt)}`}
                  </span>
                </>,
                () => open(document.docId),
                {
                  className: `location-menu__document${isCurrent ? ' is-current' : ''}`,
                  disabled: isCurrent || isInSession,
                  title: isCurrent ? undefined : isInSession ? SESSION_REASON : document.title,
                  trailing: isCurrent ? <Check size={14} /> : undefined,
                },
              );
            })
          )}
        </div>
        {problem}
        {view.kind === 'workspace' &&
          workspace &&
          currentIn === null &&
          canEditWorkspace(workspace) && <div className="location-menu__divider" />}
        {view.kind === 'workspace' &&
          workspace &&
          currentIn === null &&
          canEditWorkspace(workspace) &&
          item(
            <Upload size={14} />,
            'Add a copy of this document here',
            () => void addCurrent(workspace),
            {
              className: 'trusted-workspace__add',
              disabled: busy || isInSession,
              title: isInSession
                ? SESSION_REASON
                : 'Puts a copy of the open document in this workspace and opens that copy. The original stays in this browser.',
            },
          )}
        {view.kind === 'local' && <div className="location-menu__divider" />}
        {view.kind === 'local' &&
          item(
            <Settings2 size={14} />,
            'Manage local documents...',
            () => {
              onOpenStorage();
              close();
            },
            { title: 'Rename, duplicate and remove the documents stored in this browser' },
          )}
      </div>
    );
  }

  return (
    <div className="location-menu__view" data-view="root" data-phase={phase}>
      <div className="location-menu__heading">
        Open a document from
        {(phase === 'loading' || busy) && <Loader2 size={12} className="workspace-panel__busy" />}
      </div>
      {item(<HardDrive size={14} />, 'This browser', () => show({ kind: 'local' }), {
        className: 'location-menu__place',
        trailing: (
          <>
            {client && phase === 'ready' && currentIn === null && <Check size={14} />}
            <ChevronRight size={14} />
          </>
        ),
      })}
      {workspaces.map((w) =>
        item(
          <Cloud size={14} />,
          <>
            {w.name}
            {w.archivedAt ? ' (archived)' : ''}
          </>,
          () => show({ kind: 'workspace', workspaceId: w.workspaceId }),
          {
            className: 'location-menu__place location-menu__workspace',
            trailing: (
              <>
                {currentIn?.workspaceId === w.workspaceId && <Check size={14} />}
                <ChevronRight size={14} />
              </>
            ),
          },
        ),
      )}

      {phase === 'offline' && (
        <p className="location-menu__note">
          <CloudOff size={12} /> The store is unreachable. Your work is saved in this browser.{' '}
          <Button
            variant="secondary"
            size="sm"
            className="trusted-workspace__retry"
            onClick={() => void load()}
          >
            Try again
          </Button>
        </p>
      )}
      {phase === 'signed-out' &&
        (onSignIn ? (
          item(<LogIn size={14} />, 'Sign in to see your workspaces', onSignIn, {
            className: 'trusted-workspace__sign-in',
          })
        ) : (
          <p className="location-menu__note">Sign in to see your workspaces.</p>
        ))}
      {client && phase === 'ready' && me && workspaces.length === 0 && (
        <p className="location-menu__note location-menu__none">
          You are not in any workspace yet.{' '}
          {me.isAdmin
            ? 'Open Administration to create one and give a group a role in it.'
            : me.canCreateWorkspaces
              ? 'Create one to share documents.'
              : 'A workspace owner can add you by name, or a store administrator can give one of your groups a role in a workspace.'}
          {!me.isAdmin && (
            <>
              {' '}
              {me.groups.length > 0
                ? `Your groups: ${me.groups.join(', ')}.`
                : 'Your sign-in reported no groups.'}
            </>
          )}
        </p>
      )}
      {problem}

      <div className="location-menu__divider" />
      {item(
        <FilePlus2 size={14} />,
        'New document',
        () => {
          onNewDocument();
          close();
        },
        {
          className: 'location-menu__new-document',
          disabled: isInSession,
          title: isInSession ? SESSION_REASON : undefined,
        },
      )}
      {me?.canCreateWorkspaces &&
        item(<FolderPlus size={14} />, 'New workspace...', () => show({ kind: 'new-workspace' }), {
          className: 'trusted-workspace__new',
        })}

      <div className="location-menu__divider" />
      {item(
        <HardDrive size={14} />,
        'Storage and local documents...',
        () => {
          onOpenStorage();
          close();
        },
        { className: 'location-menu__storage' },
      )}
      {me?.isAdmin &&
        item(
          <ShieldCheck size={14} />,
          'Store administration...',
          () => {
            onOpenAdministration();
            close();
          },
          { className: 'trusted-workspace__administration' },
        )}
    </div>
  );
}
