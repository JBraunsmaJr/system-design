import { useEffect, useState } from 'react';
import { Button } from '../../common/components/button/Button';
import { GitlabAutomation } from './GitlabAutomation';
import type {
  GitlabReply,
  TrustedStoreClient,
  WorkspaceGitlab as Connection,
} from '../../collab/trusted/trustedStoreClient';
import { todayISO } from '../../domain/timeline/programIncrements';

const longDate = (day: string) =>
  new Date(`${day.slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });

/**
 * A workspace's connection to GitLab: the one token its merge requests are
 * read with. Its owners paste it, try it, replace it and remove it; it is
 * never shown again. Nothing is shown where the store has no GitLab.
 */
export function WorkspaceGitlab({
  client,
  workspaceId,
  canChange,
}: {
  client: TrustedStoreClient;
  workspaceId: string;
  /** The workspace is not archived. */
  canChange: boolean;
}) {
  const [state, setState] = useState<Connection | null>(null);
  const [draft, setDraft] = useState('');
  const [isReplacing, setIsReplacing] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    let canceled = false;
    client.gitlab(workspaceId).then(
      (found) => {
        if (!canceled) setState(found);
      },
      // A store that predates it: nothing to show.
      () => {},
    );
    return () => {
      canceled = true;
    };
  }, [client, workspaceId]);

  if (!state?.url) return null;
  const attempt = async <Reply extends GitlabReply>(
    work: () => Promise<Reply>,
    failed: string,
  ): Promise<Reply | null> => {
    setBusy(true);
    setSaid(null);
    try {
      const reply = await work();
      setState(reply.gitlab);
      setSaid(reply.check ?? null);
      return reply;
    } catch (cause) {
      const message = cause instanceof Error && cause.message ? cause.message : failed;
      setSaid({ ok: false, message });
      return null;
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    const saved = await attempt(
      () => client.setGitlabToken(workspaceId, draft),
      'The token was not saved. Check your connection and try again.',
    );
    if (!saved) return;
    setDraft('');
    setIsReplacing(false);
  };
  const { token } = state;
  const isExpired = token?.expiresAt != null && token.expiresAt <= todayISO();

  return (
    <div className="workspace-gitlab">
      <h3 className="workspace-settings__heading">GitLab</h3>
      <p className="trusted-workspace__status">
        With a token for {state.url}, this workspace's tickets say what their merge requests are
        waiting for: failed pipelines, unresolved threads, missing approvals. Everyone in the
        workspace sees that through this one token, so use a group or project access token limited
        to this team's projects, with the <code>read_api</code> scope and the Reporter role.
      </p>
      {token && (
        <>
          <p className="trusted-workspace__status" data-gitlab-token>
            <strong>Connected.</strong> Token saved {longDate(token.setAt)}
            {token.setBy ? ` by ${token.setBy}` : ''}.
            {token.expiresAt &&
              ` ${isExpired ? 'It expired' : 'It expires'} ${longDate(token.expiresAt)}.`}
          </p>
          {token.canWrite && (
            <p className="trusted-workspace__status">
              This token can also change things in GitLab. One with only <code>read_api</code> is
              enough.
            </p>
          )}
        </>
      )}
      {canChange && token && !isReplacing && (
        <div className="trusted-workspace__row">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() =>
              void attempt(
                () => client.testGitlabToken(workspaceId),
                'The token was not tested. Check your connection and try again.',
              )
            }
          >
            Test
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => setIsReplacing(true)}>
            Replace
          </Button>
          {isRemoving ? (
            <>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setIsRemoving(false);
                  void attempt(
                    () => client.removeGitlabToken(workspaceId),
                    'The token was not removed. Check your connection and try again.',
                  );
                }}
              >
                Remove the token
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setIsRemoving(false)}>
                Cancel
              </Button>
            </>
          ) : (
            <Button type="button" variant="ghost" size="sm" onClick={() => setIsRemoving(true)}>
              Remove
            </Button>
          )}
        </div>
      )}
      {canChange && (!token || isReplacing) && (
        <form
          className="trusted-workspace__row"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label htmlFor="workspace-gitlab-token">{token ? 'New token' : 'Token'}</label>
          <input
            id="workspace-gitlab-token"
            className="trusted-workspace__input"
            type="password"
            autoComplete="new-password"
            value={draft}
            placeholder="Paste a GitLab access token"
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button type="submit" variant="primary" size="sm" disabled={busy || draft.trim() === ''}>
            Save
          </Button>
          {isReplacing && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setIsReplacing(false);
                setDraft('');
              }}
            >
              Cancel
            </Button>
          )}
        </form>
      )}
      {said && (
        <p
          className={said.ok ? 'trusted-workspace__status' : 'trusted-workspace__error'}
          role={said.ok ? 'status' : 'alert'}
        >
          {said.message}
        </p>
      )}
      {token && state.settings && (
        <GitlabAutomation
          client={client}
          workspaceId={workspaceId}
          settings={state.settings}
          canChange={canChange}
          busy={busy}
          attempt={attempt}
        />
      )}
    </div>
  );
}
