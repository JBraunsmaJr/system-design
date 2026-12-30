/** Run with: npx tsx src/domain/requirements/ticketPrefix.verify.ts */
import { suggestTicketPrefix } from './ticketPrefix.ts';

const cases: [string, string][] = [
  ['Attack Response', 'AR'],
  ['Platform', 'PLAT'],
  ['  platform   core team ', 'PCT'],
  ['Équipe Réseau', 'ER'],
  ['R&D', 'RD'],
  ['2nd Line Support', 'LS'],
  ['X', ''],
  ['42', ''],
  ['', ''],
];
const wrong = cases.filter(([name, prefix]) => suggestTicketPrefix(name) !== prefix);
if (wrong.length > 0) {
  throw new Error(
    wrong
      .map(([name, prefix]) => `"${name}" is ${suggestTicketPrefix(name)}, not ${prefix}`)
      .join('; '),
  );
}
console.log('  ✓ a prefix is suggested from a name, or none');
