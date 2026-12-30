import { useState } from 'react';
import { Button } from '../../common/components/button/Button';
import { CopyButton } from '../../common/components/button/CopyButton';
import { describeAgo } from '../../collab/trusted/adminOverview';
import type {
  GitlabReply,
  GitlabSettings,
  GitlabSettingsReply,
  GitlabStage,
  TrustedStoreClient,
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
  busy,
  attempt,
}: {
  client: TrustedStoreClient;
  workspaceId: string;
  settings: GitlabSettings;
  canChange: boolean;
  busy: boolean;
  /** Does it, shows what came of it, and says whether it worked. */
  attempt: <Reply extends GitlabReply>(
    work: () => Promise<Reply>,
    failed: string,
  ) => Promise<Reply | null>;
}) {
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
    const reply = await attempt(
      () => client.setGitlabSettings(workspaceId, wanted, preview),
      'That was not changed. Check your connection and try again.',
    );
    setMoves(preview ? reply : null);
    if (!reply || preview) return;
    const done = [
      reply.linked ? `Linked ${count(reply.linked, 'merge request')}.` : '',
      reply.moved ? `Moved ${count(reply.moved, 'ticket')}.` : '',
      reply.problem ?? '',
    ].filter(Boolean);
    setDid(done.join(' ') || null);
  };
  const saveSecret = async (token: string | null) => {
    setDid(null);
    const saved = await attempt(
      () => client.setGitlabWebhook(workspaceId, token),
      'The webhook was not changed. Check your connection and try again.',
    );
    if (!saved) return;
    setSecret('');
    setIsReplacing(false);
  };

  return (
    <div className="workspace-gitlab" data-gitlab-automation>
      <label className="workspace-gitlab__toggle">
        <input
          type="checkbox"
          checked={settings.linkByTitle}
          disabled={!canChange || busy}
          onChange={(event) => void change({ linkByTitle: event.target.checked })}
        />
        <span>
          <strong>Link merge requests by the ticket in their title.</strong> One titled{' '}
          <code>#PLAT-12 | Retry on timeout</code> is linked to PLAT-12, with or without the{' '}
          <code>#</code>.
        </span>
      </label>
      <label className="workspace-gitlab__toggle">
        <input
          type="checkbox"
          checked={settings.moveStatus}
          disabled={!canChange || busy}
          onChange={(event) =>
            void change({ moveStatus: event.target.checked }, event.target.checked)
          }
        />
        <span>
          <strong>Move tickets as their merge requests move.</strong> With several, the one furthest
          behind decides. A finished ticket is never reopened.
        </span>
      </label>
      {moves?.moves && !settings.moveStatus && (
        <div className="workspace-gitlab__confirm" role="alertdialog" aria-label="Move tickets">
          <p>
            {moves.problem && `${moves.problem} `}
            {moves.moves.length === 0
              ? 'No ticket would move now.'
              : `This moves ${count(moves.moves.length, 'ticket')} now:`}
          </p>
          {moves.moves.length > 0 && (
            <ul>
              {moves.moves.map((move) => (
                <li key={move.itemId}>
                  {move.itemId}: {labelOf(move.from)} to {labelOf(move.to)} ({move.mergeRequest})
                </li>
              ))}
            </ul>
          )}
          <div className="trusted-workspace__row">
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={busy}
              onClick={() => void change({ moveStatus: true })}
            >
              Turn on
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setMoves(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {(settings.moveStatus || moves?.moves) && (
        <div className="workspace-gitlab__stages" role="group" aria-label="Where tickets move">
          {STAGES.map((stage) => (
            <label key={stage.id}>
              {stage.label}
              <select
                className="trusted-workspace__select"
                value={settings.statuses[stage.id]}
                disabled={!canChange || busy}
                onChange={(event) => {
                  const statuses = { ...settings.statuses, [stage.id]: event.target.value };
                  // What would move is asked again when it is not on yet.
                  void change({ statuses }).then(() => {
                    if (!settings.moveStatus) return change({ moveStatus: true }, true);
                  });
                }}
              >
                <option value="">Don't move</option>
                {settings.workflow.map((status) => (
                  <option key={status.id} value={status.id}>
                    {status.label}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}
      {did && (
        <p className="trusted-workspace__status" role="status">
          {did}
        </p>
      )}

      <h4 className="workspace-gitlab__heading">Webhook</h4>
      {webhook ? (
        <p className="trusted-workspace__status" data-gitlab-webhook>
          <strong>On.</strong>{' '}
          {webhook.calledAt
            ? `Last event from GitLab ${describeAgo(webhook.calledAt, new Date())}.`
            : "Nothing has arrived from GitLab yet. Use Test on the webhook's page in GitLab to send something."}
        </p>
      ) : (
        <p className="trusted-workspace__status">
          Without one, tickets catch up when someone opens the board or a ticket, starts a scrum or
          uses Refresh. With one, GitLab says when something changes.
        </p>
      )}
      {canChange && (!webhook || isReplacing) && (
        <>
          <ol className="workspace-gitlab__steps">
            <li>
              In GitLab, open your group or project, then Settings &gt; Webhooks &gt; Add new
              webhook, with this URL:
              <div className="trusted-workspace__row">
                <code className="workspace-automation__address" data-gitlab-webhook-url>
                  {address}
                </code>
                <CopyButton text={address} />
              </div>
            </li>
            <li>
              Select <strong>Comments</strong>, <strong>Merge request events</strong> and{' '}
              <strong>Pipeline events</strong>.
            </li>
            <li>Generate a signing token, copy it, and add the webhook.</li>
            <li>Paste the signing token here.</li>
          </ol>
          <form
            className="trusted-workspace__row"
            onSubmit={(event) => {
              event.preventDefault();
              void saveSecret(secret);
            }}
          >
            <label htmlFor="workspace-gitlab-webhook">Signing token</label>
            <input
              id="workspace-gitlab-webhook"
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
              <Button type="button" variant="ghost" size="sm" onClick={() => setIsReplacing(false)}>
                Cancel
              </Button>
            )}
          </form>
        </>
      )}
      {canChange && webhook && !isReplacing && (
        <div className="trusted-workspace__row">
          <Button type="button" variant="secondary" size="sm" onClick={() => setIsReplacing(true)}>
            Set up again
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => void saveSecret(null)}
          >
            Turn off
          </Button>
        </div>
      )}
      <p className="trusted-workspace__status">
        <a
          href={`${getDocsUrl()}guide/workspaces#connecting-gitlab`}
          target="_blank"
          rel="noopener"
        >
          How this works
        </a>
      </p>
    </div>
  );
}
