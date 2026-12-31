import { lazy, Suspense, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ToastType } from '../../common/components/toast/Toast';
import type { DemosStore } from '../../collab/stores/yjsDemosStore';
import type { TrustedStoreClient } from '../../collab/trusted/trustedStoreClient';
import {
  loadWorkspaceScenarios,
  type WorkspaceScenario,
} from '../../collab/trusted/workspaceDemos';
import type { PlanSources } from '../../domain/demos/planViews';
import { useDemoFeedback } from '../demos/feedback/useDemoFeedback';
import type { StageDiagram } from '../demos/stage/ScenarioStage';
import {
  type WorkspaceScenarios,
  WorkspaceScenariosContext,
} from '../demos/stage/workspaceScenariosContext';

const DemosView = lazy(() => import('../demos/DemosViewEntry'));

const NO_DIAGRAM: StageDiagram = { nodes: [], edges: [] };
const NO_SCENARIOS: WorkspaceScenario[] = [];

/**
 * The workspace's own demos, in its view: the Demos tab a document has,
 * handed the workspace's demos and plan, and the scenarios of every
 * document in the workspace.
 *
 * Scenarios are read from the store when the tab opens. One changed in a
 * document meanwhile shows the next time it is opened.
 */
export function WorkspaceDemosTab({
  client,
  workspaceId,
  workspaceName,
  demosStore,
  plan,
  readOnly,
  initialDemoId,
  initialSegmentId,
  showToast,
}: {
  client: TrustedStoreClient;
  workspaceId: string;
  workspaceName: string;
  demosStore: DemosStore;
  plan: PlanSources;
  readOnly: boolean;
  initialDemoId: string | null;
  initialSegmentId: string | null;
  showToast: (message: string, type?: ToastType, description?: string) => void;
}) {
  const demos = useSyncExternalStore(demosStore.subscribe, demosStore.getSnapshot);

  const [found, setFound] = useState<WorkspaceScenario[] | null>(null);
  useEffect(() => {
    let canceled = false;
    loadWorkspaceScenarios({
      listDocuments: () => client.listDocuments(workspaceId),
      documentLog: (docId) => client.documentLog(docId),
    }).then(
      (list) => {
        if (!canceled) setFound(list);
      },
      () => {
        if (!canceled) setFound(NO_SCENARIOS);
      },
    );
    return () => {
      canceled = true;
    };
  }, [client, workspaceId]);

  const scenarios = useMemo(() => (found ?? NO_SCENARIOS).map((one) => one.scenario), [found]);
  const sources = useMemo<WorkspaceScenarios>(() => {
    const byId = new Map((found ?? NO_SCENARIOS).map((one) => [one.scenario.id, one]));
    return {
      diagramOf: (id) => byId.get(id)?.diagram ?? null,
      documentOf: (id) => byId.get(id)?.documentTitle ?? null,
    };
  }, [found]);

  const [authorName, setAuthorName] = useState('');
  useEffect(() => {
    let canceled = false;
    client.me().then(
      (me) => {
        if (!canceled) setAuthorName(me.user.displayName ?? '');
      },
      () => {},
    );
    return () => {
      canceled = true;
    };
  }, [client]);
  // Kept with the demos themselves, so whoever can change them can leave it.
  const feedback = useDemoFeedback({
    storeUrl: null,
    docId: `workspace:${workspaceId}`,
    inWorkspace: false,
    readOnly,
    demosStore,
    documentFeedback: demos.feedback,
    authorName,
  });

  if (found === null) {
    return <p className="workspace-page__note">Reading the scenarios of this workspace...</p>;
  }
  return (
    <WorkspaceScenariosContext.Provider value={sources}>
      <Suspense fallback={null}>
        <DemosView
          demosStore={demosStore}
          demos={demos}
          initialDemoId={initialDemoId}
          initialSegmentId={initialSegmentId}
          scenarios={scenarios}
          plan={plan}
          diagramSnapshot={NO_DIAGRAM}
          documentTitle={workspaceName}
          readOnly={readOnly}
          live={null}
          feedback={feedback}
          showToast={showToast}
        />
      </Suspense>
    </WorkspaceScenariosContext.Provider>
  );
}
