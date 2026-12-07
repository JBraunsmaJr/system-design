import { useEffect, useState } from 'react';
import { Check, FileText, RotateCcw, Trash2, X } from 'lucide-react';
import {
  describePlace,
  type FeedbackDraft,
  type FeedbackPlace,
  openCount,
} from '../../../domain/demos/feedback';
import { FeedbackComposer } from './FeedbackComposer';
import type { DemoFeedback, FeedbackEntry } from './useDemoFeedback';

export interface FeedbackPanelProps {
  feedback: DemoFeedback;
  /** The beat that is open, which new feedback is pinned to, with the text
   * selected on it if any. */
  currentPlace: FeedbackPlace | null;
  onClearQuote: () => void;
  /** Whether an item's beat still exists, to offer going to it. */
  canGoTo: (entry: FeedbackEntry) => boolean;
  onGoTo: (entry: FeedbackEntry) => void;
  /** Makes a requirement from an item; absent for someone who may not
   * change the document. Returns the requirement's id. */
  onPromote?: (entry: FeedbackEntry) => string | null;
  onClose: () => void;
}

type Filter = 'open' | 'resolved' | 'all';

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * What people said about the demos: read it, go to the beat it is about,
 * resolve it, or turn it into a requirement.
 */
export function FeedbackPanel({
  feedback,
  currentPlace,
  onClearQuote,
  canGoTo,
  onGoTo,
  onPromote,
  onClose,
}: FeedbackPanelProps) {
  const [filter, setFilter] = useState<Filter>('open');
  const { watch } = feedback;
  // Other people's feedback is looked for while the panel is open.
  useEffect(() => watch(), [watch]);

  const open = openCount(feedback.items);
  const shown = feedback.items.filter((item) => filter === 'all' || item.status === filter);
  const leave = (text: string) => {
    if (!currentPlace) return Promise.resolve(false);
    const draft: FeedbackDraft = { text, place: currentPlace };
    return feedback.leave(draft).then((kept) => {
      if (kept) onClearQuote();
      return kept;
    });
  };

  return (
    <section className="demo-feedback" aria-label="Feedback">
      <header className="demo-feedback__head">
        <h2 className="demo-feedback__title">Feedback</h2>
        <div className="demo-feedback__filters" role="tablist" aria-label="Show">
          {(
            [
              ['open', `Open ${open}`],
              ['resolved', `Resolved ${feedback.items.length - open}`],
              ['all', 'All'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={filter === id}
              className={`demo-feedback__filter${filter === id ? ' is-active' : ''}`}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="demo-feedback__close"
          onClick={onClose}
          aria-label="Close feedback"
          title="Close"
        >
          <X size={15} />
        </button>
      </header>

      <ol className="demo-feedback__list">
        {shown.length === 0 && (
          <li className="demo-feedback__empty">
            {feedback.items.length === 0
              ? 'Nobody has left feedback yet. Anyone watching a demo can, from the presentation or here.'
              : filter === 'open'
                ? 'Nothing open.'
                : 'Nothing here.'}
          </li>
        )}
        {shown.map((item) => {
          const reachable = canGoTo(item);
          const mayRemove = feedback.canModerate || (item.source === 'store' && item.mine);
          return (
            <li
              key={`${item.source}:${item.id}`}
              className={`demo-feedback__item${item.status === 'resolved' ? ' is-resolved' : ''}`}
              data-status={item.status}
            >
              <div className="demo-feedback__meta">
                <strong className="demo-feedback__author">{item.author.name}</strong>
                <time dateTime={item.createdAt}>{when(item.createdAt)}</time>
              </div>
              <button
                type="button"
                className="demo-feedback__place"
                onClick={() => onGoTo(item)}
                disabled={!reachable}
                title={reachable ? 'Go to this beat' : 'This beat is no longer in the demo'}
              >
                {describePlace(item.place)}
                {!reachable && ' (no longer in the demo)'}
              </button>
              {item.place.quote && (
                <blockquote className="demo-feedback__quote">{item.place.quote}</blockquote>
              )}
              <p className="demo-feedback__text">{item.text}</p>
              {item.requirementId && (
                <p className="demo-feedback__linked">
                  <FileText size={12} aria-hidden="true" /> Requirement {item.requirementId}
                </p>
              )}
              {(feedback.canModerate || mayRemove) && (
                <div className="demo-feedback__actions">
                  {feedback.canModerate && (
                    <button
                      type="button"
                      onClick={() =>
                        feedback.setStatus(item, item.status === 'open' ? 'resolved' : 'open')
                      }
                    >
                      {item.status === 'open' ? (
                        <>
                          <Check size={12} /> Resolve
                        </>
                      ) : (
                        <>
                          <RotateCcw size={12} /> Reopen
                        </>
                      )}
                    </button>
                  )}
                  {feedback.canModerate && onPromote && !item.requirementId && (
                    <button
                      type="button"
                      title="Adds a requirement with this text, and records it here"
                      onClick={() => {
                        const requirementId = onPromote(item);
                        if (requirementId) feedback.link(item, requirementId);
                      }}
                    >
                      <FileText size={12} /> Make a requirement
                    </button>
                  )}
                  {mayRemove && (
                    <button
                      type="button"
                      className="demo-feedback__remove"
                      onClick={() => feedback.remove(item)}
                      aria-label="Remove this feedback"
                      title="Remove"
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {feedback.error && (
        <p className="demo-feedback__error" role="alert">
          {feedback.error}
        </p>
      )}
      <FeedbackComposer
        about={currentPlace ? describePlace(currentPlace) : null}
        quote={currentPlace?.quote}
        onClearQuote={onClearQuote}
        onSend={leave}
        error={feedback.error}
      />
    </section>
  );
}
