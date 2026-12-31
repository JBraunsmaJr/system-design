import { lazy, Suspense, useMemo, useSyncExternalStore } from 'react';
import type { Edge, Node } from '@xyflow/react';
import { Download, FileDown, FileText, Printer, RefreshCw, Sliders } from 'lucide-react';
import { BUILTIN_SRD_TEMPLATES } from '../../domain/srd/srdTemplatePresets';
import type { ArchEdgeData, ArchNodeData } from '../../domain/canvas/types';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import type { Milestone } from '../../domain/timeline/milestones';
import type { SrdStore } from '../../collab/stores/yjsSrdStore';
import { SrdDocTab } from './SrdDocTab';
import { SrdThemeTab } from './SrdThemeTab';
import { SrdLayoutTab } from './SrdLayoutTab';
import { SrdSnapshotsTab } from './SrdSnapshotsTab';
import { SrdHeadersTab } from './SrdHeadersTab';
import { SrdTemplateJsonControls } from './SrdTemplateJsonControls';
import { useSrdSnapshots } from './capture/useSrdSnapshots';
import { SrdCaptureSurface } from './capture/SrdCaptureSurface';
import { useSrdDocumentData } from './useSrdDocumentData';
import { useSrdView } from './useSrdView';
import { useTextImages } from './useTextImages';
import { SRD_TEMPLATE_CATALOG } from '../../domain/srd/srdTemplateCatalog';
import {
  SRD_MARKDOWN_DIAGRAM_FORMATS,
  type SrdMarkdownDiagramFormat,
} from '../../domain/srd/srdMarkdownExport';

// Loaded once the view mounts: react-pdf and pdf.js stay out of the view's
// own chunk, and out of the bundle every session downloads.
import { MenuPicker } from '../requirements/MenuPicker';

const SrdPdfPreview = lazy(() => import('./pdf/SrdPdfPreview'));

export interface SrdViewProps {
  /** The document's SRD settings, metadata and framing. */
  srdStore: SrdStore;
  title: string;
  diagramSnapshot: { nodes: Node<ArchNodeData>[]; edges: Edge<ArchEdgeData>[] };
  requirementsSnapshot: RequirementsDocument;
  milestonesSnapshot: Milestone[];
  programIncrementsSnapshot: ProgramIncrement[];
  teamSnapshot: TeamDocument;
}

/**
 * The Solution Requirement Document view: a customization sidebar and a live
 * preview of exactly what will print or export.
 *
 * A view rather than a modal: it cannot be dismissed by a stray click, and
 * it shows the document as it is now. Its content is derived live from the
 * document; its settings, metadata and framing are document content shared
 * with collaborators; its snapshots are rendered on this device from both.
 *
 * Default export, so App can load it lazily through SrdViewEntry: it carries
 * the PDF exporter, which nothing else in the app needs.
 */
/** The groups of settings in the sidebar, in the order they are shown. */
const SIDEBAR_TABS = [
  { id: 'doc', label: 'Document', hint: 'Title, version, authors and the architecture diagram' },
  { id: 'sections', label: 'Layout', hint: 'Which sections appear, in what order' },
  { id: 'snapshots', label: 'Snapshots', hint: "Each requirement's picture of the diagram" },
  { id: 'theme', label: 'Theme', hint: 'Template, colors and font' },
  { id: 'headers', label: 'Headers', hint: 'Page headers, footers and the banner' },
] as const;

const presetOptions = BUILTIN_SRD_TEMPLATES.map((preset) => ({
  id: preset.id,
  label: preset.name,
  description: preset.description,
}));

export default function SrdView({
  srdStore,
  title,
  diagramSnapshot,
  requirementsSnapshot,
  milestonesSnapshot,
  programIncrementsSnapshot,
  teamSnapshot,
}: SrdViewProps) {
  // getSnapshot doubles as the server snapshot: the store is a plain object
  // over the document, identical wherever it is rendered.
  const srd = useSyncExternalStore(srdStore.subscribe, srdStore.getSnapshot, srdStore.getSnapshot);
  const itemIds = useMemo(
    () => requirementsSnapshot.items.map((item) => item.id),
    [requirementsSnapshot.items],
  );
  const snapshots = useSrdSnapshots({ diagramSnapshot, itemIds, framing: srd.framing });
  const textImages = useTextImages(requirementsSnapshot, srd.metadata.description);
  const documentData = useSrdDocumentData({
    title,
    diagramSnapshot,
    requirementsSnapshot,
    milestonesSnapshot,
    programIncrementsSnapshot,
    teamSnapshot,
    srd,
    images: snapshots.images,
  });
  const currentSrdData = useMemo(
    () => ({ ...documentData, textImages: textImages.shown }),
    [documentData, textImages.shown],
  );
  const {
    activePresetId,
    templateConfig,
    renderConfig,
    inheritedBanner,
    templateId,
    unsupportedTemplateId,
    handleSelectTemplate,
    activeTab,
    setActiveTab,
    isCapturingSnapshot,
    isDiagramHidden,
    isExportingPdf,
    pdfStatus,
    handlePdfRendered,
    selectedFramingItemId,
    setSelectedFramingItemId,
    isCapturingItemSnapshot,
    setIsInteractingWithSlider,
    batchProgress,
    fileInputRef,
    linkedRequirementItems,
    currentFramingItem,
    framingPanOffset,
    framingZoom,
    framingRelZoom,
    framingDxPercent,
    framingDyPercent,
    isFramingTransformed,
    setFramingPanX,
    setFramingPanY,
    setFramingZoomScale,
    resetFraming,
    handleSelectPreset,
    handleMetadataChange,
    handleAuthorsStringChange,
    authorsDisplayString,
    handleThemeChange,
    handleHeadersChange,
    handleToggleSection,
    handleMoveSection,
    handleSectionIntroChange,
    handleCaptureSnapshot,
    handleRemoveDiagram,
    handleExportPdf,
    handlePrint,
    handleDownloadMarkdown,
    markdownDiagramFormat,
    handleMarkdownDiagramFormatChange,
    handleExportTemplateJson,
    handleImportTemplateJson,
    handleLayoutChange,
    handleToggleComponentTable,
    handleToggleConnectionsTable,
    handleCaptureItemSnapshot,
    handleRemoveItemSnapshot,
    handleBatchCaptureAllSnapshots,
    sortedSections,
  } = useSrdView({ srdStore, srd, currentSrdData, textImages, snapshots });

  return (
    <div className="srd-view">
      <SrdCaptureSurface {...snapshots.surfaceProps} />
      {/* Header */}
      <div className="srd-view__header">
        <div className="srd-view__title-group">
          <FileText size={20} color="#3b82f6" />
          <div>
            <h2 className="srd-view__title">Solution Requirement Document (SRD) Generator</h2>
            <p className="srd-view__subtitle">
              Shared with everyone in this document. Export as Markdown or Print/PDF.
            </p>
          </div>
        </div>
        <div className="srd-view__header-actions">
          <button
            type="button"
            className="srd-btn-icon"
            onClick={handleExportPdf}
            disabled={isExportingPdf}
            title="Generate and download vector PDF with dynamic page numbering"
            style={{
              backgroundColor: isExportingPdf ? '#1d4ed8' : '#2563eb',
              color: '#ffffff',
              padding: '0.4rem 0.8rem',
              gap: '0.4rem',
              fontWeight: 600,
              opacity: isExportingPdf ? 0.85 : 1,
              cursor: isExportingPdf ? 'wait' : 'pointer',
            }}
          >
            {isExportingPdf ? (
              <>
                <RefreshCw size={16} className="srd-spin" />
                <span>{pdfStatus || 'Compiling PDF...'}</span>
              </>
            ) : (
              <>
                <Download size={16} />
                <span>Export PDF</span>
              </>
            )}
          </button>
          <button
            type="button"
            className="srd-btn-icon"
            onClick={handlePrint}
            title="Print document via browser (Ctrl+P)"
            style={{ padding: '0.4rem 0.8rem', gap: '0.4rem', fontWeight: 500 }}
          >
            <Printer size={16} />
            <span>Print</span>
          </button>
          <button
            type="button"
            className="srd-btn-icon"
            onClick={handleDownloadMarkdown}
            title="Download GitHub-Flavored Markdown. If it has images you choose between a zip and one file."
            style={{ padding: '0.4rem 0.8rem', gap: '0.4rem', fontWeight: 500 }}
          >
            <FileDown size={16} />
            <span>Export Markdown</span>
          </button>
          <div className="srd-view__md-diagrams">
            <span>Diagrams as</span>
            <MenuPicker
              label="Diagrams in the exported Markdown"
              value={markdownDiagramFormat}
              options={SRD_MARKDOWN_DIAGRAM_FORMATS}
              placeholder="Images"
              width={170}
              title="How diagrams are written into the exported Markdown. Images look exactly like the canvas; Mermaid is text that GitHub, GitLab and most wikis draw."
              onChange={(id) => handleMarkdownDiagramFormatChange(id as SrdMarkdownDiagramFormat)}
            />
          </div>
        </div>
      </div>

      {/* Modal Body */}
      {unsupportedTemplateId && (
        <div className="srd-view__notice" role="status">
          This document uses the “{unsupportedTemplateId}” template, which this version of the app
          does not have. It is shown with {SRD_TEMPLATE_CATALOG[templateId].name} until you choose a
          template; saving keeps the original choice.
        </div>
      )}
      <div className="srd-view__body">
        {/* Customization Sidebar */}
        <div className="srd-sidebar">
          {/* Pinned: which template, and which group of settings. */}
          <div className="srd-sidebar__top">
            <div className="srd-sidebar__section-title">
              <Sliders size={14} />
              <span>Template Profile</span>
            </div>
            <div className="srd-sidebar__profile-row">
              <MenuPicker
                label="Template profile"
                value={activePresetId}
                options={presetOptions}
                placeholder="Custom Configuration"
                width={220}
                onChange={handleSelectPreset}
              />
              <SrdTemplateJsonControls
                fileInputRef={fileInputRef}
                handleSelectPreset={handleSelectPreset}
                handleExportTemplateJson={handleExportTemplateJson}
                handleImportTemplateJson={handleImportTemplateJson}
              />
            </div>

            <div className="srd-sidebar__tabs" role="tablist" aria-label="SRD settings">
              {SIDEBAR_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  className={`srd-sidebar__tab${activeTab === tab.id ? ' is-active' : ''}`}
                  onClick={() => setActiveTab(tab.id)}
                  title={tab.hint}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="srd-sidebar__content">
            {/* Tab: Document & Metadata */}
            {activeTab === 'doc' && (
              <SrdDocTab
                currentSrdData={currentSrdData}
                isCapturingSnapshot={isCapturingSnapshot}
                isDiagramHidden={isDiagramHidden}
                handleMetadataChange={handleMetadataChange}
                handleAuthorsStringChange={handleAuthorsStringChange}
                authorsDisplayString={authorsDisplayString}
                handleCaptureSnapshot={handleCaptureSnapshot}
                handleRemoveDiagram={handleRemoveDiagram}
              />
            )}

            {/* Tab: Theme */}
            {activeTab === 'theme' && (
              <SrdThemeTab
                templateConfig={templateConfig}
                handleThemeChange={handleThemeChange}
                templateId={templateId}
                handleSelectTemplate={handleSelectTemplate}
              />
            )}

            {/* Tab: Sections & Layout */}
            {activeTab === 'sections' && (
              <SrdLayoutTab
                templateConfig={templateConfig}
                handleToggleSection={handleToggleSection}
                handleMoveSection={handleMoveSection}
                handleSectionIntroChange={handleSectionIntroChange}
                handleLayoutChange={handleLayoutChange}
                handleToggleComponentTable={handleToggleComponentTable}
                handleToggleConnectionsTable={handleToggleConnectionsTable}
                sortedSections={sortedSections}
              />
            )}

            {/* Tab: Snapshots & Framing */}
            {activeTab === 'snapshots' && (
              <SrdSnapshotsTab
                selectedFramingItemId={selectedFramingItemId}
                setSelectedFramingItemId={setSelectedFramingItemId}
                isCapturingItemSnapshot={isCapturingItemSnapshot}
                setIsInteractingWithSlider={setIsInteractingWithSlider}
                batchProgress={batchProgress}
                linkedRequirementItems={linkedRequirementItems}
                currentFramingItem={currentFramingItem}
                framingPanOffset={framingPanOffset}
                framingZoom={framingZoom}
                framingRelZoom={framingRelZoom}
                framingDxPercent={framingDxPercent}
                framingDyPercent={framingDyPercent}
                isFramingTransformed={isFramingTransformed}
                setFramingPanX={setFramingPanX}
                setFramingPanY={setFramingPanY}
                setFramingZoomScale={setFramingZoomScale}
                resetFraming={resetFraming}
                handleCaptureItemSnapshot={handleCaptureItemSnapshot}
                handleRemoveItemSnapshot={handleRemoveItemSnapshot}
                handleBatchCaptureAllSnapshots={handleBatchCaptureAllSnapshots}
              />
            )}

            {/* Tab: Headers & Footers */}
            {activeTab === 'headers' && (
              <SrdHeadersTab
                templateConfig={templateConfig}
                inheritedBanner={inheritedBanner}
                handleHeadersChange={handleHeadersChange}
              />
            )}
          </div>
        </div>

        {/* Document Preview Paper */}
        <Suspense fallback={<div className="srd-pdf-preview">Loading PDF renderer…</div>}>
          <SrdPdfPreview
            data={currentSrdData}
            config={renderConfig}
            onRendered={handlePdfRendered}
          />
        </Suspense>
      </div>
    </div>
  );
}
