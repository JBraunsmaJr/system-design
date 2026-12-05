import { useCallback, useMemo } from 'react';
import { announceWorkspaceChange } from '../../collab/trusted/workspaceSyncState';
import {
  createTrustedStoreClient,
  type TrustedStoreClient,
} from '../../collab/trusted/trustedStoreClient';
import { StoreAdministration } from './StoreAdministration';
import { useTrustedWorkspaces } from './useTrustedWorkspaces';

/**
 * The store administration page, opened from the toolbar's document
 * switcher. Finds out who is signed in, which the page needs, and shows it
 * once that is known and they are an administrator.
 */
export function StoreAdministrationHost(props: {
  storeUrl: string;
  currentDocId: string;
  onClose: () => void;
  /** Injected for tests. */
  client?: TrustedStoreClient;
}) {
  const { storeUrl, currentDocId, onClose } = props;
  const client = useMemo(
    () => props.client ?? createTrustedStoreClient({ baseUrl: storeUrl }),
    [props.client, storeUrl],
  );
  const { me, load } = useTrustedWorkspaces(client, currentDocId);
  const onChanged = useCallback(() => {
    announceWorkspaceChange();
    void load();
  }, [load]);

  if (!me?.isAdmin) return null;
  return <StoreAdministration client={client} me={me} onClose={onClose} onChanged={onChanged} />;
}
