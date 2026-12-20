import { createContext, useContext } from 'react';
import { DEFAULT_WORKFLOW, type Workflow } from '../../domain/requirements/workflow';

/**
 * The statuses the open document's team works by (workflow.ts), for
 * everything that shows or offers a status. A context rather than a prop
 * because a status is shown in dozens of places, many of them deep inside
 * something that has no other reason to know about the team - a reference
 * peek inside a description, a row of a table.
 *
 * Outside a provider it is the built-in three, which is also what a team
 * that has not changed its statuses has.
 */
export const WorkflowContext = createContext<Workflow>(DEFAULT_WORKFLOW);

export const useWorkflow = (): Workflow => useContext(WorkflowContext);
