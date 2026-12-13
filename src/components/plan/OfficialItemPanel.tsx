import { useContext, useEffect, useMemo, useState } from 'react';
import { ExternalLink, History } from 'lucide-react';
import type { ItemChangeBy } from '../../collab/trusted/officialItemSource';
import { readableHistory, type HistoryNames } from '../../domain/requirements/itemHistory';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import { workPrioritiesOf } from '../../domain/requirements/workPriority';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import { OfficialItemContext } from './officialItemContext';

interface OfficialItemPanelProps {
  item: RequirementItem;
  doc: Pick<RequirementsDocument, 'items'>;
  programIncrements?: readonly ProgramIncrement[];
  milestones?: readonly { id: string; name?: string; label?: string }[];
  team?: TeamDocument;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

/**
 * What the workspace knows about an official item that its fields do not
 * say: the document it came from, and every change made to it
 * (docs/workspace-plan.md). Nothing for an item that is not official, or
 * where no workspace is followed.
 *
 * The history is asked for when it is opened, and again each time: it is
 * read rarely, and should be current when it is.
 */
export function OfficialItemPanel({
  item,
  doc,
  programIncrements,
  milestones,
  team,
}: OfficialItemPanelProps) {
  const source = useContext(OfficialItemContext);
  const number = item.officialNumber;
  const [origin, setOrigin] = useState<{ number: number; title: string; url: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<
    { number: number; changes: ItemChangeBy[] } | { number: number; error: true } | null
  >(null);

  useEffect(() => {
    if (!source || number === undefined) return;
    let canceled = false;
    void source.origin(number).then(
      (found) => {
        if (!canceled) setOrigin(found ? { number, ...found } : null);
      },
      () => {},
    );
    return () => {
      canceled = true;
    };
  }, [source, number]);

  useEffect(() => {
    if (!source || number === undefined || !open) return;
    let canceled = false;
    source.history(number).then(
      (changes) => {
        if (!canceled) setHistory({ number, changes });
      },
      () => {
        if (!canceled) setHistory({ number, error: true });
      },
    );
    return () => {
      canceled = true;
    };
  }, [source, number, open]);

  const names = useMemo<HistoryNames>(
    () => ({
      sprint: (id) =>
        programIncrements?.flatMap((pi) => pi.sprints).find((sprint) => sprint.id === id)?.name,
      member: (id) => team?.members.find((member) => member.id === id)?.name,
      milestone: (id) => {
        const found = milestones?.find((milestone) => milestone.id === id);
        return found?.name ?? found?.label;
      },
      priority: (id) => workPrioritiesOf(team?.settings).find((level) => level.id === id)?.label,
      type: (id) => source?.typeName(id),
      item: (other) => doc.items.find((entry) => entry.officialNumber === other)?.id,
    }),
    [programIncrements, milestones, team, source, doc.items],
  );

  if (!source || number === undefined) return null;
  const mine = history?.number === number ? history : null;
  const shown = mine && 'changes' in mine ? readableHistory(mine.changes, names) : null;
  const from = origin?.number === number ? origin : null;

  return (
    <div className="official-item-panel">
      <div className="official-item-panel__row">
        {from && (
          <a
            className="official-item-panel__origin"
            href={from.url}
            target="_blank"
            rel="noreferrer"
            title="Open the document this item came from"
          >
            <ExternalLink size={12} aria-hidden="true" />
            From {from.title}
          </a>
        )}
        <button
          type="button"
          className="official-item-panel__toggle"
          aria-expanded={open}
          onClick={() => setOpen((was) => !was)}
        >
          <History size={12} aria-hidden="true" />
          {open ? 'Hide history' : 'History'}
        </button>
      </div>
      {open && (
        <div
          className="official-item-panel__history"
          role="region"
          aria-label={`History of ${item.id}`}
        >
          {mine === null ? (
            <p className="official-item-panel__note">Loading…</p>
          ) : 'error' in mine ? (
            <p className="official-item-panel__note">
              The history could not be read. It needs a connection to the workspace.
            </p>
          ) : (
            <ol className="official-item-panel__list">
              {shown!.map(({ change, text }, index) => (
                <li key={`${change.at}-${index}`}>
                  <span className="official-item-panel__what">{text}</span>
                  <span className="official-item-panel__who">
                    {change.who ?? (change.userId ? 'Someone' : 'The workspace')} ·{' '}
                    {when(change.at)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
