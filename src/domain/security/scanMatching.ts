/**
 * Which service a scan is of, by the name of what was scanned.
 *
 * Pure: no React, no store.
 */

export interface ArtifactName {
  /** Without tag or digest: "host:5000/acme/orders". */
  name: string;
  tag?: string;
  digest?: string;
}

/** Takes an image reference apart. A port is told from a tag by the path
 * that follows it: host:5000/app has no tag, app:5000 does. */
export function splitArtifact(reference: string): ArtifactName {
  const [named, digest] = reference.trim().split('@', 2);
  const colon = named.lastIndexOf(':');
  // A Windows path's drive is not a tag either.
  const hasTag = colon > 1 && !/[/\\]/.test(named.slice(colon));
  return {
    name: hasTag ? named.slice(0, colon) : named,
    ...(hasTag && named.slice(colon + 1) ? { tag: named.slice(colon + 1) } : {}),
    ...(digest ? { digest } : {}),
  };
}

/**
 * An artifact's name as an alias is kept and looked up, or empty for one
 * that says nothing about what it is: scanning a folder calls it ".".
 */
export function aliasOf(reference: string): string {
  const name = splitArtifact(reference)
    .name.toLowerCase()
    .replace(/[/\\]+$/, '');
  return /[a-z0-9]/.test(name) ? name : '';
}

/** The last part of the name: what a service made from it is called. */
export const suggestServiceName = (reference: string): string =>
  splitArtifact(reference)
    .name.replace(/[/\\]+$/, '')
    .split(/[/\\]/)
    .pop()!
    .replace(/^\.+$/, '');

export const matchService = (
  aliases: ReadonlyMap<string, string>,
  reference: string,
): string | undefined => aliases.get(aliasOf(reference));
