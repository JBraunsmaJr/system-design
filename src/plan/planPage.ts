/** Where a workspace's plan page is, from the editor or from itself. */
export function workspacePlanUrl(workspaceId: string): string {
  return `${import.meta.env.BASE_URL}plan.html?workspace=${encodeURIComponent(workspaceId)}`;
}

/** The workspace the page was opened for, or null. */
export function workspaceFromLocation(search: string): string | null {
  const id = new URLSearchParams(search).get('workspace');
  return id && id.trim() !== '' ? id : null;
}
