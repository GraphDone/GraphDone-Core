import { COMPACT_WORKSPACE_QUERY, useCompactWorkspace } from '../hooks/useCompactWorkspace';
import { skipBackgroundPoll } from '../lib/hostedUsage';
import { QuickEditSurface } from './QuickEditSurface';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from 'react';
import { SemanticGraphOverview } from './SemanticGraphOverview';
import { SemanticRelationshipBrowser } from './SemanticRelationshipBrowser';
import { RelationshipPriorityControl } from './RelationshipPriorityControl';
import { GRAPH_OBSTACLES_EVENT, projectRelationshipPriority, RELATIONSHIP_PRIORITY_EVENT, relationshipPriorityLevel, relationshipPriorityTier, type RelationshipPriorityLevel } from '../lib/relationshipPriority';
import { indexSemanticRelationships, type RelationshipScope } from '../lib/semanticRelationships';
import { LayoutSaveStatus } from './LayoutSaveStatus';
import { GraphStatusDock } from './GraphStatusDock';
import ReactDOM from 'react-dom/client';
import { createPortal } from 'react-dom';
import * as d3 from 'd3';
import { Link2, Edit3, Trash2, Folder, FolderOpen, Plus, FileText, Settings, Maximize2, ArrowLeft, X, GitBranch, Minus, Unlink, Crosshair, GripVertical, Undo2 } from 'lucide-react';
import {
  getPriorityIconElement,
  getStatusIconElement,
  getTypeIconElement,
  getRelationshipIconElement,
  getRelationshipIconForD3,
  getTypeConfig,
  getStatusConfig,
  getStatusCompletionPercentage,
  WorkItemType,
  WorkItemStatus,
  AlertTriangle,
  AlertCircle,
  ListTodo,
  Target
} from '../constants/workItemConstants';
import { useQuery, useMutation, useApolloClient, gql } from '@apollo/client';
import { useGraph } from '../contexts/GraphContext';
import { useAuth } from '../contexts/AuthContext';
import { useNotifications } from '../contexts/NotificationContext';
import { useNavigate, useLocation } from 'react-router-dom';
import { GET_WORK_ITEMS, GET_EDGES, CREATE_EDGE, UPDATE_EDGE, DELETE_EDGE, CREATE_WORK_ITEM, UPDATE_WORK_ITEM, DELETE_WORK_ITEM } from '../lib/queries';
import { validateGraphData, getValidationSummary, ValidationResult } from '../utils/graphDataValidation';
import { DEFAULT_NODE_CONFIG } from '../constants/workItemConstants';

import { DeleteWorkItemModal } from './DeleteWorkItemModal';
import { RelationshipEditorWindow } from './RelationshipEditorWindow';
import { CreateWorkItemModal } from './CreateWorkItemModal';
import { CreateGraphModal } from './CreateGraphModal';
import { GraphSelectionModal } from './GraphSelectionModal';
import { UpdateGraphModal } from './UpdateGraphModal';
import { DeleteGraphModal } from './DeleteGraphModal';
import { ConnectWorkItemModal } from './ConnectWorkItemModal';
import { WorkItemDetailsModal } from './WorkItemDetailsModal';
import { NodeInspector } from './NodeInspector';
import { NodeQuickEdit, type QuickEditCommit } from './NodeQuickEdit';

import { WorkItem, WorkItemEdge } from '../types/graph';
import { endpointId, type ScreenBox } from '../lib/relationshipEdit';
import { RelationshipType, RELATIONSHIP_OPTIONS, getRelationshipConfig } from '../constants/workItemConstants';
import { useAdaptiveQuality } from '../hooks/useAdaptiveQuality';
import { useItemPresentation } from '../hooks/useItemPresentation';
import { nodeLifeClasses, nodeGlowFilter, isActiveStatus, isCompletedStatus, edgeFlowClass } from '../lib/nodeAnimations';
import { mergeSimulationNodes, mergeSimulationEdges } from '../lib/graphDataMerge';
import type { ObstacleBox } from '../lib/edgeLabelLayout';
import { createParallelEdgeRoute, edgeRouteLabel, edgeRouteArrowBounds, edgeSegmentHitsBox, projectEdgeRoutePointer, type EdgeRouteGeometry, type EdgeRouteLabel } from '../lib/edgeRouteGeometry';
import { PerfMeter, DriftMeter } from '../lib/perfMeter';
import { computeGraphFit, collectMiniMapPositions, type FitObstacle, type MiniMapSimulationNode } from '../lib/graphFit';
import { appendNodeControlGlyph, nodeControlGlyphTransform } from '../lib/nodeControlIcons';
import { graphItemLayout, itemTitleScale, measureGraphText, edgeLabelDimensions, PHONE_RELATIONSHIP_CHIP, compactRelationshipLabel, GRAPH_FONT_FAMILY, ITEM_TITLE_SIZE, ITEM_TITLE_LINE, ITEM_HEADER_HEIGHT, EDGE_LABEL_SIZE, ITEM_WIRE_WIDTH } from '../lib/graphSymbolLayout';
import { placeItemLabelsWithRetry } from '../lib/edgeLabelPlacement';
import { separateCards } from '../lib/separateCards';
import { organizeTopology } from '../lib/topologyOrganization';
import { clearFreeCards, framedZoom, labelGap, LABEL_MIN_ZOOM, LAYOUT_CHECKS, organizeWithLabelRoom, ORGANIZED_ZOOM_FLOOR, SMALL_GRAPH_ZOOM_FLOOR, WHOLE_FIT_MAX_CARDS, type LabelEdge, type LabelRoomOptions } from '../lib/labelClearance';
import { LocalItemNeighborhood } from './LocalItemNeighborhood';
import { frameOrganizedNeighborhood } from '../lib/organizationCamera';
import { DEFAULT_PHYSICS, collisionRadius, linkDistance, linkMaxDistance, linkStrength } from '../lib/physicsConfig';
import { computeCompactLayout, isHierarchicalLayout, parseLayoutMode, LAYOUT_MODE_STORAGE_KEY, type LayoutMode } from '../lib/layoutAlgorithms';
import { edgeBorderEndpoints, minEdgeLength, clampToMinNeighbors } from '../lib/edgeGeometry';
import { directionStrategy, arrowVisibility, perpendicularOffset } from '../lib/edgeLOD';
import { edgeLabelHasCurrentPlacement, edgeNeedsPaintGeometry } from '../lib/edgePaintScope';
import { assignParallelEdgeIndices } from '../lib/parallelEdges';
import { isTap, touchHitSize, isCoarsePointer } from '../lib/touchInteraction';
import { usePositionSaveQueue } from '../hooks/usePositionSaveQueue';
import { spawnCelebration } from '../lib/celebration';
import { buildNeighborhood } from '../lib/graphAdjacency';
import { UndoStack } from '../lib/undoStack';
import { createSerialQueue } from '../lib/serialQueue';
import { GraphZoomContext } from './GraphZoomContext';
import type { Rect, ZoomLevel } from '../lib/graphZoomContext';

// Level-of-detail zoom thresholds (single source of truth): below each scale the
// matching per-node detail is hidden, for legibility and paint cost. (Values are
// the ones the graph actually ran on — a stale shadowing duplicate was removed.)
const LOD_THRESHOLDS = {
  VERY_FAR: 0.3, // below: viewport-cull, basic shapes only
  FAR: 0.5,      // below: hide type text + edit/grow/expand/descend icons
  CLOSE: 0.6,    // below: hide descriptions, sub-graph counts (edge labels follow card titles)
};

// Above this node count a graph is "dense": the continuous living-graph effects
// (breathing/ache/flow animations + per-node drop-shadow halos) are gated off
// via data-dense regardless of the quality tier, because repainting that many
// filtered layers each frame collapses FPS. Below it, the full aesthetic stays.
const DENSE_GRAPH_NODE_THRESHOLD = 150;

// Below this zoom scale on a dense graph, per-node detail (text, icons, status/
// priority bars) is unreadable, so it is hidden outright (data-simplify) — each
// node renders as just its colored card. This is the dominant win for the
// whole-graph view, where every element is on screen and painted each frame.
const SIMPLIFY_SCALE = 0.45;

// Below this (much smaller) scale a dense graph is in "dot mode": edges are
// sub-pixel hairlines and nodes are tiny, so edges are hidden entirely and their
// per-tick positioning skipped. This roughly halves the painted element count
// (edges are ~half of what's left after simplify), which is the only lever that
// helps the paint-bound whole-graph pan/zoom. Edges return when you zoom past it.
const DOT_SCALE = 0.2;

// The smallest zoom a phone frames the graph at: small cards still show their
// title (kept at 14 px on screen) and status stripe.
const PHONE_READABLE_SCALE = 0.5;

// The label size the automatic layouts leave room for: a drawn relationship's
// measured label ("+N" included once the renderer has set it), else none.
const drawnLabel = (edge: any) => edge._priorityVisible === false ? null
  : edge._labelDims ?? edgeLabelDimensions(measureGraphText(getRelationshipConfig(edge.type as RelationshipType)?.label || '', EDGE_LABEL_SIZE));

// A new arrangement places labels afresh from the middle of their edges, where
// the layout left them room; the renderer otherwise starts from each label's
// last spot. A label a person dragged keeps its place.
const forgetLabelSpots = (edges: any[]) => {
  for (const edge of edges) if (!edge.labelTUser) delete edge.labelT;
};

// Screen rectangles of the fixed graph controls and MiniMap, inside the graph
// area, that a camera fit keeps cards out of.
function graphFitObstacles(container: HTMLElement, minimumScale: number): FitObstacle[] {
  const width = container.clientWidth;
  const height = container.clientHeight;
  const containerRect = container.getBoundingClientRect();
  const gap = 12;
  return Array.from(document.querySelectorAll<HTMLElement>('[data-graph-fit-obstacle="true"]'))
    // A passive save note lets taps through and disappears on its own; it
    // must not reframe the camera under a person's first touch.
    .filter(element => element.dataset.layoutSavePassive !== 'true' && !(minimumScale > 0 && element.dataset.layoutSaveProgress === 'true'))
    .map(element => {
      const rect = element.getBoundingClientRect();
      return {
        left: Math.max(0, Math.min(width, rect.left - containerRect.left - gap)),
        top: Math.max(0, Math.min(height, rect.top - containerRect.top - gap)),
        right: Math.max(0, Math.min(width, rect.right - containerRect.left + gap)),
        bottom: Math.max(0, Math.min(height, rect.bottom - containerRect.top + gap)),
      };
    });
}

// Utility functions
const getSmoothedOpacity = (scale: number, threshold: number, fadeRange: number = 0.2) => {
  if (scale >= threshold + fadeRange) return 1;
  if (scale <= threshold - fadeRange) return 0;
  return (scale - (threshold - fadeRange)) / (fadeRange * 2);
};

function fittedTitleTransform(element: SVGGElement): string {
  const cy = Number(element.getAttribute('data-cy')) || 0;
  const scale = Number(element.getAttribute('data-title-scale')) || 1;
  return `translate(0,${cy}) scale(${scale}) translate(0,${-cy})`;
}

function renderItemTitle(element: SVGGElement, item: WorkItem, layout: ReturnType<typeof graphItemLayout>) {
  const node = d3.select(element);
  node.selectAll('.node-title-group').remove();
  const group = node.append('g').attr('class', 'node-title-group').attr('data-cy', layout.titleCenterY).attr('data-title-scale', layout.titleScale);
  group.append('title').text(item.title);
  layout.title.forEach((line, index) => {
    group.append('text').attr('class', 'node-title-text').attr('x', 0).attr('y', layout.titleY + index * ITEM_TITLE_LINE)
      .attr('text-anchor', 'middle').attr('dominant-baseline', 'middle').text(line)
      .style('font-family', GRAPH_FONT_FAMILY).style('font-size', `${ITEM_TITLE_SIZE}px`).style('font-weight', '600')
      .style('fill', isCompletedStatus(item.status) ? '#b9c7d7' : '#f1f5f9').style('opacity', layout.titleVisible ? 1 : 0).style('pointer-events', 'none');
  });
  group.attr('transform', fittedTitleTransform(group.node()!));
}

function renderItemMetadata(element: SVGGElement, item: WorkItem, layout: ReturnType<typeof graphItemLayout>) {
  const group = d3.select(element);
  group.selectAll('.node-meta, .node-compact-status').remove();
  // A small card keeps only its title, so a stripe down its left edge carries
  // the status colour; it stays a few pixels wide at any zoom.
  if (layout.compact) group.append('rect').attr('class', 'node-compact-status').attr('aria-hidden', 'true')
    .attr('x', -layout.width / 2 + 4).attr('y', -layout.height / 2 + 6)
    .attr('width', Math.min(9, 5 * layout.titleScale)).attr('height', Math.max(0, layout.height - 12)).attr('rx', Math.min(4.5, 2.5 * layout.titleScale))
    .attr('fill', getStatusConfig(item.status as WorkItemStatus).hexColor).style('pointer-events', 'none');
  const meta = group.append('g').attr('class', 'node-meta').style('pointer-events', 'none').style('display', () => layout.compact ? 'none' : null);
  const status = getStatusConfig(item.status as WorkItemStatus);
  const priority = Math.round((item.priority || 0) * 100);
  meta.append('circle').attr('cx', -layout.width / 2 + 17).attr('cy', layout.footerY).attr('r', 3.5).attr('fill', status.hexColor);
  meta.append('text').attr('class', 'status-percentage-text').attr('x', -layout.width / 2 + 28).attr('y', layout.footerY)
    .attr('dominant-baseline', 'middle').text(status.label).style('font-family', GRAPH_FONT_FAMILY).style('font-size', '14px').style('font-weight', '500').style('fill', '#dbe5ee');
  meta.append('text').attr('class', 'priority-percentage-text').attr('x', layout.width / 2 - 14).attr('y', layout.footerY)
    .attr('text-anchor', 'end').attr('dominant-baseline', 'middle').text(`P ${priority}%`).style('font-family', GRAPH_FONT_FAMILY).style('font-size', '14px').style('font-weight', '500').style('fill', '#b9c7d7')
    .append('title').text(`Priority ${priority}%`);
}

// Hex color → normalized 0..1 RGB for SVG feColorMatrix glow filters.
const hexToRgb = (hex: string) => {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return result ? {
    r: parseInt(result[1], 16) / 255,
    g: parseInt(result[2], 16) / 255,
    b: parseInt(result[3], 16) / 255
  } : { r: 0.06, g: 0.73, b: 0.51 }; // fallback green
};

// Build (replacing any prior) an animated SVG glow filter on `defs`: a colored
// gaussian blur (pulsing stdDeviation) merged back over the source. Shared by the
// node / selected-node / edge glow effects, which differ only in id, region,
// blur size, animation values and duration.
const createGlowFilter = (
  defs: any,
  filterId: string,
  color: string,
  opts: { stdDeviation: string; animValues: string; dur: string; x?: string; y?: string; width?: string; height?: string }
) => {
  defs.select(`#${filterId}`).remove();
  const filter = defs.append('filter')
    .attr('id', filterId)
    .attr('x', opts.x ?? '-100%')
    .attr('y', opts.y ?? '-100%')
    .attr('width', opts.width ?? '300%')
    .attr('height', opts.height ?? '300%');
  const rgb = hexToRgb(color);
  filter.append('feColorMatrix')
    .attr('in', 'SourceGraphic')
    .attr('type', 'matrix')
    .attr('values', `0 0 0 0 ${rgb.r} 0 0 0 0 ${rgb.g} 0 0 0 0 ${rgb.b} 0 0 0 1 0`);
  const blur = filter.append('feGaussianBlur')
    .attr('stdDeviation', opts.stdDeviation)
    .attr('result', 'coloredBlur');
  blur.append('animate')
    .attr('attributeName', 'stdDeviation')
    .attr('values', opts.animValues)
    .attr('dur', opts.dur)
    .attr('repeatCount', 'indefinite');
  const feMerge = filter.append('feMerge');
  feMerge.append('feMergeNode').attr('in', 'coloredBlur');
  feMerge.append('feMergeNode').attr('in', 'SourceGraphic');
  return filter;
};

interface NodeMenuState {
  node: WorkItem | null;
  position: { x: number; y: number };
  visible: boolean;
}

interface EdgeMenuState {
  edge: WorkItemEdge | null;
  position: { x: number; y: number };
  visible: boolean;
}

interface DragState {
  isDragging: boolean;
  offset: { x: number; y: number };
}

interface InteractiveGraphVisualizationProps {
  onResetLayout?: () => void;
  /** Notifies the host (Workspace) which node is selected, so a docked
   *  inspector can show its contents/diagram. Fires null on deselect. */
  onNodeSelected?: (node: WorkItem | null) => void;
  /** When true (phone "locked" mode), node + edge-label dragging is disabled so
   *  a touch gesture pans the canvas instead of accidentally moving things. */
  interactionLocked?: boolean;
  quickEditRequest?: WorkItem | null;
  onQuickEditRequestHandled?: () => void;
  /** Start connecting from this item (the inspector's Connect button). */
  connectRequest?: WorkItem | null;
  onConnectRequestHandled?: () => void;
  /** Workspace-scoped history lets the primary create modal and graph gestures
   * share the same Ctrl/Cmd+Z and touch context-menu undo action. */
  undoStack?: UndoStack;
}

export function InteractiveGraphVisualization({ onResetLayout, onNodeSelected, interactionLocked, quickEditRequest, onQuickEditRequestHandled, connectRequest, onConnectRequestHandled, undoStack: workspaceUndoStack }: InteractiveGraphVisualizationProps = {}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  // Live-readable lock flag for d3 drag filters (avoids re-binding handlers on toggle).
  const interactionLockedRef = useRef<boolean>(!!interactionLocked);
  useEffect(() => { interactionLockedRef.current = !!interactionLocked; }, [interactionLocked]);
  const { currentGraph, availableGraphs, descendInto, canEditGraph } = useGraph();
  const canEditCurrentGraph = !!currentGraph && canEditGraph(currentGraph.id);
  const canEditCurrentGraphRef = useRef(canEditCurrentGraph);
  canEditCurrentGraphRef.current = canEditCurrentGraph;
  // descendInto from context isn't memoized; hold the latest in a ref so the
  // D3-bound node click handler can call it without re-binding every render.
  const descendIntoRef = useRef(descendInto);
  // Camera persistence: remember the user's view per-graph + auto-fit once.
  const currentGraphIdRef = useRef<string | undefined>(currentGraph?.id);
  currentGraphIdRef.current = currentGraph?.id;
  const fittedGraphsRef = useRef<Set<string>>(new Set());
  const cameraSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cameraManuallyPositionedRef = useRef(false);
  const cameraInteractionEpochRef = useRef(0);
  const markCameraManual = useCallback(() => {
    cameraManuallyPositionedRef.current = true;
    cameraInteractionEpochRef.current += 1;
  }, []);
  useEffect(() => { cameraManuallyPositionedRef.current = false; cameraInteractionEpochRef.current += 1; }, [currentGraph?.id]);
  // Mirrors isSimplified for the d3 tick closure (which captures stale render
  // values otherwise). Lets updateEdgePositions skip hidden arrow/label work.
  const simplifiedRef = useRef(false);
  // Dot mode (extreme zoom-out): edges are hidden, so skip their per-tick work.
  const dotModeRef = useRef(false);
  descendIntoRef.current = descendInto;
  // The inline-rename overlay tracks its node live (drag/tick/zoom) via rAF,
  // because its position derives from currentTransform which only updates on zoom.
  const inlineEditRef = useRef<HTMLDivElement>(null);
  // PR-3 expand-in-place: a readable peek panel anchored to a node on the canvas
  // (Card/Contents/Diagram at full size, independent of zoom). Like the rename
  // box, it tracks its node every frame via rAF.
  const [expandedNode, setExpandedNode] = useState<WorkItem | null>(null);
  const expandPanelRef = useRef<HTMLDivElement>(null);
  const expandedNodeIdRef = useRef<string | null>(null);
  const expandedReturnFocusIdRef = useRef<string | null>(null);
  expandedNodeIdRef.current = expandedNode?.id ?? null;
  // Return focus to a card's header control after its dialog closes. Compact
  // cards hide their header controls and are themselves the keyboard control,
  // so focus the card then instead of losing focus to <body>.
  const focusNodeControl = useCallback((nodeId: string, selector: string) => {
    const trigger = Array.from(
      containerRef.current?.querySelectorAll<SVGGElement>(selector) ?? []
    ).find(element => element.dataset.nodeId === nodeId);
    const card = trigger?.closest<SVGGElement>('.node');
    (card?.getAttribute('data-detail') === 'compact' ? card : trigger)?.focus({ preventScroll: true });
    return trigger;
  }, []);
  const closeExpandedNode = useCallback(() => {
    const returnFocusId = expandedReturnFocusIdRef.current;
    expandedReturnFocusIdRef.current = null;
    setExpandedNode(null);
    if (!returnFocusId) return;
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      focusNodeControl(returnFocusId, '.node-expand-icon')?.setAttribute('aria-expanded', 'false');
    });
  }, [focusNodeControl]);
  const toggleExpandedNode = useCallback((n: WorkItem) => {
    setExpandedNode((prev) => (prev?.id === n.id ? null : n));
  }, []);
  const toggleExpandedNodeRef = useRef(toggleExpandedNode);
  toggleExpandedNodeRef.current = toggleExpandedNode;
  const { currentUser } = useAuth();
  const { showSuccess, showError } = useNotifications();
  const navigate = useNavigate();
  const location = useLocation();
  const { tier: qualityTier, profile: qualityProfile } = useAdaptiveQuality();
  const qualityProfileRef = useRef(qualityProfile);
  qualityProfileRef.current = qualityProfile;

  // Fullscreen mode abandoned - keeping single view mode

  // Prevent body scroll when graph view is active
  useEffect(() => {
    const originalBodyOverflow = window.getComputedStyle(document.body).overflow;
    const originalHtmlOverflow = window.getComputedStyle(document.documentElement).overflow;
    
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    
    return () => {
      document.body.style.overflow = originalBodyOverflow;
      document.documentElement.style.overflow = originalHtmlOverflow;
    };
  }, []);
  
  const { data: workItemsData, loading, error, refetch } = useQuery(GET_WORK_ITEMS, {
    variables: currentGraph ? {
      where: {
        graph: {
          id: currentGraph.id
        }
      }
    } : { where: {} },
    fetchPolicy: currentGraph ? 'cache-and-network' : 'cache-only',
    // Cross-client freshness without the 2s idle hammer: poll every minute and skip
    // the tick entirely while the tab is hidden. Own edits still refetch instantly.
    pollInterval: 60000,
    skipPollAttempt: skipBackgroundPoll,
    errorPolicy: 'all'
  });

  const edgeQueryVariables = currentGraph ? {
    where: {
      OR: [
        { source: { graph: { id: currentGraph.id } } },
        { target: { graph: { id: currentGraph.id } } },
      ],
    },
  } : { where: {} };

  const { data: edgesData, loading: edgesLoading, error: edgesError, refetch: refetchEdges } = useQuery(GET_EDGES, {
    variables: edgeQueryVariables,
    fetchPolicy: currentGraph ? 'cache-and-network' : 'cache-only',
    // Cross-client freshness without the 2s idle hammer: poll every minute and skip
    // the tick entirely while the tab is hidden. Own edits still refetch instantly.
    pollInterval: 60000,
    skipPollAttempt: skipBackgroundPoll,
    errorPolicy: 'all'
  });

  // Mutation for creating work items
  const [createNodeMutation] = useMutation(CREATE_WORK_ITEM, {
    refetchQueries: [
      { 
        query: GET_WORK_ITEMS,
        variables: currentGraph ? {
          where: {
            graph: {
              id: currentGraph.id
            }
          }
        } : { where: {} }
      }
    ],
    awaitRefetchQueries: true
  });

  // Mutation for creating edges
  const [createEdgeMutation] = useMutation(CREATE_EDGE, {
    refetchQueries: [
      // Every open connection list, whatever its filter: the header's
      // "N connections" reads its own GetEdges query (#262).
      'GetEdges',
      // Refetch all edges for graph visualization (matches ConnectNodeModal)
      { 
        query: GET_EDGES,
        variables: {}
      },
      // Refetch edges for current graph
      { 
        query: GET_EDGES, 
        variables: edgeQueryVariables,
      },
      // Refetch work items for current graph
      { 
        query: GET_WORK_ITEMS, 
        variables: currentGraph ? {
          where: {
            graph: {
              id: currentGraph.id
            }
          }
        } : {}
      }
    ],
    awaitRefetchQueries: true,
    optimisticResponse: (vars) => {
      const input = vars.input[0];
      return {
        createEdges: {
          edges: [{
            id: `temp-${Date.now()}`,
            type: input.type,
            weight: input.weight,
            source: { id: 'temp-source' },
            target: { id: 'temp-target' }
          }]
        }
      };
    },
    onError: (_error) => {
      // Error handled by GraphQL error boundary
    }
  });

  // Mutation for updating work item positions
  const [updateWorkItemMutation] = useMutation(UPDATE_WORK_ITEM, {
    refetchQueries: [
      { 
        query: GET_WORK_ITEMS,
        variables: currentGraph ? {
          where: {
            graph: {
              id: currentGraph.id
            }
          }
        } : { where: {} }
      },
      { 
        query: GET_EDGES,
        variables: edgeQueryVariables,
      }
    ],
    awaitRefetchQueries: true, // Wait for refetch to complete
    errorPolicy: 'all',
    onCompleted: (data) => {
      // Don't force reinitialization - let data updates flow through naturally
    },
    onError: (error) => {
      console.error('Node update failed:', error);
    }
  });

  const [deleteWorkItemMutation] = useMutation(DELETE_WORK_ITEM, {
    refetchQueries: [
      { query: GET_WORK_ITEMS, variables: currentGraph ? { where: { graph: { id: currentGraph.id } } } : { where: {} } },
      { query: GET_EDGES, variables: edgeQueryVariables }
    ]
  });
  
  const [nodeMenu, setNodeMenu] = useState<NodeMenuState>({ node: null, position: { x: 0, y: 0 }, visible: false });
  const [edgeMenu, setEdgeMenu] = useState<EdgeMenuState>({ edge: null, position: { x: 0, y: 0 }, visible: false });
  const [menuDragState, setMenuDragState] = useState<DragState>({ isDragging: false, offset: { x: 0, y: 0 } });

  const [isConnecting, setIsConnecting] = useState(false);
  const [connectionSource, setConnectionSource] = useState<string | null>(null);
  const [selectedRelationType, setSelectedRelationType] = useState<RelationshipType>('RELATES_TO');
  const [validationResult, setValidationResult] = useState<ValidationResult | null>(null);
  const [showDataHealth, setShowDataHealth] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showCreateNodeModal, setShowCreateNodeModal] = useState(false);
  const [showNodeDetailsModal, setShowNodeDetailsModal] = useState(false);
  const [showConnectModal, setShowConnectModal] = useState(false);
  // Fingers currently on the screen, anywhere: a pinch whose second finger lands
  // off the card must still cancel the card's long-press menu (#262).
  const activeTouchesRef = useRef(0);
  const multiTouchCountRef = useRef(0); // bumps whenever a second finger lands
  useEffect(() => {
    const track = (e: TouchEvent) => {
      activeTouchesRef.current = e.touches.length;
      if (e.type === 'touchstart' && e.touches.length > 1) multiTouchCountRef.current++;
    };
    window.addEventListener('touchstart', track, { capture: true, passive: true });
    window.addEventListener('touchend', track, { capture: true, passive: true });
    window.addEventListener('touchcancel', track, { capture: true, passive: true });
    return () => {
      window.removeEventListener('touchstart', track, { capture: true });
      window.removeEventListener('touchend', track, { capture: true });
      window.removeEventListener('touchcancel', track, { capture: true });
    };
  }, []);
  const [connectModalInitialTab, setConnectModalInitialTab] = useState<'connect' | 'disconnect'>('connect');
  const [openedFromDeleteModal, setOpenedFromDeleteModal] = useState(false);
  const [showCreateGraphModal, setShowCreateGraphModal] = useState(false);
  const [showGraphSwitcher, setShowGraphSwitcher] = useState(false);
  const [showUpdateGraphModal, setShowUpdateGraphModal] = useState(false);
  const [showDeleteGraphModal, setShowDeleteGraphModal] = useState(false);
  const [selectedNode, setSelectedNode] = useState<WorkItem | null>(null);
  // Lift selection to the host (Workspace) for the docked inspector. One effect
  // captures every path that changes selectedNode (node click, edit icon,
  // background-click deselect) without instrumenting each call site.
  useEffect(() => {
    onNodeSelected?.(selectedNode);
  }, [selectedNode, onNodeSelected]);
  const lastSelectedNodeRef = useRef<any>(null); // Track last selected node for centering
  const [selectedEdge, setSelectedEdge] = useState<WorkItemEdge | null>(null);
  const [itemLabelCount, setItemLabelCount] = useState(0);
  const [itemRelationshipScope, setItemRelationshipScope] = useState<RelationshipScope | null>(null);
  const itemRelationshipTriggerRef = useRef<HTMLButtonElement>(null);
  const itemPairTriggerRef = useRef<HTMLElement | SVGElement | null>(null);
  const [localItemActive, setLocalItemActive] = useState(false);
  const [localFocusRequest, setLocalFocusRequest] = useState<{id:string;sequence:number;scope:string|null}>();
  const localFocusSequenceRef = useRef(0);
  const requestLocalFocus = useCallback((id:string)=>setLocalFocusRequest({id,sequence:++localFocusSequenceRef.current,scope:activeLayoutScopeRef.current}),[]);
  const acknowledgeLocalFocus = useCallback((sequence:number)=>setLocalFocusRequest(previous=>previous?.sequence===sequence?undefined:previous),[]);
  const localItemActiveRef = useRef(false);
  const handleLocalActive = useCallback((active: boolean) => {localItemActiveRef.current=active;setLocalItemActive(active);},[]);
  const localItemBoardRef = useRef(false);
  const handleLocalBoard = useCallback((active: boolean) => { localItemBoardRef.current = active; }, []);
  const [localItemControls, setLocalItemControls] = useState<React.ReactNode>(null);
  const [localItemFooter, setLocalItemFooter] = useState<React.ReactNode>(null);
  const browseLocalRelationships = useCallback((scope: RelationshipScope, trigger: HTMLElement | SVGElement) => {
    itemPairTriggerRef.current = trigger;
    setItemRelationshipScope(scope);
  }, []);
  const inspectLocalItem = useCallback((id: string) => {
    const item = simulationRef.current?.nodes().find(node => node.id === id);
    if (!item) return;
    const focusId = containerRef.current?.querySelector<HTMLElement>('[data-local-focus]')?.dataset.localFocus;
    const triggers = Array.from(containerRef.current?.querySelectorAll<HTMLButtonElement>('[data-local-open]') ?? []);
    (triggers.find(button => button.dataset.localOpen === id) ?? triggers.find(button => button.dataset.localOpen === focusId))?.focus({preventScroll:true});
    setSelectedNode({ ...item });
    setSelectedNodes(new Set([id]));
    setEditingEdge(null);
  }, []);
  const navigateLocalItem = useCallback((id: string, saved?: {x:number;y:number;scale:number}) => {
    const item = simulationRef.current?.nodes().find(node => node.id === id);
    const svg = svgRef.current, container = containerRef.current, zoom = zoomBehaviorRef.current;
    if (!item || !svg || !container || !zoom) return;
    markCameraManual();
    if (currentGraphIdRef.current) fittedGraphsRef.current.add(currentGraphIdRef.current);
    const k = saved?.scale ?? Math.max(0.65, d3.zoomTransform(svg).k);
    const transform = d3.zoomIdentity.translate(saved?.x ?? container.clientWidth / 2 - item.x * k, saved?.y ?? container.clientHeight / 2 - item.y * k).scale(k);
    d3.select(svg).interrupt().transition().duration(450).call(zoom.transform, transform);
  }, []);
  const closeItemRelationships = useCallback(() => {
    const trigger = itemPairTriggerRef.current;
    itemPairTriggerRef.current = null;
    setItemRelationshipScope(null);
    requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      // Return to whatever opened the list. A connection label counts only
      // while it still opens that pair's list (with nothing summarized it
      // becomes the connection's edit button); otherwise focus goes to
      // "Browse all relationships".
      const staleLabel = trigger?.classList.contains('edge-label-group') && trigger.dataset.pairBrowser !== 'true';
      if (trigger?.isConnected && !staleLabel) trigger.focus({preventScroll:true});
      if (document.activeElement !== trigger) itemRelationshipTriggerRef.current?.focus({preventScroll:true});
    });
  }, []);
  useEffect(() => { setItemRelationshipScope(null); setItemLabelCount(0); itemPairTriggerRef.current = null; }, [currentGraph?.id]);
  const [createNodePosition, setCreateNodePosition] = useState<{ x: number; y: number; z: number } | undefined>(undefined);
  const [currentTransform, setCurrentTransform] = useState({ x: 0, y: 0, scale: 1 });
  const [editingEdge, setEditingEdge] = useState<{ edge: WorkItemEdge; position: { x: number; y: number }; avoid?: ScreenBox } | null>(null);
  // D3 builds the canvas once per data change; it reads the edited edge here so
  // a rebuild (after a type change or flip) keeps marking the right wire.
  const editingEdgeIdRef = useRef<string | null>(null);
  editingEdgeIdRef.current = editingEdge?.edge.id ?? null;
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragStart, setDragStart] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [contextMenuPosition, setContextMenuPosition] = useState<{ x: number; y: number; graphX: number; graphY: number } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const [contextMenuPlacement, setContextMenuPlacement] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  const [isFlippingEdge, setIsFlippingEdge] = useState(false);
  const [selectedNodes, setSelectedNodes] = useState<Set<string>>(new Set());
  // Inline rename: an input floats over the node — no modal (W2)
  const [inlineEdit, setInlineEdit] = useState<{ nodeId: string; value: string; original: string; graphX: number; graphY: number; scope: string | null } | null>(null);
  // PR #87: quick in-context node editor (double-click a node) — edits every
  // field without the heavy details modal. Holds the work item being edited.
  const [quickEditNode, setQuickEditNode] = useState<any | null>(null);
  const [quickEditWrites] = useState(createSerialQueue);
  const quickEditNodeId = quickEditNode?.id ?? null;
  const quickEditReturnFocusIdRef = useRef<string | null>(null);
  const closeQuickEdit = useCallback(() => {
    const returnFocusId = quickEditReturnFocusIdRef.current;
    quickEditReturnFocusIdRef.current = null;
    setQuickEditNode(null);
    if (!returnFocusId) return;
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      const focusId = containerRef.current?.querySelector<HTMLElement>('[data-local-focus]')?.dataset.localFocus;
      const projected = Array.from(containerRef.current?.querySelectorAll<HTMLButtonElement>('[data-local-open]') ?? []);
      const localTrigger = projected.find(button => button.dataset.localOpen === returnFocusId) ?? projected.find(button => button.dataset.localOpen === focusId);
      if (localTrigger) {localTrigger.focus({preventScroll:true});return;}
      focusNodeControl(returnFocusId, '.node-edit-icon');
    });
  }, [focusNodeControl]);
  useEffect(() => {
    if (!quickEditRequest) return;
    setInlineEdit(null);
    setExpandedNode(null);
    quickEditReturnFocusIdRef.current = quickEditRequest.id;
    setQuickEditNode(quickEditRequest);
    onQuickEditRequestHandled?.();
  }, [quickEditRequest, onQuickEditRequestHandled]);
  // Connect from the inspector: works at any zoom, including when cards are
  // compact and their "+" is hidden (#262). Next tap/click on an item connects.
  useEffect(() => {
    if (!connectRequest) return;
    onConnectRequestHandled?.();
    if (!canEditCurrentGraph) return;
    setInlineEdit(null);
    setExpandedNode(null);
    setNodeMenu({ node: null, position: { x: 0, y: 0 }, visible: false });
    setConnectionSource(connectRequest.id);
    setIsConnecting(true);
  }, [canEditCurrentGraph, connectRequest, onConnectRequestHandled]);

  // D3 handlers are bound once at init and the init effect intentionally
  // avoids re-initialising on mode changes — so handlers would capture STALE
  // mode state. Mirror it into refs that handlers read live.
  const isConnectingRef = useRef(false);
  const connectionSourceRef = useRef<string | null>(null);
  isConnectingRef.current = isConnecting;
  connectionSourceRef.current = connectionSource;
  const selectedRelationTypeRef = useRef<RelationshipType>('RELATES_TO');

  // FLOW-3: every mutation registers its inverse — experimentation is safe
  const localUndoStackRef = useRef(new UndoStack(36));
  const undoStack = workspaceUndoStack ?? localUndoStackRef.current;
  const [undoLabel, setUndoLabel] = useState<string | null>(() => undoStack.peekLabel());
  useEffect(() => {
    setUndoLabel(undoStack.peekLabel());
    return undoStack.onChange(() => setUndoLabel(undoStack.peekLabel()));
  }, [undoStack]);
  const runUndo = useCallback(async () => {
    try {
      const action = await undoStack.undo();
      if (action) showSuccess(`Undid: ${action.label}`);
    } catch {
      showError('Could not undo that — the server refused');
    }
  }, [undoStack]);
  // Esc always works: pop one mode level, never trap the user
  // (docs/design/interaction-model.md, principle 3). Connection mode and the
  // edge-type selector were keyboard traps before this.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (isConnecting) {
        setIsConnecting(false);
        setConnectionSource(null);
        return;
      }
      if (editingEdge) {
        setEditingEdge(null);
        return;
      }
      if (nodeMenu.visible) {
        setNodeMenu({ node: null, position: { x: 0, y: 0 }, visible: false });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isConnecting, editingEdge, nodeMenu.visible]);

  // The edge being edited glows for the whole session of the editor —
  // applied reactively (init-time attr checks captured stale editingEdge).
  useEffect(() => {
    if (!svgRef.current) return;
    const svg = d3.select(svgRef.current);
    const id = editingEdge?.edge?.id ?? null;
    svg.selectAll('.edge').classed('edge-editing', (d: any) => !!id && d?.id === id);
    svg.selectAll('.edge-label-group').classed('edge-editing-label', (d: any) => !!id && d?.id === id);
    return () => {
      svg.selectAll('.edge').classed('edge-editing', false);
      svg.selectAll('.edge-label-group').classed('edge-editing-label', false);
    };
  }, [editingEdge?.edge?.id]);

  // Grow-mode ghost preview: a dashed line + ghost circle follow the cursor
  // from the source node, so the next click's meaning is always visible.
  useEffect(() => {
    if (!isConnecting || !connectionSource || !svgRef.current) return;
    const svg = d3.select(svgRef.current);
    const g = svg.select<SVGGElement>('.main-graph-group');
    if (g.empty()) return;
    const sourceNode = (simulationRef.current?.nodes() as any[])?.find((n: any) => n.id === connectionSource);
    if (!sourceNode) return;

    const preview = g.append('g').attr('class', 'grow-preview').style('pointer-events', 'none');
    const previewLine = preview.append('line')
      .attr('stroke', '#34d399')
      .attr('stroke-width', 2)
      .attr('stroke-dasharray', '6 5')
      .attr('opacity', 0.8)
      .attr('x1', sourceNode.x).attr('y1', sourceNode.y)
      .attr('x2', sourceNode.x).attr('y2', sourceNode.y);
    const previewGhost = preview.append('circle')
      .attr('r', 14)
      .attr('fill', 'rgba(52, 211, 153, 0.15)')
      .attr('stroke', '#34d399')
      .attr('stroke-dasharray', '4 4')
      .attr('stroke-width', 1.5)
      .attr('cx', sourceNode.x).attr('cy', sourceNode.y);
    svg.on('mousemove.grow', (event: MouseEvent) => {
      const [mx, my] = d3.pointer(event, g.node() as any);
      previewLine.attr('x1', sourceNode.x).attr('y1', sourceNode.y).attr('x2', mx).attr('y2', my);
      previewGhost.attr('cx', mx).attr('cy', my);
    });

    return () => {
      svg.on('mousemove.grow', null);
      preview.remove();
    };
  }, [isConnecting, connectionSource]);

  
  // Handle dragging for relationship selector
  useEffect(() => {
    let animationFrame: number | null = null;
    
    const handleMouseMove = (e: MouseEvent) => {
      if (isDragging && editingEdge) {
        if (animationFrame) {
          cancelAnimationFrame(animationFrame);
        }
        
        animationFrame = requestAnimationFrame(() => {
          const newX = e.clientX - dragStart.x;
          const newY = e.clientY - dragStart.y;
          setDragOffset({ x: newX, y: newY });
        });
      }
    };

    const handleMouseUp = () => {
      if (isDragging) {
        setIsDragging(false);
        if (animationFrame) {
          cancelAnimationFrame(animationFrame);
        }
      }
    };

    if (isDragging) {
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'grabbing';
      
      return () => {
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
        document.body.style.userSelect = '';
        document.body.style.cursor = '';
        if (animationFrame) {
          cancelAnimationFrame(animationFrame);
        }
      };
    }
    
    // Return cleanup function for when not dragging
    return () => {
      if (animationFrame) {
        cancelAnimationFrame(animationFrame);
      }
    };
  }, [isDragging, dragStart, editingEdge]);


  // Helper function to apply glow effect immediately when node is clicked
  const applyNodeGlowImmediately = useCallback((node: WorkItem) => {
    if (!svgRef.current) return;
    
    const svg = d3.select(svgRef.current);
    const defs = svg.select(':scope > defs');
    
    const nodeTypeConfig = getTypeConfig(node.type as WorkItemType);
    const nodeColor = nodeTypeConfig.hexColor;
    const filterId = `node-glow-${node.type.toLowerCase()}`;
    
    createGlowFilter(defs, filterId, nodeColor, { stdDeviation: '15', animValues: '10;20;10', dur: '2s' });

    // Apply the type-specific glow filter immediately
    svg.selectAll('.node-bg')
      .filter((d: any) => d && d.id === node.id)
      .style('filter', `url(#${filterId})`);
  }, []);

  // Apply glow effect to active dialog elements after D3 renders
  useEffect(() => {
    if (!svgRef.current) return;
    
    const svg = d3.select(svgRef.current);
    const defs = svg.select(':scope > defs');
    
    // Remove glow and reset properties from all elements first
    svg.selectAll('.node-bg').style('filter', null);
    svg.selectAll('.edge')
      .style('filter', null)
      .attr('stroke-width', ITEM_WIRE_WIDTH); // Reset to normal thickness
    
    // Apply type-specific glow to active node if nodeMenu is visible
    if (nodeMenu.visible && nodeMenu.node) {
      const nodeTypeConfig = getTypeConfig(nodeMenu.node.type as WorkItemType);
      const nodeColor = nodeTypeConfig.hexColor;
      const filterId = `node-glow-${nodeMenu.node.type.toLowerCase()}`;
      
      createGlowFilter(defs, filterId, nodeColor, { stdDeviation: '15', animValues: '10;20;10', dur: '2s' });

      // Apply the type-specific glow filter
      svg.selectAll('.node-bg')
        .filter((d: any) => d && d.id === nodeMenu.node?.id)
        .style('filter', `url(#${filterId})`);
    }
    
    // Apply glow effects to all selected nodes (for multi-select)
    if (selectedNodes.size > 0) {
      const nodeIdsArray = Array.from(selectedNodes);
      
      // Group nodes by type for efficient filter creation
      const nodesByType = new Map<string, string[]>();
      
      svg.selectAll('.node-bg')
        .filter((d: any) => d && nodeIdsArray.includes(d.id))
        .each((d: any) => {
          const nodeType = d.type.toLowerCase();
          if (!nodesByType.has(nodeType)) {
            nodesByType.set(nodeType, []);
          }
          nodesByType.get(nodeType)!.push(d.id);
        });
      
      // Create glow filters for each node type that has selected nodes
      nodesByType.forEach((nodeIds, nodeType) => {
        const nodeTypeConfig = getTypeConfig(nodeType as WorkItemType);
        const nodeColor = nodeTypeConfig.hexColor;
        const filterId = `selected-node-glow-${nodeType}`;
        
        createGlowFilter(defs, filterId, nodeColor, { stdDeviation: '8', animValues: '6;12;6', dur: '3s' });

        // Apply the glow to nodes of this type that are selected
        svg.selectAll('.node-bg')
          .filter((d: any) => d && nodeIds.includes(d.id))
          .style('filter', `url(#${filterId})`);
      });
    }
    
  }, [nodeMenu.visible, nodeMenu.node?.id, editingEdge?.edge?.id, selectedEdge?.id, selectedNodes]);
  
  // Auto-collapse relationship panel when no items are selected
  useEffect(() => {
    // Auto-hide relationship window when no items are selected (optional)
    // Window will be controlled manually by user interactions
  }, [selectedNodes.size, editingEdge]);
  
  // Function to save node position to database
  const saveNodePosition = useCallback(async (nodeId: string, x: number, y: number) => {
    if (!currentUser || !currentGraph) throw new Error('A signed-in owner and graph are required.');
    const result = await updateWorkItemMutation({
      context: { expectedOwnerId: currentUser.id },
      variables: {
        where: { id: nodeId, graph: { id: currentGraph.id } },
        update: {
          positionX: x,
          positionY: y
        }
      }
    });
    if (result.errors?.length || !result.data?.updateWorkItems?.workItems?.some((item: { id: string }) => item.id === nodeId)) {
      throw new Error('The task position was not saved.');
    }
  }, [updateWorkItemMutation, currentUser?.id, currentGraph?.id]);

  const positionSaveQueue = usePositionSaveQueue(
    position => saveNodePosition(position.id, position.x, position.y),
    message => showError('Layout needs attention', message || 'Check the layout save status before closing this tab. Return to this graph after reconnecting to retry pending positions.'),
    currentUser && currentGraph ? { ownerId: currentUser.id, graphId: currentGraph.id } : null,
    canEditCurrentGraph,
  );
  const layoutScope = currentUser && currentGraph ? JSON.stringify([currentUser.id, currentGraph.id]) : null;
  const activeLayoutScopeRef = useRef(layoutScope);
  activeLayoutScopeRef.current = layoutScope;
  useLayoutEffect(() => setLocalFocusRequest(undefined), [layoutScope]);
  const simulationLayoutScopeRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const label = canEditCurrentGraph ? 'Quick edit' : 'Inspect';
    const icons = d3.select(containerRef.current).selectAll<SVGGElement, WorkItem>('.node-edit-icon');
    icons.attr('aria-label', node => `${label} ${node.title}`);
    icons.select('title').text(canEditCurrentGraph ? 'Quick edit' : 'Inspect item');
  }, [canEditCurrentGraph]);
  const positionSaveQueueRef = useRef(positionSaveQueue);
  positionSaveQueueRef.current = positionSaveQueue;

  // Automatic placement may save new items. A presentation adjustment on open,
  // zoom, or reload must never replace coordinates the owner has already saved.
  // Dragging queues its dropped item directly; Organize commits the whole layout.
  const persistPositions = useCallback((reason: 'automatic' | 'organize') => {
    const sim = simulationRef.current;
    if (!canEditCurrentGraphRef.current || !sim || simulationLayoutScopeRef.current !== activeLayoutScopeRef.current) return;
    const moved = (sim.nodes() as any[]).filter((n: any) =>
      (reason === 'organize' || ((n.positionX ?? 0) === 0 && (n.positionY ?? 0) === 0)) &&
      typeof n.x === 'number' && typeof n.y === 'number' &&
      (Math.abs((n.positionX ?? 0) - n.x) > 1 || Math.abs((n.positionY ?? 0) - n.y) > 1)
    );
    // Coalesce all moved nodes into the queue, then drain with bounded
    // concurrency — one reflow of N nodes does at most `concurrency` writes at a
    // time instead of N in parallel (#95).
    moved.forEach((n: any) => {
      if (positionSaveQueueRef.current.queue(n.id, n.x, n.y)) {
        n.positionX = n.x;
        n.positionY = n.y;
      }
    });
    positionSaveQueueRef.current.flush();
  }, []);

  // Save the settled layout on page hide so a tidy arrangement is never lost
  // even if the user never dragged a node.
  useEffect(() => {
    const handler = () => persistPositions('automatic');
    window.addEventListener('pagehide', handler);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') persistPositions('automatic');
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', handler);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [persistPositions]);

  // Function to get SVG path for priority icons (using correct Lucide icon paths)
  const getPriorityIconSvgPath = (priorityValue: number): string => {
    if (priorityValue >= 0.8) return 'M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z'; // Flame
    if (priorityValue >= 0.6) return 'M13 2L3 14h9l-1 8 10-12h-9l1-8z'; // Zap
    if (priorityValue >= 0.4) return 'M12.002 4l-3.091 6.261-6.91 1.01 5 4.87-1.18 6.88 6.18-3.25 6.181 3.25-1.18-6.88 5-4.87-6.91-1.01z'; // Triangle/Star
    if (priorityValue >= 0.2) return 'M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z'; // Circle
    return 'M12 5v14m-7-7 7 7 7-7'; // ArrowDown
  };

  // Function to get SVG path for status icons  
  const getStatusIconSvgPath = (status: string): string => {
    switch (status) {
      case 'NOT_STARTED': return 'M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z'; // Hexagon
      case 'PROPOSED': return 'M9 5H7a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01'; // ClipboardList
      case 'PLANNED': return 'M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z'; // Calendar
      case 'IN_PROGRESS': return 'M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z'; // Clock
      case 'COMPLETED': return 'M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z'; // CheckCircle
      case 'BLOCKED': return 'M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z'; // AlertCircle
      case 'CANCELLED': return 'M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z'; // XCircle
      default: return 'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2z'; // Circle (fallback)
    }
  };
  const [showGraphPanel, setShowGraphPanel] = useState(false);
  const [nodeCounter, setNodeCounter] = useState(1);
  

  // Calculate dynamic positioning for panels and minimized buttons to avoid overlap
  const getPanelPosition = (panelType: 'graph' | 'create') => {
    const graphPanelHeight = 295; // Height of expanded graph panel
    const buttonHeight = 48; // Height of minimized buttons (h-12 = 48px)
    const compactSpacing = 12; // Spacing when panel is minimized
    const expandedSpacing = 1; // Spacing when panel is expanded
    
    if (panelType === 'graph') {
      // Graph panel/button is always at top position
      return { top: '20px' };
    } else if (panelType === 'create') {
      // Create button positioning depends only on graph panel state (comes right after it)
      let topOffset = 20; // Start position
      
      if (showGraphPanel) {
        topOffset += graphPanelHeight + expandedSpacing;
      } else {
        topOffset += buttonHeight + compactSpacing;
      }
      
      return { top: `${topOffset}px` };
    }
    
    return { top: '20px' };
  };

  // Additional edge operations
  const [updateEdgeMutation] = useMutation(UPDATE_EDGE, {
    refetchQueries: [
      'GetEdges',
      // Refetch all edges for graph visualization (matches other mutations)
      { 
        query: GET_EDGES,
        variables: {}
      },
      // Refetch edges for current graph
      { 
        query: GET_EDGES, 
        variables: edgeQueryVariables,
      }
    ],
    awaitRefetchQueries: true,
    optimisticResponse: (vars) => {
      return {
        updateEdges: {
          edges: [{
            id: vars.where.id,
            type: vars.update.type || 'DEFAULT_EDGE',
            weight: vars.update.weight || 0.8,
            source: { id: 'temp-source' },
            target: { id: 'temp-target' }
          }]
        }
      };
    },
    update(cache, { data }) {
      if (data?.updateEdges?.edges?.length > 0) {
        const updatedEdge = data.updateEdges.edges[0];
        
        // Update the GET_EDGES query cache
        const existingEdges = cache.readQuery({
          query: GET_EDGES,
          variables: edgeQueryVariables,
        });
        
        if (existingEdges) {
          cache.writeQuery({
            query: GET_EDGES,
            variables: edgeQueryVariables,
            data: {
              edges: (existingEdges as any).edges.map((edge: any) => 
                edge.id === updatedEdge.id ? updatedEdge : edge
              )
            }
          });
        }
      }
    }
  });

  // Apollo client for direct mutations
  const client = useApolloClient();

  const [deleteEdgeMutation] = useMutation(DELETE_EDGE, {
    refetchQueries: [
      'GetEdges',
      // Refetch all edges for graph visualization (matches ConnectNodeModal)
      { 
        query: GET_EDGES,
        variables: {}
      },
      // Refetch edges for current graph
      { 
        query: GET_EDGES, 
        variables: edgeQueryVariables,
      },
      // Refetch work items for current graph
      { 
        query: GET_WORK_ITEMS, 
        variables: currentGraph ? {
          where: {
            graph: {
              id: currentGraph.id
            }
          }
        } : {}
      }
    ],
    awaitRefetchQueries: true,
    optimisticResponse: () => {
      return {
        deleteEdges: {
          nodesDeleted: 0,
          relationshipsDeleted: 1
        }
      };
    }
  });

  const getGraphTypeIcon = (type?: string) => {
    switch (type) {
      case 'PROJECT':
        return <Folder className="h-4 w-4 text-white" />;
      case 'WORKSPACE':
        return <FolderOpen className="h-4 w-4 text-white" />;
      case 'SUBGRAPH':
        return <Plus className="h-4 w-4 text-white" />;
      case 'TEMPLATE':
        return <FileText className="h-4 w-4 text-white" />;
      default:
        return <Plus className="h-4 w-4 text-white" />;
    }
  };


  // Close menus when clicking outside or pressing ESC
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      // Clicks inside the docked inspector (a sibling tree) must not deselect
      // the node — otherwise its own Card/Contents/Diagram controls close it.
      const target = event.target as Element | null;
      if (target && target.closest('[data-testid="node-inspector"], [role="dialog"], .semantic-overview')) {
        return;
      }
      setNodeMenu(prev => ({ ...prev, visible: false }));
      setEdgeMenu(prev => ({ ...prev, visible: false }));
      setEditingEdge(null); // Close inline edge editor
      setSelectedNode(null); // Clear selected node when clicking outside
    };

    const handleEscKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setEditingEdge(null);
        setNodeMenu(prev => ({ ...prev, visible: false }));
        setEdgeMenu(prev => ({ ...prev, visible: false }));
      }
      
      // Manual text refresh shortcut (R key)
      if (event.key === 'r' || event.key === 'R') {
        // Never steal the keystroke while the user is typing in a field (e.g. the
        // inline node-title editor) — otherwise titles lose every r/R character.
        const t = event.target as HTMLElement | null;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
        if (!event.ctrlKey && !event.metaKey && !event.altKey) { // Only plain R key
          event.preventDefault();
          refreshTextVisibility();
        }
      }
    };

    document.addEventListener('click', handleClickOutside);
    document.addEventListener('keydown', handleEscKey);
    return () => {
      document.removeEventListener('click', handleClickOutside);
      document.removeEventListener('keydown', handleEscKey);
    };
  }, []);


  const handleNodeClick = useCallback((event: MouseEvent, node: WorkItem) => {
    event.stopPropagation();

    // Read mode through refs: this handler is bound to D3 elements once and
    // must see live state without forcing a full re-init.
    const growSource = connectionSourceRef.current;
    if (canEditCurrentGraphRef.current && isConnectingRef.current && growSource) {
      // Complete connection (clicking the source itself just cancels)
      if (growSource !== node.id) {
        void connectItemsRef.current(growSource, node.id, selectedRelationTypeRef.current);
        // Don't reinitialize - let refetchQueries handle the update
      }

      setIsConnecting(false);
      setConnectionSource(null);
    } else {
      // A plain click SELECTS the node (opens the inspector). Descending into a
      // sheet node's sub-graph is an explicit action — the descend glyph (⤢) on
      // the card or the inspector's "Open" — so clicking never navigates you
      // away unexpectedly (the user loses context otherwise).
      // Handle node selection with 2-item ring buffer
      setSelectedNodes(prev => {
        const newSet = new Set(prev);
        
        if (newSet.has(node.id)) {
          // If clicking on already selected node, deselect it
          newSet.delete(node.id);
        } else {
          // Add node to selection
          newSet.add(node.id);
          
          // Implement 2-item ring buffer: remove oldest if we exceed 2
          if (newSet.size > 2) {
            const allNodes = Array.from(newSet);
            const oldestNode = allNodes[0]; // Remove first (oldest) node
            newSet.delete(oldestNode);
          }
        }
        
        return newSet;
      });
      
      // Update single selected node for backwards compatibility
      setSelectedNode(node);
      
      // Clear any selected edge when selecting nodes
      setEditingEdge(null);
      
      // Apply glow effect immediately without waiting for useEffect
      applyNodeGlowImmediately(node);
    }
  }, [isConnecting, connectionSource, selectedRelationType]);

  // A tap on a touch screen selects just that card. The host shows the
  // selected card's inspector as a peek sheet (title, status, contents and
  // Edit), so looking at an item never jumps straight into editing it.
  const selectNodeFromTap = (node: WorkItem) => {
    setInlineEdit(null);
    setExpandedNode(null);
    setQuickEditNode(null);
    setSelectedNodes(new Set([node.id]));
    setSelectedNode(node);
    setEditingEdge(null);
    applyNodeGlowImmediately(node);
  };
  const selectNodeFromTapRef = useRef(selectNodeFromTap);
  selectNodeFromTapRef.current = selectNodeFromTap;

  // Remove unused handleEdgeClick to fix TypeScript warning

  const layoutRecoveryReady = !canEditCurrentGraph || !!positionSaveQueue.state?.recovered || !!positionSaveQueue.error;
  const pendingPositions = canEditCurrentGraph ? positionSaveQueue.state?.positions : undefined;
  const workItems = useMemo<WorkItem[]>(() => {
    if (!layoutRecoveryReady) return [];
    const saved: WorkItem[] = workItemsData?.workItems || [];
    if (!pendingPositions?.size) return saved;
    return saved.map(item => {
      const pending = pendingPositions.get(item.id);
      return pending ? { ...item, positionX: pending.x, positionY: pending.y } : item;
    });
  }, [workItemsData?.workItems, pendingPositions, layoutRecoveryReady]);

  // Text refresh utility function
  const refreshTextVisibility = useCallback(() => {
    if (!d3 || !containerRef.current) return;
    
    const svg = d3.select(containerRef.current).select('svg');
    const g = svg.select('.main-group');
    
    // Get current zoom scale
    const currentTransform = d3.zoomTransform(svg.node() as Element);
    const scale = currentTransform.k;
    
    // Force refresh all text elements with proper LOD opacities
    setTimeout(() => {
      (g.selectAll('.node-type-text') as any)
        .style('visibility', 'visible')
        .style('opacity', getSmoothedOpacity(scale, LOD_THRESHOLDS.FAR));
      (g.selectAll('.node-title-text') as any)
        .style('visibility', 'visible')
        .style('opacity', scale >= 0.3 ? 1 : 0);
      (g.selectAll('.node-title-group') as any)
        .attr('transform', function(this: any) {
          const cy = +(this.getAttribute('data-cy')) || 0;
          return fittedTitleTransform(this as SVGGElement);
        });
      (g.selectAll('.node-description-text') as any)
        .style('visibility', 'visible')
        .style('opacity', getSmoothedOpacity(scale, LOD_THRESHOLDS.CLOSE));
    }, 100); // Small delay to ensure DOM is updated
  }, []);

  // Refetch data when graph changes
  useEffect(() => {
    if (currentGraph) {
      refetch();
      refetchEdges();
    }
  }, [currentGraph?.id, refetch, refetchEdges]);

  const workItemEdges = useMemo(() => {
  const result: WorkItemEdge[] = [];
  
  // Add edges from Neo4j Edge entities
  if (edgesData?.edges) {
    edgesData.edges.forEach((edge: any) => {
      result.push({
        id: edge.id,
        source: edge.source.id,
        target: edge.target.id,
        type: edge.type,
        strength: edge.weight || 0.8,
        description: getRelationshipConfig(edge.type as RelationshipType).label
      });
    });
  }
  
  // Use legacy dependency fields only until the dedicated edge query resolves.
  // Once it has resolved, including to an empty array after deletion, it is the
  // authority; otherwise stale normalized WorkItem fields can resurrect a
  // just-deleted connection until the next full work-item refresh.
  if (!edgesData?.edges) {
    workItems.forEach(item => {
      if (item.dependencies) {
        item.dependencies.forEach((dep: WorkItem) => {
          result.push({
            id: `edge-${dep.id}-${item.id}`,
            source: item.id,
            target: dep.id,
            type: 'DEPENDS_ON' as RelationshipType,
            strength: 0.8,
            description: 'dependency relationship'
          });
        });
      }
    });
  }

  return result;
  }, [edgesData, workItems]);

  const [relationshipLevel, setRelationshipLevel] = useState<RelationshipPriorityLevel>(() => {
    try { return relationshipPriorityLevel(localStorage.getItem('graphdone:relationship-priority')); }
    catch { return 'essential'; }
  });
  useEffect(() => {
    try { localStorage.setItem('graphdone:relationship-priority', relationshipLevel); }
    catch { return; }
  }, [relationshipLevel]);
  // On a phone the choice lives in the workspace's View sheet, which announces it.
  useEffect(() => {
    const update = (event: Event) => setRelationshipLevel(relationshipPriorityLevel((event as CustomEvent<string>).detail));
    window.addEventListener(RELATIONSHIP_PRIORITY_EVENT, update);
    return () => window.removeEventListener(RELATIONSHIP_PRIORITY_EVENT, update);
  }, []);
  const compactWorkspace = useCompactWorkspace();
  const priorityProjection = useMemo(() => projectRelationshipPriority(workItems, workItemEdges, relationshipLevel), [workItems, workItemEdges, relationshipLevel]);
  const relationshipPriorityRef = useRef(priorityProjection);
  relationshipPriorityRef.current = priorityProjection;
  const inspectedPair = useMemo(() => itemRelationshipScope?.kind === 'pair'
    ? priorityProjection.pairs.find(pair => pair.id === JSON.stringify(itemRelationshipScope.endpoints))
    : undefined, [priorityProjection, itemRelationshipScope]);
  const priorityControl = <RelationshipPriorityControl value={relationshipLevel} onChange={setRelationshipLevel} />;

  // Validate and sanitize data before D3 processing
  const currentValidationResult = validateGraphData(workItems, workItemEdges);
  
  // Update validation state
  useEffect(() => {
    setValidationResult(currentValidationResult);
    
  }, [currentValidationResult.errors.length, currentValidationResult.warnings.length]);

  const validatedNodes = currentValidationResult.validNodes;
  const validatedEdges = currentValidationResult.validEdges;
  
  const nodes = [
    // Real nodes from database with smart initial positioning
    ...validatedNodes.map((item, index) => {
      // Snapshot-authoritative layout: a node the user has positioned
      // (saved position is not the (0,0) default) loads PINNED via fx/fy, so
      // the force simulation physically cannot drift a tidy arrangement. New
      // / never-placed nodes stay free to be laid out, then get saved (and
      // thus pinned next load) by the autosave below.
      const isPlaced = !(item.positionX === 0 && item.positionY === 0);
      let x = item.positionX;
      let y = item.positionY;

      // Unplaced (never-positioned) nodes start on a CLEAN grid spread sized to
      // the node count, spacing > collision diameter (~224) so there are no
      // initial overlaps. Physics then REFINES this (links pull connected nodes
      // together, collision holds the gap) and settles fast & clean — far
      // better than exploding a pile at the origin. Jitter breaks symmetry.
      if (!isPlaced) {
        const cols = Math.max(1, Math.ceil(Math.sqrt(validatedNodes.length)));
        const spacing = 260;
        const half = (cols * spacing) / 2;
        x = (index % cols) * spacing - half + ((index * 13) % 23) - 11;
        y = Math.floor(index / cols) * spacing - half + ((index * 7) % 19) - 9;
      }

      const node = {
        ...item,
        x,
        y,
        fx: isPlaced ? x : null,
        fy: isPlaced ? y : null,
        priority: item.priority || 0
      };
      
      
      return node;
    })
  ];

  // Helper function to check if edge already exists
  // D3 handlers are bound once, so they read the live edge list through a ref.
  const latestEdgesRef = useRef(validatedEdges);
  latestEdgesRef.current = validatedEdges;
  const edgeExists = (sourceId: string, targetId: string): boolean => {
    const id = (end: any) => (typeof end === 'string' ? end : end?.id);
    return latestEdgesRef.current.some((edge: any) =>
      (id(edge.source) === sourceId && id(edge.target) === targetId) ||
      (id(edge.source) === targetId && id(edge.target) === sourceId) // either direction
    );
  };

  /**
   * The one way the canvas connects two items (+ then item, Shift-click,
   * Alt-drag): refuses a duplicate out loud, saves, makes it undoable, and tells
   * the person when the save fails instead of failing silently (#262).
   */
  const connectItems = (sourceId: string, targetId: string, type: string = selectedRelationTypeRef.current): Promise<boolean> => {
    if (!canEditCurrentGraphRef.current || sourceId === targetId) return Promise.resolve(false);
    const title = (nodeId: string) => validatedNodes.find(n => n.id === nodeId)?.title || 'item';
    if (edgeExists(sourceId, targetId)) {
      showSuccess('Already connected', `"${title(sourceId)}" and "${title(targetId)}" are already connected.`);
      return Promise.resolve(false);
    }
    return createEdgeMutation({
      variables: {
        input: [{
          type,
          weight: 0.8,
          source: { connect: { where: { node: { id: sourceId } } } },
          target: { connect: { where: { node: { id: targetId } } } },
        }]
      }
    }).then((result) => {
      const createdEdgeId = result?.data?.createEdges?.edges?.[0]?.id;
      if (!createdEdgeId) throw new Error('The connection was not saved.');
      undoStack.push({
        label: 'Connect items',
        undo: async () => {
          await deleteEdgeMutation({ variables: { where: { id: createdEdgeId } } });
        }
      });
      return true;
    }).catch((error: any) => {
      showError('Could not connect items', error?.message || 'The connection was not saved. Try again.');
      return false;
    });
  };
  const connectItemsRef = useRef(connectItems);
  connectItemsRef.current = connectItems;
  
  // Define whether to show empty state overlay (but don't early return)
  const showEmptyStateOverlay = !loading && !error && nodes.length === 0;

  // Create hierarchical attraction links based on project structure
  const createHierarchicalLinks = (nodes: WorkItem[]) => {
    const hierarchyLinks: Array<{source: string, target: string, strength: number, distance: number}> = [];
    
    // Group nodes by type for easy lookup
    const nodesByType: Record<string, WorkItem[]> = {};
    nodes.forEach(node => {
      if (!nodesByType[node.type]) {
        nodesByType[node.type] = [];
      }
      nodesByType[node.type].push(node);
    });
    
    // Define hierarchical relationships
    const epics = nodesByType['EPIC'] || [];
    const milestones = nodesByType['MILESTONE'] || [];
    const features = nodesByType['FEATURE'] || [];
    const tasks = nodesByType['TASK'] || [];
    const bugs = nodesByType['BUG'] || [];
    const outcomes = nodesByType['OUTCOME'] || [];
    
    // EPIC -> MILESTONE attraction (strong)
    epics.forEach(epic => {
      milestones.forEach(milestone => {
        hierarchyLinks.push({
          source: epic.id,
          target: milestone.id,
          strength: 0.1, // Weaker attraction for better spacing
          distance: 250 // Larger distance for clear edge visibility
        });
      });
    });
    
    // MILESTONE -> FEATURE attraction
    milestones.forEach(milestone => {
      features.forEach(feature => {
        hierarchyLinks.push({
          source: milestone.id,
          target: feature.id,
          strength: 0.08,
          distance: 220
        });
      });
    });
    
    // FEATURE -> TASK/BUG attraction (tasks attach to features)
    features.forEach(feature => {
      tasks.forEach(task => {
        hierarchyLinks.push({
          source: feature.id,
          target: task.id,
          strength: 0.1, // Weaker attachment for better spacing
          distance: 200
        });
      });
      bugs.forEach(bug => {
        hierarchyLinks.push({
          source: feature.id,
          target: bug.id,
          strength: 0.1, // Weaker attachment for better spacing
          distance: 200
        });
      });
    });
    
    // EPIC -> OUTCOME attraction (outcomes relate to epics)
    epics.forEach(epic => {
      outcomes.forEach(outcome => {
        hierarchyLinks.push({
          source: epic.id,
          target: outcome.id,
          strength: 0.06,
          distance: 280
        });
      });
    });
    
    return hierarchyLinks;
  };

  // A graph owns one simulation. Detached simulations otherwise keep mutating
  // shared node objects after a rebuild and can fight the visible simulation.
  const [overviewFrame, setOverviewFrame] = useState<Rect | null>(null);
  const [semanticOverviewActive, setSemanticOverviewActive] = useState(false);
  // Zoom-out level (#277): 0 items, 1 graph frame, 2 neighbouring graphs, 3 projects.
  const [zoomLevel, setZoomLevel] = useState<ZoomLevel>(0);
  // The zoom-out limit: 0.1 normally, lower when there are graphs and projects
  // around this one. Kept in a ref so a rebuilt zoom behaviour starts from it.
  const zoomMinScaleRef = useRef(0.1);
  const handleZoomLevel = useCallback((level: ZoomLevel, minScale: number) => {
    setZoomLevel(level);
    zoomMinScaleRef.current = minScale;
    // Zooming out may go further when there are graphs and projects around this one.
    const zoom = zoomBehaviorRef.current;
    if (zoom && Math.abs(zoom.scaleExtent()[0] - minScale) > 1e-6) zoom.scaleExtent([minScale, zoom.scaleExtent()[1]]);
  }, []);
  // Until this time, wheel events are the tail of the gesture that opened a
  // graph from the zoom-out view, not the person placing the new graph's camera.
  const zoomSwitchUntilRef = useRef(0);
  const openZoomGraph = useCallback((graphId: string) => {
    zoomSwitchUntilRef.current = performance.now() + 1000;
    fittedGraphsRef.current.delete(graphId);
    void descendInto(graphId);
  }, [descendInto]);
  // A project folder (a graph holding other graphs) with no items of its own
  // opens on its graphs instead of an empty canvas.
  const projectGraphs = useMemo(
    () => (currentGraph ? availableGraphs.filter(graph => graph.parentGraphId === currentGraph.id) : []),
    [availableGraphs, currentGraph]
  );
  // True between a programmatic zoom transition's start and end, so leaving
  // the overview mid-transition can leave item presentation to the zoom's
  // single terminal pass. User gestures (wheel, pinch, drag) never set it: a
  // held pinch must re-render cards as soon as it crosses the threshold.
  const zoomingRef = useRef(false);
  const isZooming = useCallback(() => zoomingRef.current, []);
  const itemPresentation = useItemPresentation(semanticOverviewActive || localItemActive, isZooming);
  const stopActiveSimulation = useCallback(() => {
    itemPresentation.clear();
    simulationRef.current?.on('tick', null).on('end.persist', null).alphaTarget(0).stop();
    simulationRef.current = null;
    simulationLayoutScopeRef.current = null;
    delete (window as any).__graphPerf;
  }, [itemPresentation]);

  // Initialize empty visualization canvas
  const initializeEmptyVisualization = useCallback(() => {
    if (!svgRef.current || !containerRef.current) return;
    stopActiveSimulation();

    const container = containerRef.current;
    const svg = d3.select(svgRef.current);
    
    // Check if this is the first initialization or we need to preserve existing structure
    const existingMainGroup = svg.select('g.main-graph-group');
    const isFirstInit = existingMainGroup.empty();
    
    // Store current zoom transform if preserving structure
    let currentTransform = null;
    if (!isFirstInit) {
      currentTransform = d3.zoomTransform(svg.node()!);
    }
    
    if (isFirstInit) {
      // First initialization - clear everything and create core structure
      svg.selectAll(':scope > :not(.semantic-overview-host):not(.graph-zoom-context)').remove();
      d3.select(containerRef.current).selectAll('.node-labels-container').remove();
    } else {
      // Surgical update - only clear data elements, preserve core structure
      existingMainGroup.selectAll('.nodes-group').remove();
      existingMainGroup.selectAll('.edges-group').remove();
      existingMainGroup.selectAll('.edge-labels-group').remove();
      d3.select(containerRef.current).selectAll('.node-labels-container').remove();
    }

    const width = container.clientWidth;
    const height = container.clientHeight;

    svg.attr('width', width).attr('height', height);
    
    // Create zoom behavior for empty canvas with reversed wheel direction
    const zoom = d3.zoom<SVGSVGElement, unknown>()
      .filter(event => !(event.target as Element)?.closest('[data-lod-controls]') && (event.type === 'wheel' || !(event.target as Element)?.closest('[data-local-item-card]')) && (!event.ctrlKey || event.type === 'wheel') && !event.button)
      .scaleExtent([zoomMinScaleRef.current, 3])
      .wheelDelta((event: WheelEvent) => {
        // Standard direction (like maps/most apps): scroll UP (deltaY<0) zooms IN.
        return -event.deltaY * (event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002);
      })
      .on('zoom', (event) => {
        const g = svg.select('g.main-graph-group');
        if (!g.empty()) {
          g.attr('transform', event.transform);
        }
        svg.select('g.graph-zoom-context').attr('transform', event.transform.toString());
      });

    const g = isFirstInit ? svg.insert('g', '.graph-zoom-context').attr('class', 'main-graph-group') : existingMainGroup;
    
    // Create grid pattern and overlay (only on first init)
    if (isFirstInit) {
      // Add subtle grid pattern that moves with camera
      const gridDefs = svg.append('defs');
      const pattern = gridDefs.append('pattern')
        .attr('id', 'grid-pattern')
        .attr('width', 100)
        .attr('height', 100)
        .attr('patternUnits', 'userSpaceOnUse');
      
      // Grid lines
      pattern.append('path')
        .attr('d', 'M 100 0 L 0 0 0 100')
        .attr('fill', 'none')
        .attr('stroke', 'rgba(255, 255, 255, 0.03)')
        .attr('stroke-width', 1);
      
      // Add grid overlay
      const gridOverlay = g.append('rect')
        .attr('class', 'grid-overlay')
        .attr('x', -10000)
        .attr('y', -10000)
        .attr('width', 20000)
        .attr('height', 20000)
        .attr('fill', 'url(#grid-pattern)')
        .attr('pointer-events', 'none');
    }

    svg.call(zoom);
    zoomBehaviorRef.current = zoom;
    
    // Restore zoom transform if this is a surgical update
    if (!isFirstInit && currentTransform) {
      svg.call(zoom.transform, currentTransform);
    }
  }, []);

  // Grow-a-child: predict the natural child type for a parent (kid-simple
  // defaults — the user can retype later with one click)
  const childTypeFor = (parentType?: string): string => {
    switch (parentType) {
      case 'EPIC': return 'FEATURE';
      case 'MILESTONE': return 'TASK';
      case 'OUTCOME': return 'FEATURE';
      case 'FEATURE': return 'TASK';
      default: return 'TASK';
    }
  };

  // Inline node creation function
  const createInlineNode = async (
    x: number,
    y: number,
    options?: { type?: string; connectFrom?: { id: string; type?: string } }
  ) => {
    const growFrom = options?.connectFrom;
    const canEditScope = () => activeLayoutScopeRef.current === layoutScope && canEditCurrentGraphRef.current;
    if (!currentGraph?.id || (growFrom && (!currentUser || !canEditScope()))) return;
    const graphId = currentGraph.id;
    const ownerId = currentUser?.id;
    const generation = undoStack.generation;
    const canFinishGrow = () => canEditScope() && undoStack.generation === generation;
    const confirmedWrite = growFrom ? { awaitRefetchQueries: false, context: { expectedOwnerId: ownerId } } : {};

    try {
      // Generate a unique name that doesn't conflict with existing nodes
      let nodeTitle = `New Work Item ${nodeCounter}`;
      let attempts = 0;
      
      // Check if name already exists and generate a new one if needed
      while (validatedNodes.some(node => node.title.toLowerCase().trim() === nodeTitle.toLowerCase().trim()) && attempts < 100) {
        attempts++;
        nodeTitle = `New Work Item ${nodeCounter + attempts}`;
      }
      
      // Update counter for next node
      if (attempts > 0) {
        setNodeCounter(prev => prev + attempts);
      }
      
      
      const workItemInput = {
        title: nodeTitle,
        description: DEFAULT_NODE_CONFIG.description,
        type: options?.type ?? DEFAULT_NODE_CONFIG.type,
        status: DEFAULT_NODE_CONFIG.status,
        priority: 0.0,
        positionX: x,
        positionY: y,
        positionZ: 0,
        radius: 1.0,
        theta: 0.0,
        phi: 0.0,

        owner: {
          connect: {
            where: { node: { id: currentUser?.id } }
          }
        },
        graph: {
          connect: {
            where: { node: { id: currentGraph.id } }
          }
        }
      };

      const result = await createNodeMutation({
        ...confirmedWrite,
        variables: { input: [workItemInput] }
      });
      const newNode = result.data?.createWorkItems?.workItems?.[0];
      if (!newNode?.id || (growFrom && (result.errors?.length || newNode.graph?.id !== graphId))) {
        throw new Error('The work item was not saved.');
      }
      setNodeCounter(prev => prev + 1);

      let grownEdgeId: string | undefined;
      if (growFrom && canFinishGrow()) {
        try {
          const edgeResult = await createEdgeMutation({
            ...confirmedWrite,
            variables: {
              input: [{
                type: 'IS_PART_OF',
                weight: 0.8,
                source: { connect: { where: { node: { id: newNode.id, graph: { id: graphId } } } } },
                target: { connect: { where: { node: { id: growFrom.id, graph: { id: graphId } } } } }
              }]
            }
          });
          const edge = edgeResult.data?.createEdges?.edges?.[0];
          if (edgeResult.errors?.length || !edge?.id || edge.type !== 'IS_PART_OF' ||
              edge.source?.id !== newNode.id || edge.target?.id !== growFrom.id) {
            throw new Error('The connection was not saved.');
          }
          grownEdgeId = edge.id;
        } catch {
          if (canFinishGrow()) showError('Item created, but the connection was not saved');
        }
      }

      if (!growFrom || canFinishGrow()) {
        const createdId = newNode.id;
        const edgeToRemove = grownEdgeId;
        undoStack.push({
          label: 'Create item',
          undo: async () => {
            if (growFrom && !canFinishGrow()) throw new Error('This work item can no longer be edited.');
            if (edgeToRemove && growFrom) {
              const result = await deleteEdgeMutation({
                ...confirmedWrite,
                variables: { where: { id: edgeToRemove, source: { id: createdId, graph: { id: graphId } }, target: { id: growFrom.id } } }
              });
              const deletion = result.data?.deleteEdges;
              if (result.errors?.length || (!deletion?.nodesDeleted && !deletion?.relationshipsDeleted)) {
                throw new Error('The connection could not be removed.');
              }
              if (!canFinishGrow()) throw new Error('This work item can no longer be edited.');
            }
            const result = await deleteWorkItemMutation({
              ...confirmedWrite,
              variables: { where: growFrom ? { id: createdId, graph: { id: graphId } } : { id: createdId } },
            });
            if (growFrom && (result.errors?.length || result.data?.deleteWorkItems?.nodesDeleted !== 1)) {
              throw new Error('The work item could not be removed.');
            }
          }
        });
      }

      // The name is the next thing a person wants to set — put them
      // straight into an inline rename, no modal (interaction-model W2/W3)
      if (growFrom ? canFinishGrow() : canEditScope()) {
        setInlineEdit({ nodeId: newNode.id, value: newNode.title || nodeTitle, original: newNode.title || nodeTitle, graphX: x, graphY: y, scope: layoutScope });
      }
      return newNode;
    } catch (error) {
      console.error('[Create Work Item Error]', error);
      const errorMessage = error instanceof Error ? error.message : 'Failed to create work item';
      showError(errorMessage);
    }
    return undefined;
  };

  const itemRelationshipIndex = useMemo(() => indexSemanticRelationships(workItems, workItemEdges), [workItems, workItemEdges]);

  const itemPresentationScaleRef = useRef(1);
  const itemLayoutCache = useRef(new WeakMap<object, { title: string; type: string; description: unknown; subgraphId: unknown; scale: number; layout: ReturnType<typeof graphItemLayout> }>());
  const getNodeDimensions = useCallback((d: WorkItem) => {
    const cached = itemLayoutCache.current.get(d);
    if (cached && cached.title === d.title && cached.type === d.type && cached.description === d.description && cached.subgraphId === d.subgraphId && cached.scale === itemPresentationScaleRef.current) return cached.layout;
    const layout = graphItemLayout(d, measureGraphText, itemPresentationScaleRef.current);
    itemLayoutCache.current.set(d, { title: d.title, type: d.type, description: d.description, subgraphId: d.subgraphId, scale: itemPresentationScaleRef.current, layout });
    return layout;
  }, []);
  // Card geometry at an arbitrary scale (camera fitting measures the scale it is
  // about to present, not the current one). Geometry depends on scale only
  // through full/compact and the compact title scale, so any scale with the
  // same key as the presented one reuses the presented layout, and other keys
  // keep a small bounded per-item cache (a live resize refits every frame).
  const itemLayoutAtCache = useRef(new WeakMap<object, { title: string; type: string; description: unknown; subgraphId: unknown; layouts: Map<number, ReturnType<typeof graphItemLayout>> }>());
  // Collision/label repair is a presentation adjustment until the owner
  // explicitly saves a new layout. Keep that live pin across data polls so
  // simulation.nodes() cannot snap the DOM back to the older canonical
  // coordinates and leave routes disconnected from their cards.
  const presentationPositionsRef = useRef(new Map<string, { canonicalX: number; canonicalY: number; x: number; y: number }>());
  const getNodeDimensionsAt = useCallback((d: WorkItem, scale: number) => {
    const layoutKey = (value: number) => value >= 1 ? 0 : itemTitleScale(value);
    const key = layoutKey(scale);
    if (key === layoutKey(itemPresentationScaleRef.current)) return getNodeDimensions(d);
    let entry = itemLayoutAtCache.current.get(d);
    if (!entry || entry.title !== d.title || entry.type !== d.type || entry.description !== d.description || entry.subgraphId !== d.subgraphId) {
      entry = { title: d.title, type: d.type, description: d.description, subgraphId: d.subgraphId, layouts: new Map() };
      itemLayoutAtCache.current.set(d, entry);
    }
    let layout = entry.layouts.get(key);
    if (!layout) {
      layout = graphItemLayout(d, measureGraphText, scale);
      if (entry.layouts.size >= 4) entry.layouts.delete(entry.layouts.keys().next().value!);
      entry.layouts.set(key, layout);
    }
    return layout;
  }, [getNodeDimensions]);
  // Room for every relationship label in "Organize", the hierarchical rows and
  // a settled force layout, framed as fitViewToNodes will frame it.
  const labelRoom = useCallback((width: number, height: number, floor: number, chips = false): LabelRoomOptions<WorkItem, any> => ({
    dimensionsAt: getNodeDimensionsAt,
    labelFor: chips ? edge => drawnLabel(edge) && PHONE_RELATIONSHIP_CHIP : drawnLabel,
    priority: (edge: any) => relationshipPriorityTier(edge.type),
    viewport: { width, height },
    obstacles: containerRef.current ? graphFitObstacles(containerRef.current, floor) : [],
    floor,
  }), [getNodeDimensionsAt]);

  // Publish only after the live simulation has received the current dataset.
  // This is also used by the frozen-data update path, where no later tick is
  // guaranteed to refresh Mini-Map dots.
  const publishMiniMapPositions = useCallback(() => {
    const sim = simulationRef.current;
    const upd = (window as { updateMiniMapPositions?: (p: Record<string, { x: number; y: number }>) => void }).updateMiniMapPositions;
    if (!sim || !upd) return;
    const { positions, types } = collectMiniMapPositions(sim.nodes() as MiniMapSimulationNode[]);
    upd(positions);
    (window as { updateMiniMapTypes?: (t: Record<string, string>) => void }).updateMiniMapTypes?.(types);
  }, []);

  // Smart data update function - only reinitializes when necessary, preserves camera position
  const updateVisualizationData = useCallback(() => {
    if (!simulationRef.current || !svgRef.current) return;
    
    const svg = d3.select(svgRef.current);
    const simulation = simulationRef.current;

    // Get current data counts from DOM
    const currentNodeCount = svg.select('.nodes-group').selectAll('.node').size();
    const currentEdgeCount = svg.select('.edges-group').selectAll('.edge').size();
    const newNodeCount = nodes.length;
    const newEdgeCount = validatedEdges.length;

    // Check if we need full reinitialization (node/edge count changed)
    const needsReinit = (currentNodeCount !== newNodeCount) || (currentEdgeCount !== newEdgeCount);
    
    if (needsReinit) {
      setReinitTrigger(prev => prev + 1);
      return;
    }

    // If counts are the same, update both simulation data AND DOM elements (for property changes)

    // Merge fresh data INTO the live simulation objects instead of swapping
    // arrays. The DOM is data-bound to these exact objects; replacing them
    // splits physics from rendering and edges visibly detach from nodes.
    const simNodes = simulation.nodes() as any[];
    const prevStatuses = new Map(simNodes.map((n: any) => [n.id, n.status]));
    const nodeMerge = mergeSimulationNodes(simNodes, nodes as any[]);
    const incomingById = new Map((nodes as any[]).map(node => [node.id, node]));

    // LIVE-3: work that just transitioned to completed celebrates.
    if (qualityProfileRef.current.particleCelebrations) {
      const layer = svg.select<SVGGElement>('.main-graph-group');
      if (!layer.empty()) {
        for (const id of nodeMerge.changedIds) {
          const node = nodeMerge.nodes.find((n: any) => n.id === id) as any;
          if (node && isCompletedStatus(node.status) && !isCompletedStatus(prevStatuses.get(id))) {
            spawnCelebration(layer, id, node.x || 0, node.y || 0, getTypeConfig(node.type as WorkItemType).hexColor);
          }
        }
      }
    }
    // Re-assert pins after the merge: mergeSimulationNodes intentionally
    // strips physics keys (fx/fy) to preserve live velocity, so placed nodes
    // arriving via a graph-switch or poll would otherwise come back unpinned
    // and drift. Snapshot-authoritative load must hold here too.
    let remoteGeometryChanged = false;
    (nodeMerge.nodes as any[]).forEach((node: any) => {
        const placed = !(((node.positionX ?? 0) === 0) && ((node.positionY ?? 0) === 0));
        const presentation = presentationPositionsRef.current.get(node.id);
        const incoming = incomingById.get(node.id);
        const canonicalX = incoming?.positionX ?? node.positionX ?? 0;
        const canonicalY = incoming?.positionY ?? node.positionY ?? 0;
        const incomingPlaced = !((canonicalX === 0) && (canonicalY === 0));
        const sameCanonical = presentation
          && canonicalX === presentation.canonicalX
          && canonicalY === presentation.canonicalY;
        if (sameCanonical && !node._dragging) {
          node.x = presentation.x;
          node.y = presentation.y;
          node.fx = presentation.x;
          node.fy = presentation.y;
          node.vx = 0;
          node.vy = 0;
          node.userPinned = true;
        } else {
          // The server has authoritative coordinates only when the incoming
          // payload differs from the repair's snapshot. Do not fall through
          // to the merged D3 object's old positionX/Y (mergeSimulationNodes
          // intentionally preserves those fields for live interaction).
          const invalidatedPresentation = !!presentation && !sameCanonical;
          if (invalidatedPresentation) {
            presentationPositionsRef.current.delete(node.id);
            if (!node._dragging && incoming) {
              remoteGeometryChanged = true;
              // Advance the live object's fetched snapshot too. The merge
              // helper intentionally preserves position fields for local
              // interaction, but after accepting a remote canonical change a
              // later poll must not fall back to the obsolete A coordinate.
              node.positionX = canonicalX;
              node.positionY = canonicalY;
              node.x = canonicalX;
              node.y = canonicalY;
              node.fx = incomingPlaced ? canonicalX : null;
              node.fy = incomingPlaced ? canonicalY : null;
              node.vx = 0;
              node.vy = 0;
            }
          }
          if ((invalidatedPresentation ? incomingPlaced : placed) && !node._dragging) {
            node.fx = invalidatedPresentation ? canonicalX : node.positionX;
            node.fy = invalidatedPresentation ? canonicalY : node.positionY;
            node.userPinned = true;
          }
        }
    });
    simulation.nodes(nodeMerge.nodes as any);
    publishMiniMapPositions();
    const linkForce = simulation.force('link') as d3.ForceLink<any, any>;
    if (linkForce) {
      const edgeMerge = mergeSimulationEdges(
        linkForce.links() as any[],
        validatedEdges as any[],
        nodeMerge.nodes as Array<{ id: string }>
      );
      linkForce.links(edgeMerge.edges);
    }

    // UPDATE DOM ELEMENTS: Rebind data and update visual properties
    // Update node titles
    const changedNodeIds = new Set(nodeMerge.changedIds);
    const nodeGroups = svg.select('.nodes-group').selectAll<SVGGElement, any>('.node');
    nodeGroups.filter((d: any) => changedNodeIds.has(d.id)).each(function(d: any) {
      const nodeGroup = d3.select(this);
      // Reuse the merge index: a linear find for every rendered card makes
      // each selective refresh quadratic (2k cards meant ~4m comparisons),
      // and dense local-board entry legitimately triggers several refreshes.
      const updatedNode = incomingById.get(d.id);
      if (!updatedNode) return;

      const dimensions = getNodeDimensions(updatedNode);
      renderItemTitle(this as SVGGElement, updatedNode, dimensions);
      renderItemMetadata(this as SVGGElement, updatedNode, dimensions);
      const completed = isCompletedStatus(updatedNode.status);
      nodeGroup.select('.node-bg').attr('class', `node-bg ${nodeLifeClasses(updatedNode.status)}`)
        .attr('fill', completed ? '#374151' : '#1f2937');

      // Update node type badge text
      nodeGroup.select('.node-type-text')
        .text(() => {
          const config = getTypeConfig(updatedNode.type as WorkItemType);
          return config.label.toUpperCase();
        });

      nodeGroup.select('.node-description-text').text(dimensions.description);
    });

    // Physics is one-shot: it settles a graph, then stays idle. A routine
    // data poll must NOT reheat a fully-placed (frozen) graph — that caused
    // perpetual drift. Only nudge the sim if there are still-unsettled
    // (unpinned / never-placed) nodes that actually need to find a spot.
    const hasUnpinned = (simulation.nodes() as any[]).some((n: any) => n.fx == null || n.fy == null);
    if (hasUnpinned) {
      simulation.alpha(0.1).restart();
    } else if (remoteGeometryChanged) {
      // A frozen graph has no natural tick after a position-only refetch.
      // Run one owned render tick so the card transform and edge route both
      // consume the accepted canonical coordinates; pinned nodes do not move.
      simulation.alpha(0.001).restart();
    }

  }, [nodes, validatedEdges, getNodeDimensions, publishMiniMapPositions]);

  // Define initializeVisualization function with access to nodes data
  const initializeVisualization = useCallback(() => {
    if (!svgRef.current || !containerRef.current) return;
    
    // Handle empty state
    if (nodes.length === 0) {
      initializeEmptyVisualization();
      return;
    }
    
    // PRESERVE EXISTING NODE POSITIONS before reinitialization
    const existingPositions = new Map();
    if (simulationRef.current) {
      simulationRef.current.nodes().forEach((node: any) => {
        if (node.x !== undefined && node.y !== undefined) {
          existingPositions.set(node.id, { x: node.x, y: node.y, vx: node.vx || 0, vy: node.vy || 0 });
        }
      });
    }

    stopActiveSimulation();

    const container = containerRef.current;
    const svg = d3.select(svgRef.current);
    // A rebuild is a new live graph scope; never carry display-only repairs
    // across graph switches or a node-set replacement.
    presentationPositionsRef.current.clear();
    
    // Check if this is the first initialization or we need to preserve existing structure
    const existingMainGroup = svg.select('g.main-graph-group');
    const isFirstInit = existingMainGroup.empty();
    
    // Store current zoom transform if preserving structure
    let currentTransform = null;
    if (!isFirstInit) {
      currentTransform = d3.zoomTransform(svg.node()!);
    }
    
    if (isFirstInit) {
      // First initialization - clear everything and create core structure
      svg.selectAll(':scope > :not(.semantic-overview-host):not(.graph-zoom-context)').remove();
      d3.select(containerRef.current).selectAll('.node-labels-container').remove();
    } else {
      // Surgical update - only clear data elements, preserve core structure
      existingMainGroup.selectAll('.nodes-group').remove();
      existingMainGroup.selectAll('.edges-group').remove();
      existingMainGroup.selectAll('.arrows-group').remove();
      existingMainGroup.selectAll('.edge-labels-group').remove();
      existingMainGroup.selectAll('.node-labels-container').remove();
      d3.select(containerRef.current).selectAll('.node-labels-container').remove();
    }

    const width = container.clientWidth;
    const height = container.clientHeight;
    const centerX = width / 2;
    const centerY = height / 2;

    svg.attr('width', width).attr('height', height);
    
    // Create or reuse zoom behavior with reversed wheel direction
    const zoom = d3.zoom<SVGSVGElement, unknown>()
      .filter(event => !(event.target as Element)?.closest('[data-lod-controls]') && (event.type === 'wheel' || !(event.target as Element)?.closest('[data-local-item-card]')) && (!event.ctrlKey || event.type === 'wheel') && !event.button)
      .scaleExtent([zoomMinScaleRef.current, 4])
      .wheelDelta((event: WheelEvent) => {
        // Standard direction (like maps/most apps): scroll UP (deltaY<0) zooms IN.
        return -event.deltaY * (event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002);
      });

    const g = isFirstInit ? svg.insert('g', '.graph-zoom-context').attr('class', 'main-graph-group') : existingMainGroup;

    // Create or reuse background for capturing clicks  
    let background = g.select('rect.background');
    if (background.empty()) {
      // Large enough to stay under the whole screen at the furthest zoom-out
      // (the zoom-out view can go well below 0.1 when there are projects).
      background = g.append('rect')
        .attr('class', 'background')
        .attr('x', -1000000)
        .attr('y', -1000000)
        .attr('width', 2000000)
        .attr('height', 2000000)
        .attr('fill', 'transparent')
        .style('cursor', 'default') as any;
    }

    // Create or reuse grid pattern and overlay (only on first init)
    if (isFirstInit) {
      // Add subtle grid pattern that moves with camera
      const gridDefs = svg.append('defs');
      const pattern = gridDefs.append('pattern')
        .attr('id', 'grid-pattern')
        .attr('width', 100)
        .attr('height', 100)
        .attr('patternUnits', 'userSpaceOnUse');
      
      // Grid lines
      pattern.append('path')
        .attr('d', 'M 100 0 L 0 0 0 100')
        .attr('fill', 'none')
        .attr('stroke', 'rgba(255, 255, 255, 0.03)')
        .attr('stroke-width', 1);
      
      // Add grid overlay
      const gridOverlay = g.append('rect')
        .attr('class', 'grid-overlay')
        .attr('x', -10000)
        .attr('y', -10000)
        .attr('width', 20000)
        .attr('height', 20000)
        .attr('fill', 'url(#grid-pattern)')
        .attr('pointer-events', 'none');
    }

    // Apply zoom behavior to the svg (always, but preserve existing transform)
    svg.call(zoom);
    zoomBehaviorRef.current = zoom;
    
    // Restore zoom transform if this is a surgical update
    if (!isFirstInit && currentTransform) {
      svg.call(zoom.transform, currentTransform);
    }

    // Add click handler for context menu on background
    background.on('click', function(event: MouseEvent) {
      event.stopPropagation();

      // Grow mode: clicking empty space is the intuitive "make a new one
      // HERE, connected" — a kid's first guess is the right one. The new
      // node lands in inline rename. (Cancel = Esc / right-click / source.)
      if (isConnectingRef.current) {
        const growSource = connectionSourceRef.current;
        const sourceNode = (simulationRef.current?.nodes() as any[])?.find((n: any) => n.id === growSource);
        const [gx, gy] = d3.pointer(event, g.node() as any);
        setIsConnecting(false);
        setConnectionSource(null);
        if (growSource) {
          createInlineNode(gx, gy, {
            type: childTypeFor(sourceNode?.type),
            connectFrom: { id: growSource, type: sourceNode?.type }
          });
        }
        return;
      }

      // Check only the main dialogs that we care about
      const hasOpenDialogs =
        nodeMenu.visible ||
        edgeMenu.visible ||
        editingEdgeIdRef.current !== null;

      if (hasOpenDialogs) {
        // Close all dialogs and menus - first click
        setNodeMenu({ node: null, position: { x: 0, y: 0 }, visible: false });
        setEdgeMenu({ edge: null, position: { x: 0, y: 0 }, visible: false });
        setEditingEdge(null);
        setContextMenuPosition(null);
        return;
      }
      
      // Clear node selection when clicking on empty space
      if (selectedNode || selectedNodes.size > 0) {
        setSelectedNode(null);
        setSelectedNodes(new Set());
        return;
      }
      
      // Don't show context menu on single left-click in empty space - only on right-click
      // This prevents camera jumps from rapid context menu show/hide cycles
    });

    // Add right-click handler for context menu
    background.on('contextmenu', function(event: MouseEvent) {
      event.preventDefault();

      // Right-click cancels grow mode (alongside Esc and clicking the source)
      if (isConnectingRef.current) {
        setIsConnecting(false);
        setConnectionSource(null);
        return;
      }

      // Close all existing dialogs first (exclusive dialog behavior)
      setEditingEdge(null);

      const [graphX, graphY] = d3.pointer(event, g.node());
      
      setContextMenuPosition({
        x: event.clientX,
        y: event.clientY,
        graphX,
        graphY
      });
    });

    // Snapshot-authoritative init: a node the user has positioned (saved
    // position != the (0,0) default) is PINNED to that position so the force
    // simulation cannot drift a tidy layout across reloads. Only brand-new /
    // never-placed nodes are seeded near center and left free to flow.
    // (This block used to null every node's fx/fy unconditionally, which is
    //  why arrangements never survived a reload — the real drift bug.)
    const initialOrganization = nodes.length && nodes.every(node => !(node.positionX || node.positionY))
      ? organizeTopology(nodes, validatedEdges as any[], node => graphItemLayout(node, measureGraphText), {width, height})
      : null;
    const spreadCols = Math.max(1, Math.ceil(Math.sqrt(nodes.length)));
    const spreadSpacing = 260; // > collision diameter so the spread has no overlaps
    const spreadHalf = (spreadCols * spreadSpacing) / 2;
    nodes.forEach((node: any, i: number) => {
      node.userPreferredPosition = null;
      node.userPreferenceVector = null;
      const placed = !(((node.positionX ?? 0) === 0) && ((node.positionY ?? 0) === 0));
      if (placed) {
        node.userPinned = true;
        node.x = node.positionX;
        node.y = node.positionY;
        node.fx = node.positionX;
        node.fy = node.positionY;
      } else {
        const point = initialOrganization?.positions.get(node.id);
        node.userPinned = Boolean(point);
        node.fx = point?.x ?? null;
        node.fy = point?.y ?? null;
        if (point) {
          node.x = point.x;
          node.y = point.y;
        } else {
          if (!node.x) node.x = (i % spreadCols) * spreadSpacing - spreadHalf + ((i * 13) % 23) - 11;
          if (!node.y) node.y = Math.floor(i / spreadCols) * spreadSpacing - spreadHalf + ((i * 7) % 19) - 9;
        }
      }
    });

    // Saved cards may intersect at their rendered sizes. Separate their display
    // positions before paint, keeping the owner's stored coordinates intact.
    const repairedCards = separateCards(nodes, node => graphItemLayout(node, measureGraphText));
    nodes.forEach((node: any) => {
      if (repairedCards.has(node.id) && node.fx != null) {
        node.fx = node.x;
        node.fy = node.y;
        presentationPositionsRef.current.set(node.id, {
          canonicalX: node.positionX ?? 0,
          canonicalY: node.positionY ?? 0,
          x: node.x,
          y: node.y,
        });
      }
    });

    const visibleNodes = nodes;

    // Simple 2D force simulation
    const simulation = d3.forceSimulation(visibleNodes as any);
    simulationLayoutScopeRef.current = activeLayoutScopeRef.current;
    simulationRef.current = simulation; // Store reference for resize handling
    
    // RESTORE PRESERVED POSITIONS to prevent nodes jumping to origin
    if (existingPositions.size > 0) {
      simulation.nodes().forEach((node: any) => {
        const savedPos = existingPositions.get(node.id);
        if (savedPos) {
          node.x = savedPos.x;
          node.y = savedPos.y;
          node.vx = savedPos.vx;
          node.vy = savedPos.vy;
        }
      });
      // Stop simulation immediately to freeze positions
      simulation.alpha(0).stop();
    }
    
    // All force parameters come from the single source of truth in
    // physicsConfig.ts — see that file (and the debug console's drift metrics)
    // to reason about / tune why nodes settle and drift the way they do.
    const phys = DEFAULT_PHYSICS;

    // Hard minimum-edge-length constraint: connected nodes may never sit closer
    // than their edge label needs to display (d._minLen, cached by the link
    // distance accessor = halfDiag(src)+halfDiag(tgt)+labelW+pad). Position-based
    // like forceCollide, so it's a real floor, not just a spring preference. It
    // respects pinned nodes (fx set): a free node yields, two pinned nodes hold.
    const minEdgeForce = () => {
      for (const e of validatedEdges as any[]) {
        const s = e.source, t = e.target;
        if (!s || !t || typeof s.x !== 'number' || typeof t.x !== 'number') continue;
        const min = e._minLen || 0;
        if (min <= 0) continue;
        let dx = t.x - s.x, dy = t.y - s.y;
        let dist = Math.hypot(dx, dy);
        if (dist === 0) { dx = 1; dy = 0; dist = 1; } // arbitrary separation dir
        if (dist >= min) continue;
        const corr = ((min - dist) / dist) * 0.5; // ease toward the floor
        const ox = dx * corr, oy = dy * corr;
        const sFixed = s.fx != null, tFixed = t.fx != null;
        if (sFixed && tFixed) continue;
        if (sFixed) { t.x += ox * 2; t.y += oy * 2; }
        else if (tFixed) { s.x -= ox * 2; s.y -= oy * 2; }
        else { s.x -= ox; s.y -= oy; t.x += ox; t.y += oy; }
      }
    };

    simulation
      .force('link', d3.forceLink(validatedEdges)
        .id((d: any) => d.id)
        .distance((d: any) => {
          const currentDistance = Math.hypot((d.target.x || 0) - (d.source.x || 0), (d.target.y || 0) - (d.source.y || 0));
          const maxDistance = linkMaxDistance(width, height, phys);
          const preferred = currentDistance > maxDistance ? maxDistance : linkDistance(width, height, phys);
          // Floor: never pull connected nodes closer than their edge label
          // needs to display — the border-to-border gap its measured label,
          // clearance and arrowhead take at 100% (labelClearance.labelGap).
          // Pass the edge direction so the minimum is just the per-angle border
          // reach + that gap (not an oversized half-diagonal buffer).
          const label = drawnLabel(d);
          const dx = (d.target.x || 0) - (d.source.x || 0);
          const dy = (d.target.y || 0) - (d.source.y || 0);
          const minLen = label ? minEdgeLength(getNodeDimensions(d.source), getNodeDimensions(d.target), labelGap(label, 1), dx, dy, 0) : 0;
          d._minLen = minLen; // cached for the hard min-edge constraint below
          return Math.max(preferred, minLen);
        })
        .strength((d: any) => {
          const currentDistance = Math.hypot(d.target.x - d.source.x, d.target.y - d.source.y);
          return linkStrength(currentDistance, linkMaxDistance(width, height, phys), phys);
        })
      )
      .force('charge', d3.forceManyBody()
        .strength(phys.charge.strength)
        .distanceMax(phys.charge.distanceMax)
      )
      .force('center', d3.forceCenter(centerX, centerY).strength(phys.centering.center))
      .force('x', d3.forceX(centerX).strength(phys.centering.axis))
      .force('y', d3.forceY(centerY).strength(phys.centering.axis))
      .force('collision', d3.forceCollide()
        // Radius from the node's actual card geometry (half diagonal + padding).
        .radius((d: any) => collisionRadius(getNodeDimensions(d), phys))
        .strength(phys.collision.strength)
        .iterations(phys.collision.iterations)
      )
      .force('minEdge', minEdgeForce)
      .force('hierarchy', d3.forceLink()
        .id((d: any) => d.id)
        .links(createHierarchicalLinks(nodes))
        .distance((d: any) => d.distance || phys.hierarchy.distance)
        .strength((d: any) => d.strength || phys.hierarchy.strength)
      )
      .alphaTarget(phys.alpha.restTarget) // LIVE-6: physics rests when settled
      .alphaDecay(phys.alpha.decay)
      .velocityDecay(phys.alpha.velocityDecay);

    // Filter edges based on visible nodes for performance
    // Temporarily show ALL edges for debugging
    const visibleEdges = validatedEdges;

    // Parallel-edge bundling (#22): tag each edge with its index + sibling count
    // within its node-pair group so parallels can be fanned apart perpendicular
    // to the edge line (perpendicularOffset) and dimmed as they crowd.
    const parallelInfo = assignParallelEdgeIndices(validatedEdges as any[]);
    (validatedEdges as any[]).forEach((e: any) => {
      const info = parallelInfo.get(e.id);
      e._pIndex = info ? info.index : 0;
      e._pTotal = info ? info.total : 1;
      const label = getRelationshipConfig(e.type as RelationshipType)?.label || '';
      e._labelDims = edgeLabelDimensions(measureGraphText(label, EDGE_LABEL_SIZE));
      e._labelIconCenter = { x: -e._labelDims.width / 2 + 15, y: 0 };
    });
    const liveScale = svg.node() ? d3.zoomTransform(svg.node() as Element).k : 1;
    // Arrow opacity routed through the edge LOD module: hidden direction → 0,
    // otherwise the zoom-faded arrow opacity (smaller/dimmer when edges crowd).
    const edgeArrowOpacity = (k: number, count: number) =>
      directionStrategy(k) === 'hidden' ? 0 : arrowVisibility(k, count).opacity;

    // Debug: Log edge visibility

    const openEdgeEditor = (event: MouseEvent | KeyboardEvent, edge: WorkItemEdge) => {
      event.stopPropagation();
      event.preventDefault();
      // A keyboard opens the editor beside the focused label.
      const box = event instanceof MouseEvent ? null : (event.currentTarget as Element | null)?.getBoundingClientRect();
      const position = box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : { x: (event as MouseEvent).clientX, y: (event as MouseEvent).clientY };
      // The editor opens beside the two items it joins, when there is room.
      const ends = [endpointId(edge.source), endpointId(edge.target)];
      const cards = svg.selectAll<SVGGElement, WorkItem>('g.node').filter(n => ends.includes(n?.id)).nodes().map(n => n.getBoundingClientRect());
      const avoid = cards.length ? {
        left: Math.min(...cards.map(c => c.left)), top: Math.min(...cards.map(c => c.top)),
        right: Math.max(...cards.map(c => c.right)), bottom: Math.max(...cards.map(c => c.bottom)),
      } : undefined;
      setSelectedEdge(edge);
      setEditingEdge({ edge, position, avoid });
      setDragOffset({ x: 0, y: 0 });
    };
    const edgeEndTitle = (end: unknown) => (typeof end === 'object' && end ? (end as { title?: string }).title : undefined) ?? 'an item';
    const editEdgeLabel = (edge: WorkItemEdge) =>
      `Edit connection: ${edgeEndTitle(edge.source)} ${getRelationshipConfig(edge.type as RelationshipType).label.toLowerCase()} ${edgeEndTitle(edge.target)}`;
    const openPriorityPair = (event: MouseEvent | KeyboardEvent, edge: WorkItemEdge) => {
      const pair = relationshipPriorityRef.current.byEdge.get(edge.id);
      if (!pair || pair.primary.id !== edge.id || !pair.summarized.length) return false;
      event.preventDefault();
      event.stopPropagation();
      itemPairTriggerRef.current = event.currentTarget as SVGGElement;
      setItemRelationshipScope({ kind: 'pair', endpoints: pair.endpoints });
      return true;
    };

    // Create edges FIRST (so they render under nodes)
    const edgesGroup = g.append('g').attr('class', 'edges-group');
    
    // Create visible edge lines
    const linkElements = edgesGroup
      .selectAll('.edge')
      .data(visibleEdges)
      .enter()
      .append('path')
      .attr('fill', 'none')
      .attr('vector-effect', 'non-scaling-stroke')
      .attr('stroke-linecap', 'round')
      .attr('stroke-linejoin', 'round')
      .attr('data-edge-id', (d: WorkItemEdge) => d.id)
      .attr('class', (d: WorkItemEdge) => {
        let classes = 'edge';
        // After force-link binding, source/target are node objects at runtime
        const src = d.source as unknown as { status?: string };
        const tgt = d.target as unknown as { status?: string };
        const flowClass = edgeFlowClass(
          typeof src === 'object' ? src?.status : undefined,
          typeof tgt === 'object' ? tgt?.status : undefined
        );
        if (flowClass) {
          classes += ` ${flowClass}`;
        }
        // The edited wire keeps its type's colour and glows in it (index.css
        // .edge-editing); a forced highlight colour hid every type change.
        if (editingEdgeIdRef.current === d.id) {
          classes += ' edge-editing';
        }
        return classes;
      })
      .attr('stroke', (d: WorkItemEdge) => getRelationshipConfig(d.type as RelationshipType).hexColor)
      .attr('color', (d: WorkItemEdge) => getRelationshipConfig(d.type as RelationshipType).hexColor)
      .attr('stroke-width', ITEM_WIRE_WIDTH)
      .attr('stroke-opacity', 0.9)
      .on('mouseenter', function(event: MouseEvent, d: WorkItemEdge) {
        // The edited wire keeps its glow instead of the hover highlight
        if (editingEdgeIdRef.current === d.id) {
          return;
        }
        
        // Add white border hover effect to edges
        d3.select(this)
          .style('stroke', '#ffffff')
          .style('stroke-width', '4')
          .style('stroke-opacity', '1')
          .style('filter', 'drop-shadow(0 0 4px #ffffff)');
      })
      .on('mouseleave', function(event: MouseEvent, d: WorkItemEdge) {
        if (editingEdgeIdRef.current === d.id) {
          return;
        }
        
        // Restore original edge stroke
        const config = getRelationshipConfig(d.type as RelationshipType);
        d3.select(this)
          .style('stroke', config.hexColor)
          .style('stroke-width', ITEM_WIRE_WIDTH)
          .style('stroke-opacity', '0.9')
          .style('filter', null);
      });
    
    // Create invisible thicker clickable areas for easier interaction
    const clickableEdges = edgesGroup
      .selectAll('.edge-clickable')
      .data(visibleEdges)
      .enter()
      .append('path')
      .attr('class', 'edge-clickable')
      .attr('fill', 'none')
      .attr('vector-effect', 'non-scaling-stroke')
      .attr('stroke-linecap', 'round')
      .attr('stroke-linejoin', 'round')
      .attr('data-edge-id', (d: WorkItemEdge) => d.id)
      .attr('stroke', 'transparent')
      .attr('stroke-width', 12)
      .style('pointer-events', 'stroke')
      .style('cursor', 'pointer')
      .on('click', openEdgeEditor)
      .on('mouseover', function(event: MouseEvent, d: WorkItemEdge) {
        // Highlight the corresponding visible edge
        linkElements
          .filter((edge: WorkItemEdge) => edge.id === d.id)
          .attr('stroke-width', ITEM_WIRE_WIDTH + 2)
          .attr('stroke-opacity', 1);
      })
      .on('mouseout', function(event: MouseEvent, d: WorkItemEdge) {
        // Reset the corresponding visible edge
        linkElements
          .filter((edge: WorkItemEdge) => edge.id === d.id)
          .attr('stroke-width', ITEM_WIRE_WIDTH)
          .attr('stroke-opacity', 0.9);
      });

    // Create or get defs element for filters
    let filterDefs = svg.select(':scope > defs') as any;
    if (filterDefs.empty()) {
      filterDefs = svg.append('defs') as any;
    }
    
    // Add drop shadow filter for nodes
    const dropShadowFilter = filterDefs.append('filter')
      .attr('id', 'node-drop-shadow')
      .attr('x', '-50%')
      .attr('y', '-50%')
      .attr('width', '200%')
      .attr('height', '200%');
    
    dropShadowFilter.append('feDropShadow')
      .attr('dx', 2)
      .attr('dy', 3)
      .attr('stdDeviation', 3)
      .attr('flood-color', 'rgba(0, 0, 0, 0.4)')
      .attr('flood-opacity', 1);

    // Create nodes AFTER edges (so they render on top)
    const nodeElements = g.append('g')
      .attr('class', 'nodes-group')
      .selectAll('.node')
      .data(visibleNodes)
      .enter()
      .append('g')
      .attr('class', (d: WorkItem) => `node node-type-${d.type.toLowerCase()}`)
      // Place replacement nodes before their first paint, not on a later tick.
      .attr('transform', (d: any) => `translate(${d.x ?? d.positionX ?? 0},${d.y ?? d.positionY ?? 0})`)
      .style('cursor', 'pointer')
      .call(d3.drag<any, any>()
        // Locked (phone) → reject the drag so the gesture pans the canvas instead.
        .filter((event: any) => simulationRef.current === simulation && canEditCurrentGraphRef.current && !interactionLockedRef.current && !event.ctrlKey && !event.button)
        .on('start', (event, d: any) => {
          d._dragging = false;
          delete d._dragStart;
          delete d._connectedNodes;
          // Check if this is an edge creation attempt (Alt/Option key held)
          if (event.sourceEvent.altKey) {
            altDragSourceRef.current = d;
            return;
          }
          
          // Store initial position and connected nodes for cluster behavior
          d._dragStart = { x: d.x, y: d.y };
          d._connectedNodes = validatedEdges
            .filter(edge => edge.source.id === d.id || edge.target.id === d.id)
            .map(edge => {
              const connectedNode = edge.source.id === d.id ? edge.target : edge.source;
              return {
                node: connectedNode,
                edge, // keep the edge so the drag clamp can read its _minLen
                wasFixed: connectedNode.fx != null || connectedNode.fy != null
              };
            });

        })
        .on('drag', (event, d: any) => {
          if (simulationRef.current !== simulation || !canEditCurrentGraphRef.current || !d._dragStart) return;
          if (!d._dragging) {
            d._dragging = true;
            // D3 fires drag start for an ordinary press. Retire a repaired
            // pin only after movement proves this is an explicit layout edit.
            presentationPositionsRef.current.delete(d.id);
            simulation.alphaTarget(0.2).restart();
            d.fx = d.x;
            d.fy = d.y;
          }
          // Calculate drag distance from start
          const dragDistance = Math.sqrt(
            Math.pow(event.x - d._dragStart.x, 2) + 
            Math.pow(event.y - d._dragStart.y, 2)
          );
          
          // Threshold for switching from cluster movement to edge stretching
          const stretchThreshold = 80; // pixels
          const clustering = dragDistance < stretchThreshold;

          // Drag-time hard clamp: the dragged node may not get closer than the
          // edge-label minimum to a connected neighbor that ISN'T moving with it
          // (cluster-co-moving free neighbors keep their distance automatically,
          // so they're excluded). This is the interactive twin of the minEdge
          // force, which only governs the auto-layout.
          const clampNeighbors = (d._connectedNodes || [])
            .filter((c: any) => !(clustering && !c.wasFixed))
            .map((c: any) => ({ x: c.node.x || 0, y: c.node.y || 0, minLen: c.edge?._minLen || 0 }));
          const tgt = clampToMinNeighbors({ x: event.x, y: event.y }, clampNeighbors);

          if (clustering) {
            // Cluster movement - move connected nodes together
            const deltaX = tgt.x - d.x;
            const deltaY = tgt.y - d.y;

            d._connectedNodes.forEach(({ node, wasFixed }: { node: any, wasFixed: boolean }) => {
              if (!wasFixed) { // Only move if not already fixed by user previously
                node.fx = (node.fx || node.x) + deltaX;
                node.fy = (node.fy || node.y) + deltaY;
                node.x = node.fx;
                node.y = node.fy;
              }
            });
          } else {
            // Edge stretching - release connected nodes to move independently
            d._connectedNodes.forEach(({ node, wasFixed }: { node: any, wasFixed: boolean }) => {
              if (!wasFixed) { // Only release if we were controlling it and it wasn't user-fixed
                node.fx = null;
                node.fy = null;
              }
            });
          }

          // Move the dragged node to the clamped target
          d.fx = tgt.x;
          d.fy = tgt.y;
          d.x = d.fx;
          d.y = d.fy;
        })
        .on('end', (event, d: any) => {
          if (!canEditCurrentGraphRef.current || simulationRef.current !== simulation || simulationLayoutScopeRef.current !== activeLayoutScopeRef.current) return;
          const dragged = d._dragging;
          d._dragging = false;
          delete d._dragStart;
          delete d._connectedNodes;
          // Check if this is edge creation end
          // Alt-drag ends on whichever item is under the pointer; D3 reports the
          // dragged (source) item as `d`, so read the drop target from the screen.
          if (altDragSourceRef.current && altDragSourceRef.current.id === d.id) {
            const src = event.sourceEvent as MouseEvent & TouchEvent;
            const point = src?.changedTouches?.[0] ?? src;
            const hit = point && typeof point.clientX === 'number'
              ? (document.elementFromPoint(point.clientX, point.clientY) as Element | null)?.closest('g.node') as any
              : null;
            const target = hit?.__data__;
            if (target?.id && target.id !== d.id) void connectItemsRef.current(d.id, target.id);
            altDragSourceRef.current = null;
            return;
          }

          // A press without a drag is a click: the click handler owns it
          // (Shift-click keeps its first item until the second click).
          if (!dragged) return;
          // Keep the dropped snapshot authoritative during polls and rebuilds.
          if (!event.active) {
            const needsLayout = simulation.nodes().some((n: any) => n.fx == null || n.fy == null);
            // One last tick paints the final pointer position; a fully pinned
            // graph needs no continuing physics or delayed reheating.
            simulation.alphaTarget(0).alpha(needsLayout ? DEFAULT_PHYSICS.reheat.drag : 0).restart();
          }
          
          // Keep the node fixed at the dropped position
          // Don't release fx/fy - let the node stay where the user put it
          // The physics will adapt around the fixed position
          
          // Save the new position via the coalescing queue (#95) so a drag during
          // a reflow doesn't add another parallel write.
          if (canEditCurrentGraphRef.current && (d.fx !== d.positionX || d.fy !== d.positionY) && positionSaveQueueRef.current.queue(d.id, d.fx, d.fy)) {
            d.positionX = d.fx;
            d.positionY = d.fy;
            positionSaveQueueRef.current.flush();
          }
        }));

    // LIVE-8: wake-up entrance — nodes float in by recency on first open.
    // Never delays interactivity; skipped at LOW/MEDIUM tier and reduced motion.
    if (isFirstInit && qualityProfileRef.current.entranceAnimation && visibleNodes.length > 0) {
      const byRecency = [...visibleNodes]
        .sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
        .reduce((ranks, node, rank) => ranks.set(node.id, rank), new Map<string, number>());
      const stagger = Math.min(40, 500 / visibleNodes.length);
      nodeElements
        .style('opacity', 0)
        .transition()
        .delay((d: WorkItem) => (byRecency.get(d.id) ?? 0) * stagger)
        .duration(300)
        .style('opacity', 1)
        .on('end', function() {
          // Clear the inline opacity so hover-dim CSS can take over later
          d3.select(this).style('opacity', null);
        });
    }

    // LIVE-7: hovering a node illuminates its 1-hop neighborhood — everything
    // else dims. Precomputed adjacency keeps the handler a Map lookup.
    const neighborhood = buildNeighborhood(validatedEdges as any);
    nodeElements
      .on('mouseenter.neighborhood', function(_event, hovered: any) {
        if (mousedownNodeRef.current) return;
        const hood = neighborhood.get(hovered.id);
        nodeElements.classed('dim-for-hover', (d: any) => d.id !== hovered.id && !hood?.nodes.has(d.id));
        linkElements.classed('dim-for-hover', (d: any) => !hood?.edges.has(d.id));
        clickableEdges.classed('dim-for-hover', (d: any) => !hood?.edges.has(d.id));
        edgeLabelGroups.classed('dim-for-hover', (d: any) => !hood?.edges.has(d.id));
      })
      .on('mouseleave.neighborhood', () => {
        nodeElements.classed('dim-for-hover', false);
        linkElements.classed('dim-for-hover', false);
        clickableEdges.classed('dim-for-hover', false);
        edgeLabelGroups.classed('dim-for-hover', false);
      })
      // Double-click a node → quick in-context editor (title, description, type,
      // priority, status) anchored to the node, no heavy modal (#87, W2). Single
      // click+drag still moves the node (when unlocked); only a genuine
      // double-click opens this.
      .on('dblclick.rename', (event: MouseEvent, d: any) => {
        event.stopPropagation();
        setInlineEdit(null);
        setQuickEditNode(d);
      });


    // Monopoly-style rectangular nodes with colored title bars
    // getNodeDimensions is now defined outside and shared with updateVisualizationData

    // Sheet-symbol "stack" — offset rects BEHIND the card imply this node opens
    // a whole sub-graph (Altium-style hierarchical sheet). Rendered first so the
    // main card sits on top. Only for nodes that drill into a sub-graph.
    [10, 5].forEach((off) => {
      nodeElements.filter((d: WorkItem) => !!d.subgraphId).append('rect')
        .attr('class', 'node-subgraph-stack')
        .attr('x', (d: WorkItem) => -getNodeDimensions(d).width / 2 + off)
        .attr('y', (d: WorkItem) => -getNodeDimensions(d).height / 2 + off)
        .attr('width', (d: WorkItem) => getNodeDimensions(d).width)
        .attr('height', (d: WorkItem) => getNodeDimensions(d).height)
        .attr('rx', 8)
        .attr('fill', '#1f2937')
        .attr('stroke', '#6366f1')
        .attr('stroke-width', 1.5)
        .style('opacity', 0.45)
        .style('pointer-events', 'none');
    });

    // Main node rectangle (dark theme background)
    nodeElements.append('rect')
      .attr('class', (d: WorkItem) => {
        let classes = 'node-bg';
        const lifeClass = nodeLifeClasses(d.status);
        if (lifeClass) {
          classes += ` ${lifeClass}`;
        }
        // Add pulsing class if node dialog is active
        if (nodeMenu.visible && nodeMenu.node && nodeMenu.node.id === d.id) {
          classes += ' dialog-active-pulse';
        }
        return classes;
      })
      .attr('x', (d: WorkItem) => -getNodeDimensions(d).width / 2)
      .attr('y', (d: WorkItem) => -getNodeDimensions(d).height / 2)
      .attr('width', (d: WorkItem) => getNodeDimensions(d).width)
      .attr('height', (d: WorkItem) => getNodeDimensions(d).height)
      .attr('rx', 8)
      .attr('fill', (d: WorkItem) => {
        // Dim completed nodes
        if (d.status === 'COMPLETED' || d.status === 'Completed' || d.status === 'Done' || d.status === 'DONE') {
          return '#374151'; // Dark gray for completed nodes
        }
        return '#1f2937'; // Dark background consistent with theme
      })
      .style('filter', (d: WorkItem) => {
        const typeConfig = getTypeConfig(d.type as WorkItemType);
        return nodeGlowFilter(d.priority, typeConfig.hexColor, qualityProfileRef.current.glowEffects);
      })
      .attr('stroke', (d: WorkItem) => {
        // Use node type color for active dialog
        if (nodeMenu.visible && nodeMenu.node && nodeMenu.node.id === d.id) {
          const typeConfig = getTypeConfig(d.type as WorkItemType);
          return typeConfig.hexColor;
        }
        // Highlight selected node with type color border
        if (selectedNode && selectedNode.id === d.id) {
          const typeConfig = getTypeConfig(d.type as WorkItemType);
          return typeConfig.hexColor;
        }
        if (d.status === 'COMPLETED' || d.status === 'Completed' || d.status === 'Done' || d.status === 'DONE') {
          return '#4b5563';
        }
        // Sheet symbols (drill into a sub-graph) get an indigo accent border.
        if (d.subgraphId) {
          return '#818cf8';
        }
        // In-progress work breathes with its type color (LIVE-1)
        if (isActiveStatus(d.status)) {
          return getTypeConfig(d.type as WorkItemType).hexColor;
        }
        return '#4b5563'; // Gray border
      })
      .attr('stroke-width', (d: WorkItem) => {
        // Much thicker for active dialog to make it obvious
        if (nodeMenu.visible && nodeMenu.node && nodeMenu.node.id === d.id) {
          return 8; // Very thick
        }
        // Thicker border for selected node
        if (selectedNode && selectedNode.id === d.id) {
          return ITEM_WIRE_WIDTH;
        }
        if (d.subgraphId) {
          return 2.5; // Sheet symbol — emphasize it's a container
        }
        return 1.5;
      })
      .style('stroke-opacity', (d: WorkItem) => {
        // Full opacity for active dialog
        if (nodeMenu.visible && nodeMenu.node && nodeMenu.node.id === d.id) {
          return 1;
        }
        return 1;
      });

    // Colored title bar at top (like Monopoly property cards)
    const titleBarHeight = ITEM_HEADER_HEIGHT;
    nodeElements.append('rect')
      .attr('class', 'node-title-bar')
      .attr('x', (d: WorkItem) => -getNodeDimensions(d).width / 2 + 2)
      .attr('y', (d: WorkItem) => -getNodeDimensions(d).height / 2 + 2)
      .attr('width', (d: WorkItem) => getNodeDimensions(d).width - 4)
      .attr('height', titleBarHeight)
      .attr('rx', 6)
      .attr('fill', (d: WorkItem) => {
        // Dim completed nodes title bars
        if (d.status === 'COMPLETED' || d.status === 'Completed' || d.status === 'Done' || d.status === 'DONE') {
          return '#9ca3af'; // Gray for completed nodes
        }
        
        // Use centralized color system
        return getTypeConfig(d.type as WorkItemType).hexColor;
      })
      .attr('stroke', (d: WorkItem) => {
        if (d.status === 'COMPLETED' || d.status === 'Completed' || d.status === 'Done' || d.status === 'DONE') {
          return '#6b7280';
        }
        
        // Use centralized color system - slightly darker for border
        const typeConfig = getTypeConfig(d.type as WorkItemType);
        return typeConfig.hexColor;
      })
      .attr('stroke-width', 1.5);

    const iconSize = Math.max(16, Math.min(24, titleBarHeight * 0.7));
    // Node type text: centered in the OPEN GAP between the single left (gear)
    // button and the right button cluster (expand + grow), NOT the whole header —
    // gear right edge ≈ -W/2+iconSize+12, expand left edge ≈ W/2-2*iconSize-20, so
    // the gap midpoint is -(iconSize+8)/2 (independent of node width).
    const typeGapX = -(iconSize + 8) / 2;
    nodeElements.append('text')
      .attr('class', 'node-type-text')
      .attr('x', typeGapX)
      .attr('y', (d: WorkItem) => -getNodeDimensions(d).height / 2 + titleBarHeight / 2 + 2)
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'central')
      .text((d: WorkItem) => d.type)
      .style('opacity', (currentTransform?.k || 1) >= LOD_THRESHOLDS.FAR ? 1 : 0)
      .style('font-size', '14px')
      .style('font-family', GRAPH_FONT_FAMILY)
      .style('font-weight', '700')
      .style('letter-spacing', 'normal')
      .style('fill', (d: WorkItem) => {
        const config = getTypeConfig(d.type as WorkItemType);
        return config.hexColor;
      })
      .style('pointer-events', 'none');

    // Edit icon in title bar (centered vertically, left side) - scales with zoom
    const editIcons = nodeElements.append('g')
      .attr('class', 'node-edit-icon')
      .attr('role', 'button')
      .attr('tabindex', 0)
      .attr('aria-label', (d: WorkItem) => `${canEditCurrentGraphRef.current ? 'Quick edit' : 'Inspect'} ${d.title}`)
      .attr('data-node-id', (d: WorkItem) => d.id)
      .attr('transform', (d: WorkItem) => {
        const x = -getNodeDimensions(d).width / 2 + iconSize / 2 + 12;
        const y = -getNodeDimensions(d).height / 2 + 2 + titleBarHeight / 2;
        return `translate(${x}, ${y}) scale(${1 / (currentTransform?.k || 1)})`;
      })
      .style('cursor', 'pointer')
      .style('opacity', (currentTransform?.k || 1) >= LOD_THRESHOLDS.FAR ? 0.85 : 0)
      .style('pointer-events', 'all');
    editIcons.append('title').text(canEditCurrentGraphRef.current ? 'Quick edit' : 'Inspect item'); // native hover tooltip

    // Edit icon background - scales with icon
    const editBg = editIcons.append('rect')
      .attr('class', 'edit-bg')
      .attr('x', -iconSize/2)
      .attr('y', -iconSize/2)
      .attr('width', iconSize)
      .attr('height', iconSize)
      .attr('rx', 3)
      .attr('fill', 'rgba(0, 0, 0, 0.7)')
      .attr('stroke', 'rgba(255, 255, 255, 0.8)')
      .attr('stroke-width', 1);
    
    // Vector icons, centred exactly on every device (see lib/nodeControlIcons).
    appendNodeControlGlyph(editIcons, 'settings', iconSize, 'edit-gear');

    // Hover effects for the entire edit icon group
    editIcons
      .on('mouseenter', function() {
        const icon = d3.select(this);
        // Brighten background and add glow
        icon.select('.edit-bg')
          .transition().duration(200)
          .attr('fill', 'rgba(59, 130, 246, 0.8)')
          .attr('stroke', '#3b82f6')
          .attr('stroke-width', 2);
        
        // Highlight background
        icon.select('.edit-bg')
          .transition().duration(200)
          .attr('fill', 'rgba(59, 130, 246, 0.9)')
          .attr('stroke', '#3b82f6')
          .attr('stroke-width', 2);
        
        // Enlarge the icon slightly around its centre
        icon.select('.edit-gear')
          .transition().duration(200)
          .attr('transform', nodeControlGlyphTransform(iconSize, 1.18));
      })
      .on('mouseleave', function() {
        const icon = d3.select(this);
        // Return to normal state
        icon.select('.edit-bg')
          .transition().duration(200)
          .attr('fill', 'rgba(0, 0, 0, 0.7)')
          .attr('stroke', 'rgba(255, 255, 255, 0.8)')
          .attr('stroke-width', 1);
        
        // Icon back to normal size
        icon.select('.edit-gear')
          .transition().duration(200)
          .attr('transform', nodeControlGlyphTransform(iconSize));
      });
    
    const openQuickEdit = (event: MouseEvent | KeyboardEvent, d: WorkItem) => {
      event.stopPropagation();
      event.preventDefault();

      setInlineEdit(null);
      setExpandedNode(null);
      quickEditReturnFocusIdRef.current = d.id;
      setQuickEditNode(d);
    };

    // The visible gear is a real keyboard action as well as a pointer target.
    // Keeping focus on the trigger lets the dialog accessibility hook restore it
    // when quick edit closes, so keyboard users do not fall back to <body>.
    editIcons
      .on('click', openQuickEdit)
      .on('keydown', (event: KeyboardEvent, d: WorkItem) => {
        if (event.key === 'Enter' || event.key === ' ') openQuickEdit(event, d);
      })
      .on('focus', function() {
        d3.select(this).select('.edit-bg')
          .attr('fill', 'rgba(59, 130, 246, 0.95)')
          .attr('stroke', '#fbbf24')
          .attr('stroke-width', 3);
      })
      .on('blur', function() {
        d3.select(this).select('.edit-bg')
          .attr('fill', 'rgba(0, 0, 0, 0.7)')
          .attr('stroke', 'rgba(255, 255, 255, 0.8)')
          .attr('stroke-width', 1);
      });

    // Relationship creation icon in title bar (centered vertically, right side) - mirrors edit icon
    const relationshipIcons = nodeElements.append('g')
      .attr('class', 'node-relationship-icon')
      .attr('role', 'button')
      .attr('tabindex', 0)
      .attr('aria-label', (d: WorkItem) => `Add a connection from ${d.title}`)
      .attr('data-node-id', (d: WorkItem) => d.id)
      .attr('transform', (d: WorkItem) => {
        const x = getNodeDimensions(d).width / 2 - iconSize / 2 - 12; // Right side, mirrored from edit icon
        const y = -getNodeDimensions(d).height / 2 + 2 + titleBarHeight / 2;
        return `translate(${x}, ${y}) scale(${1 / (currentTransform?.k || 1)})`;
      })
      .style('cursor', 'pointer')
      .style('display', () => canEditCurrentGraphRef.current ? null : 'none')
      .style('opacity', (currentTransform?.k || 1) >= LOD_THRESHOLDS.FAR ? 0.85 : 0)
      .style('pointer-events', 'all');
    relationshipIcons.append('title').text('Add a connection (grow)'); // native hover tooltip

    // Relationship icon background - same as edit icon
    relationshipIcons.append('rect')
      .attr('class', 'relationship-bg')
      .attr('x', -iconSize/2)
      .attr('y', -iconSize/2)
      .attr('width', iconSize)
      .attr('height', iconSize)
      .attr('rx', 3)
      .attr('fill', 'rgba(0, 0, 0, 0.7)')
      .attr('stroke', 'rgba(255, 255, 255, 0.8)')
      .attr('stroke-width', 1);
    
    appendNodeControlGlyph(relationshipIcons, 'plus', iconSize, 'relationship-plus');

    // Hover effects for relationship icon - mirroring edit icon
    relationshipIcons
      .on('mouseenter', function() {
        const icon = d3.select(this);
        
        // Grow background
        icon.select('.relationship-bg')
          .transition().duration(200)
          .attr('width', iconSize * 1.2)
          .attr('height', iconSize * 1.2)
          .attr('x', -iconSize * 0.6)
          .attr('y', -iconSize * 0.6)
          .attr('fill', 'rgba(34, 197, 94, 0.9)') // Green color for relationship creation
          .attr('stroke', 'rgba(255, 255, 255, 1.0)');
        
        // Enlarge the icon with its background
        icon.select('.relationship-plus')
          .transition().duration(200)
          .attr('transform', nodeControlGlyphTransform(iconSize, 1.2));
      })
      .on('mouseleave', function() {
        const icon = d3.select(this);
        
        // Shrink background back
        icon.select('.relationship-bg')
          .transition().duration(200)
          .attr('width', iconSize)
          .attr('height', iconSize)
          .attr('x', -iconSize/2)
          .attr('y', -iconSize/2)
          .attr('fill', 'rgba(0, 0, 0, 0.7)')
          .attr('stroke', 'rgba(255, 255, 255, 0.8)');
        
        // Icon back to normal size
        icon.select('.relationship-plus')
          .transition().duration(200)
          .attr('transform', nodeControlGlyphTransform(iconSize));
      });

    // "+" means GROW: enter grow mode wired to this node. Click empty
    // space → new connected item right there; click another node →
    // connect to it; Esc / right-click / clicking this node → cancel.
    // No modals, no instructions-as-UI (interaction-model W3).
    const startGrow = (event: MouseEvent | KeyboardEvent, d: WorkItem) => {
      if (!canEditCurrentGraphRef.current) return;
      event.stopPropagation();
      event.preventDefault();
      setNodeMenu({ node: null, position: { x: 0, y: 0 }, visible: false });
      setEditingEdge(null);
      setConnectionSource(d.id);
      setIsConnecting(true);
    };
    // Like the gear and expand controls, "+" is a real keyboard action.
    relationshipIcons
      .on('click', startGrow)
      .on('keydown', (event: KeyboardEvent, d: WorkItem) => {
        if (event.key === 'Enter' || event.key === ' ') startGrow(event, d);
      })
      .on('focus', function() {
        d3.select(this).select('.relationship-bg')
          .attr('fill', 'rgba(34, 197, 94, 0.95)')
          .attr('stroke', '#fbbf24')
          .attr('stroke-width', 3);
      })
      .on('blur', function() {
        d3.select(this).select('.relationship-bg')
          .attr('fill', 'rgba(0, 0, 0, 0.7)')
          .attr('stroke', 'rgba(255, 255, 255, 0.8)')
          .attr('stroke-width', 1);
      });

    // Expand-in-place icon (title bar, inboard of the + icon): opens a readable
    // peek panel anchored to the node (Card/Contents/Diagram at full size) so you
    // can read a node's contents/diagram WITHOUT zooming in (PR-3).
    const expandIcons = nodeElements.append('g')
      .attr('class', 'node-expand-icon')
      .attr('role', 'button')
      .attr('tabindex', 0)
      .attr('aria-label', (d: WorkItem) => `Expand ${d.title}`)
      .attr('aria-controls', (d: WorkItem) => `node-expand-panel-${d.id}`)
      .attr('aria-expanded', (d: WorkItem) => expandedNodeIdRef.current === d.id ? 'true' : 'false')
      .attr('data-node-id', (d: WorkItem) => d.id)
      .attr('transform', (d: WorkItem) => {
        const x = getNodeDimensions(d).width / 2 - iconSize / 2 - 12 - iconSize - 8;
        const y = -getNodeDimensions(d).height / 2 + 2 + titleBarHeight / 2;
        return `translate(${x}, ${y}) scale(${1 / (currentTransform?.k || 1)})`;
      })
      .style('cursor', 'pointer')
      .style('opacity', (currentTransform?.k || 1) >= LOD_THRESHOLDS.FAR ? 0.85 : 0)
      .style('pointer-events', 'all');
    expandIcons.append('title').text('Expand — read contents & diagram'); // native hover tooltip
    expandIcons.append('rect')
      .attr('class', 'expand-bg')
      .attr('x', -iconSize / 2)
      .attr('y', -iconSize / 2)
      .attr('width', iconSize)
      .attr('height', iconSize)
      .attr('rx', 3)
      .attr('fill', 'rgba(0, 0, 0, 0.7)')
      .attr('stroke', 'rgba(255, 255, 255, 0.8)')
      .attr('stroke-width', 1);
    appendNodeControlGlyph(expandIcons, 'maximize', iconSize, 'expand-glyph');
    const toggleExpanded = (event: MouseEvent | KeyboardEvent, d: WorkItem) => {
      event.stopPropagation();
      event.preventDefault();
      const opening = expandedNodeIdRef.current !== d.id;
      d3.select(event.currentTarget as SVGGElement).attr('aria-expanded', opening ? 'true' : 'false');
      expandedReturnFocusIdRef.current = opening ? d.id : null;
      toggleExpandedNodeRef.current(d);
    };

    expandIcons
      .on('mouseenter', function() {
        d3.select(this).select('.expand-bg').transition().duration(150)
          .attr('fill', 'rgba(16, 185, 129, 0.85)')
          .attr('stroke', '#10b981');
      })
      .on('mouseleave', function() {
        d3.select(this).select('.expand-bg').transition().duration(150)
          .attr('fill', 'rgba(0, 0, 0, 0.7)')
          .attr('stroke', 'rgba(255, 255, 255, 0.8)');
      })
      .on('focus', function() {
        d3.select(this).select('.expand-bg')
          .attr('fill', 'rgba(16, 185, 129, 0.95)')
          .attr('stroke', '#fbbf24')
          .attr('stroke-width', 3);
      })
      .on('blur', function() {
        d3.select(this).select('.expand-bg')
          .attr('fill', 'rgba(0, 0, 0, 0.7)')
          .attr('stroke', 'rgba(255, 255, 255, 0.8)')
          .attr('stroke-width', 1);
      })
      .on('click', toggleExpanded)
      .on('keydown', (event: KeyboardEvent, d: WorkItem) => {
        if (event.key === 'Enter' || event.key === ' ') toggleExpanded(event, d);
      });

    // Sheet-symbol affordances: a "descend" glyph (bottom-right) + a child
    // count line, only for nodes that drill into a sub-graph.
    const sheetNodes = nodeElements.filter((d: WorkItem) => !!d.subgraphId);

    const descendIcon = sheetNodes.append('g')
      .attr('class', 'node-descend-icon')
      .attr('role', 'button')
      .attr('tabindex', 0)
      .attr('aria-label', (d: WorkItem) => `Open the graph inside ${d.title}`)
      .attr('data-node-id', (d: WorkItem) => d.id)
      .attr('transform', (d: WorkItem) => {
        const x = getNodeDimensions(d).width / 2 - iconSize / 2 - 8;
        const y = getNodeDimensions(d).height / 2 - iconSize / 2 - 6;
        return `translate(${x}, ${y}) scale(${1 / (currentTransform?.k || 1)})`;
      })
      .style('cursor', 'pointer')
      .style('opacity', (currentTransform?.k || 1) >= LOD_THRESHOLDS.FAR ? 0.9 : 0)
      .style('pointer-events', 'all');
    descendIcon.append('rect')
      .attr('class', 'descend-bg')
      .attr('x', -iconSize / 2)
      .attr('y', -iconSize / 2)
      .attr('width', iconSize)
      .attr('height', iconSize)
      .attr('rx', 4)
      .attr('fill', 'rgba(99, 102, 241, 0.9)')
      .attr('stroke', 'rgba(255, 255, 255, 0.85)')
      .attr('stroke-width', 1);
    appendNodeControlGlyph(descendIcon, 'maximize2', iconSize, 'descend-glyph');
    const descend = (event: MouseEvent | KeyboardEvent, d: WorkItem) => {
      event.stopPropagation();
      event.preventDefault();
      if (d.subgraphId) descendIntoRef.current(d.subgraphId);
    };
    descendIcon
      .on('mouseenter', function() {
        d3.select(this).select('.descend-bg').transition().duration(150)
          .attr('fill', 'rgba(129, 140, 248, 1)');
      })
      .on('mouseleave', function() {
        d3.select(this).select('.descend-bg').transition().duration(150)
          .attr('fill', 'rgba(99, 102, 241, 0.9)');
      })
      .on('click', descend)
      .on('keydown', (event: KeyboardEvent, d: WorkItem) => {
        if (event.key === 'Enter' || event.key === ' ') descend(event, d);
      });

    // 44px touch targets (#29): the header icon buttons draw at iconSize (16-24px),
    // far below the 44px minimum, so they're hard to hit on a phone. On a coarse
    // pointer, prepend a transparent hit-rect of touchHitSize() to each icon group
    // (pointer-events bubble to the group's handlers) — bigger tap area, identical
    // look. The rect lives in the group's counter-zoomed local space, so it tracks.
    if (isCoarsePointer()) {
      const hit = touchHitSize(iconSize, true);
      nodeElements.selectAll('.node-edit-icon, .node-relationship-icon, .node-expand-icon, .node-descend-icon')
        .insert('rect', ':first-child')
        .attr('class', 'touch-hit-area')
        .attr('x', -hit / 2)
        .attr('y', -hit / 2)
        .attr('width', hit)
        .attr('height', hit)
        .attr('fill', 'transparent')
        .style('pointer-events', 'all');
    }

    // Child-graph count line (LOD-gated like the description text).
    sheetNodes.append('text')
      .attr('class', 'node-subgraph-count')
      .attr('x', 0)
      .attr('y', (d: WorkItem) => getNodeDimensions(d).height / 2 - 10)
      .attr('text-anchor', 'middle')
      .style('font-size', '14px')
      .style('font-weight', '600')
      .style('fill', '#a5b4fc')
      .style('pointer-events', 'none')
      .style('opacity', (currentTransform?.k || 1) >= LOD_THRESHOLDS.CLOSE ? 1 : 0)
      .text((d: WorkItem) => {
        const n = d.subgraph?.nodeCount ?? 0;
        const e = d.subgraph?.edgeCount ?? 0;
        return `▸ ${n} nodes · ${e} edges`;
      });

    nodeElements.each(function(d: WorkItem) { renderItemTitle(this, d, getNodeDimensions(d)); });

    // Description section - bigger and more readable
    nodeElements.append('text')
      .attr('class', 'node-description-text')
      .attr('x', 0)
      .attr('y', (d: WorkItem) => getNodeDimensions(d).descriptionY)
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'middle')
      .text((d: WorkItem) => getNodeDimensions(d).description)
      .style('opacity', (currentTransform?.k || 1) >= LOD_THRESHOLDS.CLOSE ? 1 : 0)
      .style('font-size', '14px')
      .style('font-family', GRAPH_FONT_FAMILY)
      .style('font-weight', '500')
      .style('fill', (d: WorkItem) => {
        const isCompleted = d.status === 'COMPLETED' || d.status === 'Completed' || d.status === 'Done' || d.status === 'DONE';
        return isCompleted ? '#6b7280' : '#d1d5db';
      })
      .style('pointer-events', 'none');

    nodeElements.each(function(d: WorkItem) {
      renderItemMetadata(this, d, getNodeDimensions(d));
    });

    // Create arrow symbols for middle of edges
    const arrowElements = g.append('g')
      .attr('class', 'arrows-group')
      .selectAll('.arrow')
      .data(visibleEdges)
      .enter()
      .append('path')
      .attr('class', 'arrow')
      .attr('data-edge-id', (d: WorkItemEdge) => d.id)
      .attr('d', 'M-16,-8 L0,0 L-16,8 L-8,0 Z')
      .attr('fill', (d: WorkItemEdge) => {
        // Use the relationship color for consistency with edge stroke
        const config = getRelationshipConfig(d.type as RelationshipType);
        return config.hexColor;
      })
      .attr('stroke', (d: WorkItemEdge) => {
        // Always use relationship color for consistency
        const config = getRelationshipConfig(d.type as RelationshipType);
        return config.hexColor;
      })
      .attr('stroke-width', 1)
      .attr('opacity', (d: WorkItemEdge) => edgeArrowOpacity(liveScale, (d as any)._pTotal || 1));

    // Create edge label groups with rounded rectangles and text (only for visible edges)
    // NOTE: this group is appended after the nodes group, so nodes-group is
    // raised afterwards — node cards and their controls must always stack
    // above edge labels, or labels steal clicks meant for node buttons.
    const edgeLabelGroups = g.append('g')
      .attr('class', 'edge-labels-group')
      .selectAll('.edge-label-group')
      .data(visibleEdges)
      .enter()
      .append('g')
      .attr('class', (d: WorkItemEdge) => editingEdgeIdRef.current === d.id ? 'edge-label-group edge-editing-label' : 'edge-label-group')
      .attr('data-edge-id', (d: WorkItemEdge) => d.id)
      // Every connection label is a button: it opens the connection editor
      // (or, for a summarized pair, the list of its relationships).
      .attr('role', 'button')
      .attr('tabindex', liveScale >= LABEL_MIN_ZOOM ? 0 : -1)
      .attr('aria-hidden', liveScale >= LABEL_MIN_ZOOM ? null : 'true')
      .attr('aria-label', (d: WorkItemEdge) => editEdgeLabel(d))
      .style('opacity', (d: any) => (liveScale >= LABEL_MIN_ZOOM ? 1 : 0))
      .style('pointer-events', (d: any) => (liveScale >= LABEL_MIN_ZOOM ? 1 : 0) > 0 ? 'all' : 'none')
      .style('cursor', 'pointer')
      .on('click', (event: MouseEvent, edge: WorkItemEdge) => {
        if (!openPriorityPair(event, edge)) openEdgeEditor(event, edge);
      })
      .on('keydown.priority', (event: KeyboardEvent, edge: WorkItemEdge) => {
        if (event.key === 'Enter' || event.key === ' ') {
          if (!openPriorityPair(event, edge)) openEdgeEditor(event, edge);
        }
      });
    edgeLabelGroups.append('title').attr('class', 'edge-priority-description');

    // Nodes always stack ABOVE edge labels/arrows — labels were stealing
    // clicks from node controls (the + icon) when they drifted over a card.
    g.select('.nodes-group').raise();

    // Add text labels first to measure their size
    edgeLabelGroups
      .append('text')
      .attr('class', 'edge-label')
      .attr('x', (d: any) => -d._labelDims.width / 2 + 30)
      .attr('text-anchor', 'start')
      .attr('dominant-baseline', 'middle')
      .style('font-size', `${EDGE_LABEL_SIZE}px`)
      .style('font-family', GRAPH_FONT_FAMILY)
      .style('font-weight', '600')
      .style('fill', '#ffffff')
      .style('pointer-events', 'none')
      .text((d: WorkItemEdge) => {
        const config = getRelationshipConfig(d.type as RelationshipType);
        return config.label;
      })
      .style('opacity', 1);

    // Add icons positioned to the left of text
    edgeLabelGroups
      .append('foreignObject')
      .style('opacity', 1)
      .attr('class', 'edge-label-icon')
      .attr('width', 14)
      .attr('height', 14)
      .attr('x', (d: any) => -d._labelDims.width / 2 + 8)
      .attr('y', -7)
      .style('pointer-events', 'none')
      .each(function(d: WorkItemEdge) {
        // Get the exact same centralized React component as the dropdown
        const { IconComponent } = getRelationshipIconForD3(d.type as RelationshipType);
        
        d3.select(this)
          .style('width', '14px')
          .style('height', '14px')
          .style('display', 'flex')
          .style('align-items', 'center')
          .style('justify-content', 'center')
          .html(`<div id="edge-icon-${d.id}" style="width: 100%; height: 100%; display: flex; align-items: center; justify-content: center;"></div>`);

        // Render into this label's own container, not the first element with
        // its id: during a rebuild an outgoing label can still hold that id,
        // and the new label would then show no icon.
        const container = (this as Element).firstElementChild;
        if (container) {
          const root = ReactDOM.createRoot(container);
          root.render(React.createElement(IconComponent, { 
            className: "h-3 w-3 text-white"
          }));
        }
      });

    // Add rounded rectangle backgrounds after measuring content
    edgeLabelGroups
      .insert('rect', ':first-child') // Insert before other elements
      .attr('class', 'edge-label-bg')
      .attr('width', (d: any) => d._labelDims.width)
      .attr('height', (d: any) => d._labelDims.height)
      .attr('x', (d: any) => -d._labelDims.width / 2)
      .attr('y', (d: any) => -d._labelDims.height / 2)
      .attr('rx', 8)
      .attr('ry', 8)
      .style('fill', (d: WorkItemEdge) => {
        const config = getRelationshipConfig(d.type as RelationshipType);
        return '#29332f';
      })
      .style('opacity', 1)
      .style('stroke', (d: WorkItemEdge) => {
        const config = getRelationshipConfig(d.type as RelationshipType);
        return config.hexColor;
      })
      .style('stroke-width', 1.5)
      .style('pointer-events', 'all')
      .style('cursor', 'pointer')
      .on('mouseover', function() {
        d3.select(this)
          .style('opacity', 1)
          .style('stroke', '#ffffff')
          .style('stroke-width', 2);
      })
      .on('mouseout', function() {
        d3.select(this)
          .style('opacity', 0.9)
          .style('stroke', '#1f2937')
          .style('stroke-width', 1);
      });

    // Size and position elements after text is rendered
    setTimeout(() => {
      if (simulationRef.current !== simulation) return;
      edgeLabelGroups.each(function(d: WorkItemEdge) {
        const group = d3.select(this);
        const textElement = group.select('.edge-label').node() as SVGTextElement;
        
        if (textElement) {
          const bbox = textElement.getBBox();
          if (!(bbox.width > 0 && bbox.height > 0)) return;
          const iconWidth = 14;
          const spacing = 8;
          const paddingLeft = 8;
          const { width: totalWidth, height: totalHeight } = edgeLabelDimensions(bbox.width, bbox.height);
          (d as any)._labelDims = { width: totalWidth, height: totalHeight };
          (d as any)._labelIconCenter = { x: -totalWidth / 2 + paddingLeft + 7, y: 0 };
          
          // Update rectangle size and center it
          group.select('.edge-label-bg')
            .attr('width', totalWidth)
            .attr('height', totalHeight)
            .attr('x', -totalWidth / 2)
            .attr('y', -totalHeight / 2);
          
          // Position icon on the left side with proper padding
          group.select('.edge-label-icon')
            .attr('x', -totalWidth / 2 + paddingLeft)
            .attr('y', -totalHeight / 2 + (totalHeight - 14) / 2);
          
          // Position text next to icon (left-aligned, not centered)
          group.select('.edge-label')
            .attr('x', -totalWidth / 2 + paddingLeft + iconWidth + spacing)
            .attr('y', 0)
            .attr('text-anchor', 'start')
            .attr('dominant-baseline', 'middle');
        }
      });
      updateEdgePositions(true);
    }, 150);

    // Node click handling with edge creation
    nodeElements
    .on('click', (event: MouseEvent, d: any) => {
      // Shift+Click for edge creation
      if (event.shiftKey && canEditCurrentGraphRef.current) {
        event.stopPropagation();
        event.preventDefault();
        
        if (!mousedownNodeRef.current) {
          // First click - select source node
          mousedownNodeRef.current = d;
          
          // Visual feedback - highlight source node
          d3.select(event.currentTarget as SVGElement)
            .select('rect')
            .style('stroke', '#10b981')
            .style('stroke-width', 3);
        } else if (mousedownNodeRef.current.id !== d.id) {
          // Second click - create edge with professional animation
          const sourceNode = mousedownNodeRef.current;
          const targetNode = d;
          
          // Remove source node highlight
          nodeElements.selectAll('rect')
            .style('stroke', null)
            .style('stroke-width', null);

          // Dotted preview while the connection saves; the write starts now (a
          // long animation before it let a reload or navigation lose the link).
          const tempEdge = svg.select('.edges-group')
            .append('line')
            .attr('id', `temp-edge-${sourceNode.id}-${targetNode.id}`)
            .attr('class', 'temp-edge')
            .attr('x1', sourceNode.x)
            .attr('y1', sourceNode.y)
            .attr('x2', targetNode.x)
            .attr('y2', targetNode.y)
            .style('stroke', '#10b981')
            .style('stroke-width', 2)
            .style('stroke-dasharray', '8,4')
            .style('opacity', 0);
          tempEdge.transition().duration(250).style('opacity', 1);
          void connectItemsRef.current(sourceNode.id, targetNode.id).finally(() => {
            setTimeout(() => tempEdge.remove(), 200);
          });

          mousedownNodeRef.current = null;
        }
        return;
      }
      
      // A plain click after a single Shift-click cancels that pending connection.
      if (mousedownNodeRef.current) {
        mousedownNodeRef.current = null;
        nodeElements.selectAll('rect').style('stroke', null).style('stroke-width', null);
      }

      // Some touch browsers deliver a compatibility click after D3 consumes
      // touchstart. Keep that path identical to a direct touchend tap.
      const pointer = event as MouseEvent & { pointerType?: string; sourceCapabilities?: { firesTouchEvents?: boolean } };
      if ((pointer.pointerType === 'touch' || pointer.sourceCapabilities?.firesTouchEvents) && !isConnectingRef.current && !mousedownNodeRef.current) {
        event.stopPropagation();
        selectNodeFromTapRef.current(d);
        return;
      }
      // Regular mouse selection.
      setTimeout(() => {
        if (!mousedownNodeRef.current) {
          handleNodeClick(event, d);
        }
      }, 10);
    })
    .on('contextmenu', (event: MouseEvent, d: any) => {
      event.preventDefault();
      event.stopPropagation();

      // Show context menu for advanced actions
      const containerRect = containerRef.current?.getBoundingClientRect();
      if (containerRect) {
        const menuWidth = 320;
        const menuHeight = 500;
        const padding = 10;

        let x = event.clientX - containerRect.left;
        let y = event.clientY - containerRect.top;

        if (x + menuWidth > window.innerWidth - padding) {
          x = window.innerWidth - menuWidth - padding;
        }
        if (y + menuHeight > window.innerHeight - padding) {
          y = window.innerHeight - menuHeight - padding;
        }
        if (x < padding) {
          x = padding;
        }
        if (y < padding) {
          y = padding;
        }

        setNodeMenu({
          node: d,
          position: {
            x,
            y
          },
          visible: true
        });

        // Select the node and apply glow effect
        setSelectedNode(d);
        lastSelectedNodeRef.current = d;
        applyNodeGlowImmediately(d);
      }
    })
    // Touch handlers listen in the capture phase: where cards can be dragged
    // (tablets), d3-drag stops the event in the bubble phase, which left iPad
    // with no long-press menu and no deterministic tap (#262).
    .on('touchstart', function(event: TouchEvent, d: any) {
      // Track touch for long-press detection
      const element = d3.select(this);
      const touch = event.touches[0];

      const touchData = {
        startTime: Date.now(),
        startX: touch.clientX,
        startY: touch.clientY,
        timeout: null as any,
        // A second finger means a pinch, not a long-press (#262).
        moved: event.touches.length > 1 || activeTouchesRef.current > 1,
        multiTouchAtStart: multiTouchCountRef.current,
        longPressed: false
      };

      // Store touch data on the element
      (element.node() as any).__touchData = touchData;

      // Add visual feedback for long-press
      const feedbackCircle = element.append('circle')
        .attr('class', 'long-press-feedback')
        .attr('cx', 0)
        .attr('cy', 0)
        .attr('r', 0)
        .attr('fill', 'none')
        .attr('stroke', '#3b82f6')
        .attr('stroke-width', 2)
        .attr('opacity', 0.6);

      // Animate growing circle for visual feedback
      feedbackCircle
        .transition()
        .duration(500)
        .attr('r', 30)
        .attr('opacity', 0);

      // Set timeout for long-press
      touchData.timeout = setTimeout(() => {
        // A second finger landed (anywhere) while this one was held: a pinch.
        if (activeTouchesRef.current > 1 || multiTouchCountRef.current !== touchData.multiTouchAtStart) touchData.moved = true;
        if (!touchData.moved) {
          // Long press detected - show context menu
          touchData.longPressed = true;
          event.preventDefault();
          const containerRect = containerRef.current?.getBoundingClientRect();
          if (containerRect) {
            setNodeMenu({
              node: d,
              position: {
                x: touch.clientX - containerRect.left,
                y: touch.clientY - containerRect.top
              },
              visible: true
            });

            // Select the node and apply glow effect
            setSelectedNode(d);
            lastSelectedNodeRef.current = d;
            applyNodeGlowImmediately(d);

            // Haptic feedback (if supported)
            if (navigator.vibrate) {
              navigator.vibrate(50);
            }
          }
        }
        feedbackCircle.remove();
      }, 500);
    }, { capture: true })
    .on('touchmove', function(event: TouchEvent) {
      // Track movement to cancel long-press if user is dragging
      const element = d3.select(this);
      const touchData = (element.node() as any).__touchData;

      if (touchData && event.touches.length > 1) {
        touchData.moved = true;
        if (touchData.timeout) clearTimeout(touchData.timeout);
        element.select('.long-press-feedback').remove();
      } else if (touchData) {
        const touch = event.touches[0];
        const deltaX = touch.clientX - touchData.startX;
        const deltaY = touch.clientY - touchData.startY;
        const distance = Math.sqrt(deltaX * deltaX + deltaY * deltaY);

        // If moved more than 10px, cancel long-press
        if (distance > 10) {
          touchData.moved = true;
          if (touchData.timeout) {
            clearTimeout(touchData.timeout);
          }
          // Remove visual feedback
          element.select('.long-press-feedback').remove();
        }
      }
    }, { capture: true })
    .on('touchend', function(event: TouchEvent, d: any) {
      // Clean up long-press detection
      const element = d3.select(this);
      const touchData = (element.node() as any).__touchData;

      if (touchData) {
        if (touchData.timeout) {
          clearTimeout(touchData.timeout);
        }
        // Lifting the finger after a long-press must not also "click" the menu
        // item that opened under it (#262).
        if (touchData.longPressed) event.preventDefault();
        // TAP-TO-OPEN (#29): a quick touch that didn't move = a tap → select/open
        // the node, deterministically. preventDefault suppresses the flaky
        // synthetic mouse-click so the tap doesn't double-fire (open then toggle
        // shut). Long-press (handled by the touchstart timeout) and drag/pan
        // (moved past the slop) are excluded by isTap.
        const duration = Date.now() - touchData.startTime;
        if (isTap(duration, touchData.moved ? 999 : 0)) {
          event.preventDefault();
          const control = (event.target as Element).closest('.node-edit-icon, .node-relationship-icon, .node-expand-icon, .node-descend-icon');
          if (control) {
            // Dispatch the icon's own action once; the suppressed synthetic
            // mouse event must not turn a grow/expand tap into body editing.
            control.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: event.changedTouches[0]?.clientX, clientY: event.changedTouches[0]?.clientY }));
          } else if (isConnectingRef.current) {
            handleNodeClick(event as unknown as MouseEvent, d);
          } else {
            selectNodeFromTapRef.current(d);
          }
        }
        delete (element.node() as any).__touchData;
      }

      // Remove visual feedback
      element.select('.long-press-feedback').remove();
    }, { capture: true })
    .on('touchcancel', function() {
      // Clean up on touch cancel
      const element = d3.select(this);
      const touchData = (element.node() as any).__touchData;

      if (touchData && touchData.timeout) {
        clearTimeout(touchData.timeout);
        delete (element.node() as any).__touchData;
      }

      // Remove visual feedback
      element.select('.long-press-feedback').remove();
    }, { capture: true });

    let nodePresentationScales = new WeakMap<WorkItem, number>();
    const compactFocusOrigins = new WeakMap<SVGGElement, string>();
    const updateNodePresentationFor = (element: SVGGElement, d: WorkItem) => {
      const presentedScale = itemPresentationScaleRef.current;
      if (nodePresentationScales.get(d) === presentedScale) return;
      nodePresentationScales.set(d, presentedScale);
        const node = d3.select(element), layout = getNodeDimensions(d);
        // Changing detail hides one keyboard control and reveals another: the
        // header icons exist only on full cards, the card itself is the control
        // when compact. Move focus with it so it never falls back to <body>.
        // Only keyboard focus moves: a mouse user who clicked a card is not
        // handed a highlighted header icon. The compact card remembers which
        // icon it stood in for, so zooming back returns to that icon.
        const active = document.activeElement;
        const keyboardFocus = active instanceof Element && element.contains(active) && active.matches(':focus-visible');
        const focusedHeaderControl = keyboardFocus && active !== element
          ? active.closest<SVGGElement>('.node-edit-icon, .node-relationship-icon, .node-expand-icon, .node-descend-icon')
          : null;
        const focusedCard = keyboardFocus && active === element;
        node.attr('data-detail', layout.compact ? 'compact' : 'full').attr('role', layout.compact ? 'button' : 'group').attr('tabindex', layout.compact ? 0 : null).attr('aria-label', `${d.title}, ${getTypeConfig(d.type as WorkItemType).label}`);
        node.on('keydown.compact', (event: KeyboardEvent) => {
          if (layout.compact && event.target === element && (event.key === 'Enter' || event.key === ' ')) openQuickEdit(event, d);
        });
        node.select('.node-bg').attr('x', -layout.width / 2).attr('y', -layout.height / 2).attr('width', layout.width).attr('height', layout.height);
        node.select('.node-title-bar').attr('x', -layout.width / 2 + 2).attr('y', -layout.height / 2 + 2).attr('width', layout.width - 4);
        node.select('.node-type-text').attr('y', -layout.height / 2 + ITEM_HEADER_HEIGHT / 2 + 2);
        for (const [selector, x, y] of [
          ['.node-edit-icon', -layout.width / 2 + iconSize / 2 + 12, -layout.height / 2 + ITEM_HEADER_HEIGHT / 2 + 2],
          ['.node-relationship-icon', layout.width / 2 - iconSize / 2 - 12, -layout.height / 2 + ITEM_HEADER_HEIGHT / 2 + 2],
          ['.node-expand-icon', layout.width / 2 - iconSize / 2 - 12 - iconSize - 8, -layout.height / 2 + ITEM_HEADER_HEIGHT / 2 + 2],
          ['.node-descend-icon', layout.width / 2 - iconSize / 2 - 8, layout.height / 2 - iconSize / 2 - 6],
        ] as const) node.select(selector).attr('transform', `translate(${x},${y})`);
        node.select('.node-description-text').attr('y', layout.descriptionY).text(layout.description);
        node.select('.node-subgraph-count').attr('y', layout.height / 2 - 10);
        renderItemTitle(element, d, layout);
        renderItemMetadata(element, d, layout);
        node.selectAll('.node-title-bar, .node-type-text, .node-edit-icon, .node-expand-icon, .node-descend-icon, .node-description-text, .node-meta, .node-subgraph-count, .node-subgraph-stack')
          .style('display', () => layout.compact ? 'none' : null);
        node.select('.node-relationship-icon').style('display', () => layout.compact || !canEditCurrentGraphRef.current ? 'none' : null);
        if (layout.compact && focusedHeaderControl) {
          compactFocusOrigins.set(element, focusedHeaderControl.getAttribute('class') ?? 'node-edit-icon');
          element.focus({ preventScroll: true });
        } else if (!layout.compact && focusedCard) {
          const origin = compactFocusOrigins.get(element) ?? 'node-edit-icon';
          compactFocusOrigins.delete(element);
          (element.querySelector<SVGGElement>(`.${origin}`) ?? element.querySelector<SVGGElement>('.node-edit-icon'))?.focus({ preventScroll: true });
        }
    };
    const updateNodePresentation = () => {
      g.attr('data-presentation-scale', itemPresentationScaleRef.current);
      nodeElements.each(function(d: WorkItem) {
        if (!cullActive || !(d as any)._culled) updateNodePresentationFor(this, d);
      });
    };

    let labelAvoidCounter = 0;
    let nodeLabelObstacles: ObstacleBox[] = [];
    const labelRects = new Map<string, ObstacleBox>();
    let routeSegments: EdgeRouteGeometry['segments'][number][] = [];
    let routeObstacles: ObstacleBox[] = [];
    let labelViewport: ObstacleBox | undefined;
    let uiLabelObstacles: ObstacleBox[] = [];
    const applyLabel = (element: SVGGElement, d: any, placement: EdgeRouteLabel | null, chip = false) => {
      d._routeLabel = placement;
      const label = d3.select(element);
      label.style('display', () => placement ? edgeDisplay(d) : 'none');
      if (!placement) {
        labelRects.delete(d.id);
        return;
      }
      d.labelT = placement.t;
      label.attr('transform', `translate(${placement.x},${placement.y}) rotate(${placement.rotation}) scale(${d._labelScale || 1})`);
      const dimensions = chip ? PHONE_RELATIONSHIP_CHIP : d._labelDims;
      const center = chip ? { x: 0, y: 0 } : d._labelIconCenter;
      if (chip || element.hasAttribute('data-edge-label-chip')) {
        label.attr('data-edge-label-chip', chip ? 'true' : null);
        label.select('.edge-label').style('display', () => chip ? 'none' : null);
        label.select('.edge-label-bg')
          .attr('width', dimensions.width).attr('height', dimensions.height)
          .attr('x', -dimensions.width / 2).attr('y', -dimensions.height / 2);
        label.select('.edge-label-icon').attr('x', center.x - 7);
      }
      label.select('.edge-label-icon').attr('transform', placement.iconRotation
        ? `rotate(${placement.iconRotation}, ${center.x}, ${center.y})` : null);
      // The turned label itself (edgeRouteLabel tests turned boxes exactly).
      labelRects.set(d.id, {
        x: placement.x, y: placement.y,
        width: dimensions.width * (d._labelScale || 1),
        height: dimensions.height * (d._labelScale || 1),
        rotation: placement.rotation,
      });
    };
    let displayedPriority: typeof priorityProjection | null = null;
    const updateEdgePositions = (forceAvoid = false) => {
      if (itemPresentation.isOverview()) return;
      if (dotModeRef.current && !forceAvoid) return;
      const priority = relationshipPriorityRef.current;
      if (displayedPriority !== priority) {
        displayedPriority = priority;
        const parallels = assignParallelEdgeIndices(validatedEdges.filter(edge => priority.representedIds.has(edge.id)) as any[]);
        for (const edge of validatedEdges as any[]) {
          edge._priorityVisible = priority.representedIds.has(edge.id);
          const parallel = parallels.get(edge.id);
          edge._pIndex = parallel?.index ?? 0;
          edge._pTotal = parallel?.total ?? 1;
        }
        linkElements.attr('data-priority-visible', (edge: any) => String(edge._priorityVisible));
        edgeLabelGroups.each(function(edge: any) {
          const pair = priority.byEdge.get(edge.id);
          const more = pair && pair.primary.id === edge.id ? pair.summarized.length : 0;
          const text = `${getRelationshipConfig(edge.type as RelationshipType).label}${more ? ` +${more}` : ''}`;
          const group = d3.select(this);
          if (edge._priorityText !== text) {
            edge._priorityText = text;
            edge._labelDims = edgeLabelDimensions(measureGraphText(text, EDGE_LABEL_SIZE));
            edge._labelIconCenter = { x: -edge._labelDims.width / 2 + 15, y: 0 };
            group.select('.edge-label').text(text).attr('x', -edge._labelDims.width / 2 + 30);
            group.select('.edge-label-bg').attr('width', edge._labelDims.width).attr('height', edge._labelDims.height).attr('x', -edge._labelDims.width / 2).attr('y', -edge._labelDims.height / 2);
            group.select('.edge-label-icon').attr('x', -edge._labelDims.width / 2 + 8);
          }
          group.attr('aria-label', more ? `Browse ${pair!.original.length} relationships for this connection` : editEdgeLabel(edge))
            .attr('data-pair-browser', more ? 'true' : null);
          group.select('.edge-priority-description').text(pair
            ? `${edge.type}. ${pair.fallback ? 'Highest available types retained for this pair.' : `Priority: ${priority.level}.`} ${pair.original.length} original relationships; ${pair.summarized.length} summarized.${more ? ' Open to inspect every original.' : ''}`
            : edge.type);
        });
      }
      const liveK = svg.node() ? d3.zoomTransform(svg.node() as Element).k : 1;
      const routedLinks = linkElements.filter((d: any) => edgeNeedsPaintGeometry(d, cullActive));
      routedLinks.each(function(d: any) {
        const ep = edgeBorderEndpoints(
          { x: d.source.x || 0, y: d.source.y || 0 }, getNodeDimensions(d.source),
          { x: d.target.x || 0, y: d.target.y || 0 }, getNodeDimensions(d.target)
        );
        const offset = perpendicularOffset(d._pIndex || 0, d._pTotal || 1, liveK);
        d._route = createParallelEdgeRoute(
          { id: d.source.id, x: ep.x1, y: ep.y1 },
          { id: d.target.id, x: ep.x2, y: ep.y2 }, offset
        );
      });
      routedLinks.attr('d', (d: any) => d._route?.path ?? null);
      clickableEdges.filter((d: any) => edgeNeedsPaintGeometry(d, cullActive)).attr('d', (d: any) => d._route?.path ?? null);
      applyEdgeDisplays();
      if (simplifiedRef.current && !forceAvoid) return;
      arrowElements.filter((d: any) => edgeNeedsPaintGeometry(d, cullActive)).attr('transform', (d: any) => {
        const route = d._route as EdgeRouteGeometry | null;
        if (!route) return null;
        const target = route.target;
        const size = arrowVisibility(liveK, d._pTotal || 1).scale;
        return `translate(${target.x},${target.y}) rotate(${target.angle}) scale(${size})`;
      });
      labelAvoidCounter++;
      const runAvoidance = forceAvoid || (simulation.alpha() < 0.1 && labelAvoidCounter % 15 === 0);
      if (!runAvoidance) {
        if (simulation.alpha() > 0.0015) { edgeLabelGroups.style('display', 'none'); setItemLabelCount(0); }
        return;
      }
      const camera = d3.zoomTransform(svg.node()!);
      const viewportRect = svg.node()!.getBoundingClientRect();
      labelViewport = { x: (viewportRect.width / 2 - camera.x) / liveK, y: (viewportRect.height / 2 - camera.y) / liveK, width: viewportRect.width / liveK, height: viewportRect.height / liveK };
      uiLabelObstacles = Array.from(document.querySelectorAll<HTMLElement>('[data-graph-fit-obstacle="true"], [data-lod-controls="true"]')).flatMap(element => {
        if (getComputedStyle(element).display === 'none' || !element.getClientRects().length) return [];
        const rect = element.getBoundingClientRect();
        if (!rect.width || !rect.height) return [];
        return [{ x: (rect.x + rect.width / 2 - viewportRect.x - camera.x) / liveK, y: (rect.y + rect.height / 2 - viewportRect.y - camera.y) / liveK, width: rect.width / liveK, height: rect.height / liveK }];
      });
      const intersectsViewport = (box: ObstacleBox) => Math.abs(box.x - labelViewport!.x) <= (box.width + labelViewport!.width) / 2 + 8 && Math.abs(box.y - labelViewport!.y) <= (box.height + labelViewport!.height) / 2 + 8;
      const paintedNodes = (simulation.nodes() as any[])
        .filter(n => !cullActive || !n._culled);
      nodeLabelObstacles = paintedNodes
        .map(n => ({ x: n.x || 0, y: n.y || 0, ...getNodeDimensions(n) }))
        .filter(intersectsViewport);
      const drawnEdges = visibleEdges.filter((edge: any) => edgeDisplay(edge) !== 'none');
      routeSegments = drawnEdges.flatMap((edge: any) => edge._route?.segments ?? []).filter(segment => edgeSegmentHitsBox(segment, labelViewport!, 8));
      routeObstacles = drawnEdges.map((edge: any) => edgeRouteArrowBounds(edge._route, arrowVisibility(liveK, edge._pTotal || 1).scale)).filter(intersectsViewport);
      const chips = compactRelationshipLabel(container.clientWidth, isCoarsePointer(), liveK);
      const paintedLabelGroups = edgeLabelGroups.filter((d: any) => edgeNeedsPaintGeometry(d, cullActive));
      const candidates = paintedLabelGroups.data().map((d: any) => {
        d._labelScale = Math.max(1, 1 / liveK);
        const dimensions = chips ? PHONE_RELATIONSHIP_CHIP : d._labelDims;
        return {
          id: d.id, route: d._route, eligible: liveK >= LABEL_MIN_ZOOM && edgeDisplay(d) !== 'none', priority: relationshipPriorityTier(d.type),
          dims: { width: dimensions.width * d._labelScale, height: dimensions.height * d._labelScale },
          t: d.labelT ?? 0.5, offset: (d._routeLabel?.offset < 0 ? -1 : 1) * (26 * d._labelScale + 3), dragged: !!d.labelTUser,
        };
      });
      const candidateIds = new Set(candidates.map(candidate => candidate.id));
      for (const id of labelRects.keys()) if (!candidateIds.has(id)) labelRects.delete(id);
      const placeOptions = { viewport: labelViewport, obstacles: nodeLabelObstacles.concat(uiLabelObstacles.filter(intersectsViewport), routeObstacles), segments: routeSegments };
      const result = placeItemLabelsWithRetry(candidates, placeOptions);
      paintedLabelGroups.each(function(d: any) {
        const placement = result.placements.get(d.id) ?? null;
        d._labelBlocked = !placement;
        applyLabel(this, d, placement, chips);
      });
      g.attr('data-label-attempts', result.attempts);
      g.attr('data-label-checks', result.checks);
      g.attr('data-label-candidates', candidates.length);
      g.attr('data-label-node-obstacles', nodeLabelObstacles.length);
      g.attr('data-label-node-dimensions', paintedNodes.length);
      setItemLabelCount(result.placements.size);
    };

    // d3.pointer reads clientX, which a touch drag's TouchEvent lacks (a tap on
    // a label threw on tablets); d3.pointers reads the finger instead.
    const labelPointer = (event: any) => d3.pointers(event, g.node() as any)[0] ?? null;
    edgeLabelGroups
      .style('cursor', 'grab')
      .call(d3.drag<any, any>()
        .filter((event: any) => !interactionLockedRef.current && !event.ctrlKey && !event.button)
        .on('start', (event, d: any) => {
          event.sourceEvent?.stopPropagation();
          const pointer = labelPointer(event);
          d._labelGrab = d._routeLabel && pointer
            ? { x: pointer[0] - d._routeLabel.x, y: pointer[1] - d._routeLabel.y }
            : { x: 0, y: 0 };
        })
        .on('drag', function(event, d: any) {
          const pointer = labelPointer(event);
          if (!d._route || !d._labelGrab || !pointer) return;
          const [x, y] = pointer;
          const t = projectEdgeRoutePointer(d._route, {
            x: x - d._labelGrab.x, y: y - d._labelGrab.y
          }, d.labelT, { offset: d._routeLabel?.offset ?? 25 });
          const chip = this.hasAttribute('data-edge-label-chip');
          const dimensions = chip ? PHONE_RELATIONSHIP_CHIP : d._labelDims;
          const placement = edgeRouteLabel(d._route, {
            dims: { width: dimensions.width * d._labelScale, height: dimensions.height * d._labelScale }, t,
            offset: d._routeLabel?.offset ?? 25, segments: routeSegments,
            viewport: labelViewport,
            obstacles: nodeLabelObstacles.concat(uiLabelObstacles, routeObstacles, [...labelRects].filter(([id]) => id !== d.id).map(([, box]) => box))
          });
          if (placement) {
            d.labelTUser = true;
            d._labelBlocked = false;
            applyLabel(this, d, placement, chip);
          }
        })
        .on('end', (_event, d: any) => { delete d._labelGrab; }));

    // Simulation tick. Order matters: nodes move first, then every line,
    // arrow and label re-anchors to the nodes' new positions — edges can
    // never lag a frame behind. Every tick is measured (PerfMeter → debug
    // console + window.__graphPerf) so dynamics work stays evidence-based.
    const perfMeter = new PerfMeter(240);
    const driftMeter = new DriftMeter();
    let lastPerfReport = -Infinity;
    const measuredGraphId = currentGraphIdRef.current;
    const publishPerf = (now: number, settled = false) => {
      if (simulationRef.current !== simulation || currentGraphIdRef.current !== measuredGraphId) return;
      const summary = perfMeter.summary();
      if (summary.samples === 0) return;
      lastPerfReport = now;
      // Drift = node movement, the actual "slip and drift" signal that
      // frame stats can't show. rmsFromSavedPx near 0 means the layout
      // matches what's saved (snapshot fidelity).
      const spatial = driftMeter.sample(simulation.nodes() as any[]);
      const stats = {
        ...summary,
        graphId: measuredGraphId,
        settled,
        alpha: Math.round(simulation.alpha() * 1000) / 1000,
        nodes: nodes.length,
        edges: validatedEdges.length,
        quality: qualityProfileRef.current.tier,
        spatial
      };
      (window as any).__graphPerf = stats;
      if ((window as any).debugLog) {
        const level = stats.avgTickMs > 8 || stats.fps < 30 ? '⚠️' : '✅';
        (window as any).debugLog('Perf', `${level} fps=${stats.fps} tick avg=${stats.avgTickMs}ms p95=${stats.p95TickMs}ms dropped=${stats.droppedFrames} alpha=${stats.alpha}`, stats);
        const driftLevel = spatial.rmsFromSavedPx > 25 ? '⚠️' : '✅';
        (window as any).debugLog('Drift', `${driftLevel} moving=${spatial.movingNodes} maxStep=${spatial.maxStepPx}px meanStep=${spatial.meanStepPx}px rmsFromSaved=${spatial.rmsFromSavedPx}px`, spatial);
      }
    };

    // Viewport culling (large graphs only). At 1000 nodes the dominant frame
    // cost is the browser repainting every on-screen SVG element each time a
    // position changes; off-screen elements cost just as much to paint. We hide
    // node groups (and edges with both ends hidden) outside the viewport so they
    // are neither painted nor laid out. Geometry-only, generous margin, recomputed
    // on a throttle during simulation ticks AND on every pan/zoom (the sim is a
    // one-shot, so when it has stopped the zoom handler is the only thing that can
    // reveal nodes panned back into view).
    const cullEnabled = nodes.length > 200;
    const CULL_MARGIN_PX = 300;
    // Culling only pays off when enough of the graph is actually off-screen, i.e.
    // when zoomed IN. At the whole-graph "fit" view every node is visible, so a
    // cull pass would be pure overhead (it even slowed zoom). Below this scale we
    // skip culling and, if we had culled, reveal everything once.
    const CULL_MIN_SCALE = 0.5;
    let cullCounter = 0;
    let cullActive = false;
    const edgeDisplay = (d: any) => {
      if (!edgeNeedsPaintGeometry(d, cullActive) || !d._route) return 'none';
      if (localItemBoardRef.current) {
        const camera = d3.zoomTransform(svg.node()!);
        const visible = (node: any) => node.x * camera.k + camera.x >= 0 && node.x * camera.k + camera.x <= width && node.y * camera.k + camera.y >= 0 && node.y * camera.k + camera.y <= height;
        if (!visible(d.source) || !visible(d.target)) return 'none';
      }
      return null;
    };
    let edgeDisplayPasses = 0;
    const applyEdgeDisplays = () => {
      g.attr('data-edge-display-passes', ++edgeDisplayPasses);
      linkElements.style('display', edgeDisplay);
      clickableEdges.style('display', edgeDisplay);
      arrowElements.style('display', edgeDisplay);
      // A culled label can retain its last route placement for the next
      // avoidance pass, but labelRects is the authority that the placement is
      // current. Never briefly reveal a discarded hit target during live pan.
      edgeLabelGroups.style('display', (d: any) =>
        edgeLabelHasCurrentPlacement(d._routeLabel, labelRects.has(d.id)) ? edgeDisplay(d) : 'none');
    };
    const clearCull = (updateEdges = true) => {
      nodeElements.style('display', null);
      cullActive = false;
      if (updateEdges) applyEdgeDisplays();
    };
    const applyViewportCull = (updateEdges = true) => {
      if (itemPresentation.isOverview()) return;
      const svgEl = svg.node();
      if (!svgEl) return;
      const t = d3.zoomTransform(svgEl);
      if (t.k < CULL_MIN_SCALE) {
        if (cullActive) clearCull(updateEdges);
        return;
      }
      cullActive = true;
      const minGX = (-CULL_MARGIN_PX - t.x) / t.k;
      const maxGX = (width + CULL_MARGIN_PX - t.x) / t.k;
      const minGY = (-CULL_MARGIN_PX - t.y) / t.k;
      const maxGY = (height + CULL_MARGIN_PX - t.y) / t.k;
      nodeElements.style('display', function(d: any) {
        const x = d.x ?? 0;
        const y = d.y ?? 0;
        const visible = x >= minGX && x <= maxGX && y >= minGY && y <= maxGY;
        d._culled = !visible;
        if (visible) updateNodePresentationFor(this, d);
        return visible ? null : 'none';
      });
      if (updateEdges) applyEdgeDisplays();
    };

    simulation.on('tick', () => {
      if (simulationRef.current !== simulation) return;
      const tickStart = performance.now();
      cullCounter++;
      // A normal item tick immediately reconciles edge displays while routing.
      // Dot mode skips that routing pass, so it must retain the cull-owned
      // display update (and its hit-target visibility).
      if (cullEnabled && cullCounter % 5 === 0) applyViewportCull(dotModeRef.current);

      // 1) Nodes first
      nodeElements
        .attr('transform', (d: any) => `translate(${d.x || 0},${d.y || 0})`);

      // Restore text visibility OUTSIDE the hot path: reading style() forces
      // a style recalc per text element; doing it every tick for every node
      // was the page's main frame killer (measured via PerfMeter). Once per
      // ~30 ticks is imperceptible and keeps the workaround's behavior.
      if (labelAvoidCounter % 30 === 0) {
        g.selectAll('.node-type-text, .node-title-text, .node-description-text' as any)
          .style('visibility', 'visible')
          .style('opacity', function(this: any) {
            const currentOpacity = parseFloat(d3.select(this).style('opacity')) || 0;
            if (currentOpacity === 0) {
              const svgElement = svg.node();
              if (svgElement) {
                const currentTransform = d3.zoomTransform(svgElement);
                const scale = currentTransform.k;
                const classList = d3.select(this as any).attr('class');
                if (classList?.includes('node-type-text')) return getSmoothedOpacity(scale, LOD_THRESHOLDS.FAR);
                if (classList?.includes('node-title-text')) return scale >= 0.3 ? 1 : 0;
                if (classList?.includes('node-description-text')) return getSmoothedOpacity(scale, LOD_THRESHOLDS.CLOSE);
              }
            }
            return currentOpacity;
          });
      }

      // Update mini-map with current node positions (live simulation objects —
      // the React-state nodes are different objects since the identity merge).
      // Throttled: rebuilding a full positions dict for every node on every tick
      // was pure overhead at scale; the minimap doesn't need 60 Hz updates.
      if (cullCounter % 8 === 0 && (window as any).updateMiniMapPositions) {
        const simNodesForMap = simulation.nodes() as any[];
        if (simNodesForMap.length > 0) {
          const positions: {[key: string]: {x: number, y: number}} = {};
          const types: {[key: string]: string} = {};
          simNodesForMap.forEach((node: any) => {
            if (node.x !== undefined && node.y !== undefined) {
              positions[node.id] = { x: node.x, y: node.y };
              types[node.id] = node.type;
            }
          });
          (window as any).updateMiniMapPositions(positions);
          (window as any).updateMiniMapTypes?.(types);
        }
      }
        
      // 2) Then every edge, arrow and label re-anchors to the new positions
      updateEdgePositions();

      // 3) Measure. The debug console is the source of truth for dynamics.
      const now = performance.now();
      perfMeter.tick(now - tickStart);
      perfMeter.frame(now);
      if (now - lastPerfReport > 2000) publishPerf(now);
    });

    // Update zoom with LOD updates
    // Relationship labels show while card titles do (they keep their screen size).
    let labelsShownAtScale = liveScale >= LABEL_MIN_ZOOM;
    const updateZoomPresentation = (scale: number) => {
      if (itemPresentation.isOverview()) return;
      // Smooth opacity transitions based on zoom level
      const getSmoothedOpacity = (threshold: number, fadeRange: number = 0.2) => {
        if (scale >= threshold + fadeRange) return 1;
        if (scale <= threshold - fadeRange) return 0;
        return (scale - (threshold - fadeRange)) / (fadeRange * 2);
      };

      // Update text opacities with smooth transitions
      const activeNodes = nodeElements.filter((d: any) => !cullActive || !d._culled);
      activeNodes.selectAll('.node-type-text' as any)
        .style('opacity', getSmoothedOpacity(LOD_THRESHOLDS.FAR));
      // Title appears across the working band (not only when zoomed all the way
      // in) and is counter-scaled to a legibility floor so it stays readable. The
      // group transform is updated live here (the only path that runs on zoom).
      activeNodes.selectAll('.node-title-text' as any)
        .style('opacity', scale >= 0.3 ? 1 : 0);
      activeNodes.selectAll('.node-description-text' as any)
        .style('opacity', getSmoothedOpacity(LOD_THRESHOLDS.CLOSE));
      // Edge labels + arrows follow the edge LOD module (zoom-aware, crowd-aware).
      if (labelsShownAtScale !== (scale >= LABEL_MIN_ZOOM)) {
        labelsShownAtScale = scale >= LABEL_MIN_ZOOM;
        edgeLabelGroups.style('opacity', labelsShownAtScale ? 1 : 0).style('pointer-events', labelsShownAtScale ? 'all' : 'none')
          .attr('tabindex', labelsShownAtScale ? 0 : -1).attr('aria-hidden', labelsShownAtScale ? null : 'true');
      }
      arrowElements.filter((d: any) => edgeDisplay(d) !== 'none')
        .style('opacity', (d: any) =>
          directionStrategy(scale) === 'hidden' ? 0 : arrowVisibility(scale, d?._pTotal || 1).opacity);
      linkElements.filter((d: any) => edgeDisplay(d) !== 'none')
        .style('opacity', Math.max(0.1, getSmoothedOpacity(LOD_THRESHOLDS.VERY_FAR, 0.1)))
        .attr('stroke-width', ITEM_WIRE_WIDTH);
    };
    zoom.on('zoom', (event) => {
      // D3 sets sourceEvent only for direct wheel/pointer gestures. Programmatic
      // fit/restore transforms must remain distinguishable so an automatic fit
      // that later clips a restored task can be repaired on reload.
      // The rest of a wheel gesture that just opened a graph (zoom-out view)
      // must not mark the new graph as placed, or it would skip its fit.
      const switching = performance.now() < zoomSwitchUntilRef.current;
      if (event.sourceEvent && !switching) {
        markCameraManual();
        if (currentGraphIdRef.current) fittedGraphsRef.current.add(currentGraphIdRef.current);
      }
      g.attr('transform', event.transform);
      // The zoom-out context (graph frame, neighbouring graphs, projects) moves
      // in the same frame as the items; React only redraws its labels.
      svg.select('g.graph-zoom-context').attr('transform', event.transform.toString());
      setCurrentTransform({
        x: event.transform.x,
        y: event.transform.y,
        scale: event.transform.k
      });
      // Persist the user's camera per-graph (debounced) so their view survives a
      // reload and isn't reset on the next visit. localStorage only — no D1 chatter.
      {
        const gid = currentGraphIdRef.current;
        if (gid && !switching) {
          // Stamp the viewport size with the camera so a later restore can tell
          // the window was resized materially (rotate / maximize) and re-fit
          // instead of applying a transform framed for a different size.
          const cam = {
            x: event.transform.x, y: event.transform.y, k: event.transform.k,
            w: containerRef.current?.clientWidth || 0, h: containerRef.current?.clientHeight || 0,
            manual: cameraManuallyPositionedRef.current,
          };
          if (cameraSaveTimerRef.current) clearTimeout(cameraSaveTimerRef.current);
          cameraSaveTimerRef.current = setTimeout(() => {
            try { localStorage.setItem(`graphdone:camera:${gid}`, JSON.stringify(cam)); } catch { /* ignore */ }
          }, 600);
        }
      }

      // Re-cull on pan/zoom. The one-shot sim is usually stopped during pan, so
      // this is the only thing that reveals nodes panned back into view (and
      // hides ones panned out) — and it keeps paint bounded while panning.
      if (cullEnabled) applyViewportCull();

      // Update mini-map viewport
      if ((window as any).updateMiniMapViewport) {
        const viewportUpdate = {
          x: event.transform.x,
          y: event.transform.y,
          k: event.transform.k
        };
        (window as any).updateMiniMapViewport(viewportUpdate);
      }
      
      updateZoomPresentation(event.transform.k);
    });

    zoom.on('start.local-item', event => {
      window.dispatchEvent(new CustomEvent('graphdone:camera-start', { detail: { manual: !!event.sourceEvent } }));
    });
    zoom.on('end.local-item', event => {
      window.dispatchEvent(new CustomEvent('graphdone:camera-settled', { detail: { x: event.transform.x, y: event.transform.y, scale: event.transform.k, manual: !!event.sourceEvent } }));
    });
    zoomingRef.current = false;
    zoom.on('start.presentation', event => { zoomingRef.current = !event.sourceEvent; });
    zoom.on('end.labels', () => {
      zoomingRef.current = false;
      if (simulationRef.current === simulation) itemPresentation.schedule();
    });

    // Configure simulation for stability. Start hot only if there are
    // unpinned (new / never-placed) nodes to lay out; an already-arranged
    // graph loads pinned and stays put (snapshot-authoritative).
    const hasUnpinnedNodes = (simulation.nodes() as any[]).some((n: any) => n.fx == null || n.fy == null);
    if (hasUnpinnedNodes) {
      // Mark the start of a one-shot layout so we can report how long it took
      // the physics to settle (a metric for studying the behavior).
      layoutStartRef.current = performance.now();
      lastSettleMsRef.current = null;
    }
    simulation
      .alpha(hasUnpinnedNodes ? DEFAULT_PHYSICS.alpha.loadEnergy : 0)
      .alphaDecay(DEFAULT_PHYSICS.alpha.decay)
      .restart();
    // Publish only after restored positions, force configuration, and the
    // frozen/active state are all final for this dataset.
    publishMiniMapPositions();

    // When the layout settles: record settle time, persist the arrangement so
    // it's durable across reloads, run a final edge-label de-overlap pass, and
    // center the camera. After this the simulation is idle (one-shot physics).
    // A settled layout can leave cards the simulation placed itself too close
    // for a label at the zoom the camera will frame them. Move only those free
    // cards apart, never a saved or organized one (labelClearance.clearFreeCards).
    // Larger graphs keep the settled layout (WHOLE_FIT_MAX_CARDS), and the
    // work is bounded like a click's layout (LAYOUT_CHECKS): this runs on the
    // main thread when the simulation ends.
    const clearLabelsOfFreeCards = () => {
      const simNodes = simulation.nodes() as any[];
      if (simNodes.length > WHOLE_FIT_MAX_CARDS || !simNodes.some(node => node.fx == null)) return false;
      const work = { remaining: LAYOUT_CHECKS };
      forgetLabelSpots(validatedEdges as any[]);
      const byId = new Map(simNodes.map(node => [node.id, node]));
      const room = labelRoom(width, height, 0);
      const labelled: LabelEdge[] = (validatedEdges as any[]).flatMap(edge => {
        const label = drawnLabel(edge);
        return label && byId.has(edge.source?.id) && byId.has(edge.target?.id)
          ? [{ id: edge.id, source: edge.source.id, target: edge.target.id, label, priority: relationshipPriorityTier(edge.type) }]
          : [];
      });
      let moved = false;
      for (let pass = 0; pass < 2 && labelled.length; pass++) {
        const positions = new Map(simNodes.map(node => [node.id, { x: node.x, y: node.y }]));
        const zoom = Math.max(LABEL_MIN_ZOOM, framedZoom(simNodes, positions, room, 0));
        const cards = simNodes.map(node => ({ id: node.id, x: node.x, y: node.y, ...getNodeDimensionsAt(node, zoom) }));
        const cleared = clearFreeCards(cards, labelled, { zoom, free: id => byId.get(id)?.fx == null, work });
        for (const [id, point] of cleared.moved) Object.assign(byId.get(id), { x: point.x, y: point.y, vx: 0, vy: 0 });
        moved ||= cleared.moved.size > 0;
        if (!cleared.moved.size || !cleared.hidden.length) break;
      }
      return moved;
    };

    simulation.on('end.persist', () => {
      if (simulationRef.current !== simulation) return;
      if (clearLabelsOfFreeCards()) nodeElements.attr('transform', (d: any) => `translate(${d.x || 0},${d.y || 0})`);
      publishPerf(performance.now(), true);
      if (layoutStartRef.current != null && lastSettleMsRef.current == null) {
        lastSettleMsRef.current = Math.round(performance.now() - layoutStartRef.current);
      }
      persistPositions('automatic');
      runLabelAvoidanceRef.current?.();
    });
    
    // Add method to restart collision detection
    (simulation as any).restartCollisions = () => {
      if (simulationRef.current !== simulation) return;
      simulation.alphaTarget(0.3).restart();
      setTimeout(() => {
        if (simulationRef.current === simulation) simulation.alphaTarget(0);
      }, 2000);
    };

    // Expose a one-shot edge-label de-overlap pass + run one shortly after init.
    // Fully-pinned graphs don't tick, so without this their labels would stay at
    // the default midpoint and could overlap → clean starting positions need it.
    runLabelAvoidanceRef.current = () => updateEdgePositions(true);
    let itemPresentationPasses = 0;
    itemPresentation.bind({
      isCurrent: () => simulationRef.current === simulation,
      renderItems: resuming => {
        if (resuming) nodePresentationScales = new WeakMap();
        const scale = d3.zoomTransform(svg.node()!).k;
        itemPresentationScaleRef.current = scale;
        const displayPassesBefore = edgeDisplayPasses;
        if (cullEnabled) applyViewportCull(false);
        updateNodePresentation();
        updateEdgePositions(true);
        updateZoomPresentation(scale);
        g.attr('data-presentation-kind', 'items');
        g.attr('data-item-presentation-scale', scale);
        g.attr('data-item-presentation-passes', ++itemPresentationPasses);
        g.attr('data-item-edge-display-passes', edgeDisplayPasses - displayPassesBefore);
      },
      presentOverview: () => {
        itemPresentationScaleRef.current = d3.zoomTransform(svg.node()!).k;
        g.attr('data-presentation-kind', 'overview');
        g.attr('data-presentation-scale', d3.zoomTransform(svg.node()!).k);
      },
    });
    // A first-load organization places every card inside the viewport at the
    // identity camera. Frame it before the first paint: otherwise the cards are
    // visible and tappable at scale 1, then the delayed framing loop jumps the
    // camera under a person's first touch.
    if (initialOrganization) {
      const gid = currentGraphIdRef.current;
      let savedCamera = false;
      try { savedCamera = !!gid && localStorage.getItem(`graphdone:camera:${gid}`) !== null; } catch { /* storage unavailable */ }
      if (gid && !fittedGraphsRef.current.has(gid) && !savedCamera) {
        // Card size depends on the presented scale, so converge on the camera
        // whose cards it frames instead of letting the framing loop creep there.
        for (let pass = 0; pass < 6 && fitViewRef.current(false); pass++) {
          const k = d3.zoomTransform(svg.node()!).k;
          if (Math.abs(k - itemPresentationScaleRef.current) < 0.0005) break;
          itemPresentationScaleRef.current = k;
        }
      }
    }
    itemPresentation.refresh();
    setTimeout(() => { if (simulationRef.current === simulation) updateEdgePositions(true); }, 500);
  }, [nodes, validatedEdges, handleNodeClick, initializeEmptyVisualization, markCameraManual]); // Include handleNodeClick to get fresh connection state

  // One-shot layout instrumentation + the forced label-avoidance hook.
  const layoutStartRef = useRef<number | null>(null);
  const lastSettleMsRef = useRef<number | null>(null);
  const runLabelAvoidanceRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    const replace = () => requestAnimationFrame(() => runLabelAvoidanceRef.current?.());
    window.addEventListener(GRAPH_OBSTACLES_EVENT, replace);
    return () => window.removeEventListener(GRAPH_OBSTACLES_EVENT, replace);
  }, []);
  const cameraViewportRef = useRef<{ w: number; h: number } | null>(null);
  const cameraResizeFrameRef = useRef<number | null>(null);

  // Store simulation reference for resize handling
  const simulationRef = useRef<d3.Simulation<any, any> | null>(null);
  useLayoutEffect(() => {
    if (canEditCurrentGraph) return;
    mousedownNodeRef.current = null;
    setIsConnecting(false);
    setConnectionSource(null);
    setShowConnectModal(false);
    setOpenedFromDeleteModal(false);
  }, [canEditCurrentGraph]);
  useLayoutEffect(() => () => {
    altDragSourceRef.current = null;
    stopActiveSimulation();
  }, [layoutScope, canEditCurrentGraph, stopActiveSimulation]);
  const zoomBehaviorRef = useRef<d3.ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  useLayoutEffect(() => {
    itemPresentation.refresh();
  }, [priorityProjection, itemRelationshipScope, itemPresentation]);
  const handleOverviewActive = useCallback((active: boolean) => {
    setSemanticOverviewActive(active);
    if (active) setSelectedNode(null);
  }, []);
  const closeOverviewInspector = useCallback(() => setSelectedNode(null), []);
  const overviewReturnCamera = useRef<{ graphId: string; transform: d3.ZoomTransform } | null>(null);
  const readOverviewPositions = useCallback(() => simulationRef.current?.nodes() ?? [], []);
  const inspectOverviewItem = useCallback((id: string, beginSession: boolean) => {
    const item = simulationRef.current?.nodes().find(node => node.id === id);
    if (!item || !svgRef.current || !containerRef.current || !zoomBehaviorRef.current || !currentGraphIdRef.current) return;
    if (beginSession || overviewReturnCamera.current?.graphId !== currentGraphIdRef.current) {
      overviewReturnCamera.current = { graphId: currentGraphIdRef.current, transform: d3.zoomTransform(svgRef.current) };
    }
    requestLocalFocus(id);
    // Selection is intentional here; never invoke the Grow/connect click path.
    setSelectedNode(item);
    setSelectedNodes(new Set([id]));
    setEditingEdge(null);
    markCameraManual();
    fittedGraphsRef.current.add(currentGraphIdRef.current);
    const k = 1.2;
    const transform = d3.zoomIdentity.translate(containerRef.current.clientWidth / 2 - item.x * k, containerRef.current.clientHeight / 2 - item.y * k).scale(k);
    d3.select(svgRef.current).interrupt().call(zoomBehaviorRef.current.transform, transform);
  }, [requestLocalFocus, markCameraManual]);
  const returnToOverview = useCallback(() => {
    setSelectedNode(null);
    const saved = overviewReturnCamera.current;
    if (!saved || saved.graphId !== currentGraphIdRef.current || !svgRef.current || !zoomBehaviorRef.current) return;
    d3.select(svgRef.current).interrupt().call(zoomBehaviorRef.current.transform, saved.transform);
    overviewReturnCamera.current = null;
  }, []);
  const previousOverview = useRef({ active: false, graphId: currentGraph?.id });
  useEffect(() => {
    // Source title fitting needs measurable elements after display:none is lifted.
    // Do not synthesize a camera event on initial load or across graph scopes:
    // that would persist an unfitted/default (or previous graph's) camera.
    const previous = previousOverview.current;
    previousOverview.current = { active: semanticOverviewActive, graphId: currentGraph?.id };
    if (previous.active && previous.graphId === currentGraph?.id && !semanticOverviewActive && svgRef.current && !simplifiedRef.current) {
      const k = d3.zoomTransform(svgRef.current).k;
      d3.select(svgRef.current).select('.main-graph-group')
        .selectAll<SVGGElement, unknown>('.node-title-group')
        .attr('transform', function() { return fittedTitleTransform(this); });
    }
  }, [semanticOverviewActive, currentGraph?.id]);

  const mousedownNodeRef = useRef<any>(null); // Shift-click: first item chosen
  const altDragSourceRef = useRef<any>(null); // Alt-drag: item being dragged from
  const organizationZoomFloorRef = useRef(0);
  const organizationFocusRef = useRef<string>();
  // Organize on a graph of at most WHOLE_FIT_MAX_CARDS: frame the whole graph
  // down to the zoom where card titles and relationship labels still show (no
  // phone floor). When even that is too small, stay centred if the graph
  // nearly fits and frame the busiest card's neighbourhood otherwise.
  const wholeGraphFitRef = useRef(false);
  useEffect(() => {
    organizationZoomFloorRef.current = 0;
    organizationFocusRef.current = undefined;
    wholeGraphFitRef.current = false;
  }, [layoutScope]);

  // Fit view to show all nodes. Returns true if a fit transform was applied,
  // false if it couldn't yet (no svg/container, or the simulation has no
  // positioned nodes) — the once-per-graph framing polls on this so a slow data
  // load doesn't leave the graph pinned off-screen (the live-guest bug).
  const fitViewToNodes = useCallback((animate = true, minimumScale = organizationZoomFloorRef.current): boolean => {
    if (!svgRef.current || !containerRef.current) return false;
    // Bounds must come from the LIVE simulation objects (the React-state
    // nodes are different objects since the identity merge and may hold
    // stale/initial coordinates — that bug made fit zoom out to a huge box).
    const simNodes = (simulationRef.current?.nodes() as any[]) || [];
    if (simNodes.length === 0) return false;

    const svg = d3.select(svgRef.current);
    const container = containerRef.current;
    const width = container.clientWidth;
    const height = container.clientHeight;

    // Fixed graph controls can cover an otherwise correctly fitted card. Fit
    // the cards inside the largest rectangle that avoids every control and the
    // MiniMap, measuring each card with the geometry it will have at the fitted
    // scale (full at 100% and above, compact below) so repeated fits settle.
    const obstacles = graphFitObstacles(container, minimumScale);
    const cards = simNodes.filter((node: any) => typeof node.x === 'number' && typeof node.y === 'number');
    const fit = computeGraphFit({
      width,
      height,
      obstacles,
      cards,
      dimensionsAt: getNodeDimensionsAt,
    });
    if (!fit) return false; // No valid positions yet
    let { scale, translateX, translateY } = fit;
    // On a phone, fitting every card can shrink them to blank boxes. Hold a
    // scale where each card shows its title and status stripe, centred on the
    // most important item; the rest is a pan away.
    // (Graphs of 40+ items open as a group overview, and a focused item has
    // its own camera; both zoom out on purpose and are left alone.)
    const phoneFloor = window.matchMedia(COMPACT_WORKSPACE_QUERY).matches && cards.length < 40 && !localItemActiveRef.current && !wholeGraphFitRef.current
      && PHONE_READABLE_SCALE > Math.max(scale, minimumScale);
    if (phoneFloor) minimumScale = PHONE_READABLE_SCALE;
    // A small graph that nearly fits stays centred whole rather than on its hub.
    const nearlyWhole = wholeGraphFitRef.current && scale >= 0.8 * minimumScale;
    if (minimumScale > scale) {
      // A freshly organized graph keeps a readable floor instead of shrinking
      // every card to fit: stay centred on the same cards at that scale.
      const centerX = (fit.region.x + fit.region.width / 2 - translateX) / scale;
      const centerY = (fit.region.y + fit.region.height / 2 - translateY) / scale;
      scale = minimumScale;
      translateX = fit.region.x + fit.region.width / 2 - centerX * scale;
      translateY = fit.region.y + fit.region.height / 2 - centerY * scale;
    }
    const focus = (organizationFocusRef.current && cards.find(node => node.id === organizationFocusRef.current))
      || (phoneFloor ? [...cards].sort((a, b) => ((b as WorkItem).priority ?? 0) - ((a as WorkItem).priority ?? 0))[0] : undefined);
    if (minimumScale > 0 && focus && !nearlyWhole) {
      const at = frameOrganizedNeighborhood(
        cards.map(node => ({ id: node.id, x: node.x, y: node.y, ...getNodeDimensionsAt(node, scale) })),
        focus.id,
        { width, height },
        obstacles.filter(rect => rect.right > rect.left && rect.bottom > rect.top).map(rect => ({ x: rect.left, y: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top })),
        scale,
        { x: width / 2, y: height / 2 }
      );
      translateX = at.x - focus.x * scale;
      translateY = at.y - focus.y * scale;
    }
    const transform = d3.zoomIdentity.translate(translateX, translateY).scale(scale);

    // Use the component's own zoom behavior so handlers fire and state stays
    // coherent; animate so the user keeps spatial context.
    if (zoomBehaviorRef.current) {
      if (animate) svg.transition().duration(450).call(zoomBehaviorRef.current.transform as any, transform);
      else svg.interrupt().call(zoomBehaviorRef.current.transform as any, transform);
    } else {
      svg.call(d3.zoom<SVGSVGElement, unknown>().transform as any, transform);
    }
    return true;
  }, [getNodeDimensionsAt]);
  // Latest fit fn in a ref so the once-per-graph camera effect can call it WITHOUT
  // listing it as a dep — its identity churns during settle, which would otherwise
  // cancel the fit timer before it fires (the bug that left graphs off-screen).
  const fitViewRef = useRef(fitViewToNodes);
  fitViewRef.current = fitViewToNodes;

  // Position the canvas menu from its rendered size instead of assuming a
  // fixed height. The Undo label is dynamic, and short landscape viewports can
  // otherwise place the final action below the screen.
  useLayoutEffect(() => {
    if (!contextMenuPosition) {
      setContextMenuPlacement(null);
      return undefined;
    }
    const placeMenu = () => {
      const menu = contextMenuRef.current;
      if (!menu) return;
      const margin = 8;
      const graphBounds = containerRef.current?.getBoundingClientRect();
      const leftEdge = Math.max(margin, graphBounds?.left ?? margin);
      const rightEdge = Math.min(window.innerWidth - margin, graphBounds?.right ?? window.innerWidth - margin);
      const topEdge = Math.max(margin, graphBounds?.top ?? margin);
      const bottomEdge = Math.min(window.innerHeight - margin, graphBounds?.bottom ?? window.innerHeight - margin);
      const maxHeight = Math.max(44, bottomEdge - topEdge);
      const menuWidth = menu.offsetWidth;
      const renderedHeight = Math.min(menu.offsetHeight, maxHeight);
      const clampX = (value: number) => Math.max(leftEdge, Math.min(value, rightEdge - menuWidth));
      const clampY = (value: number) => Math.max(topEdge, Math.min(value, bottomEdge - renderedHeight));
      const obstacles = Array.from(document.querySelectorAll<HTMLElement>('[data-graph-fit-obstacle="true"]'))
        .map(element => element.getBoundingClientRect())
        .filter(rect => rect.left < rightEdge && rect.right > leftEdge && rect.top < bottomEdge && rect.bottom > topEdge);
      const xs = new Set([clampX(contextMenuPosition.x), leftEdge, rightEdge - menuWidth]);
      const ys = new Set([clampY(contextMenuPosition.y), topEdge, bottomEdge - renderedHeight]);
      obstacles.forEach(rect => {
        xs.add(clampX(rect.left - menuWidth - margin));
        xs.add(clampX(rect.right + margin));
        ys.add(clampY(rect.top - renderedHeight - margin));
        ys.add(clampY(rect.bottom + margin));
      });
      const candidates = Array.from(xs).flatMap(left => Array.from(ys).map(top => ({ left, top })))
        .filter(candidate => !obstacles.some(rect =>
          candidate.left < rect.right + margin && candidate.left + menuWidth > rect.left - margin
          && candidate.top < rect.bottom + margin && candidate.top + renderedHeight > rect.top - margin
        ));
      const placement = (candidates.length > 0 ? candidates : [{ left: clampX(contextMenuPosition.x), top: clampY(contextMenuPosition.y) }])
        .reduce((best, candidate) => {
          const distance = (candidate.left - contextMenuPosition.x) ** 2 + (candidate.top - contextMenuPosition.y) ** 2;
          const bestDistance = (best.left - contextMenuPosition.x) ** 2 + (best.top - contextMenuPosition.y) ** 2;
          return distance < bestDistance ? candidate : best;
        });
      setContextMenuPlacement({ ...placement, maxHeight });
    };
    placeMenu();
    window.addEventListener('resize', placeMenu);
    return () => window.removeEventListener('resize', placeMenu);
  }, [contextMenuPosition, undoLabel]);

  // A wheel or a two-finger pinch that starts on a small floating control
  // ([data-graph-zoom-through]: Fit, Lock, the layout and minimap buttons) zooms
  // the graph as it does on bare canvas (#349). The controls are siblings of the
  // svg, so their events never reach d3-zoom; this hands the real event to
  // d3-zoom's own handler, so its filter, preventDefault and sourceEvent behave
  // as for a canvas gesture. The mouse and single fingers are never forwarded,
  // so taps and clicks stay the control's. Panels with their own content (the
  // minimap, the view sheet, [data-lod-controls]) do not opt in.
  useEffect(() => {
    let pinching = false;
    const forward = (type: string, event: Event) => {
      const svg = svgRef.current;
      const handler = svg && d3.select(svg).on(`${type}.zoom`);
      if (svg && handler) handler.call(svg, event, (svg as any).__data__);
    };
    const isControl = (target: EventTarget | null) => Boolean((target as Element | null)?.closest?.('[data-graph-zoom-through]'));
    const onControl = (event: Event) => isControl(event.target);
    const wheel = (event: WheelEvent) => { if (onControl(event)) forward('wheel', event); };
    // A pinch counts once two fingers are down and either is on a control,
    // whichever landed first. When the second finger lands on the canvas, the
    // svg handles that touchstart itself (d3 takes both fingers from
    // event.touches); only the control finger's later moves and ends need
    // forwarding, or d3 would ignore that finger and keep the gesture open.
    const start = (event: TouchEvent) => {
      if (event.touches.length < 2 || !Array.from(event.touches).some(touch => isControl(touch.target))) return;
      pinching = true;
      if (onControl(event)) forward('touchstart', event);
    };
    const move = (event: TouchEvent) => { if (pinching && onControl(event)) forward('touchmove', event); };
    // If a control unmounts mid-pinch (the phone column hides when a card's
    // sheet opens), its finger's end never reaches document; the next gesture
    // that lifts every finger clears the state.
    const end = (event: TouchEvent) => {
      if (pinching && onControl(event)) forward(event.type, event);
      if (event.touches.length === 0) pinching = false;
    };
    const options = { passive: false, capture: true } as const;
    document.addEventListener('wheel', wheel, options);
    document.addEventListener('touchstart', start, options);
    document.addEventListener('touchmove', move, options);
    document.addEventListener('touchend', end, options);
    document.addEventListener('touchcancel', end, options);
    return () => {
      document.removeEventListener('wheel', wheel, options);
      document.removeEventListener('touchstart', start, options);
      document.removeEventListener('touchmove', move, options);
      document.removeEventListener('touchend', end, options);
      document.removeEventListener('touchcancel', end, options);
    };
  }, []);

  // Mini-map click → pan the main view to that graph point at current zoom
  useEffect(() => {
    (window as any).miniMapNavigate = (graphX: number, graphY: number) => {
      if (!svgRef.current || !containerRef.current || !zoomBehaviorRef.current) return;
      markCameraManual();
      if (currentGraphIdRef.current) fittedGraphsRef.current.add(currentGraphIdRef.current);
      const svg = d3.select(svgRef.current);
      const k = d3.zoomTransform(svgRef.current).k || 1;
      const w = containerRef.current.clientWidth;
      const h = containerRef.current.clientHeight;
      const t = d3.zoomIdentity.translate(w / 2 - graphX * k, h / 2 - graphY * k).scale(k);
      svg.transition().duration(350).call(zoomBehaviorRef.current.transform as any, t);
    };
    // Mini-map wheel/pinch → zoom the main view to a target scale, centered on
    // the gesture's graph point. Clamped to the same scaleExtent as the main
    // zoom; applied via the shared zoom behavior so state + handlers stay in sync.
    (window as any).miniMapZoom = (graphX: number, graphY: number, targetK: number) => {
      if (!svgRef.current || !containerRef.current || !zoomBehaviorRef.current) return;
      markCameraManual();
      if (currentGraphIdRef.current) fittedGraphsRef.current.add(currentGraphIdRef.current);
      const svg = d3.select(svgRef.current);
      const k = Math.max(zoomBehaviorRef.current.scaleExtent()[0], Math.min(4, targetK));
      const w = containerRef.current.clientWidth;
      const h = containerRef.current.clientHeight;
      const t = d3.zoomIdentity.translate(w / 2 - graphX * k, h / 2 - graphY * k).scale(k);
      svg.transition().duration(120).call(zoomBehaviorRef.current.transform as any, t);
    };
    return () => {
      delete (window as any).miniMapNavigate;
      delete (window as any).miniMapZoom;
    };
  }, [markCameraManual]);

  // Seed the minimap from the laid-out graph on load. The tick-based publish
  // (in the simulation tick) only runs while the sim is ticking; with one-shot
  // physics the graph settles and stops, so without this the minimap showed
  // "No nodes yet" until the user clicked a node. Publish a few times over the
  // first few seconds (covers fast + slow settles), then stop — no idle cost.
  useEffect(() => {
    if (!currentGraph) return undefined;
    let n = 0;
    const publish = publishMiniMapPositions;
    let alive = true;
    let settleEpoch: number | null = null;
    const refitIfCovered = (epoch: number) => {
      if (!alive || settleEpoch !== epoch || cameraInteractionEpochRef.current !== epoch) return;
      const obstacle = document.querySelector<HTMLElement>('[data-testid="mini-map-panel"]');
      if (!obstacle || !svgRef.current) return;
      const obstacleRect = obstacle.getBoundingClientRect();
      const covered = Array.from(svgRef.current.querySelectorAll<SVGGraphicsElement>('.node-bg')).some(node => {
        const style = getComputedStyle(node);
        if (style.opacity === '0' || style.visibility === 'hidden' || style.display === 'none') return false;
        const card = node.getBoundingClientRect();
        return card.right > obstacleRect.left && card.left < obstacleRect.right
          && card.bottom > obstacleRect.top && card.top < obstacleRect.bottom;
      });
      if (covered) fitViewRef.current(false);
    };
    let settleTimer: number | undefined;
    let settleFrame: number | undefined;
    const snapshot = () => {
      // Opening the panel is an intentional framing opportunity. Capture the
      // interaction epoch so only gestures after this snapshot veto the short
      // settle refit; preserve the durable manual-camera marker itself.
      const epoch = cameraInteractionEpochRef.current;
      settleEpoch = epoch;
      publish();
      if (svgRef.current) (window as any).updateMiniMapViewport?.(d3.zoomTransform(svgRef.current));
      // Reopening the MiniMap must not leave an existing task underneath it.
      // Preserve the person's camera when there is no collision; refit only
      // when the newly mounted panel actually blocks a card.
      if (settleFrame !== undefined) window.cancelAnimationFrame(settleFrame);
      settleFrame = window.requestAnimationFrame(() => {
        settleFrame = undefined;
        refitIfCovered(epoch);
        // The simulation can settle after the panel's first frame and move a
        // card back under it. Recheck once after the settle window so the
        // visible graph remains actionable without repeatedly reframing it.
        if (settleTimer !== undefined) window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(() => refitIfCovered(epoch), 700);
      });
    };
    window.addEventListener('graphdone:minimap-open', snapshot);
    window.addEventListener('graphdone:layout-organized', publish);
    // Keep the short settle window frequent enough to catch a late simulation
    // tick without polling for the lifetime of the graph.
    const id = setInterval(() => {
      publish();
      if (settleEpoch !== null) refitIfCovered(settleEpoch);
      // The publisher is only a short-lived simulation bootstrap.  Do not
      // expire an open panel's settle epoch here: its own RAF/timer must still
      // be able to refit when the graph settles after this interval ends.
      if (++n >= 20) clearInterval(id);
    }, 250);
    publish();
    // Effects in the portaled MiniMap can run before this listener is attached
    // on an already-mounted graph.  Initialize an open panel explicitly so a
    // late data/render effect still gets the same short settle window.
    if (document.querySelector('[data-testid="mini-map-panel"]')) snapshot();
    return () => {
      alive = false;
      settleEpoch = null;
      if (settleFrame !== undefined) window.cancelAnimationFrame(settleFrame);
      if (settleTimer !== undefined) window.clearTimeout(settleTimer);
      clearInterval(id);
      window.removeEventListener('graphdone:minimap-open', snapshot);
      window.removeEventListener('graphdone:layout-organized', publish);
    };
  }, [currentGraph?.id, publishMiniMapPositions]);

  // Center on specific node
  const centerOnNode = useCallback((nodeId?: string) => {
    const nodeToCenter = nodeId 
      ? nodes.find((n: any) => n.id === nodeId)
      : lastSelectedNodeRef.current || nodes[0];
      
    if (!nodeToCenter || !svgRef.current) return;
    
    const svg = d3.select(svgRef.current);
    const svgElement = svgRef.current;
    const { width, height } = svgElement.getBoundingClientRect();
    
    // Get node position
    const nodeX = nodeToCenter.x || 0;
    const nodeY = nodeToCenter.y || 0;
    
    // Calculate transform to center this node
    const centerX = width / 2;
    const centerY = height / 2;
    
    // Maintain the LIVE zoom scale (read from the element, not stale React state).
    const currentScale = d3.zoomTransform(svgElement).k || currentTransform?.scale || 1;

    // Calculate translation to center the node
    const translateX = centerX - nodeX * currentScale;
    const translateY = centerY - nodeY * currentScale;

    // Apply through the BOUND zoom behavior so its 'zoom' handler actually moves
    // the graph group (and keeps currentTransform coherent) — using a throwaway
    // d3.zoom() only set the svg's stored __zoom, so nothing moved until the next
    // gesture snapped to it (the deferred/abrupt jump). Mirrors fitViewToNodes.
    const transform = d3.zoomIdentity.translate(translateX, translateY).scale(currentScale);
    if (zoomBehaviorRef.current) {
      svg.transition().duration(600).call(zoomBehaviorRef.current.transform as any, transform);
    } else {
      svg.transition().duration(600).call(d3.zoom<SVGSVGElement, unknown>().transform as any, transform);
    }
      
    // Update mini-map viewport
    if ((window as any).updateMiniMapViewport) {
      const viewportUpdate = {
        x: translateX,
        y: translateY,
        k: currentScale
      };
      if ((window as any).debugLog) {
        (window as any).debugLog('Graph', '🎯 Center on node', viewportUpdate);
      }
      (window as any).updateMiniMapViewport(viewportUpdate);
    }
  }, [nodes, currentTransform]);

  // Track viewport dimensions for mini-map
  useEffect(() => {
    if (!svgRef.current) return;
    
    const updateDimensions = () => {
      if (!svgRef.current) return;
      const { width, height } = svgRef.current.getBoundingClientRect();
      const dimensions = { width, height };
      if ((window as any).debugLog) {
        (window as any).debugLog('Graph', '📊 Viewport dimensions updated', dimensions);
      }
      if ((window as any).updateViewportDimensions) {
        (window as any).updateViewportDimensions(dimensions);
      }
    };
    
    // Initial dimensions
    updateDimensions();
    
    // Set up resize observer
    const resizeObserver = new ResizeObserver(updateDimensions);
    resizeObserver.observe(svgRef.current);
    
    // Also listen to window resize for good measure
    window.addEventListener('resize', updateDimensions);
    
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener('resize', updateDimensions);
    };
  }, []);


  const resetLayout = useCallback(() => {
    const simulation = simulationRef.current, container = containerRef.current;
    if (!simulation || !container || simulationLayoutScopeRef.current !== activeLayoutScopeRef.current) return;
    presentationPositionsRef.current.clear();
    layoutModeRef.current = 'force';
    try { window.localStorage.setItem(LAYOUT_MODE_STORAGE_KEY, 'force'); } catch (error) { console.warn('Unable to save layout mode', error); }
    window.dispatchEvent(new CustomEvent('graphdone-layout-mode-change', { detail: 'force' }));
    // Room for every relationship label at the zoom the organized graph is framed at.
    // A small graph is framed whole while its titles and labels still read; a
    // large one keeps the organized floor.
    // A phone keeps the organized floor and frames the busiest part: a 390 px
    // screen cannot hold two compact cards and a label side by side at a zoom
    // where their titles still fit whole (compact label chips: #283).
    const whole = simulation.nodes().length <= WHOLE_FIT_MAX_CARDS && !window.matchMedia(COMPACT_WORKSPACE_QUERY).matches;
    const floor = whole ? SMALL_GRAPH_ZOOM_FLOOR : ORGANIZED_ZOOM_FLOOR;
    const chips = compactRelationshipLabel(container.clientWidth, isCoarsePointer(), floor);
    const arranged = organizeWithLabelRoom(simulation.nodes() as WorkItem[], validatedEdges as any[], labelRoom(container.clientWidth, container.clientHeight, floor, chips));
    for (const node of simulation.nodes() as any[]) {
      const point = arranged.positions.get(node.id);
      if (!point) continue;
      node.x = node.fx = point.x;
      node.y = node.fy = point.y;
      node.vx = node.vy = 0;
      node.userPinned = true;
      delete node.__layerPinned;
      delete node.__preLayerFx;
      delete node.__preLayerFy;
      node.userPreferredPosition = null;
      node.userPreferenceVector = null;
    }
    forgetLabelSpots(validatedEdges as any[]);
    (window as any).__graphOrganization = {components:arranged.components,work:arranged.work};
    organizationZoomFloorRef.current = floor;
    wholeGraphFitRef.current = whole;
    organizationFocusRef.current = arranged.components[0]?.focus;
    markCameraManual();
    if (currentGraphIdRef.current) fittedGraphsRef.current.add(currentGraphIdRef.current);
    simulation.alpha(0).restart();
    window.dispatchEvent(new CustomEvent('graphdone:layout-organized'));
    persistPositions('organize');
    requestAnimationFrame(() => {
      if (simulationRef.current !== simulation) return;
      runLabelAvoidanceRef.current?.();
      fitViewToNodes();
    });
  }, [validatedEdges, fitViewToNodes, persistPositions, labelRoom]);

  // Hierarchical mode packs actual card sizes into compact dependency rows.
  // Pin both axes so repulsion cannot spread a finished row across the viewport.
  // Switching back restores both original pins, including saved-position pins.
  const layoutModeRef = useRef<LayoutMode>(
    parseLayoutMode(typeof window !== 'undefined' ? window.localStorage?.getItem(LAYOUT_MODE_STORAGE_KEY) : null)
  );
  const applyLayoutMode = useCallback((mode: LayoutMode) => {
    layoutModeRef.current = mode;
    try { window.localStorage?.setItem(LAYOUT_MODE_STORAGE_KEY, mode); } catch { /* storage unavailable */ }
    window.dispatchEvent(new CustomEvent('graphdone-layout-mode-change', { detail: mode }));
    const sim = simulationRef.current;
    const container = containerRef.current;
    if (!sim || !container) return;
    const simNodes = sim.nodes() as any[];
    if (isHierarchicalLayout(mode)) {
      const positions = computeCompactLayout(
        simNodes, validatedEdges as any[],
        { width: container.clientWidth, height: container.clientHeight }, getNodeDimensions,
      );
      simNodes.forEach((node: any) => {
        const point = positions.get(node.id);
        if (!point) return;
        if (!node.__layerPinned) { node.__preLayerFy = node.fy ?? null; node.__preLayerFx = node.fx ?? null; }
        node.__layerPinned = true;
        node.fx = node.x = point.x;
        node.fy = node.y = point.y;
        node.vx = node.vy = 0;
      });
    } else {
      simNodes.forEach((node: any) => {
        if (!node.__layerPinned) return;
        node.fy = node.__preLayerFy ?? null;
        node.fx = node.__preLayerFx ?? null;
        delete node.__preLayerFx;
        node.__layerPinned = false;
        delete node.__preLayerFy;
      });
    }
    sim.alpha(DEFAULT_PHYSICS.alpha.loadEnergy).restart();
    if (isHierarchicalLayout(mode)) requestAnimationFrame(() => fitViewToNodes());
  }, [validatedEdges, getNodeDimensions, fitViewToNodes]);
  // Stable handle so the window hook + load effect don't churn when the edge
  // poll re-creates applyLayoutMode (which would reheat the sim every poll).
  const applyLayoutModeRef = useRef(applyLayoutMode);
  applyLayoutModeRef.current = applyLayoutMode;

  // Comprehensive layout metrics for studying the physics behaviour skeptically:
  // is the simulation actually idle (not silently reheating), do node cards
  // overlap, do edge labels overlap, how long did the last layout take to
  // settle, plus the live drift sample. Exposed for the diagnostic + console.
  useEffect(() => {
    (window as any).__organizeGraph = () => resetLayout();
    (window as any).__layoutMetrics = () => {
      const sim = simulationRef.current;
      if (!sim) return null;
      const ns = sim.nodes() as any[];
      // TRUE visual overlap = the node CARD rectangles intersect (AABB). The
      // collision radius is the half-diagonal, which over-counts side-by-side
      // cards that don't actually overlap — this metric measures the real pile.
      let overlapPairs = 0;
      let maxOverlap = 0;
      let proximityPairs = 0; // closer than collision radius (soft crowding)
      const dims = ns.map((n) => getNodeDimensions(n));
      for (let i = 0; i < ns.length; i++) {
        const a = ns[i];
        const da = dims[i];
        const ra = collisionRadius(da);
        for (let j = i + 1; j < ns.length; j++) {
          const b = ns[j];
          const db = dims[j];
          const dx = Math.abs((a.x || 0) - (b.x || 0));
          const dy = Math.abs((a.y || 0) - (b.y || 0));
          const ox = (da.width + db.width) / 2 - dx;
          const oy = (da.height + db.height) / 2 - dy;
          if (ox > 0 && oy > 0) { overlapPairs++; if (Math.min(ox, oy) > maxOverlap) maxOverlap = Math.min(ox, oy); }
          if (Math.hypot(dx, dy) < ra + collisionRadius(db)) proximityPairs++;
        }
      }
      const labelRects = Array.from(document.querySelectorAll('.graph-container svg .edge-label-group'))
        .map((g) => (g as SVGGElement).getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0);
      let labelOverlaps = 0;
      for (let i = 0; i < labelRects.length; i++) {
        for (let j = i + 1; j < labelRects.length; j++) {
          const a = labelRects[i];
          const b = labelRects[j];
          if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) labelOverlaps++;
        }
      }
      const alpha = sim.alpha();
      // The sim stops ticking once alpha drops past alphaMin (~0.001); at that
      // point nodes are frozen. (The drift field below is sampled in the tick
      // loop, so it goes STALE after the sim stops — use atRest, not drift, to
      // judge "has it stopped moving".)
      const atRest = alpha <= 0.0015;
      return {
        simRunning: !atRest,
        atRest,
        cameraReady: cameraViewportRef.current !== null
          && cameraViewportRef.current.w === containerRef.current?.clientWidth
          && cameraViewportRef.current.h === containerRef.current?.clientHeight
          && cameraResizeFrameRef.current === null
          && !(svgRef.current as (SVGSVGElement & { __transition?: unknown }) | null)?.__transition,
        cameraFramed: !!currentGraphIdRef.current && fittedGraphsRef.current.has(currentGraphIdRef.current),
        cameraViewport: cameraViewportRef.current,
        alpha: Math.round(alpha * 10000) / 10000,
        lastSettleMs: lastSettleMsRef.current,
        nodeCount: ns.length,
        pinnedCount: ns.filter((n: any) => n.fx != null).length,
        edgeCount: validatedEdges.length,
        overlappingNodePairs: overlapPairs,
        maxNodeOverlapPx: Math.round(maxOverlap),
        proximityPairs,
        labelCount: labelRects.length,
        overlappingLabelPairs: labelOverlaps,
        drift: (window as any).__graphPerf?.spatial ?? null,
      };
    };
    return () => {
      delete (window as any).__layoutMetrics;
      delete (window as any).__organizeGraph;
    };
  }, [getNodeDimensions, validatedEdges, resetLayout]);

  // Center the camera on the graph whenever it loads or CHANGES (login, graph
  // switch, drill-in / ascend). Keyed on the graph id — the old effect keyed on
  // hasNodes only and restored one global transform, so it never recentered on
  // a graph change. We wait briefly for the one-shot layout to settle, then fit.
  const hasNodes = nodes.length > 0;

  // Re-frame the graph when the container changes size (window
  // resize, rotate, sidebar/panel toggle) so a camera framed for the old size
  // isn't left mis-centred. A ResizeObserver on the container is more reliable
  // than the window 'resize' event (which didn't fire in headless tests) and
  // also catches layout-driven size changes. Coalesce notifications per frame;
  // a percentage threshold loses gradual resizes as its baseline advances.
  // Resize only changes the camera, never the nodes' saved positions.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !hasNodes) return undefined;
    let last = { w: el.clientWidth || 0, h: el.clientHeight || 0 };
    cameraViewportRef.current = last;
    const ro = new ResizeObserver(() => {
      if (cameraResizeFrameRef.current !== null) cancelAnimationFrame(cameraResizeFrameRef.current);
      cameraResizeFrameRef.current = requestAnimationFrame(() => {
        cameraResizeFrameRef.current = null;
        const w = el.clientWidth || 0, h = el.clientHeight || 0;
        if (!w || !h) return;
        const changed = w !== last.w || h !== last.h;
        last = { w, h };
        // Do not start competing animated zooms while the window edge moves.
        if (changed) fitViewRef.current(false);
        cameraViewportRef.current = last;
      });
    });
    ro.observe(el);
    return () => {
      if (cameraResizeFrameRef.current !== null) cancelAnimationFrame(cameraResizeFrameRef.current);
      cameraResizeFrameRef.current = null;
      cameraViewportRef.current = null;
      ro.disconnect();
    };
  // Loading can briefly render a placeholder after cached nodes already make
  // hasNodes true. Re-run when either query settles so the observer follows the
  // graph container that is actually mounted, rather than returning once on a
  // missing ref and leaving future phone/desktop resizes unframed.
  }, [hasNodes, loading, edgesLoading]);

  const isDenseGraph = nodes.length > DENSE_GRAPH_NODE_THRESHOLD;
  const isSimplified = isDenseGraph && (currentTransform?.scale ?? 1) < SIMPLIFY_SCALE;
  const isDotMode = isDenseGraph && (currentTransform?.scale ?? 1) < DOT_SCALE;
  simplifiedRef.current = isSimplified;
  dotModeRef.current = isDotMode;

  // Keep the inline-rename box glued to its node while it's open — through node
  // DRAGS, simulation ticks and pan/zoom — by repositioning the overlay div
  // directly each frame from the live sim position + live zoom transform. The
  // JSX position only recomputes on React renders (zoom), which is why the box
  // lagged a drag until release.
  const inlineEditNodeId = inlineEdit?.nodeId ?? null;
  useEffect(() => {
    if (!inlineEditNodeId) return undefined;
    let raf = 0;
    const sync = () => {
      const el = inlineEditRef.current;
      const svgEl = svgRef.current;
      if (el && svgEl) {
        const n = (simulationRef.current?.nodes() as any[])?.find((m: any) => m.id === inlineEditNodeId);
        if (n) {
          const t = d3.zoomTransform(svgEl);
          el.style.left = `${(n.x ?? 0) * t.k + t.x}px`;
          el.style.top = `${(n.y ?? 0) * t.k + t.y}px`;
        }
      }
      raf = requestAnimationFrame(sync);
    };
    raf = requestAnimationFrame(sync);
    return () => cancelAnimationFrame(raf);
  }, [inlineEditNodeId]);
  const currentGraphId = currentGraph?.id;
  // On graph load: restore the user's saved camera for THIS graph (respect their
  // in-session view) or auto-fit ONCE so it never loads off-screen, then jumps in.
  // Keyed on the graph id; never re-fits a graph already framed (don't fight the
  // user).
  //
  // POLL until the fit/restore actually succeeds, then mark the graph done. A
  // fixed delay was the live-guest bug: on a cold load the data chain (guest
  // token → me → graph → workItems) lands AFTER the timer, so the simulation had
  // no positioned nodes yet, fitViewToNodes no-opped, the graph was marked
  // "fitted", and it stayed pinned top-left forever. We retry on a short cadence
  // until fitViewRef returns true (sim has real positions), capped so we never
  // spin. fitViewRef is used (not fitViewToNodes) so its identity churn during
  // physics settle doesn't cancel the loop.
  useEffect(() => {
    // `cache-and-network` can render an older one-node snapshot before the
    // durable offline result adds the rest. Fitting that partial graph and
    // marking it done strands later nodes at the old camera. Wait until both
    // graph queries settle before accepting or replacing a saved transform.
    if (!hasNodes || !currentGraphId || loading || edgesLoading) return undefined;
    if (fittedGraphsRef.current.has(currentGraphId)) return undefined;
    const gid = currentGraphId;

    let saved: { x: number; y: number; k: number; w?: number; h?: number; manual?: boolean } | null = null;
    try { const r = localStorage.getItem(`graphdone:camera:${gid}`); saved = r ? JSON.parse(r) : null; } catch { /* ignore */ }
    cameraManuallyPositionedRef.current = saved?.manual === true;
    // A saved camera framed for a very different viewport (resized window, rotated
    // device) would mis-frame the graph now — prefer a fresh fit in that case.
    const sizeMatches = (s: { w?: number; h?: number }): boolean => {
      const cw = containerRef.current?.clientWidth || 0, ch = containerRef.current?.clientHeight || 0;
      if (!s.w || !s.h || !cw || !ch) return true; // legacy save without size → trust it
      return Math.abs(cw - s.w) / s.w < 0.2 && Math.abs(ch - s.h) / s.h < 0.2;
    };
    const hasSaved = !!(saved && typeof saved.k === 'number' && sizeMatches(saved));

    // Preserve an explicitly panned/zoomed focus as long as it still shows a
    // task, but require an automatically saved fit to keep every task framed.
    // In both cases a fixed control must not cover a card. This distinction lets
    // recovery repair stale automatic cameras without discarding user intent.
    const savedCameraIsUsable = (): boolean => {
      const frame = containerRef.current?.getBoundingClientRect();
      const svg = svgRef.current;
      if (!frame || !svg) return false;
      if (localItemActiveRef.current) {
        const focusId = containerRef.current?.querySelector<HTMLElement>('[data-local-focus]')?.dataset.localFocus;
        const focus = simulationRef.current?.nodes().find(node => node.id === focusId);
        const transform = d3.zoomTransform(svg);
        return !!focus && focus.x * transform.k + transform.x >= 0 && focus.x * transform.k + transform.x <= frame.width && focus.y * transform.k + transform.y >= 0 && focus.y * transform.k + transform.y <= frame.height;
      }
      const cards = Array.from(svg.querySelectorAll<SVGGraphicsElement>('.node-bg'))
        .map(node => node.getBoundingClientRect());
      const showsANode = cards.some(card => card.width > 0 && card.height > 0
          && card.right >= frame.left && card.left <= frame.right
          && card.bottom >= frame.top && card.top <= frame.bottom);
      const framesEveryNode = cards.length > 0 && cards.every(card => card.width > 0 && card.height > 0
        && card.left >= frame.left && card.right <= frame.right
        && card.top >= frame.top && card.bottom <= frame.bottom);
      const obstacle = document.querySelector<HTMLElement>('[data-graph-fit-obstacle="true"]');
      const showsExpectedContent = cameraManuallyPositionedRef.current ? showsANode : framesEveryNode;
      if (!obstacle) return showsExpectedContent;
      const obstacleRect = obstacle.getBoundingClientRect();
      const blocksACard = cards.some(card => card.right > obstacleRect.left && card.left < obstacleRect.right
        && card.bottom > obstacleRect.top && card.top < obstacleRect.bottom);
      return showsExpectedContent && !blocksACard;
    };

    let timer: ReturnType<typeof setTimeout> | null = null;
    let tries = 0;
    let lastPositions = new Map<string, { x: number; y: number }>();
    let stableSamples = 0;
    // Once a person touches the canvas, preserve their camera choice.
    const canvas = containerRef.current;
    const stopFraming = () => fittedGraphsRef.current.add(gid);
    canvas?.addEventListener('pointerdown', stopFraming);
    canvas?.addEventListener('wheel', stopFraming, { passive: true });
    const MAX_TRIES = 60; // ~15s at 250ms — covers a cold Worker/D1 first paint

    const attempt = () => {
      timer = null;
      if (fittedGraphsRef.current.has(gid)) return;
      // Graph changed out from under us — let the new graph's effect take over.
      if (currentGraphIdRef.current !== gid) return;

      // The <svg> may not be mounted yet on the render where hasNodes flipped
      // true (it renders a tick later). zoomBehaviorRef + the simulation are set
      // up only once it mounts. Keep retrying until everything is ready rather
      // than giving up — that early-return was the live bug that left the
      // origin-centred graph pinned in the top-left corner.
      let ok = false;
      if (svgRef.current && zoomBehaviorRef.current) {
        if (hasSaved) {
          d3.select(svgRef.current).call(
            zoomBehaviorRef.current.transform as any,
            d3.zoomIdentity.translate(saved!.x, saved!.y).scale(saved!.k)
          );
          ok = savedCameraIsUsable() || fitViewRef.current(false);
        } else {
          const liveNodes = (simulationRef.current?.nodes() || []) as { id: string; x: number; y: number }[];
          const stable = liveNodes.length > 0 && liveNodes.every(node => {
            const previous = lastPositions.get(node.id);
            return previous && Math.hypot(node.x - previous.x, node.y - previous.y) < 1;
          });
          stableSamples = stable ? stableSamples + 1 : 0;
          lastPositions = new Map(liveNodes.map(node => [node.id, { x: node.x, y: node.y }]));
          // Frame the moving layout too: fitting once mid-settle can strand all
          // nodes below a short landscape viewport after the forces move them.
          const framed = fitViewRef.current(false);
          ok = framed && stableSamples >= 4;
        }
      }

      if (ok) {
        fittedGraphsRef.current.add(gid);
        return;
      }
      if (++tries >= MAX_TRIES) {
        fittedGraphsRef.current.add(gid); // give up; don't spin forever
        return;
      }
      timer = setTimeout(attempt, 250);
    };

    // Small initial delay so the first simulation build/tick has run.
    timer = setTimeout(attempt, 300);
    return () => {
      if (timer) clearTimeout(timer);
      canvas?.removeEventListener('pointerdown', stopFraming);
      canvas?.removeEventListener('wheel', stopFraming);
    };
  }, [hasNodes, currentGraphId, loading, edgesLoading]);

  // PR-3: keep the expand-in-place panel glued to its node through drags, ticks
  // and pan/zoom (same rAF technique as the rename box). The panel sits beside
  // the node, flips/clamps to stay fully on screen.
  const expandedNodeId = expandedNode?.id ?? null;
  useEffect(() => {
    if (!expandedNodeId) return undefined;
    let raf = 0;
    const sync = () => {
      const el = expandPanelRef.current;
      const svgEl = svgRef.current;
      if (el && svgEl) {
        const simNodes = simulationRef.current?.nodes() as any[] | undefined;
        const n = simNodes?.find((m: any) => m.id === expandedNodeId);
        // The node was deleted / its graph left → close the peek instead of
        // leaving a frozen, stale panel (and stop spinning this rAF loop).
        if (simNodes && !n) { closeExpandedNode(); return; }
        if (n) {
          const rect = svgEl.getBoundingClientRect();
          const t = d3.zoomTransform(svgEl);
          const nodeScreenX = rect.left + (n.x ?? 0) * t.k + t.x;
          const nodeScreenY = rect.top + (n.y ?? 0) * t.k + t.y;
          const pw = el.offsetWidth || 320;
          const ph = el.offsetHeight || 260;
          let left = nodeScreenX + 28;
          if (left + pw > window.innerWidth - 8) left = nodeScreenX - 28 - pw;
          let top = nodeScreenY - ph / 2;
          left = Math.min(Math.max(8, left), Math.max(8, window.innerWidth - pw - 8));
          top = Math.min(Math.max(8, top), Math.max(8, window.innerHeight - ph - 8));
          el.style.left = `${left}px`;
          el.style.top = `${top}px`;
        }
      }
      raf = requestAnimationFrame(sync);
    };
    raf = requestAnimationFrame(sync);
    return () => cancelAnimationFrame(raf);
  }, [expandedNodeId, closeExpandedNode]);

  useEffect(() => {
    if (!expandedNodeId) return undefined;
    const raf = requestAnimationFrame(() => {
      expandPanelRef.current?.querySelector<HTMLElement>('button[title="Close"]')
        ?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [expandedNodeId]);

  // Esc closes the expand panel; switching graphs dismisses it (its node is gone).
  useEffect(() => {
    if (!expandedNodeId) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeExpandedNode(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expandedNodeId, closeExpandedNode]);
  useEffect(() => {
    expandedReturnFocusIdRef.current = null;
    setExpandedNode(null);
  }, [currentGraphId]);

  // Esc closes the quick editor; switching graphs dismisses it (node is gone).
  useEffect(() => {
    if (!quickEditNodeId) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeQuickEdit(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [quickEditNodeId, closeQuickEdit]);
  useEffect(() => {
    quickEditReturnFocusIdRef.current = null;
    setQuickEditNode(null);
  }, [layoutScope]);

  // Expose reset function to parent component
  useEffect(() => {
    if (onResetLayout) {
      // Set up a way for parent to trigger reset
      (window as any).triggerGraphReset = resetLayout;
    }
    return () => {
      if ((window as any).triggerGraphReset === resetLayout) {
        delete (window as any).triggerGraphReset;
      }
    };
  }, [resetLayout, onResetLayout]);

  // Expose "zoom to fit" (zoom extents) so the Workspace toolbar button can frame
  // every node without touching the camera-restore state. Calls through the ref so
  // the latest fit fn is used regardless of when the button mounts.
  useEffect(() => {
    (window as any).triggerZoomToFit = () => {
      organizationZoomFloorRef.current = 0;
      wholeGraphFitRef.current = false;
      return fitViewRef.current();
    };
    return () => {
      delete (window as any).triggerZoomToFit;
    };
  }, []);

  // Expose the layout-mode toggle to the parent (Workspace control), mirroring
  // the triggerGraphReset hook above. getLayoutMode lets the control reflect the
  // persisted mode without prop drilling through SafeGraphVisualization.
  useEffect(() => {
    (window as any).triggerLayoutMode = (mode: string) => applyLayoutModeRef.current(parseLayoutMode(mode));
    (window as any).getLayoutMode = () => layoutModeRef.current;
    return () => {
      if ((window as any).triggerLayoutMode) delete (window as any).triggerLayoutMode;
      if ((window as any).getLayoutMode) delete (window as any).getLayoutMode;
    };
  }, []);

  // Re-apply a persisted hierarchical layout once a graph's nodes have settled
  // (graph load / switch / drill-in). Force mode needs no action on load.
  useEffect(() => {
    if (!hasNodes) return undefined;
    if (!isHierarchicalLayout(layoutModeRef.current)) return undefined;
    const timer = setTimeout(() => {
      if (isHierarchicalLayout(layoutModeRef.current)) applyLayoutModeRef.current('hierarchical');
    }, 1600);
    return () => clearTimeout(timer);
  }, [hasNodes, currentGraphId]);


  // Force reinitialization trigger - incremented when view needs refresh
  const [reinitTrigger, setReinitTrigger] = useState(0);

  // Track previous node count to detect transition from empty to non-empty
  const prevNodeCountRef = useRef<number>(0);
  // Track the previous edge signature (id + type + direction) so a relationship
  // TYPE change or a direction FLIP — which keep the edge COUNT the same — still
  // forces a rebuild. Without this the edge label/arrow keep the stale value.
  const prevEdgeSigRef = useRef<string>('');
  // Track a per-node id+type signature: a node TYPE change keeps node COUNT the
  // same, and the selective update path refreshes the badge text but NOT the
  // type-derived card color/border/icon, so the graph showed a stale type. A
  // signature change forces a full rebuild (same approach as edges). (#30)
  const prevNodeSigRef = useRef<string>('');

  // Comprehensive reinitialization effect - ONLY when actually needed
  useEffect(() => {

    // Detect transition from empty to non-empty graph (first node creation)
    const wasEmpty = prevNodeCountRef.current === 0;
    const isNowPopulated = nodes.length > 0;
    const transitioningFromEmpty = wasEmpty && isNowPopulated;

    // Detect a relationship TYPE change or direction FLIP. Both keep the edge
    // count the same, so length-based checks miss them; compare an id+type+
    // direction signature against the last render and force a rebuild on change.
    const edgeSig = (validatedEdges as any[])
      .map((e) => {
        const sId = typeof e.source === 'object' ? e.source?.id : e.source;
        const tId = typeof e.target === 'object' ? e.target?.id : e.target;
        return `${e.id}:${e.type}:${sId}>${tId}`;
      })
      .sort()
      .join(',');
    const edgesChanged = prevEdgeSigRef.current !== '' && prevEdgeSigRef.current !== edgeSig;

    // Detect a node TYPE change (same count → length checks miss it). The
    // selective path refreshes the badge text but not the card color/icon. (#30)
    const nodeSig = (nodes as any[])
      .map((n) => JSON.stringify([n.id, n.type, n.title, n.description, n.subgraphId]))
      .sort()
      .join(',');
    const nodesChanged = prevNodeSigRef.current !== '' && prevNodeSigRef.current !== nodeSig;

    // Only reinitialize if this is truly necessary
    const shouldReinit =
      !svgRef.current ||
      !containerRef.current ||
      !simulationRef.current ||
      nodes.length === 0 ||
      !d3.select(svgRef.current).select('.main-graph-group').node() ||
      reinitTrigger > 0 ||
      transitioningFromEmpty || // Force reinit when adding first node to empty graph
      edgesChanged || // relationship type changed or direction flipped
      nodesChanged; // a node's type changed — re-render its color/border/icon

    if (shouldReinit) {
      initializeVisualization();
      // Reset trigger after use
      if (reinitTrigger > 0) {
        setReinitTrigger(0);
      }
    } else {
      // Use selective data updates instead of full reinitialization
      updateVisualizationData();
    }

    // Update previous node count + edge signature for next comparison
    prevNodeCountRef.current = nodes.length;
    prevEdgeSigRef.current = edgeSig;
    prevNodeSigRef.current = nodeSig;

    const handleResize = () => {
      if (!containerRef.current || !svgRef.current || !simulationRef.current) return;
      
      const container = containerRef.current;
      const svg = d3.select(svgRef.current);
      
      const newWidth = container.clientWidth;
      const newHeight = container.clientHeight;
      const newCenterX = newWidth / 2;
      const newCenterY = newHeight / 2;

      // Update SVG dimensions
      svg.attr('width', newWidth).attr('height', newHeight);
      
      // Resizing the viewport must not disturb the user's placed nodes.
      const sim = simulationRef.current;
      if (sim.nodes().every((n: any) => n.fx != null && n.fy != null)) return;
      sim.force('center', d3.forceCenter(newCenterX, newCenterY).strength(DEFAULT_PHYSICS.centering.center))
        .alphaTarget(0).alpha(DEFAULT_PHYSICS.reheat.resize).restart();
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [
    nodes.length,
    validatedEdges.length,
    currentGraph?.id, // Re-init when graph changes
    canEditCurrentGraph,
    layoutRecoveryReady,
    reinitTrigger, // Manual trigger
    loading, // Re-init when loading completes
    edgesLoading, // Re-init when edges loading completes
    // Track node property changes for selective updates, including canonical
    // coordinates so a remote position-only edit reaches the live simulation
    // and repaints repaired cards/edge routes without a full graph rebuild.
    nodes.map(n => `${n.id}:${n.title}:${n.description}:${n.type}:${n.status}:${n.priority}:${n.positionX}:${n.positionY}`).join(','),
    publishMiniMapPositions,
    // Track edge type/direction changes so a relationship edit or flip rebuilds
    validatedEdges.map((e: any) => {
      const sId = typeof e.source === 'object' ? e.source?.id : e.source;
      const tId = typeof e.target === 'object' ? e.target?.id : e.target;
      return `${e.id}:${e.type}:${sId}>${tId}`;
    }).join(',')
  ]);

  // Manual reinitialization function (expose globally for debugging)
  useEffect(() => {
    (window as any).forceGraphReinit = () => {
      setReinitTrigger(prev => prev + 1);
    };
    return () => {
      delete (window as any).forceGraphReinit;
    };
  }, [nodes.length]);

  // Keyboard shortcut for manual reinit (Shift+R)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'R' && event.shiftKey) {
        const t = event.target as HTMLElement | null;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
        event.preventDefault();
        setReinitTrigger(prev => prev + 1);
      }
    };
    
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Set empty state overlay when no graph is selected
  const showNoGraphMessage = !currentGraph;

  if (loading || edgesLoading || !layoutRecoveryReady) {
    return (
      <div ref={containerRef} className="graph-container relative w-full h-full flex items-center justify-center">
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-green-500 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <div className="text-green-300 text-lg font-medium">Loading graph data...</div>
          <GraphStatusDock><LayoutSaveStatus queue={positionSaveQueue} /></GraphStatusDock>
          <div className="text-gray-400 text-sm mt-2">{layoutRecoveryReady ? 'Connecting to database...' : 'Recovering saved layout...'}</div>
        </div>
      </div>
    );
  }

  if (error || edgesError) {
    // Determine user-friendly error message based on error type
    const getErrorMessage = (err: any) => {
      if (!err) return "Unknown error occurred";
      
      const message = err.message || err.toString();
      
      // Network/connection errors — keep dev hints (localhost URL) out of the
      // hosted build; production users get a generic, actionable message.
      if (message.includes('NetworkError') || message.includes('fetch')) {
        return import.meta.env.DEV
          ? `Cannot connect to GraphDone server. Please check the server is running at ${import.meta.env.VITE_API_URL || 'http://localhost:4127'}`
          : "Can't reach GraphDone right now. Please check your connection and try again.";
      }
      
      // GraphQL/Database errors
      if (message.includes('Cannot return null for non-nullable')) {
        return "Database schema issue detected. Please restart the server or reseed the database.";
      }
      
      if (message.includes('Neo4j')) {
        return "Database connection failed. Please ensure the graph backend is reachable and properly configured.";
      }
      
      if (message.includes('Enum') && message.includes('cannot represent')) {
        return "Data format error. Please check that your database schema matches the application version.";
      }
      
      // Authentication/permission errors
      if (message.includes('unauthorized') || message.includes('Unauthorized')) {
        return "Authentication failed. Please check your database credentials.";
      }
      
      // Generic GraphQL errors
      if (message.includes('GraphQL')) {
        return "Server communication error. Please check server logs for details.";
      }
      
      // Fallback with original message for debugging
      return `Server error: ${message}`;
    };

    const errorMessage = getErrorMessage(error || edgesError);
    const isNetworkError = errorMessage.includes('Cannot connect');
    
    return (
      <div ref={containerRef} className="graph-container relative w-full h-full" data-quality={qualityTier} data-dense={isDenseGraph ? 'true' : undefined} data-simplify={isSimplified ? 'true' : undefined} data-dots={isDotMode ? 'true' : undefined}>
        <svg ref={svgRef} className="w-full h-full">
          {/* Error message centered in SVG */}
          <foreignObject x="20%" y="30%" width="60%" height="40%">
            <div className="w-full h-full flex items-center justify-center p-4">
              <div className="max-w-lg text-center bg-gray-800/80 backdrop-blur-sm rounded-lg p-6 border border-red-500/30">
                <div className="text-red-400 text-xl mb-4">
                  {isNetworkError ? '🔌' : '⚠️'} Connection Error
                </div>
                <div className="text-red-300 mb-6 leading-relaxed">
                  {errorMessage}
                </div>
                
                {isNetworkError && import.meta.env.DEV && (
                  <div className="text-gray-400 text-sm space-y-2">
                    <div>💡 <strong>Quick fixes:</strong></div>
                    <div>• Run <code className="bg-gray-800 px-2 py-1 rounded">./start</code> to start the server</div>
                    <div>• Check if port 4127 is available</div>
                    <div>• Verify the graph backend is reachable</div>
                  </div>
                )}
                
                <button 
                  onClick={() => window.location.reload()} 
                  className="mt-6 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg transition-colors"
                >
                  🔄 Retry Connection
                </button>
              </div>
            </div>
          </foreignObject>
        </svg>
        
        {/* Maintain same structure as full render */}
        <div className="absolute top-4 left-4 z-40 opacity-50">
          <button className="bg-gray-800/90 backdrop-blur-sm border border-gray-600 rounded-lg px-3 py-2 shadow-md">
            <div className="flex items-center space-x-2">
              <div className="w-2 h-2 bg-red-400 rounded-full" />
              <span className="text-sm font-medium text-red-400">Error</span>
            </div>
          </button>
        </div>
      </div>
    );
  }

  const getNodeColor = (node: WorkItem) => {
    return getTypeConfig(node.type as any).hexColor;
  };



  const handleViewNodeDetails = (node: WorkItem) => {
    setSelectedNode(node);
    setShowNodeDetailsModal(true);
    setNodeMenu(prev => ({ ...prev, visible: false }));
  };

  const handleEditNode = (node: WorkItem) => {
    setSelectedNode(node);
    setShowNodeDetailsModal(true);
    setNodeMenu(prev => ({ ...prev, visible: false }));
  };

  const handleDeleteNode = (node: WorkItem) => {
    setSelectedNode(node);
    setShowDeleteModal(true);
    setNodeMenu(prev => ({ ...prev, visible: false }));
  };

  const handleCloseDeleteModal = () => {
    setShowDeleteModal(false);
    setSelectedNode(null);
  };

  const handleOpenDisconnectFromDelete = () => {
    if (!selectedNode) {
      return;
    }
    
    // Mark that this was opened from delete modal
    setOpenedFromDeleteModal(true);
    setSelectedNode(selectedNode); // Ensure it's set
    setConnectModalInitialTab('disconnect');
    setShowConnectModal(true);
    setShowDeleteModal(false); // Close delete modal after setting up connect modal
  };


  const handleCreateConnectedNode = (node: WorkItem, event: any) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect) {
      setCreateNodePosition({
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
        z: 0
      });
    }
    setSelectedNode(node);
    setShowCreateNodeModal(true);
    setNodeMenu(prev => ({ ...prev, visible: false }));
  };

  const handleConnectToExistingNodes = (node: WorkItem) => {
    setSelectedNode(node);
    setConnectModalInitialTab('connect'); // Open to connect tab
    setShowConnectModal(true);
    setNodeMenu(prev => ({ ...prev, visible: false }));
  };

  const handleDisconnectNodes = (node: WorkItem) => {
    setSelectedNode(node);
    setConnectModalInitialTab('disconnect'); // Open to disconnect tab
    setShowConnectModal(true); // Use ConnectNodeModal with tab
    setNodeMenu(prev => ({ ...prev, visible: false }));
  };

  const handleCloseCreateNodeModal = () => {
    setShowCreateNodeModal(false);
    setSelectedNode(null);
    setCreateNodePosition(undefined);
  };

  const handleCloseConnectModal = () => {
    setShowConnectModal(false);
    setConnectModalInitialTab('connect'); // Reset to connect tab
    
    // If this was opened from delete modal, return to delete modal
    if (openedFromDeleteModal && selectedNode) {
      setOpenedFromDeleteModal(false);
      setShowDeleteModal(true);
    } else {
      const sourceId = selectedNode?.id;
      setSelectedNode(null);
      if (sourceId) {
        requestAnimationFrame(() => {
          if (document.activeElement === document.body) {
            focusNodeControl(sourceId, '.node-edit-icon');
          }
        });
      }
    }
  };



  const handleEditEdge = (edge: WorkItemEdge) => {
    // Find source and target nodes
    const sourceNode = validatedNodes.find(n => n.id === edge.source);
    const targetNode = validatedNodes.find(n => n.id === edge.target);
    
    if (sourceNode && targetNode) {
      // Open connect modal with disconnect tab to edit the relationship
      setSelectedNode(sourceNode);
      setShowConnectModal(true);
      setConnectModalInitialTab('disconnect');
    }
    setEdgeMenu(prev => ({ ...prev, visible: false }));
  };

  const handleDeleteEdge = (edge: WorkItemEdge) => {
    const src: any = edge.source;
    const tgt: any = edge.target;
    const sourceId = typeof src === 'object' ? src?.id : src;
    const targetId = typeof tgt === 'object' ? tgt?.id : tgt;
    deleteEdgeMutation({
      variables: {
        where: { id: edge.id }
      }
    }).then(() => {
      // Deleting is safe because undo can rebuild it — no confirm() popup
      undoStack.push({
        label: 'Delete relationship',
        undo: async () => {
          await createEdgeMutation({
            variables: {
              input: [{
                type: edge.type,
                weight: edge.strength ?? 0.8,
                source: { connect: { where: { node: { id: sourceId } } } },
                target: { connect: { where: { node: { id: targetId } } } }
              }]
            }
          });
        }
      });
    });
    setEdgeMenu(prev => ({ ...prev, visible: false }));
  };


  return (
    <div ref={containerRef} className="graph-container relative w-full h-full overflow-hidden select-none" data-zoom-level={zoomLevel} data-overview={semanticOverviewActive || localItemActive || undefined} data-local-item-lod={localItemActive || undefined} data-quality={qualityTier} data-dense={isDenseGraph ? 'true' : undefined} data-simplify={isSimplified ? 'true' : undefined} data-dots={isDotMode ? 'true' : undefined}
      data-relationship-priority={relationshipLevel} data-relationship-total={workItemEdges.length}
      data-priority-summarized={priorityProjection.summarized.length} data-priority-represented={priorityProjection.represented.length} data-priority-pending={priorityProjection.pending.length}>
      {workItems.length < 40 && (!compactWorkspace || localItemControls) && <div data-graph-fit-obstacle="true" className="absolute left-3 right-16 top-3 md:left-16 md:right-40 z-20 flex flex-wrap gap-3">{!compactWorkspace && priorityControl}{localItemControls}</div>}
      {(!semanticOverviewActive || zoomLevel >= 2) && <GraphStatusDock>
      {/* Phone: the grow hint joins the bottom bar (a top banner would sit on
          the card being grown) and offers Cancel, since there is no Esc key. */}
      {isConnecting && compactWorkspace && <div role="status" data-testid="grow-hint" className="flex items-center gap-3 rounded-lg border border-emerald-500/40 bg-gray-900 px-3 py-1 text-sm text-emerald-100">
        <Link2 aria-hidden="true" className="h-4 w-4 shrink-0 text-emerald-400" />
        <span className="min-w-0 flex-1">Tap empty space for a new item, or a card to connect it</span>
        <button type="button" onClick={() => { setIsConnecting(false); setConnectionSource(null); }} className="min-h-11 shrink-0 rounded-lg px-3 font-medium text-white hover:bg-gray-800">Cancel</button>
      </div>}
      <LayoutSaveStatus queue={positionSaveQueue} />
      {!semanticOverviewActive && (localItemActive ? localItemFooter : workItemEdges.length > 0 && !(compactWorkspace && isConnecting) && <button
        ref={itemRelationshipTriggerRef}
        data-graph-fit-obstacle="true"
        className="max-w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-slate-100 shadow-lg"
        onClick={() => { itemPairTriggerRef.current = null; setItemRelationshipScope({ kind: 'all' }); }}
        aria-label={`${workItemEdges.length} relationships, ${itemLabelCount} labels shown, ${priorityProjection.summarized.length} summarized by priority. Browse all relationships`}
      ><span className="block">{workItemEdges.length} connections · Browse</span>{!compactWorkspace && <span className="block text-slate-300">{priorityProjection.summarized.length} summarized · {itemLabelCount} labels</span>}</button>)}
      </GraphStatusDock>}
      {itemRelationshipScope && !semanticOverviewActive && <SemanticRelationshipBrowser
        index={itemRelationshipIndex}
        scope={itemRelationshipScope}
        contextFor={id => itemRelationshipIndex.hierarchy.paths.get(id)?.map(key => itemRelationshipIndex.hierarchy.groups.get(key)?.label).filter(Boolean).join(' / ') || 'Ungrouped'}
        onScope={setItemRelationshipScope}
        onInspect={id => { setItemRelationshipScope(null); if (localItemActive) inspectLocalItem(id); else inspectOverviewItem(id, true); }}
        onBack={closeItemRelationships}
        backLabel="Back to graph"
        visible={true}
        presentationSummary={itemRelationshipScope.kind === 'pair' ? inspectedPair
          ? `${getRelationshipConfig(inspectedPair.primary.type as RelationshipType).label} is this pair’s highest-priority type. The ${relationshipLevel} view represents ${inspectedPair.represented.length} and summarizes ${inspectedPair.summarized.length}. All ${inspectedPair.original.length} originals are listed below.`
          : 'No loaded relationships remain between these items.' : undefined}
        onEdit={id => {
          const edge = workItemEdges.find(edge => edge.id === id);
          if (!edge) return;
          setItemRelationshipScope(null);
          setSelectedEdge(edge);
          setEditingEdge({ edge, position: { x: window.innerWidth / 2, y: window.innerHeight / 2 } });
          setDragOffset({ x: 0, y: 0 });
        }}
      />}
      <svg
        ref={svgRef}
        className="w-full h-full"
        role="group"
        aria-label="Interactive work-item dependency graph"
        aria-describedby="graph-a11y-desc"
      >
        <GraphZoomContext
          graphs={availableGraphs}
          currentGraphId={currentGraph?.id ?? null}
          camera={currentTransform}
          readPositions={readOverviewPositions}
          itemSize={getNodeDimensions}
          overview={semanticOverviewActive}
          overviewFrame={overviewFrame}
          onOpen={openZoomGraph}
          onLevel={handleZoomLevel}
        />
        <foreignObject className="semantic-overview-host" width="100%" height="100%" style={{ pointerEvents: 'none' }}>
      {currentGraph && workItems.length >= 40 && <SemanticGraphOverview
        key={layoutScope ?? currentGraph.id}
        viewScope={layoutScope}
        items={workItems}
        edges={workItemEdges}
        relationshipPriority={priorityProjection}
        relationshipControl={priorityControl}
        itemDetailControl={localItemControls}
        camera={currentTransform}
        readPositions={readOverviewPositions}
        onActiveChange={handleOverviewActive}
        onFrameChange={setOverviewFrame}
        layoutStatus={<LayoutSaveStatus queue={positionSaveQueue} />}
        selectedId={Array.from(selectedNodes).slice(-1)[0]}
        onBrowse={closeOverviewInspector}
        onInspect={inspectOverviewItem}
        onBack={returnToOverview}
      />}
      {currentGraph && <LocalItemNeighborhood
        key={`local-${layoutScope ?? currentGraph.id}`}
        graphId={currentGraph.id}
        viewScope={layoutScope}
        index={itemRelationshipIndex}
        representedIds={priorityProjection.representedIds}
        camera={currentTransform}
        selectedId={Array.from(selectedNodes).slice(-1)[0]}
        navigationRequest={localFocusRequest?.scope===layoutScope?localFocusRequest:undefined}
        onNavigationHandled={acknowledgeLocalFocus}
        enabled={!semanticOverviewActive}
        readPositions={readOverviewPositions}
        onActive={handleLocalActive}
        onControls={setLocalItemControls}
        onFooter={setLocalItemFooter}
        onInspect={inspectLocalItem}
        onNavigate={navigateLocalItem}
        onBoard={handleLocalBoard}
        onBrowse={browseLocalRelationships}
      />}
        </foreignObject>
      </svg>
      <p id="graph-a11y-desc" className="sr-only">
        Force-directed graph of work items and their dependencies. Double-click with a mouse or tap an item to edit it. Use the view switcher to see the same data as a list, table, or board, which are keyboard-navigable.
      </p>



      
      {/* Empty State Overlay */}
      {showEmptyStateOverlay && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none p-3 overflow-auto">
          <div className="w-full max-w-lg text-center bg-gray-800/90 backdrop-blur-sm rounded-xl p-4 sm:p-6 border border-gray-600/50 shadow-2xl pointer-events-auto">
            <div className="text-green-400 text-4xl mb-4">
              🌱
            </div>
            {projectGraphs.length > 0 ? <>
              <h3 className="text-2xl font-bold text-white mb-2">{currentGraph?.name}</h3>
              <div className="text-gray-200 mb-4 leading-relaxed text-base max-w-md mx-auto">
                {`This project holds ${projectGraphs.length === 1 ? '1 graph' : `${projectGraphs.length} graphs`}. Open one, or add a work item here.`}
              </div>
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-6 text-left" aria-label={`Graphs in ${currentGraph?.name ?? 'this project'}`}>
                {projectGraphs.map(graph => (
                  <li key={graph.id}>
                    <button
                      type="button"
                      onClick={() => openZoomGraph(graph.id)}
                      className="w-full rounded-lg border border-gray-600/60 bg-gray-900/60 hover:border-emerald-400/70 px-3 py-2 text-white font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300"
                    >
                      {graph.name}
                    </button>
                  </li>
                ))}
              </ul>
            </> : <>
            <h3 className="text-2xl font-bold bg-gradient-to-r from-emerald-400 via-green-300 to-blue-400 bg-clip-text text-transparent mb-3">
              Start with one idea
            </h3>
            <div className="text-gray-200 mb-8 leading-relaxed text-base max-w-md mx-auto">
              Add a work item, give it a name, then use + to grow a connected idea.
            </div>
            </>}
            
            <button 
              onClick={() => {
                const rect = containerRef.current?.getBoundingClientRect();
                createInlineNode(((rect?.width ?? 800) / 2 - currentTransform.x) / currentTransform.scale, ((rect?.height ?? 600) / 2 - currentTransform.y) / currentTransform.scale);
              }}
              className="bg-gradient-to-r from-emerald-700 to-green-700 hover:from-emerald-600 hover:to-green-600 text-white px-8 py-4 rounded-xl font-semibold text-lg transition-all duration-300 flex items-center gap-3 mx-auto pointer-events-auto cursor-pointer shadow-lg hover:shadow-xl hover:shadow-green-500/25 transform hover:-translate-y-0.5 hover:scale-105"
            >
              <div className="w-5 h-5 bg-white/20 rounded-full flex items-center justify-center">
                <Plus className="h-3 w-3" />
              </div>
              Create Your First Work Item
            </button>
          </div>
        </div>
      )}
      
      {/* No Graph Selected Overlay */}
      {showNoGraphMessage && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="w-full max-w-lg text-center bg-gray-800/90 backdrop-blur-sm rounded-xl p-4 sm:p-6 border border-gray-600/50 shadow-2xl pointer-events-auto">
            <div className="text-yellow-300 text-4xl mb-4">
              📊
            </div>
            <h3 className="text-2xl font-bold text-white mb-3">
              No Graph Selected
            </h3>
            <div className="text-gray-400 mb-8 leading-relaxed">
              Choose a graph to start visualizing your data and see the magic of GraphDone in action.
            </div>
            
            <button 
              onClick={() => setShowGraphSwitcher(true)}
              className="bg-gradient-to-r from-green-600 to-green-700 hover:from-green-700 hover:to-green-800 text-white px-8 py-4 rounded-xl font-semibold text-lg transition-all duration-300 flex items-center gap-3 mx-auto pointer-events-auto cursor-pointer shadow-lg hover:shadow-xl hover:shadow-green-500/25 transform hover:-translate-y-0.5 hover:scale-105"
            >
              Select Graph
            </button>
          </div>
        </div>
      )}
      



      {/* Grow mode: one friendly hint, no instructions-as-UI, no dropdown.
          The edge type can be retyped later by clicking its label. */}
      {isConnecting && !compactWorkspace && (
        <div className="absolute top-4 left-1/2 transform -translate-x-1/2 bg-gray-900/90 backdrop-blur-sm border border-emerald-500/40 text-emerald-100 px-4 py-2 rounded-xl shadow-lg pointer-events-none">
          <div className="flex items-center space-x-2 text-sm">
            <Link2 className="h-4 w-4 text-emerald-400" />
            <span>Click empty space to grow a new item · click a node to connect · Esc to cancel</span>
          </div>
        </div>
      )}

      {/* Inline rename: the input floats over the node — no modal (W2) */}
      {inlineEdit && inlineEdit.scope === layoutScope && canEditCurrentGraph && (() => {
        const simNode = (simulationRef.current?.nodes() as any[])?.find((n: any) => n.id === inlineEdit.nodeId);
        const gx = simNode?.x ?? inlineEdit.graphX;
        const gy = simNode?.y ?? inlineEdit.graphY;
        const left = gx * currentTransform.scale + currentTransform.x;
        const top = gy * currentTransform.scale + currentTransform.y;
        const saveTitle = async (title: string) => {
          if (!currentUser || !currentGraph || activeLayoutScopeRef.current !== inlineEdit.scope || !canEditCurrentGraphRef.current) {
            throw new Error('This work item can no longer be edited.');
          }
          const result = await updateWorkItemMutation({
            context: { expectedOwnerId: currentUser.id },
            variables: { where: { id: inlineEdit.nodeId, graph: { id: currentGraph.id } }, update: { title } },
            awaitRefetchQueries: false,
          });
          const saved = result.data?.updateWorkItems?.workItems?.some((item: { id: string; title: string }) =>
            item.id === inlineEdit.nodeId && item.title === title
          );
          if (result.errors?.length || !saved) throw new Error('The work item title was not saved.');
        };
        const commit = async () => {
          const title = inlineEdit.value.trim();
          const previous = inlineEdit.original;
          setInlineEdit(null);
          if (!title || title === previous) return;
          const generation = undoStack.generation;
          try {
            await saveTitle(title);
            if (undoStack.generation === generation && activeLayoutScopeRef.current === inlineEdit.scope && canEditCurrentGraphRef.current) {
              undoStack.push({ label: 'Rename item', undo: () => saveTitle(previous) });
            }
          } catch {
            if (activeLayoutScopeRef.current === inlineEdit.scope) showError('Could not rename item');
          }
        };
        return (
          <div
            ref={inlineEditRef}
            className="absolute z-50"
            style={{ left, top, transform: 'translate(-50%, -50%)' }}
          >
            <input
              autoFocus
              data-testid="inline-rename"
              value={inlineEdit.value}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setInlineEdit({ ...inlineEdit, value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commit();
                if (e.key === 'Escape') setInlineEdit(null);
              }}
              onBlur={commit}
              className="px-3 py-2 rounded-lg bg-gray-900/95 border-2 border-emerald-400 text-white text-sm font-semibold shadow-2xl outline-none min-w-[180px] text-center"
            />
          </div>
        );
      })()}

      {/* #87: quick in-context node editor — anchored to the node, edits every
          field with immediate saves + undo, no heavy modal. */}
      {quickEditNode && (() => {
        const simNode = (simulationRef.current?.nodes() as any[])?.find((n: any) => n.id === quickEditNode.id);
        // Position from the live sim node, but field DATA (incl. freshly-saved
        // metadata/status notes) from the Apollo-backed nodes array so reopening
        // the editor shows the latest values, not a stale d3 datum.
        const dataNode = (nodes as any[]).find((n: any) => n.id === quickEditNode.id) || quickEditNode;
        const gx = simNode?.x ?? dataNode.x ?? 0;
        const gy = simNode?.y ?? dataNode.y ?? 0;
        const projected = localItemActive ? Array.from(containerRef.current?.querySelectorAll<HTMLElement>('[data-original-item]') ?? []).find(element => element.dataset.originalItem === quickEditNode.id)?.getBoundingClientRect() : undefined;
        const frame = containerRef.current?.getBoundingClientRect();
        const left = projected ? projected.left + projected.width / 2 - (frame?.left ?? 0) : gx * currentTransform.scale + currentTransform.x;
        const top = projected ? projected.top + projected.height / 2 - (frame?.top ?? 0) : gy * currentTransform.scale + currentTransform.y;
        // One item's saves go out in order, so a quick second change is not
        // overwritten by the first one landing late (createSerialQueue).
        const save = (update: QuickEditCommit['update']) => quickEditWrites(quickEditNode.id, async () => {
          if (!currentUser || !currentGraph || activeLayoutScopeRef.current !== layoutScope || !canEditCurrentGraphRef.current) {
            throw new Error('This work item can no longer be edited.');
          }
          const result = await updateWorkItemMutation({
            context: { expectedOwnerId: currentUser.id },
            variables: { where: { id: quickEditNode.id, graph: { id: currentGraph.id } }, update },
          });
          const saved = result.data?.updateWorkItems?.workItems?.find((item: { id: string }) => item.id === quickEditNode.id);
          if (result.errors?.length || !saved
            || (update.type !== undefined && saved.type !== update.type)
            || (update.status !== undefined && saved.status !== update.status)) {
            throw new Error('The work item change was not saved.');
          }
          return { updatedAt: saved.updatedAt };
        });
        const onCommit = async (c: QuickEditCommit) => {
          const generation = undoStack.generation;
          try {
            const saved = await save(c.update);
            if (undoStack.generation === generation && activeLayoutScopeRef.current === layoutScope && canEditCurrentGraphRef.current) {
              undoStack.push({ label: c.label, undo: async () => { await save(c.prev); } });
            }
            return saved;
          } catch {
            if (activeLayoutScopeRef.current === layoutScope) showError(`Could not ${c.label.toLowerCase()}`);
            return null;
          }
        };
        return (
          <QuickEditSurface
            x={left + (frame?.left ?? 0)} y={top + (frame?.top ?? 0)}
            onClose={closeQuickEdit} label={canEditCurrentGraph ? 'Edit work item' : 'Inspect work item'}
          >
            {canEditCurrentGraph
              ? <NodeQuickEdit key={JSON.stringify([layoutScope, quickEditNode.id])} node={dataNode} onCommit={onCommit} onClose={closeQuickEdit} onOpenDetails={() => { quickEditReturnFocusIdRef.current = null; setQuickEditNode(null); handleEditNode(dataNode); }} />
              : <NodeInspector key={quickEditNode.id} node={dataNode} compact onClose={closeQuickEdit} />}
          </QuickEditSurface>
        );
      })()}

      {/* PR-3: expand-in-place peek — a readable Card/Contents/Diagram panel
          anchored to its node on the canvas, on top of everything. Position is
          driven each frame by the rAF sync effect above. */}
      {expandedNode && createPortal(
        <div
          ref={expandPanelRef}
          id={`node-expand-panel-${expandedNode.id}`}
          data-testid="node-expand-panel"
          role="dialog"
          aria-label={`Expanded ${expandedNode.title}`}
          className="fixed z-[999999] w-80 max-w-[90vw]"
          style={{ left: -9999, top: -9999 }}
        >
          <NodeInspector
            node={expandedNode}
            compact
            rootTestId="node-expand-inspector"
            onClose={closeExpandedNode}
            onEdit={canEditCurrentGraph ? () => { expandedReturnFocusIdRef.current = null; setQuickEditNode(expandedNode); setExpandedNode(null); } : undefined}
            onConnect={canEditCurrentGraph ? () => { expandedReturnFocusIdRef.current = null; const from = expandedNode; setExpandedNode(null); setConnectionSource(from.id); setIsConnecting(true); } : undefined}
          />
        </div>,
        document.body
      )}

      {/* Node Context Menu */}
      {nodeMenu.visible && nodeMenu.node && createPortal(
        <div
          className="fixed inset-0 bg-black/20 backdrop-blur-sm z-[999999]"
          onClick={() => setNodeMenu({ node: null, position: { x: 0, y: 0 }, visible: false })}
          onMouseMove={(e) => {
            if (menuDragState.isDragging) {
              const menuWidth = 320;
              const menuHeight = 500;
              const padding = 10;

              const newX = Math.max(
                padding,
                Math.min(
                  window.innerWidth - menuWidth - padding,
                  e.clientX - menuDragState.offset.x
                )
              );

              const newY = Math.max(
                padding,
                Math.min(
                  window.innerHeight - menuHeight - padding,
                  e.clientY - menuDragState.offset.y
                )
              );

              setNodeMenu(prev => ({
                ...prev,
                position: {
                  x: newX,
                  y: newY
                }
              }));
            }
          }}
          onMouseUp={() => setMenuDragState({ isDragging: false, offset: { x: 0, y: 0 } })}
          onTouchMove={(e) => {
            if (menuDragState.isDragging && e.touches.length > 0) {
              const touch = e.touches[0];
              const menuWidth = 320;
              const menuHeight = 500;
              const padding = 10;

              const newX = Math.max(
                padding,
                Math.min(
                  window.innerWidth - menuWidth - padding,
                  touch.clientX - menuDragState.offset.x
                )
              );

              const newY = Math.max(
                padding,
                Math.min(
                  window.innerHeight - menuHeight - padding,
                  touch.clientY - menuDragState.offset.y
                )
              );

              setNodeMenu(prev => ({
                ...prev,
                position: {
                  x: newX,
                  y: newY
                }
              }));
            }
          }}
          onTouchEnd={() => setMenuDragState({ isDragging: false, offset: { x: 0, y: 0 } })}
        >
          <div
            data-testid="node-context-menu"
            className="absolute bg-black/90 backdrop-blur-xl rounded-2xl border border-white/10 shadow-2xl overflow-x-hidden overflow-y-auto animate-fadeIn"
            style={(() => {
              // Keep the whole menu on screen: a long-press near a phone's edge
              // used to open it half off screen (#262).
              const pad = 8;
              const width = Math.min(320, window.innerWidth - pad * 2);
              const maxHeight = Math.min(500, window.innerHeight - pad * 2);
              return {
                left: Math.max(pad, Math.min(nodeMenu.position.x, window.innerWidth - width - pad)),
                top: Math.max(pad, Math.min(nodeMenu.position.y, window.innerHeight - maxHeight - pad)),
                width,
                maxHeight,
                cursor: menuDragState.isDragging ? 'grabbing' : 'default'
              };
            })()}
            onClick={(e) => e.stopPropagation()}
        >
          <div
            className="px-5 py-3 bg-gradient-to-br from-blue-500/20 via-purple-500/10 to-blue-500/5 border-b border-white/10 cursor-grab active:cursor-grabbing"
            onMouseDown={(e) => {
              setMenuDragState({
                isDragging: true,
                offset: {
                  x: e.clientX - nodeMenu.position.x,
                  y: e.clientY - nodeMenu.position.y
                }
              });
            }}
            onTouchStart={(e) => {
              if (e.touches.length > 0) {
                const touch = e.touches[0];
                setMenuDragState({
                  isDragging: true,
                  offset: {
                    x: touch.clientX - nodeMenu.position.x,
                    y: touch.clientY - nodeMenu.position.y
                  }
                });
              }
            }}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <GripVertical className="h-4 w-4 text-gray-400 flex-shrink-0" />
                <div
                  className="w-3 h-3 rounded-full ring-2 ring-white/30 shadow-lg"
                  style={{ backgroundColor: getNodeColor(nodeMenu.node) }}
                />
                <span className="font-semibold text-gray-100 text-base">{nodeMenu.node.title}</span>
              </div>
              <button
                onClick={() => setNodeMenu(prev => ({ ...prev, visible: false }))}
                className="p-2 text-gray-400 hover:text-white hover:bg-red-600 rounded-lg transition-all duration-200 hover:scale-110"
                title="Close menu (ESC)"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex items-center space-x-3 mt-2">
              <span className="flex items-center">
                {(() => {
                  const status = nodeMenu.node?.status?.toUpperCase() || '';
                  const statusIcon = getStatusIconElement(status as any, "h-3 w-3 mr-1.5");
                  const getStatusBgColor = () => {
                    const statusConfig = getStatusConfig(status as WorkItemStatus);
                    return `${statusConfig.color} ${statusConfig.bgColor} px-2.5 py-1 rounded-lg text-xs font-medium`;
                  };
                  const formatStatus = (status: string) => {
                    return getStatusConfig(status as WorkItemStatus).label;
                  };
                  return (
                    <>
                      {statusIcon}
                      <span className={getStatusBgColor()}>{formatStatus(nodeMenu.node.status)}</span>
                    </>
                  );
                })()}
              </span>
              <span className="flex items-center">
                {(() => {
                  const getTypeIcon = () => {
                    if (!nodeMenu.node?.type) return null;
                    return getTypeIconElement(nodeMenu.node.type as any, "h-3 w-3 mr-1.5");
                  };
                  const getTypeBgColor = () => {
                    if (!nodeMenu.node?.type) return 'text-gray-400 bg-gray-400/10 px-2.5 py-1 rounded-lg text-xs font-medium';
                    const typeConfig = getTypeConfig(nodeMenu.node.type as any);
                    return `${typeConfig.color} ${typeConfig.bgColor} px-2.5 py-1 rounded-lg text-xs font-medium`;
                  };
                  return (
                    <>
                      {getTypeIcon()}
                      <span className={getTypeBgColor()}>{nodeMenu.node.type}</span>
                    </>
                  );
                })()}
              </span>
            </div>
          </div>

          <div className="px-5 py-3 bg-gradient-to-br from-purple-500/10 via-blue-500/5 to-transparent border-b border-white/5">
            <div className="flex flex-col space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center">
                  {(() => {
                    const priority = nodeMenu.node?.priority || 0;
                    return getPriorityIconElement(priority, "h-4 w-4 mr-2 text-blue-400");
                  })()}
                  <span className="text-gray-300 text-sm">Priority</span>
                </div>
                <span className="text-white font-semibold text-sm">{Math.round((nodeMenu.node?.priority || 0) * 100)}%</span>
              </div>
              <div className="w-full bg-white/10 rounded-full h-2 overflow-hidden">
                <div
                  className={`h-2 rounded-full transition-all duration-500 ${
                    (nodeMenu.node?.priority || 0) >= 0.8 ? 'bg-gradient-to-r from-red-500 to-red-400' :
                    (nodeMenu.node?.priority || 0) >= 0.6 ? 'bg-gradient-to-r from-orange-500 to-orange-400' :
                    (nodeMenu.node?.priority || 0) >= 0.4 ? 'bg-gradient-to-r from-yellow-500 to-yellow-400' :
                    (nodeMenu.node?.priority || 0) >= 0.2 ? 'bg-gradient-to-r from-blue-500 to-blue-400' :
                    'bg-gradient-to-r from-gray-500 to-gray-400'
                  }`}
                  style={{ width: `${Math.round((nodeMenu.node?.priority || 0) * 100)}%` }}
                />
              </div>
            </div>
          </div>

          <div className="max-h-[320px] overflow-y-auto py-2">
            <div className="space-y-1 px-2">
              {(() => {
                const connectionCount = edgesData?.edges?.filter((edge: any) =>
                  edge.source.id === nodeMenu.node?.id || edge.target.id === nodeMenu.node?.id
                ).length || 0;

                return [
                  {
                    icon: Plus,
                    title: "Add New Work Item",
                    description: "Create a standalone work item",
                    onClick: () => {
                      setShowCreateNodeModal(true);
                      setSelectedNode(null);
                      setNodeMenu(prev => ({ ...prev, visible: false }));
                    },
                    gradient: "from-green-500/20 via-emerald-500/10 to-green-500/5",
                    iconColor: "text-green-400"
                  },
                  {
                    icon: GitBranch,
                    title: "Create New & Connect",
                    requiresGraphEdit: true,
                    description: "Add a new work item linked to this one",
                    onClick: (e: React.MouseEvent) => handleCreateConnectedNode(nodeMenu.node!, e),
                    gradient: "from-blue-500/20 via-cyan-500/10 to-blue-500/5",
                    iconColor: "text-blue-400"
                  },
                  {
                    icon: Link2,
                    title: "Connect to Existing Work Items",
                    requiresGraphEdit: true,
                    description: (
                      <>
                        <span className="hidden [@media(pointer:fine)]:inline">Shift-click two items, or Alt-drag from one to another.</span>
                        <span className="[@media(pointer:fine)]:hidden">Link this to other work items in graph</span>
                      </>
                    ),
                    onClick: () => handleConnectToExistingNodes(nodeMenu.node!),
                    gradient: "from-purple-500/20 via-pink-500/10 to-purple-500/5",
                    iconColor: "text-purple-400",
                    badge: connectionCount
                  },
                  {
                    icon: Unlink,
                    title: "Disconnect Work Items",
                    requiresGraphEdit: true,
                    description: "Remove connections from this work item",
                    onClick: () => handleDisconnectNodes(nodeMenu.node!),
                    gradient: "from-orange-500/20 via-red-500/10 to-orange-500/5",
                    iconColor: "text-orange-400",
                    badge: connectionCount
                  }
                ];
              })().filter(action => canEditCurrentGraph || !action.requiresGraphEdit).map((action, index) => (
                <button
                  key={index}
                  onClick={action.onClick}
                  className={`w-full flex items-center px-4 py-3 rounded-xl bg-gradient-to-br ${action.gradient}
                    hover:scale-[1.02] active:scale-[0.98] transition-all duration-200 border border-white/5
                    hover:border-white/20 group animate-fadeIn`}
                  style={{ animationDelay: `${index * 30}ms` }}
                >
                  <action.icon className={`h-5 w-5 mr-3 flex-shrink-0 ${action.iconColor} group-hover:scale-110 transition-transform`} />
                  <div className="text-left flex-1">
                    <div className="font-medium text-gray-100 text-sm">{action.title}</div>
                    <div className="text-xs text-gray-400 mt-0.5">{action.description}</div>
                  </div>
                  {action.badge !== undefined && action.badge > 0 && (
                    <span className="ml-2 px-2 py-0.5 rounded-full bg-white/20 text-white text-xs font-semibold">
                      {action.badge}
                    </span>
                  )}
                </button>
              ))}
            </div>

            <div className="h-px bg-gradient-to-r from-transparent via-white/10 to-transparent my-3" />

            <div className="space-y-1 px-2">
              {[
                {
                  icon: FileText,
                  title: "View Details",
                  onClick: () => handleViewNodeDetails(nodeMenu.node!),
                  iconColor: "text-cyan-400"
                },
                {
                  icon: Edit3,
                  title: "Edit Work Item Details",
                  onClick: () => handleEditNode(nodeMenu.node!),
                  iconColor: "text-indigo-400"
                },
                {
                  icon: Crosshair,
                  title: "Center on Node",
                  onClick: () => {
                    centerOnNode(nodeMenu.node!.id);
                    setNodeMenu(prev => ({ ...prev, visible: false }));
                  },
                  iconColor: "text-teal-400"
                },
                {
                  icon: Trash2,
                  title: "Delete Work Item",
                  onClick: () => handleDeleteNode(nodeMenu.node!),
                  iconColor: "text-red-400",
                  danger: true
                }
              ].map((action, index) => (
                <button
                  key={index}
                  onClick={action.onClick}
                  className={`w-full flex items-center px-4 py-2.5 rounded-xl transition-all duration-200
                    ${action.danger
                      ? 'hover:bg-red-500/20 text-red-400 border border-red-500/20 hover:border-red-500/40'
                      : 'hover:bg-white/5 text-gray-200 border border-transparent hover:border-white/10'
                    } group animate-fadeIn`}
                  style={{ animationDelay: `${(index + 4) * 30}ms` }}
                >
                  <action.icon className={`h-4 w-4 mr-3 ${action.iconColor} group-hover:scale-110 transition-transform`} />
                  <span className="text-sm font-medium">{action.title}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
        </div>,
        document.body
      )}

      {/* Edge Context Menu */}
      {edgeMenu.visible && edgeMenu.edge && (
        <div
          className="absolute bg-gray-800 border border-gray-600 rounded-lg shadow-lg py-2 z-50"
          style={{
            left: edgeMenu.position.x,
            top: edgeMenu.position.y,
            minWidth: '200px'
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-4 py-2 border-b border-gray-600">
            <div className="text-sm font-medium text-gray-100">
              {edgeMenu.edge.type.replace('_', ' ')}
            </div>
            <div className="text-xs text-gray-400 mt-1">
              {edgeMenu.edge.description}
            </div>
            <div className="flex items-center mt-2 text-xs">
              <div
                className="w-3 h-1 mr-2"
                style={{
                  backgroundColor: getRelationshipConfig(edgeMenu.edge.type as RelationshipType).hexColor,
                  borderStyle: 'solid'
                }}
              />
              <span className="text-gray-300">Strength: {Math.round((edgeMenu.edge.strength || 0.8) * 100)}%</span>
            </div>
          </div>
          {canEditCurrentGraph && <div className="py-1">
            <button 
              onClick={() => handleEditEdge(edgeMenu.edge!)}
              className="w-full flex items-center px-4 py-2 text-sm text-gray-200 hover:bg-gray-700"
            >
              <Edit3 className="h-4 w-4 mr-3" />
              Edit Relationship
            </button>
            <button 
              onClick={() => handleDeleteEdge(edgeMenu.edge!)}
              className="w-full flex items-center px-4 py-2 text-sm text-red-400 hover:bg-red-900/50"
            >
              <Trash2 className="h-4 w-4 mr-3" />
              Delete Relationship
            </button>
          </div>}
        </div>
      )}

      {/* Context Menu */}
      {contextMenuPosition && (
        <div
          ref={contextMenuRef}
          data-testid="graph-context-menu"
          className="fixed z-50 bg-black/90 backdrop-blur-md border border-white/10 rounded-lg shadow-2xl overflow-x-hidden overflow-y-auto"
          style={{
            left: contextMenuPlacement?.left ?? 8,
            top: contextMenuPlacement?.top ?? 8,
            visibility: contextMenuPlacement ? 'visible' : 'hidden',
            maxHeight: contextMenuPlacement?.maxHeight ?? 'calc(100dvh - 16px)',
            width: 'min(216px, calc(100vw - 32px))',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.8), 0 0 0 1px rgba(255, 255, 255, 0.05)',
            animation: 'slideInScale 0.2s ease-out'
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="py-2">
            {/* Undo — first item so touch users always have it one tap away */}
            <button
              onClick={() => {
                runUndo();
                setContextMenuPosition(null);
              }}
              disabled={!undoLabel}
              data-testid="context-undo"
              className={`w-[calc(100%-1rem)] text-left px-4 py-3 flex items-center space-x-3 transition-all duration-300 ease-out group rounded-lg mx-2 border-b border-white/5 mb-2 ${undoLabel ? 'hover:bg-amber-500/10 text-gray-200' : 'opacity-40 cursor-not-allowed text-gray-500'}`}
            >
              <div className="w-6 h-6 rounded-lg bg-gray-700/50 flex items-center justify-center group-hover:bg-amber-500/20 transition-all duration-300 ease-out">
                <Undo2 className="h-4 w-4 text-gray-400 group-hover:text-amber-400 transition-colors duration-300" />
              </div>
              <span className="font-medium group-hover:text-amber-300 transition-colors duration-300">
                {undoLabel ? `Undo: ${undoLabel}` : 'Nothing to undo'}
              </span>
              <div className="ml-auto text-xs text-gray-500">Ctrl+Z</div>
            </button>
            
            <button
              onClick={() => {
                createInlineNode(contextMenuPosition?.graphX || 0, contextMenuPosition?.graphY || 0);
                setContextMenuPosition(null);
              }}
              className="w-[calc(100%-1rem)] text-left px-4 py-3 hover:bg-white/8 text-gray-200 flex items-center space-x-3 transition-all duration-300 ease-out group rounded-lg mx-2"
            >
              <div className="w-6 h-6 rounded-lg bg-gray-700/50 flex items-center justify-center group-hover:bg-emerald-500/20 transition-all duration-300 ease-out">
                <Plus className="h-4 w-4 text-gray-400 group-hover:text-emerald-400 transition-colors duration-300" />
              </div>
              <span className="text-gray-300 font-medium group-hover:text-white transition-colors duration-300">Create Work Item</span>
              <div className="ml-auto">
                <div className="w-1.5 h-1.5 bg-emerald-400 rounded-full opacity-0 group-hover:opacity-100 transition-all duration-300 ease-out"></div>
              </div>
            </button>
            
            <button
              onClick={() => {
                fitViewRef.current();
                setContextMenuPosition(null);
              }}
              className="w-[calc(100%-1rem)] text-left px-4 py-3 hover:bg-white/8 text-gray-200 flex items-center space-x-3 transition-all duration-300 ease-out group rounded-lg mx-2"
            >
              <div className="w-6 h-6 rounded-lg bg-gray-700/50 flex items-center justify-center group-hover:bg-blue-500/20 transition-all duration-300 ease-out">
                <svg className="w-4 h-4 text-gray-400 group-hover:text-blue-400 transition-colors duration-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <rect x="3" y="3" width="18" height="18" rx="2" ry="2" strokeWidth="2"/>
                  <path d="M9 9h6v6H9z" strokeWidth="2"/>
                </svg>
              </div>
              <span className="text-gray-300 font-medium group-hover:text-white transition-colors duration-300">Zoom to Fit</span>
              <div className="ml-auto">
                <div className="w-1.5 h-1.5 bg-blue-400 rounded-full opacity-0 group-hover:opacity-100 transition-all duration-300 ease-out"></div>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* Click outside handler for context menu */}
      {contextMenuPosition && (
        <div 
          className="fixed inset-0 z-[40]" 
          onClick={() => setContextMenuPosition(null)}
        />
      )}

      {/* Relationship Editor Window */}
      {/* Relationship editor: open exactly while an edge is being edited, so
          closing, Escape, or selecting something else closes it, and a type
          change or flip keeps it on the saved relationship. */}
      <RelationshipEditorWindow
        editingEdge={editingEdge}
        workItems={workItems}
        onClose={() => setEditingEdge(null)}
        onEdgeChange={(edge, previousId) => {
          setEditingEdge(prev => (prev && prev.edge.id === previousId ? { ...prev, edge } : prev));
          setSelectedEdge(prev => (prev?.id === previousId ? edge : prev));
        }}
        onDeleteEdge={() => setEditingEdge(null)}
        showSuccess={showSuccess}
        showError={showError}
      />


      {/* Work Item Details Modal */}
      {showNodeDetailsModal && selectedNode && (() => {
        // Always get fresh node data by ID from validatedNodes (synced with Apollo cache)
        const freshNode = validatedNodes.find(n => n.id === selectedNode.id) || selectedNode;
        return (
          <WorkItemDetailsModal
            isOpen={showNodeDetailsModal}
            onClose={() => {
              setShowNodeDetailsModal(false);
              setSelectedNode(null);
            }}
            node={freshNode}
            edges={validatedEdges}
            nodes={validatedNodes}
            undoStack={undoStack}
            onConnectToExisting={(node) => {
              setShowNodeDetailsModal(false);
              handleConnectToExistingNodes(node);
            }}
            onDisconnect={(node) => {
              setShowNodeDetailsModal(false);
              handleDisconnectNodes(node);
            }}
          />
        );
      })()}

      {/* Connect / Disconnect: opened from the item menu and from the details modal */}
      {canEditCurrentGraph && showConnectModal && selectedNode && (
        <ConnectWorkItemModal
          isOpen={showConnectModal}
          onClose={handleCloseConnectModal}
          sourceNode={{ id: selectedNode.id, title: selectedNode.title, type: selectedNode.type }}
          initialTab={connectModalInitialTab}
        />
      )}

      {/* Create Work Item Modal */}
      {showCreateNodeModal && (
        <CreateWorkItemModal
          isOpen={showCreateNodeModal}
          onClose={handleCloseCreateNodeModal}
          undoStack={undoStack}
          onSubmit={async (nodeData) => {
            // Handle node creation
            handleCloseCreateNodeModal();
          }}
        />
      )}

{/* Fullscreen toggle removed - fullscreen mode abandoned */}

    </div>
  );
}
