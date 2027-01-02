import { useMemo, useState } from 'react';
import { ListPlus, Scale, Search, Shield, X } from 'lucide-react';
import { ShowMore } from '../../common/components/ShowMore';
import { useBatches } from '../../common/hooks/useBatches';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import {
  filterFindings,
  type FindingsFilter,
  type FindingsShown,
  listFindings,
  type ListedFinding,
  NO_FINDINGS_FILTER,
} from '../../domain/security/findingsFilter';
import { noFindings } from '../../domain/security/releaseSecurity';
import { type FindingRef, ticketsByFinding } from '../../domain/security/securityTickets';
import {
  DECISION_LABELS,
  DECISION_STATUSES,
  type DecisionStatus,
  SEVERITIES,
  SEVERITY_LABELS,
  type Severity,
  upgradesOf,
} from '../../domain/security/securityTypes';
import {
  byVulnerability,
  MAX_SCANS_READ,
  occurrencesOf,
} from '../../domain/security/vulnerabilities';
import type { Milestone } from '../../domain/timeline/milestones';
import { isShipped, releaseLabel, releasesOf, todayAsDay } from '../../domain/timeline/releases';
import { FilterMenu } from '../requirements/FilterMenu';
import { DecisionDialog } from './DecisionDialog';
import type { ShownSecurity } from './securityContext';
import { SettledTickets } from './SettledTickets';
import { SeverityCounts, SeverityPill } from './SeverityCounts';
import { TicketsDialog } from './TicketsDialog';
import { VulnerabilityOverview } from './VulnerabilityOverview';

const SHOWN: { value: FindingsShown; label: string; detail: string }[] = [
  {
    value: 'outstanding',
    label: 'Outstanding',
    detail: 'In the release that shipped last, or one to come',
  },
  { value: 'resolved', label: 'Resolved', detail: 'Only in older releases' },
  { value: 'all', label: 'Everything', detail: 'Also what does not affect a service' },
];

const unique = <T,>(all: readonly T[]): T[] => [...new Set(all)];
const toggled = <T,>(all: readonly T[], one: T): T[] =>
  all.includes(one) ? all.filter((other) => other !== one) : [...all, one];
const refOf = ({ service, key }: ListedFinding): FindingRef => ({ serviceId: service.id, key });
const idOf = ({ serviceId, key }: FindingRef) => `${serviceId}|${key}`;

/** The first few, and how many more there are. */
function Few({ all }: { all: readonly string[] }) {
  return (
    <span title={all.length > 3 ? all.join(', ') : undefined}>
      {all.slice(0, 3).join(', ')}
      {all.length > 3 && <span className="store-admin__dim"> +{all.length - 3}</span>}
    </span>
  );
}

/**
 * Everything scans found in the workspace, each vulnerability on a line of
 * its own: what the releases show one at a time.
 */
export function FindingsView({
  shown,
  doc,
  markers,
  filter,
  onFilter,
  onOpenItem,
  onOpenRelease,
}: {
  shown: ShownSecurity;
  doc: RequirementsDocument;
  markers: readonly Milestone[];
  filter: FindingsFilter;
  onFilter: (filter: FindingsFilter) => void;
  onOpenItem: (itemId: string) => void;
  onOpenRelease: (releaseId: string) => void;
}) {
  const { security, requirements } = shown;
  const canChange = requirements !== null;
  const { occurrences, isLoading, isCut } = useMemo(
    () => occurrencesOf(security, markers),
    [security, markers],
  );
  const all = useMemo(
    () => listFindings(occurrences, security, ticketsByFinding(doc), todayAsDay()),
    [occurrences, security, doc],
  );
  const rows = useMemo(() => [...byVulnerability(filterFindings(all, filter))], [all, filter]);
  const counts = useMemo(() => {
    const byWorst = noFindings();
    for (const [, [worst]] of rows) byWorst[worst.finding.severity] += 1;
    return byWorst;
  }, [rows]);
  const { limit, showMore } = useBatches(JSON.stringify(filter));
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [reading, setReading] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<readonly FindingRef[] | null>(null);
  const [isMakingTickets, setIsMakingTickets] = useState(false);

  // Only what is listed: a filter must not hide what is about to be changed.
  const picked = rows.flatMap(([, its]) => its).filter((one) => chosen.has(idOf(refOf(one))));
  const isChosen = (its: readonly ListedFinding[]) =>
    its.length > 0 && its.every((one) => chosen.has(idOf(refOf(one))));
  const choose = (its: readonly ListedFinding[], on: boolean) => {
    const next = new Set(picked.map((one) => idOf(refOf(one))));
    for (const one of its) {
      if (on) next.add(idOf(refOf(one)));
      else next.delete(idOf(refOf(one)));
    }
    setChosen(next);
  };
  const change = (patch: Partial<FindingsFilter>) => onFilter({ ...filter, ...patch });
  const isFiltered = JSON.stringify(filter) !== JSON.stringify(NO_FINDINGS_FILTER);
  const releases = releasesOf(markers).reverse();
  const nameOfRelease = new Map(releases.map((release) => [release.id, releaseLabel(release)]));
  const scannedIds = new Set(security.scans.map((scan) => scan.releaseId));
  const everyListed = rows.flatMap(([, its]) => its);
  /** The release its ticket is for: one it can still be fixed in, if any. */
  const releaseOf = ({ serviceId, key }: FindingRef): Milestone | undefined => {
    const its = all.find((one) => one.service.id === serviceId && one.key === key);
    const having = (its?.releaseIds ?? []).flatMap(
      (id) => releases.find((release) => release.id === id) ?? [],
    );
    return having.find((release) => !isShipped(release)) ?? having[0];
  };

  return (
    <>
      <SettledTickets shown={shown} doc={doc} markers={markers} onOpenItem={onOpenItem} />
      <div className="security-filters">
        <div className="requirements-view__search-wrap">
          <Search size={13} className="requirements-view__search-icon" />
          <input
            className="requirements-view__search-input"
            aria-label="Search findings"
            placeholder="Search findings..."
            value={filter.search}
            onChange={(event) => change({ search: event.target.value })}
          />
          {filter.search && (
            <button
              type="button"
              className="requirements-view__search-clear"
              aria-label="Clear search"
              onClick={() => change({ search: '' })}
            >
              <X size={12} />
            </button>
          )}
        </div>
        <FilterMenu
          single
          label="Show"
          options={SHOWN}
          selected={[filter.shown]}
          onToggle={(value) => change({ shown: value as FindingsShown })}
          onClear={() => change({ shown: 'outstanding' })}
          clearText={null}
        />
        <FilterMenu
          label="Severity"
          options={SEVERITIES.map((value) => ({ value, label: SEVERITY_LABELS[value] }))}
          selected={filter.severities}
          onToggle={(value) =>
            change({ severities: toggled(filter.severities, value as Severity) })
          }
          onClear={() => change({ severities: [] })}
        />
        <FilterMenu
          label="Service"
          options={security.services
            .filter((service) => !service.archivedAt)
            .map((service) => ({ value: service.id, label: service.name }))}
          selected={filter.serviceIds}
          onToggle={(value) => change({ serviceIds: toggled(filter.serviceIds, value) })}
          onClear={() => change({ serviceIds: [] })}
        />
        <FilterMenu
          label="Release"
          options={releases
            .filter((release) => scannedIds.has(release.id))
            .map((release) => ({
              value: release.id,
              label: releaseLabel(release),
              ...(isShipped(release) ? { detail: 'Shipped' } : {}),
            }))}
          selected={filter.releaseIds}
          onToggle={(value) => change({ releaseIds: toggled(filter.releaseIds, value) })}
          onClear={() => change({ releaseIds: [] })}
        />
        <FilterMenu
          label="Decision"
          options={DECISION_STATUSES.map((value) => ({ value, label: DECISION_LABELS[value] }))}
          selected={filter.statuses}
          onToggle={(value) =>
            change({ statuses: toggled(filter.statuses, value as DecisionStatus) })
          }
          onClear={() => change({ statuses: [] })}
        />
        <FilterMenu
          single
          label="Ticket"
          options={[
            { value: 'yes', label: 'Has a ticket' },
            { value: 'no', label: 'No ticket' },
          ]}
          selected={filter.hasTicket === null ? [] : [filter.hasTicket ? 'yes' : 'no']}
          onToggle={(value) =>
            change({ hasTicket: filter.hasTicket === (value === 'yes') ? null : value === 'yes' })
          }
          onClear={() => change({ hasTicket: null })}
        />
        {isFiltered && (
          <button
            type="button"
            className="milestone-detail-modal__link-action"
            onClick={() => onFilter(NO_FINDINGS_FILTER)}
          >
            Clear filters
          </button>
        )}
      </div>
      <div className="security-filters" role="status">
        <span className="security-filters__count">
          {rows.length.toLocaleString('en-US')}{' '}
          {rows.length === 1 ? 'vulnerability' : 'vulnerabilities'}
        </span>
        {rows.length > 0 && <SeverityCounts counts={counts} />}
        {isLoading && <span className="store-admin__dim">Findings are still loading...</span>}
        {isCut && filter.shown !== 'outstanding' && (
          <span className="store-admin__dim">
            Older releases are left out past the {MAX_SCANS_READ} newest scans. A service’s History
            has them all.
          </span>
        )}
      </div>

      {rows.length === 0 ? (
        !isLoading && (
          <div className="team-view__empty-state">
            <Shield size={36} className="team-view__empty-icon" />
            <h3>{isFiltered ? 'No Findings Match' : 'Nothing Outstanding'}</h3>
            <p>
              {isFiltered
                ? 'Change or clear the filters to see more.'
                : 'The latest scans found nothing that is still to be dealt with.'}
            </p>
          </div>
        )
      ) : (
        <div className="store-admin__table-wrap security-findings">
          <table className="store-admin__table security-table" aria-label="Findings">
            <thead>
              <tr>
                {canChange && (
                  <th>
                    <input
                      type="checkbox"
                      aria-label={`Select all ${rows.length} listed`}
                      checked={isChosen(everyListed)}
                      onChange={(event) => choose(everyListed, event.target.checked)}
                    />
                  </th>
                )}
                <th>Severity</th>
                <th>Vulnerability</th>
                <th>Packages</th>
                <th>Upgrade to</th>
                <th>Services</th>
                <th>Found in</th>
                <th>Decision</th>
                <th>Tickets</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, limit).map(([id, its]) => {
                const [{ finding }] = its;
                const statuses = unique(its.map((one) => DECISION_LABELS[one.status])).join(', ');
                const tickets = new Map(
                  its.flatMap((one) => one.tickets).map((item) => [item.id, item]),
                );
                const due = its.some((one) => one.isReviewDue);
                return (
                  <tr key={id} data-vulnerability={id}>
                    {canChange && (
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Select ${id}`}
                          checked={isChosen(its)}
                          onChange={(event) => choose(its, event.target.checked)}
                        />
                      </td>
                    )}
                    <td>
                      <SeverityPill severity={finding.severity} />
                    </td>
                    <td className="security-findings__what">
                      <button
                        type="button"
                        className="milestone-detail-modal__link-action"
                        aria-label={`About ${id}`}
                        onClick={() => setReading(id)}
                      >
                        {id}
                      </button>
                      {finding.title && (
                        <span className="security-findings__title" title={finding.title}>
                          {finding.title}
                        </span>
                      )}
                    </td>
                    <td>
                      <Few all={unique(its.map((one) => one.finding.packageName))} />
                    </td>
                    <td>
                      <Few all={upgradesOf(its.map((one) => one.finding))} />
                    </td>
                    <td>
                      <Few all={unique(its.map((one) => one.service.name))} />
                    </td>
                    <td>
                      <Few
                        all={unique(its.flatMap((one) => one.releaseIds)).flatMap(
                          (releaseId) => nameOfRelease.get(releaseId) ?? [],
                        )}
                      />
                    </td>
                    <td>
                      {canChange ? (
                        <button
                          type="button"
                          className="milestone-detail-modal__link-action"
                          aria-label={`Decision on ${id}: ${statuses}`}
                          title={its.length === 1 ? its[0].decision?.reason : undefined}
                          onClick={() => setDeciding(its.map(refOf))}
                        >
                          {statuses}
                        </button>
                      ) : (
                        statuses
                      )}
                      {due && <span className="security-due">Review is due</span>}
                    </td>
                    <td>
                      {[...tickets.values()].map((item) => (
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
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ShowMore left={rows.length - limit} onMore={showMore} />

      {canChange && picked.length > 0 && (
        <div className="release-section__unassigned-actions security-chosen security-chosen--page">
          <span>
            {byVulnerability(picked).size} selected
            {picked.length > byVulnerability(picked).size && ` (${picked.length} findings)`}
          </span>
          <button
            type="button"
            className="milestone-detail-modal__add-work-btn"
            onClick={() => setIsMakingTickets(true)}
          >
            <ListPlus size={13} />
            <span>Create tickets</span>
          </button>
          <button
            type="button"
            className="milestone-detail-modal__add-work-btn"
            onClick={() => setDeciding(picked.map(refOf))}
          >
            <Scale size={13} />
            <span>Decide</span>
          </button>
        </div>
      )}

      {reading !== null && (
        <VulnerabilityOverview
          id={reading}
          doc={doc}
          markers={markers}
          onOpenItem={onOpenItem}
          onOpenRelease={onOpenRelease}
          onClose={() => setReading(null)}
        />
      )}
      {deciding && (
        <DecisionDialog
          shown={shown}
          findings={deciding}
          onClose={() => {
            setDeciding(null);
            setChosen(new Set());
          }}
        />
      )}
      {isMakingTickets && requirements && (
        <TicketsDialog
          shown={shown}
          requirements={requirements}
          doc={doc}
          releaseOf={releaseOf}
          findings={picked.map(refOf)}
          findingOf={({ serviceId, key }) =>
            all.find((one) => one.service.id === serviceId && one.key === key)?.finding
          }
          onClose={() => {
            setIsMakingTickets(false);
            setChosen(new Set());
          }}
        />
      )}
    </>
  );
}
