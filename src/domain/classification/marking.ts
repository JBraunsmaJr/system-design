/**
 * Classification markings (pure): the text in the banners of a demo's slides,
 * where it comes from, and what to warn about.
 *
 * A marking is a label. It decides nothing about who may see what, and no
 * rule here says which marking something should have: only that one is not
 * lost or lowered without anyone being told.
 */

export const MAX_MARKING_LENGTH = 80;

interface Level {
  /** As it is offered in a menu and written in a banner. */
  text: string;
  /** What else means the same at the start of a marking. */
  also: string[];
  background: string;
  color: string;
}

/** The usual markings with the colors they usually have, lowest first. */
const LEVELS: Level[] = [
  { text: 'UNCLASSIFIED', also: ['U'], background: '#007a33', color: '#ffffff' },
  { text: 'CUI', also: ['CONTROLLED'], background: '#502b85', color: '#ffffff' },
  { text: 'CONFIDENTIAL', also: ['C'], background: '#0033a0', color: '#ffffff' },
  { text: 'SECRET', also: ['S'], background: '#c8102e', color: '#ffffff' },
  { text: 'TOP SECRET', also: ['TS'], background: '#ff8c00', color: '#000000' },
  { text: 'TOP SECRET//SCI', also: ['TS/SCI'], background: '#fce83a', color: '#000000' },
];

export const COMMON_MARKINGS: readonly string[] = LEVELS.map((level) => level.text);

/** A marking as it is kept and shown: on one line, in capitals. Empty when
 * there is none. */
export const normalizeMarking = (text: string): string =>
  text.trim().replace(/\s+/g, ' ').toUpperCase().slice(0, MAX_MARKING_LENGTH).trimEnd();

/** How high a marking is among the usual ones; -1 when it is not one. What
 * follows the level ("CUI//SP-PRVCY") does not change it. */
function rankOf(marking: string): number {
  const [level, ...controls] = marking.split('/').map((part) => part.trim());
  const rank = LEVELS.findIndex(
    ({ text, also }) => level === text || also.includes(level) || level.startsWith(`${text} `),
  );
  const isTopSecret = LEVELS[rank]?.text === 'TOP SECRET';
  // Compartments come with it: "TS/SCI", "TOP SECRET//SI/TK" is one too, but
  // only what says SCI is taken for it.
  return isTopSecret && controls.includes('SCI') ? rank + 1 : rank;
}

/** The colors of a marking's banner: the usual ones, or gray for one of the
 * organization's own. */
export function markingColors(marking: string): { background: string; color: string } {
  const level = LEVELS[rankOf(marking)];
  return level
    ? { background: level.background, color: level.color }
    : { background: '#4a5060', color: '#ffffff' };
}

/** What a workspace marks its demos with, as far as this browser knows. */
export type WorkspaceMarking =
  /** Not in a workspace: there is nothing to inherit. */
  | { status: 'none' }
  /** `isStale`: what was last known, because the store could not be asked. */
  | { status: 'known'; marking: string; isStale?: boolean }
  /** The store has not said, and never did here. */
  | { status: 'unknown' };

export const NO_WORKSPACE_MARKING: WorkspaceMarking = { status: 'none' };

/** Stands in the banners while nobody knows what belongs there. */
export const UNCHECKED_MARKING = 'CLASSIFICATION NOT CHECKED';

interface MarkedDemo {
  id: string;
  title: string;
  /** Absent for the workspace's; empty for none; or the demo's own. */
  classification?: string;
}

/** What a demo is marked with; empty for nothing, null when it follows the
 * workspace and that is not known. */
export function markingOf(
  demo: Pick<MarkedDemo, 'classification'>,
  workspace: WorkspaceMarking,
): string | null {
  if (demo.classification !== undefined) return demo.classification;
  if (workspace.status === 'unknown') return null;
  return workspace.status === 'known' ? workspace.marking : '';
}

/** What the banners of a demo say on screen; empty for no banners. */
export const bannerOf = (
  demo: Pick<MarkedDemo, 'classification'>,
  workspace: WorkspaceMarking,
): string => markingOf(demo, workspace) ?? UNCHECKED_MARKING;

const named = (marking: string) => marking || 'not marked';

/**
 * What to say about a demo's marking before it is shown to anyone. `linked`
 * are the other demos played as part of it.
 */
export function markingWarnings(
  demo: MarkedDemo,
  linked: readonly MarkedDemo[],
  workspace: WorkspaceMarking,
): string[] {
  const warnings: string[] = [];
  const marking = markingOf(demo, workspace);
  if (marking === null) {
    warnings.push(
      "The workspace's classification couldn't be checked: its store can't be reached, or is an older version. The slides say so until you choose a marking for this demo or it can be checked.",
    );
  } else if (demo.classification === undefined) {
    if (workspace.status === 'known' && workspace.isStale) {
      warnings.push(
        `The workspace's classification couldn't be checked just now. This is the last one known: ${marking || 'none'}.`,
      );
    }
  } else if (workspace.status === 'known' && workspace.marking) {
    const [own, theirs] = [rankOf(marking), rankOf(workspace.marking)];
    if (!marking) {
      warnings.push(`This demo has no marking, and the workspace is ${workspace.marking}.`);
    } else if (marking !== workspace.marking && (own === -1 || theirs === -1 || own < theirs)) {
      warnings.push(`This demo is marked ${marking}, and the workspace is ${workspace.marking}.`);
    }
  }
  // Which of two is the higher is not for this to guess: it says they differ.
  for (const other of linked) {
    const theirs = markingOf(other, workspace);
    if (marking === null || theirs === null || theirs === marking) continue;
    warnings.push(
      `“${other.title || 'Untitled demo'}” plays as part of this demo and is ${theirs ? `marked ${theirs}` : 'not marked'}. Its slides are shown as ${named(marking)} here.`,
    );
  }
  return warnings;
}

/** A marking as the start of a file's name: "CUI//SP-PRVCY" is
 * "CUI-SP-PRVCY_". Empty for none. */
export function markingFilePrefix(marking: string): string {
  const safe = marking.replace(/[^A-Z0-9]+/gi, '-').replace(/^-+|-+$/g, '');
  return safe ? `${safe}_` : '';
}
