import type { Node } from '@xyflow/react';
import { useMemo } from 'react';
import type { ViewMode } from '../../app/hooks/useViewNavigation';
import type { JumpEntry } from '../../app/jumpTo';
import { PLAN_SECTIONS, type PlanSection } from '../../app/planNavigation';
import type { ArchNodeData } from '../../domain/canvas/types';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import { useDocumentDemos } from '../requirements/documentDemosContext';
import { useWorkflow } from '../requirements/workflowContext';
import { useWorkspaceTickets } from '../requirements/workspaceTicketsContext';
import { JumpDialog, type JumpDialogProps } from './JumpDialog';
import { componentEntries, demoEntries, itemEntries } from './jumpEntries';

const VIEWS: readonly { mode: ViewMode; title: string }[] = [
  { mode: 'diagram', title: 'Diagram' },
  { mode: 'requirements', title: 'Requirements' },
  { mode: 'srd', title: 'SRD' },
  { mode: 'demos', title: 'Demos' },
];

/**
 * "Jump to" over the open document: its pages, items, components and demos,
 * its workspace's view and the tickets there that it does not have, and the
 * other documents. Every callback must be stable.
 */
export function JumpToDocument({
  requirements,
  nodes,
  onOpenItem,
  onOpenNode,
  onOpenView,
  onOpenPlanSection,
  onOpenWorkspace,
  ...dialog
}: Omit<JumpDialogProps, 'entries'> & {
  requirements: RequirementsDocument;
  nodes: readonly Node<ArchNodeData>[];
  onOpenItem: (itemId: string) => void;
  onOpenNode: (path: string[], nodeId: string) => void;
  onOpenView: (mode: ViewMode) => void;
  onOpenPlanSection: (section: PlanSection) => void;
  /** The workspace's own view, on one of its items or on none. */
  onOpenWorkspace: (itemId: string | null) => void;
}) {
  const workflow = useWorkflow();
  const tickets = useWorkspaceTickets();
  const demos = useDocumentDemos();

  const entries = useMemo<JumpEntry[]>(() => {
    const pages: JumpEntry[] = [
      ...VIEWS.map(({ mode, title }) => ({
        key: `view:${mode}`,
        kind: 'page' as const,
        title,
        go: () => onOpenView(mode),
      })),
      ...PLAN_SECTIONS.map(({ id, label }) => ({
        key: `plan:${id}`,
        kind: 'page' as const,
        title: label,
        detail: 'Plan',
        go: () => onOpenPlanSection(id),
      })),
    ];
    if (tickets) {
      pages.push({
        key: 'workspace',
        kind: 'page',
        title: tickets.workspaceName,
        detail: 'Workspace view',
        go: () => onOpenWorkspace(null),
      });
    }
    const here = new Set(requirements.items.map((item) => item.id));
    const inWorkspace = tickets?.items.getSnapshot();
    return [
      ...pages,
      ...itemEntries(requirements, workflow, onOpenItem),
      ...(tickets && inWorkspace
        ? itemEntries(
            { ...inWorkspace, items: inWorkspace.items.filter((item) => !here.has(item.id)) },
            workflow,
            onOpenWorkspace,
            `in ${tickets.workspaceName}`,
          )
        : []),
      ...componentEntries(nodes, onOpenNode),
      ...(demos ? demoEntries(demos.demos, demos.open) : []),
    ];
  }, [
    requirements,
    nodes,
    workflow,
    tickets,
    demos,
    onOpenItem,
    onOpenNode,
    onOpenView,
    onOpenPlanSection,
    onOpenWorkspace,
  ]);

  return <JumpDialog entries={entries} {...dialog} />;
}
