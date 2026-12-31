/**
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/srdTemplatePresets.verify.ts
 */
import {
  BUILTIN_SRD_TEMPLATES,
  DEFAULT_SRD_TEMPLATE,
  ENTERPRISE_FORMAL_TEMPLATE,
  cloneTemplateConfig,
  serializeTemplateConfig,
  parseTemplateConfig,
} from './srdTemplatePresets';
import { hasOwnBanner, srdPdfFileName } from './srdFileNames';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`ok: ${message}`);
  } else {
    failures++;
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1;
    console.error(`FAIL: ${message}`);
  }
}

console.log('Testing SRD Template Presets & Serialization...');

// --- Test 1: Preset availability ---
{
  assert(BUILTIN_SRD_TEMPLATES.length === 3, '3 built-in templates available');
  const ids = BUILTIN_SRD_TEMPLATES.map((t) => t.id);
  assert(ids.includes('enterprise_formal'), 'Includes Enterprise Formal');
  assert(ids.includes('agile_engineering'), 'Includes Agile Engineering');
  assert(ids.includes('executive_summary'), 'Includes Executive Summary');

  console.log('✓ Test 1: Built-in presets verified');
}

// --- Test 2: Serialization and Deserialization Round-trip ---
{
  const cloned = cloneTemplateConfig(ENTERPRISE_FORMAL_TEMPLATE);
  cloned.name = 'Custom Corporate SRD';
  cloned.requirementsLayout = 'list';
  cloned.includeComponentTable = true;
  cloned.includeConnectionsTable = true;
  cloned.theme.primaryColor = '#059669';

  const json = serializeTemplateConfig(cloned);
  const restored = parseTemplateConfig(json);

  assert(restored.name === 'Custom Corporate SRD', 'Restored name matches');
  assert(restored.requirementsLayout === 'list', 'Restored requirementsLayout matches');
  assert(restored.includeComponentTable === true, 'Restored includeComponentTable matches');
  assert(restored.includeConnectionsTable === true, 'Restored includeConnectionsTable matches');
  assert(restored.theme.primaryColor === '#059669', 'Restored theme color matches');
  assert(restored.sections.length === 5, 'Restored all sections');

  console.log('✓ Test 2: Serialization round-trip passed');
}

// --- Test 3: Invalid JSON rejection ---
{
  let errorThrown = false;
  try {
    parseTemplateConfig('{"invalid": true}');
  } catch {
    errorThrown = true;
  }
  assert(errorThrown, 'Invalid schema threw an error');

  console.log('✓ Test 3: Invalid JSON rejection passed');
}

// --- Test 4: Classification ---
{
  const withBanner = (classificationBanner: string) => ({
    ...DEFAULT_SRD_TEMPLATE,
    headersAndFooters: { ...DEFAULT_SRD_TEMPLATE.headersAndFooters, classificationBanner },
  });
  assert(
    !hasOwnBanner(DEFAULT_SRD_TEMPLATE) && !hasOwnBanner(withBanner(' ')),
    "a template's own filler is not a banner somebody chose, and neither is a blank one",
  );
  assert(hasOwnBanner(withBanner('SECRET')), 'one that was typed is');
  const data = { metadata: { title: 'Sign in', version: '1.0' } } as never;
  assert(
    srdPdfFileName(data, 'CUI') === 'CUI_srd-sign-in-v1-0.pdf' &&
      srdPdfFileName(data) === 'srd-sign-in-v1-0.pdf',
    "the workspace's classification is in the file's name",
  );

  console.log('✓ Test 4: Classification passed');
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
} else {
  console.log('All srdTemplatePresets tests passed successfully!\n');
}
