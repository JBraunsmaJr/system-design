import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { RequirementsStore } from '../../collab/stores/requirementsStore';
import type { SecurityStore } from '../../collab/stores/yjsSecurityStore';
import {
  EMPTY_SECURITY_DOCUMENT,
  type SecurityDocument,
} from '../../domain/security/securityTypes';
import type { TeamDocument } from '../../domain/timeline/teamTypes';

/**
 * The security record of the workspace being planned, for what shows a
 * release. Null outside a workspace, where nothing about security is shown.
 */
export interface SecuritySource {
  /** Null until it is open. */
  store: SecurityStore | null;
  team: TeamDocument;
  /** Team members who turned out to be someone else, and who. */
  merged: ReadonlyMap<string, string>;
  /** Where its tickets are made. Null where the record is only looked at: in
   * a document, and for someone who may not change the workspace. */
  requirements: RequirementsStore | null;
  /** Opens the record for as long as it is being shown, and returns what ends
   * that. Left out where it is always open. Must be stable. */
  hold?: () => () => void;
}

export const SecurityContext = createContext<SecuritySource | null>(null);

export interface ShownSecurity extends SecuritySource {
  store: SecurityStore;
  security: SecurityDocument;
  /** What a member is called, whoever they turned out to be. */
  nameOf: (memberId: string | undefined) => string;
}

const neverChanges = () => () => {};
const empty = () => EMPTY_SECURITY_DOCUMENT;

/** The record, once it has arrived. Asking for it is what opens it. */
export function useSecurity(): ShownSecurity | null {
  const source = useContext(SecurityContext);
  const store = source?.store ?? null;
  const hold = source?.hold;
  useEffect(() => hold?.(), [hold]);
  const security = useSyncExternalStore(
    store ? store.subscribe : neverChanges,
    store ? store.getSnapshot : empty,
    store ? store.getSnapshot : empty,
  );
  return useMemo(() => {
    if (!source || !store) return null;
    return {
      ...source,
      store,
      security,
      nameOf: (memberId) => {
        const id = memberId && (source.merged.get(memberId) ?? memberId);
        return source.team.members.find((member) => member.id === id)?.name ?? 'Unknown';
      },
    };
  }, [source, store, security]);
}

/** The services to filter tickets by, where the record is open anyway: this
 * does not open it. */
export function useTrackedServices(): { value: string; label: string }[] {
  const store = useContext(SecurityContext)?.store ?? null;
  const { services } = useSyncExternalStore(
    store ? store.subscribe : neverChanges,
    store ? store.getSnapshot : empty,
    store ? store.getSnapshot : empty,
  );
  return useMemo(
    () => services.map((service) => ({ value: service.id, label: service.name })),
    [services],
  );
}
