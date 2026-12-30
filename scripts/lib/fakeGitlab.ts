/**
 * A GitLab that is not one: the routes the store asks, answering what a test
 * says. Shapes are GitLab's documented ones (docs.gitlab.com/api).
 */
import { createServer, type RequestListener } from 'http';
import { createServer as createTlsServer } from 'https';
import type { AddressInfo } from 'net';

export interface FakeMergeRequest {
  title?: string;
  branch?: string;
  state?: string;
  draft?: boolean;
  pipeline?: string | null;
  conflicts?: boolean;
  mergeStatus?: string;
  /** One entry a thread: whether it is resolved. */
  threads?: boolean[];
  approvalsLeft?: number;
  changesRequestedBy?: string[];
}

/** With `tls`, over https with that certificate. */
export async function startFakeGitlab(tls?: { key: string; cert: string }) {
  /** By token: the scopes it has and the projects it can see. */
  const tokens = new Map<string, { scopes: string[]; projects: string[]; expiresAt?: string }>();
  /** By `project!iid`. */
  const requests = new Map<string, FakeMergeRequest>();
  /** Projects that moved: the old path to an address to be sent to. */
  const moved = new Map<string, string>();
  const seen: { path: string; token: string }[] = [];
  const state = { hang: false, status: 0, open: 0, most: 0, delayMs: 0 };

  const answer: RequestListener = async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://gitlab.test');
    const token = String(request.headers['private-token'] ?? '');
    seen.push({ path: url.pathname, token });
    const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { 'content-type': 'application/json', ...headers });
      response.end(JSON.stringify(body));
    };
    if (state.hang) return;
    state.open += 1;
    state.most = Math.max(state.most, state.open);
    if (state.delayMs) await new Promise((done) => setTimeout(done, state.delayMs));
    state.open -= 1;
    if (state.status) return send(state.status, { message: 'no' });
    const known = tokens.get(token);
    if (!known) return send(401, { message: '401 Unauthorized' });
    const path = url.pathname.replace(/^\/api\/v4/, '');
    if (path === '/personal_access_tokens/self') {
      return send(200, { scopes: known.scopes, expires_at: known.expiresAt ?? null, active: true });
    }
    if (!known.scopes.some((scope) => scope === 'read_api' || scope === 'api')) {
      return send(403, { error: 'insufficient_scope' });
    }
    if (path === '/projects')
      return send(
        200,
        known.projects.slice(0, 1).map((id) => ({ id })),
      );
    if (path === '/merge_requests') {
      const text = (url.searchParams.get('search') ?? '').toLowerCase();
      const size = Number(url.searchParams.get('per_page') ?? 20);
      const page = Number(url.searchParams.get('page') ?? 1);
      const all = [...requests].filter(
        ([name, one]) =>
          url.searchParams.get('scope') === 'all' &&
          url.searchParams.get('in') === 'title' &&
          known.projects.includes(name.split('!')[0]) &&
          (one.state ?? 'opened') === url.searchParams.get('state') &&
          (one.title ?? '').toLowerCase().includes(text),
      );
      return send(
        200,
        all.slice((page - 1) * size, page * size).map(([name, one]) => ({
          title: one.title,
          state: one.state ?? 'opened',
          web_url: `https://another-name.test/${name}`,
          references: { full: name },
        })),
        { 'x-next-page': page * size < all.length ? String(page + 1) : '' },
      );
    }
    const found = /^\/projects\/([^/]+)\/merge_requests\/(\d+)(\/\w+)?$/.exec(path);
    if (!found) return send(404, { message: '404 Not Found' });
    const project = decodeURIComponent(found[1]);
    const elsewhere = moved.get(project);
    if (elsewhere) {
      return send(
        301,
        {},
        { location: `${elsewhere}${path.slice(`/projects/${found[1]}`.length)}` },
      );
    }
    const one = known.projects.includes(project) && requests.get(`${project}!${found[2]}`);
    if (!one) return send(404, { message: '404 Not Found' });
    if (!found[3]) {
      return send(200, {
        iid: Number(found[2]),
        title: one.title ?? 'SECRET TITLE',
        source_branch: one.branch ?? 'feature',
        description: 'SECRET DESCRIPTION',
        state: one.state ?? 'opened',
        draft: one.draft ?? false,
        has_conflicts: one.conflicts ?? false,
        detailed_merge_status: one.mergeStatus ?? 'mergeable',
        head_pipeline: one.pipeline ? { id: 1, status: one.pipeline } : null,
      });
    }
    if (found[3] === '/discussions') {
      const size = Number(url.searchParams.get('per_page') ?? 20);
      const page = Number(url.searchParams.get('page') ?? 1);
      const all = one.threads ?? [];
      const threads = all.slice((page - 1) * size, page * size).map((resolved, index) => ({
        id: `${page}-${index}`,
        notes: [{ body: 'SECRET THREAD', resolvable: true, resolved }],
      }));
      // What GitLab writes itself: "changed the description".
      if (page === 1)
        threads.push({ id: 's', notes: [{ system: true, resolvable: false }] } as never);
      return send(200, threads, {
        'x-next-page': page * size < all.length ? String(page + 1) : '',
      });
    }
    if (found[3] === '/approvals') return send(200, { approvals_left: one.approvalsLeft ?? 0 });
    if (found[3] === '/reviewers') {
      return send(
        200,
        (one.changesRequestedBy ?? []).map((name) => ({
          user: { name },
          state: 'requested_changes',
        })),
      );
    }
    return send(404, {});
  };
  const server = tls ? createTlsServer(tls, answer) : createServer(answer);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const url = `${tls ? 'https' : 'http'}://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    tokens,
    requests,
    moved,
    seen,
    state,
    async stop() {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}
