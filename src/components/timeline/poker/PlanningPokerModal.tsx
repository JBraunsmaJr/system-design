import { useMemo, useState } from 'react';
import { Check, Eye, RotateCcw, Search } from 'lucide-react';
import { BaseModal } from '../../../common/components/modal/BaseModal';
import { Button } from '../../../common/components/button/Button';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../../domain/requirements/requirementsTypes';
import {
  everyoneVoted,
  itemsToEstimate,
  myVote,
  POKER_DECK,
  POKER_POINTS,
  type PokerPerson,
  summarizeVotes,
} from '../../../domain/timeline/planningPoker';
import type { PlanningPoker } from './usePlanningPoker';

interface PlanningPokerModalProps {
  poker: PlanningPoker;
  requirements: RequirementsDocument;
  /** Writes the agreed points to the item, as any other edit would. */
  onSetPoints: (itemId: string, points: number) => void;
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

/** The list a team picks the next item from. */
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
          {items.length === 0 ? 'There is no open work to estimate.' : 'No items match.'}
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

/**
 * Planning poker for the open document: join, pick an item, vote without
 * seeing anyone else's vote, reveal, and settle on the points.
 *
 * The session lives in the workspace's store (usePlanningPoker); this draws
 * it. There is no facilitator: anyone in the session may pick the item,
 * reveal or call another round. Closing the dialog leaves the session.
 */
export function PlanningPokerModal({
  poker,
  requirements,
  onSetPoints,
  onClose,
}: PlanningPokerModalProps) {
  const { state, canTakePart } = poker;
  const [isPicking, setIsPicking] = useState(false);

  const candidates = useMemo(() => itemsToEstimate(requirements), [requirements]);
  const item = state.itemId
    ? (requirements.items.find((candidate) => candidate.id === state.itemId) ?? null)
    : null;
  const summary = useMemo(() => summarizeVotes(state.people), [state.people]);
  const mine = myVote(state);
  const votedCount = state.people.filter((person) => person.voted).length;
  const inSession = state.live && state.joined;
  // Someone else moved the table on: the list this person had open is stale.
  const [pickingForRound, setPickingForRound] = useState(state.round);
  if (pickingForRound !== state.round) {
    setPickingForRound(state.round);
    setIsPicking(false);
  }
  const showPicker = inSession && (state.itemId === null || isPicking || state.decided !== null);

  const leaveAndClose = () => {
    if (state.joined) poker.leave();
    onClose();
  };
  const pick = (itemId: string) => {
    setIsPicking(false);
    poker.estimate(itemId);
  };
  const decide = (points: number) => {
    if (!state.itemId) return;
    onSetPoints(state.itemId, points);
    poker.decide(points);
  };

  return (
    <BaseModal
      isOpen={true}
      onClose={leaveAndClose}
      title="Planning poker"
      ariaLabel="Planning poker"
      className="poker-modal"
      width={720}
      maxWidth="94vw"
      closeOnBackdropClick={false}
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
                Nobody is estimating right now. Start a session, and everyone else on this document
                can join it from <strong>Planning poker</strong> in the Plan tab.
              </p>
            )}
            <p className="poker__how">
              Everyone picks points for the same item without seeing anyone else's pick. The votes
              are shown together, and the number you settle on becomes the item's points.
            </p>
            {canTakePart ? (
              <Button variant="primary" onClick={poker.join}>
                {state.live ? 'Join the session' : 'Start a session'}
              </Button>
            ) : (
              <p className="poker__how">
                You can view this document but not change it, so you can watch a session but not
                vote in one.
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

        {state.live && state.itemId !== null && (
          <section className="poker__table" aria-label="The item being estimated">
            <div className="poker__item">
              <span className="poker__item-id">{state.itemId}</span>
              <span className="poker__item-title">
                {item
                  ? item.title || 'Untitled'
                  : "This item isn't in your copy of the document yet."}
              </span>
              {item?.points !== undefined && (
                <span className="poker__item-points" title="Its estimate at the moment">
                  {pointsLabel(item.points)}
                </span>
              )}
            </div>
            {item?.body?.trim() && <p className="poker__item-body">{item.body.trim()}</p>}

            {state.decided !== null ? (
              <p className="poker__decided">
                <Check size={15} aria-hidden="true" /> Agreed:{' '}
                <strong>{pointsLabel(state.decided)}</strong>
              </p>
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
                  </span>
                  {inSession && (
                    <>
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
                      <Button variant="ghost" size="sm" onClick={() => setIsPicking(!isPicking)}>
                        {isPicking ? 'Keep this item' : 'Choose another item'}
                      </Button>
                    </>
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
                  <>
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
                    <div className="poker__actions">
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={<RotateCcw size={13} />}
                        onClick={poker.revote}
                        title="Clear the votes and vote on this item again"
                      >
                        Vote again
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setIsPicking(!isPicking)}>
                        {isPicking ? 'Keep this item' : 'Skip to another item'}
                      </Button>
                    </div>
                  </>
                )}
              </>
            )}
          </section>
        )}

        {showPicker && (
          <section aria-label="Choose an item">
            <h3 className="poker__heading">
              {state.itemId === null ? 'Choose an item to estimate' : 'Next item'}
            </h3>
            <ItemPicker items={candidates} currentId={state.itemId} onPick={pick} />
          </section>
        )}
      </div>
    </BaseModal>
  );
}
