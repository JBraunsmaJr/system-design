import { Fragment, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BringToFront,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Group,
  LayoutGrid,
  Link2,
  Lock,
  LockOpen,
  Minus,
  PackagePlus,
  Paintbrush,
  Palette,
  PanelRight,
  PencilLine,
  RotateCcw,
  SendToBack,
  Spline,
  Tag,
  Waypoints,
  Sparkles,
  Ungroup,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import type { Edge, Node } from '@xyflow/react';
import { ColorPickerPanel } from './ColorPickerPanel';
import { IconPickerPanel } from './IconPicker';
import { RequirementLinkPanel } from './RequirementLinkPanel';
import { ArrangeControls } from './ArrangeControls';
import { SaveFragmentPanel } from './SaveFragmentPanel';
import { SharedTagEditor } from './MultiSelectionInspector';
import { canArrange } from '../../domain/canvas/arrange';
import {
  canRenameInPlace,
  type CanvasContextActions,
  CONTEXT_MENU_WIDTH,
  type ContextSubmenu,
  type EdgeSubmenu,
  type useCanvasContextMenu,
} from './useCanvasContextMenu';
import type { CanvasProps } from './Canvas';
import { nodeHasIcon } from '../../domain/canvas/nodeDefaults';
import { describeStyle } from '../../domain/canvas/styleClipboard';
import type { ArchEdgeData, ArchEdgeDataPatch, ArchNodeData } from '../../domain/canvas/types';
import {
  DEFAULT_EDGE_STROKE_WIDTH,
  EDGE_ROUTINGS,
  EDGE_STROKE_WIDTHS,
  EDGE_STYLE_GROUP_ORDER,
  EDGE_TYPES,
  resolveEdgeRouting,
  resolveEdgeStrokeWidth,
  STYLE_GROUP_LABELS,
} from '../../domain/canvas/edgeRegistry';

/**
 * The right-click menu and its color, icon and requirement submenus.
 * Canvas renders it only while the menu is open - so this component exists
 * only then, and costs nothing while it is closed.
 *
 * Portaled to document.body and fixed-positioned for the same reason
 * CollabPanel's dropdown is: React Flow's viewport is a transformed,
 * clipping ancestor, and a menu rendered inside it would be scaled with the
 * zoom and clipped at the pane edge.
 *
 * Which items appear depends on what was right-clicked: node commands
 * (icon, duplicate, group, lock, requirements, stacking) only when the
 * targets include nodes, and the extra commands only when App supplies
 * `contextActions`.
 *
 * The first block is for people who keep the Inspector closed to see more of
 * the diagram: rename a node or type an edge's label where it sits, tag
 * nodes, or bring the Inspector up on the targets for everything else.
 */
type CanvasContextMenuState = ReturnType<typeof useCanvasContextMenu>;

const EDGE_OPTIONS_WIDTH = 230;

interface EdgeOption {
  id: string;
  label: string;
  group?: string;
  patch: ArchEdgeDataPatch;
}

/** What each edge submenu offers. The same choices, and the same stored
 * values, as the Inspector's edge section. */
const EDGE_MENUS: Record<
  EdgeSubmenu,
  { label: string; options: EdgeOption[]; read: (data: ArchEdgeData) => string }
> = {
  'edge-type': {
    label: 'Line type',
    options: EDGE_STYLE_GROUP_ORDER.flatMap((group) =>
      EDGE_TYPES.filter((t) => t.styleGroup === group).map((t) => ({
        id: t.id,
        label: t.menuLabel ?? t.label,
        group: STYLE_GROUP_LABELS[group],
        patch: { edgeType: t.id },
      })),
    ),
    read: (data) => data.edgeType,
  },
  'edge-routing': {
    label: 'Routing',
    options: EDGE_ROUTINGS.map((r) => ({
      id: r.value,
      label: r.label,
      // Orthogonal is the default, stored as absent.
      patch: { routing: r.value === 'orthogonal' ? undefined : r.value },
    })),
    read: (data) => resolveEdgeRouting(data.routing),
  },
  'edge-thickness': {
    label: 'Thickness',
    options: EDGE_STROKE_WIDTHS.map((w) => ({
      id: String(w.value),
      label: `${w.label} (${w.value}px)`,
      patch: { strokeWidth: w.value === DEFAULT_EDGE_STROKE_WIDTH ? undefined : w.value },
    })),
    read: (data) => String(resolveEdgeStrokeWidth(data.strokeWidth)),
  },
  'edge-direction': {
    label: 'Direction',
    options: [
      { id: 'forward', label: 'Forward (source → target)', patch: { direction: 'forward' } },
      { id: 'reverse', label: 'Reverse (target → source)', patch: { direction: 'reverse' } },
      { id: 'both', label: 'Bi-directional (source ↔ target)', patch: { direction: 'both' } },
    ],
    read: (data) => data.direction ?? 'forward',
  },
};

const isEdgeSubmenu = (id: ContextSubmenu | null): id is EdgeSubmenu =>
  id !== null && id in EDGE_MENUS;

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = IS_MAC ? '⌘' : 'Ctrl+';
const ALT = IS_MAC ? '⌥' : 'Alt+';
const SHIFT = IS_MAC ? '⇧' : 'Shift+';

export function CanvasContextMenu({
  contextMenu,
  activeSubmenu,
  setActiveSubmenu,
  closeContextMenu,
  onZOrderCommand,
  contextActions,
  onRenameNode,
  onEditEdgeLabel,
  nodes,
  edges,
  targetCurrentColor,
  targetDefaultColor,
  handleColorChange,
  targetCurrentIcon,
  targetDefaultIcon,
  handleIconChange,
}: Omit<
  Pick<
    CanvasContextMenuState,
    | 'contextMenu'
    | 'activeSubmenu'
    | 'setActiveSubmenu'
    | 'closeContextMenu'
    | 'targetCurrentColor'
    | 'targetDefaultColor'
    | 'handleColorChange'
    | 'targetCurrentIcon'
    | 'targetDefaultIcon'
    | 'handleIconChange'
  >,
  'contextMenu'
> &
  Pick<CanvasProps, 'onZOrderCommand'> & {
    contextMenu: NonNullable<CanvasContextMenuState['contextMenu']>;
    contextActions?: CanvasContextActions;
    /** Starts typing a node's label where it sits. Without it (presenting,
     * view only) "Rename" isn't offered. */
    onRenameNode?: (nodeId: string) => void;
    /** Starts typing an edge's label where it sits. */
    onEditEdgeLabel?: (edgeId: string) => void;
    /** The nodes at this level - for what the targets currently are
     * (locked? boundaries? do they have icons?). */
    nodes: Node<ArchNodeData>[];
    /** The edges at this level - for what the targeted ones are set to. */
    edges: Edge<ArchEdgeData>[];
  }) {
  const { targetIds, targetEdgeIds } = contextMenu;
  const targetNodes = nodes.filter((n) => targetIds.includes(n.id));
  const hasNodes = targetNodes.length > 0;
  const targetEdges = edges.filter((e) => targetEdgeIds.includes(e.id));
  const hasEdges = targetEdges.length > 0;
  const anyHasIcon = targetNodes.some(nodeHasIcon);
  const allLocked = hasNodes && targetNodes.every((n) => n.data.locked === true);
  const groupIds = targetNodes.filter((n) => n.type === 'group').map((n) => n.id);
  const ungroupableIds = targetNodes
    .filter((n) => n.type === 'group' && !n.data.locked)
    .map((n) => n.id);

  // In-place text editing is for exactly one thing; tags are for any number
  // of nodes.
  const soleNode = targetNodes.length === 1 && !hasEdges ? targetNodes[0] : null;
  const soleEdge = targetEdges.length === 1 && !hasNodes ? targetEdges[0] : null;
  const canRename = Boolean(onRenameNode && soleNode && canRenameInPlace(soleNode));
  const canEditLabel = Boolean(onEditEdgeLabel && soleEdge);
  const movedLabelEdges = targetEdges.filter(
    (e) => e.data?.labelAnchorT !== undefined || e.data?.labelOffsetX || e.data?.labelOffsetY,
  );
  const canTag = Boolean(contextActions && hasNodes);
  const canEditDetails = Boolean(contextActions?.onEditDetails);
  const hasEditBlock =
    canRename || canEditLabel || canTag || canEditDetails || movedLabelEdges.length > 0;

  // The first position is a guess (CONTEXT_MENU_HEIGHT); once the menu
  // exists, move it up if its real height runs off the bottom.
  const menuRef = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(contextMenu.y);
  useLayoutEffect(() => {
    const height = menuRef.current?.getBoundingClientRect().height ?? 0;
    const fitted = Math.max(8, Math.min(contextMenu.y, window.innerHeight - height - 8));
    setTop(fitted);
  }, [contextMenu.y, hasNodes, hasEdges, contextActions, hasEditBlock]);

  /** A plain command: closes the submenus while hovered, and the menu once run. */
  const command = (
    label: string,
    icon: ReactNode,
    run: () => void,
    options: { shortcut?: string; disabled?: boolean; title?: string } = {},
  ) => (
    <button
      type="button"
      role="menuitem"
      disabled={options.disabled}
      title={options.title}
      onMouseEnter={() => setActiveSubmenu(null)}
      onClick={() => {
        run();
        closeContextMenu();
      }}
    >
      {icon}
      <span>{label}</span>
      {options.shortcut && <kbd className="canvas-context-menu__shortcut">{options.shortcut}</kbd>}
    </button>
  );

  const submenu = (id: NonNullable<typeof activeSubmenu>, label: string, icon: ReactNode) => (
    <button
      type="button"
      role="menuitem"
      aria-haspopup="true"
      aria-expanded={activeSubmenu === id}
      className={activeSubmenu === id ? 'is-active' : undefined}
      onClick={() => setActiveSubmenu((prev) => (prev === id ? null : id))}
      onMouseEnter={() => setActiveSubmenu(id)}
    >
      {icon}
      <span>{label}</span>
      <ChevronRight size={13} style={{ marginLeft: 'auto', opacity: 0.6 }} />
    </button>
  );

  // Submenus open beside the menu, on whichever side has room.
  const besideMenu = (panelWidth: number, panelHeight: number) => ({
    position: 'fixed' as const,
    top: Math.min(Math.max(8, top), window.innerHeight - panelHeight - 8),
    left:
      contextMenu.x + CONTEXT_MENU_WIDTH + panelWidth <= window.innerWidth - 8
        ? contextMenu.x + CONTEXT_MENU_WIDTH + 4
        : Math.max(8, contextMenu.x - panelWidth - 4),
  });

  const copiedStyle = contextActions?.copiedStyle ?? null;

  // The open edge submenu, with the value the targeted edges share (none is
  // ticked when they differ).
  const edgeMenu = (() => {
    if (!isEdgeSubmenu(activeSubmenu) || !hasEdges) return null;
    const menu = EDGE_MENUS[activeSubmenu];
    const values = new Set(targetEdges.map((e) => menu.read(e.data as ArchEdgeData)));
    const headings = new Set(menu.options.map((o) => o.group).filter(Boolean)).size;
    return {
      ...menu,
      current: values.size === 1 ? [...values][0] : null,
      height: Math.min(menu.options.length * 29 + headings * 24 + 10, window.innerHeight - 16),
    };
  })();

  return createPortal(
    <>
      <div
        ref={menuRef}
        className="canvas-context-menu"
        style={{
          position: 'fixed',
          top,
          left: contextMenu.x,
          width: CONTEXT_MENU_WIDTH,
        }}
        role="menu"
        onClick={(e) => e.stopPropagation()}
      >
        {canRename &&
          command(
            soleNode!.type === 'text' || soleNode!.type === 'shape' ? 'Edit text' : 'Rename',
            <PencilLine size={13} />,
            () => onRenameNode!(soleNode!.id),
            { shortcut: 'F2' },
          )}
        {canEditLabel &&
          command('Edit label', <PencilLine size={13} />, () => onEditEdgeLabel!(soleEdge!.id), {
            shortcut: 'F2',
          })}
        {movedLabelEdges.length > 0 &&
          contextActions &&
          command('Reset label position', <RotateCcw size={13} />, () =>
            contextActions.onUpdateEdges(
              movedLabelEdges.map((e) => ({
                id: e.id,
                patch: {
                  labelAnchorT: undefined,
                  labelOffsetX: undefined,
                  labelOffsetY: undefined,
                },
              })),
            ),
          )}
        {canTag && submenu('tags', 'Tags', <Tag size={13} />)}
        {canEditDetails &&
          command(
            'Edit details',
            <PanelRight size={13} />,
            () => contextActions!.onEditDetails!(targetIds, targetEdgeIds),
            {
              title:
                'Open the Inspector on this - description, properties and the rest. If you keep it closed, it closes again when you click away.',
            },
          )}
        {hasEditBlock && <div className="canvas-context-menu__divider" />}

        {submenu('color', 'Change color', <Palette size={13} />)}
        {anyHasIcon && submenu('icon', 'Change icon', <Sparkles size={13} />)}

        {contextActions && hasEdges && (
          <>
            {submenu('edge-type', 'Line type', <Waypoints size={13} />)}
            {submenu('edge-routing', 'Routing', <Spline size={13} />)}
            {submenu('edge-thickness', 'Thickness', <Minus size={13} />)}
            {submenu('edge-direction', 'Direction', <ArrowLeftRight size={13} />)}
          </>
        )}

        {contextActions &&
          targetNodes.length > 1 &&
          submenu('arrange', 'Align & distribute', <LayoutGrid size={13} />)}

        {contextActions && hasNodes && (
          <>
            <div className="canvas-context-menu__divider" />
            {command('Duplicate', <Copy size={13} />, () => contextActions.onDuplicate(targetIds), {
              shortcut: `${MOD}D`,
            })}
            {contextActions.onSaveFragment &&
              submenu('fragment', 'Save as fragment', <PackagePlus size={13} />)}
            {command('Group', <Group size={13} />, () => contextActions.onGroup(targetIds), {
              shortcut: `${MOD}G`,
            })}
            {groupIds.length > 0 &&
              command(
                'Ungroup',
                <Ungroup size={13} />,
                () => contextActions.onUngroup(ungroupableIds),
                {
                  shortcut: `${SHIFT}${MOD}G`,
                  disabled: ungroupableIds.length === 0,
                  title: ungroupableIds.length === 0 ? 'Unlock the boundary first' : undefined,
                },
              )}
            {allLocked
              ? command('Unlock', <LockOpen size={13} />, () =>
                  contextActions.onSetLocked(targetIds, false),
                )
              : command('Lock', <Lock size={13} />, () =>
                  contextActions.onSetLocked(targetIds, true),
                )}
          </>
        )}

        {contextActions && (
          <>
            <div className="canvas-context-menu__divider" />
            {command(
              'Copy style',
              <Paintbrush size={13} />,
              () => contextActions.onCopyStyle(targetIds, targetEdgeIds),
              { shortcut: `${ALT}${MOD}C` },
            )}
            {command(
              'Paste style',
              <ClipboardPaste size={13} />,
              () => contextActions.onPasteStyle(targetIds, targetEdgeIds),
              {
                shortcut: `${ALT}${MOD}V`,
                disabled: !copiedStyle,
                title: copiedStyle ? `Applies ${describeStyle(copiedStyle)}` : 'Copy a style first',
              },
            )}
            {hasNodes && submenu('requirements', 'Link requirement', <Link2 size={13} />)}
          </>
        )}

        {hasNodes && (
          <>
            <div className="canvas-context-menu__divider" />
            {command('Bring to front', <BringToFront size={13} />, () =>
              onZOrderCommand('front', targetIds),
            )}
            {command('Bring forward', <ChevronUp size={13} />, () =>
              onZOrderCommand('forward', targetIds),
            )}
            {command('Send backward', <ChevronDown size={13} />, () =>
              onZOrderCommand('backward', targetIds),
            )}
            {command('Send to back', <SendToBack size={13} />, () =>
              onZOrderCommand('back', targetIds),
            )}
          </>
        )}
      </div>

      {activeSubmenu === 'color' && (
        <ColorPickerPanel
          value={targetCurrentColor}
          defaultValue={targetDefaultColor}
          onChange={handleColorChange}
          onClose={closeContextMenu}
          style={besideMenu(176, 220)}
        />
      )}

      {activeSubmenu === 'icon' && (
        <IconPickerPanel
          value={targetCurrentIcon}
          defaultValue={targetDefaultIcon}
          onChange={handleIconChange}
          onClose={closeContextMenu}
          style={{ ...besideMenu(340, 420), zIndex: 'var(--layer-menu-raised)' }}
        />
      )}

      {edgeMenu && contextActions && (
        <div
          className="canvas-context-menu canvas-context-menu--options"
          role="menu"
          aria-label={edgeMenu.label}
          style={{ ...besideMenu(EDGE_OPTIONS_WIDTH, edgeMenu.height), width: EDGE_OPTIONS_WIDTH }}
          onClick={(e) => e.stopPropagation()}
        >
          {edgeMenu.options.map((option, index) => (
            <Fragment key={option.id}>
              {option.group !== undefined &&
                option.group !== edgeMenu.options[index - 1]?.group && (
                  <div className="canvas-context-menu__heading">{option.group}</div>
                )}
              <button
                type="button"
                role="menuitemradio"
                aria-checked={option.id === edgeMenu.current}
                onClick={() => {
                  contextActions.onUpdateEdges(
                    targetEdgeIds.map((id) => ({ id, patch: option.patch })),
                  );
                  closeContextMenu();
                }}
              >
                <span className="canvas-context-menu__check" aria-hidden="true">
                  {option.id === edgeMenu.current && <Check size={12} />}
                </span>
                <span>{option.label}</span>
              </button>
            </Fragment>
          ))}
        </div>
      )}

      {activeSubmenu === 'arrange' && contextActions && (
        <div
          className="arrange-panel"
          role="dialog"
          aria-label="Align and distribute"
          style={besideMenu(240, 132)}
          onClick={(e) => e.stopPropagation()}
        >
          <ArrangeControls
            canRun={(cmd) => canArrange(cmd, targetIds, nodes)}
            onRun={(cmd) => {
              contextActions.onArrange(cmd, targetIds);
              closeContextMenu();
            }}
          />
        </div>
      )}

      {activeSubmenu === 'fragment' && contextActions?.onSaveFragment && (
        <SaveFragmentPanel
          defaultName={targetNodes.length === 1 ? String(targetNodes[0].data.label ?? '') : ''}
          nodeCount={targetNodes.length}
          onSave={(name) => {
            contextActions.onSaveFragment?.(targetIds, name);
            closeContextMenu();
          }}
          onClose={closeContextMenu}
          style={besideMenu(260, 190)}
        />
      )}

      {activeSubmenu === 'tags' && contextActions && hasNodes && (
        <div
          className="requirement-link-panel canvas-context-menu__tags"
          role="dialog"
          aria-label="Tags"
          style={besideMenu(280, 140)}
          onClick={(e) => e.stopPropagation()}
        >
          <SharedTagEditor
            nodes={targetNodes}
            onUpdateNodes={contextActions.onUpdateNodes}
            autoFocus
          />
        </div>
      )}

      {activeSubmenu === 'requirements' && contextActions && (
        <RequirementLinkPanel
          nodes={targetNodes}
          requirements={contextActions.requirements}
          onUpdateNodes={contextActions.onUpdateNodes}
          style={besideMenu(280, 340)}
        />
      )}
    </>,
    document.body,
  );
}
