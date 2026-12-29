/**
 * Asking GitLab where merge requests stand.
 *
 * One GitLab, whose address is in the server's settings (GITLAB_URL): a
 * token is sent there and nowhere else, whatever a ticket links to and
 * wherever GitLab redirects. What comes back out of here is states, counts
 * and the names of reviewers who asked for changes. Titles, descriptions
 * and what people wrote in threads are read past and not returned.
 */

export interface MergeRequestStatus {
  state: 'opened' | 'merged' | 'closed';
  draft: boolean;
  pipeline: 'failed' | 'running' | 'passed' | null;
  conflicts: boolean;
  /** GitLab would merge it now. */
  mergeable: boolean;
  unresolvedThreads: number;
  changesRequestedBy: string[];
  /** Null when GitLab does not say, as its free edition does not. */
  approvalsLeft: number | null;
}

export interface MergeRequestAnswer {
  url: string;
  status: MergeRequestStatus | null;
  problem?: 'unreachable' | 'not-found';
}

/** GitLab does not accept the token: wrong, expired, revoked. */
export class TokenRefused extends Error {}
/** It could not be asked, or could not answer. */
class Unreachable extends Error {}
/** It was reached, and its certificate is not one the store accepts. No
 * token was sent. */
export class CertificateRefused extends Error {
  readonly fault: CertificateFault;
  readonly code: string;
  constructor(fault: CertificateFault, code: string) {
    super(code);
    this.fault = fault;
    this.code = code;
  }
}

export type CertificateFault = 'untrusted' | 'expired' | 'other-name';

/** What OpenSSL and Node call each way a certificate can be refused. */
const CERTIFICATE_FAULTS: Record<string, CertificateFault> = {
  DEPTH_ZERO_SELF_SIGNED_CERT: 'untrusted',
  SELF_SIGNED_CERT_IN_CHAIN: 'untrusted',
  UNABLE_TO_GET_ISSUER_CERT: 'untrusted',
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'untrusted',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'untrusted',
  CERT_UNTRUSTED: 'untrusted',
  CERT_REJECTED: 'untrusted',
  CERT_SIGNATURE_FAILURE: 'untrusted',
  INVALID_CA: 'untrusted',
  INVALID_PURPOSE: 'untrusted',
  CERT_HAS_EXPIRED: 'expired',
  CERT_NOT_YET_VALID: 'expired',
  ERR_TLS_CERT_ALTNAME_INVALID: 'other-name',
  HOSTNAME_MISMATCH: 'other-name',
};

export interface TokenCheck {
  outcome: 'accepted' | 'refused' | 'unreachable';
  /** Why it could not be reached, when it is GitLab's certificate. */
  certificate?: CertificateRefused;
  /** Why it was refused, for the person who pasted it. */
  reason?: 'invalid' | 'scope';
  expiresAt: string | null;
  canWrite: boolean;
  /** It can read no project at all: valid, and of no use. */
  seesNothing: boolean;
}

export interface GitlabClient {
  url: string;
  /** Whether an address is a merge request in this GitLab. */
  recognizes(url: string): boolean;
  /**
   * Where each stands, in the order asked. Throws TokenRefused and
   * CertificateRefused, which are the same for all of them. Once GitLab
   * has failed to answer one, the ones not yet asked are not waited for.
   */
  mergeRequests(token: string, urls: readonly string[]): Promise<MergeRequestAnswer[]>;
  checkToken(token: string): Promise<TokenCheck>;
}

export interface GitlabOptions {
  /** GITLAB_URL, with its path if it is served under one. */
  url: string;
  timeoutMs?: number;
  /** Requests to GitLab at once, over every workspace. */
  concurrency?: number;
  /** Where it says why GitLab could not be asked, for whoever runs the
   * store. Never given a token, or which project was asked about. */
  log?: (message: string) => void;
}

const PAGE = 100;
/** A thousand threads. Past that the count is one nobody reads as a number. */
const MAX_PAGES = 10;

const RUNNING = [
  'created',
  'waiting_for_resource',
  'preparing',
  'pending',
  'running',
  'scheduled',
  'canceling',
];

type Json = Record<string, unknown>;
const asObject = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
const asList = (value: unknown): Json[] => (Array.isArray(value) ? value.map(asObject) : []);

function pipelineOf(status: unknown): MergeRequestStatus['pipeline'] {
  if (status === 'failed') return 'failed';
  if (status === 'success' || status === 'skipped') return 'passed';
  return typeof status === 'string' && RUNNING.includes(status) ? 'running' : null;
}

export function createGitlabClient(options: GitlabOptions): GitlabClient {
  const base = new URL(options.url);
  const root = base.pathname.replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 10_000;
  const concurrency = options.concurrency ?? 6;

  const log = options.log ?? ((message: string) => console.error(message));

  // Said once until it changes: a scrum asks about dozens at a time.
  let lastTrouble: string | null = null;
  function trouble(what: string) {
    if (what === lastTrouble) return;
    lastTrouble = what;
    log(`GitLab (${base.origin}) could not be asked: ${what}`);
  }

  let running = 0;
  const waiting: (() => void)[] = [];
  async function inTurn<T>(work: () => Promise<T>): Promise<T> {
    if (running >= concurrency) await new Promise<void>((go) => waiting.push(go));
    else running += 1;
    try {
      return await work();
    } finally {
      // A place is handed on, not given up and taken again.
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    }
  }

  const isOurs = (url: URL) =>
    url.origin === base.origin && (root === '' || url.pathname.startsWith(`${root}/`));

  async function send(token: string, url: URL): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { 'private-token': token, accept: 'application/json' },
        // Followed by hand, below: a token goes to no other address.
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const { name, message, cause } = error as Error & { cause?: Error & { code?: string } };
      const code = cause?.code ?? '';
      const why = cause?.message || code || message;
      trouble(
        name === 'TimeoutError'
          ? `no answer in ${timeoutMs / 1000} seconds`
          : code && !why.includes(code)
            ? `${code}: ${why}`
            : why,
      );
      const fault = CERTIFICATE_FAULTS[code];
      throw fault ? new CertificateRefused(fault, code) : new Unreachable();
    }
    if (response.status >= 500) trouble(`it answered ${response.status}`);
    else lastTrouble = null;
    return response;
  }

  /** The body, or null when the token may not see it or it is not there. */
  async function get(
    token: string,
    path: string,
  ): Promise<{ status: number; body: unknown; nextPage: string | null }> {
    return inTurn(async () => {
      let url = new URL(`${base.origin}${root}/api/v4${path}`);
      let response = await send(token, url);
      // A project that was moved or renamed answers with its new address.
      const moved = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && moved) {
        await response.body?.cancel();
        url = new URL(moved, url);
        if (!isOurs(url)) throw new Unreachable();
        response = await send(token, url);
      }
      const { status } = response;
      if (status === 401) {
        await response.body?.cancel();
        throw new TokenRefused();
      }
      if (status === 403 || status === 404) {
        await response.body?.cancel();
        return { status, body: null, nextPage: null };
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Unreachable();
      }
      try {
        const body: unknown = await response.json();
        return { status, body, nextPage: response.headers.get('x-next-page') || null };
      } catch {
        throw new Unreachable();
      }
    });
  }

  function placeOf(raw: string): string | null {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return null;
    }
    if (!isOurs(url)) return null;
    const found = /^\/(.+?)\/-\/merge_requests\/(\d+)(?:\/|$)/.exec(
      url.pathname.slice(root.length),
    );
    if (!found) return null;
    try {
      const project = encodeURIComponent(decodeURIComponent(found[1]));
      return `/projects/${project}/merge_requests/${found[2]}`;
    } catch {
      return null;
    }
  }

  async function unresolvedThreads(token: string, place: string): Promise<number> {
    let count = 0;
    let page: string | null = '1';
    for (let n = 0; page && n < MAX_PAGES; n++) {
      const reply = await get(token, `${place}/discussions?per_page=${PAGE}&page=${page}`);
      for (const thread of asList(reply.body)) {
        const notes = asList(thread.notes);
        if (notes.some((note) => note.resolvable === true && note.resolved !== true)) count += 1;
      }
      page = reply.nextPage;
    }
    return count;
  }

  async function statusOf(token: string, place: string): Promise<MergeRequestStatus | null> {
    const { body } = await get(token, place);
    if (body === null) return null;
    const request = asObject(body);
    const state =
      request.state === 'merged' ? 'merged' : request.state === 'closed' ? 'closed' : 'opened';
    const status: MergeRequestStatus = {
      state,
      draft: request.draft === true,
      pipeline: pipelineOf(asObject(request.head_pipeline).status),
      conflicts: request.has_conflicts === true || request.detailed_merge_status === 'conflict',
      mergeable: request.detailed_merge_status === 'mergeable',
      unresolvedThreads: 0,
      changesRequestedBy: [],
      approvalsLeft: null,
    };
    // Nothing is waiting on one that is merged or closed.
    if (state !== 'opened') return status;
    const [threads, approvals, reviewers] = await Promise.all([
      unresolvedThreads(token, place),
      get(token, `${place}/approvals`),
      get(token, `${place}/reviewers`),
    ]);
    const left = asObject(approvals.body).approvals_left;
    return {
      ...status,
      unresolvedThreads: threads,
      approvalsLeft: typeof left === 'number' ? left : null,
      changesRequestedBy: asList(reviewers.body)
        .filter((reviewer) => reviewer.state === 'requested_changes')
        .map((reviewer) => {
          const { name, username } = asObject(reviewer.user);
          return String(name || username || 'a reviewer').slice(0, 100);
        }),
    };
  }

  return {
    url: `${base.origin}${root}`,
    recognizes: (url) => placeOf(url) !== null,
    async mergeRequests(token, urls) {
      let down = false;
      let refused: TokenRefused | CertificateRefused | null = null;
      const answers = new Array<MergeRequestAnswer>(urls.length);
      const work = urls.map((url, index) => ({ url, index }));
      const ask = async () => {
        for (let one = work.shift(); one && !refused; one = work.shift()) {
          const { url, index } = one;
          const place = placeOf(url);
          if (!place) {
            answers[index] = { url, status: null, problem: 'not-found' };
            continue;
          }
          if (down) {
            answers[index] = { url, status: null, problem: 'unreachable' };
            continue;
          }
          try {
            const status = await statusOf(token, place);
            answers[index] = status ? { url, status } : { url, status: null, problem: 'not-found' };
          } catch (error) {
            if (error instanceof TokenRefused || error instanceof CertificateRefused) {
              refused = error;
            } else if (error instanceof Unreachable) down = true;
            else throw error;
            answers[index] = { url, status: null, problem: 'unreachable' };
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, ask));
      if (refused) throw refused;
      return answers;
    },
    async checkToken(token) {
      const nothing = { expiresAt: null, canWrite: false, seesNothing: false };
      try {
        const projects = await get(token, '/projects?membership=true&simple=true&per_page=1');
        if (projects.body === null) return { outcome: 'refused', reason: 'scope', ...nothing };
        // Not every kind of token may ask about itself. That is no fault in it.
        const self = await get(token, '/personal_access_tokens/self').catch(() => null);
        const { expires_at: expires, scopes } = asObject(self?.body);
        return {
          outcome: 'accepted',
          expiresAt: typeof expires === 'string' ? expires.slice(0, 10) : null,
          canWrite: Array.isArray(scopes) && scopes.includes('api'),
          seesNothing: Array.isArray(projects.body) && projects.body.length === 0,
        };
      } catch (error) {
        if (error instanceof TokenRefused) {
          return { outcome: 'refused', reason: 'invalid', ...nothing };
        }
        if (error instanceof CertificateRefused) {
          return { outcome: 'unreachable', certificate: error, ...nothing };
        }
        if (error instanceof Unreachable) return { outcome: 'unreachable', ...nothing };
        throw error;
      }
    },
  };
}
