import { EMPTY_DEMOS_DOCUMENT } from '../../domain/demos/demoTypes';
import { type PlanSources, planToday } from '../../domain/demos/planViews';
import { BreakdownView } from '../plan/breakdown/BreakdownView';
import { useDocumentDemosOf } from '../demos/useDocumentDemosOf';
import { EMPTY_SECURITY_DOCUMENT } from '../../domain/security/securityTypes';
import { vulnerabilitiesOf } from '../../domain/security/vulnerabilities';
import { SecurityContext, type SecuritySource } from '../security/securityContext';
import { FIRST_SECURITY_VIEW, type SecurityView } from '../security/securityView';
import { VulnerabilityOverview } from '../security/VulnerabilityOverview';
import { SecurityTab } from '../security/SecurityTab';
import { WorkspaceDemosTab } from './WorkspaceDemosTab';
import { EMPTY_REQUIREMENTS_DOCUMENT } from '../../domain/requirements/requirementsTypes';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useJumpShortcut } from '../../app/hooks/useJumpShortcut';
import type { JumpEntry } from '../../app/jumpTo';
import type { LinkableDocumentList } from '../../collab/sync/linkableDocuments';
import { JumpButton } from '../jump/JumpButton';
import { JumpDialog } from '../jump/JumpDialog';
import { demoEntries, itemEntries, vulnerabilityEntries } from '../jump/jumpEntries';
import { FileText, Loader2, Redo2, Undo2, X } from 'lucide-react';
import { Button } from '../../common/components/button/Button';
import type { ToastType } from '../../common/components/toast/Toast';
import type { TrustedDocument, TrustedWorkspace } from '../../collab/trusted/trustedStoreClient';
import { findAddressedItem } from '../../domain/requirements/itemAddress';
import { useWorkspaceMarking } from '../../collab/trusted/useWorkspaceMarking';
import { useWorkspacePage } from '../../collab/trusted/useWorkspacePage';
import { createLocalRequirementsStore } from '../../collab/stores/requirementsStore';
import type { UndoButtons } from '../../collab/stores/undoManager';
import { useItemComments } from '../requirements/comments/useItemComments';
import { workflowOf } from '../../domain/requirements/workflow';
import { RequirementsView } from '../requirements/RequirementsView';
import type { Notification } from '../../domain/requirements/notifications';
import { NotificationsMenu } from '../notifications/NotificationsMenu';
import { useImageLibrary } from '../images/imagesContext';
import { TeamProviders } from '../team/TeamProviders';
import { TeamView } from '../team/TeamView';
import { TimelineView } from '../timeline/TimelineView';
import { LiveBanner } from '../demos/live/LiveBanner';
import { useLiveScrum } from '../timeline/scrum/useLiveScrum';
import { useMergeRequests } from '../timeline/scrum/useMergeRequests';

type Tab =
  | 'tickets'
  | 'board'
  | 'gantt'
  | 'retro'
  | 'breakdown'
  | 'team'
  | 'demos'
  | 'security'
  | 'documents';
const TABS: readonly { id: Tab; label: string; hint: string }[] = [
  { id: 'tickets', label: 'Tickets', hint: 'Every ticket, epic and objective the workspace has' },
  { id: 'board', label: 'Board', hint: 'Sprints and the backlog, across every document' },
  { id: 'gantt', label: 'Gantt', hint: 'Work laid out across sprints' },
  { id: 'retro', label: 'Retro', hint: 'How a sprint or a program increment went' },
  {
    id: 'breakdown',
    label: 'Breakdown',
    hint: 'What each objective is made of, in what order, and what is blocked',
  },
  {
    id: 'team',
    label: 'Team',
    hint: 'Members, time off and capacity: one team for every document in the workspace',
  },
  {
    id: 'demos',
    label: 'Demos',
    hint: "Demos of the workspace's plan, with scenarios from any of its documents",
  },
  {
    id: 'security',
    label: 'Security',
    hint: 'The services the workspace ships, and the vulnerability scans of them',
  },
  { id: 'documents', label: 'Documents', hint: 'The documents in this workspace' },
];

const neverChanges = () => () => {};
const no = () => false;

function UndoRedo({ undo }: { undo: UndoButtons | null }) {
  const canUndo = useSyncExternalStore(
    undo ? undo.subscribe : neverChanges,
    undo ? undo.canUndo : no,
  );
  const canRedo = useSyncExternalStore(
    undo ? undo.subscribe : neverChanges,
    undo ? undo.canRedo : no,
  );
  return (
    <>
      <button
        type="button"
        className="toolbar__icon-button"
        aria-label="Undo"
        title="Undo the last change to the workspace"
        disabled={!canUndo}
        onClick={() => undo?.undo()}
      >
        <Undo2 size={14} />
      </button>
      <button
        type="button"
        className="toolbar__icon-button"
        aria-label="Redo"
        title="Redo"
        disabled={!canRedo}
        onClick={() => undo?.redo()}
      >
        <Redo2 size={14} />
      </button>
    </>
  );
}

const when = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/**
 * A workspace's own view: every ticket and epic it has and its plan across
 * all of its documents, and the documents themselves. A document's Plan tab
 * shows only the workspace tickets that document uses; this shows them all,
 * and is where work that belongs to no document is made.
 *
 * It is the Requirements and Plan views a document has, handed the
 * workspace's stores instead of a document's.
 */
export function WorkspacePage({
  storeUrl,
  workspace,
  currentDocId,
  opensHere,
  onOpensHereChange,
  onOpenDocument,
  onClose,
  focusItemId = null,
  onFocusHandled,
  focusCommentId = null,
  onCommentFocusHandled,
  listDocuments,
  onOpenNotification,
  showToast,
}: {
  storeUrl: string;
  workspace: Pick<TrustedWorkspace, 'workspaceId' | 'name' | 'role' | 'archivedAt'>;
  currentDocId: string;
  /** Whether this browser opens on this view (landing.ts). */
  opensHere: boolean;
  onOpensHereChange: (opensHere: boolean) => void;
  onOpenDocument: (docId: string) => void;
  onClose: () => void;
  /** An item to open on, by its id or one it had before moving here. */
  focusItemId?: string | null;
  /** It has been shown, or is not here. Must be stable. */
  onFocusHandled?: () => void;
  /** A comment on it to bring into view, and that it has been. */
  focusCommentId?: string | null;
  onCommentFocusHandled?: () => void;
  /** The documents that can be jumped to. Must be stable. */
  listDocuments: () => Promise<LinkableDocumentList>;
  onOpenNotification: (notification: Notification) => void;
  showToast: (message: string, type?: ToastType, description?: string) => void;
}) {
  const { workspaceId, name } = workspace;
  const readOnly = workspace.role === 'viewer' || workspace.archivedAt !== null;
  const page = useWorkspacePage({
    storeUrl,
    workspaceId,
    readOnly,
    isOwner: workspace.role === 'owner',
    showToast,
  });
  const [tab, setTab] = useState<Tab>('tickets');
  const [isScrumOpen, setIsScrumOpen] = useState(false);
  // A release opened from elsewhere, on the board.
  const [releaseToOpen, setReleaseToOpen] = useState<string | null>(null);
  // How often one was: the board opens one only as it is itself opened.
  const [releasesOpened, setReleasesOpened] = useState(0);
  const openTab = useCallback((next: Tab) => {
    setTab(next);
    setReleaseToOpen(null);
    setIsScrumOpen(false);
  }, []);
  // An item to open on is shown among the tickets, whatever was open.
  const [focusShown, setFocusShown] = useState(focusItemId);
  if (focusShown !== focusItemId) {
    setFocusShown(focusItemId);
    if (focusItemId !== null) {
      setTab('tickets');
      setIsScrumOpen(false);
    }
  }
  const imageLibrary = useImageLibrary({
    client: page.client,
    docId: null,
    workspaceId,
    images: null,
    editable: !readOnly,
    showToast,
  });
  const workflow = useMemo(() => workflowOf(page.team.settings), [page.team.settings]);
  const programIncrements = useSyncExternalStore(
    page.programIncrements ? page.programIncrements.subscribe : neverChanges,
    page.programIncrements ? page.programIncrements.getSnapshot : none,
  );
  const milestones = useSyncExternalStore(
    page.milestones ? page.milestones.subscribe : neverChanges,
    page.milestones ? page.milestones.getSnapshot : none,
  );
  const requirements = useSyncExternalStore(
    page.requirements ? page.requirements.subscribe : neverChanges,
    page.requirements ? page.requirements.getSnapshot : noRequirements,
  );

  // What people said about the workspace's items, which anyone in it can add
  // to. While the items cannot be changed their own store is the one used,
  // so that a delete it refuses does not take the comments with it.
  const { comments, guardedStore } = useItemComments({
    storeUrl,
    docId: null,
    inWorkspace: true,
    workspaceId,
    readOnly,
    requirementsStore: page.requirements ?? NO_STORE,
    documentComments: undefined,
    authorName: '',
    focusCommentId,
    onFocusHandled: onCommentFocusHandled,
  });
  const requirementsStore = page.requirements && page.editable ? guardedStore : page.requirements;

  const liveScrum = useLiveScrum(page.client, workspaceId, page.editable);
  const scrumSource = useMemo(
    () =>
      page.scrum
        ? {
            store: page.scrum,
            canEdit: page.editable,
            isOpen: isScrumOpen,
            onOpenChange: setIsScrumOpen,
            live: liveScrum,
          }
        : null,
    [page.scrum, page.editable, isScrumOpen, liveScrum],
  );
  // Someone else presenting the scrum, until told not to mention it.
  const scrumPresenter =
    liveScrum.state && !liveScrum.state.mine ? liveScrum.state.presenterName : null;
  const [dismissedPresenter, setDismissedPresenter] = useState<string | null>(null);
  if (scrumPresenter === null && dismissedPresenter !== null) setDismissedPresenter(null);
  const mergeRequests = useMergeRequests(page.client, workspaceId);
  const pokerSource = useMemo(
    () => ({ storeUrl, place: { workspaceId }, readOnly: !page.editable }),
    [storeUrl, workspaceId, page.editable],
  );

  const itemPlace = useMemo(() => ({ docId: null, workspaceId }), [workspaceId]);
  const focusFound = focusItemId
    ? (findAddressedItem(requirements.items, focusItemId)?.id ?? null)
    : null;
  const focusMissing =
    focusItemId !== null &&
    focusFound === null &&
    (page.status === 'ready' || page.status === 'unavailable');
  useEffect(() => {
    if (!focusMissing) return;
    showToast(`${focusItemId} is not in ${name}`, 'info', 'It may have been deleted.');
    onFocusHandled?.();
  }, [focusMissing, focusItemId, name, showToast, onFocusHandled]);

  const [documents, setDocuments] = useState<TrustedDocument[] | null>(null);
  const { client } = page;
  const workspaceMarking = useWorkspaceMarking(client, workspaceId);
  useEffect(() => {
    if (tab !== 'documents') return;
    let canceled = false;
    client.listDocuments(workspaceId).then(
      (list) => {
        if (!canceled) setDocuments(list);
      },
      () => {
        if (!canceled) setDocuments([]);
      },
    );
    return () => {
      canceled = true;
    };
  }, [client, workspaceId, tab]);

  const demos = useSyncExternalStore(
    page.demosStore ? page.demosStore.subscribe : neverChanges,
    page.demosStore ? page.demosStore.getSnapshot : noDemos,
  );
  // A release goes into one of the workspace's demos, and Jump to opens one.
  const { documentDemos: workspaceDemos, demoToOpen } = useDocumentDemosOf({
    store: page.demosStore,
    demos,
    canEdit: !readOnly,
    showTab: useCallback(() => openTab('demos'), [openTab]),
  });
  const securityRecord = useSyncExternalStore(
    page.securityStore ? page.securityStore.subscribe : neverChanges,
    page.securityStore ? page.securityStore.getSnapshot : noSecurity,
  );
  const { mergedMembers } = page;
  const securitySource = useMemo<SecuritySource>(
    () => ({
      store: page.securityStore,
      team: page.team,
      merged: mergedMembers,
      requirements: page.editable ? requirementsStore : null,
    }),
    [page.securityStore, page.team, mergedMembers, page.editable, requirementsStore],
  );
  // What a demo's plan segments show: the workspace's plan as it stands.
  const demoPlan = useMemo<PlanSources>(
    () => ({
      requirements,
      programIncrements,
      milestones,
      team: page.team,
      security: securityRecord,
      today: planToday(),
    }),
    [requirements, programIncrements, milestones, page.team, securityRecord],
  );

  // "Jump to" (Ctrl+K): what it opens with, or null while it is closed; and
  // the ticket it was asked for, until that has been shown.
  const [jumpQuery, setJumpQuery] = useState<string | null>(null);
  const [jumpItemId, setJumpItemId] = useState<string | null>(null);
  const openJump = useCallback(() => setJumpQuery(''), []);
  const closeJump = useCallback(() => setJumpQuery(null), []);
  const onItemShown = useCallback(() => {
    setJumpItemId(null);
    onFocusHandled?.();
  }, [onFocusHandled]);
  useJumpShortcut({
    enabled: true,
    isOpen: jumpQuery !== null,
    onOpen: openJump,
    onClose: closeJump,
  });
  const isJumping = jumpQuery !== null;
  // Kept while a ticket or a release is looked at from there.
  const [securityView, setSecurityView] = useState<SecurityView>(FIRST_SECURITY_VIEW);
  const [vulnerabilityId, setVulnerabilityId] = useState<string | null>(null);
  const foundByScans = useMemo(
    () => (isJumping ? vulnerabilitiesOf(securityRecord, milestones) : null),
    [isJumping, securityRecord, milestones],
  );
  const openTicket = useCallback(
    (itemId: string) => {
      openTab('tickets');
      setJumpItemId(itemId);
    },
    [openTab],
  );
  const openRelease = useCallback(
    (releaseId: string) => {
      openTab('board');
      setReleaseToOpen(releaseId);
      setReleasesOpened((times) => times + 1);
    },
    [openTab],
  );
  const jumpEntries = useMemo<JumpEntry[]>(() => {
    if (!isJumping) return [];
    return [
      ...TABS.map(({ id, label }) => ({
        key: `tab:${id}`,
        kind: 'page' as const,
        title: label,
        go: () => openTab(id),
      })),
      ...itemEntries(requirements, workflow, openTicket),
      ...vulnerabilityEntries(foundByScans?.vulnerabilities ?? [], setVulnerabilityId),
      ...(workspaceDemos ? demoEntries(workspaceDemos.demos, workspaceDemos.open) : []),
    ];
  }, [isJumping, requirements, workflow, workspaceDemos, foundByScans, openTab, openTicket]);
  const openDocument = useCallback(
    (docId: string) => {
      onClose();
      if (docId !== currentDocId) onOpenDocument(docId);
    },
    [onClose, onOpenDocument, currentDocId],
  );

  const key = `workspace:${workspaceId}`;
  return (
    <div className="workspace-page" role="dialog" aria-label={`${name}: workspace`}>
      <header className="store-admin__header">
        <span className="store-admin__crumb">Engineers Notebook</span>
        <span className="store-admin__crumb" aria-hidden="true">
          /
        </span>
        <h1 className="store-admin__title">{name}</h1>
        {page.status === 'opening' && (
          <Loader2 size={14} className="workspace-panel__busy" aria-label="Loading" />
        )}
        {page.status === 'ready' && !page.editable && readOnly && (
          <span className="store-admin__pill store-admin__pill--viewer">View only</span>
        )}
        <span className="store-admin__spacer" />
        <JumpButton onClick={openJump} />
        {/* The same buttons as in a document's toolbar, looking the same. */}
        <div className="toolbar__actions">
          <UndoRedo undo={page.undo} />
          <NotificationsMenu storeUrl={storeUrl} onOpen={onOpenNotification} />
        </div>
        <label
          className="workspace-page__landing"
          title="Open this view, instead of the last document, when you start the notebook in this browser"
        >
          <input
            type="checkbox"
            checked={opensHere}
            onChange={(event) => onOpensHereChange(event.target.checked)}
          />
          Open here when I start
        </label>
        <Button
          variant="secondary"
          size="sm"
          icon={<X size={12} />}
          className="workspace-page__close"
          onClick={onClose}
        >
          Back to the document
        </Button>
      </header>
      <nav className="store-admin__tabs" aria-label="Workspace sections">
        {TABS.map(({ id, label, hint }) => (
          <button
            key={id}
            type="button"
            className={`store-admin__tab${tab === id ? ' is-current' : ''}`}
            aria-current={tab === id ? 'page' : undefined}
            title={hint}
            onClick={() => openTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      <div className="workspace-page__body">
        {page.status === 'unavailable' ? (
          <p className="workspace-page__note">
            This workspace's tickets and plan cannot be shown: its store does not keep them yet, or
            you are no longer a member.
          </p>
        ) : tab === 'documents' ? (
          <div className="workspace-page__documents">
            {documents === null ? (
              <p className="workspace-page__note">Loading documents...</p>
            ) : documents.length === 0 ? (
              <p className="workspace-page__note">
                This workspace has no documents yet. Its tickets and plan do not need one.
              </p>
            ) : (
              <ul className="workspace-page__document-list">
                {documents.map((document) => (
                  <li key={document.docId}>
                    <button
                      type="button"
                      className="workspace-page__document"
                      onClick={() => openDocument(document.docId)}
                    >
                      <FileText size={14} aria-hidden />
                      <span className="workspace-page__document-title">
                        {document.title || 'Untitled'}
                      </span>
                      <span className="workspace-page__document-when">
                        {document.docId === currentDocId
                          ? 'Open now'
                          : `Changed ${when(document.updatedAt)}`}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : !requirementsStore || !page.programIncrements || !page.milestones ? (
          <p className="workspace-page__note">Opening the workspace...</p>
        ) : (
          <TeamProviders
            myMemberId={page.myMemberId}
            workflow={workflow}
            markers={milestones}
            demos={workspaceDemos}
            itemPlace={itemPlace}
            itemTemplates={page.team.settings.itemTemplates}
            images={imageLibrary}
            mergeRequests={mergeRequests}
            marking={workspaceMarking}
            canEdit={!readOnly}
            security={securitySource}
          >
            {tab === 'demos' ? (
              page.demosStore ? (
                <WorkspaceDemosTab
                  key={demoToOpen?.times ?? 0}
                  client={client}
                  workspaceId={workspaceId}
                  workspaceName={name}
                  demosStore={page.demosStore}
                  plan={demoPlan}
                  readOnly={readOnly}
                  initialDemoId={demoToOpen?.demoId ?? null}
                  initialSegmentId={demoToOpen?.segmentId ?? null}
                  showToast={showToast}
                />
              ) : (
                <p className="workspace-page__note">
                  Opening the workspace's demos. If this stays, its store does not keep them yet.
                </p>
              )
            ) : tab === 'security' ? (
              <SecurityTab
                client={client}
                workspaceId={workspaceId}
                isUnavailable={page.isSecurityUnavailable}
                doc={requirements}
                markers={milestones}
                view={securityView}
                onView={setSecurityView}
                onOpenItem={openTicket}
                onOpenRelease={openRelease}
                onOpenDocument={openDocument}
              />
            ) : tab === 'team' ? (
              page.teamStore ? (
                <TeamView
                  teamStore={page.teamStore}
                  programIncrementsStore={page.programIncrements}
                  requirements={requirements}
                  scope={{ workspaceName: name, accounts: page.accounts }}
                />
              ) : (
                <p className="workspace-page__note">
                  This workspace's team cannot be shown: its store does not keep one yet.
                </p>
              )
            ) : tab === 'tickets' ? (
              <RequirementsView
                requirementsStore={requirementsStore}
                comments={comments}
                programIncrements={programIncrements}
                milestones={milestones}
                team={page.team}
                documentId={key}
                focusItemId={focusFound ?? jumpItemId}
                onFocusHandled={onItemShown}
                onSearchEverywhere={setJumpQuery}
              />
            ) : tab === 'breakdown' ? (
              <BreakdownView
                requirementsStore={requirementsStore}
                comments={comments}
                programIncrements={programIncrements}
                milestones={milestones}
                team={page.team}
                documentId={key}
                canEdit={page.editable}
                showToast={showToast}
              />
            ) : (
              <TimelineView
                key={releasesOpened}
                programIncrementsStore={page.programIncrements}
                requirementsStore={requirementsStore}
                comments={comments}
                milestonesStore={page.milestones}
                team={page.team}
                chartMode={tab}
                documentId={key}
                pokerSource={pokerSource}
                scrumSource={scrumSource}
                initialMilestoneId={releaseToOpen}
              />
            )}
          </TeamProviders>
        )}
      </div>
      {scrumSource && scrumPresenter && !isScrumOpen && dismissedPresenter !== scrumPresenter && (
        <LiveBanner
          presenterName={scrumPresenter}
          onFollow={() => {
            setTab('board');
            setIsScrumOpen(true);
          }}
          onDismiss={() => setDismissedPresenter(scrumPresenter)}
        >
          is running the scrum
        </LiveBanner>
      )}
      {jumpQuery !== null && (
        <JumpDialog
          entries={jumpEntries}
          initialQuery={jumpQuery}
          currentDocId={null}
          listDocuments={listDocuments}
          onOpenDocument={openDocument}
          isLoading={foundByScans?.isLoading}
          onClose={closeJump}
        />
      )}
      {vulnerabilityId !== null && (
        <SecurityContext.Provider value={securitySource}>
          <VulnerabilityOverview
            id={vulnerabilityId}
            doc={requirements}
            markers={milestones}
            onOpenItem={openTicket}
            onOpenRelease={openRelease}
            onClose={() => setVulnerabilityId(null)}
          />
        </SecurityContext.Provider>
      )}
    </div>
  );
}

/** Stands in until the workspace's own is open. Nothing is written to it. */
const NO_STORE = createLocalRequirementsStore();
const noRequirements = () => EMPTY_REQUIREMENTS_DOCUMENT;
const noDemos = () => EMPTY_DEMOS_DOCUMENT;
const noSecurity = () => EMPTY_SECURITY_DOCUMENT;
const NONE: never[] = [];
const none = () => NONE;
