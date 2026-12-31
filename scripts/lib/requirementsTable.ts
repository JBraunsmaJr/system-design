/**
 * The Requirements table, for the browser checks: an item is a row, and what
 * is in it is beneath the row once that is open. `within` is for when a
 * workspace's tickets are over a document's.
 */
import type { Page } from 'playwright';

const rowOf = (id: string, within: string) =>
  `${within} .requirements-table__row[data-requirement-id="${id}"]`;

export const itemRow = (page: Page, id: string, within = '') =>
  page.locator(rowOf(id, within)).first();

export const itemDetail = (page: Page, id: string, within = '') =>
  page.locator(`${rowOf(id, within)} + .requirements-table__detail`).first();

/** Opens the item if it is not open, and gives what is beneath its row. */
export async function openItem(page: Page, id: string, within = '') {
  const row = itemRow(page, id, within);
  await row.waitFor();
  if (!/is-expanded/.test((await row.getAttribute('class')) ?? '')) {
    await row.locator('.requirements-table__title').click();
  }
  const detail = itemDetail(page, id, within);
  await detail.waitFor();
  return detail;
}

/** Opens the item and starts writing its description. */
export async function editDescription(page: Page, id: string) {
  const detail = await openItem(page, id);
  await detail.locator('.requirement-item__edit, .requirement-item__write').first().click();
  const area = detail.locator('.requirement-editor__textarea');
  await area.waitFor();
  return area;
}

/** What each cell of a row says and where the words are, to the half pixel:
 * a row has to look the same before and after its menus are made. */
export const cellTexts = (page: Page, id: string, within = '') =>
  itemRow(page, id, within)
    .locator('[role="cell"]')
    .evaluateAll((cells) =>
      cells.map((cell) => {
        const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        const said: string[] = [];
        while (walker.nextNode()) {
          range.selectNodeContents(walker.currentNode);
          const { left, top, width } = range.getBoundingClientRect();
          const { color } = getComputedStyle(walker.currentNode.parentElement!);
          said.push(
            `${walker.currentNode.textContent} ${[left, top, width].map((n) => Math.round(n * 2) / 2).join()} ${color}`,
          );
        }
        return said.join(' | ');
      }),
    );
