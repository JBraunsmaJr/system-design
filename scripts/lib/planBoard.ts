import type { Page } from 'playwright';

/** Shows the finished cards of sprints that are over, which the board folds
 * into a count. */
export async function showFinished(page: Page) {
  const folded = page.locator('.pi-board-column__done[aria-expanded="false"]');
  while ((await folded.count()) > 0) await folded.first().click();
}
