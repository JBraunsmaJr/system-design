// The label's size, estimated from its text (monospace, see
// .typed-edge__label) - close enough to keep a handle out from under it
// without measuring the DOM on every render.
const LABEL_CHAR_WIDTH = 7;
const LABEL_PADDING = 22;
/** Space left between the label and the handle beside it. */
const BEND_HANDLE_GAP = 10;
/** A label nudged further than this from its anchor is no longer over the line. */
const LABEL_ON_LINE_DISTANCE = 14;
/** The handle is never put closer than this to either end of the line. */
const BEND_HANDLE_END_MARGIN = 14;

/**
 * How far along an unbent edge (in path length) its one "add a bend" handle
 * goes: the middle, unless the label is sitting there.
 *
 * A label is centered on the line by default, which is also the middle - so
 * the handle used to sit on top of the label's center, and a press or
 * double-click there grabbed the handle instead of the label. It moves just
 * clear of the label, toward the source if there is room and the target
 * otherwise. On a line too short for both it stays in the middle, as before.
 */
export function bendHandleLength(
  totalLength: number,
  labelAnchorT: number,
  labelClearance: number,
): number {
  const middle = totalLength * 0.5;
  if (labelClearance <= 0) return middle;
  const labelAt = totalLength * labelAnchorT;
  if (Math.abs(labelAt - middle) >= labelClearance) return middle;
  const before = labelAt - labelClearance;
  if (before >= BEND_HANDLE_END_MARGIN) return before;
  const after = labelAt + labelClearance;
  if (after <= totalLength - BEND_HANDLE_END_MARGIN) return after;
  return middle;
}

/**
 * How far along the line from the label's anchor the label reaches, or 0
 * when it isn't sitting on the line (no label shown, or pulled well off it).
 */
export function labelClearanceOnLine(
  label: string | undefined,
  offsetX: number,
  offsetY: number,
): number {
  if (!label || Math.hypot(offsetX, offsetY) >= LABEL_ON_LINE_DISTANCE) return 0;
  return (label.length * LABEL_CHAR_WIDTH + LABEL_PADDING) / 2 + BEND_HANDLE_GAP;
}
