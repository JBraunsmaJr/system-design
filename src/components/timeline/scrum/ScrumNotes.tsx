import { useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '../../../common/components/button/Button';
import { MAX_NOTE, type ScrumStore } from '../../../collab/stores/scrumStore';
import { earlierNotes, openNotes, type ScrumNote } from '../../../domain/timeline/scrum';
import { localDay, dayLabel } from './scrumDays';

/**
 * The team's notes: what someone has to do that belongs to no one ticket.
 * An open one is here at every scrum until it is checked off.
 */
export function ScrumNotes({
  store,
  notes,
  today,
  canEdit,
}: {
  store: ScrumStore;
  notes: readonly ScrumNote[];
  today: string;
  canEdit: boolean;
}) {
  const [draft, setDraft] = useState('');
  const open = openNotes(notes);
  // Checked off today: still in view, so a wrong click can be taken back.
  const justDone = notes.filter((note) => note.doneAt && localDay(note.doneAt) === today);
  const earlier = earlierNotes(
    notes.filter((note) => !justDone.includes(note)),
    localDay,
  );
  const add = () => {
    if (draft.trim() === '') return;
    store.addNote(draft);
    setDraft('');
  };
  const row = (note: ScrumNote) => (
    <li key={note.id} className={`scrum-note${note.doneAt ? ' is-done' : ''}`}>
      <label>
        <input
          type="checkbox"
          checked={note.doneAt !== undefined}
          disabled={!canEdit}
          onChange={(event) => store.setNoteDone(note.id, event.target.checked)}
        />
        <span>
          <span className="scrum-note__text">{note.text}</span>
          <span className="scrum-note__when">{dayLabel(localDay(note.createdAt), today)}</span>
        </span>
      </label>
      {canEdit && (
        <button
          type="button"
          className="item-links__remove"
          aria-label={`Delete the note: ${note.text}`}
          title="Delete this note"
          onClick={() => store.removeNote(note.id)}
        >
          <X size={12} />
        </button>
      )}
    </li>
  );

  return (
    <aside className="scrum__notes" aria-label="Team notes">
      <h2>Team notes</h2>
      {canEdit && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            add();
          }}
        >
          <textarea
            className="scrum__note-input"
            rows={2}
            value={draft}
            maxLength={MAX_NOTE}
            aria-label="New note"
            placeholder="Something the team needs to do"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                add();
              }
            }}
          />
          <Button type="submit" variant="secondary" size="sm" disabled={draft.trim() === ''}>
            Add
          </Button>
        </form>
      )}
      {open.length === 0 && justDone.length === 0 && (
        <p className="scrum__dim">No open notes. Comments about one ticket go on the ticket.</p>
      )}
      <ul>{[...open, ...justDone].map(row)}</ul>
      {earlier.length > 0 && (
        <details>
          <summary>Earlier notes</summary>
          {earlier.map((group) => (
            <section key={group.day}>
              <h3>{dayLabel(group.day, today)}</h3>
              <ul>{group.notes.map(row)}</ul>
            </section>
          ))}
        </details>
      )}
    </aside>
  );
}
