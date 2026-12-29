import type { ReactNode } from 'react';
import { Radio, X } from 'lucide-react';
import './LiveBanner.css';

export interface LiveBannerProps {
  presenterName: string;
  /** What they are doing, after their name: "is presenting a demo". */
  children: ReactNode;
  onFollow: () => void;
  onDismiss: () => void;
}

/** Says that someone is presenting - a demo of the open document, or the
 * workspace's scrum - and offers to follow along. Shown whatever view is
 * open. */
export function LiveBanner({ presenterName, children, onFollow, onDismiss }: LiveBannerProps) {
  return (
    <div className="live-banner" role="status">
      <Radio size={14} aria-hidden="true" className="live-banner__icon" />
      <span className="live-banner__text">
        <strong>{presenterName}</strong> {children}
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
