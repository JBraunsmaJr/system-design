import { createContext, useContext } from 'react';

/**
 * The team member who is the person using this browser, or null when that
 * is not known: nobody is signed in, the document is in no workspace, or
 * they are not on its team. A context so that the few places that offer
 * "assign to me" or "my work" can ask without every view passing it down.
 */
export const MyTeamMemberContext = createContext<string | null>(null);

export const useMyTeamMemberId = () => useContext(MyTeamMemberContext);
