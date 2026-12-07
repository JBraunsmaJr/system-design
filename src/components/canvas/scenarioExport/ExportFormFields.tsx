import {
  EXPORT_QUALITIES,
  exportSize,
  type ExportQuality,
  type ScenarioExportOptions,
} from '../../../domain/scenarioExport/scenarioExportPlan';
import { type ExportStatus, FORMATS, PACE_CHOICES } from './exportFormShared';

export interface ExportFormFieldsProps {
  options: ScenarioExportOptions;
  onChange: <K extends keyof ScenarioExportOptions>(
    key: K,
    value: ScenarioExportOptions[K],
  ) => void;
  working: boolean;
  videoSupported: boolean;
  /** What one frame of the export is called: a scenario's "step", a demo's
   * "beat". */
  unit?: string;
}

/** The format and options of an export, shared by the scenario and demo
 * export dialogs. */
export function ExportFormFields({
  options,
  onChange: set,
  working,
  videoSupported,
  unit = 'step',
}: ExportFormFieldsProps) {
  const isVideo = options.format === 'gif' || options.format === 'mp4';
  return (
    <>
      <fieldset className="scenario-export__formats" disabled={working}>
        <legend className="scenario-export__label">Format</legend>
        {FORMATS.map((f) => {
          const unsupported = f.id === 'mp4' && !videoSupported;
          const Icon = f.icon;
          return (
            <label
              key={f.id}
              className={`scenario-export__format${options.format === f.id ? ' is-selected' : ''}${
                unsupported ? ' is-unsupported' : ''
              }`}
              title={unsupported ? "This browser doesn't support video encoding" : undefined}
            >
              <input
                type="radio"
                name="scenario-export-format"
                value={f.id}
                checked={options.format === f.id}
                disabled={unsupported}
                onChange={() => set('format', f.id)}
              />
              <Icon size={16} aria-hidden="true" />
              <span className="scenario-export__format-text">
                <span className="scenario-export__format-name">{f.label}</span>
                <span className="scenario-export__format-detail">
                  {unsupported ? 'Not supported in this browser' : f.detail.replace('step', unit)}
                </span>
              </span>
            </label>
          );
        })}
      </fieldset>

      <fieldset className="scenario-export__options" disabled={working}>
        <legend className="scenario-export__label">Options</legend>
        {options.format === 'pdf' ? (
          <label className="scenario-export__check">
            <input
              type="checkbox"
              checked={options.titleSlide}
              onChange={(e) => set('titleSlide', e.target.checked)}
            />
            Start with a title slide listing the {unit}s
          </label>
        ) : (
          <label className="scenario-export__check">
            <input
              type="checkbox"
              checked={options.captions}
              onChange={(e) => set('captions', e.target.checked)}
            />
            Show the {unit} title and narration
          </label>
        )}
        <label className="scenario-export__field">
          <span>Quality</span>
          <select
            value={options.quality}
            onChange={(e) => set('quality', e.target.value as ExportQuality)}
            title="Higher quality renders the same pictures with more pixels: sharper text and lines, larger files, and a longer wait."
          >
            {EXPORT_QUALITIES.map((q) => {
              const size = exportSize({ format: options.format, quality: q.id });
              return (
                <option key={q.id} value={q.id}>
                  {q.label} - {size.width} x {size.height}
                </option>
              );
            })}
          </select>
        </label>
        {isVideo && (
          <>
            <label className="scenario-export__field">
              <span>Time per {unit}</span>
              <select
                value={String(options.secondsPerStep)}
                onChange={(e) =>
                  set('secondsPerStep', e.target.value === 'auto' ? 'auto' : Number(e.target.value))
                }
              >
                {PACE_CHOICES.map((c) => (
                  <option key={String(c.value)} value={String(c.value)}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="scenario-export__check">
              <input
                type="checkbox"
                checked={options.crossfade}
                onChange={(e) => set('crossfade', e.target.checked)}
              />
              Fade between {unit}s
            </label>
          </>
        )}
      </fieldset>
    </>
  );
}

/** Progress, the saved file, or what went wrong. */
export function ExportStatusLine({ status }: { status: ExportStatus }) {
  return (
    <div className="scenario-export__status" aria-live="polite">
      {status.kind === 'working' && (
        <>
          <div className="scenario-export__status-text">
            {status.phase}
            {status.total > 1 && ` ${Math.min(status.done + 1, status.total)} of ${status.total}`}…
          </div>
          <progress
            className="scenario-export__progress"
            value={status.total > 0 ? status.done : undefined}
            max={status.total || 1}
          />
        </>
      )}
      {status.kind === 'done' && (
        <div className="scenario-export__status-text">
          Saved <strong>{status.fileName}</strong>.{status.note && ` ${status.note}`}
        </div>
      )}
      {status.kind === 'error' && (
        <div className="scenario-export__error" role="alert">
          {status.message}
        </div>
      )}
    </div>
  );
}
