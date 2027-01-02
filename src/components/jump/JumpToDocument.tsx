import type { Node } from '@xyflow/react';
import { type ComponentProps, useMemo } from 'react';
import type { ViewMode } from '../../app/hooks/useViewNavigation';
import type { JumpEntry } from '../../app/jumpTo';
import { PLAN_SECTIONS, type PlanSection } from '../../app/planNavigation';
import type { ArchNodeData } from '../../domain/canvas/types';
import {
  EMPTY_REQUIREMENTS_DOCUMENT,
  type RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import { useDocumentDemos } from '../requirements/documentDemosContext';
import { useWorkflow } from '../requirements/workflowContext';
import { useWorkspaceTickets } from '../requirements/workspaceTicketsContext';
import { vulnerabilitiesOf } from '../../domain/security/vulnerabilities';
import type { Milestone } from '../../domain/timeline/milestones';
import { useSecurity } from '../security/securityContext';
import { VulnerabilityOverview } from '../security/VulnerabilityOverview';
import { JumpDialog, type JumpDialogProps } from './JumpDialog';
import { componentEntries, demoEntries, itemEntries, vulnerabilityEntries } from './jumpEntries';

const VIEWS: readonly { mode: ViewMode; title: string }[] = [
  { mode: 'diagram', title: 'Diagram' },
  { mode: 'requirements', title: 'Requirements' },
  { mode: 'srd', title: 'SRD' },
  { mode: 'demos', title: 'Demos' },
];

/** A vulnerability that was jumped to, with the tickets its workspace has for
 * it: a document has copies of a few, and they do not say what they fix. */
export function VulnerabilityInDocument(
  props: Omit<ComponentProps<typeof VulnerabilityOverview>, 'doc' | 'onOpenRelease'>,
) {
  const tickets = useWorkspaceTickets()?.items.getSnapshot();
  return <VulnerabilityOverview doc={tickets ?? EMPTY_REQUIREMENTS_DOCUMENT} {...props} />;
}

/**
 * "Jump to" over the open document: its pages, items, components and demos,
 * its workspace's view and the tickets there that it does not have, and the
 * other documents. Every callback must be stable.
 */
export function JumpToDocument({
  requirements,
  markers,
  nodes,
  onOpenItem,
  onOpenNode,
  onOpenView,
  onOpenPlanSection,
  onOpenWorkspace,
  onOpenVulnerability,
  ...dialog
}: Omit<JumpDialogProps, 'entries' | 'isLoading'> & {
  requirements: RequirementsDocument;
  markers: readonly Milestone[];
  nodes: readonly Node<ArchNodeData>[];
  onOpenItem: (itemId: string) => void;
  onOpenNode: (path: string[], nodeId: string) => void;
  onOpenView: (mode: ViewMode) => void;
  onOpenPlanSection: (section: PlanSection) => void;
  /** The workspace's own view, on one of its items or on none. */
  onOpenWorkspace: (itemId: string | null) => void;
  onOpenVulnerability: (id: string) => void;
}) {
  const workflow = useWorkflow();
  const tickets = useWorkspaceTickets();
  const demos = useDocumentDemos();
  const security = useSecurity()?.security;
  const found = useMemo(
    () => (security ? vulnerabilitiesOf(security, markers) : null),
    [security, markers],
  );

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
      ...vulnerabilityEntries(found?.vulnerabilities ?? [], onOpenVulnerability),
      ...componentEntries(nodes, onOpenNode),
      ...(demos ? demoEntries(demos.demos, demos.open) : []),
    ];
  }, [
    requirements,
    nodes,
    workflow,
    tickets,
    demos,
    found,
    onOpenItem,
    onOpenNode,
    onOpenView,
    onOpenPlanSection,
    onOpenWorkspace,
    onOpenVulnerability,
  ]);

  return <JumpDialog entries={entries} isLoading={found?.isLoading} {...dialog} />;
}
