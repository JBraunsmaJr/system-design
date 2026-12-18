import { useMemo, useState } from 'react';
import { BadgeCheck, ExternalLink, KanbanSquare } from 'lucide-react';
import plur from 'plur';
import { BaseModal } from '../../common/components/modal/BaseModal';
import { Button } from '../../common/components/button/Button';
import type { PlanPromotion } from '../../collab/trusted/useWorkspaceItems';
import { getItemType } from '../../domain/requirements/requirementsRegistry';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';

interface PromotionBarProps {
  /** Null where there is nothing to offer: no workspace, or a store that
   * has no official items. */
  promotion: PlanPromotion | null;
  requirements: RequirementsDocument;
  /** Where the workspace's plan page is, when there is one to open. */
  planUrl?: string | null;
}

const BLOCKED: Record<NonNullable<PlanPromotion['blocked']>, string> = {
  'view-only': 'You can view this workspace but not change it, so you cannot promote.',
  offline: 'Promoting needs a connection to the workspace.',
  cadence:
    "Promoting needs this document to use the workspace's sprints first: official items are planned against them.",
  key: 'The workspace has no key for its item ids yet. An owner of the workspace chooses it.',
};

/**
 * One line under the Plan tab's section links about making the plan
 * official (docs/workspace-plan.md): the way to promote a plan that is
 * still the document's own, and after that a count of the drafts, always
 * in view, with the way to promote them.
 */
export function PromotionBar({ promotion, requirements, planUrl = null }: PromotionBarProps) {
  const [open, setOpen] = useState(false);
  if (!promotion) return null;
  const { drafts, promoted, workspaceName } = promotion;
  if (drafts.length === 0 && !promoted) return null;
  return (
    <>
      <p className={`plan-promotion-bar${drafts.length > 0 ? ' plan-promotion-bar--drafts' : ''}`}>
        <BadgeCheck size={13} aria-hidden="true" />
        {promoted ? (
          drafts.length > 0 ? (
            <span>
              <strong>
                {drafts.length} {plur('draft', drafts.length)}
              </strong>{' '}
              not yet official in <strong>{workspaceName}</strong>.
            </span>
          ) : (
            <span>
              This document's work items are official in <strong>{workspaceName}</strong>.
            </span>
          )
        ) : (
          <span>
            This plan is the document's own. Promote it to make its work items official in{' '}
            <strong>{workspaceName}</strong>.
          </span>
        )}
        {planUrl && (
          <a
            className="plan-promotion-bar__plan"
            href={planUrl}
            target="_blank"
            rel="noopener"
            title={`The plan of ${workspaceName}: its official work items, across every document`}
          >
            <KanbanSquare size={13} aria-hidden="true" />
            Open workspace plan
            <ExternalLink size={11} aria-hidden="true" />
          </a>
        )}
        {drafts.length > 0 && (
          <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
            {promoted ? 'Promote drafts' : 'Promote plan'}
          </Button>
        )}
      </p>
      {open && (
        <PromoteModal
          promotion={promotion}
          requirements={requirements}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function PromoteModal({
  promotion,
  requirements,
  onClose,
}: {
  promotion: PlanPromotion;
  requirements: RequirementsDocument;
  onClose: () => void;
}) {
  const { drafts, promoted, workspaceName, key, blocked, canSetKey } = promotion;
  const [wantedKey, setWantedKey] = useState('');
  const [busy, setBusy] = useState(false);
  const byType = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of drafts) {
      const label = getItemType(requirements, item.typeId)?.label ?? item.typeId;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1]);
  }, [drafts, requirements]);

  const choosingKey = blocked === 'key' && canSetKey;
  const keyLooksRight = /^[A-Za-z][A-Za-z0-9]{1,9}$/.test(wantedKey.trim());
  const canGo = !busy && (blocked === null || (choosingKey && keyLooksRight));
  const shownKey = key ?? (keyLooksRight ? wantedKey.trim().toUpperCase() : 'KEY');

  const go = async () => {
    setBusy(true);
    try {
      if (choosingKey && (await promotion.setKey(wantedKey.trim())) === null) return;
      if ((await promotion.promote()) !== null) onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <BaseModal
      isOpen={true}
      onClose={onClose}
      title={
        promoted ? `Promote drafts to ${workspaceName}` : `Promote this plan to ${workspaceName}`
      }
      className="promote-modal"
      width={560}
      maxWidth="92vw"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!canGo} loading={busy} onClick={() => void go()}>
            Promote {drafts.length} {plur('item', drafts.length)}
          </Button>
        </>
      }
    >
      <p className="promote-modal__lead">
        {promoted
          ? 'These items were added after the plan was promoted. Promoting makes them official work items of the workspace.'
          : "Promoting makes this document's work items and epics official work items of the workspace. Requirements, goals, risks and decisions stay in the document."}
      </p>
      <ul className="promote-modal__counts">
        {byType.map(([label, count]) => (
          <li key={label}>
            <strong>{count}</strong> {label}
          </li>
        ))}
      </ul>
      <ul className="promote-modal__facts">
        <li>
          Each item gets an id from the workspace, like <strong>{shownKey}-12</strong>, which never
          changes. References to it in this document follow.
        </li>
        <li>
          An official item belongs to the workspace. It is changed only while the workspace can be
          reached, and it is canceled rather than deleted.
        </li>
        <li>This is not undone with Undo, and the document then stays in this workspace.</li>
      </ul>
      {choosingKey && (
        <label className="promote-modal__key">
          <span>
            Key for this workspace's item ids. It is chosen once: 2 to 10 letters and digits.
          </span>
          <input
            value={wantedKey}
            onChange={(event) => setWantedKey(event.target.value.toUpperCase())}
            placeholder="ENG"
            maxLength={10}
            autoFocus
            aria-label="Workspace item key"
          />
        </label>
      )}
      {blocked !== null && !choosingKey && (
        <p className="promote-modal__blocked" role="status">
          {BLOCKED[blocked]}
        </p>
      )}
    </BaseModal>
  );
}
