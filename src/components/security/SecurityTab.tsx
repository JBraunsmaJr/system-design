import { useEffect, useMemo, useState } from 'react';
import { Link2, Plus, Upload, X } from 'lucide-react';
import { Button } from '../../common/components/button/Button';
import { useBatches } from '../../common/hooks/useBatches';
import { useFollowingDraft } from '../../common/hooks/useFollowingDraft';
import type { TrustedStoreClient } from '../../collab/trusted/trustedStoreClient';
import { loadWorkspaceComponents } from '../../collab/trusted/workspaceSecurity';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import { decisionHistory } from '../../domain/security/releaseSecurity';
import { ticketsByFinding } from '../../domain/security/securityTickets';
import {
  type ComponentLink,
  DECISION_LABELS,
  type TrackedService,
} from '../../domain/security/securityTypes';
import { serviceHistoryOf } from '../../domain/security/serviceHistory';
import type { Milestone } from '../../domain/timeline/milestones';
import { releaseLabel } from '../../domain/timeline/releases';
import { useCanEdit } from '../requirements/canEditContext';
import { MenuPicker } from '../requirements/MenuPicker';
import { ImportScansDialog } from './ImportScansDialog';
import { SecurityDialog } from './SecurityDialog';
import { type ShownSecurity, useSecurity } from './securityContext';
import { SeverityPill } from './SeverityCounts';

const componentKey = (link: Pick<ComponentLink, 'docId' | 'nodeId'>) =>
  `${link.docId}|${link.nodeId}`;

/** Every finding a service has had, and the releases it was reported in. */
function HistoryDialog({
  shown,
  service,
  markers,
  doc,
  onOpenItem,
  onClose,
}: {
  shown: ShownSecurity;
  service: TrackedService;
  markers: readonly Milestone[];
  doc: RequirementsDocument;
  onOpenItem: (itemId: string) => void;
  onClose: () => void;
}) {
  const { security } = shown;
  const history = useMemo(
    () => serviceHistoryOf(security, markers, service.id),
    [security, markers, service.id],
  );
  const tickets = useMemo(() => ticketsByFinding(doc), [doc]);
  const { limit, showMore } = useBatches(service.id);
  return (
    <SecurityDialog
      title={`${service.name}: findings by release`}
      width={900}
      onClose={onClose}
      footer={
        <Button size="sm" onClick={onClose}>
          Close
        </Button>
      }
    >
      {history.releases.length === 0 ? (
        <p className="security-hint">This service has no scans yet.</p>
      ) : history.isLoading ? (
        <p className="security-hint">Loading findings...</p>
      ) : history.findings.length === 0 ? (
        <p className="security-hint">None of its scans found anything.</p>
      ) : (
        <div className="security-table-wrap">
          <table className="security-table" aria-label={`Findings in ${service.name} by release`}>
            <thead>
              <tr>
                <th>Severity</th>
                <th>Vulnerability</th>
                <th>Package</th>
                {history.releases.map((release) => (
                  <th key={release.id}>{releaseLabel(release)}</th>
                ))}
                <th>Decision</th>
                <th>Tickets</th>
              </tr>
            </thead>
            <tbody>
              {history.findings.slice(0, limit).map(({ key, finding, releaseIds }) => (
                <tr key={key}>
                  <td>
                    <SeverityPill severity={finding.severity} />
                  </td>
                  <td title={finding.title}>{finding.id}</td>
                  <td>{finding.packageName}</td>
                  {history.releases.map((release) => (
                    <td key={release.id}>{releaseIds.has(release.id) ? 'Reported' : '–'}</td>
                  ))}
                  <td>
                    {
                      DECISION_LABELS[
                        decisionHistory(security, service.id, key)[0]?.status ?? 'open'
                      ]
                    }
                  </td>
                  <td>
                    {tickets({ serviceId: service.id, key }).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="milestone-detail-modal__link-action"
                        title={item.title}
                        onClick={() => onOpenItem(item.id)}
                      >
                        {item.id}
                      </button>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!history.isLoading && history.findings.length > limit && (
        <button type="button" className="show-more" onClick={showMore}>
          Show more ({(history.findings.length - limit).toLocaleString('en-US')} left)
        </button>
      )}
    </SecurityDialog>
  );
}

/** Links a service to what stands for it on the workspace's diagrams. */
function ComponentsDialog({
  shown,
  service,
  client,
  workspaceId,
  onClose,
}: {
  shown: ShownSecurity;
  service: TrackedService;
  client: TrustedStoreClient;
  workspaceId: string;
  onClose: () => void;
}) {
  const [found, setFound] = useState<ComponentLink[] | null>(null);
  const [error, setError] = useState(false);
  const [query, setQuery] = useState('');
  useEffect(() => {
    let canceled = false;
    loadWorkspaceComponents({
      listDocuments: () => client.listDocuments(workspaceId),
      documentLog: (docId) => client.documentLog(docId),
    }).then(
      (components) => !canceled && setFound(components),
      () => !canceled && setError(true),
    );
    return () => {
      canceled = true;
    };
  }, [client, workspaceId]);
  const linked = new Set(service.components.map(componentKey));
  const words = query.trim().toLowerCase();
  const listed = (found ?? []).filter((one) =>
    `${one.label} ${one.documentTitle}`.toLowerCase().includes(words),
  );
  const { limit, showMore } = useBatches(words);
  return (
    <SecurityDialog
      title={`Components for ${service.name}`}
      onClose={onClose}
      footer={
        <Button size="sm" onClick={onClose}>
          Done
        </Button>
      }
    >
      <input
        className="security-input"
        aria-label="Search components"
        placeholder="Search components and documents"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {error ? (
        <p className="security-problem">The workspace’s documents could not be read.</p>
      ) : !found ? (
        <p className="security-hint">Reading the workspace’s diagrams...</p>
      ) : listed.length === 0 ? (
        <p className="security-hint">
          {words ? 'No component matches.' : 'No diagram in this workspace has a named component.'}
        </p>
      ) : (
        <ul className="security-history" aria-label="Components">
          {listed.slice(0, limit).map((one) => (
            <li key={componentKey(one)}>
              <label className="security-file__name">
                <input
                  type="checkbox"
                  checked={linked.has(componentKey(one))}
                  onChange={(event) => {
                    const others = service.components.filter(
                      (link) => componentKey(link) !== componentKey(one),
                    );
                    shown.store.setComponents(
                      service.id,
                      event.target.checked ? [...others, one] : others,
                    );
                  }}
                />
                <span>{one.label}</span>
                <span className="security-hint">{one.documentTitle}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {listed.length > limit && (
        <button type="button" className="show-more" onClick={showMore}>
          Show more ({listed.length - limit} left)
        </button>
      )}
    </SecurityDialog>
  );
}

function ServiceCard({
  shown,
  service,
  onLink,
  onShowHistory,
  onOpenDocument,
}: {
  shown: ShownSecurity;
  service: TrackedService;
  onLink: () => void;
  onShowHistory: () => void;
  onOpenDocument: (docId: string) => void;
}) {
  const canEdit = useCanEdit();
  const { store, security } = shown;
  const [name, setName] = useFollowingDraft(service.name);
  const [alias, setAlias] = useState('');
  const [problem, setProblem] = useState('');
  const aliases = [...security.aliases].filter(([, id]) => id === service.id).map(([one]) => one);
  const isScanned = security.scans.some((scan) => scan.serviceId === service.id);

  const addAlias = () => {
    if (!alias.trim()) return;
    if (store.addAlias(service.id, alias)) {
      setAlias('');
      setProblem('');
    } else {
      setProblem('That name is not one a scan can have, or is another service’s.');
    }
  };

  return (
    <li className="settings-section-card" data-tracked-service={service.name}>
      <div className="security-service__row">
        {canEdit ? (
          <input
            className="security-input security-grow"
            aria-label={`Name of ${service.name}`}
            value={name}
            onChange={(event) => setName(event.target.value)}
            onBlur={() => {
              if (name.trim()) store.renameService(service.id, name);
              else setName(service.name);
            }}
          />
        ) : (
          <strong className="security-grow">{service.name}</strong>
        )}
        {service.archivedAt && (
          <span className="severity-pill severity-pill--unscanned">Archived</span>
        )}
        <Button size="sm" onClick={onShowHistory}>
          History
        </Button>
        {canEdit && (
          <Button
            size="sm"
            title={
              service.archivedAt
                ? 'Releases will expect a scan of it again'
                : 'Releases no longer expect a scan of it. Its history stays.'
            }
            onClick={() => store.setArchived(service.id, !service.archivedAt)}
          >
            {service.archivedAt ? 'Restore' : 'Archive'}
          </Button>
        )}
        {canEdit && !isScanned && (
          <Button
            size="sm"
            variant="danger-outline"
            onClick={() => {
              if (window.confirm(`Delete ${service.name}? Undo brings it back.`)) {
                store.deleteService(service.id);
              }
            }}
          >
            Delete
          </Button>
        )}
      </div>
      <div className="security-field">
        <span>Names in scans</span>
        {aliases.map((one) => (
          <span key={one} className="security-chip">
            {one}
            {canEdit && (
              <button
                type="button"
                aria-label={`Remove the name ${one}`}
                onClick={() => store.removeAlias(one)}
              >
                <X size={11} />
              </button>
            )}
          </span>
        ))}
        {canEdit ? (
          <input
            className="security-input"
            aria-label={`Add a name for ${service.name}`}
            placeholder="ghcr.io/acme/orders"
            value={alias}
            onChange={(event) => setAlias(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && addAlias()}
            onBlur={addAlias}
          />
        ) : (
          aliases.length === 0 && <span className="security-hint">None yet</span>
        )}
      </div>
      {problem && <p className="security-problem">{problem}</p>}
      <div className="security-field">
        <span>Components</span>
        {service.components.map((link) => (
          <button
            key={componentKey(link)}
            type="button"
            className="security-chip"
            title={`Open ${link.documentTitle}`}
            onClick={() => onOpenDocument(link.docId)}
          >
            {link.label}
          </button>
        ))}
        {canEdit ? (
          <Button size="sm" icon={<Link2 size={11} />} onClick={onLink}>
            Link
          </Button>
        ) : (
          service.components.length === 0 && <span className="security-hint">None</span>
        )}
      </div>
    </li>
  );
}

/**
 * The services a workspace tracks, and importing scans for them. Where a
 * release stands is shown on the release itself.
 */
export function SecurityTab({
  client,
  workspaceId,
  isUnavailable,
  doc,
  markers,
  onOpenItem,
  onOpenRelease,
  onOpenDocument,
}: {
  client: TrustedStoreClient;
  workspaceId: string;
  isUnavailable: boolean;
  doc: RequirementsDocument;
  markers: readonly Milestone[];
  onOpenItem: (itemId: string) => void;
  onOpenRelease: (releaseId: string) => void;
  onOpenDocument: (docId: string) => void;
}) {
  const shown = useSecurity();
  const canEdit = useCanEdit();
  const [newName, setNewName] = useState('');
  const [isImporting, setIsImporting] = useState(false);
  const [dialog, setDialog] = useState<{ kind: 'history' | 'components'; id: string } | null>(null);
  const [showsArchived, setShowsArchived] = useState(false);
  if (!shown) {
    return (
      <p className="workspace-page__note">
        {isUnavailable
          ? "This workspace's store does not keep a security record yet. It needs to be updated first."
          : 'Opening the security record...'}
      </p>
    );
  }
  const { store, security } = shown;
  const archived = security.services.filter((service) => service.archivedAt);
  const listed = showsArchived
    ? security.services
    : security.services.filter((service) => !service.archivedAt);
  const inDialog = dialog && security.services.find((service) => service.id === dialog.id);
  const scanned = markers.filter((marker) =>
    security.scans.some((scan) => scan.releaseId === marker.id),
  );
  const add = () => {
    if (!newName.trim()) return;
    store.addService(newName);
    setNewName('');
  };
  return (
    <div className="workspace-page__documents security-tab">
      <div className="security-service__row">
        <p className="security-hint security-grow">
          The services this workspace ships. Each release shows what the latest scan of each one
          found, and which were not scanned.
        </p>
        {scanned.length > 0 && (
          <MenuPicker
            label="Open a release with scans"
            value=""
            placeholder="Open a release"
            width={220}
            options={scanned.map((release) => ({ id: release.id, label: releaseLabel(release) }))}
            onChange={onOpenRelease}
          />
        )}
        {canEdit && (
          <Button
            variant="primary"
            size="sm"
            icon={<Upload size={12} />}
            onClick={() => setIsImporting(true)}
          >
            Import scans
          </Button>
        )}
      </div>
      {listed.length === 0 && (
        <p className="security-hint">
          No services yet.{canEdit && ' Import a scan, or add one by name.'}
        </p>
      )}
      <ul className="security-tab__services" aria-label="Services">
        {listed.map((service) => (
          <ServiceCard
            key={service.id}
            shown={shown}
            service={service}
            onLink={() => setDialog({ kind: 'components', id: service.id })}
            onShowHistory={() => setDialog({ kind: 'history', id: service.id })}
            onOpenDocument={onOpenDocument}
          />
        ))}
      </ul>
      {canEdit && (
        <div className="security-field">
          <input
            className="security-input"
            aria-label="Name of a new service"
            placeholder="Name of a service"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && add()}
          />
          <Button size="sm" icon={<Plus size={12} />} disabled={!newName.trim()} onClick={add}>
            Add service
          </Button>
        </div>
      )}
      {archived.length > 0 && (
        <button
          type="button"
          className="milestone-detail-modal__link-action"
          onClick={() => setShowsArchived(!showsArchived)}
        >
          {showsArchived ? 'Hide archived' : `Show ${archived.length} archived`}
        </button>
      )}
      {isImporting && (
        <ImportScansDialog shown={shown} markers={markers} onClose={() => setIsImporting(false)} />
      )}
      {inDialog && dialog.kind === 'components' && (
        <ComponentsDialog
          shown={shown}
          service={inDialog}
          client={client}
          workspaceId={workspaceId}
          onClose={() => setDialog(null)}
        />
      )}
      {inDialog && dialog.kind === 'history' && (
        <HistoryDialog
          shown={shown}
          service={inDialog}
          markers={markers}
          doc={doc}
          onOpenItem={onOpenItem}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
