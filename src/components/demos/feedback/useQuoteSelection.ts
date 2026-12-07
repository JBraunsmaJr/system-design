import { useCallback, useEffect, useState } from 'react';
import { cleanFeedbackQuote } from '../../../domain/demos/feedback';

/** Marks an element whose text can be selected to say what feedback is about. */
export const QUOTABLE = { 'data-feedback-quotable': '' } as const;

/**
 * The text someone has selected on the stage, to pin feedback to: a typo,
 * a line of code, a sentence of a slide.
 *
 * It is remembered after the selection itself has gone - typing the
 * feedback moves the selection into the text box - and forgotten when the
 * beat changes (`beatKey`), when the stage is clicked without selecting
 * anything, or when cleared.
 */
export function useQuoteSelection(beatKey: string | null): [string, () => void] {
  const [held, setHeld] = useState<{ beatKey: string | null; quote: string }>({
    beatKey,
    quote: '',
  });
  const quote = held.beatKey === beatKey ? held.quote : '';

  useEffect(() => {
    const onChange = () => {
      const selection = document.getSelection();
      const node = selection?.anchorNode;
      if (!selection || !node) return;
      const element = node instanceof Element ? node : node.parentElement;
      // A selection anywhere else (the feedback box, say) is not about the stage.
      if (!element?.closest('[data-feedback-quotable]')) return;
      const next = selection.isCollapsed ? '' : cleanFeedbackQuote(selection.toString());
      setHeld((now) =>
        now.beatKey === beatKey && now.quote === next ? now : { beatKey, quote: next },
      );
    };
    document.addEventListener('selectionchange', onChange);
    return () => document.removeEventListener('selectionchange', onChange);
  }, [beatKey]);

  const clear = useCallback(() => {
    setHeld({ beatKey, quote: '' });
    document.getSelection()?.removeAllRanges();
  }, [beatKey]);
  return [quote, clear];
}
