import { Bug, PackageCheck } from 'lucide-react';
import {
  canTargetRelease,
  epicDelivery,
  isDelivered,
  isShipped,
  releaseLabel,
  releasesOf,
} from '../../domain/timeline/releases';
import {
  isBugItem,
  isItemWorkable,
  isSecurityItem,
} from '../../domain/requirements/requirementsRegistry';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import { SecurityTicketFacts } from '../security/SecurityTicketFacts';
import { ValuePicker } from './ValuePicker';
import { ReleasePicker } from './ReleasePicker';
import { releaseIndexFor } from './releaseMenu';
import { useMarkers } from './releasesContext';
import { useWorkflow } from './workflowContext';

interface ItemReleaseFieldsProps {
  doc: RequirementsDocument;
  item: RequirementItem;
  /** Left out, the release is shown and cannot be changed. */
  onUpdateItem?: (id: string, patch: Partial<RequirementItem>) => void;
}

/**
 * An item's release among its other pickers: the release work ships in and
 * the one it was found in; on an epic, its target release and how much of
 * it has shipped. Nothing at all while the plan has no release.
 */
export function ItemReleaseFields({ doc, item, onUpdateItem }: ItemReleaseFieldsProps) {
  const markers = useMarkers();
  const workflow = useWorkflow();
  const workable = isItemWorkable(doc, item);
  const epic = !workable && canTargetRelease(doc, item);
  if (!workable && !epic) return null;
  const bug = isBugItem(doc, item) || isSecurityItem(doc, item);
  if (releasesOf(markers).length === 0) {
    // A bug, or security work, always has the place for it, so it reads as one from the
    // start; with no release on the plan there is nothing to choose yet.
    return bug && onUpdateItem ? (
      <ValuePicker
        label="Release this was found in"
        value=""
        options={[]}
        placeholder="Found in"
        icon={<Bug size={11} />}
        disabled
        title="Add a release on the plan to say which one this was found in"
        onChange={() => {}}
      />
    ) : null;
  }
  const index = releaseIndexFor(doc, markers);
  const release = index.releaseOf(item);
  const found = index.foundIn(item);

  if (epic) {
    const delivery = epicDelivery(index, workflow, item);
    return (
      <>
        {onUpdateItem ? (
          <ReleasePicker
            markers={markers}
            value={item.releaseId}
            kind="target"
            onChange={(releaseId) => onUpdateItem(item.id, { releaseId })}
          />
        ) : (
          release && (
            <span className="delivered-badge delivered-badge--waiting">
              {releaseLabel(release)}
            </span>
          )
        )}
        {delivery.releasing > 0 && (
          <span
            className={`delivered-badge${delivery.isDelivered ? '' : ' delivered-badge--waiting'}`}
            data-epic-delivery={
              delivery.isDelivered ? 'delivered' : delivery.complete ? 'complete' : 'open'
            }
            title={
              delivery.isDelivered
                ? 'All of its work is closed, and everything with a release has shipped'
                : `${delivery.delivered} of the ${delivery.releasing} work items that have a release are delivered` +
                  (delivery.releases.length > 1
                    ? `, across ${delivery.releases.map(releaseLabel).join(', ')}`
                    : '')
            }
          >
            <PackageCheck size={11} />
            {delivery.isDelivered
              ? 'Delivered'
              : `${delivery.complete ? 'Complete · ' : ''}${delivery.delivered}/${delivery.releasing} shipped`}
          </span>
        )}
      </>
    );
  }

  const delivered = isDelivered(index, workflow, item);
  return (
    <>
      {onUpdateItem ? (
        <ReleasePicker
          markers={markers}
          value={item.releaseId}
          inherited={index.sourceOf(item) === 'epic' ? release : undefined}
          onChange={(releaseId) => onUpdateItem(item.id, { releaseId })}
        />
      ) : (
        release &&
        !delivered && (
          <span className="delivered-badge delivered-badge--waiting">{releaseLabel(release)}</span>
        )
      )}
      {delivered && release && (
        <span
          className="delivered-badge"
          data-delivered={item.id}
          title={`Done, and ${releaseLabel(release)} shipped ${release.shippedAt}`}
        >
          <PackageCheck size={11} />
          Delivered
        </span>
      )}
      {release && isShipped(release) && !delivered && (
        <span
          className="delivered-badge delivered-badge--waiting"
          title={`${releaseLabel(release)} has shipped and this is not done. Move it to another release.`}
        >
          Missed {releaseLabel(release)}
        </span>
      )}
      {/* Bugs and vulnerabilities are found in a release. Other work shows it only when it
          already says so, so that nothing recorded is hidden. */}
      {onUpdateItem
        ? (bug ? found || item.foundInReleaseId === undefined : found) && (
            <ReleasePicker
              markers={markers}
              value={item.foundInReleaseId}
              kind="found-in"
              onChange={(foundInReleaseId) => onUpdateItem(item.id, { foundInReleaseId })}
            />
          )
        : found && (
            <span className="delivered-badge delivered-badge--waiting">
              Found in {releaseLabel(found)}
            </span>
          )}
      <SecurityTicketFacts item={item} />
    </>
  );
}
