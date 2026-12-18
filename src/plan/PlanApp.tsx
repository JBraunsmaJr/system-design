/**
 * The workspace plan page (docs/workspace-plan.md): a workspace's official
 * work items, across every document and none, in the editor's own plan
 * views.
 *
 * The views read items from a document, so the page gives them one: a
 * document in memory that holds a copy of every official item
 * (mirrorWorkspacePlan), never saved anywhere. A change to an item goes to
 * the workspace through the same store a promoted document uses
 * (officialItemsStore.ts). The sprints, milestones and team are the
 * workspace's own, read and changed in place.
 *
 * It shows no drafts: those belong to their documents.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import * as Y from 'yjs';
import { ArrowLeft, Plus } from 'lucide-react';
import { useStoreSignIn } from '../app/hooks/useStoreSignIn';
import type { PlanSection } from '../app/planNavigation';
import { Button } from '../common/components/button/Button';
import { BaseModal } from '../common/components/modal/BaseModal';
import { Toast, type ToastType } from '../common/components/toast/Toast';
import type { DiagramFile } from '../domain/canvas/serialization';
import { isEpicItem } from '../domain/requirements/requirementsHierarchy';
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../domain/requirements/requirementsRegistry';
import {
  EMPTY_REQUIREMENTS_DOCUMENT,
  type RequirementItemType,
  type RequirementsDocument,
} from '../domain/requirements/requirementsTypes';
import { getStoreUrl } from '../domain/storage/storeConfig';
import type { RequirementsStore } from '../collab/stores/requirementsStore';
import { readOnlyTeamStore } from '../collab/stores/teamStore';
import { createDocumentStores, seedDocument } from '../collab/sync/localDocument';
import { mirrorWorkspacePlan } from '../collab/trusted/documentItems';
import { createOfficialItemSource } from '../collab/trusted/officialItemSource';
import { OfficialItemContext } from '../components/plan/officialItemContext';
import { DOCUMENT_URL_PARAM, withDocumentParam } from '../domain/storage/currentDocument';
import {
  takeCommentTarget,
  withCommentTarget,
  type CommentTarget,
  type MentionNotification,
} from '../domain/requirements/mentions';
import { createPortal } from 'react-dom';
import { TypePicker } from '../components/requirements/TypePicker';
import { NotificationsMenu } from '../components/notifications/NotificationsMenu';
import { routeOfficialItems } from '../collab/trusted/officialItemsStore';
import { getStoreMode } from '../collab/trusted/storeMode';
import {
  createTrustedStoreClient,
  type TrustedStoreClient,
  type TrustedWorkspace,
} from '../collab/trusted/trustedStoreClient';
import { acquireWorkspaceCadence, type WorkspaceCadence } from '../collab/trusted/workspaceCadence';
import {
  acquireWorkspaceItems,
  type WorkItemsRefusal,
  type WorkspaceItems,
} from '../collab/trusted/workspaceItems';
import {
  acquireWorkspaceTeam,
  workspacePersonMember,
  type WorkspaceTeam,
} from '../collab/trusted/workspaceTeam';
import { MyTeamMemberContext } from '../components/team/myTeamMember';
import type { OfficialType } from '../domain/requirements/promotion';
import type { DemoFeedback } from '../components/demos/feedback/useDemoFeedback';
import { DependenciesView } from '../components/dependencies/DependenciesView';
import { workspaceCommentsApi } from '../components/requirements/comments/officialComments';
import { useItemComments } from '../components/requirements/comments/useItemComments';
import { FeaturesView } from '../components/plan/FeaturesView';
import { PlanNav } from '../components/plan/PlanNav';
import { TeamView } from '../components/team/TeamView';
import { TimelineView } from '../components/timeline/TimelineView';
import { AccountMenu } from '../components/workspace/AccountMenu';
import { workspaceFromLocation, workspacePlanUrl } from './planPage';

type ShowToast = (message: string, type?: ToastType, description?: string) => void;

const editorUrl = () => import.meta.env.BASE_URL;

export function PlanApp() {
  const [storeUrl] = useState(() => getStoreUrl());
  const [trustedStoreUrl] = useState(() =>
    getStoreMode(storeUrl) === 'trusted' ? storeUrl : null,
  );
  const [workspaceId] = useState(() => workspaceFromLocation(globalThis.location.search));
  const { storeIdentity, isOidcAvailable, handleLoginOidc, handleLogout, signedInName } =
    useStoreSignIn(trustedStoreUrl);
  const [client] = useState<TrustedStoreClient | null>(() =>
    trustedStoreUrl ? createTrustedStoreClient({ baseUrl: trustedStoreUrl }) : null,
  );

  const [toast, setToast] = useState<{
    id: number;
    message: string;
    description?: string;
    type?: ToastType;
  } | null>(null);
  const showToast = useCallback<ShowToast>((message, type = 'success', description) => {
    setToast({ id: Date.now(), message, type, description });
  }, []);

  // The workspace, as this person sees it: its name and their role there.
  const [found, setFound] = useState<TrustedWorkspace | 'none' | 'unreachable' | null>(null);
  const signedIn = storeIdentity !== null;
  useEffect(() => {
    if (!client || !workspaceId || !signedIn) return;
    let canceled = false;
    client
      .listWorkspaces({ includeArchived: true })
      .then((workspaces) => {
        if (canceled) return;
        setFound(workspaces.find((entry) => entry.workspaceId === workspaceId) ?? 'none');
      })
      .catch(() => {
        if (!canceled) setFound('unreachable');
      });
    return () => {
      canceled = true;
    };
  }, [client, workspaceId, signedIn]);

  const workspace = typeof found === 'object' ? found : null;
  // Where the page's bell goes: in the header, beside the account, as in
  // the editor. The plan below fills it, since a notification opens an item there.
  const [bellSlot, setBellSlot] = useState<HTMLElement | null>(null);
  let message: string | null = null;
  if (!client) message = 'The workspace plan needs a workspace store, and this editor has none.';
  else if (!workspaceId) message = 'No workspace was named. Open the plan from a workspace.';
  else if (!signedIn) message = 'Sign in to see the plan of this workspace.';
  else if (found === 'none') message = 'This workspace does not exist, or you are not in it.';
  else if (found === 'unreachable')
    message = 'The workspace store cannot be reached. Try again in a moment.';
  else if (!workspace) message = 'Opening the plan…';

  useEffect(() => {
    document.title = workspace
      ? `${workspace.name} plan · Engineers Notebook`
      : 'Workspace plan · Engineers Notebook';
  }, [workspace]);

  return (
    <div className="app workspace-plan">
      <header className="workspace-plan__header">
        <a className="workspace-plan__back" href={editorUrl()} title="Back to the editor">
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Editor</span>
        </a>
        <h1 className="workspace-plan__title">
          {workspace ? workspace.name : 'Workspace'} <span>plan</span>
        </h1>
        <div className="toolbar__actions">
          <span className="workspace-plan__bell" ref={setBellSlot} />
          <AccountMenu
            onSignIn={isOidcAvailable && !signedIn ? handleLoginOidc : undefined}
            signedInAs={signedInName}
            onSignOut={handleLogout}
          />
        </div>
      </header>
      {client && workspace ? (
        <WorkspacePlan
          key={workspace.workspaceId}
          client={client}
          storeUrl={trustedStoreUrl!}
          bellSlot={bellSlot}
          workspace={workspace}
          signedInName={signedInName ?? ''}
          showToast={showToast}
        />
      ) : (
        <p className="workspace-plan__message" role="status">
          {message}
        </p>
      )}
      {toast && (
        <Toast
          key={toast.id}
          message={toast.message}
          description={toast.description}
          type={toast.type}
          onClose={() => setToast(null)}
        />
      )}
    </div>
  );
}

/** The types an official item can have: work to do, and epics. */
const isPlanType = (type: RequirementItemType) =>
  type.isWorkable || isEpicItem({ itemTypes: [type] }, { typeId: type.id } as never);

function openPlanDocument() {
  const doc = new Y.Doc();
  seedDocument(doc, {
    title: 'Workspace plan',
    nodes: [],
    edges: [],
    scenarios: [],
    requirements: {
      ...EMPTY_REQUIREMENTS_DOCUMENT,
      itemTypes: BUILT_IN_ITEM_TYPES.filter(isPlanType),
      relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
    },
  } as unknown as DiagramFile);
  return { doc, stores: createDocumentStores(doc) };
}

/** The page has no demos, so no feedback from one. */
const NO_FEEDBACK: DemoFeedback = {
  items: [],
  canModerate: false,
  error: null,
  leave: async () => false,
  setStatus: () => {},
  link: () => {},
  remove: () => {},
  watch: () => () => {},
};

const neverChanges = () => () => {};
const no = () => false;
const MIRROR_AFTER_MS = 150;

/** The comment this page was opened to show, read once. */
const BOOT_COMMENT_TARGET = takeCommentTarget(globalThis.location?.href ?? '');

function WorkspacePlan({
  client,
  storeUrl,
  bellSlot,
  workspace,
  signedInName,
  showToast,
}: {
  client: TrustedStoreClient;
  storeUrl: string;
  bellSlot: HTMLElement | null;
  workspace: TrustedWorkspace;
  signedInName: string;
  showToast: ShowToast;
}) {
  const { workspaceId, name } = workspace;
  const readOnly = workspace.role === 'viewer' || workspace.archivedAt !== null;
  const [section, setSection] = useState<PlanSection>('board');
  const [plan] = useState(openPlanDocument);
  const raw = plan.stores.requirements;

  const [refusal] = useState(() => {
    let last = 0;
    return (why: WorkItemsRefusal | 'unavailable', message?: string) => {
      const now = Date.now();
      if (now - last < 6000) return;
      last = now;
      if (why === 'view-only') {
        showToast(
          'The plan is view only for you',
          'info',
          `You can see the plan of ${name} but not change it. An owner of the workspace can make you an editor.`,
        );
      } else if (why === 'offline') {
        showToast(
          'That needs a connection',
          'info',
          `The plan of ${name} can be changed only while its store can be reached.`,
        );
      } else {
        showToast('That change was not kept', 'error', message ?? 'The store did not accept it.');
      }
    };
  });

  // What the workspace shares: its items, its cadence and its team.
  const [opened, setOpened] = useState<{
    items: WorkspaceItems;
    cadence: WorkspaceCadence;
    team: WorkspaceTeam;
  } | null>(null);
  useEffect(() => {
    const items = acquireWorkspaceItems({ workspaceId, api: client, readOnly, onRefused: refusal });
    const cadence = acquireWorkspaceCadence({
      workspaceId,
      api: client,
      readOnly,
      onRefused: (why, message) =>
        refusal(
          why === 'view-only' ? 'view-only' : why === 'offline' ? 'offline' : 'refused',
          message,
        ),
    });
    const team = acquireWorkspaceTeam({
      workspaceId,
      log: client.workspaceTeamLog(workspaceId),
      readOnly,
    });
    let canceled = false;
    void Promise.resolve().then(() => {
      if (!canceled) setOpened({ items: items.items, cadence: cadence.cadence, team: team.team });
    });
    return () => {
      canceled = true;
      setOpened(null);
      items.release();
      cadence.release();
      team.release();
    };
  }, [client, workspaceId, readOnly, refusal]);

  const items = opened?.items ?? null;
  const held = useSyncExternalStore(
    items ? items.subscribe : neverChanges,
    items ? items.getSnapshot : () => null,
  );
  const synced = useSyncExternalStore(
    items ? items.subscribe : neverChanges,
    items ? items.isSynced : no,
  );
  const online = useSyncExternalStore(
    items ? items.subscribe : neverChanges,
    items ? items.isOnline : no,
  );
  const settled = useSyncExternalStore(
    items ? items.subscribe : neverChanges,
    items ? items.isSettled : no,
  );
  const unavailable = useSyncExternalStore(
    items ? items.subscribe : neverChanges,
    items ? items.isUnavailable : no,
  );
  const refusals = useSyncExternalStore(
    items ? items.subscribe : neverChanges,
    items ? items.refusals : () => 0,
  );

  const requirements = useSyncExternalStore(raw.subscribe, raw.getSnapshot);

  // The page's document, brought up to the workspace's items.
  useEffect(() => {
    if (!items || !held || held.key === null || !settled) return;
    const timer = setTimeout(() => {
      if (!items.isSettled()) return;
      const now = items.getSnapshot();
      if (now.key !== null)
        mirrorWorkspacePlan(plan.doc, workspaceId, raw, { ...now, key: now.key });
    }, MIRROR_AFTER_MS);
    return () => clearTimeout(timer);
  }, [
    items,
    held,
    settled,
    refusals,
    requirements.items,
    requirements.relationships,
    plan,
    raw,
    workspaceId,
  ]);

  // The store the views change items through: every change goes to the
  // workspace.
  const store = useMemo<RequirementsStore>(() => {
    if (!items) return raw;
    const routed = routeOfficialItems({
      requirementsStore: raw,
      raw,
      items,
      readOnly,
      workspaceName: name,
      onRefused: refusal,
      say: (message, description) => showToast(message, 'info', description),
    });
    return {
      ...routed,
      // An item is made in the workspace, which gives it its number: see
      // the New item dialog. Nothing here is the page's own to add.
      addItem: () => '',
      addChildItem: () => null,
      // Here an official item's type can change: this is the workspace.
      convertItemType: (id, newTypeId) => {
        const snapshot = raw.getSnapshot();
        const item = snapshot.items.find((entry) => entry.id === id);
        const label = snapshot.itemTypes.find((type) => type.id === newTypeId)?.label;
        const wanted = items
          .getSnapshot()
          .types.find((type) => type.name.toLowerCase() === label?.toLowerCase());
        if (item?.officialNumber === undefined || !wanted) {
          showToast(
            'That type is not one of the workspace’s yet',
            'info',
            'Make an item of that type first, with New item.',
          );
          return undefined;
        }
        return items.patch(item.officialNumber, { typeId: wanted.id }) ? id : undefined;
      },
      convertAllItemsOfType: () => 0,
    };
  }, [items, raw, readOnly, name, refusal, showToast]);

  const cadence = opened?.cadence ?? null;
  const programIncrementsStore = cadence?.programIncrements ?? plan.stores.programIncrements;
  const milestonesStore = cadence?.milestones ?? plan.stores.milestones;
  const programIncrements = useSyncExternalStore(
    programIncrementsStore.subscribe,
    programIncrementsStore.getSnapshot,
  );
  const milestones = useSyncExternalStore(milestonesStore.subscribe, milestonesStore.getSnapshot);

  const team = opened?.team ?? null;
  const teamStore = useMemo(() => {
    const own = team?.store ?? plan.stores.team;
    return readOnly ? readOnlyTeamStore(own, () => refusal('view-only')) : own;
  }, [team, plan, readOnly, refusal]);
  const teamSnapshot = useSyncExternalStore(teamStore.subscribe, teamStore.getSnapshot);
  const teamScope = useMemo(() => ({ workspaceName: name, readOnly }), [name, readOnly]);

  // What people said about the items: the workspace's own comments.
  const commentsApi = useMemo(
    () => workspaceCommentsApi(client, workspaceId),
    [client, workspaceId],
  );
  // Where a notification leads: an item, opened on the board, and a comment
  // on it. Taken from the address when the page was opened for one.
  const [commentTarget, setCommentTarget] = useState<CommentTarget | null>(
    BOOT_COMMENT_TARGET.target,
  );
  const [focusCommentId, setFocusCommentId] = useState<string | null>(null);
  const clearCommentFocus = useCallback(() => setFocusCommentId(null), []);
  useEffect(() => {
    if (!BOOT_COMMENT_TARGET.target) return;
    const { href } = takeCommentTarget(window.location.href);
    window.history.replaceState(window.history.state, '', href);
  }, []);
  const commentTargetShown = useCallback(() => {
    if (commentTarget) setFocusCommentId(commentTarget.commentId);
    setCommentTarget(null);
  }, [commentTarget]);
  const openNotification = useCallback(
    (notification: MentionNotification) => {
      const target = { itemId: notification.itemId, commentId: notification.commentId };
      if (notification.planWorkspaceId === workspaceId) {
        setSection('board');
        setCommentTarget(target);
        return;
      }
      const base = new URL(import.meta.env.BASE_URL, window.location.href).toString();
      const href =
        notification.planWorkspaceId !== null
          ? new URL(workspacePlanUrl(notification.planWorkspaceId), window.location.href).toString()
          : withDocumentParam(base, notification.docId);
      window.location.assign(withCommentTarget(href, target));
    },
    [workspaceId],
  );

  const { comments } = useItemComments({
    focusCommentId,
    onFocusHandled: clearCommentFocus,
    api: commentsApi,
    storeUrl: null,
    docId: `workspace:${workspaceId}`,
    inWorkspace: true,
    readOnly,
    requirementsStore: raw,
    documentComments: undefined,
    authorName: signedInName,
    feedback: NO_FEEDBACK,
  });

  // An item's history, and the document it came from.
  const officialItemSource = useMemo(
    () =>
      items
        ? createOfficialItemSource({
            api: client,
            workspaceId,
            snapshot: items.getSnapshot,
            documentUrl: (docId) =>
              `${import.meta.env.BASE_URL}?${DOCUMENT_URL_PARAM}=${encodeURIComponent(docId)}`,
          })
        : null,
    [items, client, workspaceId],
  );

  // Which member of the team the person signed in is, for My work. Only
  // read here: someone joins the team by opening a document.
  const [myUserId, setMyUserId] = useState<string | null>(null);
  useEffect(() => {
    let canceled = false;
    client.me().then(
      (me) => {
        if (!canceled) setMyUserId(me.user.userId);
      },
      () => {},
    );
    return () => {
      canceled = true;
    };
  }, [client]);
  const myMemberId = useMemo(
    () => (team && myUserId ? workspacePersonMember(team.doc, teamSnapshot, myUserId) : null),
    [team, teamSnapshot, myUserId],
  );

  const [managingTypes, setManagingTypes] = useState(false);
  const [adding, setAdding] = useState(false);
  const openItem = useCallback(() => setSection('board'), []);

  if (unavailable) {
    return (
      <p className="workspace-plan__message" role="status">
        This workspace store does not keep official work items yet. It needs a newer version.
      </p>
    );
  }

  const count = held?.items.length ?? 0;
  return (
    <MyTeamMemberContext.Provider value={myMemberId}>
      <OfficialItemContext.Provider value={officialItemSource}>
        <div className="plan-view">
          <div className="workspace-plan__bar">
            {bellSlot &&
              createPortal(
                <NotificationsMenu storeUrl={storeUrl} onOpen={openNotification} />,
                bellSlot,
              )}
            <PlanNav section={section} onSelect={setSection} />
            <span className="workspace-plan__status" role="status">
              {!synced
                ? count > 0
                  ? 'Showing the last copy of the plan. Connecting…'
                  : 'Connecting…'
                : !online
                  ? 'The store cannot be reached. The plan is read-only until it can.'
                  : readOnly
                    ? 'View only'
                    : `${count} official ${count === 1 ? 'item' : 'items'}`}
            </span>
            {!readOnly && (
              <Button
                size="sm"
                variant="secondary"
                disabled={!online}
                onClick={() => setManagingTypes(true)}
                title="The types an official work item can have"
              >
                Item types
              </Button>
            )}
            {!readOnly && (
              <Button
                size="sm"
                variant="primary"
                disabled={!online}
                onClick={() => setAdding(true)}
                title="Make an official work item with no document behind it"
              >
                <Plus size={13} aria-hidden="true" /> New item
              </Button>
            )}
          </div>
          {(section === 'board' || section === 'gantt') && (
            <TimelineView
              programIncrementsStore={programIncrementsStore}
              requirementsStore={store}
              milestonesStore={milestonesStore}
              team={teamSnapshot}
              chartMode={section}
              documentId={`workspace-plan:${workspaceId}`}
              comments={comments}
              openItemId={commentTarget?.itemId ?? null}
              onItemOpened={commentTargetShown}
            />
          )}
          {section === 'team' && (
            <TeamView
              teamStore={teamStore}
              programIncrementsStore={programIncrementsStore}
              requirements={requirements}
              scope={teamScope}
            />
          )}
          {section === 'features' && (
            <FeaturesView
              requirements={requirements}
              programIncrements={programIncrements}
              milestones={milestones}
              team={teamSnapshot}
              onUpdateItem={readOnly ? undefined : store.updateItem}
              onOpenItem={openItem}
            />
          )}
          {section === 'dependencies' && (
            <DependenciesView
              requirementsStore={store}
              comments={comments}
              programIncrements={programIncrements}
              team={teamSnapshot}
            />
          )}
          {managingTypes && items && held && (
            <ItemTypesModal
              client={client}
              workspaceId={workspaceId}
              items={items}
              types={held.types}
              inUse={new Set(held.items.map((item) => item.typeId))}
              showToast={showToast}
              onClose={() => setManagingTypes(false)}
            />
          )}
          {adding && items && (
            <NewItemModal
              items={items}
              requirements={requirements}
              workspaceKey={held?.key ?? null}
              canSetKey={workspace.role === 'owner'}
              showToast={showToast}
              onClose={() => setAdding(false)}
            />
          )}
        </div>
      </OfficialItemContext.Provider>
    </MyTeamMemberContext.Provider>
  );
}

function NewItemModal({
  items,
  requirements,
  workspaceKey,
  canSetKey,
  showToast,
  onClose,
}: {
  items: WorkspaceItems;
  requirements: RequirementsDocument;
  workspaceKey: string | null;
  canSetKey: boolean;
  showToast: ShowToast;
  onClose: () => void;
}) {
  // The types an official item can have, for the editor's own type picker.
  const typesDoc = useMemo(
    () => ({ ...requirements, itemTypes: requirements.itemTypes.filter(isPlanType) }),
    [requirements],
  );
  const types = typesDoc.itemTypes;
  const [typeId, setTypeId] = useState(
    () => (types.find((type) => type.id === 'ticket') ?? types[0])?.id ?? '',
  );
  const [title, setTitle] = useState('');
  const [wantedKey, setWantedKey] = useState('');
  const [busy, setBusy] = useState(false);
  const needsKey = workspaceKey === null;
  const keyLooksRight = /^[A-Za-z][A-Za-z0-9]{1,9}$/.test(wantedKey.trim());
  const type = types.find((entry) => entry.id === typeId);
  const canGo =
    !busy &&
    type !== undefined &&
    title.trim() !== '' &&
    (!needsKey || (canSetKey && keyLooksRight));

  const go = async () => {
    if (!type) return;
    setBusy(true);
    try {
      if (needsKey) await items.setKey(wantedKey.trim());
      const made = await items.create(
        { name: type.label, color: type.color, isEpic: !type.isWorkable },
        { title: title.trim() },
      );
      const key = items.getSnapshot().key ?? workspaceKey ?? '';
      showToast(`${key}-${made.number} added`, 'success', 'It is in the backlog.');
      onClose();
    } catch (error) {
      showToast(
        'The item was not added',
        'error',
        error instanceof Error ? error.message : undefined,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <BaseModal
      isOpen={true}
      onClose={onClose}
      title="New official item"
      className="promote-modal"
      width={480}
      maxWidth="92vw"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!canGo} loading={busy} onClick={() => void go()}>
            Add item
          </Button>
        </>
      }
    >
      <p className="promote-modal__lead">
        An item made here belongs to the workspace and has no document behind it. It gets the next
        id of the workspace, and can be canceled but not deleted.
      </p>
      <div className="promote-modal__key">
        <span>Type</span>
        <TypePicker
          doc={typesDoc}
          typeId={typeId}
          onChange={setTypeId}
          headerLabel="Item type"
          triggerTitle="The type of the new item"
          triggerAriaLabel="Item type"
        />
      </div>
      <label className="promote-modal__key">
        <span>Title</span>
        <input
          className="workspace-plan__title-input"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={300}
          autoFocus
          aria-label="Item title"
          onKeyDown={(event) => {
            if (event.key === 'Enter' && canGo) void go();
          }}
        />
      </label>
      {needsKey && canSetKey && (
        <label className="promote-modal__key">
          <span>
            Key for this workspace's item ids. It is chosen once: 2 to 10 letters and digits.
          </span>
          <input
            value={wantedKey}
            onChange={(event) => setWantedKey(event.target.value.toUpperCase())}
            placeholder="ENG"
            maxLength={10}
            aria-label="Workspace item key"
          />
        </label>
      )}
      {needsKey && !canSetKey && (
        <p className="promote-modal__blocked" role="status">
          The workspace has no key for its item ids yet. An owner of the workspace chooses it.
        </p>
      )}
    </BaseModal>
  );
}

/**
 * The types an official item can have. A type is renamed, recolored, added,
 * and removed while nothing has it. Whether a type is for epics is decided
 * when it is made: items of it are planned differently from then on.
 */
function ItemTypesModal({
  client,
  workspaceId,
  items,
  types,
  inUse,
  showToast,
  onClose,
}: {
  client: TrustedStoreClient;
  workspaceId: string;
  items: WorkspaceItems;
  types: OfficialType[];
  inUse: ReadonlySet<string>;
  showToast: ShowToast;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState('#22B8CF');
  const [isEpic, setIsEpic] = useState(false);

  const change = async (work: () => Promise<unknown>, failed: string) => {
    setBusy(true);
    try {
      await work();
      await items.refresh().catch(() => {});
    } catch (error) {
      showToast(failed, 'error', error instanceof Error ? error.message : undefined);
    } finally {
      setBusy(false);
    }
  };
  const taken = (wanted: string, except?: string) =>
    types.some(
      (type) => type.id !== except && type.name.toLowerCase() === wanted.trim().toLowerCase(),
    );

  return (
    <BaseModal
      isOpen={true}
      onClose={onClose}
      title="Item types"
      className="promote-modal"
      width={520}
      maxWidth="92vw"
      footer={
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <p className="promote-modal__lead">
        The types an official work item of this workspace can have. A document&apos;s own types are
        matched to these by name when its plan is promoted.
      </p>
      <ul className="workspace-plan__types">
        {types.length === 0 && <li className="workspace-plan__types-empty">None yet.</li>}
        {types.map((type) => (
          <li key={type.id}>
            <input
              type="color"
              value={type.color}
              disabled={busy}
              aria-label={`Color of ${type.name}`}
              onChange={(event) =>
                void change(
                  () => client.putWorkItemType(workspaceId, { ...type, color: event.target.value }),
                  'The color was not changed',
                )
              }
            />
            <input
              className="workspace-plan__type-name"
              defaultValue={type.name}
              key={type.name}
              disabled={busy}
              maxLength={60}
              aria-label={`Name of ${type.name}`}
              onBlur={(event) => {
                const wanted = event.target.value.trim();
                if (wanted === '' || wanted === type.name || taken(wanted, type.id)) {
                  event.target.value = type.name;
                  return;
                }
                void change(
                  () => client.putWorkItemType(workspaceId, { ...type, name: wanted }),
                  'The type was not renamed',
                );
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur();
              }}
            />
            <span className="workspace-plan__type-kind">{type.isEpic ? 'Epic' : 'Work'}</span>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || inUse.has(type.id)}
              title={
                inUse.has(type.id)
                  ? 'Items have this type. Change their type first.'
                  : `Remove ${type.name}`
              }
              onClick={() =>
                void change(
                  () => client.deleteWorkItemType(workspaceId, type.id),
                  'The type was not removed',
                )
              }
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
      <form
        className="workspace-plan__type-new"
        onSubmit={(event) => {
          event.preventDefault();
          const wanted = name.trim();
          if (wanted === '' || taken(wanted)) return;
          void change(
            () => client.createWorkItemType(workspaceId, { name: wanted, color, isEpic }),
            'The type was not added',
          ).then(() => setName(''));
        }}
      >
        <input
          type="color"
          value={color}
          aria-label="Color of the new type"
          onChange={(event) => setColor(event.target.value)}
        />
        <input
          className="workspace-plan__type-name"
          value={name}
          maxLength={60}
          placeholder="New type"
          aria-label="Name of the new type"
          onChange={(event) => setName(event.target.value)}
        />
        <label className="workspace-plan__type-epic">
          <input
            type="checkbox"
            checked={isEpic}
            onChange={(event) => setIsEpic(event.target.checked)}
          />
          For epics
        </label>
        <Button
          type="submit"
          size="sm"
          variant="secondary"
          disabled={busy || name.trim() === '' || taken(name)}
        >
          Add
        </Button>
      </form>
    </BaseModal>
  );
}
