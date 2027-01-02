/**
 * What a workspace records about the security of the services it plans: the
 * services, the vulnerability scans imported for them, what each scan found,
 * and what people decided about it.
 *
 * Scans say what was found and decisions say what was concluded, apart from
 * each other, so a new scan never overwrites a decision.
 *
 * Kept only by a workspace's store (collab/trusted/workspaceSecurity.ts):
 * none of it is ever written into a document.
 *
 * Pure: no React, no store.
 */

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'unknown';

/** Most severe first. */
export const SEVERITIES: readonly Severity[] = ['critical', 'high', 'medium', 'low', 'unknown'];

export const SEVERITY_LABELS: Record<Severity, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  unknown: 'Unknown',
};

/** The ones shown before anything is asked for. */
export const isSevere = (severity: Severity): boolean =>
  severity === 'critical' || severity === 'high';

/** A diagram component that stands for a service, in one of the workspace's
 * documents. Its names are as they were when it was linked. */
export interface ComponentLink {
  docId: string;
  nodeId: string;
  label: string;
  documentTitle: string;
}

/** Something that is scanned and shipped: what a scan, a finding and a
 * security ticket are all about. */
export interface TrackedService {
  id: string;
  name: string;
  /** ISO instant. A release that shipped before it is not missing its scan. */
  createdAt: string;
  /** ISO instant it was retired; it keeps its history. */
  archivedAt?: string;
  components: ComponentLink[];
}

/** One scan of one service for one release. Never changed once imported. */
export interface SecurityScan {
  id: string;
  serviceId: string;
  releaseId: string;
  /** What was scanned, without its tag or digest: "ghcr.io/acme/orders". */
  artifact: string;
  tag?: string;
  digest?: string;
  scanner: string;
  /** ISO instant the scanner ran. */
  scannedAt: string;
  /** The file did not say when it ran: `scannedAt` is when it was imported. */
  isDateAssumed?: true;
  importedAt: string;
  /** The team member who imported it, when known. */
  importedBy?: string;
}

/** What is known of a vulnerability wherever it is found, as the scanner's
 * report tells it: nothing is looked up, so it reads the same with no
 * internet to look it up on. */
export interface VulnerabilityDetails {
  /** Plain text, or Markdown from databases that write in it. */
  description: string;
  /** What is stored is only its beginning. */
  isShortened?: true;
  cvss?: { score: number; vector: string; source: string };
  /** "CWE-79" */
  weaknesses: string[];
  /** ISO instant. */
  publishedAt?: string;
  /** http or https. */
  references: string[];
}

export interface SecurityFinding {
  /** "CVE-2026-1234", or another database's id: "GHSA-...". */
  id: string;
  packageName: string;
  /** Every version of it that was found, comma separated. */
  installed: string;
  /** Empty when there is no fix yet. */
  fixed: string;
  severity: Severity;
  title: string;
  /** http or https, or empty. */
  url: string;
  /** Where the package's maker stands on a fix, in Trivy's words. */
  fixStatus?: string;
  /** The image, lock files or paths it was found in. */
  locations?: string[];
  details?: VulnerabilityDetails;
}

const NO_FIX: Record<string, { label: string; advice: string }> = {
  will_not_fix: {
    label: "Won't be fixed",
    advice: 'Its maintainers have said they will not fix it in this version.',
  },
  end_of_life: {
    label: 'End of life',
    advice: 'This version is no longer supported, so no fix is coming. Move to a supported one.',
  },
  fix_deferred: {
    label: 'Fix deferred',
    advice: 'Its maintainers have put off fixing it. There is no fixed version yet.',
  },
  under_investigation: {
    label: 'No fix yet',
    advice: 'Its maintainers are still looking into it. There is no fixed version yet.',
  },
};

/** In place of a fixed version, when there is none. */
export const noFixLabel = (finding: SecurityFinding): string =>
  NO_FIX[finding.fixStatus ?? '']?.label ?? 'No fix yet';

/** The same, in a sentence. */
export const noFixAdvice = (finding: SecurityFinding): string =>
  NO_FIX[finding.fixStatus ?? '']?.advice ?? 'There was none when this was scanned.';

/** The versions that fix it: several are one for each line of versions. */
export const fixedVersions = ({ fixed }: Pick<SecurityFinding, 'fixed'>): string[] =>
  fixed
    .split(',')
    .map((version) => version.trim())
    .filter(Boolean);

/** What to upgrade the package to, or why there is nothing to. */
export const upgradeTo = (finding: SecurityFinding): string =>
  fixedVersions(finding).join(' or ') || noFixLabel(finding);

/** What to upgrade to for all of `findings`: by package only where they differ,
 * as a list of versions would not say which is whose. */
export function upgradesOf(findings: readonly SecurityFinding[]): string[] {
  const all = new Set(findings.map(upgradeTo));
  if (all.size <= 1) return [...all];
  return [
    ...new Set(
      findings.map((one) =>
        fixedVersions(one).length > 0
          ? `${one.packageName} ${upgradeTo(one)}`
          : `${one.packageName} (${noFixLabel(one).toLowerCase()})`,
      ),
    ),
  ];
}

/** Whether later versions than this one will do: not where it is a range. */
export const isOpenEnded = (version: string): boolean => /^v?\d/i.test(version);

/** Findings of one vulnerability, with the packages that are fixed alike
 * together: libraries built from one source often are. */
export function packagesByFix(findings: readonly SecurityFinding[]): SecurityFinding[][] {
  const groups = new Map<string, SecurityFinding[]>();
  for (const finding of findings) {
    const key = [finding.installed, finding.fixed, finding.fixStatus].join('|');
    groups.set(key, [...(groups.get(key) ?? []), finding]);
  }
  return [...groups.values()];
}

const NEEDED = { N: 'None', L: 'Some', H: 'Admin' };
/** What is worth telling of a CVSS vector: its metrics, and what each of
 * their values means. */
const EXPOSURE: { metric: string; label: string; values: Record<string, string> }[] = [
  {
    metric: 'AV',
    label: 'Attacked from',
    values: { N: 'Network', A: 'Nearby', L: 'Local', P: 'Physical' },
  },
  { metric: 'PR', label: 'Access needed', values: NEEDED },
  {
    metric: 'UI',
    label: 'User action needed',
    // From version 4 on, some of it is only passive.
    values: { N: 'None', R: 'Yes', P: 'Passive', A: 'Yes' },
  },
];

/** What an attacker needs, as a CVSS vector ("CVSS:3.1/AV:N/PR:N/UI:R") has
 * it. Nothing for what it does not say. */
export function exposureOf(vector: string): { label: string; value: string }[] {
  const given = new Map(vector.split('/').map((part) => part.split(':') as [string, string]));
  return EXPOSURE.flatMap(({ metric, label, values }) => {
    const value = values[given.get(metric) ?? ''];
    return value ? [{ label, value }] : [];
  });
}

/** What makes two findings the same one from scan to scan, within a service. */
export const findingKey = (finding: Pick<SecurityFinding, 'id' | 'packageName'>): string =>
  `${finding.id}|${finding.packageName}`;

export const packageOfKey = (key: string): string => key.slice(key.indexOf('|') + 1);
export const idOfKey = (key: string): string => key.slice(0, key.indexOf('|'));

export type DecisionStatus =
  /** Nobody has decided, or a decision was taken back. */
  'open' | 'fix-planned' | 'not-affected' | 'risk-accepted' | 'deferred';

export const DECISION_LABELS: Record<DecisionStatus, string> = {
  open: 'Open',
  'fix-planned': 'Fix planned',
  'not-affected': 'Not affected',
  'risk-accepted': 'Risk accepted',
  deferred: 'Deferred',
};

export const DECISION_STATUSES = Object.keys(DECISION_LABELS) as DecisionStatus[];

/** What is said with a decision. */
export interface DecisionDraft {
  status: DecisionStatus;
  reason?: string;
  /** A team member. */
  ownerId?: string;
  /** YYYY-MM-DD. */
  reviewOn?: string;
}

/**
 * One decision about a finding in a service. They are added and never
 * changed: the latest is what stands, and the ones before it are how a
 * release that has shipped still shows what stood then.
 */
export interface SecurityDecision extends DecisionDraft {
  id: string;
  serviceId: string;
  /** findingKey */
  finding: string;
  /** ISO instant. */
  at: string;
  /** The team member who decided, when known. */
  by?: string;
}

export const needsReason = (status: DecisionStatus): boolean =>
  status === 'not-affected' || status === 'risk-accepted';
export const needsReview = (status: DecisionStatus): boolean =>
  status === 'risk-accepted' || status === 'deferred';

/** What a decision still lacks, in words; null when it can be recorded. */
export function decisionProblem(draft: DecisionDraft): string | null {
  const label = DECISION_LABELS[draft.status];
  if (needsReason(draft.status) && !draft.reason?.trim()) return `${label} needs a reason.`;
  if (needsReview(draft.status) && !draft.ownerId) return `${label} needs an owner.`;
  if (needsReview(draft.status) && !isDay(draft.reviewOn)) return `${label} needs a review date.`;
  return null;
}

export interface SecurityDocument {
  /** By name. */
  services: readonly TrackedService[];
  /** Scan alias (scanMatching.ts) -> the one service it is. */
  aliases: ReadonlyMap<string, string>;
  /** Newest first. */
  scans: readonly SecurityScan[];
  decisions: readonly SecurityDecision[];
  /** `exclusionKey`s: services a release is not expected to cover. */
  exclusions: ReadonlySet<string>;
  /** What a scan found, most severe first. Null until it has arrived, which
   * asking for it brings about: never to be taken for nothing found. */
  findingsOf(scanId: string): readonly SecurityFinding[] | null;
}

export const exclusionKey = (releaseId: string, serviceId: string): string =>
  `${releaseId}|${serviceId}`;

export const EMPTY_SECURITY_DOCUMENT: SecurityDocument = {
  services: [],
  aliases: new Map(),
  scans: [],
  decisions: [],
  exclusions: new Set(),
  findingsOf: () => null,
};

export const compareFindings = (a: SecurityFinding, b: SecurityFinding): number =>
  SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
  a.packageName.localeCompare(b.packageName) ||
  b.id.localeCompare(a.id, 'en', { numeric: true });

// --- Reading what was stored, which another build may have written ------------

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const isInstant = (v: unknown): v is string =>
  typeof v === 'string' && !Number.isNaN(Date.parse(v));
const isDay = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

/** A link that is safe to follow: what a file says is not trusted. */
export const safeUrl = (raw: unknown): string =>
  typeof raw === 'string' && /^https?:\/\/[^\s]+$/i.test(raw) && raw.length <= 2000 ? raw : '';

export function parseService(raw: unknown): TrackedService | null {
  if (!isRecord(raw) || !text(raw.id) || !text(raw.name) || !isInstant(raw.createdAt)) return null;
  return {
    id: text(raw.id),
    name: text(raw.name),
    createdAt: raw.createdAt,
    ...(isInstant(raw.archivedAt) ? { archivedAt: raw.archivedAt } : {}),
    components: (Array.isArray(raw.components) ? raw.components : []).flatMap((link) =>
      isRecord(link) && text(link.docId) && text(link.nodeId)
        ? [
            {
              docId: text(link.docId),
              nodeId: text(link.nodeId),
              label: text(link.label),
              documentTitle: text(link.documentTitle),
            },
          ]
        : [],
    ),
  };
}

export function parseScan(raw: unknown): SecurityScan | null {
  if (
    !isRecord(raw) ||
    !text(raw.id) ||
    !text(raw.serviceId) ||
    !text(raw.releaseId) ||
    !isInstant(raw.scannedAt) ||
    !isInstant(raw.importedAt)
  ) {
    return null;
  }
  return {
    id: text(raw.id),
    serviceId: text(raw.serviceId),
    releaseId: text(raw.releaseId),
    artifact: text(raw.artifact),
    ...(text(raw.tag) ? { tag: text(raw.tag) } : {}),
    ...(text(raw.digest) ? { digest: text(raw.digest) } : {}),
    scanner: text(raw.scanner),
    scannedAt: raw.scannedAt,
    ...(raw.isDateAssumed === true ? { isDateAssumed: true as const } : {}),
    importedAt: raw.importedAt,
    ...(text(raw.importedBy) ? { importedBy: text(raw.importedBy) } : {}),
  };
}

export function parseDecision(raw: unknown): SecurityDecision | null {
  if (
    !isRecord(raw) ||
    !text(raw.id) ||
    !text(raw.serviceId) ||
    !text(raw.finding) ||
    !isInstant(raw.at) ||
    !DECISION_STATUSES.includes(raw.status as DecisionStatus)
  ) {
    return null;
  }
  return {
    id: text(raw.id),
    serviceId: text(raw.serviceId),
    finding: text(raw.finding),
    status: raw.status as DecisionStatus,
    at: raw.at,
    ...(text(raw.reason) ? { reason: text(raw.reason) } : {}),
    ...(text(raw.ownerId) ? { ownerId: text(raw.ownerId) } : {}),
    ...(isDay(raw.reviewOn) ? { reviewOn: raw.reviewOn } : {}),
    ...(text(raw.by) ? { by: text(raw.by) } : {}),
  };
}

/** Findings as they are stored: a row each, since a scan has hundreds and
 * the field names would be most of it. */
export type FindingRow = [
  ...[string, string, string, string, string, string, string],
  fixStatus: string,
  locations: string[],
];

/** What a scan found, as it is stored: one vulnerability is often in many
 * packages, so what is known of it is kept once. */
export interface StoredFindings {
  rows: FindingRow[];
  details: Record<string, VulnerabilityDetails>;
}

export const findingToRow = (f: SecurityFinding): FindingRow => [
  f.id,
  f.packageName,
  f.installed,
  f.fixed,
  f.severity,
  f.title,
  f.url,
  f.fixStatus ?? '',
  f.locations ?? [],
];

/** Each description is kept up to `limit` characters. */
export function findingsToStore(
  findings: readonly SecurityFinding[],
  limit = Number.POSITIVE_INFINITY,
): StoredFindings {
  const details = new Map<string, VulnerabilityDetails>();
  for (const { id, details: known } of findings) {
    if (!known || details.has(id)) continue;
    details.set(
      id,
      known.description.length > limit
        ? { ...known, description: known.description.slice(0, limit), isShortened: true }
        : known,
    );
  }
  return {
    rows: [...findings].sort(compareFindings).map(findingToRow),
    details: Object.fromEntries(details),
  };
}

const texts = (v: unknown): string[] => (Array.isArray(v) ? v.map(text).filter(Boolean) : []);

function parseDetails(raw: unknown): VulnerabilityDetails | undefined {
  if (!isRecord(raw)) return undefined;
  const { cvss } = raw;
  return {
    description: text(raw.description),
    ...(raw.isShortened === true ? { isShortened: true as const } : {}),
    ...(isRecord(cvss) && typeof cvss.score === 'number'
      ? { cvss: { score: cvss.score, vector: text(cvss.vector), source: text(cvss.source) } }
      : {}),
    weaknesses: texts(raw.weaknesses),
    ...(isInstant(raw.publishedAt) ? { publishedAt: raw.publishedAt } : {}),
    references: texts(raw.references).filter((url) => safeUrl(url)),
  };
}

export function findingsFromStore(raw: unknown): SecurityFinding[] {
  // Scans were first kept as their rows alone.
  const rows = isRecord(raw) ? raw.rows : raw;
  if (!Array.isArray(rows)) return [];
  const details = new Map(
    Object.entries(isRecord(raw) && isRecord(raw.details) ? raw.details : {}).map(
      ([id, known]) => [id, parseDetails(known)] as const,
    ),
  );
  return rows
    .flatMap((row): SecurityFinding[] => {
      if (!Array.isArray(row) || !text(row[0])) return [];
      const severity = row[4] as Severity;
      const known = details.get(text(row[0]));
      const locations = texts(row[8]);
      return [
        {
          id: text(row[0]),
          packageName: text(row[1]),
          installed: text(row[2]),
          fixed: text(row[3]),
          severity: SEVERITIES.includes(severity) ? severity : 'unknown',
          title: text(row[5]),
          url: safeUrl(row[6]),
          ...(text(row[7]) ? { fixStatus: text(row[7]) } : {}),
          ...(locations.length > 0 ? { locations } : {}),
          ...(known ? { details: known } : {}),
        },
      ];
    })
    .sort(compareFindings);
}
