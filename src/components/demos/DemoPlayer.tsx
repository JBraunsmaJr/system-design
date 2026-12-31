import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, MessageSquarePlus, Radio, X } from 'lucide-react';
import { type DemoBeat, showsOwnTitle } from '../../domain/demos/demoBeats';
import { DemoStage } from './stage/DemoStage';
import type { StageDiagram } from './stage/ScenarioStage';
import type { FeedbackItem } from '../../domain/demos/feedback';
import { FeedbackComposer } from './feedback/FeedbackComposer';
import { QUOTABLE, useQuoteSelection } from './feedback/useQuoteSelection';
import { useDemoPlayback } from './useDemoPlayback';

export interface DemoPlayerProps {
  demoTitle: string;
  beats: readonly DemoBeat[];
  /** The classification every slide is marked with; empty for none. */
  marking: string;
  startIndex: number;
  diagram: StageDiagram;
  onExit: (lastIndex: number) => void;
  /** Offers to present live, to the people who have the document open. */
  share?: PlayerShare;
  /** Follows someone else's presentation instead of being driven here. */
  follow?: PlayerFollow;
  /** Lets whoever is watching say something about the beat on screen. */
  feedback?: PlayerFeedback;
}

export interface PlayerFeedback {
  /** What has been said about this demo, by everyone. */
  items: readonly FeedbackItem[];
  /** Keeps feedback on the beat at `index`, about `quote` if text on the
   * beat was selected; false when it could not be. */
  onLeave: (index: number, text: string, quote: string) => Promise<boolean>;
  error: string | null;
}

export interface PlayerShare {
  on: boolean;
  /** Who would see it. */
  audience: 'workspace' | 'session';
  /** Someone else who is presenting now: going live takes over from them. */
  otherPresenter: string | null;
  onToggle: () => void;
  /** The beat on screen, while live: when going live and on every move. */
  onBeat: (index: number) => void;
}

export interface PlayerFollow {
  /** The beat the presenter is on, in this copy of the demo. */
  index: number;
  presenterName: string;
  /** They have stopped; the demo stays where they left it. */
  ended: boolean;
}

const AUDIENCE = {
  workspace:
    'Everyone who has this document open can follow, including people who can only view it',
  session: 'Everyone in this session can follow',
};

/**
 * Presents a demo: the stage filling the window, a caption under it, and
 * nothing of the editor. Arrow keys, Space and Page Up/Down move between
 * beats; Escape leaves.
 */
export function DemoPlayer({
  demoTitle,
  beats,
  marking,
  startIndex,
  diagram,
  onExit,
  share,
  follow,
  feedback,
}: DemoPlayerProps) {
  const [composing, setComposing] = useState(false);
  // A follower who moves by themselves is left where they go until they
  // rejoin: the presenter's next move does not pull them away.
  const [detached, setDetached] = useState(false);
  const following = !!follow && !follow.ended && !detached;
  const playback = useDemoPlayback(beats, startIndex, following ? follow.index : null);
  const { index, beat, codeBefore, planBefore, progress } = playback;
  const [quote, clearQuote] = useQuoteSelection(beat?.key ?? null);
  // What has been said about the beat on screen, by anyone.
  const said = feedback && beat ? feedback.items.filter((i) => i.place.beatKey === beat.key) : [];
  const saidOpen = said.filter((item) => item.status === 'open').length;
  const own = <A extends unknown[]>(move: (...args: A) => void) =>
    follow
      ? (...args: A) => {
          setDetached(true);
          move(...args);
        }
      : move;
  const goTo = own(playback.goTo);
  const next = own(playback.next);
  const prev = own(playback.prev);
  const rootRef = useRef<HTMLDivElement>(null);
  const total = beats.length;

  // Read through a ref so the listener is attached once, not per beat.
  const actions = useRef({ next, prev, goTo, onExit, index, total, share });
  useEffect(() => {
    actions.current = { next, prev, goTo, onExit, index, total, share };
  });

  // While live, the audience is told the beat on screen: on going live, and
  // on every move after.
  const live = share?.on ?? false;
  const beatKey = beat?.key ?? null;
  useEffect(() => {
    if (live && beatKey !== null) actions.current.share?.onBeat(index);
  }, [live, index, beatKey]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const a = actions.current;
      // Typing feedback: the keys are the text's, except Escape, which puts
      // the feedback away rather than leaving the presentation.
      const typing = (event.target as HTMLElement | null)?.closest?.('.demo-player__feedback');
      if (typing) {
        if (event.key === 'Escape') {
          setComposing(false);
          rootRef.current?.focus();
          event.preventDefault();
          event.stopPropagation();
        }
        return;
      }
      switch (event.key) {
        case 'ArrowRight':
        case 'ArrowDown':
        case 'PageDown':
        case ' ':
        case 'Enter':
          a.next();
          break;
        case 'ArrowLeft':
        case 'ArrowUp':
        case 'PageUp':
        case 'Backspace':
          a.prev();
          break;
        case 'Home':
          a.goTo(0);
          break;
        case 'End':
          a.goTo(a.total - 1);
          break;
        case 'Escape':
          // Leaving full screen is the browser's own Escape; the next one
          // leaves the presentation.
          if (document.fullscreenElement) return;
          a.onExit(a.index);
          break;
        default:
          return;
      }
      // The editor has window shortcuts of its own; none apply here.
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Focus the player, so keys go to it and a screen reader announces it.
  useEffect(() => {
    rootRef.current?.focus();
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen?.().catch(() => undefined);
  };

  return (
    <div
      ref={rootRef}
      className="demo-player"
      role="dialog"
      aria-modal="true"
      aria-label={follow ? `Following ${demoTitle}` : `Presenting ${demoTitle}`}
      tabIndex={-1}
    >
      <header className="demo-player__top">
        <span className="demo-player__demo">{demoTitle}</span>
        {beat && !showsOwnTitle(beat) && (
          <span className="demo-player__segment">{beat.segmentTitle}</span>
        )}
        <span className="demo-player__progress">
          {total === 0 ? 'No beats' : `${index + 1} / ${total}`}
        </span>
        {follow && (
          <span className="demo-player__following" aria-live="polite">
            {follow.ended ? (
              `${follow.presenterName} stopped presenting`
            ) : detached ? (
              <>
                Browsing on your own
                <button
                  type="button"
                  className="demo-player__button demo-player__button--accent"
                  onClick={() => setDetached(false)}
                >
                  Rejoin {follow.presenterName} at {follow.index + 1}
                </button>
              </>
            ) : (
              <>
                <span className="demo-player__live-dot" aria-hidden="true" />
                Following {follow.presenterName}
              </>
            )}
          </span>
        )}
        {feedback && beat && (
          <button
            type="button"
            className={`demo-player__button demo-player__feedback-toggle${composing ? ' is-open' : ''}`}
            onClick={() => setComposing((open) => !open)}
            aria-expanded={composing}
            title={
              said.length > 0
                ? `${said.length} on this beat. Read it, or say something yourself.`
                : 'Say something about this beat'
            }
          >
            <MessageSquarePlus size={14} />
            Feedback
            {saidOpen > 0 && <span className="demo-player__feedback-count">{saidOpen}</span>}
          </button>
        )}
        {share && (
          <button
            type="button"
            className={`demo-player__button demo-player__share${share.on ? ' is-live' : ''}`}
            onClick={share.onToggle}
            aria-pressed={share.on}
            title={
              share.on
                ? `${AUDIENCE[share.audience]}. Click to stop.`
                : share.otherPresenter
                  ? `${share.otherPresenter} is presenting now. Going live takes over from them.`
                  : `${AUDIENCE[share.audience]}.`
            }
          >
            {share.on ? (
              <>
                <span className="demo-player__live-dot" aria-hidden="true" />
                Live - stop sharing
              </>
            ) : (
              <>
                <Radio size={14} />
                Go live
              </>
            )}
          </button>
        )}
        <button
          type="button"
          className="demo-player__button"
          onClick={toggleFullscreen}
          title="Full screen"
          aria-label="Full screen"
        >
          <Maximize2 size={14} />
        </button>
        <button type="button" className="demo-player__button" onClick={() => onExit(index)}>
          <X size={14} />
          Exit (Esc)
        </button>
      </header>

      {feedback && beat && composing && (
        <div className="demo-player__feedback">
          {said.length > 0 && (
            <ol className="demo-player__said" aria-label="Feedback on this beat">
              {said.map((item) => (
                <li key={item.id} className={item.status === 'resolved' ? 'is-resolved' : ''}>
                  <strong>{item.author.name}</strong>
                  {item.status === 'resolved' && <em> · resolved</em>}
                  {item.place.quote && (
                    <blockquote className="demo-feedback__quote">{item.place.quote}</blockquote>
                  )}
                  <p>{item.text}</p>
                </li>
              ))}
            </ol>
          )}
          <FeedbackComposer
            // A new beat is a new thing to talk about.
            key={beat.key}
            about={
              beat.segmentTitle === beat.title ? beat.title : `${beat.segmentTitle} › ${beat.title}`
            }
            quote={quote}
            onClearQuote={clearQuote}
            onSend={async (text) => {
              const kept = await feedback.onLeave(index, text, quote);
              if (kept) clearQuote();
              return kept;
            }}
            error={feedback.error}
            autoFocus
          />
        </div>
      )}

      <div className="demo-player__stage-area" {...QUOTABLE}>
        <DemoStage
          beat={beat}
          codeBefore={codeBefore}
          planBefore={planBefore}
          progress={progress}
          diagram={diagram}
          marking={marking}
          playVideos
          emptyMessage="This demo has no segments yet"
        />
      </div>

      <footer className="demo-player__bottom">
        <button
          type="button"
          className="demo-player__nav"
          onClick={prev}
          disabled={index <= 0}
          aria-label="Previous"
        >
          <ChevronLeft size={18} />
        </button>
        <div className="demo-player__caption" aria-live="polite" {...QUOTABLE}>
          {beat && (
            <>
              {!showsOwnTitle(beat) && (
                <div className="demo-player__caption-title">{beat.title}</div>
              )}
              {beat.narration && (
                <div className="demo-player__caption-narration">{beat.narration}</div>
              )}
            </>
          )}
        </div>
        <button
          type="button"
          className="demo-player__nav"
          onClick={next}
          disabled={index >= total - 1}
          aria-label="Next"
        >
          <ChevronRight size={18} />
        </button>
      </footer>
    </div>
  );
}
