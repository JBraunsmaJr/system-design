import { Camera, RefreshCw, Trash2, Undo2 } from 'lucide-react';
import { AutoResizeTextarea } from './AutoResizeTextarea';
import { Button } from '../../common/components/button/Button';
import type { SrdViewState } from './useSrdView';

/**
 * The Doc tab: document metadata and the architecture snapshot controls.
 *
 * Its props are exactly the SRD view state it reads. Not memoized: it
 * re-renders whenever the view does, at the cost of one function call.
 */
export function SrdDocTab({
  currentSrdData,
  isCapturingSnapshot,
  isDiagramHidden,
  handleMetadataChange,
  handleAuthorsStringChange,
  authorsDisplayString,
  handleCaptureSnapshot,
  handleRemoveDiagram,
}: Pick<
  SrdViewState,
  | 'currentSrdData'
  | 'isCapturingSnapshot'
  | 'isDiagramHidden'
  | 'handleMetadataChange'
  | 'handleAuthorsStringChange'
  | 'authorsDisplayString'
  | 'handleCaptureSnapshot'
  | 'handleRemoveDiagram'
>) {
  return (
    <div className="srd-sidebar__field-group">
      <div className="srd-sidebar__field">
        <label className="srd-sidebar__label">Organization</label>
        <input
          type="text"
          className="srd-sidebar__input"
          placeholder="e.g. Acme Corporation"
          value={currentSrdData.metadata.organization || ''}
          onChange={(e) => handleMetadataChange('organization', e.target.value)}
        />
      </div>

      <div className="srd-sidebar__field">
        <label className="srd-sidebar__label">Document Title</label>
        <input
          type="text"
          className="srd-sidebar__input"
          value={currentSrdData.metadata.title}
          onChange={(e) => handleMetadataChange('title', e.target.value)}
        />
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
          gap: '0.5rem',
          width: '100%',
        }}
      >
        <div className="srd-sidebar__field" style={{ minWidth: 0 }}>
          <label className="srd-sidebar__label">Version</label>
          <input
            type="text"
            className="srd-sidebar__input"
            value={currentSrdData.metadata.version}
            onChange={(e) => handleMetadataChange('version', e.target.value)}
          />
        </div>
        <div className="srd-sidebar__field" style={{ minWidth: 0 }}>
          <label className="srd-sidebar__label">Date</label>
          <input
            type="text"
            className="srd-sidebar__input"
            value={currentSrdData.metadata.generatedAt}
            onChange={(e) => handleMetadataChange('generatedAt', e.target.value)}
          />
        </div>
      </div>

      <div className="srd-sidebar__field">
        <label className="srd-sidebar__label">Authors / Contributors</label>
        <input
          type="text"
          className="srd-sidebar__input"
          placeholder="e.g. Alice (Lead Architect), Bob (Tech Lead)"
          value={authorsDisplayString}
          onChange={(e) => handleAuthorsStringChange(e.target.value)}
        />
      </div>

      <div className="srd-sidebar__field">
        <label className="srd-sidebar__label">Executive Scope & Description</label>
        <AutoResizeTextarea
          className="srd-sidebar__textarea"
          placeholder="Executive scope and solution objectives..."
          value={currentSrdData.metadata.description || ''}
          onChange={(val) => handleMetadataChange('description', val)}
        />
      </div>

      {/* The architecture diagram: one row, since it looks after itself. */}
      <div className="srd-sidebar__diagram-row">
        <span
          className="srd-sidebar__label"
          title="The full architecture diagram, rendered from the document so everyone sees the same image. It updates automatically as the diagram changes."
        >
          <Camera size={13} />
          Architecture diagram
        </span>
        {isDiagramHidden ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={handleCaptureSnapshot}
            title="Add the architecture diagram back to the document"
            icon={<Undo2 size={13} />}
          >
            Restore Diagram
          </Button>
        ) : (
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={handleCaptureSnapshot}
              disabled={isCapturingSnapshot}
              title="Render the diagram snapshot again. It also updates by itself as the diagram changes."
              icon={<RefreshCw size={13} className={isCapturingSnapshot ? 'animate-spin' : ''} />}
            >
              {isCapturingSnapshot ? 'Rendering...' : 'Refresh Snapshot'}
            </Button>
            {currentSrdData.architecture.diagramImageBase64 && (
              <Button
                variant="danger-outline"
                size="sm"
                iconOnly
                onClick={handleRemoveDiagram}
                title="Remove the diagram from the document, for everyone"
                aria-label="Remove the diagram from the document"
                icon={<Trash2 size={13} />}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
