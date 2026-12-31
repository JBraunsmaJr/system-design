/** Counts how often each React component renders, by its name. How it does so
 * is said in measure-view-renders.ts. */

/* Runs in the page before any application script. Kept free of closures over
 * Node-side values: Playwright serializes it. */
export function installRenderHook() {
  // Fiber tags whose `type` is the user's component function or class.
  const COMPONENT_TAGS = new Set([0, 1, 11, 15]); // Function, Class, ForwardRef, SimpleMemo
  const PERFORMED_WORK = 1;
  const state = { commits: 0, lastCommitAt: 0, byComponent: {} as Record<string, number> };
  const ownName = (fiber: { tag: number; type: unknown }) => {
    const t = fiber.type as { displayName?: string; name?: string; render?: { name?: string } };
    const raw = (fiber.tag === 11 ? t?.render?.name : undefined) || t?.displayName || t?.name;
    // The bundler suffixes duplicate names ($1, $2) by module order, which a
    // file move can shift; the suffix is not part of the identity.
    return raw ? raw.replace(/\$\d+$/, '') : null;
  };
  type Fiber = {
    tag: number;
    type: unknown;
    flags: number;
    child: Fiber | null;
    sibling: Fiber | null;
    alternate: Fiber | null;
  };
  /** `owner` is the nearest named component above, so an anonymous component
   * is reported as Anonymous<Owner> rather than lumped with every other one. */
  const visit = (fiber: Fiber | null, owner: string) => {
    for (let f = fiber; f; f = f.sibling) {
      const isComponent = COMPONENT_TAGS.has(f.tag);
      const named = isComponent ? ownName(f) : null;
      if (isComponent && (f.flags & PERFORMED_WORK) !== 0) {
        const name = named ?? `Anonymous<${owner}>`;
        state.byComponent[name] = (state.byComponent[name] ?? 0) + 1;
      }
      // A child pointer shared with the previous tree means React bailed out
      // of this whole subtree: nothing below it ran, and its flags are stale.
      if (f.alternate === null || f.child !== f.alternate.child) visit(f.child, named ?? owner);
    }
  };
  let nextId = 1;
  const renderers = new Map<number, unknown>();
  (window as unknown as Record<string, unknown>).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    isDisabled: false,
    renderers,
    inject(renderer: unknown) {
      const id = nextId++;
      renderers.set(id, renderer);
      return id;
    },
    onCommitFiberRoot(_id: number, root: { current: Fiber }) {
      state.commits++;
      state.lastCommitAt = performance.now();
      visit(root.current, 'Root');
    },
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    checkDCE() {},
  };
  (window as unknown as Record<string, unknown>).__RENDER_CENSUS__ = {
    reset() {
      state.commits = 0;
      state.byComponent = {};
    },
    msSinceLastCommit() {
      return performance.now() - state.lastCommitAt;
    },
    read() {
      const byComponent = { ...state.byComponent };
      const renders = Object.values(byComponent).reduce((a, b) => a + b, 0);
      return { commits: state.commits, renders, byComponent };
    },
  };
}
