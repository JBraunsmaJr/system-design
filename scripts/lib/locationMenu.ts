import type { Page } from 'playwright';

/**
 * Driving the toolbar breadcrumb's menu (LocationSwitcher) and the workspace
 * settings window it leads to, for the browser checks.
 */

const notLoading = (selector: string) => (page: Page) =>
  page.waitForFunction(
    (s) => document.querySelector(s)?.getAttribute('data-phase') !== 'loading',
    selector,
    { timeout: 20000 },
  );

/** Opens the menu at its first page: this browser and the workspaces. */
export async function openLocationMenu(page: Page) {
  // The trigger is behind the settings window while that is open.
  await closeWorkspaceSettings(page);
  if (!(await page.locator('.location-menu').count())) {
    await page.click('.location-switcher__trigger');
    await page.waitForSelector('.location-menu');
  }
  if (!(await page.locator('.location-menu [data-view="root"]').count())) {
    await page.click('.location-menu__back');
  }
  await page.waitForSelector('.location-menu [data-view="root"]');
  await notLoading('.location-menu [data-view="root"]')(page);
}

export async function closeLocationMenu(page: Page) {
  if (await page.locator('.location-menu').count()) {
    await page.keyboard.press('Escape');
    await page.waitForSelector('.location-menu', { state: 'detached' }).catch(() => {});
  }
}

/** The menu's first page: 'loading', 'ready', 'signed-out' or 'offline'. */
export async function locationMenuPhase(page: Page) {
  await openLocationMenu(page);
  return page.getAttribute('.location-menu [data-view="root"]', 'data-phase');
}

/** The names of the workspaces the menu lists, as shown. */
export async function listedWorkspaces(page: Page) {
  await openLocationMenu(page);
  return page.locator('.location-menu__workspace .location-menu__label').allTextContents();
}

/** Shows one workspace's documents in the menu. */
export async function showWorkspace(page: Page, name: string) {
  await openLocationMenu(page);
  await page.click(`.location-menu__workspace:has-text("${name}")`);
  await page.waitForSelector('.location-menu [data-view="workspace"]');
  await page.waitForFunction(
    () => !/Loading documents/.test(document.querySelector('.location-menu')?.textContent ?? ''),
    null,
    { timeout: 20000 },
  );
}

/** Creates a workspace from the menu, which then shows it. */
let created = 0;

/** Its tickets start with WORK, or for a later one WORK2 and so on: no two
 * workspaces can have the same. */
export async function createWorkspace(page: Page, name: string) {
  created += 1;
  await openLocationMenu(page);
  await page.click('.trusted-workspace__new');
  await page.fill('#trusted-workspace-name', name);
  await page.fill('.new-workspace-prefix input', created === 1 ? 'WORK' : `WORK${created}`);
  await page.click('.location-menu form button[type="submit"]');
  await page.waitForSelector('.location-menu [data-view="workspace"]');
}

export async function closeWorkspaceSettings(page: Page) {
  if (await page.locator('.workspace-settings').count()) {
    await page.keyboard.press('Escape');
    await page.waitForSelector('.workspace-settings', { state: 'detached' }).catch(() => {});
  }
}

export type SettingsSection = 'general' | 'members' | 'documents' | 'gitlab' | 'automation';

/** Turns to a section of the open settings window. */
export async function showSettings(page: Page, section: SettingsSection) {
  await page.click(`.workspace-settings__nav [data-section="${section}"]`);
}

/** Opens the settings window of a workspace, at one of its sections. */
export async function openWorkspaceSettings(page: Page, name: string, section?: SettingsSection) {
  // Counted first: asking for the text of something absent waits for it.
  const open = (await page.locator('.workspace-settings__name').count())
    ? await page.textContent('.workspace-settings__name')
    : null;
  if (open !== name) {
    await closeWorkspaceSettings(page);
    await showWorkspace(page, name);
    await page.click('.location-menu__settings');
    await page.waitForSelector('.trusted-workspace');
  }
  await notLoading('.trusted-workspace')(page);
  await page.waitForFunction(
    () =>
      !/Loading documents/.test(document.querySelector('.trusted-workspace')?.textContent ?? ''),
    null,
    { timeout: 20000 },
  );
  if (section) await showSettings(page, section);
}
