import { useWorkflow } from '../../requirements/workflowContext';
import { useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Crown,
  ExternalLink,
  Eye,
  List,
  PartyPopper,
  RotateCcw,
  Search,
} from 'lucide-react';
import { BaseModal } from '../../../common/components/modal/BaseModal';
import { Button } from '../../../common/components/button/Button';
import { getBlockingEdges, getItemType } from '../../../domain/requirements/requirementsRegistry';
import {
  buildHierarchyIndex,
  isEpicItem,
} from '../../../domain/requirements/requirementsHierarchy';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../../domain/requirements/requirementsTypes';
import { SHOW_EVERYTHING, programIncrementForFocus } from '../../../domain/timeline/boardFilter';
import {
  ALL_WORK_SCOPE,
  estimationQueue,
  estimationScopes,
  everyoneVoted,
  itemsInScope,
  myVote,
  POKER_DECK,
  POKER_POINTS,
  type PokerPerson,
  programIncrementScope,
  summarizeVotes,
} from '../../../domain/timeline/planningPoker';
import { type ProgramIncrement, todayISO } from '../../../domain/timeline/programIncrements';
import type { TeamDocument } from '../../../domain/timeline/teamTypes';
import { FilterMenu } from '../../requirements/FilterMenu';
import { imagePlaceOf } from '../../images/imagesContext';
import { RequirementBody } from '../../requirements/RequirementBody';
import type { PlanningPoker } from './usePlanningPoker';

interface PlanningPokerModalProps {
  poker: PlanningPoker;
  requirements: RequirementsDocument;
  programIncrements: readonly ProgramIncrement[];
  team?: TeamDocument;
  /** Writes the agreed points to the item, as any other edit would. */
  onSetPoints: (itemId: string, points: number) => void;
  /** Opens an item's own dialog over this one, to read or fix it. */
  onOpenItem: (itemId: string) => void;
  onClose: () => void;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || '?';

const pointsLabel = (points: number) => `${points} pt${points === 1 ? '' : 's'}`;

/** One participant: who they are, and their card - face down until the reveal. */
function Seat({ person, revealed }: { person: PokerPerson; revealed: boolean }) {
  const shown = revealed && person.value !== null;
  return (
    <li className={`poker-seat${person.me ? ' is-me' : ''}`}>
      <span
        className={`poker-seat__card${person.voted ? ' has-voted' : ''}${shown ? ' is-shown' : ''}`}
        aria-hidden="true"
      >
        {shown ? person.value : person.voted ? <Check size={14} /> : ''}
      </span>
      <span className="poker-seat__avatar" aria-hidden="true">
        {initials(person.name)}
      </span>
      <span className="poker-seat__name">
        {person.name}
        {person.me && ' (you)'}
        {person.host && (
          <span className="poker-seat__host" title="Hosting: reveals the votes and calls re-votes">
            <Crown size={11} aria-hidden="true" /> host
          </span>
        )}
      </span>
      <span className="poker-seat__status">
        {shown
          ? person.value === '?'
            ? 'not sure'
            : pointsLabel(person.value as number)
          : person.voted
            ? 'voted'
            : revealed
              ? 'did not vote'
              : 'thinking'}
      </span>
    </li>
  );
}

/** The whole queue as a list, for jumping to any item in it. */
function ItemPicker({
  items,
  currentId,
  onPick,
}: {
  items: RequirementItem[];
  currentId: string | null;
  onPick: (itemId: string) => void;
}) {
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? items.filter((item) => `${item.id} ${item.title}`.toLowerCase().includes(needle))
    : items;
  return (
    <div className="poker-picker">
      <label className="poker-picker__search">
        <Search size={13} aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find an item to estimate"
          aria-label="Find an item to estimate"
        />
      </label>
      {shown.length === 0 ? (
        <p className="poker-picker__empty">
          {items.length === 0 ? 'There is no open work here.' : 'No items match.'}
        </p>
      ) : (
        <ul className="poker-picker__list">
          {shown.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className={`poker-picker__item${item.id === currentId ? ' is-current' : ''}`}
                onClick={() => onPick(item.id)}
                title={`Estimate ${item.id} with everyone in the session`}
              >
                <span className="poker-picker__id">{item.id}</span>
                <span className="poker-picker__title">{item.title || 'Untitled'}</span>
                <span className="poker-picker__points">
                  {item.points !== undefined ? pointsLabel(item.points) : 'no estimate'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Everything about the item on the table that bears on its size: where it
 * sits, what it waits on, and its description in full. */
function ItemContents({
  item,
  requirements,
  programIncrements,
  team,
  onOpenItem,
}: {
  item: RequirementItem;
  requirements: RequirementsDocument;
  programIncrements: readonly ProgramIncrement[];
  team?: TeamDocument;
  onOpenItem: (itemId: string) => void;
}) {
  const facts = useMemo(() => {
    const byId = new Map(requirements.items.map((candidate) => [candidate.id, candidate]));
    const parents = buildHierarchyIndex(requirements).parentsByChildId.get(item.id) ?? [];
    const epic = parents.map((id) => byId.get(id)).find((p) => p && isEpicItem(requirements, p));
    const edges = getBlockingEdges(requirements.relationships, requirements.relationshipTypes);
    const linked = (ids: string[]) =>
      ids.map((id) => byId.get(id)).filter((found): found is RequirementItem => !!found);
    let sprint: string | null = null;
    for (const pi of programIncrements) {
      const found = pi.sprints.find((candidate) => candidate.id === item.sprintId);
      if (found) sprint = `${pi.name} \u203a ${found.name}`;
    }
    return {
      type: getItemType(requirements, item.typeId)?.label ?? null,
      category: requirements.categories.find((c) => c.id === item.categoryId)?.label ?? null,
      epic: epic ?? null,
      sprint,
      assignee: team?.members.find((member) => member.id === item.assigneeId)?.name ?? null,
      blockedBy: linked(edges.filter((e) => e.blockedId === item.id).map((e) => e.blockerId)),
      blocks: linked(edges.filter((e) => e.blockerId === item.id).map((e) => e.blockedId)),
    };
  }, [item, requirements, programIncrements, team]);

  const related = (label: string, items: RequirementItem[]) =>
    items.length > 0 && (
      <p className="poker-contents__related">
        <span>{label}</span>
        {items.map((other) => (
          <button
            key={other.id}
            type="button"
            className="poker-contents__link"
            onClick={() => onOpenItem(other.id)}
            title={other.title || 'Untitled'}
          >
            {other.id}
            {other.points !== undefined && ` (${pointsLabel(other.points)})`}
          </button>
        ))}
      </p>
    );

  return (
    <div className="poker-contents">
      <ul className="poker-contents__facts" aria-label="About this item">
        {facts.type && <li>{facts.type}</li>}
        {facts.epic && (
          <li>
            <button
              type="button"
              className="poker-contents__link"
              onClick={() => onOpenItem(facts.epic!.id)}
              title={`Epic: ${facts.epic.title || 'Untitled'}`}
            >
              {facts.epic.id}: {facts.epic.title || 'Untitled'}
            </button>
          </li>
        )}
        {facts.category && <li>{facts.category}</li>}
        <li>{facts.sprint ?? 'Not in a sprint'}</li>
        <li>{facts.assignee ?? 'Unassigned'}</li>
        <li>{item.points !== undefined ? `Now ${pointsLabel(item.points)}` : 'No estimate yet'}</li>
      </ul>
      {related('Blocked by', facts.blockedBy)}
      {related('Blocks', facts.blocks)}
      <div className="poker-contents__body">
        {item.body.trim() ? (
          <RequirementBody
            text={item.body}
            imagePlace={imagePlaceOf(item)}
            doc={requirements}
            onNavigateToItem={onOpenItem}
          />
        ) : (
          <p className="poker-contents__empty">This item has no description.</p>
        )}
      </div>
    </div>
  );
}

/**
 * Planning poker for the open document or workspace: join, go through a program
 * increment's unestimated work one item at a time, vote without seeing
 * anyone else's vote, reveal, and settle on the points.
 *
 * The session lives in the workspace's store (usePlanningPoker); this draws
 * it. Whoever started it hosts: only they reveal the votes or call another
 * round. Anyone in it may move to another item or record the number agreed.
 * Leaving is deliberate - the Leave button, not Escape or a stray click.
 */
export function PlanningPokerModal({
  poker,
  requirements,
  programIncrements,
  team,
  onSetPoints,
  onOpenItem,
  onClose,
}: PlanningPokerModalProps) {
  const workflow = useWorkflow();
  const { state, canTakePart } = poker;
  const [isBrowsing, setIsBrowsing] = useState(false);
  /** A queue chosen here and not yet shared: it is when the next item is. */
  const [chosenScope, setChosenScope] = useState<string | null>(null);
  // Someone moved the table on: what this person had open is stale.
  const [seenRound, setSeenRound] = useState(state.round);
  if (seenRound !== state.round) {
    setSeenRound(state.round);
    setIsBrowsing(false);
    setChosenScope(null);
  }

  const scopes = useMemo(() => estimationScopes(programIncrements), [programIncrements]);
  const defaultScope = useMemo(() => {
    const pi = programIncrementForFocus(programIncrements, SHOW_EVERYTHING, todayISO());
    return pi ? programIncrementScope(pi.id) : ALL_WORK_SCOPE;
  }, [programIncrements]);
  const scopeId = chosenScope ?? state.scopeId ?? defaultScope;
  const scope = scopes.find((candidate) => candidate.id === scopeId) ?? scopes[scopes.length - 1];
  const ordered = useMemo(
    () => itemsInScope(requirements, programIncrements, scope.id, workflow),
    [requirements, programIncrements, scope.id, workflow],
  );
  const queue = useMemo(
    () => estimationQueue(ordered, state.itemId, workflow),
    [ordered, state.itemId, workflow],
  );

  const item = state.itemId
    ? (requirements.items.find((candidate) => candidate.id === state.itemId) ?? null)
    : null;
  const summary = useMemo(() => summarizeVotes(state.people), [state.people]);
  const mine = myVote(state);
  const votedCount = state.people.filter((person) => person.voted).length;
  const inSession = state.live && state.joined;
  const host = state.people.find((person) => person.host);
  const hostName = host ? (host.me ? 'you' : host.name) : 'the host';

  // The last item has its number and nothing else is waiting: the table is
  // cleared for the end screen. Worked out here rather than said by the
  // store, so it holds however the last estimate came about.
  const isFinished = state.itemId !== null && state.decided !== null && queue.remaining === 0;
  const isTableShown = state.live && state.itemId !== null && !isFinished;

  const leaveAndClose = () => {
    if (state.joined) poker.leave();
    onClose();
  };
  const goTo = (itemId: string) => {
    setIsBrowsing(false);
    poker.estimate(itemId, scope.id);
  };
  const decide = (points: number) => {
    if (!state.itemId) return;
    onSetPoints(state.itemId, points);
    poker.decide(points);
  };

  const scopeMenu = (
    <FilterMenu
      single
      label="Going through"
      options={scopes.map((candidate) => ({ value: candidate.id, label: candidate.label }))}
      selected={[scope.id]}
      onToggle={(id) => setChosenScope(id)}
      onClear={() => setChosenScope(null)}
      clearText={null}
    />
  );

  return (
    <BaseModal
      isOpen={true}
      onClose={leaveAndClose}
      title="Planning poker"
      ariaLabel="Planning poker"
      className="poker-modal"
      width={920}
      maxWidth="96vw"
      closeOnBackdropClick={false}
      closeOnEscape={false}
      footer={
        <div className="poker-modal__footer">
          {inSession && (
            <Button
              variant="danger-outline"
              size="sm"
              onClick={() => {
                poker.end();
                onClose();
              }}
              title="End the session for everyone in it"
            >
              End for everyone
            </Button>
          )}
          <span className="poker-modal__footer-spacer" />
          <Button variant="secondary" size="sm" onClick={leaveAndClose}>
            {inSession ? 'Leave' : 'Close'}
          </Button>
        </div>
      }
    >
      <div className="poker">
        {poker.error && (
          <p className="poker__error" role="alert">
            {poker.error}
          </p>
        )}

        {!inSession && (
          <div className="poker__lobby">
            {state.live ? (
              <p>
                <strong>
                  {state.people.length} {state.people.length === 1 ? 'person is' : 'people are'}{' '}
                  estimating
                </strong>{' '}
                right now: {state.people.map((person) => person.name).join(', ')}.
              </p>
            ) : (
              <p>
                Nobody is estimating right now. Start a session, and everyone else{' '}
                {poker.heldFor === 'workspace' ? 'in this workspace' : 'on this document'} can join
                it from <strong>Planning poker</strong>{' '}
                {poker.heldFor === 'workspace' ? 'on this board' : 'in the Plan tab'}.
              </p>
            )}
            <p className="poker__how">
              Everyone picks points for the same item without seeing anyone else's pick. Whoever
              started the session reveals the votes, and the number you settle on becomes the item's
              points.
            </p>
            {canTakePart ? (
              <Button variant="primary" onClick={poker.join}>
                {state.live ? 'Join the session' : 'Start a session'}
              </Button>
            ) : (
              <p className="poker__how">
                You can view this {poker.heldFor} but not change it, so you can watch a session but
                not vote in one.
              </p>
            )}
          </div>
        )}

        {state.live && (
          <ul className="poker__seats" aria-label="People in the session">
            {state.people.map((person) => (
              <Seat key={person.userId} person={person} revealed={state.revealed} />
            ))}
          </ul>
        )}

        {inSession && (
          <div className="poker__queue">
            {scopeMenu}
            <span className="poker__queue-left">
              {queue.remaining === 0
                ? 'Nothing left to estimate here'
                : `${queue.remaining} left to estimate`}
            </span>
            <Button
              variant="secondary"
              size="sm"
              icon={<List size={13} />}
              aria-expanded={isBrowsing}
              onClick={() => setIsBrowsing(!isBrowsing)}
            >
              {isBrowsing ? 'Hide the list' : 'See the list'}
            </Button>
          </div>
        )}

        {inSession && isBrowsing && (
          <ItemPicker items={ordered} currentId={state.itemId} onPick={goTo} />
        )}

        {inSession && state.itemId === null && queue.next && !isBrowsing && (
          <div className="poker__start">
            <p>
              {queue.remaining} item{queue.remaining === 1 ? '' : 's'} in{' '}
              <strong>{scope.label}</strong> {queue.remaining === 1 ? 'has' : 'have'} no estimate.
              They come up one at a time, an epic's work together and anything that blocks an item
              before it.
            </p>
            <Button variant="primary" onClick={() => goTo(queue.next!.id)}>
              Start with {queue.next.id}
            </Button>
          </div>
        )}

        {state.live && !isTableShown && !queue.next && !isBrowsing && (inSession || isFinished) && (
          <div className="poker__done" role="status">
            <PartyPopper size={22} aria-hidden="true" />
            <p className="poker__done-title">Nothing left to estimate</p>
            <p>
              Everything in <strong>{scope.label}</strong> has an estimate
              {isFinished && (
                <>
                  {' '}
                  - {state.itemId} was the last, at <strong>{pointsLabel(state.decided!)}</strong>
                </>
              )}
              .
            </p>
            {inSession && (
              <p className="poker__how">
                Go through something else, see the list to estimate an item again, or end the
                session.
              </p>
            )}
          </div>
        )}

        {isTableShown && (
          <section className="poker__table" aria-label="The item being estimated">
            <div className="poker__carousel">
              {inSession && (
                <Button
                  variant="secondary"
                  size="sm"
                  iconOnly
                  icon={<ChevronLeft size={15} />}
                  disabled={!queue.previous}
                  onClick={() => queue.previous && goTo(queue.previous.id)}
                  title={queue.previous ? `Back to ${queue.previous.id}` : 'This is the first one'}
                  aria-label="Previous item"
                />
              )}
              <div className="poker__item">
                <span className="poker__item-id">{state.itemId}</span>
                <span className="poker__item-title">
                  {item
                    ? item.title || 'Untitled'
                    : `This item isn't in your copy of the ${poker.heldFor} yet.`}
                </span>
              </div>
              {item && (
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<ExternalLink size={13} />}
                  onClick={() => onOpenItem(item.id)}
                  title="Open this item to read its comments and links, or to change it"
                >
                  Open
                </Button>
              )}
              {inSession && (
                <Button
                  variant="secondary"
                  size="sm"
                  iconOnly
                  icon={<ChevronRight size={15} />}
                  disabled={!queue.next}
                  onClick={() => queue.next && goTo(queue.next.id)}
                  title={
                    queue.next ? `On to ${queue.next.id}` : 'Nothing after this needs an estimate'
                  }
                  aria-label="Next item"
                />
              )}
            </div>

            {item && (
              <ItemContents
                item={item}
                requirements={requirements}
                programIncrements={programIncrements}
                team={team}
                onOpenItem={onOpenItem}
              />
            )}

            {state.decided !== null ? (
              <div className="poker__actions">
                <p className="poker__decided">
                  <Check size={15} aria-hidden="true" /> Agreed:{' '}
                  <strong>{pointsLabel(state.decided)}</strong>
                </p>
                {inSession &&
                  (queue.next ? (
                    <Button
                      variant="primary"
                      size="sm"
                      iconRight={<ChevronRight size={13} />}
                      onClick={() => goTo(queue.next!.id)}
                    >
                      Next: {queue.next.id}
                    </Button>
                  ) : (
                    <span className="poker__progress">That was the last one in {scope.label}.</span>
                  ))}
              </div>
            ) : !state.revealed ? (
              <>
                {inSession && (
                  <div className="poker__deck" role="group" aria-label="Your vote">
                    {POKER_DECK.map((card) => (
                      <button
                        key={card}
                        type="button"
                        className={`poker-card${mine === card ? ' is-picked' : ''}`}
                        aria-pressed={mine === card}
                        onClick={() => poker.vote(mine === card ? null : card)}
                        title={
                          card === '?'
                            ? "I can't say"
                            : mine === card
                              ? 'Take this vote back'
                              : `Vote ${pointsLabel(card)}`
                        }
                      >
                        {card}
                      </button>
                    ))}
                  </div>
                )}
                <div className="poker__actions">
                  <span className="poker__progress">
                    {votedCount} of {state.people.length} voted
                    {!state.hosting && ` \u00b7 ${hostName} will reveal the votes`}
                  </span>
                  {inSession && state.hosting && (
                    <Button
                      variant={everyoneVoted(state.people) ? 'primary' : 'secondary'}
                      size="sm"
                      icon={<Eye size={13} />}
                      disabled={votedCount === 0}
                      onClick={poker.reveal}
                      title={
                        everyoneVoted(state.people)
                          ? 'Show everyone the votes'
                          : 'Show the votes without waiting for the rest'
                      }
                    >
                      Reveal votes
                    </Button>
                  )}
                </div>
              </>
            ) : (
              <>
                <p className="poker__summary">
                  {summary.numbers.length === 0 ? (
                    'Nobody gave a number.'
                  ) : summary.isConsensus ? (
                    <strong>Everyone said {pointsLabel(summary.low!)}.</strong>
                  ) : (
                    <>
                      Average <strong>{summary.average}</strong>, from{' '}
                      <strong>{summary.low}</strong> to <strong>{summary.high}</strong>
                      {summary.unsure > 0 && `, ${summary.unsure} not sure`}.
                    </>
                  )}
                </p>
                {inSession && (
                  <div className="poker__actions">
                    <div className="poker__deck" role="group" aria-label="Agree on">
                      <span className="poker__deck-label">Agree on</span>
                      {POKER_POINTS.map((card) => (
                        <button
                          key={card}
                          type="button"
                          className={`poker-card poker-card--small${summary.suggestion === card ? ' is-suggested' : ''}`}
                          onClick={() => decide(card)}
                          title={`Set ${state.itemId} to ${pointsLabel(card)}`}
                        >
                          {card}
                        </button>
                      ))}
                    </div>
                    <span className="poker-modal__footer-spacer" />
                    {state.hosting ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={<RotateCcw size={13} />}
                        onClick={poker.revote}
                        title="Clear the votes and vote on this item again"
                      >
                        Vote again
                      </Button>
                    ) : (
                      <span className="poker__progress">{hostName} can call another round</span>
                    )}
                  </div>
                )}
              </>
            )}
          </section>
        )}
      </div>
    </BaseModal>
  );
}
