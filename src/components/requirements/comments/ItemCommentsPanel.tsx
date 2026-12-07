import { useEffect, useRef, useState } from 'react';
import { Check, CornerDownRight, Presentation, RotateCcw, Send, Trash2 } from 'lucide-react';
import {
  COMMENT_KINDS,
  type CommentKind,
  deleteCommentQuestion,
  getCommentKindMeta,
  MAX_COMMENT_TEXT,
} from '../../../domain/requirements/comments';
import {
  type CommentMention,
  matchMentions,
  mentionQueryAt,
  mentionSegments,
  mentionsIn,
  withMentionInserted,
} from '../../../domain/requirements/mentions';
import { describePlace } from '../../../domain/demos/feedback';
import { MenuPicker } from '../MenuPicker';
import type { CommentEntry, CommentThreadEntry, ItemComments } from './useItemComments';

interface ItemCommentsPanelProps {
  itemId: string;
  comments: ItemComments;
}

/** How long a comment reached from a notification stays marked. */
const FOCUS_MARK_MS = 2500;

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * Where a comment or a reply is typed. Ctrl or Cmd with Enter sends it.
 * With people to mention, typing "@" lists them; the arrow keys move
 * through the list, Enter or Tab chooses, and Escape puts it away.
 */
function Composer({
  label,
  placeholder,
  sendLabel,
  rows,
  autoFocus,
  people,
  onSend,
  onCancel,
  children,
}: {
  label: string;
  placeholder: string;
  sendLabel: string;
  rows: number;
  autoFocus?: boolean;
  /** Who can be mentioned; nobody where there are no accounts. */
  people: readonly CommentMention[];
  onSend: (text: string, mentions: CommentMention[]) => Promise<boolean>;
  onCancel?: () => void;
  /** What sits beside the send button: the kind of a new thread. */
  children?: React.ReactNode;
}) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  /** Everyone chosen from the list while typing. */
  const [chosen, setChosen] = useState<CommentMention[]>([]);
  const [highlighted, setHighlighted] = useState(0);
  /** Where the "@" is of a mention whose list was put away. */
  const [putAway, setPutAway] = useState<number | null>(null);
  const typing = people.length > 0 ? mentionQueryAt(text, caret) : null;
  const choices = typing && typing.start !== putAway ? matchMentions(people, typing.query) : [];
  const active = Math.min(highlighted, choices.length - 1);
  const listId = `${label.replace(/\s+/g, '-').toLowerCase()}-mentions`;

  const choose = (person: CommentMention) => {
    if (!typing) return;
    const next = withMentionInserted(text, { start: typing.start, caret }, person);
    setText(next.text);
    setCaret(next.caret);
    setChosen((list) => (list.some((p) => p.id === person.id) ? list : [...list, person]));
    setHighlighted(0);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(next.caret, next.caret);
    });
  };

  const empty = text.trim() === '';
  const send = async () => {
    if (empty || sending) return;
    setSending(true);
    const kept = await onSend(text, mentionsIn(text, chosen));
    setSending(false);
    if (kept) {
      setText('');
      setChosen([]);
      onCancel?.();
    }
  };
  return (
    <form
      className="item-comments__composer"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <div className="item-comments__field">
        {choices.length > 0 && (
          <div
            id={listId}
            className="status-picker__dropdown item-comments__mentions"
            role="listbox"
            aria-label="People to mention"
          >
            {choices.map((person, index) => (
              <button
                key={person.id}
                type="button"
                role="option"
                aria-selected={index === active}
                className={`status-picker__option${index === active ? ' is-selected' : ''}`}
                // Keeps the caret where it is.
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setHighlighted(index)}
                onClick={() => choose(person)}
              >
                {person.name}
              </button>
            ))}
          </div>
        )}
        <textarea
          ref={inputRef}
          className="item-comments__input"
          value={text}
          rows={rows}
          maxLength={MAX_COMMENT_TEXT}
          placeholder={placeholder}
          aria-label={label}
          aria-autocomplete={people.length > 0 ? 'list' : undefined}
          aria-controls={choices.length > 0 ? listId : undefined}
          autoFocus={autoFocus}
          onChange={(event) => {
            setText(event.target.value);
            setCaret(event.target.selectionStart);
            setPutAway(null);
            setHighlighted(0);
          }}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
          onKeyDown={(event) => {
            if (choices.length > 0 && typing) {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const step = event.key === 'ArrowDown' ? 1 : -1;
                setHighlighted((active + step + choices.length) % choices.length);
                return;
              }
              if (
                (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) ||
                event.key === 'Tab'
              ) {
                event.preventDefault();
                choose(choices[active]);
                return;
              }
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                setPutAway(typing.start);
                return;
              }
            }
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              void send();
            } else if (event.key === 'Escape' && onCancel) {
              event.stopPropagation();
              onCancel();
            }
          }}
        />
      </div>
      <div className="item-comments__composer-foot">
        {children}
        <span className="item-comments__count" role="status">
          {text.length > MAX_COMMENT_TEXT - 200 && `${text.length} / ${MAX_COMMENT_TEXT}`}
        </span>
        {onCancel && (
          <button type="button" className="item-comments__button" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button
          type="submit"
          className="item-comments__button item-comments__button--primary"
          disabled={empty || sending}
          title={`${sendLabel} (Ctrl+Enter)`}
        >
          <Send size={12} aria-hidden="true" />
          {sending ? 'Sending…' : sendLabel}
        </button>
      </div>
    </form>
  );
}

function Message({
  comment,
  onDelete,
}: {
  comment: CommentEntry;
  /** Absent for someone who may not delete. */
  onDelete?: () => void;
}) {
  return (
    <div className="item-comments__message" data-comment-id={comment.id}>
      <div className="item-comments__meta">
        <strong className="item-comments__author">{comment.author.name}</strong>
        <time dateTime={comment.createdAt}>{when(comment.createdAt)}</time>
        {onDelete && (
          <button
            type="button"
            className="item-comments__delete"
            onClick={onDelete}
            aria-label={comment.parentId ? 'Delete this reply' : 'Delete this thread'}
            title="Delete"
          >
            <Trash2 size={12} />
          </button>
        )}
      </div>
      <p className="item-comments__text">
        {mentionSegments(comment.text, comment.mentions).map((segment, index) =>
          segment.mention ? (
            <span key={index} className="item-comments__mention">
              {segment.text}
            </span>
          ) : (
            segment.text
          ),
        )}
      </p>
    </div>
  );
}

function Thread({ thread, comments }: { thread: CommentThreadEntry; comments: ItemComments }) {
  const [replying, setReplying] = useState(false);
  const { root } = thread;
  const mayResolve = comments.canResolve(root);
  const kind = getCommentKindMeta(thread.kind);
  const remove = (comment: CommentEntry) => {
    if (window.confirm(deleteCommentQuestion(thread, comment.id))) comments.remove(comment);
  };

  return (
    <li
      className={`item-comments__thread${thread.isOpen ? ' is-open' : ''}${
        thread.isResolved ? ' is-resolved' : ''
      }`}
      data-kind={thread.kind}
    >
      <Message comment={root} onDelete={comments.canModerate ? () => remove(root) : undefined} />
      {thread.replies.length > 0 && (
        <ol className="item-comments__replies">
          {thread.replies.map((reply) => (
            <li key={`${reply.source}:${reply.id}`} className="item-comments__reply">
              <Message
                comment={reply}
                onDelete={comments.canModerate ? () => remove(reply) : undefined}
              />
            </li>
          ))}
        </ol>
      )}
      {replying ? (
        <Composer
          label="Reply"
          placeholder="Reply…"
          sendLabel="Reply"
          rows={2}
          autoFocus
          people={comments.people}
          onSend={(text, mentions) => comments.reply(root, text, mentions)}
          onCancel={() => setReplying(false)}
        />
      ) : (
        <div className="item-comments__actions">
          <button type="button" className="item-comments__button" onClick={() => setReplying(true)}>
            <CornerDownRight size={12} aria-hidden="true" /> Reply
          </button>
          {mayResolve ? (
            <MenuPicker
              label="Thread type"
              value={kind.id}
              options={COMMENT_KINDS}
              placeholder={kind.label}
              width={230}
              onChange={(id) => comments.setKind(root, id as CommentKind)}
            />
          ) : (
            thread.kind === 'needs-resolution' && (
              <span className="item-comments__kind" style={{ color: kind.color }}>
                {kind.label}
              </span>
            )
          )}
          {thread.kind === 'needs-resolution' &&
            (mayResolve ? (
              <button
                type="button"
                className="item-comments__button"
                onClick={() => comments.setStatus(root, thread.isOpen ? 'resolved' : 'open')}
              >
                {thread.isOpen ? (
                  <>
                    <Check size={12} aria-hidden="true" /> Resolve
                  </>
                ) : (
                  <>
                    <RotateCcw size={12} aria-hidden="true" /> Reopen
                  </>
                )}
              </button>
            ) : (
              <span className="item-comments__state">{thread.isOpen ? 'Open' : 'Resolved'}</span>
            ))}
          {thread.isResolved && mayResolve && (
            <span className="item-comments__state">Resolved</span>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * What people said about one item: threads with their replies, which of
 * them still need resolving, and the feedback from a demo that the item was
 * made from. Anyone who can see the item can comment and reply; an editor
 * or whoever started a thread can resolve it; only an editor can delete.
 * In a workspace, a comment can mention the people the document is shared
 * with, who are then notified (NotificationsMenu).
 */
export function ItemCommentsPanel({ itemId, comments }: ItemCommentsPanelProps) {
  const [kind, setKind] = useState<CommentKind>('comment');
  const { watch } = comments;
  // Other people's comments are followed while the item is open.
  useEffect(() => watch(), [watch]);

  const threads = comments.threadsByItem.get(itemId) ?? [];
  const feedback = comments.feedbackByItem.get(itemId) ?? [];

  // Someone followed a notification here: its comment is brought into view
  // and marked for a moment. It may not have arrived yet when the item
  // opens, so this waits until it is on screen.
  const rootRef = useRef<HTMLDivElement>(null);
  const { focusCommentId, onFocusHandled } = comments;
  const focusIsHere =
    focusCommentId !== null &&
    threads.some(
      (thread) =>
        thread.root.id === focusCommentId || thread.replies.some((r) => r.id === focusCommentId),
    );
  useEffect(() => {
    if (!focusIsHere || focusCommentId === null) return;
    const frame = requestAnimationFrame(() => {
      const message = [...(rootRef.current?.querySelectorAll('[data-comment-id]') ?? [])].find(
        (element) => element.getAttribute('data-comment-id') === focusCommentId,
      );
      if (message) {
        message.scrollIntoView({ block: 'center', behavior: 'smooth' });
        message.classList.add('is-focused');
        setTimeout(() => message.classList.remove('is-focused'), FOCUS_MARK_MS);
      }
      onFocusHandled();
    });
    return () => cancelAnimationFrame(frame);
  }, [focusIsHere, focusCommentId, onFocusHandled]);

  return (
    <div className="item-comments" ref={rootRef}>
      {threads.length === 0 && feedback.length === 0 && (
        <p className="requirement-detail__empty requirement-detail__empty--gap">
          No comments yet. Ask a question or leave a note for the team.
        </p>
      )}
      {(threads.length > 0 || feedback.length > 0) && (
        <ol className="item-comments__list">
          {feedback.map((entry) => (
            <li
              key={`feedback:${entry.source}:${entry.id}`}
              className={`item-comments__thread item-comments__thread--feedback${
                entry.status === 'open' ? ' is-open' : ' is-resolved'
              }`}
            >
              <div className="item-comments__meta">
                <strong className="item-comments__author">{entry.author.name}</strong>
                <time dateTime={entry.createdAt}>{when(entry.createdAt)}</time>
              </div>
              <span
                className="item-comments__source"
                title="Feedback left on a demo, which this item was made from. It is kept with the demo and shown here."
              >
                <Presentation size={12} aria-hidden="true" /> Demo feedback ·{' '}
                {describePlace(entry.place)}
              </span>
              {entry.place.quote && (
                <blockquote className="item-comments__quote">{entry.place.quote}</blockquote>
              )}
              <p className="item-comments__text">{entry.text}</p>
              <div className="item-comments__actions">
                {comments.canModerate ? (
                  <button
                    type="button"
                    className="item-comments__button"
                    onClick={() =>
                      comments.setFeedbackStatus(
                        entry,
                        entry.status === 'open' ? 'resolved' : 'open',
                      )
                    }
                  >
                    {entry.status === 'open' ? (
                      <>
                        <Check size={12} aria-hidden="true" /> Resolve
                      </>
                    ) : (
                      <>
                        <RotateCcw size={12} aria-hidden="true" /> Reopen
                      </>
                    )}
                  </button>
                ) : (
                  <span className="item-comments__state">
                    {entry.status === 'open' ? 'Open' : 'Resolved'}
                  </span>
                )}
              </div>
            </li>
          ))}
          {threads.map((thread) => (
            <Thread
              key={`${thread.root.source}:${thread.root.id}`}
              thread={thread}
              comments={comments}
            />
          ))}
        </ol>
      )}

      {comments.error && (
        <p className="item-comments__error" role="alert">
          {comments.error}
        </p>
      )}
      <Composer
        label="Add a comment"
        placeholder={
          comments.people.length > 0 ? 'Add a comment… Type @ to mention someone' : 'Add a comment…'
        }
        sendLabel="Comment"
        rows={2}
        people={comments.people}
        onSend={(text, mentions) => comments.post({ itemId, text, kind, mentions })}
      >
        <MenuPicker
          label="Comment type"
          value={kind}
          options={COMMENT_KINDS}
          placeholder="Comment"
          width={230}
          onChange={(id) => setKind(id as CommentKind)}
        />
      </Composer>
    </div>
  );
}
