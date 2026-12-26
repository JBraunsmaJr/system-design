import { allPromotable, promoteAllAfterAsking } from './workspaceTicketsContext';
import { useMemo, useState, useSyncExternalStore } from 'react';
import { Building2, Plus } from 'lucide-react';
import { BaseModal } from '../../common/components/modal/BaseModal';
import { Button } from '../../common/components/button/Button';
import type { WorkspaceTickets } from '../../collab/trusted/useWorkspaceWork';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import { canBelongToWorkspace } from '../../domain/requirements/workspaceItems';
import { FilterMenu } from './FilterMenu';

/**
 * The workspace's tickets, epics and objectives that this document does not use yet:
 * choose some to plan and link to here, or make a new one. What is added is
 * a reference - the item stays the workspace's, and a change to it here
 * shows in every document that uses it.
 */
export function WorkspaceItemsModal({
  tickets,
  doc,
  onAdded,
  onClose,
}: {
  tickets: WorkspaceTickets;
  /** The document's items, to leave out the ones it already has. */
  doc: RequirementsDocument;
  /** The ids now in the document, the first of them to bring into view. */
  onAdded: (ids: string[]) => void;
  onClose: () => void;
}) {
  const workspace = useSyncExternalStore(tickets.items.subscribe, tickets.items.getSnapshot);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [title, setTitle] = useState('');
  const creatable = useMemo(
    () => workspace.itemTypes.filter(canBelongToWorkspace),
    [workspace.itemTypes],
  );
  const [typeId, setTypeId] = useState<string | null>(null);
  const newTypeId =
    typeId ?? creatable.find((type) => type.id === 'ticket')?.id ?? creatable[0]?.id ?? null;
  const [busy, setBusy] = useState(false);
  const movable = useMemo(() => allPromotable(doc).length, [doc]);

  const typeOf = useMemo(
    () => new Map(workspace.itemTypes.map((type) => [type.id, type])),
    [workspace.itemTypes],
  );
  const available = useMemo(() => {
    const have = new Set(doc.items.map((item) => item.id));
    const q = query.trim().toLowerCase();
    return workspace.items.filter(
      (item) =>
        !have.has(item.id) &&
        (q === '' ||
          item.id.toLowerCase().includes(q) ||
          item.title.toLowerCase().includes(q) ||
          (item.formerIds ?? []).some((id) => id.toLowerCase().includes(q))),
    );
  }, [workspace.items, doc.items, query]);
  const picked = available.filter((item) => chosen.has(item.id)).map((item) => item.id);

  const toggle = (id: string) =>
    setChosen((was) => {
      const next = new Set(was);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const create = async () => {
    if (!newTypeId || busy) return;
    setBusy(true);
    const id = await tickets.create(newTypeId, title);
    setBusy(false);
    if (!id) return;
    onAdded([id]);
    onClose();
  };

  return (
    <BaseModal
      isOpen={true}
      onClose={onClose}
      title={`Tickets of ${tickets.workspaceName}`}
      className="workspace-items"
      maxWidth={640}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={picked.length === 0}
            onClick={() => {
              onAdded(tickets.reference(picked));
              onClose();
            }}
          >
            {picked.length > 0 ? `Add ${picked.length} to this document` : 'Add to this document'}
          </Button>
        </>
      }
    >
      <p className="workspace-items__lead">
        These belong to the workspace, not to one document. Add the ones this document plans or
        links to: they stay the workspace's, and a change made here shows everywhere they are used.
      </p>
      <input
        className="workspace-items__search"
        type="search"
        value={query}
        placeholder="Search by id or title"
        aria-label="Search the workspace's tickets"
        onChange={(event) => setQuery(event.target.value)}
      />
      {available.length === 0 ? (
        <p className="workspace-items__empty">
          {workspace.items.length === 0
            ? 'The workspace has no tickets of its own yet. Create one below, or move this document’s there: all of them with the button below, or some with Select, then Move to workspace.'
            : query.trim() === ''
              ? 'This document already uses every ticket the workspace has.'
              : 'Nothing matches.'}
        </p>
      ) : (
        <ul className="workspace-items__list">
          {available.map((item) => (
            <li key={item.id}>
              <label className="workspace-items__row">
                <input
                  type="checkbox"
                  checked={chosen.has(item.id)}
                  onChange={() => toggle(item.id)}
                />
                <span
                  className="workspace-items__id"
                  style={{ color: typeOf.get(item.typeId)?.color }}
                >
                  {item.id}
                </span>
                <span className="workspace-items__title">{item.title || 'Untitled'}</span>
                <span className="workspace-items__type">
                  {typeOf.get(item.typeId)?.label ?? ''}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {tickets.editable && newTypeId && (
        <form
          className="workspace-items__new"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <FilterMenu
            single
            label="Type"
            options={creatable.map((type) => ({ value: type.id, label: type.label }))}
            selected={[newTypeId]}
            onToggle={(value) => setTypeId(value)}
            onClear={() => {}}
            clearText={null}
          />
          <input
            className="workspace-items__search"
            value={title}
            placeholder="Title of a new workspace ticket"
            aria-label="Title of a new workspace ticket"
            onChange={(event) => setTitle(event.target.value)}
          />
          <Button variant="secondary" size="sm" type="submit" disabled={busy}>
            <Plus size={12} /> Create
          </Button>
        </form>
      )}
      {tickets.editable && movable > 0 && (
        <div className="workspace-items__move-all">
          <span>
            {movable === 1
              ? 'This document has 1 ticket, epic or objective of its own.'
              : `This document has ${movable} tickets, epics and objectives of its own.`}
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              if (promoteAllAfterAsking(tickets, doc)) onClose();
            }}
          >
            <Building2 size={12} /> Move all to the workspace
          </Button>
        </div>
      )}
    </BaseModal>
  );
}
