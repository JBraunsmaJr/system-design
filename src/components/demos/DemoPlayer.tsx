import { useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, X } from 'lucide-react';
import type { DemoBeat } from '../../domain/demos/demoBeats';
import { DemoStage } from './stage/DemoStage';
import type { StageDiagram } from './stage/ScenarioStage';
import { useDemoPlayback } from './useDemoPlayback';

export interface DemoPlayerProps {
  demoTitle: string;
  beats: readonly DemoBeat[];
  startIndex: number;
  diagram: StageDiagram;
  onExit: (lastIndex: number) => void;
}

/**
 * Presents a demo: the stage filling the window, a caption under it, and
 * nothing of the editor. Arrow keys, Space and Page Up/Down move between
 * beats; Escape leaves.
 */
export function DemoPlayer({ demoTitle, beats, startIndex, diagram, onExit }: DemoPlayerProps) {
  const { index, beat, codeBefore, progress, goTo, next, prev } = useDemoPlayback(
    beats,
    startIndex,
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const total = beats.length;

  // Read through a ref so the listener is attached once, not per beat.
  const actions = useRef({ next, prev, goTo, onExit, index, total });
  useEffect(() => {
    actions.current = { next, prev, goTo, onExit, index, total };
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const a = actions.current;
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
      aria-label={`Presenting ${demoTitle}`}
      tabIndex={-1}
    >
      <header className="demo-player__top">
        <span className="demo-player__demo">{demoTitle}</span>
        {beat && beat.kind !== 'slide' && (
          <span className="demo-player__segment">{beat.segmentTitle}</span>
        )}
        <span className="demo-player__progress">
          {total === 0 ? 'No beats' : `${index + 1} / ${total}`}
        </span>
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

      <div className="demo-player__stage-area">
        <DemoStage
          beat={beat}
          codeBefore={codeBefore}
          progress={progress}
          diagram={diagram}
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
        <div className="demo-player__caption" aria-live="polite">
          {beat && (
            <>
              {/* A slide shows its own title: the caption does not repeat it. */}
              {beat.kind !== 'slide' && (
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
