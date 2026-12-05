import { Download, RotateCcw, Upload } from 'lucide-react';
import { DEFAULT_SRD_TEMPLATE } from '../../domain/srd/srdTemplatePresets';
import { Button } from '../../common/components/button/Button';
import type { SrdViewState } from './useSrdView';

/**
 * Importing and exporting the template configuration as JSON.
 *
 * Its props are exactly the SRD view state it reads. Not memoized: it
 * re-renders whenever the view does, at the cost of one function call.
 */
export function SrdTemplateJsonControls({
  fileInputRef,
  handleSelectPreset,
  handleExportTemplateJson,
  handleImportTemplateJson,
}: Pick<
  SrdViewState,
  'fileInputRef' | 'handleSelectPreset' | 'handleExportTemplateJson' | 'handleImportTemplateJson'
>) {
  return (
    <div className="srd-sidebar__profile-actions">
      <Button
        variant="secondary"
        size="sm"
        iconOnly
        onClick={handleExportTemplateJson}
        title="Save this template configuration as a JSON file"
        aria-label="Save template as JSON"
        icon={<Download size={14} />}
      />
      <Button
        variant="secondary"
        size="sm"
        iconOnly
        onClick={() => fileInputRef.current?.click()}
        title="Load a template configuration from a JSON file"
        aria-label="Load template from JSON"
        icon={<Upload size={14} />}
      />
      <Button
        variant="secondary"
        size="sm"
        iconOnly
        onClick={() => handleSelectPreset(DEFAULT_SRD_TEMPLATE.id)}
        title="Reset to the default template"
        aria-label="Reset to the default template"
        icon={<RotateCcw size={14} />}
      />
      <input
        type="file"
        ref={fileInputRef}
        style={{ display: 'none' }}
        accept=".json"
        onChange={handleImportTemplateJson}
      />
    </div>
  );
}
