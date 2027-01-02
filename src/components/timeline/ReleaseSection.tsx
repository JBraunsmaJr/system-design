import { useMemo, useState } from 'react';
import { AlertTriangle, Check, PackageCheck, Presentation, Undo2, X } from 'lucide-react';
import { CollapsibleSection } from '../../common/components/CollapsibleSection';
import type { Milestone } from '../../domain/timeline/milestones';
import { getMilestoneRelatedItemIds } from '../../domain/timeline/milestones';
import {
  buildReleaseIndex,
  canTargetRelease,
  doneWithoutRelease,
  isShipped,
  NO_RELEASE,
  parseShippedAt,
  releaseLabel,
  summarizeRelease,
  todayAsDay,
} from '../../domain/timeline/releases';
import { getItemType, isItemWorkable } from '../../domain/requirements/requirementsRegistry';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import { isClosed, isDone, isUnderWay, resolveStatus } from '../../domain/requirements/workflow';
import { releaseSecurityOf, shippingConcerns } from '../../domain/security/releaseSecurity';
import { useSecurity } from '../security/securityContext';
import { useWorkflow } from '../requirements/workflowContext';
import { MenuPicker } from '../requirements/MenuPicker';
import { releaseOptions } from '../requirements/releaseMenu';
import { WorkList } from './WorkList';

interface ReleaseSectionProps {
  release: Milestone;
  /** Every marker of the plan, for the other releases. */
  markers: readonly Milestone[];
  doc: RequirementsDocument;
  onUpdateMilestone?: (id: string, patch: Partial<Omit<Milestone, 'id'>>) => void;
  /** Left out, the release's tickets are shown and cannot be changed. */
  onUpdateItems?: (updates: { id: string; patch: Partial<RequirementItem> }[]) => void;
  onSelectItem?: (itemId: string) => void;
  /** Opens the outline of the release's demo. */
  onOpenDemo?: () => void;
}

const days = (count: number) => `${count} day${count === 1 ? '' : 's'}`;

/**
 * What a release marker says beyond any other marker: whether it has
 * shipped, the work that ships in it, and what is known once it has.
 */
export function ReleaseSection({
  release,
  markers,
  doc,
  onUpdateMilestone,
  onUpdateItems,
  onSelectItem,
  onOpenDemo,
}: ReleaseSectionProps) {
  const workflow = useWorkflow();
  const security = useSecurity()?.security;
  const concerns = useMemo(
    () =>
      security && !isShipped(release) ? shippingConcerns(releaseSecurityOf(security, release)) : [],
    [security, release],
  );
  const index = useMemo(() => buildReleaseIndex(doc, markers), [doc, markers]);
  const summary = useMemo(
    () => summarizeRelease(doc, index, workflow, release),
    [doc, index, workflow, release],
  );
  const unassigned = useMemo(
    () => doneWithoutRelease(doc, index, workflow),
    [doc, index, workflow],
  );
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const picked = unassigned.filter((item) => chosen.has(item.id));

  // Work and epics associated with the marker that name no release yet.
  const associated = useMemo(() => {
    const ids = new Set(getMilestoneRelatedItemIds(release));
    return doc.items.filter(
      (item) =>
        ids.has(item.id) &&
        // Work goes in the release; an epic takes it as its target.
        (isItemWorkable(doc, item) || canTargetRelease(doc, item)) &&
        !index.releaseOf(item) &&
        !index.isExcluded(item),
    );
  }, [doc, index, release]);

  const foundOpen = summary.foundIn.filter((item) => !isClosed(workflow, item)).length;
  const shippedAt = parseShippedAt(release.shippedAt);
  const others = releaseOptions(markers.filter((marker) => marker.id !== release.id)).filter(
    (option) => option.group === 'Planned',
  );
  const assign = (items: RequirementItem[], releaseId: string | undefined) =>
    onUpdateItems?.(items.map((item) => ({ id: item.id, patch: { releaseId } })));
  /** Out of this release: back to no release, or past its epic's target. */
  const takeOut = (item: RequirementItem) =>
    assign([item], index.sourceOf(item) === 'epic' ? NO_RELEASE : undefined);

  const row = (item: RequirementItem, actions: React.ReactNode) => {
    const itemType = getItemType(doc, item.typeId);
    return (
      <li key={item.id} className="milestone-detail-modal__work-row" data-release-item={item.id}>
        <div className="milestone-detail-modal__work-info">
          <span
            className="milestone-detail-modal__item-id"
            style={{ color: itemType?.color ?? 'var(--accent)' }}
          >
            {item.id}
          </span>
          <span className="milestone-detail-modal__work-title" title={item.title || 'Untitled'}>
            {item.title || 'Untitled'}
          </span>
          <span
            className={`milestone-detail-modal__status-pill${
              isDone(workflow, item)
                ? ' milestone-detail-modal__status-pill--done'
                : isUnderWay(workflow, item)
                  ? ' milestone-detail-modal__status-pill--in_progress'
                  : ''
            }`}
          >
            {resolveStatus(workflow, item.status).label}
          </span>
          {index.sourceOf(item) === 'epic' && (
            <span className="release-section__from-epic" title="Takes its epic's target release">
              from its epic
            </span>
          )}
        </div>
        <div className="milestone-detail-modal__work-row-actions">
          {onSelectItem && (
            <button
              type="button"
              className="milestone-detail-modal__link-action"
              onClick={() => onSelectItem(item.id)}
              title={`Open ${item.id} details`}
            >
              View Item
            </button>
          )}
          {actions}
        </div>
      </li>
    );
  };

  return (
    <div className="milestone-detail-modal__section release-section">
      <div className="milestone-detail-modal__section-header">
        <h3 className="milestone-detail-modal__section-title">Release</h3>
        {onOpenDemo && (
          <button
            type="button"
            className="milestone-detail-modal__add-work-btn release-section__demo"
            onClick={onOpenDemo}
            title="See this release as a demo, epic by epic, and present it"
          >
            <Presentation size={13} />
            <span>Demo</span>
          </button>
        )}
        {shippedAt ? (
          <span className="release-section__state release-section__state--shipped">
            <PackageCheck size={13} />
            Shipped
            {onUpdateMilestone ? (
              <>
                <input
                  type="date"
                  className="milestone-detail-modal__date-input"
                  aria-label="Shipped on"
                  value={shippedAt}
                  max={todayAsDay()}
                  onChange={(event) => {
                    const day = parseShippedAt(event.target.value);
                    if (day) onUpdateMilestone(release.id, { shippedAt: day });
                  }}
                />
                <button
                  type="button"
                  className="milestone-detail-modal__add-work-btn"
                  onClick={() => onUpdateMilestone(release.id, { shippedAt: undefined })}
                  title="This release has not shipped after all"
                >
                  <Undo2 size={13} />
                  <span>Not shipped</span>
                </button>
              </>
            ) : (
              ` ${shippedAt}`
            )}
          </span>
        ) : (
          onUpdateMilestone && (
            <button
              type="button"
              className="milestone-detail-modal__add-work-btn release-section__ship"
              onClick={() => onUpdateMilestone(release.id, { shippedAt: todayAsDay() })}
              title="Say that this release shipped today. The date can be changed afterward."
            >
              <PackageCheck size={13} />
              <span>Mark as shipped</span>
            </button>
          )
        )}
      </div>

      {onUpdateMilestone && concerns.length > 0 && (
        <div className="release-section__flag" role="status" data-shipping-concerns>
          <AlertTriangle size={14} />
          <span>Before you ship: {concerns.join(' ')}</span>
        </div>
      )}

      {summary.items.length === 0 && (
        <p className="milestone-detail-modal__info-hint" data-release-summary>
          No work ships in this release yet.
        </p>
      )}
      {summary.waited && (
        <p className="milestone-detail-modal__info-hint">
          Done to shipped: {days(summary.waited.median)} typical, {days(summary.waited.longest)}{' '}
          longest
          {summary.waited.counted < summary.done.length &&
            ` (of the ${summary.waited.counted} with a recorded finish)`}
          .
        </p>
      )}
      {!isShipped(release) && summary.items.length > 0 && summary.open.length === 0 && (
        <p className="milestone-detail-modal__info-hint">
          Everything in this release is closed. It is delivered once the release is marked as
          shipped.
        </p>
      )}

      {summary.shipped && summary.open.length > 0 && (
        <div className="release-section__flag" role="status">
          <AlertTriangle size={14} />
          <span>
            {summary.open.length === 1
              ? '1 ticket was still open when this shipped.'
              : `${summary.open.length} tickets were still open when this shipped.`}{' '}
            Move {summary.open.length === 1 ? 'it' : 'them'} to another release.
          </span>
          {onUpdateItems && (
            <MenuPicker
              label="Move the open tickets to another release"
              value=""
              placeholder="Move all to"
              width={230}
              options={[{ id: NO_RELEASE, label: 'No release' }, ...others]}
              onChange={(id) => assign(summary.open, id)}
            />
          )}
        </div>
      )}

      {onUpdateItems && associated.length > 0 && (
        <button
          type="button"
          className="milestone-detail-modal__add-work-btn release-section__adopt"
          onClick={() => assign(associated, release.id)}
        >
          <Check size={13} />
          <span>
            Add the {associated.length} associated item{associated.length === 1 ? '' : 's'} to this
            release
          </span>
        </button>
      )}

      {summary.items.length > 0 && (
        <CollapsibleSection
          title="In this release"
          startsOpen
          summary={
            <span data-release-summary>
              {`${summary.done.length} of ${summary.items.length} done` +
                (summary.points > 0 ? ` · ${summary.donePoints} of ${summary.points} pts` : '') +
                (summary.dropped.length > 0 ? ` · ${summary.dropped.length} dropped` : '') +
                (summary.shipped && summary.done.length > 0
                  ? ` · ${summary.done.length} delivered`
                  : '')}
            </span>
          }
        >
          <WorkList
            label="Work in this release"
            items={[...summary.open, ...summary.done, ...summary.dropped]}
          >
            {(item) =>
              row(
                item,
                onUpdateItems && (
                  <button
                    type="button"
                    className="milestone-detail-modal__remove-work-btn"
                    onClick={() => takeOut(item)}
                    title={`Take ${item.id} out of this release`}
                    aria-label={`Take ${item.id} out of this release`}
                  >
                    <X size={13} />
                  </button>
                ),
              )
            }
          </WorkList>
        </CollapsibleSection>
      )}

      {summary.foundIn.length > 0 && (
        <CollapsibleSection
          title="Found in this release"
          summary={`${summary.foundIn.length} ${summary.foundIn.length === 1 ? 'ticket' : 'tickets'} · ${
            foundOpen > 0 ? `${foundOpen} still open` : 'all closed'
          }`}
        >
          <WorkList label="Found in this release" items={summary.foundIn}>
            {(item) => row(item, null)}
          </WorkList>
        </CollapsibleSection>
      )}

      {onUpdateItems && unassigned.length > 0 && (
        <CollapsibleSection
          title="Done, with no release"
          summary={`${unassigned.length} to sort out`}
          isWarning
        >
          <p className="milestone-detail-modal__info-hint">
            Finished work that names no release. Add it to this one, or say it ships in none.
          </p>
          <WorkList label="Done, with no release" items={unassigned}>
            {(item) =>
              row(
                item,
                <input
                  type="checkbox"
                  aria-label={`Select ${item.id}`}
                  checked={chosen.has(item.id)}
                  onChange={(event) => {
                    const next = new Set(chosen);
                    if (event.target.checked) next.add(item.id);
                    else next.delete(item.id);
                    setChosen(next);
                  }}
                />,
              )
            }
          </WorkList>
          <div className="release-section__unassigned-actions">
            <button
              type="button"
              className="milestone-detail-modal__add-work-btn"
              onClick={() =>
                setChosen(
                  picked.length === unassigned.length
                    ? new Set()
                    : new Set(unassigned.map((item) => item.id)),
                )
              }
            >
              {picked.length === unassigned.length
                ? 'Select none'
                : `Select all ${unassigned.length}`}
            </button>
            <button
              type="button"
              className="milestone-detail-modal__add-work-btn"
              disabled={picked.length === 0}
              onClick={() => {
                assign(picked, release.id);
                setChosen(new Set());
              }}
            >
              <Check size={13} />
              <span>
                Add {picked.length > 0 ? picked.length : ''} to {releaseLabel(release)}
              </span>
            </button>
            <button
              type="button"
              className="milestone-detail-modal__add-work-btn"
              disabled={picked.length === 0}
              onClick={() => {
                assign(picked, NO_RELEASE);
                setChosen(new Set());
              }}
              title="These ship in no release. They leave this list."
            >
              <X size={13} />
              <span>No release</span>
            </button>
          </div>
        </CollapsibleSection>
      )}
    </div>
  );
}
