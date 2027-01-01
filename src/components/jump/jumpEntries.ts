import type { Node } from '@xyflow/react';
import type { JumpEntry } from '../../app/jumpTo';
import type { LinkableDocument } from '../../collab/sync/linkableDocuments';
import type { ArchNodeData } from '../../domain/canvas/types';
import { itemTextMatches } from '../../domain/requirements/decisionRecords';
import { getItemType } from '../../domain/requirements/requirementsRegistry';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import { isClosed, resolveStatus, type Workflow } from '../../domain/requirements/workflow';
import { SEVERITY_LABELS } from '../../domain/security/securityTypes';
import type { Vulnerability } from '../../domain/security/vulnerabilities';

/** The items of a document or a workspace. `place` says where, when that is
 * not where the person already is. */
export function itemEntries(
  doc: RequirementsDocument,
  workflow: Workflow,
  onOpen: (itemId: string) => void,
  place?: string,
): JumpEntry[] {
  return doc.items.map((item) => {
    const type = getItemType(doc, item.typeId);
    const status = type?.isWorkable ? resolveStatus(workflow, item.status).label : null;
    return {
      key: `item:${item.id}`,
      kind: 'item',
      code: item.id,
      title: item.title.trim() || 'Untitled',
      formerCodes: item.formerIds,
      detail: [type?.label, status, place].filter(Boolean).join(' · '),
      closed: type?.isWorkable === true && isClosed(workflow, item),
      textIncludes: (word) => itemTextMatches(item, word),
      go: () => onOpen(item.id),
    };
  });
}

/** Every named thing on the diagram, at any depth. Notes and code blocks
 * have no name to go by. */
export function componentEntries(
  nodes: readonly Node<ArchNodeData>[],
  onOpen: (path: string[], nodeId: string) => void,
): JumpEntry[] {
  const labels = new Map(nodes.map((node) => [node.id, node.data.label?.trim() || 'Untitled']));
  return nodes
    .filter((node) => node.type !== 'text' && node.type !== 'code' && node.data.label?.trim())
    .map((node) => {
      const path = (node.data as ArchNodeData & { parentPath?: string[] }).parentPath ?? [];
      const kind = node.type === 'group' ? 'Group' : node.type === 'shape' ? 'Shape' : 'Component';
      const inside = path.map((id) => labels.get(id) ?? 'Untitled').join(' / ');
      return {
        key: `component:${node.id}`,
        kind: 'component' as const,
        title: node.data.label.trim(),
        detail: inside ? `${kind} in ${inside}` : kind,
        go: () => onOpen(path, node.id),
      };
    });
}

/** What scans found, each once however many places it is in. */
export function vulnerabilityEntries(
  vulnerabilities: readonly Vulnerability[],
  onOpen: (id: string) => void,
): JumpEntry[] {
  return vulnerabilities.map(({ id, finding, places, isCurrent }) => {
    const packages = new Set(places.flatMap((place) => place.findings.map((f) => f.packageName)));
    return {
      key: `vulnerability:${id}`,
      kind: 'vulnerability',
      code: id,
      title: finding.title || id,
      detail: [
        isCurrent ? SEVERITY_LABELS[finding.severity] : 'No longer reported',
        [...packages].join(', '),
        `in ${places.map((place) => place.service.name).join(', ')}`,
      ].join(' · '),
      closed: !isCurrent,
      go: () => onOpen(id),
    };
  });
}

export function demoEntries(
  demos: readonly { id: string; title: string }[],
  onOpen: (demoId: string) => void,
): JumpEntry[] {
  return demos.map((demo) => ({
    key: `demo:${demo.id}`,
    kind: 'demo',
    title: demo.title.trim() || 'Untitled',
    detail: 'Demo',
    go: () => onOpen(demo.id),
  }));
}

export function documentEntries(
  documents: readonly LinkableDocument[],
  onOpen: (docId: string) => void,
): JumpEntry[] {
  return documents.map((document) => ({
    key: `document:${document.docId}`,
    kind: 'document',
    title: document.title.trim() || 'Untitled',
    detail: document.source === 'local' ? 'Document in this browser' : 'Document in a workspace',
    go: () => onOpen(document.docId),
  }));
}
