/**
 * Which marking a demo has, and what is warned about.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/classification/marking.verify.ts
 */
import {
  bannerOf,
  COMMON_MARKINGS,
  markingColors,
  markingFilePrefix,
  markingOf,
  markingWarnings,
  normalizeMarking,
  UNCHECKED_MARKING,
  type WorkspaceMarking,
} from './marking.ts';

let failures = 0;
function check(condition: boolean, message: string) {
  console.log(`${condition ? '  ok' : 'FAIL'}: ${message}`);
  if (!condition) failures++;
}

const cui: WorkspaceMarking = { status: 'known', marking: 'CUI' };
const unknown: WorkspaceMarking = { status: 'unknown' };
const alone: WorkspaceMarking = { status: 'none' };
const demo = (classification?: string, title = 'Demo') => ({
  id: title,
  title,
  ...(classification === undefined ? {} : { classification }),
});

console.log('Which marking a demo has');
check(markingOf(demo(), cui) === 'CUI', "a demo that says nothing has the workspace's");
check(markingOf(demo('SECRET'), cui) === 'SECRET', 'its own comes first');
check(markingOf(demo(''), cui) === '', 'and "no marking" is not the same as saying nothing');
check(markingOf(demo(), alone) === '', 'outside a workspace there is none to inherit');
check(
  markingOf(demo(), unknown) === null && bannerOf(demo(), unknown) === UNCHECKED_MARKING,
  'one that could not be checked says so in the banner',
);
check(bannerOf(demo('CUI'), unknown) === 'CUI', 'which a demo with its own does not need');
check(normalizeMarking('  cui//sp-prvcy\n basic ') === 'CUI//SP-PRVCY BASIC', 'one line, capitals');

console.log('Colors');
const purple = markingColors('CUI').background;
check(markingColors('CUI//SP-PRVCY').background === purple, 'categories keep the color');
check(markingColors('TS/SCI').background === markingColors('TOP SECRET//SCI').background, 'TS/SCI');
check(
  markingColors('TOP SECRET//NOFORN').background !== markingColors('TS/SCI').background,
  'top secret on its own is not SCI',
);
check(
  new Set([...COMMON_MARKINGS, 'ACME INTERNAL'].map((m) => markingColors(m).background)).size ===
    COMMON_MARKINGS.length + 1,
  "each has its own, and an organization's own marking is gray",
);
check(
  markingColors('SECRETARIAT').background === markingColors('ACME INTERNAL').background,
  'a word that only starts like one is not one',
);

console.log('Warnings');
const says = (
  own: string | undefined,
  workspace: WorkspaceMarking = cui,
  linked: ReturnType<typeof demo>[] = [],
) => markingWarnings(demo(own), linked, workspace).join(' ');
check(says(undefined) === '' && says('CUI') === '', 'none for the workspace marking');
check(says('SECRET') === '' && says('CUI//SP-PRVCY') === '', 'none for one as high, or higher');
check(says('').includes('no marking'), 'no marking in a marked workspace');
check(says('UNCLASSIFIED').includes('UNCLASSIFIED'), 'a lower one');
check(says('ACME INTERNAL') !== '', 'one that cannot be compared');
check(says(undefined, alone) === '' && says('', alone) === '', 'none outside a workspace');
check(says(undefined, unknown).includes("couldn't be checked"), 'one that could not be checked');
check(says('CUI', unknown) === '', 'unless the demo has its own');
check(
  says(undefined, { status: 'known', marking: 'CUI', isStale: true }).includes('last one known'),
  'and one that is only remembered',
);
check(
  says(undefined, cui, [demo('SECRET', 'Sign-in'), demo(undefined, 'Same')]).includes('Sign-in') &&
    !says(undefined, cui, [demo(undefined, 'Same')]),
  'a linked demo that is marked differently, and not one that is the same',
);

console.log('File names');
check(markingFilePrefix('CUI//SP-PRVCY') === 'CUI-SP-PRVCY_', 'safe in a file name');
check(markingFilePrefix('') === '' && markingFilePrefix('//') === '', 'nothing for none');

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
if (failures > 0) throw new Error(`${failures} test(s) failed`);
