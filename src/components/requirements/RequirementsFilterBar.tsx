import { useWorkflow } from './workflowContext';
import { FilterX } from 'lucide-react';
import { useTrackedServices } from '../security/securityContext';
import { FilterMenu } from './FilterMenu';
import {
  MERGE_REQUEST_OPTIONS,
  memberOptions,
  priorityOptions,
  sprintOptions,
  statusOptions,
} from '../../domain/requirements/requirementsFilterOptions';
import {
  BACKLOG_FILTER_VALUE,
  clearFilterKey,
  isFilterActive,
  NO_PRIORITY_FILTER_VALUE,
  type RequirementsFilter,
  type RequirementsFilterKey,
  toggleFilterValue,
  UNASSIGNED_FILTER_VALUE,
  UNTAGGED_FILTER_VALUE,
} from '../../domain/requirements/requirementsFilter';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import { workPrioritiesOf } from '../../domain/requirements/workPriority';

interface RequirementsFilterBarProps {
  filter: RequirementsFilter;
  onChange: (filter: RequirementsFilter) => void;
  team?: TeamDocument;
  programIncrements: ProgramIncrement[];
  /** Every tag in the document. */
  allTags: string[];
  /** GitLab says what the merge requests need, so that can be chosen by. */
  hasMergeRequests?: boolean;
  /** How many items the filter (and search) leave, out of all of them. */
  shownCount: number;
  totalCount: number;
}

/**
 * The Requirements view's filter row: status, priority, assignee, sprint, tag,
 * champion and merge requests, each a checklist - see requirementsFilter.ts for how they combine.
 */
export function RequirementsFilterBar({
  filter,
  onChange,
  team,
  programIncrements,
  allTags,
  hasMergeRequests = false,
  shownCount,
  totalCount,
}: RequirementsFilterBarProps) {
  const workflow = useWorkflow();
  const services = useTrackedServices();
  const toggle = (key: RequirementsFilterKey) => (value: string) =>
    onChange(toggleFilterValue(filter, key, value));
  const clear = (key: RequirementsFilterKey) => () => onChange(clearFilterKey(filter, key));

  return (
    <div className="requirements-filter-bar" role="toolbar" aria-label="Filters">
      <FilterMenu
        label="Status"
        options={statusOptions(workflow)}
        selected={filter.statuses ?? []}
        onToggle={toggle('statuses')}
        onClear={clear('statuses')}
      />
      <FilterMenu
        label="Priority"
        options={[
          ...priorityOptions(workPrioritiesOf(team?.settings)),
          { value: NO_PRIORITY_FILTER_VALUE, label: 'No priority' },
        ]}
        selected={filter.priorityIds ?? []}
        onToggle={toggle('priorityIds')}
        onClear={clear('priorityIds')}
      />
      <FilterMenu
        label="Assignee"
        options={[{ value: UNASSIGNED_FILTER_VALUE, label: 'Unassigned' }, ...memberOptions(team)]}
        selected={filter.assigneeIds ?? []}
        onToggle={toggle('assigneeIds')}
        onClear={clear('assigneeIds')}
      />
      <FilterMenu
        label="Sprint"
        options={[
          { value: BACKLOG_FILTER_VALUE, label: 'Backlog', detail: 'Not in any sprint' },
          ...sprintOptions(programIncrements),
        ]}
        selected={filter.sprintIds ?? []}
        onToggle={toggle('sprintIds')}
        onClear={clear('sprintIds')}
      />
      <FilterMenu
        label="Tag"
        options={[
          { value: UNTAGGED_FILTER_VALUE, label: 'Untagged' },
          ...allTags.map((t) => ({ value: t, label: t })),
        ]}
        selected={filter.tags ?? []}
        onToggle={toggle('tags')}
        onClear={clear('tags')}
      />
      <FilterMenu
        label="Champion"
        options={memberOptions(team)}
        selected={filter.championIds ?? []}
        onToggle={toggle('championIds')}
        onClear={clear('championIds')}
      />
      {services.length > 0 && (
        <FilterMenu
          label="Service"
          options={services}
          selected={filter.serviceIds ?? []}
          onToggle={toggle('serviceIds')}
          onClear={clear('serviceIds')}
        />
      )}
      {hasMergeRequests && (
        <FilterMenu
          label="Merge requests"
          options={[...MERGE_REQUEST_OPTIONS]}
          selected={filter.mergeRequests ?? []}
          onToggle={toggle('mergeRequests')}
          onClear={clear('mergeRequests')}
        />
      )}
      {isFilterActive(filter) && (
        <>
          <span className="requirements-filter-bar__count" aria-live="polite">
            {shownCount} of {totalCount}
          </span>
          <button
            type="button"
            className="requirements-filter-bar__clear"
            onClick={() => onChange({})}
            title="Show every item again"
          >
            <FilterX size={12} /> Clear filters
          </button>
        </>
      )}
      {filter.statuses?.length || filter.assigneeIds?.length || filter.sprintIds?.length ? (
        <span className="requirements-filter-bar__note">
          Status, assignee and sprint filters show work items only.
        </span>
      ) : null}
      {filter.mergeRequests?.length ? (
        <span className="requirements-filter-bar__note">
          Merge requests shows open tickets only.
        </span>
      ) : null}
      {filter.championIds?.length ? (
        <span className="requirements-filter-bar__note">
          Champion shows their epics and everything beneath them.
        </span>
      ) : null}
    </div>
  );
}
