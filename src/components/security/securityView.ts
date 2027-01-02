import { type FindingsFilter, NO_FINDINGS_FILTER } from '../../domain/security/findingsFilter';

/** What the Security tab is showing. */
export interface SecurityView {
  /** Null until one is chosen. */
  page: 'findings' | 'services' | null;
  filter: FindingsFilter;
}

export const FIRST_SECURITY_VIEW: SecurityView = { page: null, filter: NO_FINDINGS_FILTER };
