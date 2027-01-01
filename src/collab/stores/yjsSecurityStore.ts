/**
 * A workspace's security record: its services, their scans and what was
 * decided (domain/security/securityTypes.ts).
 *
 * Five maps, and beside them what each scan found:
 *
 *  - `securityServices`: service id -> the service, as one JSON value.
 *  - `securityAliases`: what a service is called in scans -> its id. A map
 *    the other way round could give two services the same name when two
 *    people import at once; this one cannot.
 *  - `securityScans`: scan id -> what was scanned and when.
 *  - `securityDecisions`: decision id -> the decision. Only ever added to,
 *    so what stood on an earlier day can still be told.
 *  - `securityExclusions`: a release and a service it need not cover.
 *
 * Findings are kept apart (ScanFindingsLog), one compressed piece for each
 * scan, and read when first asked for. They are nearly all there is to store,
 * and the store takes a log's snapshot only up to a size that a few hundred
 * large scans would pass. They are written before the scan is, never changed,
 * and left where they are when a scan is taken back, so that can be undone.
 */
import * as Y from 'yjs';
import {
  type ComponentLink,
  compareFindings,
  type DecisionDraft,
  decisionProblem,
  EMPTY_SECURITY_DOCUMENT,
  exclusionKey,
  findingsFromStore,
  findingsToStore,
  parseDecision,
  parseScan,
  parseService,
  type SecurityDecision,
  type SecurityDocument,
  type SecurityFinding,
  type SecurityScan,
  type TrackedService,
} from '../../domain/security/securityTypes.ts';
import { aliasOf } from '../../domain/security/scanMatching.ts';
import { compareScans } from '../../domain/security/releaseSecurity.ts';

export const SECURITY_MAPS = [
  'securityServices',
  'securityAliases',
  'securityScans',
  'securityDecisions',
  'securityExclusions',
] as const;

/** Where what each scan found is kept, packed. */
export interface ScanFindingsLog {
  read(scanId: string): Promise<Uint8Array>;
  /** Once for each scan. */
  write(scanId: string, packed: Uint8Array): Promise<void>;
}

export interface SecurityStore {
  getSnapshot(): SecurityDocument;
  subscribe(listener: () => void): () => void;
  /** Returns its id. */
  addService(name: string, at?: string): string;
  renameService(serviceId: string, name: string): void;
  setArchived(serviceId: string, archived: boolean, at?: string): void;
  setComponents(serviceId: string, components: readonly ComponentLink[]): void;
  /** Removes a service nothing was ever scanned for; any other is archived. */
  deleteService(serviceId: string): void;
  /** False when the name says nothing, or is another service's. */
  addAlias(serviceId: string, artifact: string): boolean;
  removeAlias(alias: string): void;
  /** Keeps what a scan found and returns the scan's new id, for importScans.
   * Not a change to the record by itself. */
  saveFindings(findings: readonly SecurityFinding[]): Promise<string>;
  /** Adds scans whose findings are saved, and remembers what each service was
   * called in them. */
  importScans(scans: readonly SecurityScan[]): void;
  /** Takes back a scan that should not have been imported. */
  deleteScan(scanId: string): void;
  /** Records the same decision about findings of a service. */
  decide(
    serviceId: string,
    findings: readonly string[],
    draft: DecisionDraft,
    by?: string,
    at?: string,
  ): void;
  /** Says whether a release is to cover a service. */
  setExpected(releaseId: string, serviceId: string, expected: boolean): void;
  destroy(): void;
}

const newId = (prefix: string): string =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Well within what the store takes in one piece (MAX_BLOB_BYTES). */
const MAX_PACKED_BYTES = 6 * 1024 * 1024;

// fflate is loaded once a scan is read or kept: most people open the editor
// without ever looking at one.
export async function packFindings(findings: readonly SecurityFinding[]): Promise<Uint8Array> {
  const { deflateSync, strToU8 } = await import('fflate');
  const pack = (limit?: number) =>
    deflateSync(strToU8(JSON.stringify(findingsToStore(findings, limit))), { level: 9 });
  const whole = pack();
  // A scan is worth having without the end of its longest descriptions.
  return whole.length > MAX_PACKED_BYTES ? pack(500) : whole;
}

/** Throws for what was not packed by packFindings: that is never a scan that
 * found nothing. */
export async function unpackFindings(packed: Uint8Array): Promise<SecurityFinding[]> {
  const { inflateSync, strFromU8 } = await import('fflate');
  return findingsFromStore(JSON.parse(strFromU8(inflateSync(packed))));
}

export function createYjsSecurityStore(
  doc: Y.Doc,
  log: ScanFindingsLog,
  retryMs = 5000,
): SecurityStore {
  // Concrete types, never bare doc.get() - see undoManager.ts on placeholders.
  const services = doc.getMap<unknown>('securityServices');
  const aliases = doc.getMap<unknown>('securityAliases');
  const scans = doc.getMap<unknown>('securityScans');
  const decisions = doc.getMap<unknown>('securityDecisions');
  const exclusions = doc.getMap<unknown>('securityExclusions');
  const all: readonly unknown[] = [services, aliases, scans, decisions, exclusions];

  const listeners = new Set<() => void>();
  let cached: SecurityDocument | null = null;
  let destroyed = false;
  const tell = () => {
    cached = null;
    for (const listener of listeners) listener();
  };
  /** Read as asked for, once: a scan's findings never change. */
  const loaded = new Map<string, readonly SecurityFinding[]>();
  const loading = new Set<string>();
  const retries = new Set<ReturnType<typeof setTimeout>>();

  const onTransaction = (transaction: Y.Transaction) => {
    const changed = transaction.changed as Map<unknown, unknown>;
    if (all.some((map) => changed.has(map))) tell();
  };
  doc.on('afterTransaction', onTransaction);

  const parsed = <T>(map: Y.Map<unknown>, parse: (raw: unknown) => T | null): T[] =>
    [...map.values()].map(parse).filter((one): one is T => one !== null);

  const load = async (scanId: string) => {
    try {
      const findings = await unpackFindings(await log.read(scanId));
      if (destroyed) return;
      loaded.set(scanId, findings);
      loading.delete(scanId);
      tell();
    } catch {
      if (destroyed) return;
      const retry = setTimeout(() => {
        retries.delete(retry);
        void load(scanId);
      }, retryMs);
      retries.add(retry);
    }
  };
  const findingsOf = (scanId: string): readonly SecurityFinding[] | null => {
    const findings = loaded.get(scanId);
    if (findings) return findings;
    if (!destroyed && !loading.has(scanId)) {
      loading.add(scanId);
      void load(scanId);
    }
    return null;
  };

  const read = (): SecurityDocument => {
    if ([services, scans, decisions].every((map) => map.size === 0)) {
      return EMPTY_SECURITY_DOCUMENT;
    }
    return {
      services: parsed(services, parseService).sort((a, b) => a.name.localeCompare(b.name)),
      aliases: new Map(
        [...aliases.entries()].filter((entry): entry is [string, string] =>
          services.has(entry[1] as string),
        ),
      ),
      scans: parsed(scans, parseScan).sort(compareScans),
      decisions: parsed(decisions, parseDecision),
      exclusions: new Set(exclusions.keys()),
      findingsOf,
    };
  };

  const patchService = (serviceId: string, patch: Partial<TrackedService>) => {
    const service = parseService(services.get(serviceId));
    if (!service) return;
    const next = { ...service, ...patch };
    if (next.archivedAt === undefined) delete next.archivedAt;
    doc.transact(() => services.set(serviceId, next));
  };

  const addAlias = (serviceId: string, artifact: string): boolean => {
    const alias = aliasOf(artifact);
    const holder = aliases.get(alias);
    if (!alias || !services.has(serviceId)) return false;
    if (holder === serviceId) return true;
    if (typeof holder === 'string' && services.has(holder)) return false;
    doc.transact(() => aliases.set(alias, serviceId));
    return true;
  };

  return {
    getSnapshot: () => (cached ??= read()),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    addService(name, at = new Date().toISOString()) {
      const id = newId('service');
      const service: TrackedService = {
        id,
        name: name.trim() || 'Untitled service',
        createdAt: at,
        components: [],
      };
      doc.transact(() => services.set(id, service));
      return id;
    },
    renameService(serviceId, name) {
      if (name.trim()) patchService(serviceId, { name: name.trim() });
    },
    setArchived(serviceId, archived, at = new Date().toISOString()) {
      patchService(serviceId, { archivedAt: archived ? at : undefined });
    },
    setComponents(serviceId, components) {
      patchService(serviceId, { components: [...components] });
    },
    deleteService(serviceId) {
      if (parsed(scans, parseScan).some((scan) => scan.serviceId === serviceId)) return;
      doc.transact(() => {
        services.delete(serviceId);
        for (const [alias, holder] of [...aliases.entries()]) {
          if (holder === serviceId) aliases.delete(alias);
        }
      });
    },
    addAlias,
    removeAlias(alias) {
      if (aliases.has(alias)) doc.transact(() => aliases.delete(alias));
    },
    async saveFindings(findings) {
      const id = newId('scan');
      await log.write(id, await packFindings(findings));
      loaded.set(id, [...findings].sort(compareFindings));
      return id;
    },
    importScans(added) {
      if (added.length === 0) return;
      doc.transact(() => {
        for (const scan of added) {
          scans.set(scan.id, scan);
          addAlias(scan.serviceId, scan.artifact);
        }
      });
    },
    deleteScan(scanId) {
      if (scans.has(scanId)) doc.transact(() => scans.delete(scanId));
    },
    decide(serviceId, keys, draft, by, at = new Date().toISOString()) {
      if (keys.length === 0 || decisionProblem(draft)) return;
      const reason = draft.reason?.trim();
      // After any before it, whatever this computer's clock says.
      const latest = new Map<string, number>();
      for (const one of parsed(decisions, parseDecision)) {
        if (one.serviceId !== serviceId) continue;
        latest.set(one.finding, Math.max(latest.get(one.finding) ?? 0, Date.parse(one.at)));
      }
      doc.transact(() => {
        for (const finding of keys) {
          const decision: SecurityDecision = {
            id: newId('decision'),
            serviceId,
            finding,
            status: draft.status,
            ...(reason ? { reason } : {}),
            ...(draft.ownerId ? { ownerId: draft.ownerId } : {}),
            ...(draft.reviewOn ? { reviewOn: draft.reviewOn } : {}),
            at: new Date(Math.max(Date.parse(at), (latest.get(finding) ?? 0) + 1)).toISOString(),
            ...(by ? { by } : {}),
          };
          decisions.set(decision.id, decision);
        }
      });
    },
    setExpected(releaseId, serviceId, expected) {
      const key = exclusionKey(releaseId, serviceId);
      if (expected !== exclusions.has(key)) return;
      doc.transact(() => {
        if (expected) exclusions.delete(key);
        else exclusions.set(key, true);
      });
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      doc.off('afterTransaction', onTransaction);
      listeners.clear();
      for (const retry of retries) clearTimeout(retry);
      loaded.clear();
    },
  };
}
