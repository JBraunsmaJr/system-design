import type { ReactNode } from 'react';
import {
  CalendarRange,
  Eye,
  FileDown,
  FileText,
  ListChecks,
  MonitorPlay,
  Redo2,
  Route,
  Save,
  Undo2,
  Workflow,
} from 'lucide-react';
import type { ViewMode } from '../../app/hooks/useViewNavigation';
import { isPlanView } from '../../app/planNavigation';
import { ExportMenu } from '../workspace/ExportMenu';
import { FileMenu } from '../workspace/FileMenu';
import { HelpMenu } from '../workspace/HelpMenu';
import { JumpButton } from '../jump/JumpButton';

interface ToolbarProps {
  title: string;
  onTitleChange: (title: string) => void;
  /** The workspace this document is in, when it can be read here but not
   * changed. */
  viewOnlyIn?: string | null;
  onNew: () => void;
  onOpenDocuments?: () => void;
  onSave: () => void;
  onLoadClick: () => void;
  isScenarioPanelOpen: boolean;
  onToggleScenarioPanel: () => void;
  onExportPng: () => void;
  onExportSvg: () => void;
  onOpenSrd?: () => void;
  canExport: boolean;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  viewMode: ViewMode;
  onSetViewMode: (mode: ViewMode) => void;
  /** Opens the Plan tab on whichever of its sections was showing last. */
  onOpenPlan: () => void;
  /** Opens "Jump to" (Ctrl+K). */
  onJump: () => void;
  onExportRequirementsMarkdown: () => void;
  canExportRequirements: boolean;
  onManageLibraries?: () => void;
  /** Whether a collaborative session is currently active - disables
   * Open (loading a file replaces the LOCAL, frozen state, which
   * wouldn't even be visible until the session ends, since the
   * displayed content comes from the live session snapshot instead;
   * silently loading something you then can't see is confusing, so
   * it's disabled outright rather than left to quietly do the wrong
   * thing). */
  isInSession: boolean;
  /** Rendered as the last item in the toolbar's own action button
   * group, so it's a genuine, in-flow flex item that participates in
   * this toolbar's own responsive wrapping/overflow behavior - rather
   * than a separately-positioned overlay with no relationship to
   * whatever space the rest of the toolbar's own content actually
   * needs at a given width. */
  collabPanel: ReactNode;
  /** Where the document is kept, and the way to every other one: the
   * first part of the breadcrumb the title completes. */
  locationSwitcher?: ReactNode;
  /** Signing in, and who is signed in. Absent where there is nowhere to
   * sign in to. */
  accountMenu?: ReactNode;
  /** Whether the document is actually being stored, and what to do if not
   * (WS13-R8/R9). Sits beside the collab panel because both answer "is this
   * document safe right now" - one about other people, one about storage. */
  durabilityIndicator?: ReactNode;
}

export function Toolbar({
  title,
  onTitleChange,
  viewOnlyIn = null,
  onNew,
  onOpenDocuments,
  onSave,
  onLoadClick,
  isScenarioPanelOpen,
  onToggleScenarioPanel,
  onExportPng,
  onExportSvg,
  onOpenSrd,
  canExport,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  viewMode,
  onSetViewMode,
  onOpenPlan,
  onJump,
  onExportRequirementsMarkdown,
  canExportRequirements,
  onManageLibraries,
  isInSession,
  collabPanel,
  locationSwitcher,
  accountMenu,
  durabilityIndicator,
}: ToolbarProps) {
  return (
    <header className="toolbar">
      <div className="toolbar__row toolbar__row--primary">
        <div className="toolbar__brand">
          <span className="toolbar__brand-mark">EN</span>
          <span className="toolbar__brand-name">Engineers Notebook</span>
        </div>
        {locationSwitcher && (
          <>
            {locationSwitcher}
            <span className="toolbar__breadcrumb-separator" aria-hidden="true">
              /
            </span>
          </>
        )}
        <input
          className="toolbar__title"
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          readOnly={viewOnlyIn !== null}
          aria-label="Diagram title"
        />
        {viewOnlyIn !== null && (
          <span
            className="toolbar__view-only"
            title={`You can open documents in ${viewOnlyIn} but not change them. An owner of the workspace can make you an editor.`}
          >
            <Eye size={13} aria-hidden="true" />
            View only
          </span>
        )}
        {durabilityIndicator}
        <div className="toolbar__actions">
          <button
            type="button"
            className="toolbar__icon-button"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            className="toolbar__icon-button"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Ctrl+Shift+Z or Ctrl+Y)"
            aria-label="Redo"
          >
            <Redo2 size={14} />
          </button>
          {viewMode === 'diagram' && (
            <button
              type="button"
              className={isScenarioPanelOpen ? 'active' : undefined}
              onClick={onToggleScenarioPanel}
              title="Scenarios"
            >
              <Route size={14} />
              <span className="toolbar__label">Scenarios</span>
            </button>
          )}
          {viewMode === 'diagram' && (
            <ExportMenu
              onExportPng={onExportPng}
              onExportSvg={onExportSvg}
              onOpenSrd={onOpenSrd}
              disabled={!canExport}
            />
          )}
          {viewMode === 'requirements' && (
            <button
              type="button"
              onClick={onExportRequirementsMarkdown}
              disabled={!canExportRequirements}
              title="Export Markdown"
            >
              <FileDown size={14} />
              <span className="toolbar__label">Export Markdown</span>
            </button>
          )}
          <FileMenu
            onNew={onNew}
            onOpenDocuments={onOpenDocuments}
            onLoadClick={onLoadClick}
            onManageLibraries={onManageLibraries}
            isInSession={isInSession}
          />
          <button type="button" className="primary" onClick={onSave} title="Save">
            <Save size={14} />
            <span className="toolbar__label">Save</span>
          </button>
          {collabPanel}
          {accountMenu}
          <HelpMenu />
        </div>
      </div>
      <div className="toolbar__row toolbar__row--tabs">
        <div className="toolbar__view-tabs">
          <button
            type="button"
            className={viewMode === 'diagram' ? 'active' : undefined}
            onClick={() => onSetViewMode('diagram')}
            title="Diagram"
          >
            <Workflow size={13} />
            <span className="toolbar__label">Diagram</span>
          </button>
          <button
            type="button"
            className={viewMode === 'requirements' ? 'active' : undefined}
            onClick={() => onSetViewMode('requirements')}
            title="Requirements"
          >
            <ListChecks size={13} />
            <span className="toolbar__label">Requirements</span>
          </button>
          <button
            type="button"
            className={isPlanView(viewMode) ? 'active' : undefined}
            onClick={onOpenPlan}
            title="Plan - sprints, Gantt, dependencies and team capacity"
          >
            <CalendarRange size={13} />
            <span className="toolbar__label">Plan</span>
          </button>
          <button
            type="button"
            className={viewMode === 'srd' ? 'active' : undefined}
            onClick={() => onSetViewMode('srd')}
            title="Solution Requirement Document - customize, preview and export"
          >
            <FileText size={13} />
            <span className="toolbar__label">SRD</span>
          </button>
          <button
            type="button"
            className={viewMode === 'demos' ? 'active' : undefined}
            onClick={() => onSetViewMode('demos')}
            title="Demos - present scenarios, slides, code and images, and export them as a video"
          >
            <MonitorPlay size={13} />
            <span className="toolbar__label">Demos</span>
          </button>
        </div>
        <JumpButton onClick={onJump} />
      </div>
    </header>
  );
}
