/**
 * One workspace of a trusted store: who is in it, what is in it, and the
 * things only its owners and the store's administrators can do to it.
 *
 * Opened from the toolbar's document switcher. Opening a document, choosing
 * a workspace and creating one are the switcher's job; this is where a
 * workspace is looked after, a section at a time:
 *
 *   - General: its name, its ticket ids, its marking, archiving it (WorkspaceGeneral),
 *   - Members: who is in it (WorkspaceAccess),
 *   - Documents: what is in it, and what was deleted (WorkspaceDocuments),
 *   - GitLab and Automation: for owners, where the store has them.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bot,
  FileText,
  GitPullRequest,
  Loader2,
  type LucideIcon,
  Settings,
  Users,
  X,
} from 'lucide-react';
import { BaseModal } from '../../common/components/modal/BaseModal';
import { Button } from '../../common/components/button/Button';
import { announceWorkspaceChange } from '../../collab/trusted/workspaceSyncState';
import { describeRole } from '../../collab/trusted/roleWords';
import {
  createTrustedStoreClient,
  type TrustedStoreClient,
  type WorkspaceAutomationState,
  type WorkspaceGitlab as GitlabConnection,
} from '../../collab/trusted/trustedStoreClient';
import { useWorkflow } from '../requirements/workflowContext';
import { useTrustedWorkspaces } from './useTrustedWorkspaces';
import { WorkspaceAccess } from './WorkspaceAccess';
import { WorkspaceAutomation } from './WorkspaceAutomation';
import { WorkspaceDocuments } from './WorkspaceDocuments';
import { WorkspaceGeneral } from './WorkspaceGeneral';
import { WorkspaceGitlab } from './WorkspaceGitlab';
import { useAttempt } from './useAttempt';

export type WorkspaceSettingsSection =
  'general' | 'members' | 'documents' | 'gitlab' | 'automation';

const SECTIONS: { id: WorkspaceSettingsSection; label: string; icon: LucideIcon }[] = [
  { id: 'general', label: 'General', icon: Settings },
  { id: 'members', label: 'Members', icon: Users },
  { id: 'documents', label: 'Documents', icon: FileText },
  { id: 'gitlab', label: 'GitLab', icon: GitPullRequest },
  { id: 'automation', label: 'Automation', icon: Bot },
];

interface WorkspaceSettingsModalProps {
  storeUrl: string;
  workspaceId: string;
  currentDocId: string;
  /** The section it opens on. */
  section?: WorkspaceSettingsSection;
  onOpenDocument: (docId: string) => void;
  onClose: () => void;
  /** Injected for tests. */
  client?: TrustedStoreClient;
}

export function WorkspaceSettingsModal(props: WorkspaceSettingsModalProps) {
  const { storeUrl, workspaceId, currentDocId, onOpenDocument, onClose } = props;
  const client = useMemo(
    () => props.client ?? createTrustedStoreClient({ baseUrl: storeUrl }),
    [props.client, storeUrl],
  );
  const { phase, me, workspaces, currentIn, error, load } = useTrustedWorkspaces(
    client,
    currentDocId,
  );
  const selected = workspaces.find((w) => w.workspaceId === workspaceId) ?? null;
  const isOwner = selected?.role === 'owner';
  const workflow = useWorkflow();
  const change = useAttempt();

  const [section, setSection] = useState<WorkspaceSettingsSection>(props.section ?? 'general');
  // Asked for here, since a section the store does not have is not listed.
  const [gitlab, setGitlab] = useState<GitlabConnection | null>(null);
  const [automation, setAutomation] = useState<WorkspaceAutomationState | null>(null);
  useEffect(() => {
    if (!isOwner) return;
    let canceled = false;
    // An older store refuses: there is nothing to show.
    client.gitlab(workspaceId).then(
      (found) => {
        if (!canceled) setGitlab(found);
      },
      () => {},
    );
    client.workspaceAutomation(workspaceId).then(
      (found) => {
        if (!canceled) setAutomation(found);
      },
      () => {},
    );
    return () => {
      canceled = true;
    };
  }, [client, workspaceId, isOwner]);

  const isListed = (id: WorkspaceSettingsSection) =>
    id === 'gitlab'
      ? isOwner && !!gitlab?.url
      : id === 'automation'
        ? isOwner && automation !== null
        : true;
  const shown = isListed(section) ? section : 'general';

  const rename = async (name: string) => {
    const renamed = await change.attempt(async () => {
      await client.renameWorkspace(workspaceId, name);
      announceWorkspaceChange();
      await load();
      return true;
    }, 'The workspace was not renamed. Check your connection and try again.');
    return renamed === true;
  };

  const setArchived = (archived: boolean) =>
    void change.attempt(async () => {
      await client.setWorkspaceArchived(workspaceId, archived);
      // The open document may have just become read-only, or stopped being.
      if (currentIn?.workspaceId === workspaceId) announceWorkspaceChange();
      await load();
    }, 'The workspace was not changed. Check your connection and try again.');

  /** The signed-in person changed their own role: what they see may differ. */
  const reloadAfterOwnAccessChange = useCallback(() => {
    announceWorkspaceChange();
    void load();
  }, [load]);

  const problem = change.error ?? error;
  return (
    <BaseModal
      isOpen
      onClose={onClose}
      className="document-manager workspace-settings"
      ariaLabel="Workspace settings"
      width={940}
      maxWidth="95vw"
      padding={0}
      style={{ height: 'min(700px, 88vh)' }}
      bodyStyle={{ overflow: 'hidden' }}
    >
      <div className="document-manager__header">
        <div className="workspace-settings__title">
          <strong className="workspace-settings__name">{selected?.name ?? 'Workspace'}</strong>
          {selected && <span className="trusted-workspace__role">{describeRole(selected)}</span>}
        </div>
        <div className="document-manager__header-actions">
          {(phase === 'loading' || change.busy) && (
            <Loader2 size={12} className="workspace-panel__busy" />
          )}
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            aria-label="Close"
            onClick={onClose}
            icon={<X size={16} />}
          />
        </div>
      </div>

      <div className="trusted-workspace workspace-settings__body" data-phase={phase}>
        {phase === 'ready' && me && selected && (
          <nav className="workspace-settings__nav" aria-label="Settings">
            {SECTIONS.filter(({ id }) => isListed(id)).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                data-section={id}
                className={id === shown ? 'is-current' : undefined}
                aria-current={id === shown ? 'page' : undefined}
                onClick={() => setSection(id)}
              >
                <Icon size={15} aria-hidden="true" />
                {label}
              </button>
            ))}
          </nav>
        )}

        <div className="workspace-settings__content">
          {phase === 'offline' && (
            <p className="trusted-workspace__status">
              The store is unreachable. Your work is saved in this browser.{' '}
              <Button
                variant="secondary"
                size="sm"
                className="trusted-workspace__retry"
                onClick={() => void load()}
              >
                Try again
              </Button>
            </p>
          )}
          {phase === 'signed-out' && (
            <p className="trusted-workspace__status">Sign in to see this workspace.</p>
          )}
          {problem && (
            <p className="trusted-workspace__error" role="alert">
              {problem}
            </p>
          )}
          {phase === 'ready' && me && !selected && (
            <p className="trusted-workspace__status">
              This workspace is no longer available to you. It may have been archived, or your
              access to it removed.
            </p>
          )}

          {phase === 'ready' && me && selected && (
            <>
              {selected.archivedAt && (
                <p className="trusted-workspace__status trusted-workspace__archived">
                  <strong>{selected.name}</strong> is archived. Its members cannot see it, and
                  nothing in it can be changed until it is restored.
                </p>
              )}
              {/* All of them stay while the window is open: what was typed in
                  one, or a token shown once, is still there after a look at
                  another. */}
              <Section id="general" shown={shown}>
                <WorkspaceGeneral
                  client={client}
                  workspace={selected}
                  isAdmin={me.isAdmin}
                  busy={change.busy}
                  onRename={rename}
                  onArchive={setArchived}
                  onChanged={load}
                />
              </Section>
              <Section id="members" shown={shown}>
                {/* Keyed by role: losing the owner role starts it afresh. */}
                <WorkspaceAccess
                  key={`${selected.workspaceId}:${selected.role}:${selected.archivedAt ?? ''}`}
                  client={client}
                  workspace={selected}
                  me={me}
                  onOwnAccessChanged={reloadAfterOwnAccessChange}
                />
              </Section>
              <Section id="documents" shown={shown}>
                <WorkspaceDocuments
                  client={client}
                  workspace={selected}
                  currentDocId={currentDocId}
                  isAdmin={me.isAdmin}
                  onOpenDocument={onOpenDocument}
                  onChanged={(docId) => {
                    if (docId === currentDocId) announceWorkspaceChange();
                    void load();
                  }}
                />
              </Section>
              {gitlab && isListed('gitlab') && (
                <Section id="gitlab" shown={shown}>
                  <WorkspaceGitlab
                    client={client}
                    workspaceId={workspaceId}
                    state={gitlab}
                    onChange={setGitlab}
                    canChange={!selected.archivedAt}
                  />
                </Section>
              )}
              {automation && isListed('automation') && (
                <Section id="automation" shown={shown}>
                  <WorkspaceAutomation
                    client={client}
                    workspaceId={workspaceId}
                    state={automation}
                    onChange={setAutomation}
                    canChange={!selected.archivedAt}
                    workflow={currentIn?.workspaceId === workspaceId ? workflow : null}
                  />
                </Section>
              )}
            </>
          )}
        </div>
      </div>
    </BaseModal>
  );
}

function Section({
  id,
  shown,
  children,
}: {
  id: WorkspaceSettingsSection;
  shown: WorkspaceSettingsSection;
  children: React.ReactNode;
}) {
  return (
    <div className="workspace-settings__section" hidden={id !== shown}>
      {children}
    </div>
  );
}
