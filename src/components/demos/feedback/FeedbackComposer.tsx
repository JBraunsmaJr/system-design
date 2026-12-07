import { useRef, useState } from 'react';
import { Send, X } from 'lucide-react';
import { MAX_FEEDBACK_TEXT } from '../../../domain/demos/feedback';

export interface FeedbackComposerProps {
  /** What the feedback will be pinned to: "Login flow › Validate". */
  about: string | null;
  /** Text selected on the beat, which the feedback will be about. */
  quote?: string;
  onClearQuote?: () => void;
  /** Keeps the feedback; false when it could not be kept. */
  onSend: (text: string) => Promise<boolean>;
  /** Why the last one could not be kept. */
  error: string | null;
  autoFocus?: boolean;
}

/** Where feedback is typed. Ctrl or Cmd with Enter sends it. */
export function FeedbackComposer({
  about,
  quote,
  onClearQuote,
  onSend,
  error,
  autoFocus,
}: FeedbackComposerProps) {
  const [text, setText] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  const field = useRef<HTMLTextAreaElement>(null);
  const empty = text.trim() === '';

  const send = async () => {
    if (empty || state === 'sending' || !about) return;
    setState('sending');
    const kept = await onSend(text);
    if (kept) setText('');
    setState(kept ? 'sent' : 'failed');
    field.current?.focus();
  };

  return (
    <form
      className="demo-feedback-composer"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <label className="demo-feedback-composer__about">
        {about ? (
          <>
            Feedback on <strong>{about}</strong>
          </>
        ) : (
          'Open a beat to leave feedback on it'
        )}
        {about &&
          (quote ? (
            <span className="demo-feedback-composer__quote">
              <q>{quote}</q>
              <button
                type="button"
                onClick={onClearQuote}
                aria-label="Do not quote this"
                title="Do not quote this"
              >
                <X size={11} />
              </button>
            </span>
          ) : (
            <span className="demo-feedback-composer__hint">
              Select text on the beat to say exactly what you mean.
            </span>
          ))}
        <textarea
          ref={field}
          className="demo-feedback-composer__text"
          value={text}
          maxLength={MAX_FEEDBACK_TEXT}
          rows={3}
          placeholder="What should change, or what was unclear?"
          disabled={!about}
          autoFocus={autoFocus}
          onChange={(event) => {
            setText(event.target.value);
            if (state !== 'sending') setState('idle');
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              void send();
            }
          }}
        />
      </label>
      <div className="demo-feedback-composer__foot">
        <span className="demo-feedback-composer__status" role="status">
          {state === 'sent' && 'Sent. Thank you.'}
          {state === 'failed' && (
            <span className="demo-feedback-composer__error">{error ?? 'That did not work.'}</span>
          )}
          {state === 'idle' && text.length > MAX_FEEDBACK_TEXT - 200 && (
            <>
              {text.length} / {MAX_FEEDBACK_TEXT}
            </>
          )}
        </span>
        <button
          type="submit"
          className="demo-feedback-composer__send"
          disabled={empty || state === 'sending' || !about}
          title="Send (Ctrl+Enter)"
        >
          <Send size={13} aria-hidden="true" />
          {state === 'sending' ? 'Sending…' : 'Send'}
        </button>
      </div>
    </form>
  );
}
