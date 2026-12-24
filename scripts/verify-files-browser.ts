/**
 * Attached files, and videos in demos, in a real browser (docs/store-images.md):
 *
 *  - a file of any kind is dropped on or attached to a description and a
 *    comment, downloads as it was, and is only named in an export;
 *  - a slide takes none; a demo takes a video, plays it when presenting, and
 *    an MP4 export plays it too, with its sound;
 *  - in a workspace files are kept by the store, and someone who may only
 *    view can download them.
 *
 * Run with: npx tsx scripts/verify-files-browser.ts
 * FILES_OUT names a directory to save screenshots in.
 */
import { type Browser, chromium, type Locator, type Page } from 'playwright';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type DevServers, startDevServers } from './lib/devServers';
import { ADMIN_GROUP, startImageStore } from './lib/imageStoreServer';
import { createWorkspace, openLocationMenu, showWorkspace } from './lib/locationMenu';

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function eventually(test: () => Promise<boolean>, timeoutMs = 20000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await test().catch(() => false)) return true;
    if (Date.now() > deadline) return false;
    await sleep(150);
  }
}

const OUT = process.env.FILES_OUT;
const work = mkdtempSync(join(tmpdir(), 'files-'));
const FILE = join(work, 'files.json');
{
  const file = JSON.parse(readFileSync('fixtures/schema-0.10.json', 'utf8'));
  file.title = 'File Notes';
  file.requirements.comments = [];
  file.requirements.items = file.requirements.items.filter(
    (item: { id: string }) => item.id !== 'OBJ-1',
  );
  file.demos = undefined;
  file.demoMedia = undefined;
  writeFileSync(FILE, JSON.stringify(file));
}

async function run() {
  let servers: DevServers | undefined;
  let browser: Browser | undefined;
  let store: Awaited<ReturnType<typeof startImageStore>> | undefined;
  try {
    servers = await startDevServers({ vitePort: 5281, signalingPort: 14567, quiet: true });
    browser = await chromium.launch({ headless: true });
    const appOrigin = servers.appUrl;
    store = await startImageStore(appOrigin);
    const theStore = store;

    const ready = (page: Page) =>
      page.waitForFunction("typeof window.__PERF__?.loadFixture === 'function'", null, {
        timeout: 20000,
      });
    const openBrowser = async (withStore: boolean): Promise<Page> => {
      const context = await browser!.newContext({ viewport: { width: 1440, height: 900 } });
      if (withStore) {
        await context.addInitScript({
          content: `window.__APP_CONFIG__ = Object.assign({}, window.__APP_CONFIG__, { STORE_URL: ${JSON.stringify(theStore.origin)}, RELAY: ${JSON.stringify(servers!.relayUrl)} });`,
        });
      }
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      page.on('pageerror', (error) => check(false, `page threw: ${error.message}`));
      await page.goto(`${appOrigin}/system-design/`);
      await ready(page);
      return page;
    };
    const signInAs = async (page: Page, subject: string, groups: string[]) => {
      theStore.idp.setSubject(subject, subject[0].toUpperCase() + subject.slice(1));
      theStore.idp.setClaims({ groups });
      await openLocationMenu(page);
      await Promise.all([page.waitForNavigation(), page.click('.trusted-workspace__sign-in')]);
      await ready(page);
    };
    const shot = async (page: Page, name: string) => {
      if (OUT) await page.screenshot({ path: join(OUT, `files-${name}.png`) });
    };
    const openFile = async (page: Page, path: string) => {
      await page.setInputFiles('input[type="file"][accept^="application/json"]', path);
      await page.waitForSelector('.react-flow__node');
    };
    const toRequirements = async (page: Page) => {
      await page.click('button[title^="Requirements"]');
      await page.waitForSelector('.requirements-view__search-input');
      await page.click('button:has(span:text-is("Cards"))');
      await page.waitForSelector('[data-requirement-id]');
    };
    const card = (page: Page, id: string) => page.locator(`[data-requirement-id="${id}"]`).first();
    const edit = async (page: Page, id: string) => {
      await card(page, id)
        .locator('.requirement-card__body-wrap')
        .dblclick({ position: { x: 5, y: 5 } });
      const area = card(page, id).locator('.requirement-editor__textarea');
      await area.waitFor();
      await area.press('Control+End');
      return area;
    };
    const drop = async (page: Page, area: Locator, name: string, bytes: Buffer, type = '') => {
      const data = await page.evaluateHandle(
        ([base64, called, mime]) => {
          const transfer = new DataTransfer();
          const raw = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
          transfer.items.add(new File([raw], called, { type: mime }));
          return transfer;
        },
        [bytes.toString('base64'), name, type] as const,
      );
      await area.evaluate((element, transfer) => {
        element.dispatchEvent(
          new DragEvent('drop', {
            bubbles: true,
            cancelable: true,
            dataTransfer: transfer as DataTransfer,
          }),
        );
      }, data);
    };
    const choose = async (page: Page, button: Locator, name: string, bytes: Buffer, type = '') => {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()]);
      await chooser.setFiles({ name, mimeType: type, buffer: bytes });
    };
    const has = (area: Locator, text: RegExp) =>
      eventually(async () => text.test(await area.inputValue()));
    const downloaded = async (page: Page, click: () => Promise<void>) => {
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 60000 }),
        click(),
      ]);
      return {
        name: download.suggestedFilename(),
        bytes: readFileSync((await download.path())!),
      };
    };
    const chip = (page: Page, id: string, name: string) =>
      card(page, id).locator(`.requirement-body .attached-file:has-text("${name}")`);

    // --- Descriptions and comments -----------------------------------------------------
    console.log('=== With no store ===');
    const solo = await openBrowser(false);
    await openFile(solo, FILE);
    await toRequirements(solo);
    const log = Buffer.from('12:00 it broke\n'.repeat(200));
    const page = Buffer.from('<!doctype html><script>window.opened = true</script>');
    const area = await edit(solo, 'REQ-1');
    await drop(solo, area, 'Run [7].log', log, 'text/plain');
    check(
      await has(area, /(?<!!)\[Run 7\.log\]\(attachment:[0-9a-f]{64} "3 KB"\)/),
      `a dropped file is attached by its name, with its size`,
    );
    await area.press('End');
    await area.press('Enter');
    await choose(
      solo,
      card(solo, 'REQ-1').locator('.markdown-toolbar button[aria-label="Attach a file"]'),
      'report_1.html',
      page,
      'text/html',
    );
    check(await has(area, /\[report_1\.html\]\(attachment:/), 'and so is a chosen one');
    await area.press('Escape');
    await chip(solo, 'REQ-1', 'Run 7').waitFor();
    await shot(solo, '01-shown');
    const gotLog = await downloaded(solo, () => chip(solo, 'REQ-1', 'Run 7').click());
    check(
      gotLog.name === 'Run 7.log' && gotLog.bytes.equals(log),
      `clicking it downloads it as it was (${gotLog.name})`,
    );
    const gotPage = await downloaded(solo, () => chip(solo, 'REQ-1', 'report_1').click());
    check(
      gotPage.name === 'report_1.html' &&
        gotPage.bytes.equals(page) &&
        solo.context().pages().length === 1,
      'an HTML file is downloaded too, and not opened',
    );

    const composer = card(solo, 'REQ-1').locator('.item-comments__composer textarea').last();
    if ((await composer.count()) === 0) {
      await card(solo, 'REQ-1').locator('button[aria-label*="omment"]').first().click();
    }
    await composer.click();
    await drop(solo, composer, 'trace.zip', log);
    check(await has(composer, /\[trace\.zip\]\(attachment:/), 'a comment takes one');
    await composer.press('Control+Enter');
    const inComment = solo.locator('.item-comments__thread .attached-file:has-text("trace.zip")');
    await inComment.waitFor();
    check(
      (await downloaded(solo, () => inComment.click())).name === 'trace.zip',
      'and it downloads from there',
    );
    await drop(solo, composer, 'huge.bin', Buffer.alloc(1024 * 1024 + 1, 1));
    check(
      await eventually(async () => /limited to 1 MB/.test(await solo.locator('body').innerText())),
      'one too large to keep in the document is refused, and says so',
    );
    await shot(solo, '02-comment');

    // --- Exports --------------------------------------------------------------------------
    await solo.click('button[title^="Solution Requirement Document"]');
    await solo.waitForSelector('.srd-pdf-preview__pages canvas', { timeout: 60000 });
    const markdown = solo.waitForEvent('download', { timeout: 60000 });
    await solo.click('button:has-text("Export Markdown")');
    const option = solo.locator('.markdown-images__option:has-text("One")').first();
    await option.click({ timeout: 5000 }).catch(() => {});
    const md = readFileSync((await (await markdown).path())!, 'utf8');
    check(
      md.includes('Run 7.log (attached file)') && !md.includes('attachment:'),
      'an export names the files and does not have them',
    );

    // --- Demos ------------------------------------------------------------------------------
    console.log('\n=== A video in a demo ===');
    // Red for its first second and blue after, with a 440 Hz tone, recorded in the page.
    const webm = Buffer.from(
      await solo.evaluate(async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 180;
        const context = canvas.getContext('2d')!;
        const audio = new AudioContext();
        await audio.resume();
        const tone = new OscillatorNode(audio, { frequency: 440 });
        const recorded = audio.createMediaStreamDestination();
        tone.connect(new GainNode(audio, { gain: 0.5 })).connect(recorded);
        tone.start();
        const stream = canvas.captureStream(25);
        stream.addTrack(recorded.stream.getAudioTracks()[0]);
        const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
        const parts: Blob[] = [];
        recorder.ondataavailable = (event) => parts.push(event.data);
        const stopped = new Promise((done) => (recorder.onstop = done));
        const began = performance.now();
        const timer = setInterval(() => {
          context.fillStyle = performance.now() - began < 1000 ? '#ff0000' : '#0000ff';
          context.fillRect(0, 0, 320, 180);
        }, 20);
        recorder.start();
        await new Promise((done) => setTimeout(done, 4500));
        recorder.stop();
        await stopped;
        clearInterval(timer);
        await audio.close();
        const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
        let binary = '';
        for (const byte of bytes) binary += String.fromCharCode(byte);
        return btoa(binary);
      }),
      'base64',
    );
    await solo.click('button[title^="Demos"]');
    await solo.click('button:has-text("New demo")');
    await solo.click('.demos-add button:has-text("Slide")');
    const slide = solo.locator('.demo-editor textarea').first();
    await slide.waitFor();
    await drop(solo, slide, 'run.log', log);
    check(
      (await eventually(async () =>
        /run\.log was not added/.test(await solo.locator('body').innerText()),
      )) && !/attachment/.test(await slide.inputValue()),
      'a slide takes images and no other file',
    );
    await solo.click('.demos-add button:has-text("Image or video")');
    const pick = solo.locator('.demo-editor button:has-text("Choose image or video")');
    await choose(solo, pick, 'not-really.mp4', log, 'video/mp4');
    check(
      await eventually(
        async () => /video cannot be added/.test(await solo.locator('body').innerText()),
        25000,
      ),
      'what cannot be played is refused',
    );
    await choose(solo, pick, 'Run.webm', webm, 'video/webm');
    const preview = solo.locator('.demos-preview video');
    await preview.waitFor();
    check(
      await preview.evaluate((v) => (v as HTMLVideoElement).paused),
      'a video is in the preview, waiting to be played',
    );
    await shot(solo, '03-editor');
    await solo.click('button:has-text("Present")');
    const presented = solo.locator('.demo-player video');
    await presented.waitFor();
    check(
      await eventually(async () =>
        presented.evaluate((v) => (v as HTMLVideoElement).currentTime > 0.3),
      ),
      'and plays by itself when presenting',
    );
    await shot(solo, '04-presenting');
    await solo.keyboard.press('Escape');
    await solo.click('.demos-outline button:has-text("Export")');
    await solo.waitForSelector('.scenario-export');
    await solo.locator('.scenario-export').getByText('MP4', { exact: false }).first().click();
    await shot(solo, '05-export');
    const mp4 = await downloaded(solo, () =>
      solo.locator('button:text-is("Export")').last().click(),
    );
    const note = await solo.locator('.scenario-export').innerText();
    check(!/shown as a still/.test(note), 'an MP4 export can read the video');
    const colors = await solo.evaluate(async (base64) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const video = document.createElement('video');
      video.muted = true;
      video.src = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
      await new Promise((done) => (video.onloadeddata = done));
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [video.videoWidth, video.videoHeight];
      const context = canvas.getContext('2d')!;
      const seen: string[] = [];
      for (let at = 0.1; at < video.duration; at += 0.25) {
        video.currentTime = at;
        await new Promise((done) => (video.onseeked = done));
        context.drawImage(video, 0, 0);
        const [r, , b] = context.getImageData(canvas.width / 2, canvas.height * 0.4, 1, 1).data;
        seen.push(r > 180 && b < 80 ? 'red' : b > 180 && r < 80 ? 'blue' : '-');
      }
      return { seen, seconds: video.duration };
    }, mp4.bytes.toString('base64'));
    const sequence = colors.seen.filter((c, i, all) => c !== '-' && c !== all[i - 1]).join();
    const blues = colors.seen.filter((c) => c === 'blue').length * 0.25;
    check(
      sequence === 'red,blue' && blues > 2.5,
      `and plays it in place, to its end (${colors.seconds.toFixed(1)} s: ${colors.seen.join(' ')})`,
    );
    const heard = await solo.evaluate(async (base64) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const sound = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(bytes.buffer);
      const data = sound.getChannelData(0);
      // Loudness and pitch of each quarter of a second.
      const parts: { loud: number; pitch: number }[] = [];
      for (let from = 0; from + 12000 <= data.length; from += 12000) {
        let [sum, rises] = [0, 0];
        for (let i = from; i < from + 12000; i++) {
          sum += data[i] ** 2;
          if (i > from && data[i - 1] < 0 && data[i] >= 0) rises++;
        }
        parts.push({ loud: Math.sqrt(sum / 12000), pitch: rises * 4 });
      }
      return { parts, seconds: sound.duration };
    }, mp4.bytes.toString('base64'));
    const loud = heard.parts.map((part) => part.loud > 0.2);
    // The beats before and after the video are silent, the video is not.
    const [first, last] = [loud.indexOf(true), loud.lastIndexOf(true)];
    const firstRed = colors.seen.indexOf('red');
    check(
      first >= 0 &&
        Math.abs(first - firstRed) <= 1 &&
        last - first >= 15 &&
        loud.slice(first, last + 1).every(Boolean) &&
        heard.parts.slice(first + 1, last).every((part) => Math.abs(part.pitch - 440) <= 8),
      `with its sound, when it is on screen (${heard.parts.map((part) => (part.loud > 0.2 ? part.pitch : '-')).join(' ')})`,
    );
    check(
      Math.abs(heard.seconds - colors.seconds) < 0.1,
      `and the sound track is as long as the pictures (${heard.seconds.toFixed(2)} s)`,
    );
    await solo.locator('button:text-is("Close")').last().click();
    await sleep(1500);

    // --- A workspace ---------------------------------------------------------------------------
    console.log('\n=== In a workspace ===');
    await solo.click('button[title="Save"]');
    const saved = join(work, 'saved.json');
    const [saving] = await Promise.all([
      solo.waitForEvent('download'),
      solo.click('.markdown-images__option:has-text("One .json file")'),
    ]);
    await saving.saveAs(saved);
    const ada = await openBrowser(true);
    ada.on('dialog', (dialog) => void dialog.accept());
    await signInAs(ada, 'ada', [ADMIN_GROUP]);
    await createWorkspace(ada, 'Platform Team');
    await ada.keyboard.press('Escape');
    await openFile(ada, saved);
    await showWorkspace(ada, 'Platform Team');
    await Promise.all([ada.waitForNavigation(), ada.click('.trusted-workspace__add')]);
    await ready(ada);
    const D = new URL(ada.url()).searchParams.get('doc') ?? '';
    check(
      await eventually(async () => (await theStore.imageCount(D)) === 3),
      `its files and its video move to the store (${await theStore.imageCount(D)})`,
    );
    await toRequirements(ada);
    const large = Buffer.alloc(12 * 1024 * 1024, 'artifact ');
    const adding = await edit(ada, 'TICKET-1');
    await choose(
      ada,
      card(ada, 'TICKET-1').locator('.markdown-toolbar button[aria-label="Attach a file"]'),
      'artifacts.tar.gz',
      large,
    );
    check(
      await has(adding, /\[artifacts\.tar\.gz\]\(attachment:[0-9a-f]{64} "12 MB"\)/),
      'a file larger than any image goes there',
    );
    await adding.press('Escape');
    await sleep(2500);
    const plain = await downloaded(ada, () => ada.click('button[title="Save"]'));
    check(!plain.bytes.includes('base64'), 'saving to a file does not take them along');
    check(
      await eventually(async () =>
        /Saved without 4 attached files and videos/.test(await ada.locator('body').innerText()),
      ),
      'and says that they stay in the workspace',
    );

    const W = (await theStore.workspaces.listWorkspaces())[0].workspaceId;
    await theStore.workspaces.putGroupMapping({
      workspaceId: W,
      group: '/auditors',
      role: 'viewer',
      addedBy: null,
    });
    const vic = await openBrowser(true);
    await signInAs(vic, 'vic', ['/auditors']);
    await vic.goto(ada.url());
    await ready(vic);
    await toRequirements(vic);
    await chip(vic, 'TICKET-1', 'artifacts').waitFor();
    const got = await downloaded(vic, () => chip(vic, 'TICKET-1', 'artifacts').click());
    check(
      got.name === 'artifacts.tar.gz' && got.bytes.equals(large),
      'someone who may only view downloads it as it was',
    );
    check(
      (await vic.locator('button[aria-label="Attach a file"]').count()) === 0,
      'and is not offered to attach one',
    );
    await vic.click('button[title^="Demos"]');
    await vic.locator('.demos-preview').waitFor();
    await vic.locator('.demos-outline li').last().click();
    check(
      await eventually(async () =>
        vic
          .locator('.demos-preview video')
          .evaluate((v) => (v as HTMLVideoElement).readyState >= 2),
      ),
      'the demo has its video, from the store',
    );
    await shot(vic, '06-viewer');
    await vic.context().route(`${theStore.origin}/v2/**/files/*`, (route) => route.abort());
    await vic.click('button[title^="Requirements"]');
    await chip(vic, 'TICKET-1', 'artifacts').click();
    check(
      await eventually(async () =>
        /artifacts\.tar\.gz was not downloaded/.test(await vic.locator('body').innerText()),
      ),
      'out of reach, a click says why nothing was downloaded',
    );
  } finally {
    await browser?.close();
    servers?.stop();
    await store?.stop();
  }
  if (failures > 0) {
    console.error(`\n${failures} failed.`);
    process.exit(1);
  }
  console.log('\nAll file browser checks passed.');
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
