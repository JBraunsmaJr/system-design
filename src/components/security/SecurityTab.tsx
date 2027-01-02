import { useEffect, useMemo, useState } from 'react';
import { Boxes, Link2, ListChecks, Plus, Shield, Tags, Trash2, Upload, X } from 'lucide-react';
import { Button } from '../../common/components/button/Button';
import { ShowMore } from '../../common/components/ShowMore';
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
  type SecurityFinding,
  type TrackedService,
} from '../../domain/security/securityTypes';
import { serviceHistoryOf } from '../../domain/security/serviceHistory';
import type { Milestone } from '../../domain/timeline/milestones';
import { releaseLabel } from '../../domain/timeline/releases';
import { useCanEdit } from '../requirements/canEditContext';
import { MenuPicker } from '../requirements/MenuPicker';
import { FindingsView } from './FindingsView';
import { ImportScansDialog } from './ImportScansDialog';
import { SecurityDialog } from './SecurityDialog';
import { type ShownSecurity, useSecurity } from './securityContext';
import type { SecurityView } from './securityView';
import { SecurityPill, SeverityPill } from './SeverityCounts';
import { VulnerabilityDialog } from './VulnerabilityDialog';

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
  const [reading, setReading] = useState<SecurityFinding | null>(null);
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
        <p className="workspace-items__empty">This service has no scans yet.</p>
      ) : history.isLoading ? (
        <p className="workspace-items__empty">Loading findings...</p>
      ) : history.findings.length === 0 ? (
        <p className="workspace-items__empty">None of its scans found anything.</p>
      ) : (
        <div className="store-admin__table-wrap security-table-wrap">
          <table
            className="store-admin__table security-table"
            aria-label={`Findings in ${service.name} by release`}
          >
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
                  <td>
                    <button
                      type="button"
                      className="milestone-detail-modal__link-action"
                      aria-label={`About ${finding.id} in ${finding.packageName}`}
                      title={finding.title}
                      onClick={() => setReading(finding)}
                    >
                      {finding.id}
                    </button>
                  </td>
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
      {!history.isLoading && <ShowMore left={history.findings.length - limit} onMore={showMore} />}
      {reading && <VulnerabilityDialog finding={reading} onClose={() => setReading(null)} />}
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
        type="search"
        className="workspace-items__search"
        aria-label="Search components"
        placeholder="Search components and documents"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {error ? (
        <p className="milestone-detail-modal__error-message" role="alert">
          The workspace’s documents could not be read.
        </p>
      ) : !found ? (
        <p className="workspace-items__empty">Reading the workspace’s diagrams...</p>
      ) : listed.length === 0 ? (
        <p className="workspace-items__empty">
          {words ? 'No component matches.' : 'No diagram in this workspace has a named component.'}
        </p>
      ) : (
        <ul className="workspace-items__list" aria-label="Components">
          {listed.slice(0, limit).map((one) => (
            <li key={componentKey(one)}>
              <label className="workspace-items__row">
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
                <span className="workspace-items__title">{one.label}</span>
                <span className="workspace-items__type">{one.documentTitle}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <ShowMore left={listed.length - limit} onMore={showMore} />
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
    <div className="team-member-card security-card" data-tracked-service={service.name}>
      <div className="team-member-card__header">
        <div className="team-member-card__identity">
          <input
            className="team-member-card__name-input"
            aria-label={`Name of ${service.name}`}
            value={name}
            readOnly={!canEdit}
            onChange={(event) => setName(event.target.value)}
            onBlur={() => {
              if (!canEdit) return;
              if (name.trim()) store.renameService(service.id, name);
              else setName(service.name);
            }}
          />
        </div>
        {service.archivedAt && <SecurityPill tone="warning">Archived</SecurityPill>}
        {canEdit && !isScanned && (
          <button
            type="button"
            className="team-member-card__delete-btn"
            title={`Delete ${service.name}`}
            aria-label={`Delete ${service.name}`}
            onClick={() => {
              if (window.confirm(`Delete ${service.name}? Undo brings it back.`)) {
                store.deleteService(service.id);
              }
            }}
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>

      <div className="team-member-card__pto-section">
        <div className="team-member-card__pto-header">
          <span className="team-member-card__pto-title">
            <Tags size={13} />
            <span>Names in scans ({aliases.length})</span>
          </span>
        </div>
        {canEdit ? (
          <div className="tag-editor">
            {aliases.map((one) => (
              <span key={one} className="tag-chip">
                {one}
                <button
                  type="button"
                  aria-label={`Remove the name ${one}`}
                  onClick={() => store.removeAlias(one)}
                >
                  ×
                </button>
              </span>
            ))}
            <input
              className="tag-editor__input"
              aria-label={`Add a name for ${service.name}`}
              placeholder={aliases.length === 0 ? 'ghcr.io/acme/orders' : 'Add name...'}
              value={alias}
              onChange={(event) => setAlias(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && addAlias()}
              onBlur={addAlias}
            />
          </div>
        ) : aliases.length === 0 ? (
          <div className="team-member-card__pto-empty">None yet</div>
        ) : (
          <div className="security-chips">
            {aliases.map((one) => (
              <span key={one} className="tag-chip security-chip--plain">
                {one}
              </span>
            ))}
          </div>
        )}
        {problem && (
          <p className="milestone-detail-modal__error-message" role="alert">
            {problem}
          </p>
        )}
      </div>

      <div className="team-member-card__pto-section">
        <div className="team-member-card__pto-header">
          <span className="team-member-card__pto-title">
            <Boxes size={13} />
            <span>Components ({service.components.length})</span>
          </span>
          {canEdit && (
            <button type="button" className="team-member-card__add-pto-btn" onClick={onLink}>
              <Link2 size={12} /> Link
            </button>
          )}
        </div>
        {service.components.length === 0 ? (
          <div className="team-member-card__pto-empty">No components linked</div>
        ) : (
          <div className="security-chips">
            {service.components.map((link) => (
              <button
                key={componentKey(link)}
                type="button"
                className="tag-chip security-chip--plain"
                title={`Open ${link.documentTitle}`}
                onClick={() => onOpenDocument(link.docId)}
              >
                {link.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="security-card__actions">
        <Button size="sm" onClick={onShowHistory}>
          History
        </Button>
        {canEdit && (
          <Button
            size="sm"
            variant="ghost"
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
      </div>
    </div>
  );
}

/**
 * Everything scans found in the workspace, the services it tracks, and
 * importing scans for them. Where a release stands is shown on the release.
 */
export function SecurityTab({
  client,
  workspaceId,
  isUnavailable,
  doc,
  markers,
  view,
  onView,
  onOpenItem,
  onOpenRelease,
  onOpenDocument,
}: {
  client: TrustedStoreClient;
  workspaceId: string;
  isUnavailable: boolean;
  doc: RequirementsDocument;
  markers: readonly Milestone[];
  view: SecurityView;
  onView: (view: SecurityView) => void;
  onOpenItem: (itemId: string) => void;
  onOpenRelease: (releaseId: string) => void;
  onOpenDocument: (docId: string) => void;
}) {
  const shown = useSecurity();
  const canEdit = useCanEdit();
  const [newName, setNewName] = useState('');
  const [isAdding, setIsAdding] = useState(false);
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
  // With nothing scanned yet there are only services to see.
  const page = view.page ?? (security.scans.length > 0 ? 'findings' : 'services');
  const showPage = (next: 'findings' | 'services') => onView({ ...view, page: next });
  const archived = security.services.filter((service) => service.archivedAt);
  const listed = showsArchived
    ? security.services
    : security.services.filter((service) => !service.archivedAt);
  const inDialog = dialog && security.services.find((service) => service.id === dialog.id);
  const scanned = markers.filter((marker) =>
    security.scans.some((scan) => scan.releaseId === marker.id),
  );
  const active = security.services.length - archived.length;
  const add = () => {
    if (!newName.trim()) return;
    store.addService(newName);
    setNewName('');
    setIsAdding(false);
  };
  return (
    <div className="team-view">
      <div className="team-view__header">
        <h1 className="team-view__title">Security</h1>
        <p className="team-view__summary">
          {active} {active === 1 ? 'service' : 'services'}
          {page === 'services' && archived.length > 0 && (
            <>
              <span aria-hidden="true"> &middot; </span>
              <button
                type="button"
                className="milestone-detail-modal__link-action"
                onClick={() => setShowsArchived(!showsArchived)}
              >
                {showsArchived ? 'Hide archived' : `Show ${archived.length} archived`}
              </button>
            </>
          )}
        </p>
        <div className="requirements-view__group-toggle security-pages">
          <button
            type="button"
            className={page === 'findings' ? 'active' : undefined}
            aria-pressed={page === 'findings'}
            onClick={() => showPage('findings')}
            title="Everything scans found, in one list"
          >
            <ListChecks size={12} />
            <span>Findings</span>
          </button>
          <button
            type="button"
            className={page === 'services' ? 'active' : undefined}
            aria-pressed={page === 'services'}
            onClick={() => showPage('services')}
            title="The services that are scanned"
          >
            <Boxes size={12} />
            <span>Services</span>
          </button>
        </div>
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
          <>
            <button
              type="button"
              className="team-view__secondary-btn team-view__header-action"
              onClick={() => {
                showPage('services');
                setIsAdding(true);
              }}
            >
              <Plus size={14} />
              <span>Add service</span>
            </button>
            <button
              type="button"
              className="team-view__primary-btn team-view__header-action"
              onClick={() => setIsImporting(true)}
            >
              <Upload size={14} />
              <span>Import scans</span>
            </button>
          </>
        )}
      </div>
      {page === 'findings' ? (
        <FindingsView
          shown={shown}
          doc={doc}
          markers={markers}
          filter={view.filter}
          onFilter={(filter) => onView({ ...view, filter })}
          onOpenItem={onOpenItem}
          onOpenRelease={onOpenRelease}
        />
      ) : (
        <>
          <p className="team-view__scope">
            <Shield size={13} aria-hidden="true" />
            <span>
              These are the services the workspace ships. Each release shows what the latest scan of
              each one found, and which were not scanned.
              {!canEdit && ' You can see them but not change them.'}
            </span>
          </p>

          <div className="team-view__content">
            {isAdding && (
              <form
                className="member-form-card"
                onSubmit={(event) => {
                  event.preventDefault();
                  add();
                }}
              >
                <div className="member-form-card__header">
                  <h3>Add Service</h3>
                  <button
                    type="button"
                    className="member-form-card__close"
                    aria-label="Close"
                    onClick={() => setIsAdding(false)}
                  >
                    <X size={15} />
                  </button>
                </div>
                <div className="member-form-card__grid">
                  <div className="member-form-field">
                    <label htmlFor="new-service-name">Service Name *</label>
                    <input
                      id="new-service-name"
                      placeholder="e.g. Orders"
                      value={newName}
                      onChange={(event) => setNewName(event.target.value)}
                      required
                      autoFocus
                    />
                  </div>
                </div>
                <div className="member-form-card__actions">
                  <button type="button" onClick={() => setIsAdding(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="team-view__primary-btn">
                    Save Service
                  </button>
                </div>
              </form>
            )}
            {listed.length === 0 && !isAdding ? (
              <div className="team-view__empty-state">
                <Shield size={36} className="team-view__empty-icon" />
                <h3>No Services Tracked</h3>
                {canEdit && (
                  <>
                    <p>
                      Import a vulnerability scan, or add a service that has not been scanned yet.
                    </p>
                    <button
                      type="button"
                      className="team-view__primary-btn"
                      onClick={() => setIsImporting(true)}
                    >
                      <Upload size={14} /> Import scans
                    </button>
                  </>
                )}
              </div>
            ) : (
              <div className="team-members-grid">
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
              </div>
            )}
          </div>
        </>
      )}

      {isImporting && (
        <ImportScansDialog
          shown={shown}
          doc={doc}
          markers={markers}
          onClose={() => setIsImporting(false)}
        />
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
