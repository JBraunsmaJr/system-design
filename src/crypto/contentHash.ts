/**
 * Content addressing: the SHA-256 of some bytes, as lowercase hex.
 *
 * Not encryption and not a secret - it names a piece of content by what it
 * contains, so the same bytes are stored once (demo images use it). It lives
 * here because this folder is the one place that touches Web Crypto (WS6-R1).
 */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
