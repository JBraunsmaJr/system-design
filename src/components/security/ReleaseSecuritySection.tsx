import { useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, ListPlus, Scale, Upload, X } from 'lucide-react';
import { CollapsibleSection } from '../../common/components/CollapsibleSection';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import { releaseSecurityOf, type ServiceSecurity } from '../../domain/security/releaseSecurity';
import { countsInWords } from '../../domain/security/releaseSecurityDemo';
import {
  type FindingRef,
  stillReported,
  ticketsByFinding,
} from '../../domain/security/securityTickets';
import { exclusionKey } from '../../domain/security/securityTypes';
import type { Milestone } from '../../domain/timeline/milestones';
import { todayAsDay } from '../../domain/timeline/releases';
import { useWorkflow } from '../requirements/workflowContext';
import { formatWhen } from '../workspace/useTrustedWorkspaces';
import { DecisionDialog } from './DecisionDialog';
import { FindingsTable } from './FindingsTable';
import { ImportScansDialog } from './ImportScansDialog';
import { useSecurity } from './securityContext';
import { SettledTickets } from './SettledTickets';
import { SecurityPill, SeverityCounts } from './SeverityCounts';
import { TicketsDialog } from './TicketsDialog';

/** "sha256:0123456789ab", enough to tell two builds apart. */
const shortDigest = (digest: string) => digest.slice(0, digest.indexOf(':') + 13);

/**
 * Where a release stands on security: each service it covers, what its
 * latest scan found, and what is being done about it. Nothing outside a
 * workspace, or with one that tracks no services yet and cannot be changed.
 */
export function ReleaseSecuritySection({
  release,
  markers,
  doc,
  onSelectItem,
}: {
  release: Milestone;
  markers: readonly Milestone[];
  doc: RequirementsDocument;
  onSelectItem?: (itemId: string) => void;
}) {
  const shown = useSecurity();
  const workflow = useWorkflow();
  const security = shown?.security;
  const view = useMemo(
    () => (security ? releaseSecurityOf(security, release, todayAsDay()) : null),
    [security, release],
  );
  const tickets = useMemo(() => ticketsByFinding(doc), [doc]);
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(new Set());
  const [chosen, setChosen] = useState<readonly FindingRef[]>([]);
  const [deciding, setDeciding] = useState<readonly FindingRef[] | null>(null);
  const [dialog, setDialog] = useState<'import' | 'tickets' | null>(null);
  if (!shown || !view || !security) return null;

  const { store, requirements } = shown;
  const canChange = requirements !== null;
  if (!canChange && view.services.length === 0) return null;
  const leftOut = security.services.filter(
    (service) =>
      !service.archivedAt &&
      security.exclusions.has(exclusionKey(release.id, service.id)) &&
      !view.services.some((one) => one.service.id === service.id),
  );
  const unfixed = stillReported(doc, workflow, view, security, markers);
  const due = view.services.reduce(
    (sum, one) => sum + one.findings.filter((state) => state.isReviewDue).length,
    0,
  );
  // One chosen can go, when a new scan no longer reports it.
  const picked = chosen.filter((ref) =>
    view.services.some(
      (one) =>
        one.service.id === ref.serviceId && one.findings.some((state) => state.key === ref.key),
    ),
  );

  const select = (serviceId: string, keys: readonly string[], on: boolean) => {
    const changed = new Set(keys);
    const others = picked.filter((ref) => ref.serviceId !== serviceId || !changed.has(ref.key));
    setChosen(on ? [...others, ...keys.map((key) => ({ serviceId, key }))] : others);
  };

  const serviceRow = (one: ServiceSecurity) => {
    const { service, scan } = one;
    const isOpen = openIds.has(service.id);
    const changes = [
      one.added !== undefined && `${one.added} new`,
      one.carriedOver !== undefined && `${one.carriedOver} carried over`,
      !!one.sinceShipping && `${one.sinceShipping} since it shipped`,
      one.resolved.length > 0 && `${one.resolved.length} resolved`,
      one.notAffected > 0 && `${one.notAffected} not affected`,
    ].filter(Boolean);
    const facts =
      scan &&
      [
        scan.tag,
        scan.digest && shortDigest(scan.digest),
        scan.isDateAssumed
          ? `Imported ${formatWhen(scan.importedAt)}; the file had no scan date`
          : `Scanned ${formatWhen(scan.scannedAt)}`,
        ...changes,
      ]
        .filter(Boolean)
        .join(' · ');
    return (
      <li key={service.id} className="security-service" data-service={service.name}>
        <div className="milestone-detail-modal__work-row">
          <div className="milestone-detail-modal__work-info security-service__info">
            <button
              type="button"
              className="security-service__toggle"
              aria-expanded={isOpen}
              disabled={!scan || one.isLoading}
              onClick={() => {
                const next = new Set(openIds);
                if (!next.delete(service.id)) next.add(service.id);
                setOpenIds(next);
              }}
            >
              {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              {service.name}
            </button>
            {!scan ? (
              <SecurityPill tone="warning">Not scanned</SecurityPill>
            ) : one.isLoading ? (
              <span className="store-admin__dim">Loading findings...</span>
            ) : one.findings.length === 0 ? (
              <SecurityPill tone="good">No vulnerabilities</SecurityPill>
            ) : (
              <SeverityCounts counts={one.counts} />
            )}
            {facts && (
              <span className="security-service__facts" data-scan-of={service.name}>
                {facts}
              </span>
            )}
          </div>
          {!scan && canChange && (
            <div className="milestone-detail-modal__work-row-actions">
              <button
                type="button"
                className="milestone-detail-modal__link-action"
                title={`This release does not include ${service.name}`}
                onClick={() => store.setExpected(release.id, service.id, false)}
              >
                Not in this release
              </button>
            </div>
          )}
          {scan && canChange && (
            <div className="milestone-detail-modal__work-row-actions">
              <button
                type="button"
                className="milestone-detail-modal__remove-work-btn"
                title="Remove this scan"
                aria-label={`Remove this scan of ${service.name}`}
                onClick={() => {
                  if (
                    window.confirm(
                      `Remove this scan of ${service.name}? Any scan before it is shown instead. Undo brings it back.`,
                    )
                  ) {
                    store.deleteScan(scan.id);
                  }
                }}
              >
                <X size={13} />
              </button>
            </div>
          )}
        </div>
        {isOpen && scan && !one.isLoading && (
          <div className="security-service__detail">
            <FindingsTable
              label={`Findings in ${service.name}`}
              findings={one.findings}
              ticketsOf={(key) => tickets({ serviceId: service.id, key })}
              onOpenTicket={onSelectItem}
              {...(canChange
                ? {
                    selected: new Set(
                      picked.filter((ref) => ref.serviceId === service.id).map((ref) => ref.key),
                    ),
                    onSelect: (keys: readonly string[], on: boolean) =>
                      select(service.id, keys, on),
                    onDecide: (key: string) => setDeciding([{ serviceId: service.id, key }]),
                  }
                : {})}
            />
            {one.resolved.length > 0 && (
              <>
                <h4 className="release-section__subtitle">Resolved ({one.resolved.length})</h4>
                <FindingsTable
                  label={`Resolved in ${service.name}`}
                  findings={one.resolved}
                  ticketsOf={(key) => tickets({ serviceId: service.id, key })}
                  onOpenTicket={onSelectItem}
                />
              </>
            )}
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="milestone-detail-modal__section security-section">
      <SettledTickets
        shown={shown}
        doc={doc}
        markers={markers}
        releaseId={release.id}
        onOpenItem={onSelectItem}
      />
      {unfixed.map(({ item, keys }) => (
        <div key={item.id} className="release-section__flag" role="status">
          <AlertTriangle size={14} />
          <span>
            {item.id} is closed, and {keys.length === 1 ? 'a finding' : `${keys.length} findings`}{' '}
            it covers {keys.length === 1 ? 'is' : 'are'} still reported.
          </span>
          {onSelectItem && (
            <button
              type="button"
              className="milestone-detail-modal__link-action"
              onClick={() => onSelectItem(item.id)}
            >
              View Item
            </button>
          )}
        </div>
      ))}
      {due > 0 && (
        <div className="release-section__flag" role="status">
          <AlertTriangle size={14} />
          <span>
            {due === 1 ? '1 decision is' : `${due} decisions are`} past the date to review{' '}
            {due === 1 ? 'it' : 'them'}.
          </span>
        </div>
      )}
      <CollapsibleSection
        title="Security"
        startsOpen
        summary={
          view.isLoading ? (
            'Findings are loading...'
          ) : (
            <>
              {view.hasScans && <SeverityCounts counts={view.counts} />}
              {view.notScanned.length > 0 && `${view.notScanned.length} not scanned`}
            </>
          )
        }
        actions={
          canChange && (
            <button
              type="button"
              className="milestone-detail-modal__add-work-btn"
              onClick={() => setDialog('import')}
            >
              <Upload size={13} />
              <span>Import scans</span>
            </button>
          )
        }
      >
        <p className="milestone-detail-modal__info-hint">
          {view.services.length === 0
            ? 'No services are tracked yet. Import a scan to add one.'
            : 'What the latest scan of each service found.'}
          {view.atShipping &&
            ` When it shipped: ${countsInWords(view.atShipping) || 'nothing'} outstanding.`}
        </p>
        {view.services.length > 0 && (
          <ul className="security-services" aria-label="Security by service">
            {view.services.map(serviceRow)}
          </ul>
        )}
        {picked.length > 0 && (
          <div className="release-section__unassigned-actions security-chosen">
            <span>{picked.length} selected</span>
            <button
              type="button"
              className="milestone-detail-modal__add-work-btn"
              onClick={() => setDialog('tickets')}
            >
              <ListPlus size={13} />
              <span>Create tickets</span>
            </button>
            <button
              type="button"
              className="milestone-detail-modal__add-work-btn"
              onClick={() => setDeciding(picked)}
            >
              <Scale size={13} />
              <span>Decide</span>
            </button>
          </div>
        )}
        {leftOut.length > 0 && (
          <p className="milestone-detail-modal__info-hint">
            Not in this release:{' '}
            {leftOut.map((service) => (
              <span key={service.id}>
                {service.name}{' '}
                {canChange && (
                  <button
                    type="button"
                    className="milestone-detail-modal__link-action"
                    aria-label={`Include ${service.name} in this release`}
                    onClick={() => store.setExpected(release.id, service.id, true)}
                  >
                    Include
                  </button>
                )}
              </span>
            ))}
          </p>
        )}
      </CollapsibleSection>

      {dialog === 'import' && (
        <ImportScansDialog
          shown={shown}
          doc={doc}
          markers={markers}
          releaseId={release.id}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'tickets' && requirements && (
        <TicketsDialog
          shown={shown}
          requirements={requirements}
          doc={doc}
          releaseOf={() => release}
          findings={picked}
          findingOf={({ serviceId, key }) =>
            view.services
              .find((one) => one.service.id === serviceId)
              ?.findings.find((state) => state.key === key)?.finding
          }
          onClose={() => {
            setDialog(null);
            setChosen([]);
          }}
        />
      )}
      {deciding && (
        <DecisionDialog
          shown={shown}
          findings={deciding}
          onClose={() => {
            setDeciding(null);
            setChosen([]);
          }}
        />
      )}
    </div>
  );
}
