import { useMemo, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { Button } from '../../common/components/button/Button';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import { finishedStatus } from '../../domain/requirements/workflow';
import type { Milestone } from '../../domain/timeline/milestones';
import { isShipped, releaseLabel, releasesOf } from '../../domain/timeline/releases';
import { matchService, suggestServiceName } from '../../domain/security/scanMatching';
import { noFindings } from '../../domain/security/releaseSecurity';
import { settledTickets } from '../../domain/security/securityTickets';
import type { SecurityDocument, SecurityScan } from '../../domain/security/securityTypes';
import { type ParsedScan, readTrivyReport } from '../../domain/security/trivyImport';
import { FilePicker } from '../images/FilePicker';
import { MenuPicker } from '../requirements/MenuPicker';
import { useWorkflow } from '../requirements/workflowContext';
import { useMyTeamMemberId } from '../team/myTeamMember';
import { formatWhen } from '../workspace/useTrustedWorkspaces';
import { SecurityDialog } from './SecurityDialog';
import type { ShownSecurity } from './securityContext';
import { SecurityPill, SeverityCounts } from './SeverityCounts';

const NEW_SERVICE = '__new';

interface ReadFile {
  key: string;
  fileName: string;
  scan?: ParsedScan;
  problem?: string;
  /** A service's id, NEW_SERVICE, or empty until it is chosen. */
  serviceId: string;
  newName: string;
  /** What the person said about importing it; otherwise it is, unless it has
   * been already. */
  include?: boolean;
}

const countsOf = (scan: ParsedScan) => {
  const counts = noFindings();
  for (const finding of scan.findings) counts[finding.severity] += 1;
  return counts;
};

/**
 * Imports scans for a release: any number of files at once, each matched to
 * the service it is of. What a service was called is remembered, so the next
 * release's scans are matched without asking. Tickets they leave nothing to
 * fix for are closed, unless the person says not to.
 */
export function ImportScansDialog({
  shown,
  doc,
  markers,
  releaseId: givenReleaseId,
  onClose,
}: {
  shown: ShownSecurity;
  /** The workspace's work, with the tickets made for what was found. */
  doc: RequirementsDocument;
  markers: readonly Milestone[];
  /** Left out, it is asked for. */
  releaseId?: string;
  onClose: () => void;
}) {
  const { store, security, requirements } = shown;
  const workflow = useWorkflow();
  const [closesTickets, setClosesTickets] = useState(true);
  const myMemberId = useMyTeamMemberId();
  // One that has shipped too: what is in it can turn out to be vulnerable at
  // any time. Those to come first, then the latest shipped.
  const all = releasesOf(markers);
  const releases = [
    ...all.filter((one) => !isShipped(one)),
    ...all.filter((one) => isShipped(one)).reverse(),
  ];
  const [pickedReleaseId, setPickedReleaseId] = useState(
    releases.length === 1 ? releases[0].id : '',
  );
  const releaseId = givenReleaseId ?? pickedReleaseId;
  const release = releases.find((one) => one.id === releaseId);
  const [files, setFiles] = useState<ReadFile[]>([]);
  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState('');
  const nextKey = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const add = async (picked: File[]) => {
    const now = new Date().toISOString();
    const read = await Promise.all(
      picked.map(async (file): Promise<ReadFile> => {
        const key = `file-${nextKey.current++}`;
        const blank = { key, fileName: file.name, serviceId: '', newName: '' };
        let content: string;
        try {
          content = await file.text();
        } catch {
          return { ...blank, problem: 'This file could not be read.' };
        }
        const reading = readTrivyReport(content, now);
        if (!reading.ok) return { ...blank, problem: reading.problem };
        const { scan } = reading;
        const suggested = suggestServiceName(scan.artifact);
        const matched =
          matchService(security.aliases, scan.artifact) ??
          security.services.find(
            (service) => service.name.toLowerCase() === suggested.toLowerCase(),
          )?.id;
        return {
          ...blank,
          scan,
          serviceId: matched ?? (suggested ? NEW_SERVICE : ''),
          newName: suggested,
        };
      }),
    );
    setFiles((before) => [...before, ...read]);
  };

  const patch = (key: string, change: Partial<ReadFile>) =>
    setFiles((before) => before.map((file) => (file.key === key ? { ...file, ...change } : file)));

  /** The service a file is of, as something two files can be compared by. */
  const serviceOf = (file: ReadFile) =>
    file.serviceId === NEW_SERVICE ? `new:${file.newName.trim().toLowerCase()}` : file.serviceId;
  const isSameScan = (
    a: Pick<SecurityScan, 'artifact' | 'digest' | 'scannedAt'>,
    b: Pick<SecurityScan, 'artifact' | 'digest' | 'scannedAt'>,
  ) => a.scannedAt === b.scannedAt && a.artifact === b.artifact && a.digest === b.digest;
  const isRepeat = (file: ReadFile, index: number): boolean =>
    !!file.scan &&
    (security.scans.some(
      (scan) =>
        scan.releaseId === releaseId &&
        scan.serviceId === file.serviceId &&
        isSameScan(scan, file.scan!),
    ) ||
      files
        .slice(0, index)
        .some(
          (other) =>
            other.scan &&
            serviceOf(other) === serviceOf(file) &&
            isSameScan(other.scan, file.scan!),
        ));
  const isIncluded = (file: ReadFile, index: number) =>
    !!file.scan && (file.include ?? !isRepeat(file, index));
  const chosen = files.filter(isIncluded);
  const isUnnamed = (file: ReadFile) =>
    file.serviceId === '' || (file.serviceId === NEW_SERVICE && !file.newName.trim());
  const canImport = !!release && chosen.length > 0 && !chosen.some(isUnnamed);

  /** Open tickets of these services with nothing left to fix once the scans
   * are in. One in which Trivy recognized nothing says nothing is fixed. */
  const settled = useMemo(() => {
    const added = files
      .filter(isIncluded)
      .flatMap(({ key, scan, serviceId }) =>
        scan && serviceId && serviceId !== NEW_SERVICE ? [{ key, scan, serviceId }] : [],
      );
    if (!releaseId || added.length === 0) return [];
    const importedAt = new Date().toISOString();
    const after: SecurityDocument = {
      ...security,
      scans: [
        ...security.scans,
        ...added.map(
          ({ key, scan: { findings: _findings, warning: _warning, ...scan }, serviceId }) => ({
            ...scan,
            id: key,
            serviceId,
            releaseId,
            importedAt,
          }),
        ),
      ],
      findingsOf: (id) => {
        const own = added.find(({ key }) => key === id)?.scan;
        if (!own) return security.findingsOf(id);
        return own.warning ? null : own.findings;
      },
    };
    const services = new Set(added.map(({ serviceId }) => serviceId));
    return settledTickets(doc, workflow, after, markers).filter((item) =>
      services.has(item.securityServiceId!),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isIncluded reads only these
  }, [files, releaseId, security, doc, workflow, markers]);
  const doneStatus = finishedStatus(workflow);

  const importAll = async () => {
    setIsImporting(true);
    setError('');
    try {
      // What was found first, so that no scan is ever without it.
      const saved = await Promise.all(
        chosen.map(async (file) => ({
          file,
          id: await store.saveFindings(file.scan!.findings),
        })),
      );
      const importedAt = new Date().toISOString();
      const made = new Map<string, string>();
      const idOf = (file: ReadFile) => {
        if (file.serviceId !== NEW_SERVICE) return file.serviceId;
        const name = serviceOf(file);
        if (!made.has(name)) made.set(name, store.addService(file.newName, importedAt));
        return made.get(name)!;
      };
      store.importScans(
        saved.map(({ file, id }): SecurityScan => {
          const { findings: _findings, warning: _warning, ...scan } = file.scan!;
          return {
            ...scan,
            id,
            serviceId: idOf(file),
            releaseId,
            importedAt,
            ...(myMemberId ? { importedBy: myMemberId } : {}),
          };
        }),
      );
      if (closesTickets && settled.length > 0) {
        requirements?.updateItems(
          settled.map(({ id }) => ({ id, patch: { status: doneStatus.id } })),
        );
      }
      onClose();
    } catch {
      setError('The scans could not be saved. Check the connection to the store and try again.');
      setIsImporting(false);
    }
  };

  const services = security.services
    .filter((service) => !service.archivedAt)
    .map((service) => ({ id: service.id, label: service.name }));

  return (
    <SecurityDialog
      title={release ? `Import scans for ${releaseLabel(release)}` : 'Import scans'}
      width={680}
      onClose={() => !isImporting && onClose()}
      footer={
        <>
          <Button size="sm" onClick={onClose} disabled={isImporting}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!canImport}
            loading={isImporting}
            onClick={() => void importAll()}
          >
            {isImporting
              ? 'Importing...'
              : `Import ${chosen.length} scan${chosen.length === 1 ? '' : 's'}`}
          </Button>
        </>
      }
    >
      <p className="milestone-detail-modal__info-hint">
        Trivy’s JSON reports, one for each service: <code>trivy image --format json</code>. Scan
        every severity each time. Comparing a scan of only some with a full one shows findings as
        new or resolved that are not.
      </p>
      {givenReleaseId === undefined && (
        <div className="security-field">
          <span>Release</span>
          <MenuPicker
            label="Release the scans are for"
            value={releaseId}
            placeholder={releases.length > 0 ? 'Choose a release' : 'There is no release'}
            disabled={releases.length === 0}
            width={240}
            options={releases.map((one) => ({
              id: one.id,
              label: releaseLabel(one),
              ...(isShipped(one) ? { description: 'Shipped' } : {}),
            }))}
            onChange={setPickedReleaseId}
          />
        </div>
      )}
      <FilePicker
        inputRef={inputRef}
        label="Scan files"
        accept=".json,application/json"
        onPick={(picked) => void (picked && add(picked))}
      />
      <Button
        size="sm"
        icon={<Upload size={12} />}
        className="security-choose-files"
        onClick={() => inputRef.current?.click()}
      >
        Choose files
      </Button>
      {files.length > 0 && (
        <ul className="security-files" aria-label="Files to import">
          {files.map((file, index) => (
            <li key={file.key} className="security-file" data-scan-file={file.fileName}>
              <label className="security-file__name">
                <input
                  type="checkbox"
                  aria-label={`Import ${file.fileName}`}
                  disabled={!file.scan}
                  checked={isIncluded(file, index)}
                  onChange={(event) => patch(file.key, { include: event.target.checked })}
                />
                <span>{file.fileName}</span>
              </label>
              {!file.scan ? (
                <p className="milestone-detail-modal__error-message" role="alert">
                  {file.problem}
                </p>
              ) : (
                <>
                  <p className="milestone-detail-modal__info-hint">
                    {file.scan.artifact}
                    {file.scan.tag ? `:${file.scan.tag}` : ''} · scanned{' '}
                    {formatWhen(file.scan.scannedAt)}
                    {file.scan.isDateAssumed && ' (the file has no date, so today’s is used)'}
                  </p>
                  {file.scan.findings.length === 0 ? (
                    <SecurityPill tone="good">No vulnerabilities</SecurityPill>
                  ) : (
                    <SeverityCounts counts={countsOf(file.scan)} />
                  )}
                  {file.scan.warning && <p className="security-problem">{file.scan.warning}</p>}
                  {isRepeat(file, index) && (
                    <p className="security-problem">Already imported for this release.</p>
                  )}
                  <div className="security-field">
                    <span>Service</span>
                    <MenuPicker
                      label={`Service for ${file.fileName}`}
                      value={file.serviceId}
                      placeholder="Choose a service"
                      width={240}
                      options={[{ id: NEW_SERVICE, label: 'New service' }, ...services]}
                      onChange={(serviceId) => patch(file.key, { serviceId })}
                    />
                    {file.serviceId === NEW_SERVICE && (
                      <input
                        className="milestone-detail-modal__input"
                        aria-label={`Name of the new service for ${file.fileName}`}
                        placeholder="Name of the service"
                        value={file.newName}
                        onChange={(event) => patch(file.key, { newName: event.target.value })}
                      />
                    )}
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {requirements && settled.length > 0 && (
        <div className="security-settled">
          <label className="security-file__name">
            <input
              type="checkbox"
              checked={closesTickets}
              onChange={(event) => setClosesTickets(event.target.checked)}
            />
            <span>
              Mark {settled.length === 1 ? '1 ticket' : `${settled.length} tickets`} as{' '}
              {doneStatus.label}
            </span>
          </label>
          <p className="milestone-detail-modal__info-hint">
            These scans no longer report what {settled.length === 1 ? 'it covers' : 'they cover'}.
          </p>
          <ul className="workspace-items__list" aria-label="Tickets to close">
            {settled.map((item) => (
              <li key={item.id}>
                <div className="workspace-items__row security-row">
                  <span className="workspace-items__id">{item.id}</span>
                  <span className="workspace-items__title">{item.title}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && (
        <p className="milestone-detail-modal__error-message" role="alert">
          {error}
        </p>
      )}
    </SecurityDialog>
  );
}
