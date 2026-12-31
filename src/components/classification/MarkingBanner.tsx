import { markingColors } from '../../domain/classification/marking';

/** One of the two bands a marked slide has: above what it shows and below. */
export function MarkingBanner({ marking, isRepeat }: { marking: string; isRepeat?: boolean }) {
  return (
    <div
      className="demo-stage__marking"
      style={markingColors(marking)}
      role={isRepeat ? undefined : 'note'}
      aria-label={isRepeat ? undefined : `Classification: ${marking}`}
      aria-hidden={isRepeat}
    >
      {marking}
    </div>
  );
}
