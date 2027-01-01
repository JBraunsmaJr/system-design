/**
 * Reads a vulnerability scan: Trivy's JSON report (`trivy image --format
 * json`). Only what is shown is kept; the file itself is not.
 *
 * A scan that found nothing and a file that is not a scan must never be
 * taken for each other, so everything that is not plainly a vulnerability
 * report is refused, and says why.
 *
 * Pure: no React, no store.
 */
import {
  compareFindings,
  findingKey,
  safeUrl,
  SEVERITIES,
  type SecurityFinding,
  type SecurityScan,
  type Severity,
} from './securityTypes.ts';
import { splitArtifact } from './scanMatching.ts';

/** A scan as the file tells it: whose and for what is not in there. */
export interface ParsedScan extends Pick<
  SecurityScan,
  'artifact' | 'tag' | 'digest' | 'scanner' | 'scannedAt' | 'isDateAssumed'
> {
  findings: SecurityFinding[];
  /** Something about it worth knowing before it is imported. */
  warning?: string;
}

export type ScanReading = { ok: true; scan: ParsedScan } | { ok: false; problem: string };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, limit = 300): string =>
  typeof v === 'string' ? v.trim().slice(0, limit) : '';
const texts = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((one): one is string => typeof one === 'string') : [];

/** Results of these kinds are about something other than packages. */
const OTHER_CLASSES = new Set(['config', 'secret', 'license', 'license-file', 'custom']);

const refuse = (problem: string): ScanReading => ({ ok: false, problem });

/** `importedAt` stands in for the scan's date when the file has none. */
export function readTrivyReport(content: string, importedAt: string): ScanReading {
  let raw: unknown;
  try {
    // Written by a redirect in PowerShell, a file starts with a mark.
    raw = JSON.parse(content.replace(/^\uFEFF/, ''));
  } catch {
    return refuse('This is not a JSON file. Run Trivy with --format json.');
  }
  if (!isRecord(raw)) return refuse('This is not a Trivy report.');
  if (Array.isArray(raw.runs)) {
    return refuse('This is a SARIF report. Run Trivy with --format json instead.');
  }
  if (typeof raw.ArtifactName !== 'string') return refuse('This is not a Trivy report.');
  if (raw.SchemaVersion !== 2) {
    return refuse('This report is from a version of Trivy that is not supported.');
  }
  if (raw.Results !== undefined && raw.Results !== null && !Array.isArray(raw.Results)) {
    return refuse('The results in this Trivy report cannot be read.');
  }

  const results = ((raw.Results as unknown[] | null | undefined) ?? []).filter(isRecord);
  const ofPackages = results.filter((result) => !OTHER_CLASSES.has(text(result.Class)));
  if (results.length > 0 && ofPackages.length === 0) {
    return refuse('This report has no vulnerability scan in it. Run Trivy with --scanners vuln.');
  }

  const metadata = isRecord(raw.Metadata) ? raw.Metadata : {};
  const repoTag = texts(metadata.RepoTags)[0];
  const repoDigest = texts(metadata.RepoDigests)[0];
  // An image scanned from a file is named for the file; its tag says what it is.
  const fromFile = /\.(tar|tar\.gz|tgz)$/i.test(raw.ArtifactName);
  const named = splitArtifact(fromFile && repoTag ? repoTag : raw.ArtifactName);
  const tag = named.tag ?? (repoTag ? splitArtifact(repoTag).tag : undefined);
  const digest = named.digest ?? (repoDigest ? splitArtifact(repoDigest).digest : undefined);
  const ran = typeof raw.CreatedAt === 'string' ? Date.parse(raw.CreatedAt) : Number.NaN;

  return {
    ok: true,
    scan: {
      artifact: named.name.slice(0, 500),
      ...(tag ? { tag: tag.slice(0, 200) } : {}),
      ...(digest ? { digest: digest.slice(0, 200) } : {}),
      scanner: 'Trivy',
      ...(Number.isNaN(ran)
        ? { scannedAt: importedAt, isDateAssumed: true as const }
        : { scannedAt: new Date(ran).toISOString() }),
      findings: findingsIn(ofPackages),
      ...(ofPackages.length === 0
        ? { warning: 'Trivy recognized no packages here, so there was nothing for it to check.' }
        : {}),
    },
  };
}

/** One of each vulnerability and package, however many places it was found. */
function findingsIn(results: readonly Record<string, unknown>[]): SecurityFinding[] {
  const found = new Map<
    string,
    { finding: SecurityFinding; installed: Set<string>; fixed: Set<string> }
  >();
  for (const result of results) {
    for (const entry of Array.isArray(result.Vulnerabilities) ? result.Vulnerabilities : []) {
      if (!isRecord(entry)) continue;
      const id = text(entry.VulnerabilityID, 100);
      const packageName = text(entry.PkgName);
      if (!id || !packageName) continue;
      const said = text(entry.Severity).toLowerCase() as Severity;
      const severity = SEVERITIES.includes(said) ? said : 'unknown';
      const finding: SecurityFinding = {
        id,
        packageName,
        installed: '',
        fixed: '',
        severity,
        title: text(entry.Title) || text(entry.Description, 160),
        url: safeUrl(entry.PrimaryURL),
      };
      const key = findingKey(finding);
      let held = found.get(key);
      if (!held) found.set(key, (held = { finding, installed: new Set(), fixed: new Set() }));
      else if (SEVERITIES.indexOf(severity) < SEVERITIES.indexOf(held.finding.severity)) {
        held.finding.severity = severity;
      }
      const installed = text(entry.InstalledVersion);
      const fixed = text(entry.FixedVersion);
      if (installed) held.installed.add(installed);
      if (fixed) held.fixed.add(fixed);
    }
  }
  return [...found.values()]
    .map(({ finding, installed, fixed }) => ({
      ...finding,
      installed: [...installed].join(', '),
      fixed: [...fixed].join(', '),
    }))
    .sort(compareFindings);
}
