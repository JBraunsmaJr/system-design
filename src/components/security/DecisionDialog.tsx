import { useState } from 'react';
import { Button } from '../../common/components/button/Button';
import {
  DECISION_LABELS,
  DECISION_STATUSES,
  type DecisionStatus,
  decisionProblem,
  idOfKey,
  needsReason,
  needsReview,
  packageOfKey,
} from '../../domain/security/securityTypes';
import { decisionHistory, latestFinding } from '../../domain/security/releaseSecurity';
import type { FindingRef } from '../../domain/security/securityTickets';
import { formatPlanDateInFull } from '../../domain/timeline/planDates';
import { MenuPicker } from '../requirements/MenuPicker';
import { MemberPicker } from '../team/MemberPicker';
import { useMyTeamMemberId } from '../team/myTeamMember';
import { formatWhen } from '../workspace/useTrustedWorkspaces';
import { SecurityDialog } from './SecurityDialog';
import type { ShownSecurity } from './securityContext';
import { VulnerabilityDialog } from './VulnerabilityDialog';

const HINTS: Record<DecisionStatus, string> = {
  open: 'Nobody has decided yet, or a decision is taken back.',
  'fix-planned': 'It will be fixed. It stays outstanding until a scan no longer reports it.',
  'not-affected': 'The service is not exposed to it. It no longer counts as outstanding.',
  'risk-accepted': 'It is known and lived with until the review date.',
  deferred: 'It is put off until the review date.',
};

/** Records what was decided about one finding, or the same about several. */
export function DecisionDialog({
  shown,
  findings,
  onClose,
}: {
  shown: ShownSecurity;
  findings: readonly FindingRef[];
  onClose: () => void;
}) {
  const { store, security, team, nameOf } = shown;
  const myMemberId = useMyTeamMemberId();
  const only = findings.length === 1 ? findings[0] : undefined;
  const history = only ? decisionHistory(security, only.serviceId, only.key) : [];
  const [standing] = history;
  const finding = only && latestFinding(security, only.serviceId, only.key);
  const [isReading, setIsReading] = useState(false);
  const [status, setStatus] = useState<DecisionStatus>(standing?.status ?? 'open');
  const [reason, setReason] = useState(standing?.reason ?? '');
  const [ownerId, setOwnerId] = useState(
    standing?.ownerId && (shown.merged.get(standing.ownerId) ?? standing.ownerId),
  );
  const [reviewOn, setReviewOn] = useState(standing?.reviewOn ?? '');
  const draft = {
    status,
    reason: status === 'open' ? undefined : reason,
    ...(needsReview(status) ? { ownerId, reviewOn } : {}),
  };
  const problem = decisionProblem(draft);

  const save = () => {
    const byService = new Map<string, string[]>();
    for (const { serviceId, key } of findings) {
      byService.set(serviceId, [...(byService.get(serviceId) ?? []), key]);
    }
    for (const [serviceId, keys] of byService) {
      store.decide(serviceId, keys, draft, myMemberId ?? undefined);
    }
    onClose();
  };

  return (
    <SecurityDialog
      title={
        only
          ? `${idOfKey(only.key)} in ${packageOfKey(only.key)}`
          : `Decide on ${findings.length} findings`
      }
      onClose={onClose}
      footer={
        <>
          {problem && (
            <span className="security-problem security-grow" role="status">
              {problem}
            </span>
          )}
          <Button size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" disabled={problem !== null} onClick={save}>
            Save decision
          </Button>
        </>
      }
    >
      {finding && (
        <p className="milestone-detail-modal__info-hint">
          {finding.title}{' '}
          <button
            type="button"
            className="milestone-detail-modal__link-action"
            onClick={() => setIsReading(true)}
          >
            Description and fix
          </button>
        </p>
      )}
      <div className="security-field">
        <span>Decision</span>
        <MenuPicker
          label="Decision"
          value={status}
          placeholder="Open"
          width={200}
          options={DECISION_STATUSES.map((id) => ({
            id,
            label: DECISION_LABELS[id],
            description: HINTS[id],
          }))}
          onChange={(id) => setStatus(id as DecisionStatus)}
        />
      </div>
      <p className="milestone-detail-modal__info-hint">{HINTS[status]}</p>
      {status !== 'open' && (
        <label className="security-field security-field--tall">
          <span>{needsReason(status) ? 'Reason' : 'Reason (optional)'}</span>
          <textarea
            className="milestone-detail-modal__textarea"
            rows={3}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
      )}
      {needsReview(status) && (
        <>
          <div className="security-field">
            <span>Owner</span>
            <MemberPicker
              team={team}
              assigneeId={ownerId}
              onAssign={setOwnerId}
              onClear={() => setOwnerId(undefined)}
            />
          </div>
          <label className="security-field">
            <span>Review on</span>
            <input
              type="date"
              className="milestone-detail-modal__date-input"
              value={reviewOn}
              onChange={(event) => setReviewOn(event.target.value)}
            />
          </label>
        </>
      )}
      {history.length > 0 && (
        <>
          <h4 className="release-section__subtitle">History</h4>
          <ul className="security-history" aria-label="Decision history">
            {history.map((decision) => (
              <li key={decision.id}>
                <strong>{DECISION_LABELS[decision.status]}</strong>{' '}
                <span className="store-admin__dim">
                  {formatWhen(decision.at)}
                  {decision.by && ` by ${nameOf(decision.by)}`}
                </span>
                {decision.reason && <p>{decision.reason}</p>}
                {decision.reviewOn && (
                  <p className="milestone-detail-modal__info-hint">
                    Owner: {nameOf(decision.ownerId)} · Review on{' '}
                    {formatPlanDateInFull(decision.reviewOn)}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {finding && isReading && (
        <VulnerabilityDialog finding={finding} onClose={() => setIsReading(false)} />
      )}
    </SecurityDialog>
  );
}
