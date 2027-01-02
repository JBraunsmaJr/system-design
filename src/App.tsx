import {
  allPromotable,
  promoteAllAfterAsking,
} from './components/requirements/workspaceTicketsContext';
import { withItemTemplates } from './collab/stores/withItemTemplates';
import { useImageLibrary } from './components/images/imagesContext';
import { TeamProviders } from './components/team/TeamProviders';
import { workflowOf } from './domain/requirements/workflow';
import {
  lazy,
  Profiler,
  type ProfilerOnRenderCallback,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { combineUndo } from './collab/stores/undoManager';
import { AccountMenu } from './components/workspace/AccountMenu';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { ReactFlowProvider } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import * as Y from 'yjs';
import { Toolbar } from './components/canvas/Toolbar';
import { CollabPanel } from './components/workspace/CollabPanel';
import { Palette } from './components/canvas/Palette';
import { Canvas } from './components/canvas/Canvas';
import { Inspector } from './components/canvas/Inspector';
import { ScenarioPanel } from './components/canvas/ScenarioPanel';
import { LibraryManagerModal } from './components/workspace/LibraryManagerModal';
import { RequirementsView } from './components/requirements/RequirementsView';
import { TimelineView } from './components/timeline/TimelineView';
import { TeamView } from './components/team/TeamView';
import { PlanNav } from './components/plan/PlanNav';
import { planSectionFor } from './app/planNavigation';
import { BreakdownView } from './components/plan/breakdown/BreakdownView';
import { FeaturesView } from './components/plan/FeaturesView';
import { DocumentManager } from './components/workspace/DocumentManager';
import { DurabilityIndicator } from './components/workspace/DurabilityIndicator';
import { JumpToDocument, VulnerabilityInDocument } from './components/jump/JumpToDocument';
import { LeaveGuardDialog } from './components/workspace/LeaveGuardDialog';
import { LocationSwitcher } from './components/workspace/LocationSwitcher';
import {
  WorkspaceSettingsModal,
  type WorkspaceSettingsSection,
} from './components/workspace/WorkspaceSettingsModal';
import { StoreAdministrationHost } from './components/workspace/StoreAdministrationHost';
import { ExportImagesDialog } from './components/export/ExportImagesDialog';
import { WorkspacePageHost } from './components/workspace/WorkspacePageHost';
import { readLanding, takeOpening, writeLanding } from './app/landing';
import { readDocumentParam } from './domain/storage/currentDocument';
import { useTrustedWorkspaceSync } from './collab/trusted/useTrustedWorkspaceSync';
import { useLivePresentation } from './components/demos/live/useLivePresentation';
import { useMergeRequests } from './components/timeline/scrum/useMergeRequests';
import { LiveBanner } from './components/demos/live/LiveBanner';
import { useDemoFeedback } from './components/demos/feedback/useDemoFeedback';
import { useItemComments } from './components/requirements/comments/useItemComments';
import { NotificationsMenu } from './components/notifications/NotificationsMenu';
import { type Notification, notificationHref } from './domain/requirements/notifications';
import { DEFAULT_DOCUMENT_ID } from './domain/storage/currentDocument';
import { BOOT_ITEM_ADDRESS, clearItemAddress, useItemTarget } from './app/hooks/useItemTarget';
import {
  type FeedbackItem,
  requirementFromFeedback,
  requirementTypeForFeedback,
} from './domain/demos/feedback';
import { type PlanSources, planToday } from './domain/demos/planViews';
import { useWorkspaceMarking } from './collab/trusted/useWorkspaceMarking';
import { useWorkspaceSecurity } from './collab/trusted/useWorkspaceSecurity';
import { EMPTY_SECURITY_DOCUMENT } from './domain/security/securityTypes';
import type { SecuritySource } from './components/security/securityContext';
import { useWorkspaceTeam } from './collab/trusted/useWorkspaceTeam';
import { documentPlanSource } from './collab/stores/planSource';
import { withWorkspaceItems } from './collab/stores/workspaceItemsStore';
import { useWorkspaceWork } from './collab/trusted/useWorkspaceWork';
import { SchedulePlacementModal } from './components/timeline/SchedulePlacementModal';
import { usePlanSnapshot } from './collab/stores/usePlanSnapshot';
import { getStoreMode } from './collab/trusted/storeMode';
import { StoreConnection } from './components/workspace/StoreConnection';
import { Toast, type ToastType } from './common/components/toast/Toast';
import { useFileSaving } from './hooks/useFileSaving';
import { getStoreUrl } from './domain/storage/storeConfig';
import { isSoleReplicaHolder } from './domain/storage/durability';
import { isPerfInstrumentationActive, recordCommit } from './perf/instrumentation';
import { useOpenDocument } from './app/hooks/useOpenDocument';
import { useStoreSignIn } from './app/hooks/useStoreSignIn';
import { useMoveImagesToStore } from './app/hooks/useMoveImagesToStore';
import { useViewOnly } from './app/hooks/useViewOnly';
import { useCollabSession } from './app/hooks/useCollabSession';
import { useDocumentStores } from './app/hooks/useDocumentStores';
import { useDocumentSessionJoin } from './app/hooks/useDocumentSessionJoin';
import { useDocumentPersistence } from './app/hooks/useDocumentPersistence';
import { useDiagramSelection } from './app/hooks/useDiagramSelection';
import { useScenarios } from './app/hooks/useScenarios';
import { useViewNavigation } from './app/hooks/useViewNavigation';
import { useCanvasEditing } from './app/hooks/useCanvasEditing';
import { useClipboard } from './app/hooks/useClipboard';
import { useStyleClipboard } from './app/hooks/useStyleClipboard';
import type { CanvasContextActions } from './components/canvas/useCanvasContextMenu';
import type { MultiSelectionActions } from './components/canvas/MultiSelectionInspector';
import { useJumpShortcut } from './app/hooks/useJumpShortcut';
import { useKeyboardShortcuts } from './app/hooks/useKeyboardShortcuts';
import { useInspectorPeek } from './app/hooks/useInspectorPeek';
import { loadShowUnwiredPorts, saveShowUnwiredPorts } from './domain/canvas/canvasPrefs';
import { useFileActions } from './app/hooks/useFileActions';
import { usePerfHarnessBridge } from './app/hooks/usePerfHarnessBridge';
import { listLinkableDocuments, listWorkspaceDocuments } from './collab/sync/linkableDocuments';
import { createTrustedStoreClient } from './collab/trusted/trustedStoreClient';
import { useDocumentDemosOf } from './components/demos/useDocumentDemosOf';
import './App.css';

// Loaded on first visit: the SRD view carries the PDF exporter, which no
// other view needs, so it stays out of the bundle every session downloads.
const SrdView = lazy(() => import('./components/srd/SrdViewEntry'));
// Loaded on first visit, with its styles, like the SRD view.
const DemosView = lazy(() => import('./components/demos/DemosViewEntry'));
const LiveFollower = lazy(() => import('./components/demos/live/LiveFollowerEntry'));
// Loaded when a scenario is first exported: its encoders (react-pdf, gifenc,
// Mediabunny) load later still, each only for its own format.
const ScenarioExportDialog = lazy(
  () => import('./components/canvas/scenarioExport/ScenarioExportDialog'),
);

/**
 * The editor shell: wires the app's hooks together and lays out the views.
 *
 * PERFORMANCE - read src/app/README.md before changing this file. In short:
 *
 * - The hooks below run inside this component's render. They split the code
 *   up without adding a component, a render or a commit, which is why the
 *   logic lives in hooks rather than in child components.
 * - Always destructure a hook's result, and depend on its members. Its
 *   returned object is new on every render: a callback or effect that lists
 *   it re-runs on every render, and anything memoized that receives it
 *   re-renders. That is what took techdebt/deconstruction from 23 node
 *   renders per drag to 8,421.
 * - Hook order is significant: effects run in declaration order, and some
 *   hooks read values only an earlier one produces. The order below keeps
 *   every effect in the same relative order it had when all of this lived in
 *   one function.
 * - Canvas is not memoized, so every render here is a Canvas render (the
 *   perf harness's canvasRenders counter). Never add state here that
 *   changes during a drag unless the canvas needs it.
 */
/** This page load is a document someone chose to open. Read once. */
const BOOT_IS_CHOSEN_DOCUMENT = takeOpening(readDocumentParam(globalThis.location?.href ?? ''));

const neverChanges = () => () => {};
const noSecurity = () => EMPTY_SECURITY_DOCUMENT;
/** A document only shows its workspace's security record: nothing in it
 * offers a change that could be refused. */
const refuseNothing = () => {};

function App() {
  // --- The open document --------------------------------------------------
  const { openDocId, openDoc, documentStore, documentLibrary, openDocumentInTab } =
    useOpenDocument();
  const [isDocumentManagerOpen, setIsDocumentManagerOpen] = useState(false);
  // The breadcrumb's menu, and the two windows it leads to.
  const [isLocationMenuOpen, setIsLocationMenuOpen] = useState(false);
  const [workspaceSettings, setWorkspaceSettings] = useState<{
    workspaceId: string;
    section?: WorkspaceSettingsSection;
  } | null>(null);
  const openWorkspaceSettings = useCallback(
    (workspaceId: string) => setWorkspaceSettings({ workspaceId }),
    [],
  );
  const [isAdministering, setIsAdministering] = useState(false);
  // A workspace's own view (WorkspacePage), over the document. This browser
  // can be set to open on one (landing.ts). A link to an item decides for
  // itself: its workspace's view, or no view over its document. A document
  // someone chose to open opens, whatever the browser starts on.
  const [landing, setLanding] = useState(readLanding);
  const [workspacePageId, setWorkspacePageId] = useState<string | null>(() =>
    BOOT_ITEM_ADDRESS
      ? BOOT_ITEM_ADDRESS.workspaceId
      : BOOT_IS_CHOSEN_DOCUMENT
        ? null
        : (readLanding()?.workspaceId ?? null),
  );
  const [workspacePageItemId, setWorkspacePageItemId] = useState<string | null>(
    BOOT_ITEM_ADDRESS?.workspaceId ? BOOT_ITEM_ADDRESS.itemId : null,
  );
  const [workspacePageCommentId, setWorkspacePageCommentId] = useState<string | null>(null);
  const onWorkspacePageCommentHandled = useCallback(() => setWorkspacePageCommentId(null), []);
  const onWorkspacePageItemHandled = useCallback(() => {
    setWorkspacePageItemId(null);
    clearItemAddress();
  }, []);
  /** The file this document is continuously saved to, if any (WS13-R1). */
  const fileSaving = useFileSaving(openDocId);
  /** Where the workspace is, if this deployment has one. Absent means the
   * editor behaves exactly as it does with no store at all. */
  const [storeUrl] = useState(() => getStoreUrl());
  /**
   * Whether that store is one this editor can use, settled before the
   * first render (see storeMode.ts). A store that predates workspaces is
   * not: the editor then works on its own, and File > Storage and local documents says why.
   */
  const [storeMode] = useState(() => getStoreMode(storeUrl));
  const trustedStoreUrl = storeMode === 'trusted' ? storeUrl : null;

  const [toast, setToast] = useState<{
    id?: number;
    message: string;
    description?: string;
    type?: ToastType;
  } | null>(null);

  const showToast = useCallback(
    (message: string, type: ToastType = 'success', description?: string) => {
      setToast({ id: Date.now(), message, type, description });
    },
    [],
  );

  // --- Workspace sign-in and collaboration --------------------------------
  const { storeIdentity, isOidcAvailable, handleLoginOidc, handleLogout, signedInName } =
    useStoreSignIn(trustedStoreUrl);

  /**
   * A relay token for the open document's room, where a trusted store
   * gives them out with the document. Filled in further down, once the
   * hook that knows the document's session has run; stable, so the session
   * code can hold on to it.
   */
  const documentRelayToken = useRef<((room: string) => Promise<string | null | undefined>) | null>(
    null,
  );
  const relayTokenFor = useCallback(async (room: string) => documentRelayToken.current?.(room), []);

  const {
    activeSession,
    setActiveSession,
    activeSessionRef,
    autoJoinedRoom,
    presenceName,
    onDisplayNameChange,
    showPeerCursors,
    setShowPeerCursors,
    presencePeers,
    sessionPersistence,
    relayConnected,
    broadcastPresence,
    onCursorMove,
    buildTimeSignalingDefault,
    signalingUrlsInput,
    setSignalingUrlsInput,
    signalingUrls,
    buildTimeIceServersDefault,
    iceServersInput,
    setIceServersInput,
    iceServers,
    startNewSession,
    joinSession,
    leaveSession,
  } = useCollabSession({
    openDoc,
    storeUrl: trustedStoreUrl,
    signedInName,
    showToast,
    relayTokenFor,
  });

  const appVersion = useMemo(
    () => (import.meta.env.VITE_APP_VERSION as string | undefined) ?? 'Development',
    [],
  );

  // --- The document's stores ----------------------------------------------
  const {
    activeDoc,
    undo,
    // The document's own team. The one the editor uses is decided further
    // down, once it is known whether the document is in a workspace.
    teamStore: documentTeamStore,
    requirementsStore,
    // The document's own schedule. The one the editor uses is decided
    // further down too: the workspace's, once the document plans against it.
    programIncrementsStore: documentProgramIncrementsStore,
    milestonesStore: documentMilestonesStore,
    diagramStore,
    srdStore,
    srdSnapshot,
    demosStore,
    demosSnapshot,
    imagesStore,
    title,
    scenarios,
    setTitle,
    setScenarios,
    diagramSnapshot,
    requirementsSnapshot,
  } = useDocumentStores({ activeSession, openDoc });

  const workspaceSync = useTrustedWorkspaceSync({
    storeUrl: trustedStoreUrl,
    docId: openDocId,
    doc: openDoc.doc,
    title,
  });
  // The workspace this document is in, when this person may read it but
  // not change it. Edits are then refused at the document (useViewOnly),
  // and the toolbar and canvas stop offering the obvious ones.
  const viewOnlyIn = workspaceSync.readOnly
    ? (workspaceSync.workspace?.name ?? 'this workspace')
    : null;
  useViewOnly({ doc: openDoc.doc, viewOnlyIn, showToast });

  // The images its text shows: the store's for a workspace document, and the
  // document's own otherwise (imageLibrary.ts). Someone else's session is
  // looked at through their document, which this store may not have.
  const [imageClient] = useState(() =>
    trustedStoreUrl ? createTrustedStoreClient({ baseUrl: trustedStoreUrl }) : null,
  );
  const imagesWorkspaceId =
    workspaceSync.active && !activeSession?.ownsDocument
      ? (workspaceSync.workspace?.workspaceId ?? null)
      : null;
  const imageLibrary = useImageLibrary({
    client: imageClient,
    docId: imagesWorkspaceId ? openDocId : null,
    workspaceId: imagesWorkspaceId,
    images: imagesStore,
    editable: !workspaceSync.readOnly,
    showToast,
  });
  useMoveImagesToStore({
    client: imageClient,
    doc: openDoc.doc,
    docId: imagesWorkspaceId ? openDocId : null,
    ready: workspaceSync.status === 'saved' && !workspaceSync.readOnly,
  });

  // --- Live presentations --------------------------------------------------
  // Someone presenting a demo of this document, and following them. Through
  // the store for a workspace document, so that people who may only view it
  // can follow; among the browsers of a session otherwise.
  const live = useLivePresentation({
    storeUrl: trustedStoreUrl,
    docId: openDocId,
    inWorkspace: workspaceSync.active && workspaceSync.workspace !== null,
    readOnly: workspaceSync.readOnly,
    inSession: activeSession !== null,
    peers: presencePeers,
    broadcastPresence,
  });
  // Planning poker is held by the workspace's store, which is what keeps
  // the votes hidden until they are revealed. Outside a workspace there is
  // nowhere to hold it, and the Plan tab does not offer it. Nor while the
  // workspace's own view is over the document: that has a session of its own.
  const inWorkspace = workspaceSync.active && workspaceSync.workspace !== null;
  const pokerSource = useMemo(
    () =>
      inWorkspace && trustedStoreUrl && !workspacePageId
        ? {
            storeUrl: trustedStoreUrl,
            place: { docId: openDocId },
            readOnly: workspaceSync.readOnly,
          }
        : null,
    [inWorkspace, trustedStoreUrl, workspacePageId, openDocId, workspaceSync.readOnly],
  );
  // What GitLab says about the workspace tickets the document uses. Asked
  // only when the board or a ticket is opened (useMergeRequests).
  const planWorkspaceId = inWorkspace ? (workspaceSync.workspace?.workspaceId ?? null) : null;
  const planClient = useMemo(
    () =>
      planWorkspaceId && trustedStoreUrl
        ? createTrustedStoreClient({ baseUrl: trustedStoreUrl })
        : null,
    [planWorkspaceId, trustedStoreUrl],
  );
  const mergeRequests = useMergeRequests(planClient, planWorkspaceId);
  // What people said about the demos: kept by the store for a workspace
  // document, so that viewers can leave some, and in the document otherwise.
  const demoFeedback = useDemoFeedback({
    storeUrl: trustedStoreUrl,
    docId: openDocId,
    inWorkspace: workspaceSync.active && workspaceSync.workspace !== null,
    readOnly: workspaceSync.readOnly,
    demosStore,
    documentFeedback: demosSnapshot.feedback,
    authorName: presenceName,
  });
  // What people said about the requirement items: kept by the store for a
  // workspace document, so that viewers can take part, and in the document
  // otherwise. The views get a store that keeps an item's comments in step
  // with the item (deleting, converting).
  // The comment a notification points at, to bring into view.
  const [focusCommentId, setFocusCommentId] = useState<string | null>(null);
  const clearCommentFocus = useCallback(() => setFocusCommentId(null), []);
  const { comments: itemComments, guardedStore: guardedRequirementsStore } = useItemComments({
    storeUrl: trustedStoreUrl,
    docId: openDocId,
    inWorkspace: workspaceSync.active && workspaceSync.workspace !== null,
    readOnly: workspaceSync.readOnly,
    workspaceId: workspaceSync.workspace?.workspaceId ?? null,
    requirementsStore,
    documentComments: requirementsSnapshot.comments,
    authorName: presenceName,
    feedback: demoFeedback,
    focusCommentId,
    onFocusHandled: clearCommentFocus,
  });
  /** A requirement made from a piece of feedback; its id. */
  const promoteFeedback = useCallback(
    (item: FeedbackItem): string | null => {
      const type = requirementTypeForFeedback(requirementsStore.getSnapshot().itemTypes);
      if (!type) return null;
      const id = requirementsStore.addItem(type.id);
      requirementsStore.updateItem(id, requirementFromFeedback(item));
      showToast(`Requirement ${id} added`, 'success', 'It is in the Requirements tab.');
      return id;
    },
    [requirementsStore, showToast],
  );
  const liveOther = live?.state && !live.state.mine ? live.state : null;
  const [followingLive, setFollowingLive] = useState(false);
  const liveDemoTitle = liveOther
    ? demosSnapshot.demos.find((d) => d.id === liveOther.position.demoId)?.title
    : null;
  const [dismissedLive, setDismissedLive] = useState<string | null>(null);
  // One presentation, as far as dismissing its notice goes.
  const liveNotice = liveOther
    ? `${liveOther.presenterName}
${liveOther.position.demoId}`
    : null;
  useDocumentSessionJoin({
    session: workspaceSync.session,
    // The session code is set up before the hook above runs, so it
    // reaches that hook's answer through this ref.
    relayTokenRef: documentRelayToken,
    relayTokenProvider: trustedStoreUrl ? workspaceSync.relayTokenFor : null,
    openDocId,
    signalingUrls,
    activeSessionRef,
    autoJoinedRoomRef: autoJoinedRoom,
    startNewSession,
  });

  // The team: the workspace's, shared by every document in it, when this
  // document is in one; otherwise the document's own. Everything below -
  // the views, saving to a file, the SRD - reads whichever this gives.
  const { teamStore, teamSnapshot, teamScope, teamUndo, myMemberId, teamWorkspace, mergedMembers } =
    useWorkspaceTeam({
      storeUrl: trustedStoreUrl,
      docId: openDocId,
      doc: openDoc.doc,
      documentReady: openDoc.ready,
      documentTeamStore,
      rawDocumentTeamStore: openDoc.stores.team,
      rawDocumentRequirementsStore: openDoc.stores.requirements,
      workspace: workspaceSync.workspace,
      workspaceChecked: workspaceSync.checked,
      documentSynced: workspaceSync.status === 'saved',
      showToast,
    });

  // What the workspace marks its demos with. The workspace the document is
  // taken to be in, so that a demo is still marked while offline.
  const workspaceMarking = useWorkspaceMarking(imageClient, teamWorkspace?.workspaceId ?? null);

  // The schedule: likewise the workspace's - its program increments,
  // sprints and markers, which every document in it plans against - or the
  // document's own.
  const {
    programIncrementsStore,
    milestonesStore,
    scheduleOrigin,
    schedulePlacing,
    workUndo,
    workspaceItems,
    workspaceTickets,
  } = useWorkspaceWork({
    storeUrl: trustedStoreUrl,
    docId: openDocId,
    workspace: teamWorkspace,
    doc: openDoc.doc,
    documentReady: openDoc.ready,
    documentSynced: workspaceSync.status === 'saved',
    documentProgramIncrementsStore,
    documentMilestonesStore,
    rawDocumentRequirementsStore: openDoc.stores.requirements,
    documentMetaStore: openDoc.stores.meta,
    teamStore,
    mergedMembers,
    showToast,
  });

  // Where the plan comes from (planSource.ts): what the Plan tab and the
  // Requirements view read and write, decided here and nowhere else.
  // The document's items, with the workspace's own laid over the copies
  // the document keeps of them (workspaceItemsStore.ts).
  const planRequirements = useMemo(
    () =>
      withItemTemplates(
        withWorkspaceItems(guardedRequirementsStore, workspaceItems),
        () => teamStore.getSnapshot().settings.itemTemplates,
      ),
    [guardedRequirementsStore, workspaceItems, teamStore],
  );
  const plan = useMemo(
    () =>
      documentPlanSource({
        requirements: planRequirements,
        programIncrements: programIncrementsStore,
        milestones: milestonesStore,
        team: teamStore,
        teamOrigin: teamScope ? 'workspace' : 'document',
        scheduleOrigin,
      }),
    [
      planRequirements,
      programIncrementsStore,
      milestonesStore,
      teamStore,
      teamScope,
      scheduleOrigin,
    ],
  );
  const planNow = usePlanSnapshot(plan);
  // The placement dialog, once closed with "Not now", stays closed until
  // the document is opened again.
  const [placingFor, setPlacingFor] = useState<unknown>(null);
  const programIncrementsSnapshot = planNow.programIncrements;
  const milestonesSnapshot = planNow.milestones;

  const { durabilitySignals, resumableSession, activeDocId } = useDocumentPersistence({
    fileSaving,
    workspaceSync,
    documentStore,
    activeSession,
    openDocId,
    title,
    scenarios,
    diagramSnapshot,
    requirementsSnapshot,
    programIncrementsSnapshot,
    teamSnapshot,
    milestonesSnapshot,
    srdSnapshot,
    demosSnapshot,
    imagesStore,
    imageLibrary,
    sessionPersistence,
    presencePeers,
  });

  // --- Diagram level, selection, scenarios and views ----------------------
  const {
    path,
    setPath,
    selectedNodeIds,
    setSelectedNodeIds,
    selectedEdgeIds,
    setSelectedEdgeIds,
    breadcrumbLabels,
  } = useDiagramSelection({ activeSession, broadcastPresence, diagramSnapshot });

  const {
    setActiveScenarioId,
    setActiveStepIndex,
    isPresenting,
    setIsPresenting,
    activeStepId,
    setActiveStepId,
    activeScenario,
    onCreateScenario,
    onRenameScenario,
    onDeleteScenario,
    onDuplicateScenario,
    onSelectScenario,
    onSelectStep,
    onAddStep,
    onAddSelectionToStep,
    onRemoveSelectionFromStep,
    onUpdateStep,
    onDeleteStep,
    onDuplicateStep,
    onMoveStep,
    previewFocus,
    onStartPresenting,
    onExitPresenting,
    onPresentNext,
    onPresentPrev,
    presentation,
  } = useScenarios({
    scenarios,
    setScenarios,
    path,
    setPath,
    selectedNodeIds,
    selectedEdgeIds,
    setSelectedNodeIds,
    setSelectedEdgeIds,
  });

  const {
    viewMode,
    setViewMode,
    planChartMode,
    openPlan,
    openPlanSection,
    diagramTree,
    setFocusedItemId,
    pendingRequirementFocus,
    onFocusRequirementHandled,
    onNavigateToRequirement,
    pendingNodeFocus,
    onFocusNodeHandled,
    onNavigateToNode,
    onCreateLinkedNode,
  } = useViewNavigation({
    activeSession,
    broadcastPresence,
    diagramSnapshot,
    diagramStore,
    setPath,
    setSelectedNodeIds,
    setSelectedEdgeIds,
  });
  // Stable, so the export menu's props do not change identity per render.
  const openSrdView = useCallback(() => setViewMode('srd'), [setViewMode]);

  const [isScenarioPanelOpen, setIsScenarioPanelOpen] = useState(false);
  const [exportScenarioId, setExportScenarioId] = useState<string | null>(null);
  const closeScenarioExport = useCallback(() => setExportScenarioId(null), []);
  const [isLibraryModalOpen, setIsLibraryModalOpen] = useState(false);
  const [isSelectMode, setIsSelectMode] = useState(false);
  const [isPaletteCollapsed, setIsPaletteCollapsed] = useState(false);
  const {
    isInspectorCollapsed,
    isInspectorPeeking,
    isInspectorShown,
    inspectorPanelRef,
    onEditDetails,
    onToggleInspector,
  } = useInspectorPeek({ setSelectedNodeIds, setSelectedEdgeIds });
  // Per person, like the minimap: see canvasPrefs.ts.
  const [showUnwiredPorts, setShowUnwiredPorts] = useState(loadShowUnwiredPorts);
  const onToggleUnwiredPorts = useCallback(() => {
    setShowUnwiredPorts((shown) => {
      saveShowUnwiredPorts(!shown);
      return !shown;
    });
  }, []);

  // --- Canvas editing -----------------------------------------------------
  const {
    nodes,
    edges,
    portNodes,
    unwiredPortCount,
    onNodesChange,
    onEdgesChange,
    onConnect,
    onAddNode,
    onAddGroup,
    onAddText,
    onAddShape,
    onAddCode,
    onReparentNode,
    onAdoptIntoGroup,
    onUpdateNode,
    onUpdateNodes,
    onSetLocked,
    onGroup,
    onUngroup,
    onArrange,
    onZOrderCommand,
    onUpdateEdge,
    onUpdateEdges,
    onReconnectEdge,
    onAddEdgeWaypoint,
    onMoveEdgeWaypoint,
    onPreviewEdgeLabel,
    onEndEdgeGesture,
    onRemoveEdgeWaypoint,
    onClearEdgeWaypoints,
    onDeleteNode,
    onDeleteEdge,
    onDeleteSelection,
    onDrillInto,
    onNavigateToRoot,
    onNavigateToPathIndex,
  } = useCanvasEditing({
    diagramStore,
    diagramSnapshot,
    undo,
    activeSession,
    presencePeers,
    broadcastPresence,
    path,
    setPath,
    selectedNodeIds,
    setSelectedNodeIds,
    selectedEdgeIds,
    setSelectedEdgeIds,
    isPresenting,
    setActiveStepId,
    showUnwiredPorts,
  });

  const { onCopy, onPaste, onDuplicate, onSaveFragment, onInsertFragment } = useClipboard({
    nodes,
    edges,
    selectedNodeIds,
    diagramStore,
    path,
    setSelectedNodeIds,
    setSelectedEdgeIds,
  });

  // Saving a fragment says where it went, since nothing on the canvas
  // changes; read only by the right-click menu, like onDuplicate.
  const onSaveFragmentWithToast = useCallback(
    (nodeIds: string[], name: string) => {
      const result = onSaveFragment(nodeIds, name);
      if (result.ok) {
        showToast(`Saved "${result.fragment.name}" to Fragments in the palette`);
      } else if (result.reason === 'too-large') {
        showToast('That selection is too large to save as a fragment', 'error');
      } else if (result.reason === 'storage') {
        showToast('The fragment could not be saved in this browser', 'error');
      }
    },
    [onSaveFragment, showToast],
  );

  const { copiedStyle, onCopyStyle, onPasteStyle } = useStyleClipboard({
    nodes,
    edges,
    onUpdateNodes,
    onUpdateEdges,
  });

  // One pair of buttons over the document and, in a workspace, its team.
  const undoButtons = useMemo(
    () => combineUndo(undo, teamUndo, workUndo),
    [undo, teamUndo, workUndo],
  );

  // The workspace's security record, to look at: open only while a release
  // or a demo shows it, since the store holds a read open for each record
  // followed and a browser has few to give (heldReads.ts).
  const [securityHolds, setSecurityHolds] = useState(0);
  const holdSecurity = useCallback(() => {
    setSecurityHolds((count) => count + 1);
    return () => setSecurityHolds((count) => count - 1);
  }, []);
  const { store: securityStore } = useWorkspaceSecurity({
    client: imageClient,
    workspaceId:
      teamWorkspace?.confirmed && (securityHolds > 0 || viewMode === 'demos' || followingLive)
        ? teamWorkspace.workspaceId
        : null,
    readOnly: true,
    onRefused: refuseNothing,
  });
  const securityRecord = useSyncExternalStore(
    securityStore ? securityStore.subscribe : neverChanges,
    securityStore ? securityStore.getSnapshot : noSecurity,
  );
  const isInWorkspace = teamWorkspace !== null;
  const securitySource = useMemo<SecuritySource | null>(
    () =>
      isInWorkspace
        ? {
            store: securityStore,
            team: teamSnapshot,
            merged: mergedMembers,
            requirements: null,
            hold: holdSecurity,
          }
        : null,
    [isInWorkspace, securityStore, teamSnapshot, mergedMembers, holdSecurity],
  );

  // What a demo's plan segments show: the plan as it stands, never a copy.
  const demoPlan = useMemo<PlanSources>(
    () => ({
      requirements: planNow.requirements,
      programIncrements: programIncrementsSnapshot,
      milestones: milestonesSnapshot,
      team: teamSnapshot,
      security: securityRecord,
      today: planToday(),
    }),
    [
      planNow.requirements,
      programIncrementsSnapshot,
      milestonesSnapshot,
      teamSnapshot,
      securityRecord,
    ],
  );
  const canUndo = useSyncExternalStore(undoButtons.subscribe, undoButtons.canUndo);
  const canRedo = useSyncExternalStore(undoButtons.subscribe, undoButtons.canRedo);

  const onUndo = useCallback(() => {
    if (isPresenting) return;
    undoButtons.undo();
    setSelectedNodeIds([]);
    setSelectedEdgeIds([]);
  }, [isPresenting, undoButtons, setSelectedNodeIds, setSelectedEdgeIds]);

  const onRedo = useCallback(() => {
    if (isPresenting) return;
    undoButtons.redo();
    setSelectedNodeIds([]);
    setSelectedEdgeIds([]);
  }, [isPresenting, undoButtons, setSelectedNodeIds, setSelectedEdgeIds]);

  useKeyboardShortcuts({
    isPresenting,
    // The diagram's keys are not for a page shown over it.
    viewMode: workspacePageId ? 'requirements' : viewMode,
    selectedNodeIds,
    selectedEdgeIds,
    onDeleteSelection,
    onCopy,
    onPaste,
    onUndo,
    onRedo,
    onPresentNext,
    onPresentPrev,
    onExitPresenting,
    onDuplicate,
    onGroup,
    onUngroup,
    onCopyStyle,
    onPasteStyle,
  });

  // "Jump to" (Ctrl+K): what it opens with, or null while it is closed. The
  // workspace's view has one of its own.
  const [jumpQuery, setJumpQuery] = useState<string | null>(null);
  const openJump = useCallback(() => setJumpQuery(''), []);
  const closeJump = useCallback(() => setJumpQuery(null), []);
  const [vulnerabilityId, setVulnerabilityId] = useState<string | null>(null);
  const openWorkspaceItem = useCallback(
    (itemId: string | null) => {
      setWorkspacePageItemId(itemId);
      setWorkspacePageId(teamWorkspace?.workspaceId ?? null);
    },
    [teamWorkspace?.workspaceId],
  );
  useJumpShortcut({
    enabled: !isPresenting && !(trustedStoreUrl && workspacePageId),
    isOpen: jumpQuery !== null,
    onOpen: openJump,
    onClose: closeJump,
  });

  // --- Files and exports --------------------------------------------------
  const {
    fileInputRef,
    onNew,
    onSave,
    timedCopies,
    setTimedCopies,
    onChooseFile,
    onOverwriteFile,
    onReloadFromFile,
    onExportPng,
    onExportSvg,
    onExportRequirementsMarkdown,
    onLoadClick,
    onFileSelected,
  } = useFileActions({
    openDocumentInTab,
    fileSaving,
    openDoc,
    activeDoc,
    undo,
    showToast,
    title,
    scenarios,
    nodes,
    diagramSnapshot,
    requirementsSnapshot,
    programIncrementsSnapshot,
    teamSnapshot,
    milestonesSnapshot,
    srdSnapshot,
    demosSnapshot,
    imagesStore,
    imageLibrary,
    setPath,
    setActiveScenarioId,
    setActiveStepIndex,
    setIsPresenting,
  });

  /**
   * WS13-R11: leaving when nobody else here holds a saved copy needs an
   * explicit confirmation that says what that means.
   */
  const [isLeaveGuardOpen, setIsLeaveGuardOpen] = useState(false);
  const requestLeave = useCallback(() => {
    if (isSoleReplicaHolder(durabilitySignals)) setIsLeaveGuardOpen(true);
    else leaveSession();
  }, [durabilitySignals, leaveSession]);

  usePerfHarnessBridge({
    diagramStore,
    setPath,
    setSelectedNodeIds,
    setSelectedEdgeIds,
    setActiveSession,
    signalingUrls,
    iceServers,
    leaveSession,
    activeDoc,
  });

  // --- Render -------------------------------------------------------------
  const selectedNodeId = selectedNodeIds[0] ?? null;
  const selectedEdgeId = selectedEdgeIds[0] ?? null;
  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null;
  const selectedEdge = edges.find((e) => e.id === selectedEdgeId) ?? null;
  // Every selected item, for the multi-selection Inspector - only worked
  // out when there's more than one, which is the only time it's read.
  const isMultiSelection = selectedNodeIds.length + selectedEdgeIds.length > 1;
  const selectedNodes = useMemo(
    () => (isMultiSelection ? nodes.filter((n) => selectedNodeIds.includes(n.id)) : []),
    [isMultiSelection, nodes, selectedNodeIds],
  );
  const selectedEdges = useMemo(
    () => (isMultiSelection ? edges.filter((e) => selectedEdgeIds.includes(e.id)) : []),
    [isMultiSelection, edges, selectedEdgeIds],
  );
  const multiSelectionActions = useMemo<MultiSelectionActions>(
    () => ({
      onUpdateNodes,
      onUpdateEdges,
      onSetLocked,
      onGroup,
      onUngroup,
      onDeleteSelection,
      onArrange,
    }),
    [onUpdateNodes, onUpdateEdges, onSetLocked, onGroup, onUngroup, onDeleteSelection, onArrange],
  );
  // Only ever read by the right-click menu, which Canvas renders while it's
  // open - so this changing identity never reaches a node or edge.
  const canvasContextActions = useMemo<CanvasContextActions>(
    () => ({
      onUpdateNodes,
      onUpdateEdges,
      onDuplicate,
      onSaveFragment: onSaveFragmentWithToast,
      onGroup,
      onUngroup,
      onSetLocked,
      onCopyStyle,
      onPasteStyle,
      copiedStyle,
      requirements: requirementsSnapshot,
      onArrange,
      // The scenario panel takes the Inspector's place while it is open.
      onEditDetails: isScenarioPanelOpen ? undefined : onEditDetails,
    }),
    [
      onUpdateNodes,
      onUpdateEdges,
      onDuplicate,
      onSaveFragmentWithToast,
      onGroup,
      onUngroup,
      onSetLocked,
      onCopyStyle,
      onPasteStyle,
      copiedStyle,
      requirementsSnapshot,
      onArrange,
      isScenarioPanelOpen,
      onEditDetails,
    ],
  );
  const unwiredPorts = useMemo(
    () => ({ count: unwiredPortCount, shown: showUnwiredPorts, onToggle: onToggleUnwiredPorts }),
    [unwiredPortCount, showUnwiredPorts, onToggleUnwiredPorts],
  );
  const onCanvasProfilerRender: ProfilerOnRenderCallback = useCallback(
    (_id, _phase, actualDuration) => {
      recordCommit(actualDuration);
    },
    [],
  );

  const canvasElement = (
    <Canvas
      nodes={nodes}
      edges={edges}
      portNodes={portNodes}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      peers={
        !activeSession
          ? []
          : presencePeers.map((p) => {
              const onSamePath = p.diagramPath === path.join('/');
              const shouldShowCursor = showPeerCursors && onSamePath;
              return p.cursor === null || shouldShowCursor ? p : { ...p, cursor: null };
            })
      }
      onCursorMove={onCursorMove}
      onConnect={onConnect}
      onAddNode={onAddNode}
      onAddGroup={onAddGroup}
      onAddText={onAddText}
      onAddShape={onAddShape}
      onAddCode={onAddCode}
      onInsertFragment={onInsertFragment}
      onUpdateNode={onUpdateNode}
      onUpdateEdge={onUpdateEdge}
      onReconnectEdge={onReconnectEdge}
      onAddEdgeWaypoint={onAddEdgeWaypoint}
      onMoveEdgeWaypoint={onMoveEdgeWaypoint}
      onEndEdgeGesture={onEndEdgeGesture}
      onPreviewEdgeLabel={onPreviewEdgeLabel}
      onRemoveEdgeWaypoint={onRemoveEdgeWaypoint}
      onReparentNode={onReparentNode}
      onAdoptIntoGroup={onAdoptIntoGroup}
      onZOrderCommand={onZOrderCommand}
      presentation={presentation}
      viewOnly={viewOnlyIn !== null}
      previewFocus={previewFocus}
      focusNodeId={pendingNodeFocus}
      onFocusHandled={onFocusNodeHandled}
      onPresentNext={onPresentNext}
      onPresentPrev={onPresentPrev}
      onExitPresenting={onExitPresenting}
      breadcrumbLabels={breadcrumbLabels}
      onDrillInto={onDrillInto}
      onNavigateToRoot={onNavigateToRoot}
      onNavigateToPathIndex={onNavigateToPathIndex}
      isSelectMode={isSelectMode}
      onToggleSelectMode={() => setIsSelectMode((v) => !v)}
      contextActions={canvasContextActions}
      unwiredPorts={unwiredPorts}
    />
  );

  const getDocumentState = useCallback(() => Y.encodeStateAsUpdate(openDoc.doc), [openDoc.doc]);
  // The Inspector's "Linked document" picker reads the catalog on demand:
  // this browser's documents and, where there is a store, the workspaces'
  // (see linkableDocuments.ts). Either source failing leaves the other's
  // documents available - the field is a convenience, and the Documents
  // dialog is where storage problems are reported. The client is created
  // once, and only the first time a node is inspected.
  const workspaceReader = useRef<ReturnType<typeof createTrustedStoreClient> | null>(null);
  const listStoredDocuments = useCallback(
    () =>
      listLinkableDocuments({
        listLocal: () =>
          documentStore.listDocuments().then((result) => (result.ok ? result.value : [])),
        listWorkspace: trustedStoreUrl
          ? () => {
              workspaceReader.current ??= createTrustedStoreClient({ baseUrl: trustedStoreUrl });
              return listWorkspaceDocuments(workspaceReader.current);
            }
          : undefined,
      }),
    [documentStore, trustedStoreUrl],
  );
  // Going to an item: from a link to it, or a notification.
  const goToItem = useItemTarget({
    items: requirementsSnapshot.items,
    documentReady: openDoc.ready,
    hasStore: trustedStoreUrl !== null && openDocId !== DEFAULT_DOCUMENT_ID,
    storeSettled:
      workspaceSync.checked && (!workspaceSync.active || workspaceSync.status === 'saved'),
    signedOut: isOidcAvailable && storeIdentity === null,
    onNavigateToRequirement,
    onShowComment: setFocusCommentId,
    showToast,
  });
  const openNotification = useCallback(
    (notification: Notification) => {
      if (notification.kind === 'gitlab-token') {
        setWorkspaceSettings({ workspaceId: notification.workspaceId, section: 'gitlab' });
      } else if (notification.kind !== 'mention' || notification.docId === null) {
        setWorkspacePageCommentId(notification.kind === 'mention' ? notification.commentId : null);
        setWorkspacePageItemId(notification.itemId);
        setWorkspacePageId(notification.workspaceId);
      } else if (notification.docId === openDocId) {
        // From the workspace's view, which is over the document.
        setWorkspacePageId(null);
        goToItem(notification);
      } else {
        window.location.assign(notificationHref(window.location.href, notification));
      }
    },
    [openDocId, goToItem],
  );
  // A link to a workspace's item, in an editor that has no store to ask.
  useEffect(() => {
    if (!workspacePageItemId || trustedStoreUrl) return;
    const frame = requestAnimationFrame(() => {
      showToast(
        `${workspacePageItemId} cannot be opened`,
        'info',
        'It is in a workspace, and this editor is not connected to a store.',
      );
      onWorkspacePageItemHandled();
    });
    return () => cancelAnimationFrame(frame);
  }, [workspacePageItemId, trustedStoreUrl, showToast, onWorkspacePageItemHandled]);
  const sharedWorkspaceId = workspaceSync.workspace?.workspaceId ?? null;
  const itemPlace = useMemo(
    () => ({ docId: openDocId, workspaceId: sharedWorkspaceId }),
    [openDocId, sharedWorkspaceId],
  );

  const handleOpenWorkspaceDocument = useCallback(
    (docId: string) => {
      setIsDocumentManagerOpen(false);
      setWorkspaceSettings(null);
      openDocumentInTab(docId);
    },
    [openDocumentInTab],
  );

  const openDocumentManager = useCallback(() => setIsDocumentManagerOpen(true), []);
  const openAdministration = useCallback(() => setIsAdministering(true), []);
  const closeAdministration = useCallback(() => setIsAdministering(false), []);
  const closeWorkspacePage = useCallback(() => setWorkspacePageId(null), []);
  const chooseLanding = useCallback(
    (opensHere: boolean, name: string) => {
      const next = opensHere && workspacePageId ? { workspaceId: workspacePageId, name } : null;
      writeLanding(next);
      setLanding(next);
    },
    [workspacePageId],
  );
  const closeWorkspaceSettings = useCallback(() => setWorkspaceSettings(null), []);

  const planSection = planSectionFor(viewMode, planChartMode);
  // The team's statuses, for everything that shows one (workflowContext.ts).
  const workflow = useMemo(() => workflowOf(teamSnapshot.settings), [teamSnapshot.settings]);

  // Promoting the whole document: every ticket and epic it has of its own.
  const documentPromotion = useMemo(() => {
    if (!workspaceTickets?.editable) return undefined;
    return {
      count: allPromotable(requirementsSnapshot).length,
      promote: () => {
        promoteAllAfterAsking(workspaceTickets, requirementsSnapshot);
      },
    };
  }, [workspaceTickets, requirementsSnapshot]);

  // A release goes into one of the document's demos, and Jump to opens one.
  const { documentDemos, demoToOpen } = useDocumentDemosOf({
    store: demosStore,
    demos: demosSnapshot,
    canEdit: viewOnlyIn === null,
    showTab: useCallback(() => setViewMode('demos'), [setViewMode]),
  });

  return (
    <TeamProviders
      myMemberId={myMemberId}
      workflow={workflow}
      workspaceTickets={workspaceTickets}
      markers={planNow.milestones}
      demos={documentDemos}
      itemPlace={itemPlace}
      itemTemplates={teamSnapshot.settings.itemTemplates}
      images={imageLibrary}
      mergeRequests={mergeRequests}
      marking={workspaceMarking}
      canEdit={viewOnlyIn === null}
      security={securitySource}
    >
      <div className="app">
        {appVersion && <div className="app-version">{appVersion}</div>}
        {!isPresenting && (
          <Toolbar
            title={title}
            onTitleChange={setTitle}
            viewOnlyIn={viewOnlyIn}
            onNew={onNew}
            onOpenDocuments={() => setIsDocumentManagerOpen(true)}
            onSave={onSave}
            onLoadClick={onLoadClick}
            isScenarioPanelOpen={isScenarioPanelOpen}
            onToggleScenarioPanel={() => setIsScenarioPanelOpen((v) => !v)}
            onExportPng={onExportPng}
            onExportSvg={onExportSvg}
            onOpenSrd={openSrdView}
            canExport={nodes.length > 0}
            onUndo={onUndo}
            onRedo={onRedo}
            canUndo={canUndo}
            canRedo={canRedo}
            viewMode={viewMode}
            onSetViewMode={setViewMode}
            onOpenPlan={openPlan}
            onJump={openJump}
            onExportRequirementsMarkdown={onExportRequirementsMarkdown}
            canExportRequirements={requirementsSnapshot.items.length > 0}
            onManageLibraries={() => setIsLibraryModalOpen(true)}
            durabilityIndicator={
              <DurabilityIndicator
                signals={durabilitySignals}
                onExport={onSave}
                onChooseFile={onChooseFile}
                onResumeFile={() => void fileSaving.resume()}
                onReloadFromFile={() => void onReloadFromFile()}
                onOverwriteFile={onOverwriteFile}
                onStopFile={
                  fileSaving.fileName && !activeSession?.ownsDocument
                    ? () => void fileSaving.detach()
                    : undefined
                }
                fileName={activeSession?.ownsDocument ? null : fileSaving.fileName}
                isOidcAvailable={isOidcAvailable}
                onLoginOidc={!storeIdentity && isOidcAvailable ? handleLoginOidc : undefined}
                isLoggedIn={storeIdentity !== null}
                onAddToWorkspace={
                  trustedStoreUrl && storeIdentity !== null && !workspaceSync.active
                    ? () => setIsLocationMenuOpen(true)
                    : undefined
                }
              />
            }
            accountMenu={
              <>
                {trustedStoreUrl && storeIdentity !== null && (
                  <NotificationsMenu storeUrl={trustedStoreUrl} onOpen={openNotification} />
                )}
                <AccountMenu
                  onSignIn={!storeIdentity && isOidcAvailable ? handleLoginOidc : undefined}
                  signedInAs={storeIdentity ? (signedInName ?? storeIdentity.subject) : null}
                  onSignOut={handleLogout}
                />
              </>
            }
            locationSwitcher={
              <LocationSwitcher
                workspaceName={workspaceSync.workspace?.name ?? null}
                workspaceId={workspaceSync.workspace?.workspaceId ?? null}
                storeUrl={trustedStoreUrl}
                library={documentLibrary}
                currentDocId={openDocId}
                currentTitle={title}
                getDocumentState={getDocumentState}
                isInSession={!!activeSession && !activeSession.autoJoined}
                isOpen={isLocationMenuOpen}
                onOpenChange={setIsLocationMenuOpen}
                onOpenDocument={handleOpenWorkspaceDocument}
                onNewDocument={onNew}
                onSignIn={!storeIdentity && isOidcAvailable ? handleLoginOidc : undefined}
                onOpenStorage={openDocumentManager}
                onOpenWorkspaceSettings={openWorkspaceSettings}
                onOpenWorkspacePage={setWorkspacePageId}
                onOpenAdministration={openAdministration}
                promotion={documentPromotion}
              />
            }
            // A workspace session does not lock the document: see
            // ActiveCollabSession.autoJoined.
            isInSession={!!activeSession && !activeSession.autoJoined}
            collabPanel={
              <CollabPanel
                signalingConfigured={signalingUrls.length > 0}
                signalingUrlsInput={signalingUrlsInput}
                onSignalingUrlsInputChange={setSignalingUrlsInput}
                buildTimeSignalingDefault={buildTimeSignalingDefault}
                iceServersInput={iceServersInput}
                onIceServersInputChange={setIceServersInput}
                buildTimeIceServersDefault={buildTimeIceServersDefault}
                activeSession={
                  activeSession
                    ? {
                        roomName: activeSession.roomName,
                        password: activeSession.password,
                        isSynced: () => activeSession.session.isSynced(),
                        relayConnected,
                        peers: presencePeers,
                      }
                    : null
                }
                workspace={
                  workspaceSync.workspace
                    ? {
                        name: workspaceSync.workspace.name,
                        onManage: () =>
                          sharedWorkspaceId &&
                          setWorkspaceSettings({
                            workspaceId: sharedWorkspaceId,
                            section: 'members',
                          }),
                      }
                    : null
                }
                displayName={presenceName}
                onDisplayNameChange={onDisplayNameChange}
                showPeerCursors={showPeerCursors}
                onShowPeerCursorsChange={setShowPeerCursors}
                onStartSession={startNewSession}
                resumableRoom={resumableSession?.room ?? null}
                onResumeSession={
                  resumableSession
                    ? () => startNewSession(resumableSession.key, resumableSession.room)
                    : undefined
                }
                onJoinSession={joinSession}
                onLeaveSession={requestLeave}
                onCopyLink={() => showToast('Session link copied to clipboard')}
              />
            }
          />
        )}
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,application/zip,.zip"
          style={{ display: 'none' }}
          onChange={onFileSelected}
        />
        <div className="app__body">
          {viewMode === 'diagram' && (
            <>
              {!isPresenting && !isScenarioPanelOpen && (
                <div
                  className={`app__sidebar-wrap app__sidebar-wrap--left${isPaletteCollapsed ? ' is-collapsed' : ''}`}
                >
                  <Palette
                    collapsed={isPaletteCollapsed}
                    onCollapsedChange={setIsPaletteCollapsed}
                  />
                </div>
              )}
              <div className="app__canvas-column" style={{ position: 'relative' }}>
                <ReactFlowProvider>
                  {isPerfInstrumentationActive() ? (
                    <Profiler id="CanvasProfiler" onRender={onCanvasProfilerRender}>
                      {canvasElement}
                    </Profiler>
                  ) : (
                    canvasElement
                  )}
                </ReactFlowProvider>
              </div>
              {!isPresenting && (
                <div
                  ref={inspectorPanelRef}
                  className={`app__sidebar-wrap app__sidebar-wrap--right${
                    !isScenarioPanelOpen && !isInspectorShown ? ' is-collapsed' : ''
                  }`}
                >
                  {isScenarioPanelOpen ? (
                    <ScenarioPanel
                      scenarios={scenarios}
                      activeScenarioId={activeScenario?.id ?? null}
                      onSelectScenario={onSelectScenario}
                      onCreateScenario={onCreateScenario}
                      onRenameScenario={onRenameScenario}
                      onDeleteScenario={onDeleteScenario}
                      onDuplicateScenario={onDuplicateScenario}
                      onAddStep={onAddStep}
                      onAddSelectionToStep={onAddSelectionToStep}
                      onRemoveSelectionFromStep={onRemoveSelectionFromStep}
                      onUpdateStep={onUpdateStep}
                      onDeleteStep={onDeleteStep}
                      onDuplicateStep={onDuplicateStep}
                      onMoveStep={onMoveStep}
                      onPresent={onStartPresenting}
                      onExport={setExportScenarioId}
                      selectedNodeIds={selectedNodeIds}
                      selectedEdgeIds={selectedEdgeIds}
                      activeStepId={activeStepId}
                      onSelectStep={onSelectStep}
                      diagramNodes={diagramSnapshot.nodes}
                      currentPath={path}
                      onClose={() => {
                        setIsScenarioPanelOpen(false);
                        setActiveStepId(null);
                      }}
                    />
                  ) : (
                    <>
                      <button
                        type="button"
                        className="app__sidebar-toggle app__sidebar-toggle--right"
                        onClick={onToggleInspector}
                        title={
                          isInspectorPeeking
                            ? 'Keep the inspector open'
                            : isInspectorCollapsed
                              ? 'Show inspector'
                              : 'Hide inspector'
                        }
                        aria-label={
                          isInspectorPeeking
                            ? 'Keep the inspector open'
                            : isInspectorCollapsed
                              ? 'Show inspector'
                              : 'Hide inspector'
                        }
                      >
                        {isInspectorCollapsed ? (
                          <ChevronLeft size={13} />
                        ) : (
                          <ChevronRight size={13} />
                        )}
                      </button>
                      {isInspectorShown && (
                        <Inspector
                          selectedNode={selectedNode}
                          selectedEdge={selectedEdge}
                          onUpdateNode={onUpdateNode}
                          onUpdateEdge={onUpdateEdge}
                          onClearEdgeWaypoints={onClearEdgeWaypoints}
                          onRemoveEdgeWaypoint={onRemoveEdgeWaypoint}
                          onDeleteNode={onDeleteNode}
                          onDeleteEdge={onDeleteEdge}
                          onDrillInto={onDrillInto}
                          requirements={requirementsSnapshot}
                          onNavigateToRequirement={onNavigateToRequirement}
                          onZOrderCommand={onZOrderCommand}
                          currentDocId={openDocId}
                          listDocuments={listStoredDocuments}
                          selectedNodes={selectedNodes}
                          selectedEdges={selectedEdges}
                          multiSelection={multiSelectionActions}
                        />
                      )}
                    </>
                  )}
                </div>
              )}
            </>
          )}
          {viewMode === 'requirements' && (
            <RequirementsView
              requirementsStore={plan.requirements}
              comments={itemComments}
              programIncrements={planNow.programIncrements}
              team={planNow.team}
              milestones={planNow.milestones}
              diagramRoot={diagramTree}
              onNavigateToNode={onNavigateToNode}
              onCreateLinkedNode={onCreateLinkedNode}
              focusItemId={pendingRequirementFocus}
              onFocusHandled={onFocusRequirementHandled}
              peers={
                activeSession ? presencePeers.filter((p) => p.viewMode === 'requirements') : []
              }
              onFocusedItemChange={setFocusedItemId}
              documentId={activeDocId}
              onSearchEverywhere={setJumpQuery}
            />
          )}
          {planSection && (
            // One column for the whole Plan tab: its section links, then
            // whichever section is showing. The sections are unchanged
            // children; only the wrapper is new.
            <div className="plan-view">
              <PlanNav section={planSection} onSelect={openPlanSection} />
              {viewMode === 'timeline' && (
                <TimelineView
                  programIncrementsStore={plan.programIncrements}
                  requirementsStore={plan.requirements}
                  comments={itemComments}
                  milestonesStore={plan.milestones}
                  team={planNow.team}
                  diagramRoot={diagramTree}
                  onNavigateToNode={onNavigateToNode}
                  onCreateLinkedNode={onCreateLinkedNode}
                  onNavigateToRequirement={onNavigateToRequirement}
                  peers={
                    activeSession ? presencePeers.filter((p) => p.viewMode === 'timeline') : []
                  }
                  onFocusedItemChange={setFocusedItemId}
                  chartMode={planChartMode}
                  documentId={activeDocId}
                  pokerSource={pokerSource}
                />
              )}
              {viewMode === 'team' && (
                <TeamView
                  teamStore={plan.team}
                  programIncrementsStore={plan.programIncrements}
                  requirements={planNow.requirements}
                  scope={teamScope}
                />
              )}
              {viewMode === 'features' && (
                <FeaturesView
                  requirements={planNow.requirements}
                  programIncrements={planNow.programIncrements}
                  milestones={planNow.milestones}
                  team={planNow.team}
                  onUpdateItem={viewOnlyIn === null ? plan.requirements.updateItem : undefined}
                  onOpenItem={onNavigateToRequirement}
                />
              )}
              {viewMode === 'dependencies' && (
                <BreakdownView
                  requirementsStore={plan.requirements}
                  comments={itemComments}
                  documentId={activeDocId}
                  canEdit={viewOnlyIn === null}
                  showToast={showToast}
                  programIncrements={planNow.programIncrements}
                  milestones={planNow.milestones}
                  team={planNow.team}
                  diagramRoot={diagramTree}
                  onNavigateToNode={onNavigateToNode}
                  onCreateLinkedNode={onCreateLinkedNode}
                  onNavigateToRequirement={onNavigateToRequirement}
                />
              )}
            </div>
          )}
          {viewMode === 'demos' && (
            <Suspense fallback={null}>
              <DemosView
                key={demoToOpen?.times ?? 0}
                demosStore={demosStore}
                demos={demosSnapshot}
                initialDemoId={demoToOpen?.demoId}
                initialSegmentId={demoToOpen?.segmentId}
                scenarios={scenarios}
                plan={demoPlan}
                diagramSnapshot={diagramSnapshot}
                documentTitle={title}
                readOnly={viewOnlyIn !== null}
                live={live}
                feedback={demoFeedback}
                onPromoteFeedback={promoteFeedback}
                showToast={showToast}
              />
            </Suspense>
          )}
          {viewMode === 'srd' && (
            <Suspense fallback={null}>
              <SrdView
                srdStore={srdStore}
                title={title}
                diagramSnapshot={diagramSnapshot}
                // With the workspace's own items in place of the document's
                // copies of them, which have no description.
                requirementsSnapshot={planNow.requirements}
                milestonesSnapshot={milestonesSnapshot}
                programIncrementsSnapshot={programIncrementsSnapshot}
                teamSnapshot={teamSnapshot}
              />
            </Suspense>
          )}
        </div>
        {schedulePlacing && placingFor !== schedulePlacing.adoption && (
          <SchedulePlacementModal
            placing={schedulePlacing}
            onClose={() => setPlacingFor(schedulePlacing.adoption)}
          />
        )}
        <LeaveGuardDialog
          isOpen={isLeaveGuardOpen}
          onStay={() => setIsLeaveGuardOpen(false)}
          onExportAndLeave={() => {
            onSave();
            setIsLeaveGuardOpen(false);
            leaveSession();
          }}
          onLeave={() => {
            setIsLeaveGuardOpen(false);
            leaveSession();
          }}
        />
        <DocumentManager
          isOpen={isDocumentManagerOpen}
          onClose={() => setIsDocumentManagerOpen(false)}
          library={documentLibrary}
          currentDocId={openDocId}
          onRenameCurrent={setTitle}
          timedCopies={timedCopies}
          onTimedCopiesChange={setTimedCopies}
          storeConnection={
            <StoreConnection storeUrl={storeUrl} unsupported={storeMode === 'outdated'} />
          }
          onOpenDocument={openDocumentInTab}
          onNewDocument={onNew}
        />
        {trustedStoreUrl && workspaceSettings && (
          <WorkspaceSettingsModal
            storeUrl={trustedStoreUrl}
            key={`${workspaceSettings.workspaceId}:${workspaceSettings.section ?? ''}`}
            workspaceId={workspaceSettings.workspaceId}
            section={workspaceSettings.section}
            currentDocId={openDocId}
            onOpenDocument={handleOpenWorkspaceDocument}
            onClose={closeWorkspaceSettings}
          />
        )}
        <ExportImagesDialog />
        {trustedStoreUrl && workspacePageId && (
          <WorkspacePageHost
            storeUrl={trustedStoreUrl}
            workspaceId={workspacePageId}
            currentDocId={openDocId}
            opensHere={landing?.workspaceId === workspacePageId}
            onOpensHereChange={chooseLanding}
            onOpenDocument={handleOpenWorkspaceDocument}
            onClose={closeWorkspacePage}
            focusItemId={workspacePageItemId}
            onFocusHandled={onWorkspacePageItemHandled}
            focusCommentId={workspacePageCommentId}
            onCommentFocusHandled={onWorkspacePageCommentHandled}
            listDocuments={listStoredDocuments}
            onOpenNotification={openNotification}
            showToast={showToast}
          />
        )}
        {trustedStoreUrl && isAdministering && (
          <StoreAdministrationHost
            storeUrl={trustedStoreUrl}
            currentDocId={openDocId}
            onClose={closeAdministration}
          />
        )}
        {jumpQuery !== null && (
          <JumpToDocument
            requirements={planNow.requirements}
            markers={milestonesSnapshot}
            nodes={diagramSnapshot.nodes}
            initialQuery={jumpQuery}
            currentDocId={openDocId}
            listDocuments={listStoredDocuments}
            onOpenDocument={openDocumentInTab}
            onOpenItem={onNavigateToRequirement}
            onOpenNode={onNavigateToNode}
            onOpenView={setViewMode}
            onOpenPlanSection={openPlanSection}
            onOpenWorkspace={openWorkspaceItem}
            onOpenVulnerability={setVulnerabilityId}
            onClose={closeJump}
          />
        )}
        {vulnerabilityId !== null && (
          <VulnerabilityInDocument
            id={vulnerabilityId}
            markers={milestonesSnapshot}
            onOpenItem={openWorkspaceItem}
            onClose={() => setVulnerabilityId(null)}
          />
        )}
        <LibraryManagerModal
          isOpen={isLibraryModalOpen}
          onClose={() => setIsLibraryModalOpen(false)}
        />
        {exportScenarioId &&
          (() => {
            const scenario = scenarios.find((sc) => sc.id === exportScenarioId);
            return scenario ? (
              <Suspense fallback={null}>
                <ScenarioExportDialog
                  scenario={scenario}
                  diagramSnapshot={diagramSnapshot}
                  documentTitle={title}
                  onClose={closeScenarioExport}
                />
              </Suspense>
            ) : null;
          })()}
        {liveOther && !followingLive && dismissedLive !== liveNotice && (
          <LiveBanner
            presenterName={liveOther.presenterName}
            onFollow={() => setFollowingLive(true)}
            onDismiss={() => setDismissedLive(liveNotice)}
          >
            is presenting {/* Its title, once this copy of the document has it. */}
            {liveDemoTitle ? <span className="live-banner__demo">{liveDemoTitle}</span> : 'a demo'}
          </LiveBanner>
        )}
        {followingLive && (
          <Suspense fallback={null}>
            <LiveFollower
              state={liveOther}
              demos={demosSnapshot}
              scenarios={scenarios}
              plan={demoPlan}
              diagram={diagramSnapshot}
              feedback={demoFeedback}
              onClose={() => setFollowingLive(false)}
            />
          </Suspense>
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
    </TeamProviders>
  );
}

export default App;
