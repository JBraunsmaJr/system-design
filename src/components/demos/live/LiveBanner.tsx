import { Radio, X } from 'lucide-react';
import './LiveBanner.css';

export interface LiveBannerProps {
  presenterName: string;
  /** The demo's title, when this copy of the document has it yet. */
  demoTitle: string | null;
  onFollow: () => void;
  onDismiss: () => void;
}

/** Says that someone is presenting a demo of the open document, and offers
 * to follow along. Shown whatever view is open. */
export function LiveBanner({ presenterName, demoTitle, onFollow, onDismiss }: LiveBannerProps) {
  return (
    <div className="live-banner" role="status">
      <Radio size={14} aria-hidden="true" className="live-banner__icon" />
      <span className="live-banner__text">
        <strong>{presenterName}</strong> is presenting
        {demoTitle ? (
          <>
            {' '}
            <span className="live-banner__demo">{demoTitle}</span>
          </>
        ) : (
          ' a demo'
        )}
      </span>
      <button type="button" className="live-banner__follow" onClick={onFollow}>
        Follow along
      </button>
      <button
        type="button"
        className="live-banner__dismiss"
        onClick={onDismiss}
        aria-label="Dismiss"
        title="Dismiss"
      >
        <X size={14} />
      </button>
    </div>
  );
}
