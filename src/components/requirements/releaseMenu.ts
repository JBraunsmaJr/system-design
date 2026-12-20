import type { Milestone } from '../../domain/timeline/milestones';
import {
  buildReleaseIndex,
  isShipped,
  type ReleaseIndex,
  releaseLabel,
  releasesOf,
} from '../../domain/timeline/releases';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import type { MenuOption } from './MenuPicker';

/** The releases as menu options: those still to ship first. */
export function releaseOptions(markers: readonly Milestone[]): MenuOption[] {
  const releases = releasesOf(markers);
  return [
    ...releases
      .filter((release) => !isShipped(release))
      .map((release) => ({ id: release.id, label: releaseLabel(release), group: 'Planned' })),
    ...releases
      .filter(isShipped)
      .reverse()
      .map((release) => ({ id: release.id, label: releaseLabel(release), group: 'Shipped' })),
  ];
}

/** One index per document and set of markers, however many items ask. */
const indexes = new WeakMap<
  RequirementsDocument,
  { markers: readonly Milestone[]; index: ReleaseIndex }
>();

export function releaseIndexFor(
  doc: RequirementsDocument,
  markers: readonly Milestone[],
): ReleaseIndex {
  const held = indexes.get(doc);
  if (held && held.markers === markers) return held.index;
  const index = buildReleaseIndex(doc, markers);
  indexes.set(doc, { markers, index });
  return index;
}
