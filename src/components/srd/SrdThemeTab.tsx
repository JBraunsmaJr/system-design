import { MenuPicker } from '../requirements/MenuPicker';
import type { SrdViewState } from './useSrdView';
import { SRD_TEMPLATE_CATALOG, templateThumbnailUrl } from '../../domain/srd/srdTemplateCatalog';

/**
 * The Theme tab: the template that draws the document, then its colors and
 * typography.
 *
 * Its props are exactly the SRD view state it reads. Not memoized: it
 * re-renders whenever the view does, at the cost of one function call.
 */
const FONT_OPTIONS = [
  { id: 'Inter, system-ui, sans-serif', label: 'Inter (Modern Sans)' },
  { id: "'JetBrains Mono', monospace", label: 'JetBrains Mono (Technical)' },
  { id: 'Georgia, serif', label: 'Georgia (Editorial Serif)' },
  { id: 'system-ui, -apple-system, sans-serif', label: 'System Native' },
];

const ORIENTATION_OPTIONS = [
  { id: 'portrait', label: 'Portrait' },
  { id: 'landscape', label: 'Landscape' },
];

export function SrdThemeTab({
  templateConfig,
  handleThemeChange,
  templateId,
  handleSelectTemplate,
}: Pick<
  SrdViewState,
  'templateConfig' | 'handleThemeChange' | 'templateId' | 'handleSelectTemplate'
>) {
  return (
    <div className="srd-sidebar__field-group">
      <div className="srd-sidebar__field">
        <span className="srd-sidebar__label" id="srd-template-label">
          Template
        </span>
        <div className="srd-template-picker" role="group" aria-labelledby="srd-template-label">
          {Object.values(SRD_TEMPLATE_CATALOG).map((template) => (
            <button
              key={template.id}
              type="button"
              className="srd-template-picker__option"
              aria-pressed={template.id === templateId}
              onClick={() => handleSelectTemplate(template.id)}
              title={template.description}
            >
              <img
                className="srd-template-picker__thumbnail"
                src={templateThumbnailUrl(template.id)}
                alt=""
                loading="lazy"
              />
              <span className="srd-template-picker__name">{template.name}</span>
              <span className="srd-template-picker__description">{template.description}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="srd-sidebar__field">
        <label className="srd-sidebar__label">Primary Brand Color</label>
        <div className="srd-sidebar__color-picker-row">
          <input
            type="color"
            className="srd-sidebar__color-input"
            value={templateConfig.theme.primaryColor}
            onChange={(e) => handleThemeChange('primaryColor', e.target.value)}
          />
          <input
            type="text"
            className="srd-sidebar__input"
            style={{ flex: 1 }}
            value={templateConfig.theme.primaryColor}
            onChange={(e) => handleThemeChange('primaryColor', e.target.value)}
          />
        </div>
      </div>

      <div className="srd-sidebar__field">
        <label className="srd-sidebar__label">Accent Color</label>
        <div className="srd-sidebar__color-picker-row">
          <input
            type="color"
            className="srd-sidebar__color-input"
            value={templateConfig.theme.accentColor}
            onChange={(e) => handleThemeChange('accentColor', e.target.value)}
          />
          <input
            type="text"
            className="srd-sidebar__input"
            style={{ flex: 1 }}
            value={templateConfig.theme.accentColor}
            onChange={(e) => handleThemeChange('accentColor', e.target.value)}
          />
        </div>
      </div>

      <div className="srd-sidebar__field">
        <label className="srd-sidebar__label">Font Family</label>
        <MenuPicker
          label="Font family"
          value={templateConfig.theme.fontFamily}
          options={FONT_OPTIONS}
          placeholder="Custom font"
          width={230}
          onChange={(id) => handleThemeChange('fontFamily', id)}
        />
      </div>

      <div className="srd-sidebar__field">
        <label className="srd-sidebar__label">Page Orientation</label>
        <MenuPicker
          label="Page orientation"
          value={templateConfig.theme.pageOrientation}
          options={ORIENTATION_OPTIONS}
          placeholder="Portrait"
          width={150}
          onChange={(id) => handleThemeChange('pageOrientation', id as 'portrait' | 'landscape')}
        />
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          marginTop: '0.5rem',
        }}
      >
        <input
          type="checkbox"
          id="denseTablesCheckbox"
          checked={templateConfig.theme.tableDense}
          onChange={(e) => handleThemeChange('tableDense', e.target.checked)}
        />
        <label
          htmlFor="denseTablesCheckbox"
          className="srd-sidebar__label"
          style={{ cursor: 'pointer' }}
        >
          Compact / Dense Table Layout
        </label>
      </div>
    </div>
  );
}
