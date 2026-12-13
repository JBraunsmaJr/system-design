import { DraftMarker } from './DraftMarker';
import { useMemo, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import type { Milestone } from '../../domain/timeline/milestones';
import { type ProgramIncrement, todayISO } from '../../domain/timeline/programIncrements';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import {
  computeFeatureHealth,
  countFeatureStatuses,
  FEATURE_STATUS_LABELS,
  type FeatureHealth,
  type FeatureStatus,
} from '../../domain/timeline/featureHealth';
import { FeatureStatusPicker, FeatureStatusPill } from './FeatureStatusPicker';
import { ChampionAvatars, ChampionPicker } from '../team/ChampionPicker';
import { useMyTeamMemberId } from '../team/myTeamMember';

export interface FeaturesViewProps {
  requirements: RequirementsDocument;
  programIncrements: readonly ProgramIncrement[];
  milestones: readonly Milestone[];
  team: TeamDocument;
  /** Absent for someone who may read the document but not change it. */
  onUpdateItem?: (id: string, patch: Partial<RequirementItem>) => void;
  /** Opens an item where it can be read in full. */
  onOpenItem: (itemId: string) => void;
}

/** Whose features to show: everyone's, one person's, or nobody's. */
type Whose = 'all' | 'none' | { memberId: string };

const SUMMARY_ORDER: FeatureStatus[] = ['off-track', 'at-risk', 'on-track', 'done'];

const DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const shortDate = (iso: string) => DATE.format(new Date(`${iso}T00:00:00Z`));
const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

function FeatureRow({
  feature,
  requirements,
  team,
  onUpdateItem,
  onOpenItem,
}: {
  feature: FeatureHealth;
  requirements: RequirementsDocument;
  team: TeamDocument;
  onUpdateItem?: FeaturesViewProps['onUpdateItem'];
  onOpenItem: (itemId: string) => void;
}) {
  const { epic, status, stated } = feature;
  const share = feature.total > 0 ? feature.done / feature.total : 0;
  const facts = [
    feature.total > 0 && `${feature.done} of ${plural(feature.total, 'item')} done`,
    feature.points > 0 && `${feature.donePoints} of ${feature.points} pts`,
    feature.inProgress > 0 && `${feature.inProgress} in progress`,
    feature.unscheduled > 0 && `${feature.unscheduled} not in a sprint`,
    feature.drafts > 0 && `${plural(feature.drafts, 'draft')} not yet official`,
  ].filter(Boolean);

  return (
    <li className={`feature-row feature-row--${status}`}>
      <div className="feature-row__main">
        {/* Nothing to state about a feature that is finished. */}
        {onUpdateItem && feature.calculated !== 'done' ? (
          <FeatureStatusPicker feature={feature} onUpdateItem={onUpdateItem} />
        ) : (
          <FeatureStatusPill status={status} />
        )}
        <button
          type="button"
          className="feature-row__title"
          onClick={() => onOpenItem(epic.id)}
          title={`Open ${epic.id}`}
        >
          <span className="feature-row__id">{epic.id}</span>
          {epic.title || 'Untitled'}
        </button>
        <DraftMarker item={epic} doc={requirements} compact />
        <span className="feature-row__champions">
          {onUpdateItem && feature.champions?.inherited !== true ? (
            <ChampionPicker
              team={team}
              championIds={epic.championIds}
              onChange={(championIds) => onUpdateItem(epic.id, { championIds })}
            />
          ) : (
            feature.champions && (
              <ChampionAvatars team={team} championIds={feature.champions.championIds} />
            )
          )}
        </span>
      </div>

      {feature.total > 0 && (
        <div className="feature-row__progress">
          <span
            className="feature-row__bar"
            role="progressbar"
            aria-label={`${epic.id} progress`}
            aria-valuemin={0}
            aria-valuemax={feature.total}
            aria-valuenow={feature.done}
          >
            <span className="feature-row__bar-done" style={{ width: `${share * 100}%` }} />
          </span>
          <span className="feature-row__facts">{facts.join(' · ')}</span>
          {feature.nextMarker && (
            <span className="feature-row__marker" title="The next marker this is due for">
              <CalendarClock size={12} aria-hidden="true" />
              {feature.nextMarker.name} · {shortDate(feature.nextMarker.date)}
            </span>
          )}
        </div>
      )}

      {stated && (
        <p className="feature-row__stated">
          <span className="feature-row__stated-label">
            Set by hand{stated.setAt ? ` ${shortDate(stated.setAt)}` : ''}
          </span>
          {stated.note && <span className="feature-row__stated-note">{stated.note}</span>}
          {feature.calculated !== status && (
            <span className="feature-row__stated-calculated">
              The plan works out to {FEATURE_STATUS_LABELS[feature.calculated].toLowerCase()}
              {feature.reasons.length > 0 ? ':' : '.'}
            </span>
          )}
        </p>
      )}

      {feature.reasons.length > 0 && (
        <ul className="feature-row__reasons">
          {feature.reasons.map((reason, i) => (
            <li key={i} className={`feature-row__reason feature-row__reason--${reason.severity}`}>
              {reason.text}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * Where every feature stands, and who champions it (Plan > Features).
 *
 * A feature is an epic with everything beneath it. Its status is worked out
 * from the plan as it is now - see featureHealth.ts - and shown with the
 * reasons for it, so a champion can walk through theirs at a stand-up and
 * anyone can see all of them at a stakeholder meeting.
 */
export function FeaturesView({
  requirements,
  programIncrements,
  milestones,
  team,
  onUpdateItem,
  onOpenItem,
}: FeaturesViewProps) {
  const myMemberId = useMyTeamMemberId();
  const [whose, setWhose] = useState<Whose>('all');
  const [today] = useState(todayISO);
  const features = useMemo(
    () => computeFeatureHealth({ requirements, programIncrements, milestones, team, today }),
    [requirements, programIncrements, milestones, team, today],
  );

  const championed = features.filter((f) => f.champions !== null);
  const unchampioned = features.filter((f) => f.champions === null);
  // Only people who champion something are offered.
  const champions = team.members.filter((m) =>
    championed.some((f) => f.champions!.championIds.includes(m.id)),
  );
  const shown =
    whose === 'all'
      ? championed
      : whose === 'none'
        ? []
        : championed.filter((f) => f.champions!.championIds.includes(whose.memberId));
  const withoutChampion = whose === 'all' || whose === 'none' ? unchampioned : [];
  const counted = whose === 'none' ? unchampioned : whose === 'all' ? features : shown;
  const counts = countFeatureStatuses(counted);
  const whoseValue = typeof whose === 'string' ? whose : `member:${whose.memberId}`;

  if (features.length === 0) {
    return (
      <div className="features">
        <p className="features__empty">
          No epics yet. A feature is an epic and everything beneath it: add one in Requirements,
          then choose who champions it.
        </p>
      </div>
    );
  }

  return (
    <div className="features">
      <div className="features__toolbar">
        <div className="features__summary" role="status">
          {SUMMARY_ORDER.map((status) => (
            <span key={status} className={`feature-status feature-status--${status}`}>
              <strong>{counts[status]}</strong> {FEATURE_STATUS_LABELS[status].toLowerCase()}
            </span>
          ))}
        </div>
        <label className="features__filter">
          <span>Championed by</span>
          <select
            value={whoseValue}
            onChange={(e) => {
              const value = e.target.value;
              setWhose(
                value === 'all' || value === 'none'
                  ? value
                  : { memberId: value.slice('member:'.length) },
              );
            }}
          >
            <option value="all">Anyone</option>
            {champions.map((member) => (
              <option key={member.id} value={`member:${member.id}`}>
                {member.name}
                {member.id === myMemberId ? ' (you)' : ''}
              </option>
            ))}
            {unchampioned.length > 0 && <option value="none">Nobody</option>}
          </select>
        </label>
      </div>

      <div className="features__scroll">
        {championed.length === 0 && whose === 'all' && (
          <p className="features__hint">
            Nobody champions a feature yet. Choose champions on an epic below: its go-to people, who
            can say where it stands.
          </p>
        )}
        {/* One list - and one array of rows, since keys only match within
            an array - so a feature given its first champion moves up as the
            same row, and the menu it was chosen from stays open. */}
        <ul className="features__list">
          {[...shown, null, ...withoutChampion].map((feature) =>
            feature === null ? (
              withoutChampion.length > 0 && (
                <li key="without-champion" className="features__group-title">
                  Without a champion
                </li>
              )
            ) : (
              <FeatureRow
                key={feature.epic.id}
                feature={feature}
                requirements={requirements}
                team={team}
                onUpdateItem={onUpdateItem}
                onOpenItem={onOpenItem}
              />
            ),
          )}
        </ul>
      </div>
    </div>
  );
}
