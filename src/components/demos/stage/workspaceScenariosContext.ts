import { createContext, useContext } from 'react';
import type { StageDiagram } from './ScenarioStage';

/**
 * Where a demo's scenarios come from when they are not all the open
 * document's: a workspace's demo shows scenarios from any of its documents,
 * each drawn on its own document's diagram.
 *
 * Null for a document's demos: every scenario is the document's and is
 * drawn on its diagram.
 */
export interface WorkspaceScenarios {
  /** The diagram a scenario is drawn on; null when it is not known. */
  diagramOf(scenarioId: string): StageDiagram | null;
  /** The document a scenario is from, to tell scenarios apart in a list. */
  documentOf(scenarioId: string): string | null;
}

export const WorkspaceScenariosContext = createContext<WorkspaceScenarios | null>(null);

export const useWorkspaceScenarios = (): WorkspaceScenarios | null =>
  useContext(WorkspaceScenariosContext);
