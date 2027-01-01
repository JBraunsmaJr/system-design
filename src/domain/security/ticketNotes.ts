/**
 * What a security ticket says when it is made: how to fix each thing it is
 * for, and how urgent that is.
 *
 * Only ever in the workspace's own ticket. A document's copy of one has no
 * description (requirements/workspaceItems.ts).
 *
 * Pure: no React, no store.
 */
import {
  type Prioritized,
  workPriorityRank,
  type WorkPriorityLevel,
} from '../requirements/workPriority.ts';
import {
  compareFindings,
  fixedVersions,
  isOpenEnded,
  noFixAdvice,
  packagesByFix,
  SEVERITIES,
  SEVERITY_LABELS,
  type SecurityFinding,
} from './securityTypes.ts';

/** As text, whatever a report has in it that Markdown would act on. */
const plain = (text: string): string =>
  text.replace(/\s+/g, ' ').replace(/[\\`*_[\]<>#|~]/g, '\\$&');
const code = (text: string): string => `\`${text.replace(/[`\s]+/g, ' ').trim()}\``;
const codes = (all: readonly string[]): string => all.map(code).join(', ');

function fixLine(group: readonly SecurityFinding[]): string {
  const [first] = group;
  const names = codes(group.map((finding) => finding.packageName));
  const versions = fixedVersions(first);
  const locations = [...new Set(group.flatMap((finding) => finding.locations ?? []))];
  const shown = locations.slice(0, 3);
  const where =
    locations.length > 0
      ? ` Found in ${codes(shown)}${locations.length > shown.length ? ` and ${locations.length - shown.length} more` : ''}.`
      : '';
  if (versions.length === 0) {
    const installed = first.installed ? ` Installed: ${code(first.installed)}.` : '';
    return `- No fixed version of ${names}. ${noFixAdvice(first)}${installed}${where}`;
  }
  const from = first.installed ? ` from ${code(first.installed)}` : '';
  const to =
    versions.map(code).join(' or ') +
    (versions.length > 1
      ? ', whichever follows your version'
      : isOpenEnded(versions[0])
        ? ' or later'
        : '');
  return `- Upgrade ${names}${from} to ${to}.${where}`;
}

const headingOf = (id: string) => `### ${plain(id)}`;

/** `body` with how to fix `findings` added: a part for each vulnerability,
 * and a line in it for each upgrade. One that has a part already gets only
 * the new lines there, and nothing that is written is changed. */
export function withFixes(body: string, findings: readonly SecurityFinding[]): string {
  const byId = new Map<string, SecurityFinding[]>();
  for (const finding of [...findings].sort(compareFindings)) {
    byId.set(finding.id, [...(byId.get(finding.id) ?? []), finding]);
  }
  let lines = body.trimEnd() === '' ? [] : body.trimEnd().split('\n');
  for (const [id, found] of byId) {
    const fixes = packagesByFix(found).map(fixLine);
    const heading = headingOf(id);
    const at = lines.findIndex((line) => line === heading || line.startsWith(`${heading} (`));
    if (at === -1) {
      const [{ severity, title }] = found;
      lines = [
        ...lines,
        ...(lines.length > 0 ? [''] : []),
        `${heading} (${SEVERITY_LABELS[severity]})`,
        '',
        ...(title ? [plain(title), ''] : []),
        ...fixes,
      ];
      continue;
    }
    const next = lines.findIndex((line, index) => index > at && /^#{1,3} /.test(line));
    let end = next === -1 ? lines.length : next;
    while (lines[end - 1].trim() === '') end -= 1;
    const added = fixes.filter((fix) => !lines.includes(fix));
    // A list after a paragraph is a list of its own only past a blank line.
    const gap = lines[end - 1].startsWith('- ') ? [] : [''];
    if (added.length > 0) lines.splice(end, 0, ...gap, ...added);
  }
  return lines.join('\n');
}

/** The team's level for a severity: the one that came with its name, or the
 * one as far down when the team has made its own. */
function levelFor(
  findings: readonly SecurityFinding[],
  levels: readonly WorkPriorityLevel[],
): WorkPriorityLevel | undefined {
  const worst = Math.min(...findings.map(({ severity }) => SEVERITIES.indexOf(severity)));
  const severity = SEVERITIES[worst];
  if (!severity || severity === 'unknown') return undefined;
  return (
    levels.find((level) => level.id === severity) ?? levels[Math.min(worst, levels.length - 1)]
  );
}

/** The priority a ticket gets for `findings`, or undefined to leave it as it
 * is: one somebody has put higher is never lowered. */
export function priorityFor(
  findings: readonly SecurityFinding[],
  levels: readonly WorkPriorityLevel[],
  ticket: Prioritized = {},
): WorkPriorityLevel | undefined {
  const level = levelFor(findings, levels);
  return level && levels.indexOf(level) < workPriorityRank(ticket, levels) ? level : undefined;
}
