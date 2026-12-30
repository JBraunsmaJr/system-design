import { useState } from 'react';
import { Button } from '../../common/components/button/Button';
import { CopyButton } from '../../common/components/button/CopyButton';
import { describeAgo } from '../../collab/trusted/adminOverview';
import { MenuPicker } from '../requirements/MenuPicker';
import { SettingsCard, SettingsSwitch } from './SettingsCard';
import { useAttempt } from './useAttempt';
import type {
  GitlabSettings,
  GitlabSettingsReply,
  GitlabStage,
  TrustedStoreClient,
  WorkspaceGitlab,
} from '../../collab/trusted/trustedStoreClient';
import { getDocsUrl } from '../../domain/network/docsLocation';

const STAGES: { id: GitlabStage; label: string }[] = [
  { id: 'draft', label: 'Any is a draft' },
  { id: 'review', label: 'None is a draft, one is open' },
  { id: 'merged', label: 'All are merged' },
];
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/**
 * What GitLab does to the workspace's tickets by itself: says when a merge
 * request changes, links ones by their title, and moves the tickets. For
 * owners, once the workspace has a token.
 */
export function GitlabAutomation({
  client,
  workspaceId,
  settings,
  canChange,
  onChange,
}: {
  client: TrustedStoreClient;
  workspaceId: string;
  settings: GitlabSettings;
  canChange: boolean;
  onChange: (state: WorkspaceGitlab) => void;
}) {
  const tickets = useAttempt();
  const hook = useAttempt();
  const busy = tickets.busy || hook.busy;
  const [secret, setSecret] = useState('');
  const [isReplacing, setIsReplacing] = useState(false);
  const [moves, setMoves] = useState<GitlabSettingsReply | null>(null);
  const [did, setDid] = useState<string | null>(null);
  const { webhook } = settings;
  const address = `${new URL(client.apiBase, window.location.href).toString().replace(/\/+$/, '')}/workspaces/${encodeURIComponent(workspaceId)}/gitlab/webhook`;
  const labelOf = (id: string | null) =>
    settings.workflow.find((status) => status.id === id)?.label ?? 'No status';

  const change = async (
    wanted: Parameters<TrustedStoreClient['setGitlabSettings']>[1],
    preview = false,
  ) => {
    setDid(null);
    const reply = await tickets.attempt(
      () => client.setGitlabSettings(workspaceId, wanted, preview),
      'That was not changed. Check your connection and try again.',
    );
    setMoves(preview ? reply : null);
    if (!reply) return;
    onChange(reply.gitlab);
    if (preview) return;
    const done = [
      reply.linked ? `Linked ${count(reply.linked, 'merge request')}.` : '',
      reply.moved ? `Moved ${count(reply.moved, 'ticket')}.` : '',
      reply.problem ?? '',
    ].filter(Boolean);
    setDid(done.join(' ') || null);
  };
  const saveSecret = async (token: string | null) => {
    setDid(null);
    const saved = await hook.attempt(
      () => client.setGitlabWebhook(workspaceId, token),
      'The webhook was not changed. Check your connection and try again.',
    );
    if (!saved) return;
    onChange(saved.gitlab);
    setSecret('');
    setIsReplacing(false);
  };

  const isChoosing = !settings.moveStatus && moves?.moves !== undefined;
  const statusOptions = [
    { id: '', label: "Don't move" },
    ...settings.workflow.map(({ id, label }) => ({ id, label })),
  ];
  const chooseStatus = async (stage: GitlabStage, status: string) => {
    await change({ statuses: { ...settings.statuses, [stage]: status } });
    // What would move is asked again when it is not on yet.
    if (!settings.moveStatus) await change({ moveStatus: true }, true);
  };

  return (
    <div className="workspace-gitlab" data-gitlab-automation>
      <SettingsCard
        title="Link by title"
        hint={
          <>
            A merge request titled <code>#PLAT-12 | Retry on timeout</code> is linked to PLAT-12,
            with or without the <code>#</code>.
          </>
        }
        action={
          <SettingsSwitch
            label="Link merge requests by the ticket in their title"
            checked={settings.linkByTitle}
            disabled={!canChange || busy}
            onChange={(on) => void change({ linkByTitle: on })}
          />
        }
      />

      <SettingsCard
        title="Move tickets"
        hint="Tickets follow their merge requests. With several, the one furthest behind decides. A finished ticket is never reopened."
        action={
          <SettingsSwitch
            label="Move tickets as their merge requests move"
            checked={settings.moveStatus}
            disabled={!canChange || busy}
            // Turning it on says first what would move.
            onChange={(on) => void change({ moveStatus: on }, on)}
          />
        }
      >
        {(settings.moveStatus || isChoosing) && (
          <div className="workspace-gitlab__stages" role="group" aria-label="Where tickets move">
            {STAGES.map((stage) => (
              <div key={stage.id}>
                <span>{stage.label}</span>
                <MenuPicker
                  label={stage.label}
                  value={settings.statuses[stage.id]}
                  options={statusOptions}
                  placeholder="Don't move"
                  disabled={!canChange || busy}
                  onChange={(status) => void chooseStatus(stage.id, status)}
                />
              </div>
            ))}
          </div>
        )}
        {isChoosing && moves?.moves && (
          <div className="workspace-gitlab__confirm" role="alertdialog" aria-label="Move tickets">
            <p>
              {moves.problem && `${moves.problem} `}
              {moves.moves.length === 0
                ? 'No ticket would move now.'
                : `Turning this on moves ${count(moves.moves.length, 'ticket')} now:`}
            </p>
            {moves.moves.length > 0 && (
              <ul>
                {moves.moves.map((move) => (
                  <li key={move.itemId}>
                    <strong>{move.itemId}</strong> {labelOf(move.from)} to {labelOf(move.to)}{' '}
                    <span className="trusted-workspace__status">{move.mergeRequest}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="workspace-settings__field">
              <Button
                variant="primary"
                size="sm"
                disabled={busy}
                onClick={() => void change({ moveStatus: true })}
              >
                Turn on
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setMoves(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </SettingsCard>
      {did && (
        <p className="trusted-workspace__status" role="status">
          {did}
        </p>
      )}
      {tickets.error && (
        <p className="trusted-workspace__error" role="alert">
          {tickets.error}
        </p>
      )}

      <SettingsCard
        title="Webhook"
        hint={
          webhook ? (
            <span data-gitlab-webhook>
              {webhook.calledAt
                ? `On. Last event from GitLab ${describeAgo(webhook.calledAt, new Date())}.`
                : "On, but nothing has arrived yet. Use Test on the webhook's page in GitLab to send something."}
            </span>
          ) : (
            'GitLab says when something changes, so tickets update within seconds. Without it they catch up when someone opens the board, starts a scrum or uses Refresh.'
          )
        }
        action={
          canChange &&
          webhook &&
          !isReplacing && (
            <div className="workspace-settings__field">
              <Button variant="secondary" size="sm" onClick={() => setIsReplacing(true)}>
                Set up again
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => void saveSecret(null)}
              >
                Turn off
              </Button>
            </div>
          )
        }
      >
        {canChange && (!webhook || isReplacing) && (
          <ol className="workspace-gitlab__steps">
            <li>
              In GitLab, open your group or project, then <strong>Settings</strong>,{' '}
              <strong>Webhooks</strong>, <strong>Add new webhook</strong>. Paste this URL:
              <div className="workspace-settings__copy">
                <code data-gitlab-webhook-url>{address}</code>
                <CopyButton text={address} />
              </div>
            </li>
            <li>
              Select <strong>Comments</strong>, <strong>Merge request events</strong> and{' '}
              <strong>Pipeline events</strong>.
            </li>
            <li>Generate a signing token, copy it, and add the webhook.</li>
            <li>
              Paste the signing token here:
              <form
                className="workspace-settings__field"
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveSecret(secret);
                }}
              >
                <input
                  id="workspace-gitlab-webhook"
                  aria-label="Signing token"
                  className="trusted-workspace__input"
                  type="password"
                  autoComplete="new-password"
                  value={secret}
                  placeholder="whsec_..."
                  onChange={(event) => setSecret(event.target.value)}
                />
                <Button type="submit" variant="primary" size="sm" disabled={busy || !secret.trim()}>
                  Save
                </Button>
                {isReplacing && (
                  <Button variant="ghost" size="sm" onClick={() => setIsReplacing(false)}>
                    Cancel
                  </Button>
                )}
              </form>
            </li>
          </ol>
        )}
        {hook.error && (
          <p className="trusted-workspace__error" role="alert">
            {hook.error}
          </p>
        )}
      </SettingsCard>
      <a href={`${getDocsUrl()}guide/workspaces#connecting-gitlab`} target="_blank" rel="noopener">
        How GitLab works with tickets
      </a>
    </div>
  );
}
