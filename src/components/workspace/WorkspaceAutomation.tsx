import { getDocsUrl } from '../../domain/network/docsLocation';
import { useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Trash2 } from 'lucide-react';
import { Button } from '../../common/components/button/Button';
import type {
  AutomationAction,
  TrustedStoreClient,
  WorkspaceAutomationState,
} from '../../collab/trusted/trustedStoreClient';
import type { Workflow } from '../../domain/requirements/workflow';

const ACTIONS: { id: AutomationAction; label: string; description: string }[] = [
  {
    id: 'links',
    label: 'Set links',
    description: 'Add and remove links on tickets, such as pull requests. A link moves no status.',
  },
  {
    id: 'status',
    label: 'Set status',
    description: 'Set a ticket to one of the statuses allowed below, when told which.',
  },
];

/**
 * A workspace's service accounts: what a pipeline signs in as to set pull
 * request links and statuses on the workspace's tickets through the store's
 * API. Its owners make them, see their tokens once, and revoke them. Shown
 * to owners only: the store tells nobody else.
 */
export function WorkspaceAutomation({
  client,
  workspaceId,
  canChange,
  workflow,
}: {
  client: TrustedStoreClient;
  workspaceId: string;
  /** The workspace is not archived. */
  canChange: boolean;
  /** The workspace's statuses, when the open document is in it. Otherwise
   * the allowed statuses are shown and not chosen. */
  workflow: Workflow | null;
}) {
  const [state, setState] = useState<WorkspaceAutomationState | null>(null);
  const [name, setName] = useState('');
  const [actions, setActions] = useState<ReadonlySet<AutomationAction>>(new Set(['links']));
  const [issued, setIssued] = useState<{ name: string; token: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let canceled = false;
    client.workspaceAutomation(workspaceId).then(
      (found) => {
        if (!canceled) setState(found);
      },
      // Not an owner, or a store without service accounts: nothing to show.
      () => {},
    );
    return () => {
      canceled = true;
    };
  }, [client, workspaceId]);

  if (!state) return null;
  // What a pipeline calls, in full: the store may be configured by a path.
  const itemsUrl = `${new URL(client.apiBase, window.location.href).toString().replace(/\/+$/, '')}/workspaces/${encodeURIComponent(workspaceId)}/automation/items`;
  const attempt = async (work: () => Promise<WorkspaceAutomationState>, failed: string) => {
    setBusy(true);
    setError(null);
    try {
      setState(await work());
      return true;
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : failed);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const create = () =>
    attempt(async () => {
      const made = await client.createServiceAccount(workspaceId, name.trim(), [...actions]);
      setIssued({ name: made.account.name, token: made.token });
      setCopied(false);
      setName('');
      return made.automation;
    }, 'The service account was not created. Check your connection and try again.');
  // Shown as chosen at once, and put back if the store refuses: disabling the
  // boxes while it answers made every one of them blink on each click.
  const toggleStatus = async (id: string) => {
    const before = state;
    const statuses = state.statuses.includes(id)
      ? state.statuses.filter((status) => status !== id)
      : [...state.statuses, id];
    setState({ ...state, statuses });
    setError(null);
    try {
      setState(await client.setAutomationStatuses(workspaceId, statuses));
    } catch (cause) {
      setState(before);
      setError(
        cause instanceof Error && cause.message
          ? cause.message
          : 'The statuses were not changed. Check your connection and try again.',
      );
    }
  };
  const active = state.accounts.filter((account) => !account.revokedAt);
  const revoked = state.accounts.filter((account) => account.revokedAt);
  // Allowed statuses the workflow no longer has are still shown, to be removed.
  const statusChoices = workflow
    ? [
        ...workflow.map((status) => ({ id: status.id, label: status.label })),
        ...state.statuses
          .filter((id) => !workflow.some((status) => status.id === id))
          .map((id) => ({ id, label: `${id} (no longer a status)` })),
      ]
    : null;

  return (
    <div className="workspace-automation">
      <h3 className="workspace-settings__heading">Automation</h3>
      <p className="trusted-workspace__status">
        A service account lets a pipeline set pull request links and statuses on this workspace's
        tickets through the store's API. It can do only what you allow here, only in this workspace,
        and what it changes is recorded under its name.
      </p>

      {issued && (
        <div className="workspace-automation__token" role="status">
          <p>
            <strong>Token for {issued.name}.</strong> Copy it now: it is not shown again. Keep it
            where your pipeline keeps its secrets.
          </p>
          <div className="trusted-workspace__row">
            <code className="workspace-automation__token-value">{issued.token}</code>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                void navigator.clipboard?.writeText(issued.token).then(() => setCopied(true));
              }}
            >
              {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'Copied' : 'Copy'}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setIssued(null)}>
              Done
            </Button>
          </div>
        </div>
      )}

      {active.length === 0 ? (
        <p className="trusted-workspace__status">This workspace has no service accounts.</p>
      ) : (
        <ul className="workspace-automation__accounts">
          {active.map((account) => (
            <li key={account.id} data-service-account={account.name}>
              <KeyRound size={13} aria-hidden="true" />
              <span className="workspace-automation__name">{account.name}</span>
              {ACTIONS.map((action) => (
                <label key={action.id} title={action.description}>
                  <input
                    type="checkbox"
                    checked={account.actions.includes(action.id)}
                    disabled={
                      !canChange ||
                      // It keeps at least one.
                      (account.actions.length === 1 && account.actions[0] === action.id)
                    }
                    onChange={() =>
                      void attempt(
                        () =>
                          client.updateServiceAccount(workspaceId, account.id, {
                            actions: account.actions.includes(action.id)
                              ? account.actions.filter((id) => id !== action.id)
                              : [...account.actions, action.id],
                          }),
                        'The service account was not changed. Check your connection and try again.',
                      )
                    }
                  />
                  {action.label}
                </label>
              ))}
              {canChange &&
                (confirming === account.id ? (
                  <>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        setConfirming(null);
                        void attempt(
                          () => client.revokeServiceAccount(workspaceId, account.id),
                          'The service account was not revoked. Check your connection and try again.',
                        );
                      }}
                    >
                      Revoke {account.name}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirming(null)}
                    >
                      Cancel
                    </Button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="workspace-automation__revoke"
                    onClick={() => setConfirming(account.id)}
                    title={`Revoke ${account.name}: its token stops working at once`}
                    aria-label={`Revoke ${account.name}`}
                  >
                    <Trash2 size={13} />
                  </button>
                ))}
            </li>
          ))}
        </ul>
      )}
      {revoked.length > 0 && (
        <p className="trusted-workspace__status">
          Revoked: {revoked.map((account) => account.name).join(', ')}. Their tokens no longer work.
        </p>
      )}

      {canChange && (
        <form
          className="trusted-workspace__row"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <label htmlFor="service-account-name">New service account</label>
          <input
            id="service-account-name"
            className="trusted-workspace__input"
            value={name}
            maxLength={60}
            placeholder="Name, such as CI"
            onChange={(event) => setName(event.target.value)}
          />
          {ACTIONS.map((action) => (
            <label key={action.id} title={action.description}>
              <input
                type="checkbox"
                checked={actions.has(action.id)}
                onChange={() => {
                  const next = new Set(actions);
                  if (next.has(action.id)) next.delete(action.id);
                  else next.add(action.id);
                  setActions(next);
                }}
              />
              {action.label}
            </label>
          ))}
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={busy || name.trim() === '' || actions.size === 0}
          >
            Create
          </Button>
        </form>
      )}

      <p className="trusted-workspace__status">
        <strong>Statuses automation may set.</strong> A service account with <em>Set status</em> can
        set only these. With none chosen it sets no status.
      </p>
      {statusChoices ? (
        <div
          className="trusted-workspace__row"
          role="group"
          aria-label="Statuses automation may set"
        >
          {statusChoices.map((status) => (
            <label key={status.id}>
              <input
                type="checkbox"
                checked={state.statuses.includes(status.id)}
                disabled={!canChange}
                onChange={() => void toggleStatus(status.id)}
              />
              {status.label}{' '}
              <code title="What a pipeline sends to set this status">{status.id}</code>
            </label>
          ))}
        </div>
      ) : (
        <p className="trusted-workspace__status">
          {state.statuses.length > 0 ? `Now: ${state.statuses.join(', ')}. ` : 'None chosen. '}
          Open a document of this workspace to choose from its statuses.
        </p>
      )}
      <div className="workspace-automation__calls">
        <p>
          <strong>For your pipeline.</strong> Calls go to this address, followed by a ticket&apos;s
          id, with the token as <code>Authorization: Bearer</code>. To set a status, send the id
          shown beside it above.
        </p>
        <div className="trusted-workspace__row">
          <code className="workspace-automation__address" data-automation-url>
            {itemsUrl}
          </code>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              void navigator.clipboard?.writeText(itemsUrl).then(() => setCopiedUrl(true));
            }}
          >
            {copiedUrl ? <Check size={12} /> : <Copy size={12} />} {copiedUrl ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <p>
          <a href={`${getDocsUrl()}guide/automation`} target="_blank" rel="noopener">
            Examples for curl, GitHub Actions and GitLab CI
          </a>
        </p>
      </div>
      {error && (
        <p className="trusted-workspace__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
