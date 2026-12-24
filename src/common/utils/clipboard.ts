/**
 * Copies `text`, and says whether it was copied. Falls back to the older
 * way where the clipboard API is missing: browsers offer it only over HTTPS
 * and on localhost, and a deployment inside a network may be neither.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Refused: try the other way.
  }
  const holder = document.createElement('textarea');
  holder.value = text;
  holder.style.position = 'fixed';
  holder.style.opacity = '0';
  // Inside an open dialog if there is one, which keeps focus within itself.
  const parent = document.activeElement?.closest('[role="dialog"], dialog') ?? document.body;
  const focused = document.activeElement;
  parent.appendChild(holder);
  try {
    holder.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    holder.remove();
    if (focused instanceof HTMLElement) focused.focus();
  }
}
