import { useState } from 'react';
import { BaseModal } from '../../common/components/modal/BaseModal';
import { Button } from '../../common/components/button/Button';
import type { SchedulePlacing } from '../../collab/trusted/useWorkspaceWork';
import { computeSprintDateRanges } from '../../domain/timeline/programIncrements';
import { suggestedSprint } from '../../domain/timeline/scheduleAdoption';
import { FilterMenu } from '../requirements/FilterMenu';

const shortDate = (iso: string): string => {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
};

/**
 * A document that joined a workspace with a schedule of its own: where the
 * tickets of each of its sprints go among the workspace's
 * (scheduleAdoption.ts). Sprints with the same dates were matched already;
 * these are the rest. Closing it leaves the document on its own schedule,
 * to be asked again next time.
 */
export function SchedulePlacementModal({
  placing,
  onClose,
}: {
  placing: SchedulePlacing;
  onClose: () => void;
}) {
  const { adoption, programIncrements, workspaceName } = placing;
  const [chosen, setChosen] = useState<Record<string, string | null>>(() =>
    Object.fromEntries(
      adoption.toPlace.map((sprint) => [
        sprint.sprintId,
        suggestedSprint(sprint, programIncrements),
      ]),
    ),
  );
  const options = programIncrements.flatMap((pi) => {
    const ranges = computeSprintDateRanges(pi);
    return pi.sprints.map((sprint) => {
      const range = ranges.find((r) => r.sprintId === sprint.id);
      return {
        value: sprint.id,
        label: `${pi.name || 'Untitled PI'}: ${sprint.name || 'Untitled sprint'}`,
        detail: range ? `${shortDate(range.startDate)} to ${shortDate(range.endDate)}` : undefined,
      };
    });
  });
  const matched = Object.keys(adoption.matched).length;

  return (
    <BaseModal
      isOpen={true}
      onClose={onClose}
      title={`Place this document's tickets in the sprints of ${workspaceName}`}
      className="schedule-placement"
      maxWidth={640}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Not now
          </Button>
          <Button variant="primary" size="sm" onClick={() => placing.finish(chosen)}>
            Place tickets
          </Button>
        </>
      }
    >
      <p className="schedule-placement__lead">
        {workspaceName} has its own program increments and sprints, which every document in it plans
        against. This document was planned against sprints of its own.
        {matched > 0 &&
          ` ${matched} of them ${matched === 1 ? 'has' : 'have'} the same dates as a workspace sprint and ${matched === 1 ? 'needs' : 'need'} nothing.`}{' '}
        Choose where the tickets of the others go.
      </p>
      <ul className="schedule-placement__list">
        {adoption.toPlace.map((sprint) => (
          <li key={sprint.sprintId} className="schedule-placement__row">
            <div className="schedule-placement__from">
              <strong>
                {sprint.piName}: {sprint.name}
              </strong>
              <span>
                {shortDate(sprint.startDate)} to {shortDate(sprint.endDate)} ·{' '}
                {sprint.itemIds.length} {sprint.itemIds.length === 1 ? 'ticket' : 'tickets'}
              </span>
            </div>
            <FilterMenu
              single
              label="Goes to"
              anyText="Unscheduled"
              clearText="Unscheduled"
              options={options}
              selected={chosen[sprint.sprintId] ? [chosen[sprint.sprintId]!] : []}
              onToggle={(value) => setChosen((was) => ({ ...was, [sprint.sprintId]: value }))}
              onClear={() => setChosen((was) => ({ ...was, [sprint.sprintId]: null }))}
            />
          </li>
        ))}
      </ul>
      <p className="schedule-placement__note">
        Unscheduled tickets go to the backlog. The document keeps its own schedule for use outside
        the workspace.
      </p>
    </BaseModal>
  );
}
