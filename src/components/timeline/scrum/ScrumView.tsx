import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Maximize2, Minimize2, Radio, RefreshCw, X } from 'lucide-react';
import { Button } from '../../../common/components/button/Button';
import { initials } from '../../../common/utils/string';
import type { ScrumStore } from '../../../collab/stores/scrumStore';
import { NO_ANSWERS } from '../../../domain/requirements/mergeRequests';
import type { RequirementsDocument } from '../../../domain/requirements/requirementsTypes';
import { initialStatus } from '../../../domain/requirements/workflow';
import type { ProgramIncrement } from '../../../domain/timeline/programIncrements';
import {
  issueTotals,
  notesAsMarkdown,
  openNotes,
  type ScrumMode,
  type ScrumTicket,
  stuckTickets,
  ticketsOf,
  WRAP_UP,
} from '../../../domain/timeline/scrum';
import { hasMergeRequest } from '../../../domain/timeline/boardMergeRequests';
import { sameScrumPosition } from '../../../domain/timeline/scrumLive';
import type { TeamDocument, TeamMember } from '../../../domain/timeline/teamTypes';
import { useWorkflow } from '../../requirements/workflowContext';
import { ScrumNotes } from './ScrumNotes';
import { ScrumTicketCard } from './ScrumTicketCard';
import { dayLabel, localDay } from './scrumDays';
import type { LiveScrum } from './useLiveScrum';
import { type MergeRequests, useAskAbout } from './useMergeRequests';
import { useScrum } from './useScrum';

/** What a board needs to offer scrum mode: only a workspace's has it. */
export interface ScrumSource {
  store: ScrumStore;
  /** May mark people done and write notes. */
  canEdit: boolean;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  live: LiveScrum;
}

const MODES: readonly { id: ScrumMode; label: string; title: string }[] = [
  { id: 'status', label: 'Status', title: "Each person's tickets in the sprint, by status" },
  {
    id: 'stuck',
    label: 'Stuck',
    title: 'Only tickets that need something to move. People with none are skipped.',
  },
];

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * Scrum mode: the team one person at a time, over the whole window, for
 * whoever is sharing their screen. See scrum.ts for the rules and
 * useScrum.ts for the moves.
 *
 * They can also go live: whoever follows in the notebook is shown the same
 * person, the same mode and the same open ticket, until they move by
 * themselves.
 */
export function ScrumView({
  source,
  mergeRequests,
  requirements,
  programIncrements,
  team,
  documentId,
  isCovered,
  openItemId,
  onOpenItem,
  onExit,
}: {
  source: ScrumSource;
  mergeRequests?: MergeRequests;
  requirements: RequirementsDocument;
  programIncrements: readonly ProgramIncrement[];
  team: TeamDocument;
  documentId?: string;
  /** A ticket is open on top of it: the keys are that dialog's. */
  isCovered: boolean;
  /** That ticket. */
  openItemId: string | null;
  /** Must be stable. */
  onOpenItem: (itemId: string | null) => void;
  onExit: () => void;
}) {
  const { store, canEdit, live } = source;
  const workflow = useWorkflow();
  const answers = mergeRequests?.answers ?? NO_ANSWERS;
  const isLive = live.state?.mine ?? false;
  const other = live.state && !live.state.mine ? live.state : null;
  // Opened while someone presents, it goes along with them. Whoever was here
  // before that is asked, and one who moves by themselves is left alone.
  const [detached, setDetached] = useState(other === null);
  const leader = detached ? null : other;
  const [leaderName, setLeaderName] = useState<string | null>(null);
  if (leader && leader.presenterName !== leaderName) setLeaderName(leader.presenterName);
  const detach = useCallback(() => setDetached(true), []);
  const scrum = useScrum({
    store,
    canEdit,
    isPresentedByOther: other !== null,
    follow: leader?.position ?? null,
    onStep: detach,
    requirements,
    programIncrements,
    team,
    documentId,
    mergeRequests: answers,
  });
  const { board, mode, order, gone, away, current, today, upNext } = scrum;
  const rootRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const memberById = useMemo(
    () => new Map(team.members.map((member) => [member.id, member])),
    [team.members],
  );

  const linked = useMemo(
    () =>
      [...board.byMember.values(), board.unassigned]
        .flat()
        .map(({ item }) => item)
        .filter(hasMergeRequest),
    [board],
  );
  useAskAbout(mergeRequests, linked);

  // Presenting: the others are told of every move, and that it is over.
  const { present, stop } = live;
  const here = useMemo(
    () => ({ at: current, mode, itemId: openItemId }),
    [current, mode, openItemId],
  );
  const shared = isLive ? live.state!.position : null;
  useEffect(() => {
    if (shared && !sameScrumPosition(shared, here)) present(here);
  }, [shared, here, present]);
  useEffect(() => stop, [stop]);

  // Following: the presenter's ticket opens and closes here too, except
  // under someone who is writing.
  const theirItem = leader ? leader.position.itemId : undefined;
  const openedForThem = useRef<string | null>(null);
  const openNow = useRef(openItemId);
  useEffect(() => {
    openNow.current = openItemId;
  });
  useEffect(() => {
    if (theirItem === undefined || isWriting()) return;
    if (theirItem !== null) onOpenItem(theirItem);
    else if (openNow.current !== null && openNow.current === openedForThem.current) {
      onOpenItem(null);
    }
    openedForThem.current = theirItem;
  }, [theirItem, onOpenItem]);

  // The whole page goes full screen, not this alone: menus and pickers are
  // put at the end of the page and would open out of sight.
  const [isFullScreen, setIsFullScreen] = useState(() => document.fullscreenElement !== null);
  const enteredFullScreen = useRef(false);
  useEffect(() => {
    const changed = () => setIsFullScreen(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', changed);
    return () => {
      document.removeEventListener('fullscreenchange', changed);
      if (enteredFullScreen.current && document.fullscreenElement) void document.exitFullscreen();
    };
  }, []);
  const toggleFullScreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
      return;
    }
    enteredFullScreen.current = true;
    // Where the browser lets a page have it, Escape closes an open ticket
    // before it leaves full screen.
    const keyboard = (navigator as { keyboard?: { lock?: (keys: string[]) => Promise<void> } })
      .keyboard;
    void document.documentElement
      .requestFullscreen?.()
      .then(() => keyboard?.lock?.(['Escape']))
      .catch(() => undefined);
  };

  // Read through a ref so the listener is attached once.
  const actions = useRef({ next: scrum.next, back: scrum.back, onExit });
  useEffect(() => {
    actions.current = { next: scrum.next, back: scrum.back, onExit };
  });
  useEffect(() => {
    if (isCovered) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (document.querySelector('.modal-overlay')) return;
      const target = event.target as HTMLElement | null;
      const typing = target?.closest?.(
        'input:not([type="checkbox"]), textarea, select, [contenteditable="true"]',
      ) as HTMLElement | null;
      if (event.key === 'Escape') {
        if (typing) typing.blur();
        else if (document.fullscreenElement) void document.exitFullscreen();
        else actions.current.onExit();
      } else if (typing) {
        return;
      } else if (event.key === 'ArrowRight') {
        actions.current.next();
      } else if (event.key === 'ArrowLeft') {
        actions.current.back();
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    };
    // Before the dialogs' own listeners, which take themselves off the page:
    // the key that closes one must not also leave.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isCovered]);

  useEffect(() => rootRef.current?.focus(), []);
  useEffect(() => {
    mainRef.current?.scrollTo?.({ top: 0 });
    rootRef.current
      ?.querySelector('.scrum-person.is-current')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current]);

  const sprintNames = board.sprints.map((sprint) => sprint.name).join(' and ');
  const atScrum = order.filter((id) => (away.get(id) ?? 0) < 1 || gone.has(id));
  const notGone = order.filter((id) => !gone.has(id) && !scrum.isSkipped(id));
  const nameOf = (id: string) => memberById.get(id)?.name || 'Unnamed';

  const allTickets = useMemo(() => [...board.byMember.values(), board.unassigned].flat(), [board]);
  // The same columns for everyone, so that they stay put from one person to
  // the next. Where new work starts, and dropped work, only when in use.
  const columns = useMemo(() => {
    const used = new Set(allTickets.map((ticket) => ticket.status.id));
    const start = initialStatus(workflow).id;
    return workflow.filter(
      (status) => used.has(status.id) || (status.id !== start && status.category !== 'dropped'),
    );
  }, [allTickets, workflow]);

  const card = (ticket: ScrumTicket, large = false) => (
    <ScrumTicketCard
      key={ticket.item.id}
      ticket={ticket}
      requirements={requirements}
      answers={answers}
      large={large}
      onOpen={onOpenItem}
    />
  );

  const whereStands = (id: string): string => {
    if (gone.has(id)) return 'Done';
    if ((away.get(id) ?? 0) >= 1) return 'Off today';
    if (id === current) return 'Now';
    if (mode === 'stuck') {
      const stuck = scrum.stuckCount.get(id) ?? 0;
      return stuck > 0 ? `${stuck} stuck` : 'Nothing stuck';
    }
    return away.has(id) ? 'Half day off' : 'Waiting';
  };

  const person = (member: TeamMember) => {
    const tickets = ticketsOf(board, member.id);
    const stuck = stuckTickets(tickets);
    const inSprint = tickets.filter((ticket) => ticket.leftOverFrom === undefined);
    const leftOver = tickets.filter((ticket) => ticket.leftOverFrom !== undefined);
    const totals = issueTotals(tickets);
    const off = away.get(member.id) ?? 0;
    return (
      <>
        <div className="scrum__who">
          <Avatar member={member} large />
          <h1>{member.name || 'Unnamed'}</h1>
          {off > 0 && (
            <span className="scrum-issue scrum-issue--wait">
              {off >= 1 ? 'Off today' : 'Half day off today'}
            </span>
          )}
          {gone.has(member.id) && canEdit && (
            <Button variant="secondary" size="sm" onClick={() => scrum.clearGone(member.id)}>
              Clear done mark
            </Button>
          )}
        </div>
        {mode === 'stuck' ? (
          stuck.length === 0 ? (
            <p className="scrum__dim">Nothing is stuck.</p>
          ) : (
            <>
              <h2>
                {count(stuck.length, 'ticket')} {stuck.length === 1 ? 'needs' : 'need'} something to
                move
              </h2>
              <div className="scrum__stuck">{stuck.map((ticket) => card(ticket, true))}</div>
            </>
          )
        ) : (
          <>
            {totals.length > 0 && (
              <div className="scrum__totals">
                {totals.map((total) => (
                  <span key={total.kind} className={`scrum-issue scrum-issue--${total.tone}`}>
                    {total.label}: {total.count}
                  </span>
                ))}
              </div>
            )}
            {inSprint.length === 0 ? (
              <p className="scrum__dim">No tickets in this sprint.</p>
            ) : (
              <div
                className="scrum__columns"
                style={{ '--scrum-columns': columns.length } as CSSProperties}
              >
                {columns.map((status) => {
                  const here = inSprint.filter((ticket) => ticket.status.id === status.id);
                  return (
                    <section key={status.id} data-status={status.id}>
                      <h2>
                        <i style={{ background: status.color }} aria-hidden="true" />
                        {status.label} <span className="scrum__dim">{here.length}</span>
                      </h2>
                      {here.map((ticket) => card(ticket))}
                    </section>
                  );
                })}
              </div>
            )}
            {leftOver.length > 0 && (
              <section className="scrum__left-over">
                <h2>Left over from earlier sprints</h2>
                <div className="scrum__cards">{leftOver.map((ticket) => card(ticket))}</div>
              </section>
            )}
          </>
        )}
      </>
    );
  };

  const member = memberById.get(current);
  return (
    <div className="scrum" ref={rootRef} tabIndex={-1} role="region" aria-label="Scrum">
      <header className="scrum__bar">
        <strong>Scrum</strong>
        <span className="scrum__sprint">
          {sprintNames ||
            (board.upcoming
              ? `No sprint is running. ${board.upcoming.name} starts ${dayLabel(board.upcoming.startDate, today)}.`
              : 'No sprint is running')}
        </span>
        <div className="scrum__modes" role="group" aria-label="What to show">
          {MODES.map(({ id, label, title }) => (
            <button
              key={id}
              type="button"
              className={mode === id ? 'is-active' : ''}
              aria-pressed={mode === id}
              title={title}
              onClick={() => scrum.setMode(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <label
          className="scrum__shuffle"
          title={
            canEdit
              ? 'For everyone in this workspace. People who have gone stay where they are.'
              : 'Set for this workspace by its editors'
          }
        >
          <span className="toggle-switch">
            <input
              type="checkbox"
              role="switch"
              checked={scrum.shuffle}
              disabled={!canEdit}
              onChange={(event) => scrum.setShuffle(event.target.checked)}
            />
            <span className="toggle-slider" />
          </span>
          Shuffle order
        </label>
        <span className="scrum__dim" role="status">
          {gone.size === 0 && atScrum.length === 0
            ? ''
            : `${atScrum.filter((id) => gone.has(id)).length} of ${atScrum.length} done`}
        </span>
        <span className="scrum__following" role="status">
          {leader ? (
            <>
              <span className="scrum__live-dot" aria-hidden="true" />
              Following {leader.presenterName}
            </>
          ) : (
            !live.state && !detached && leaderName && `${leaderName} stopped presenting`
          )}
        </span>
        {other && detached && (
          <Button variant="primary" size="sm" onClick={() => setDetached(false)}>
            Follow {other.presenterName}
          </Button>
        )}
        <span className="scrum__spacer" />
        {live.canPresent && (
          <Button
            variant="secondary"
            size="sm"
            className="scrum__share"
            icon={
              isLive ? <span className="scrum__live-dot" aria-hidden="true" /> : <Radio size={12} />
            }
            aria-pressed={isLive}
            title={
              isLive
                ? 'Anyone in this workspace can follow along. Click to stop.'
                : other
                  ? `${other.presenterName} is presenting now. Going live takes over from them.`
                  : 'Lets anyone in this workspace follow along on their own screen'
            }
            onClick={() => {
              detach();
              if (isLive) stop();
              else present(here);
            }}
          >
            {isLive ? 'Live - stop sharing' : 'Go live'}
          </Button>
        )}
        {mergeRequests?.connected && (
          <>
            <span
              className={mergeRequests.problem ? 'scrum-issue scrum-issue--wait' : 'scrum__dim'}
              role="status"
            >
              {mergeRequests.checking
                ? 'Asking GitLab...'
                : (mergeRequests.problem ??
                  (mergeRequests.checkedAt !== null
                    ? `GitLab checked at ${new Date(mergeRequests.checkedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`
                    : ''))}
            </span>
            <Button
              variant="secondary"
              size="sm"
              icon={<RefreshCw size={12} />}
              disabled={mergeRequests.checking || linked.length === 0}
              title="Ask GitLab about the merge requests again"
              onClick={() =>
                mergeRequests.check(
                  linked.map((item) => item.id),
                  true,
                )
              }
            >
              Refresh
            </Button>
          </>
        )}
        {scrum.hasStarted && canEdit && (
          <Button
            variant="ghost"
            size="sm"
            title="Clear today's done marks and begin again"
            onClick={() => {
              if (window.confirm("Start today's scrum over? Everyone's done mark is cleared.")) {
                scrum.startOver();
              }
            }}
          >
            Start over
          </Button>
        )}
        <Button
          variant="secondary"
          size="sm"
          icon={isFullScreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          onClick={toggleFullScreen}
        >
          {isFullScreen ? 'Leave full screen' : 'Full screen'}
        </Button>
        <Button variant="secondary" size="sm" icon={<X size={12} />} onClick={onExit}>
          Exit
        </Button>
      </header>

      <nav className="scrum__strip" aria-label="Team">
        {order.map((id) => {
          const each = memberById.get(id);
          if (!each) return null;
          const isCurrent = id === current;
          return (
            <button
              key={id}
              type="button"
              className={`scrum-person${isCurrent ? ' is-current' : ''}${gone.has(id) ? ' is-done' : ''}${scrum.isSkipped(id) ? ' is-skipped' : ''}`}
              data-member={id}
              aria-current={isCurrent ? 'step' : undefined}
              onClick={() => scrum.goTo(id)}
            >
              <Avatar member={each} />
              <span>
                {each.name || 'Unnamed'}
                <small>{whereStands(id)}</small>
              </span>
            </button>
          );
        })}
        <button
          type="button"
          className={`scrum-person${current === WRAP_UP ? ' is-current' : ''}`}
          data-member={WRAP_UP}
          aria-current={current === WRAP_UP ? 'step' : undefined}
          onClick={() => scrum.goTo(WRAP_UP)}
        >
          <span>
            Wrap-up
            <small>Unassigned and notes</small>
          </span>
        </button>
      </nav>

      <div className="scrum__body">
        <main className="scrum__main" ref={mainRef}>
          {member ? (
            person(member)
          ) : (
            <WrapUp
              notGone={notGone.map(nameOf)}
              hasTeam={order.length > 0}
              notes={openNotes(scrum.notes).map((note) => ({
                ...note,
                when: dayLabel(localDay(note.createdAt), today),
              }))}
            >
              {board.unassigned.map((ticket) => card(ticket))}
            </WrapUp>
          )}
        </main>
        <ScrumNotes store={store} notes={scrum.notes} today={today} canEdit={canEdit} />
      </div>

      <footer className="scrum__footer">
        <Button
          variant="secondary"
          size="lg"
          icon={<ArrowLeft size={14} />}
          disabled={!scrum.canGoBack}
          onClick={scrum.back}
        >
          Back
        </Button>
        <span className="scrum__spacer" />
        <span className="scrum__dim">Arrow keys work too</span>
        {(current !== WRAP_UP || upNext) && (
          <Button
            variant="primary"
            size="lg"
            className="scrum__next"
            iconRight={<ArrowRight size={14} />}
            onClick={scrum.next}
          >
            {upNext ? `Next: ${nameOf(upNext)}` : 'Go to wrap-up'}
          </Button>
        )}
      </footer>
    </div>
  );
}

/** Whether this person is in the middle of writing something, which must not
 * be taken from under them. */
function isWriting(): boolean {
  if (
    document.activeElement?.closest('input:not([type="checkbox"]), textarea, [contenteditable]')
  ) {
    return true;
  }
  return [...document.querySelectorAll<HTMLTextAreaElement>('.modal-overlay textarea')].some(
    (field) => field.value.trim() !== '',
  );
}

function Avatar({ member, large = false }: { member: TeamMember; large?: boolean }) {
  return (
    <span
      className={`scrum-avatar${large ? ' scrum-avatar--large' : ''}`}
      style={{ backgroundColor: member.avatarColor ?? '#5b7cfa' }}
      aria-hidden="true"
    >
      {initials(member.name)}
    </span>
  );
}

/** The last stop: what nobody spoke for, and what the team still has to do. */
function WrapUp({
  notGone,
  hasTeam,
  notes,
  children,
}: {
  notGone: readonly string[];
  hasTeam: boolean;
  notes: readonly { id: string; text: string; createdAt: string; when: string }[];
  /** The cards of the tickets nobody has. */
  children: React.ReactNode[];
}) {
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const copy = useCallback(() => {
    // Not there at all on a page served without https.
    const written = navigator.clipboard?.writeText(notesAsMarkdown(notes));
    if (!written) setCopied('no');
    else
      written.then(
        () => setCopied('yes'),
        () => setCopied('no'),
      );
  }, [notes]);
  return (
    <>
      <div className="scrum__who">
        <h1>Wrap-up</h1>
        <span className="scrum__dim">
          {!hasTeam
            ? "Nobody is on this workspace's team yet. Add people on the Team tab."
            : notGone.length > 0
              ? `Not gone yet: ${notGone.join(', ')}`
              : 'Everyone has gone'}
        </span>
      </div>
      <div className="scrum__wrap-up">
        <section>
          <h2>Tickets with nobody assigned</h2>
          {children.length > 0 ? children : <p className="scrum__dim">None</p>}
        </section>
        <section>
          <h2>Notes still open ({notes.length})</h2>
          {notes.length === 0 ? (
            <p className="scrum__dim">None</p>
          ) : (
            <>
              <ul className="scrum__open-notes">
                {notes.map((note) => (
                  <li key={note.id}>
                    {note.text}
                    <span className="scrum-note__when">{note.when}</span>
                  </li>
                ))}
              </ul>
              <Button variant="secondary" size="sm" onClick={copy}>
                {copied === 'yes'
                  ? 'Copied'
                  : copied === 'no'
                    ? 'The browser blocked copying'
                    : 'Copy as Markdown'}
              </Button>
            </>
          )}
        </section>
      </div>
    </>
  );
}
