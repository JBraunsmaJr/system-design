import { useState } from 'react';
import { Button } from '../../common/components/button/Button';
import { GitlabAutomation } from './GitlabAutomation';
import { SettingsCard } from './SettingsCard';
import { useAttempt } from './useAttempt';
import type {
  GitlabReply,
  TrustedStoreClient,
  WorkspaceGitlab as Connection,
} from '../../collab/trusted/trustedStoreClient';
import { todayISO } from '../../domain/timeline/programIncrements';

const longDate = (day: string) =>
  // A day by itself is that day everywhere; a moment is a day where it is read.
  new Date(day.length === 10 ? `${day}T12:00:00` : day).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });

/**
 * A workspace's connection to GitLab: the one token its merge requests are
 * read with, and what GitLab then does to its tickets. Its owners paste the
 * token, try it, replace it and remove it; it is never shown again.
 */
export function WorkspaceGitlab({
  client,
  workspaceId,
  state,
  onChange,
  canChange,
}: {
  client: TrustedStoreClient;
  workspaceId: string;
  state: Connection;
  onChange: (state: Connection) => void;
  /** The workspace is not archived. */
  canChange: boolean;
}) {
  const [draft, setDraft] = useState('');
  const [isReplacing, setIsReplacing] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [said, setSaid] = useState<GitlabReply['check'] | null>(null);
  const { busy, error, attempt } = useAttempt();

  const run = async (work: () => Promise<GitlabReply>, failed: string) => {
    setSaid(null);
    const reply = await attempt(work, failed);
    if (!reply) return false;
    onChange(reply.gitlab);
    setSaid(reply.check ?? null);
    return true;
  };
  const save = async () => {
    const saved = await run(
      () => client.setGitlabToken(workspaceId, draft),
      'The token was not saved. Check your connection and try again.',
    );
    if (!saved) return;
    setDraft('');
    setIsReplacing(false);
  };
  const { token } = state;
  const isExpired = token?.expiresAt != null && token.expiresAt <= todayISO();

  const host = state.url?.replace(/^https?:\/\//, '');

  return (
    <div className="workspace-gitlab">
      <SettingsCard
        title={token ? `Connected to ${host}` : `Connect to ${host}`}
        hint={
          token ? (
            <span data-gitlab-token>
              Token saved {longDate(token.setAt)}
              {token.setBy ? ` by ${token.setBy}` : ''}.
              {token.expiresAt && (
                <span className={isExpired ? 'trusted-workspace__error' : undefined}>
                  {` ${isExpired ? 'It expired' : 'It expires'} ${longDate(token.expiresAt)}.`}
                </span>
              )}
              {token.canWrite &&
                ' It can also change things in GitLab. One with only the read_api scope is enough.'}
            </span>
          ) : (
            'Tickets then say what their merge requests are waiting for: failed pipelines, unresolved threads, missing approvals.'
          )
        }
        action={
          canChange &&
          token &&
          !isReplacing && (
            <div className="workspace-settings__field">
              {isRemoving ? (
                <>
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      setIsRemoving(false);
                      void run(
                        () => client.removeGitlabToken(workspaceId),
                        'The token was not removed. Check your connection and try again.',
                      );
                    }}
                  >
                    Remove the token
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setIsRemoving(false)}>
                    Cancel
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => client.testGitlabToken(workspaceId),
                        'The token was not tested. Check your connection and try again.',
                      )
                    }
                  >
                    Test
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setIsReplacing(true)}>
                    Replace
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setIsRemoving(true)}>
                    Remove
                  </Button>
                </>
              )}
            </div>
          )
        }
      >
        {canChange && (!token || isReplacing) && (
          <>
            <form
              className="workspace-settings__field"
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <input
                id="workspace-gitlab-token"
                aria-label="GitLab access token"
                className="trusted-workspace__input"
                type="password"
                autoComplete="new-password"
                value={draft}
                placeholder="Paste a GitLab access token"
                onChange={(event) => setDraft(event.target.value)}
              />
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={busy || draft.trim() === ''}
              >
                Save
              </Button>
              {isReplacing && (
                <Button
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
            <p className="trusted-workspace__status">
              Use a group or project access token limited to this team's projects, with the{' '}
              <code>read_api</code> scope and the Reporter role. Everyone in the workspace sees
              merge requests through it.
            </p>
          </>
        )}
        {(error || said) && (
          <p
            className={
              !error && said?.ok ? 'trusted-workspace__status' : 'trusted-workspace__error'
            }
            role={!error && said?.ok ? 'status' : 'alert'}
          >
            {error ?? said?.message}
          </p>
        )}
      </SettingsCard>
      {token && state.settings && (
        <GitlabAutomation
          client={client}
          workspaceId={workspaceId}
          settings={state.settings}
          canChange={canChange}
          onChange={onChange}
        />
      )}
    </div>
  );
}
