/**
 * Images in text and in saved files: how text names one, which a file
 * carries, and that a zip gives back what went into it.
 *
 * Run with: npx tsx src/domain/images/images.verify.ts
 */
import { unzipSync } from 'fflate';
import { type DiagramFile, parseDiagramFile, toDiagramFile } from '../canvas/serialization.ts';
import { bytesToDataUrl, hashBytes } from '../demos/demoMedia.ts';
import type { DemosDocument } from '../demos/demoTypes.ts';
import { EMPTY_REQUIREMENTS_DOCUMENT } from '../requirements/requirementsTypes.ts';
import {
  hasImages,
  imagesNotIn,
  readSavedFile,
  withImages,
  zipSavedFile,
} from '../storage/savedFile.ts';
import { EMPTY_TEAM_DOCUMENT } from '../timeline/teamTypes.ts';
import type { DocumentImage } from './documentImages.ts';
import {
  excerptWithImageNames,
  imageHashesIn,
  imageHashOf,
  imageMarkdown,
  imageNameFrom,
  imageSegments,
  withImageNames,
} from './imageText.ts';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

const image = async (seed: number): Promise<DocumentImage> => {
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, seed, 1, 2]);
  return {
    id: await hashBytes(bytes),
    name: 'shot.png',
    mimeType: 'image/png',
    size: bytes.length,
    dataUrl: bytesToDataUrl(bytes, 'image/png'),
  };
};

async function run() {
  const [a, b, c, unused] = await Promise.all([image(1), image(2), image(3), image(4)]);

  console.log('=== Text ===');
  assert(imageHashOf(`image:${a.id}`) === a.id, 'an address of an image gives its hash');
  assert(
    imageHashOf('image:abc') === null &&
      imageHashOf('https://x.test/a.png') === null &&
      imageHashOf(undefined) === null,
    'any other address does not',
  );
  assert(
    imageNameFrom('Login [new] #REQ-3!.PNG') === 'Login new REQ-3',
    `a name keeps nothing Markdown or a reference would read (${imageNameFrom('Login [new] #REQ-3!.PNG')})`,
  );
  assert(imageNameFrom('.png') === 'image', 'a file with no name of its own is called image');
  const text = `Before ${imageMarkdown('one', a.id)} and\n${imageMarkdown('two', b.id)}${imageMarkdown('one', a.id)}`;
  assert(imageHashesIn(text).join() === [a.id, b.id].join(), 'each image is found once, in order');
  assert(
    JSON.stringify(imageSegments(text)) ===
      JSON.stringify([
        { text: 'Before ' },
        { image: a.id, name: 'one' },
        { text: ' and\n' },
        { image: b.id, name: 'two' },
        { image: a.id, name: 'one' },
      ]),
    'text is cut where it shows one',
  );
  assert(withImageNames(text) === 'Before [one] and\n[two][one]', 'or has their names instead');

  assert(
    excerptWithImageNames(`See ${imageMarkdown('Login', a.id)}`.slice(0, 40)) === 'See [Login]',
    'also where the text was cut off in the middle of one',
  );

  console.log('\n=== A file ===');
  const requirements = {
    ...EMPTY_REQUIREMENTS_DOCUMENT,
    items: [
      { id: 'REQ-1', typeId: 'requirement', title: 'T', body: imageMarkdown('Login page', a.id) },
      { id: 'REQ-2', typeId: 'requirement', title: 'T', body: imageMarkdown('Login page', b.id) },
    ],
  };
  const demos: DemosDocument = {
    demos: [
      {
        id: 'd1',
        title: 'Demo',
        createdAt: new Date(0).toISOString(),
        segments: [{ id: 's1', title: '', kind: 'image', mediaId: c.id }],
      },
    ],
    // As the store keeps it: known, and without its bytes.
    media: { [c.id]: { id: c.id, name: 'c.png', mimeType: c.mimeType, size: c.size } },
    feedback: [],
  };
  const make = (images: Record<string, DocumentImage>) =>
    toDiagramFile(
      'My Doc',
      [],
      [],
      [],
      requirements,
      [],
      EMPTY_TEAM_DOCUMENT,
      [],
      undefined,
      demos,
      images,
    );
  const file = make({ [a.id]: a, [unused.id]: unused });
  assert(
    Object.keys(file.images ?? {}).join() === a.id,
    'it carries the images its text shows, and no others',
  );
  assert(!('images' in make({})), 'and says nothing of images when it has none');
  assert(
    imagesNotIn(file).sort().join() === [b.id, c.id].sort().join(),
    'the ones only a store has are known, in text and in demos',
  );
  const partly = withImages(file, new Map([[b.id, b.dataUrl]]));
  assert(
    imagesNotIn(partly).join() === c.id && partly.images?.[b.id]?.size === b.size,
    'one that is fetched is written in; one that is not stays a reference',
  );
  const whole = withImages(partly, new Map([[c.id, c.dataUrl]]));
  assert(imagesNotIn(whole).length === 0 && hasImages(whole), 'with all of them it lacks nothing');

  const plain = (f: DiagramFile) =>
    JSON.stringify([f.images, f.demoMedia, f.requirements.items, f.demos]);
  const reopened = parseDiagramFile(JSON.stringify(whole));
  assert(plain(reopened) === plain(whole), 'saved as one .json, it opens as it was');
  assert(
    parseDiagramFile(JSON.stringify(partly)).demoMedia?.[c.id]?.dataUrl === undefined &&
      c.id in (parseDiagramFile(JSON.stringify(partly)).demoMedia ?? {}),
    'a reference to an image in a store survives a file too',
  );

  console.log('\n=== A zip ===');
  const zip = await zipSavedFile(whole, 'my-doc');
  const entries = unzipSync(zip);
  assert(
    Object.keys(entries).sort().join() ===
      [
        'my-doc/images/c.png',
        'my-doc/images/login-page-2.png',
        'my-doc/images/login-page.png',
        'my-doc/my-doc.json',
      ].join(),
    `it holds the document and its images, by name (${Object.keys(entries).join(', ')})`,
  );
  const json = new TextDecoder().decode(entries['my-doc/my-doc.json']);
  assert(!json.includes('base64'), 'the document in it has no image written in');
  const back = parseDiagramFile(await readSavedFile(zip));
  assert(plain(back) === plain(parseDiagramFile(JSON.stringify(whole))), 'it opens as it was');
  assert(
    (await readSavedFile(new TextEncoder().encode('{"a":1}'))) === '{"a":1}',
    'a .json is read as it is',
  );

  const { zipSync, strToU8 } = await import('fflate');
  const changed = zipSync({
    ...entries,
    'my-doc/images/c.png': new Uint8Array([1, 2, 3]),
    '__MACOSX/a.json': strToU8('{}'),
  });
  const tampered = parseDiagramFile(await readSavedFile(changed));
  assert(
    tampered.demoMedia?.[c.id]?.dataUrl === undefined && !!tampered.images?.[a.id],
    'an image that is not the one it is said to be is left out, and the rest are kept',
  );
  const refused = await readSavedFile(zipSync({ 'a.txt': strToU8('x') })).then(
    () => false,
    () => true,
  );
  assert(refused, 'a zip with no document in it is refused');

  if (failures > 0) {
    console.error(`\n${failures} failed.`);
    (globalThis as unknown as { process: { exit(code: number): never } }).process.exit(1);
  }
  console.log('\nAll image text and saved file checks passed.');
}

void run();
