import { useState } from 'react';
import { useBatches } from '../../common/hooks/useBatches';
import type { RequirementItem } from '../../domain/requirements/requirementsTypes';
import type { FindingState } from '../../domain/security/releaseSecurity';
import {
  DECISION_LABELS,
  isSevere,
  noFixLabel,
  upgradeTo,
} from '../../domain/security/securityTypes';
import { formatPlanDateInFull } from '../../domain/timeline/planDates';
import { SeverityPill } from './SeverityCounts';
import { VulnerabilityDialog } from './VulnerabilityDialog';

/**
 * What a scan found in one service: critical and high, and the rest when
 * asked for.
 */
export function FindingsTable({
  label,
  findings,
  ticketsOf,
  onOpenTicket,
  selected,
  onSelect,
  onDecide,
}: {
  label: string;
  findings: readonly FindingState[];
  ticketsOf: (key: string) => readonly RequirementItem[];
  onOpenTicket?: (itemId: string) => void;
  /** The chosen ones' keys. Left out with `onSelect`, none can be chosen. */
  selected?: ReadonlySet<string>;
  onSelect?: (keys: readonly string[], on: boolean) => void;
  onDecide?: (key: string) => void;
}) {
  const [showsAll, setShowsAll] = useState(false);
  const [reading, setReading] = useState<FindingState | null>(null);
  const severe = findings.filter((state) => isSevere(state.finding.severity));
  const others = findings.length - severe.length;
  const listed = showsAll ? findings : severe;
  const { limit, showMore } = useBatches(String(showsAll));
  const isAllSelected = listed.length > 0 && listed.every((state) => selected?.has(state.key));
  return (
    <>
      {listed.length > 0 && (
        <div className="store-admin__table-wrap security-table-wrap">
          <table className="store-admin__table security-table" aria-label={label}>
            <thead>
              <tr>
                {onSelect && (
                  <th>
                    <input
                      type="checkbox"
                      aria-label={`Select all ${listed.length} listed`}
                      checked={isAllSelected}
                      onChange={(event) =>
                        onSelect(
                          listed.map((state) => state.key),
                          event.target.checked,
                        )
                      }
                    />
                  </th>
                )}
                <th>Severity</th>
                <th>Vulnerability</th>
                <th>Package</th>
                <th>Upgrade to</th>
                <th>Decision</th>
                <th>Tickets</th>
              </tr>
            </thead>
            <tbody>
              {listed.slice(0, limit).map((state) => {
                const { finding, key, decision } = state;
                const status = DECISION_LABELS[state.status];
                return (
                  <tr key={key} data-finding={key}>
                    {onSelect && (
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Select ${finding.id} in ${finding.packageName}`}
                          checked={selected?.has(key) ?? false}
                          onChange={(event) => onSelect([key], event.target.checked)}
                        />
                      </td>
                    )}
                    <td>
                      <SeverityPill severity={finding.severity} />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="milestone-detail-modal__link-action"
                        aria-label={`About ${finding.id} in ${finding.packageName}`}
                        title={finding.title}
                        onClick={() => setReading(state)}
                      >
                        {finding.id}
                      </button>
                      {(state.isSinceShipping || state.isNew) && (
                        <span className="security-new">
                          {state.isSinceShipping ? 'Since shipping' : 'New'}
                        </span>
                      )}
                    </td>
                    <td>
                      {finding.packageName}{' '}
                      <span className="store-admin__dim">{finding.installed}</span>
                    </td>
                    <td>
                      {finding.fixed ? (
                        upgradeTo(finding)
                      ) : (
                        <span className="store-admin__dim">{noFixLabel(finding)}</span>
                      )}
                    </td>
                    <td>
                      {onDecide ? (
                        <button
                          type="button"
                          className="milestone-detail-modal__link-action"
                          aria-label={`Decision on ${finding.id} in ${finding.packageName}: ${status}`}
                          title={decision?.reason}
                          onClick={() => onDecide(key)}
                        >
                          {status}
                        </button>
                      ) : (
                        <span title={decision?.reason}>{status}</span>
                      )}
                      {state.isReviewDue && decision?.reviewOn && (
                        <span className="security-due">
                          Review was due {formatPlanDateInFull(decision.reviewOn)}
                        </span>
                      )}
                    </td>
                    <td>
                      {ticketsOf(key).map((item) =>
                        onOpenTicket ? (
                          <button
                            key={item.id}
                            type="button"
                            className="milestone-detail-modal__link-action"
                            title={item.title}
                            onClick={() => onOpenTicket(item.id)}
                          >
                            {item.id}
                          </button>
                        ) : (
                          <span key={item.id} title={item.title}>
                            {item.id}{' '}
                          </span>
                        ),
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {/* Not ShowMore: this is not what scrolls, the dialog around it is. */}
      {listed.length > limit && (
        <button type="button" className="show-more" onClick={showMore}>
          Show more ({(listed.length - limit).toLocaleString('en-US')} left)
        </button>
      )}
      {others > 0 && (
        <button
          type="button"
          className="milestone-detail-modal__link-action"
          onClick={() => setShowsAll(!showsAll)}
        >
          {showsAll
            ? 'Show critical and high only'
            : `Show ${others.toLocaleString('en-US')} of lower severity`}
        </button>
      )}
      {reading && (
        <VulnerabilityDialog
          finding={reading.finding}
          onDecide={
            onDecide &&
            (() => {
              setReading(null);
              onDecide(reading.key);
            })
          }
          onClose={() => setReading(null)}
        />
      )}
    </>
  );
}
