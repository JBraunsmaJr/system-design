/**
 * Markdown exported with its pictures beside it.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/common/utils/markdownBundle.verify.ts
 */
import { strFromU8, unzipSync } from 'fflate';
import { extractImages, zipMarkdown } from './markdownBundle.ts';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`ok: ${message}`);
  else {
    failures++;
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1; // run-tests.ts reads the exit status
    console.error(`FAIL: ${message}`);
  }
}
const A = 'data:image/png;base64,AAEC';
const B = 'data:image/jpeg;base64,/9j/';
const paths = (markdown: string) =>
  extractImages(markdown)
    .images.map((image) => image.path)
    .join(' ');

const one = extractImages(`# Title\n\n![Login error (REQ-1)](${A})\n\nText.`);
assert(
  one.markdown === '# Title\n\n![Login error (REQ-1)](images/login-error-req-1.png)\n\nText.',
  'an embedded picture becomes a link to a file named after it',
);
assert([...one.images[0].bytes].join() === '0,1,2', 'which holds the picture');
assert(
  paths(`![a](${A}) and ![b](${B})`) === 'images/a.png images/b.jpg',
  'two on a line are two files, by type',
);
const twice = extractImages(`![a](${A})\n![other](${A})`);
assert(
  twice.images.length === 1 && twice.markdown === '![a](images/a.png)\n![other](images/a.png)',
  'a picture used twice is stored once',
);
assert(
  paths(`![a](${A})\n![A!](data:image/png;base64,AAED)\n![](data:image/png;base64,AAEE)`) ===
    'images/a.png images/a-2.png images/image.png',
  'names that clash are numbered, and one with no name is called image',
);
assert(
  extractImages(`![a](${A} "A title")`).markdown === '![a](images/a.png "A title")',
  'a title is kept',
);
const fenced = `\`\`\`\`md\n\`\`\`\n![a](${A})\n\`\`\`\`\n![b](${A})`;
assert(
  extractImages(fenced).markdown === `\`\`\`\`md\n\`\`\`\n![a](${A})\n\`\`\`\`\n![b](images/b.png)`,
  'a code block is left as written, up to its own closing fence',
);
const untouched = `![web](https://example.com/a.png) and ![bad](data:image/png;base64,A)`;
assert(
  extractImages(untouched).markdown === untouched && paths(untouched) === '',
  'a picture on the web, or one that cannot be read, stays as it is',
);

const files = unzipSync(await zipMarkdown(one, 'my-doc'));
assert(
  Object.keys(files).sort().join() === 'my-doc/images/login-error-req-1.png,my-doc/my-doc.md',
  'the zip has one folder, with the text and its pictures',
);
assert(strFromU8(files['my-doc/my-doc.md']) === one.markdown, 'and the text links to them');

if (failures > 0) console.error(`${failures} failure(s)`);
