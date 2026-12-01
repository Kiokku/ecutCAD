import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Maximize2,
  ZoomIn,
  ZoomOut,
  Grid3X3,
  Eye,
  Ruler,
  Crosshair,
  Gauge,
  Filter,
  X,
  Sparkles,
  Combine,
  ArrowLeftRight,
  RotateCcw,
  RotateCw,
  FlipHorizontal2,
  FolderOpen,
  Group,
  LayoutGrid,
  Pencil,
  Ungroup,
  Check,
  AlertTriangle,
  Layers,
  Lock,
  EyeOff,
} from 'lucide-react';
import {
  computeEntitiesBounds,
  MAX_ARRAY_DIM,
  suggestArraySpacing,
  validateRectangularArrayParams,
} from '../cad/arrayOps';
import {
  BOOLEAN_OP_META,
  BooleanOpType,
  classifyPointInContour,
  ClosedContour,
  computeBooleanLoops,
  computeBooleanPreviewMetrics,
  ContourSegment,
  detectClosedContours,
  findContourByEntity,
  segmentStart,
} from '../cad/booleanOps';
import {
  computeConstraintFilterState,
  ConstraintFilterValue,
  describeConstraintFilter,
  DIMENSIONAL_FILTER_TYPES,
  formatConstraintFilterOptionLabel,
  GEOMETRIC_FILTER_TYPES,
  isConstraintTypeVisibleUnderFilter,
  isConstraintVisibleUnderFilter,
  isDimensionalConstraintFilter,
  isGeometricConstraintFilter,
  parseConstraintFilterSelectValue,
  serializeConstraintFilterValue,
} from '../cad/constraintFilter';
import { computeConstraintMarkers, MarkerCategory } from '../cad/constraintMarkers';
import { computeDocumentBounds } from '../cad/document';
import {
  computeDragTargets,
  DragActionKind,
  EdgeNormalAxis,
  extractSelectedClosedPolygons,
  findConnectedContourEntityIds,
  getConnectedEdgeNormalAxis,
  isPointInsideSelectedClosedPolygon,
  resolveEntityDragPlan,
} from '../cad/dragMode';
import {
  collectDragPointIdsForEntities,
  computeGroupBounds,
  expandSelectionByGroups,
  findGroupForEntity,
  findGroupsForPoint,
  getDocumentGroups,
  toggleEntityWithGroupAwareness,
} from '../cad/groups';
import {
  DEFAULT_LAYER_ID,
  getActiveLayer,
  getDocumentLayers,
  getEntityLayer,
  getHiddenAndLockedEntityCounts,
  isConstraintVisibleByLayers,
  isEntityLocked,
  isEntityVisible,
  isPointLocked,
  isPointVisible,
  LAYER_LINE_STYLE_META,
} from '../cad/layers';
import { computeSegmentAngleGeometry, dist, dot, pointToSegmentDist, Vec2 } from '../cad/math';
import {
  analyzeAngleConstraintVisual,
  AngleSwitchAction,
  computeDefaultRotatePivot,
  findVisualMismatchAngleConstraints,
  reflectPointAcrossLine,
  RotatePivotInfo,
} from '../cad/operations';
import { ANGLE_FLIP_SHORTCUT } from '../cad/shortcuts';
import { computeEntitiesInMarquee, mergeBoxSelection } from '../cad/selection';
import {
  computeExtendPreview,
  computeOffsetPreview,
  computeTrimPreview,
} from '../cad/sketchEditOps';
import { computeSmartRecommendations } from '../cad/smartRecommendations';
import {
  ArcEntity,
  CadConstraint,
  CadDocument,
  CadEntity,
  CircleEntity,
  CONSTRAINT_META,
  ConstraintId,
  ConstraintType,
  DofLevel,
  EntityId,
  GroupId,
  LineEntity,
  PointId,
  SolveResult,
  ToolMode,
} from '../cad/types';
import { CommandBar } from './CommandBar';

export interface CameraState {
  /** World X at canvas center */
  cx: number;
  /** World Y at canvas center */
  cy: number;
  /** Screen pixels per millimeter */
  scale: number;
}

interface DimensionHitBox {
  constraintId: ConstraintId;
  sx: number;
  sy: number;
  w: number;
  h: number;
}

interface ConstraintHitBox {
  constraintId: ConstraintId;
  sx: number;
  sy: number;
  r: number;
  tooltip: string;
  entities: EntityId[];
  points: PointId[];
}

interface SnapResult {
  x: number;
  y: number;
  pointId?: PointId;
  kind: 'NONE' | 'ENDPOINT' | 'MIDPOINT' | 'CENTER' | 'GRID';
}

interface CadCanvasProps {
  doc: CadDocument;
  solveResult: SolveResult;
  tool: ToolMode;
  dofViewEnabled: boolean;
  onToggleDofView: () => void;
  constraintFilter: ConstraintFilterValue;
  onChangeConstraintFilter: (next: ConstraintFilterValue) => void;
  selectedEntities: EntityId[];
  selectedPoints: PointId[];
  conflictEntityIds: EntityId[];
  diagnosticEntityIds: EntityId[];
  diagnosticPointIds: PointId[];
  hoveredConstraintId: ConstraintId | null;
  onHoverConstraint: (id: ConstraintId | null) => void;
  fitTrigger: number;
  chamferFirstLine: EntityId | null;
  onSelectEntities: (ids: EntityId[], points?: PointId[]) => void;
  onCreateLine: (p1: { x: number; y: number; existingId?: PointId }, p2: { x: number; y: number; existingId?: PointId }) => PointId | null;
  onCreateRect: (x1: number, y1: number, x2: number, y2: number) => void;
  onCreateCircle: (center: { x: number; y: number; existingId?: PointId }, radius: number) => void;
  onCreateArc: (center: { x: number; y: number; existingId?: PointId }, p1: Vec2, p2: Vec2, radius: number) => void;
  onCornerToolPick: (lineId: EntityId) => void;
  onDimensionToolPick: (entityId: EntityId) => void;
  onDragPoints: (
    targets: { pointId: PointId; x: number; y: number }[],
    isEnd: boolean,
    mode?: DragActionKind
  ) => void;
  onEditDimensionValue: (constraintId: ConstraintId, newValue: number) => void;
  onEditDimensionExpression?: (constraintId: ConstraintId, rawExpr: string) => void;
  onSwitchAngleMode: (constraintId: ConstraintId, action: AngleSwitchAction) => void;
  onApplySmartConstraint: (candidate: Omit<CadConstraint, 'id'>) => void;
  offsetDistance?: number;
  onChangeOffsetDistance?: (dist: number) => void;
  onTrimAtPoint?: (pt: Vec2, tolerance: number) => void;
  onExtendAtPoint?: (pt: Vec2, tolerance: number) => void;
  onOffsetEntity?: (
    entityId: EntityId,
    cursorPt: Vec2,
    distance: number,
    opts: { parametric: boolean; offsetContour: boolean }
  ) => void;
  onExecuteCommand?: (raw: string) => { ok: boolean; message: string };
  booleanOp: BooleanOpType;
  onChangeBooleanOp: (op: BooleanOpType) => void;
  booleanLivePreview: boolean;
  onToggleBooleanLivePreview: () => void;
  onApplyBoolean: (contourA: ClosedContour, contourB: ClosedContour, op: BooleanOpType) => void;
  onRotateEntities: (opts: {
    entityIds: EntityId[];
    pivot: Vec2;
    angleDeg: number;
    pivotLabel?: string;
  }) => void;
  onMirrorEntities: (opts: {
    entityIds: EntityId[];
    axisLineId: EntityId;
    createSymmetryConstraints: boolean;
  }) => void;
  onCreateMirrorAxis: (
    orientation: 'VERTICAL' | 'HORIZONTAL',
    targetEntityIds: EntityId[]
  ) => EntityId | null;
  onApplyRectangularArray: (opts: {
    entityIds: EntityId[];
    rows: number;
    cols: number;
    rowSpacing: number;
    colSpacing: number;
    createConstraints: boolean;
  }) => void;
  editingGroupId: GroupId | null;
  onEnterGroupEdit: (groupId: GroupId) => void;
  onExitGroupEdit: () => void;
  onUngroupGroup: (groupId: GroupId) => void;
  onRenameGroup: (groupId: GroupId, name: string) => void;
  onOpenLayersTab?: () => void;
  onLockedEntityAttempt?: (entityId: EntityId, layerName: string) => void;
  onExitToSelect?: () => void;
}

const DOF_PALETTE: Record<
  DofLevel,
  { stroke: string; halo: string; badgeBg: string; badgeBorder: string; badgeText: string }
> = {
  FULLY: {
    stroke: '#16A34A',
    halo: 'rgba(22, 163, 74, 0.16)',
    badgeBg: 'rgba(240, 253, 244, 0.94)',
    badgeBorder: '#86EFAC',
    badgeText: '#15803D',
  },
  PARTIAL: {
    stroke: '#D97706',
    halo: 'rgba(217, 119, 6, 0.18)',
    badgeBg: 'rgba(255, 251, 235, 0.94)',
    badgeBorder: '#FCD34D',
    badgeText: '#B45309',
  },
  HIGH: {
    stroke: '#DC2626',
    halo: 'rgba(220, 38, 38, 0.18)',
    badgeBg: 'rgba(254, 242, 242, 0.94)',
    badgeBorder: '#FCA5A5',
    badgeText: '#B91C1C',
  },
};

const NICE_GRID_STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200];

function computeGridStep(scale: number): { minorStep: number; majorStep: number } {
  const targetPx = 28;
  const rawStep = targetPx / Math.max(scale, 0.01);
  const minorStep = NICE_GRID_STEPS.find((s) => s >= rawStep) ?? 200;
  return { minorStep, majorStep: minorStep * 5 };
}

export const CadCanvas: React.FC<CadCanvasProps> = ({
  doc,
  solveResult,
  tool,
  dofViewEnabled,
  onToggleDofView,
  constraintFilter,
  onChangeConstraintFilter,
  selectedEntities,
  selectedPoints,
  conflictEntityIds,
  diagnosticEntityIds,
  diagnosticPointIds,
  hoveredConstraintId,
  onHoverConstraint,
  fitTrigger,
  chamferFirstLine,
  onSelectEntities,
  onCreateLine,
  onCreateRect,
  onCreateCircle,
  onCreateArc,
  onCornerToolPick,
  onDimensionToolPick,
  onDragPoints,
  onEditDimensionValue,
  onEditDimensionExpression,
  onSwitchAngleMode,
  onApplySmartConstraint,
  offsetDistance = 10,
  onChangeOffsetDistance,
  onTrimAtPoint,
  onExtendAtPoint,
  onOffsetEntity,
  onExecuteCommand,
  booleanOp,
  onChangeBooleanOp,
  booleanLivePreview,
  onToggleBooleanLivePreview,
  onApplyBoolean,
  onRotateEntities,
  onMirrorEntities,
  onCreateMirrorAxis,
  onApplyRectangularArray,
  editingGroupId,
  onEnterGroupEdit,
  onExitGroupEdit,
  onUngroupGroup,
  onRenameGroup,
  onOpenLayersTab,
  onLockedEntityAttempt,
  onExitToSelect,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [size, setSize] = useState({ width: 960, height: 640 });
  const [camera, setCamera] = useState<CameraState>({ cx: 0, cy: 0, scale: 3.4 });
  const [cursorWorld, setCursorWorld] = useState<Vec2>({ x: 0, y: 0 });
  const [showGrid, setShowGrid] = useState(true);
  const [showConstraints, setShowConstraints] = useState(true);
  const [showDimensions, setShowDimensions] = useState(true);
  const [snapEnabled, setSnapEnabled] = useState(true);

  const filterState = useMemo(
    () => computeConstraintFilterState(doc, constraintFilter),
    [doc, constraintFilter]
  );

  const mismatchedAngles = useMemo(
    () => findVisualMismatchAngleConstraints(doc),
    [doc]
  );

  const [hoveredEntityId, setHoveredEntityId] = useState<EntityId | null>(null);
  const [hoveredPointId, setHoveredPointId] = useState<PointId | null>(null);
  const [hoveredSelectCursor, setHoveredSelectCursor] = useState<
    'move' | 'ns-resize' | 'ew-resize' | 'pointer' | null
  >(null);
  const [activeDragMode, setActiveDragMode] = useState<DragActionKind | null>(null);
  const [hoveredMarkerTip, setHoveredMarkerTip] = useState<{
    sx: number;
    sy: number;
    text: string;
  } | null>(null);
  const [hoveredSmartRecId, setHoveredSmartRecId] = useState<string | null>(null);
  const [activeSnap, setActiveSnap] = useState<SnapResult | null>(null);
  const [renamingGroupHud, setRenamingGroupHud] = useState(false);
  const [groupHudName, setGroupHudName] = useState('');

  useEffect(() => {
    setRenamingGroupHud(false);
  }, [editingGroupId]);

  // Interactive drawing draft state
  const [lineStart, setLineStart] = useState<{ x: number; y: number; existingId?: PointId } | null>(null);
  const [rectStart, setRectStart] = useState<Vec2 | null>(null);
  const [circleCenter, setCircleCenter] = useState<{ x: number; y: number; existingId?: PointId } | null>(null);
  const [arcDraft, setArcDraft] = useState<{
    center: { x: number; y: number; existingId?: PointId };
    p1?: Vec2;
    radius?: number;
  } | null>(null);

  // Inline dimension editor popover state
  const [inlineDim, setInlineDim] = useState<{
    constraintId: ConstraintId;
    constraintType: ConstraintType;
    sx: number;
    sy: number;
    value: string;
    label: string;
    unit: string;
  } | null>(null);

  // OFFSET tool options
  const [offsetParametric, setOffsetParametric] = useState<boolean>(true);
  const [offsetContour, setOffsetContour] = useState<boolean>(false);

  // Live hover previews for TRIM / EXTEND / OFFSET
  const trimPreview = useMemo(() => {
    if (tool !== 'TRIM') return null;
    return computeTrimPreview(doc, cursorWorld, Math.max(4, 14 / camera.scale));
  }, [camera.scale, cursorWorld, doc, tool]);

  const extendPreview = useMemo(() => {
    if (tool !== 'EXTEND') return null;
    return computeExtendPreview(doc, cursorWorld, Math.max(4, 14 / camera.scale));
  }, [camera.scale, cursorWorld, doc, tool]);

  const offsetHoverTargetId = useMemo<EntityId | null>(() => {
    if (tool !== 'OFFSET') return null;
    if (hoveredEntityId && doc.entities[hoveredEntityId]) return hoveredEntityId;
    // Allow generous side-offset proximity so hovering slightly left/right/inside/outside still previews smoothly
    const maxDist = Math.max(24 / camera.scale, offsetDistance * 1.35);
    let bestId: EntityId | null = null;
    let bestDist = maxDist;
    for (const e of Object.values(doc.entities)) {
      if (!isEntityVisible(doc, e)) continue;
      let d = Infinity;
      if (e.type === 'LINE') {
        const a = doc.points[e.p1];
        const b = doc.points[e.p2];
        if (a && b) d = pointToSegmentDist(cursorWorld, a, b);
      } else {
        const c = doc.points[e.center];
        if (c) d = Math.abs(dist(cursorWorld, c) - e.radius);
      }
      if (d < bestDist) {
        bestDist = d;
        bestId = e.id;
      }
    }
    return bestId;
  }, [camera.scale, cursorWorld, doc, hoveredEntityId, offsetDistance, tool]);

  const offsetPreview = useMemo(() => {
    if (tool !== 'OFFSET' || !offsetHoverTargetId) return null;
    return computeOffsetPreview(doc, offsetHoverTargetId, cursorWorld, offsetDistance, offsetContour);
  }, [cursorWorld, doc, offsetContour, offsetDistance, offsetHoverTargetId, tool]);

  // Smart constraint recommendations when exactly 2 entities are selected
  const smartRecs = useMemo(() => {
    if (tool !== 'SELECT' || inlineDim || selectedEntities.length !== 2) return null;
    return computeSmartRecommendations(doc, selectedEntities);
  }, [doc, inlineDim, selectedEntities, tool]);

  useEffect(() => {
    setHoveredSmartRecId(null);
  }, [selectedEntities]);

  // Boolean tool closed-contour detection, selection (A/B), hover & live preview
  const closedContours = useMemo(
    () => (tool === 'BOOLEAN' ? detectClosedContours(doc) : []),
    [doc, tool]
  );
  const [booleanContourAId, setBooleanContourAId] = useState<string | null>(null);
  const [booleanContourBId, setBooleanContourBId] = useState<string | null>(null);
  const [hoveredBooleanContourId, setHoveredBooleanContourId] = useState<string | null>(null);

  useEffect(() => {
    if (tool !== 'BOOLEAN') {
      setBooleanContourAId(null);
      setBooleanContourBId(null);
      setHoveredBooleanContourId(null);
    }
  }, [tool]);

  // Clear stale contour IDs whenever the document changes (e.g. after apply or preset switch)
  useEffect(() => {
    if (booleanContourAId && !closedContours.some((c) => c.id === booleanContourAId)) {
      setBooleanContourAId(null);
    }
    if (booleanContourBId && !closedContours.some((c) => c.id === booleanContourBId)) {
      setBooleanContourBId(null);
    }
  }, [booleanContourAId, booleanContourBId, closedContours]);

  const booleanContourA = useMemo(
    () => closedContours.find((c) => c.id === booleanContourAId) ?? null,
    [booleanContourAId, closedContours]
  );
  const booleanContourB = useMemo(
    () => closedContours.find((c) => c.id === booleanContourBId) ?? null,
    [booleanContourBId, closedContours]
  );
  const hoveredBooleanContour = useMemo(
    () => closedContours.find((c) => c.id === hoveredBooleanContourId) ?? null,
    [closedContours, hoveredBooleanContourId]
  );

  const booleanPreview = useMemo(() => {
    if (tool !== 'BOOLEAN' || !booleanContourA) return null;
    const targetB =
      booleanContourB ??
      (booleanLivePreview && hoveredBooleanContour && hoveredBooleanContour.id !== booleanContourA.id
        ? hoveredBooleanContour
        : null);
    if (!targetB) return null;
    const computed = computeBooleanLoops(booleanContourA, targetB, booleanOp);
    return {
      targetB,
      locked: Boolean(booleanContourB),
      metrics: computed.ok && computed.loops.length > 0 ? computeBooleanPreviewMetrics(computed.loops) : null,
      ...computed,
    };
  }, [booleanContourA, booleanContourB, booleanLivePreview, booleanOp, hoveredBooleanContour, tool]);

  // Enter executes locked Boolean operation; Escape clears A/B selection before exiting
  useEffect(() => {
    if (tool !== 'BOOLEAN') return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Enter' && booleanContourA && booleanContourB && booleanPreview?.ok) {
        e.preventDefault();
        onApplyBoolean(booleanContourA, booleanContourB, booleanOp);
        setBooleanContourAId(null);
        setBooleanContourBId(null);
      } else if (e.key === 'Escape' && (booleanContourAId || booleanContourBId)) {
        e.preventDefault();
        e.stopPropagation();
        setBooleanContourAId(null);
        setBooleanContourBId(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [
    booleanContourA,
    booleanContourAId,
    booleanContourB,
    booleanContourBId,
    booleanOp,
    booleanPreview,
    onApplyBoolean,
    tool,
  ]);

  // Drag / pan refs
  const isPanningRef = useRef(false);
  const panStartRef = useRef<{ mx: number; my: number; cx: number; cy: number }>({
    mx: 0,
    my: 0,
    cx: 0,
    cy: 0,
  });
  const draggingRef = useRef<{
    pointIds: PointId[];
    origPositions: Record<PointId, Vec2>;
    startWorld: Vec2;
    mode: DragActionKind;
    normalAxis: EdgeNormalAxis | null;
    didDrag: boolean;
    deferredClickSelection: EntityId[] | null;
    clearSelectionOnClick: boolean;
  } | null>(null);
  const dimHitBoxesRef = useRef<DimensionHitBox[]>([]);
  const constraintHitBoxesRef = useRef<ConstraintHitBox[]>([]);

  // Rotate tool state (scope, smart pivot, angle input, interactive canvas drag)
  const [rotateScope, setRotateScope] = useState<'ALL' | 'SELECTED'>('ALL');
  const [manualRotatePivot, setManualRotatePivot] = useState<RotatePivotInfo | null>(null);
  const [rotatePickingPivot, setRotatePickingPivot] = useState(false);
  const [rotateAngleInput, setRotateAngleInput] = useState('30');
  const [rotatePreviewVisible, setRotatePreviewVisible] = useState(true);
  const [rotateHoveredPresetDeg, setRotateHoveredPresetDeg] = useState<number | null>(null);
  const [rotateDrag, setRotateDrag] = useState<{
    startAngleRad: number;
    currentAngleDeg: number;
    startWorld: Vec2;
    radiusPx: number;
  } | null>(null);

  const effectiveRotateEntityIds = useMemo(() => {
    if (rotateScope === 'SELECTED' && selectedEntities.length > 0) {
      return selectedEntities.filter(
        (id) => Boolean(doc.entities[id]) && isEntityVisible(doc, id) && !isEntityLocked(doc, id)
      );
    }
    return Object.keys(doc.entities).filter(
      (id) => isEntityVisible(doc, id) && !isEntityLocked(doc, id)
    );
  }, [doc, rotateScope, selectedEntities]);

  const activeRotatePivot = useMemo<RotatePivotInfo>(() => {
    if (manualRotatePivot) {
      if (manualRotatePivot.pointId && doc.points[manualRotatePivot.pointId]) {
        const pt = doc.points[manualRotatePivot.pointId];
        return { ...manualRotatePivot, x: pt.x, y: pt.y };
      }
      return manualRotatePivot;
    }
    return computeDefaultRotatePivot(doc, effectiveRotateEntityIds, selectedPoints);
  }, [doc, effectiveRotateEntityIds, manualRotatePivot, selectedPoints]);

  // Mirror tool state (source entities, symmetry axis line, pick step, parametric toggle)
  const [mirrorSourceIds, setMirrorSourceIds] = useState<EntityId[]>([]);
  const [mirrorAxisId, setMirrorAxisId] = useState<EntityId | null>(null);
  const [mirrorPickStep, setMirrorPickStep] = useState<'ENTITIES' | 'AXIS'>('ENTITIES');
  const [mirrorParametric, setMirrorParametric] = useState<boolean>(true);
  const [hoveredMirrorAxisId, setHoveredMirrorAxisId] = useState<EntityId | null>(null);

  const validMirrorAxisId = useMemo<EntityId | null>(() => {
    if (!mirrorAxisId) return null;
    const ent = doc.entities[mirrorAxisId];
    return ent && ent.type === 'LINE' ? mirrorAxisId : null;
  }, [doc.entities, mirrorAxisId]);

  const validMirrorSourceIds = useMemo<EntityId[]>(() => {
    return mirrorSourceIds.filter(
      (id) => id !== validMirrorAxisId && Boolean(doc.entities[id])
    );
  }, [doc.entities, mirrorSourceIds, validMirrorAxisId]);

  const previewMirrorAxisId = useMemo<EntityId | null>(() => {
    if (tool !== 'MIRROR') return null;
    if (validMirrorAxisId) return validMirrorAxisId;
    if (
      hoveredMirrorAxisId &&
      doc.entities[hoveredMirrorAxisId]?.type === 'LINE' &&
      (mirrorPickStep === 'AXIS' ||
        (validMirrorSourceIds.length > 0 && Boolean(doc.entities[hoveredMirrorAxisId]?.construction)))
    ) {
      return hoveredMirrorAxisId;
    }
    return null;
  }, [doc.entities, hoveredMirrorAxisId, mirrorPickStep, tool, validMirrorAxisId, validMirrorSourceIds.length]);

  // Rectangular Matrix Array tool state
  const [arraySourceIds, setArraySourceIds] = useState<EntityId[]>([]);
  const [arrayRowsInput, setArrayRowsInput] = useState<string>('2');
  const [arrayColsInput, setArrayColsInput] = useState<string>('3');
  const [arrayColSpacingInput, setArrayColSpacingInput] = useState<string>('30');
  const [arrayRowSpacingInput, setArrayRowSpacingInput] = useState<string>('30');
  const [arrayParametric, setArrayParametric] = useState<boolean>(true);

  const validArraySourceIds = useMemo<EntityId[]>(() => {
    return arraySourceIds.filter((id) => Boolean(doc.entities[id]));
  }, [arraySourceIds, doc.entities]);

  const parsedArrayParams = useMemo(() => {
    const rows = Number.parseInt(arrayRowsInput, 10);
    const cols = Number.parseInt(arrayColsInput, 10);
    const colSpacing = Number.parseFloat(arrayColSpacingInput);
    const rowSpacing = Number.parseFloat(arrayRowSpacingInput);
    return { rows, cols, colSpacing, rowSpacing };
  }, [arrayColsInput, arrayColSpacingInput, arrayRowSpacingInput, arrayRowsInput]);

  const arrayValidation = useMemo(
    () =>
      validateRectangularArrayParams(doc, {
        entityIds: validArraySourceIds,
        rows: parsedArrayParams.rows,
        cols: parsedArrayParams.cols,
        colSpacing: parsedArrayParams.colSpacing,
        rowSpacing: parsedArrayParams.rowSpacing,
      }),
    [doc, parsedArrayParams, validArraySourceIds]
  );

  // Marquee (box) selection state for SELECT, MIRROR, and ARRAY tools
  const [marqueeBox, setMarqueeBox] = useState<{
    target: 'SELECT' | 'MIRROR' | 'ARRAY';
    startScreen: Vec2;
    currentScreen: Vec2;
    startWorld: Vec2;
    currentWorld: Vec2;
    additive: boolean;
    active: boolean;
  } | null>(null);

  const marqueePreview = useMemo(() => {
    if (!marqueeBox || !marqueeBox.active) return null;
    const raw = computeEntitiesInMarquee(doc, marqueeBox.startWorld, marqueeBox.currentWorld, {
      excludeEntityIds:
        marqueeBox.target === 'MIRROR' && validMirrorAxisId ? [validMirrorAxisId] : undefined,
      excludeLocked: marqueeBox.target === 'SELECT',
    });
    if (marqueeBox.target === 'SELECT') {
      const expanded = expandSelectionByGroups(doc, raw.entityIds, editingGroupId).filter(
        (id) => isEntityVisible(doc, id) && !isEntityLocked(doc, id)
      );
      return {
        ...raw,
        entityIds: expanded,
      };
    }
    return raw;
  }, [doc, editingGroupId, marqueeBox, validMirrorAxisId]);

  const commitMarquee = useCallback(() => {
    if (!marqueeBox) return;
    if (marqueeBox.active && marqueePreview) {
      if (marqueeBox.target === 'SELECT') {
        const nextIds = mergeBoxSelection(
          selectedEntities,
          marqueePreview.entityIds,
          marqueeBox.additive
        );
        onSelectEntities(nextIds, marqueeBox.additive ? selectedPoints : []);
      } else if (marqueeBox.target === 'MIRROR') {
        setMirrorSourceIds((prev) =>
          mergeBoxSelection(prev, marqueePreview.entityIds, marqueeBox.additive)
        );
      } else if (marqueeBox.target === 'ARRAY') {
        setArraySourceIds((prev) => {
          const next = mergeBoxSelection(prev, marqueePreview.entityIds, marqueeBox.additive);
          if (prev.length === 0 && next.length > 0) {
            const suggested = suggestArraySpacing(doc, next);
            setArrayColSpacingInput(String(suggested.colSpacing));
            setArrayRowSpacingInput(String(suggested.rowSpacing));
          }
          return next;
        });
      }
    } else if (marqueeBox.target === 'SELECT' && !marqueeBox.additive) {
      // Plain click on empty canvas space clears selection; if outside edited group bounds, also exit edit mode
      onSelectEntities([], []);
      if (editingGroupId) {
        const bounds = computeGroupBounds(doc, editingGroupId);
        const margin = 16 / Math.max(camera.scale, 0.1);
        const pt = marqueeBox.startWorld;
        const insideEditedGroup =
          bounds !== null &&
          pt.x >= bounds.minX - margin &&
          pt.x <= bounds.maxX + margin &&
          pt.y >= bounds.minY - margin &&
          pt.y <= bounds.maxY + margin;
        if (!insideEditedGroup) {
          onExitGroupEdit();
        }
      }
    }
    setMarqueeBox(null);
  }, [
    camera.scale,
    doc,
    editingGroupId,
    marqueeBox,
    marqueePreview,
    onExitGroupEdit,
    onSelectEntities,
    selectedEntities,
    selectedPoints,
  ]);

  const commitMarqueeRef = useRef(commitMarquee);
  commitMarqueeRef.current = commitMarquee;

  // Commit marquee reliably even if mouse is released outside canvas bounds
  useEffect(() => {
    if (!marqueeBox) return;
    const onWinMouseUp = () => {
      commitMarqueeRef.current();
    };
    window.addEventListener('mouseup', onWinMouseUp);
    return () => window.removeEventListener('mouseup', onWinMouseUp);
  }, [Boolean(marqueeBox)]);

  useEffect(() => {
    setManualRotatePivot(null);
    setMirrorSourceIds([]);
    setMirrorAxisId(null);
    setHoveredMirrorAxisId(null);
    setArraySourceIds([]);
    setMarqueeBox(null);
  }, [doc.id]);

  // Reset in-progress draft when tool changes
  useEffect(() => {
    setLineStart(null);
    setRectStart(null);
    setCircleCenter(null);
    setArcDraft(null);
    setRotateDrag(null);
    setRotatePickingPivot(false);
    setRotateHoveredPresetDeg(null);
    setHoveredMirrorAxisId(null);
    setMarqueeBox(null);
    if (tool === 'ROTATE') {
      setRotateScope(selectedEntities.length > 0 ? 'SELECTED' : 'ALL');
      setRotatePreviewVisible(true);
    } else {
      setManualRotatePivot(null);
    }
    if (tool === 'MIRROR') {
      const validSel = selectedEntities.filter((id) => Boolean(doc.entities[id]));
      const selConstructionLines = validSel.filter(
        (id) => doc.entities[id]?.type === 'LINE' && Boolean(doc.entities[id]?.construction)
      );
      const selSolid = validSel.filter((id) => !selConstructionLines.includes(id));

      let initSources: EntityId[] = [];
      let initAxis: EntityId | null = null;

      if (selSolid.length > 0) {
        initSources = selSolid;
        if (selConstructionLines.length >= 1) {
          initAxis = selConstructionLines[0];
        }
      } else if (validSel.length > 0) {
        // Only construction line(s) selected: treat first as axis if single, else as sources
        if (selConstructionLines.length === 1 && validSel.length === 1) {
          initAxis = selConstructionLines[0];
        } else {
          initSources = validSel;
        }
      }

      // If no axis picked yet and the sketch has exactly one construction line, pre-select it
      if (!initAxis) {
        const allConstructionLines = Object.values(doc.entities).filter(
          (e) => e.type === 'LINE' && Boolean(e.construction) && !initSources.includes(e.id)
        );
        if (allConstructionLines.length === 1) {
          initAxis = allConstructionLines[0].id;
        }
      }

      setMirrorSourceIds(initSources);
      setMirrorAxisId(initAxis);
      setMirrorPickStep(initSources.length > 0 && !initAxis ? 'AXIS' : 'ENTITIES');
    } else {
      setMirrorSourceIds([]);
      setMirrorAxisId(null);
    }

    if (tool === 'ARRAY') {
      const validSel = selectedEntities.filter((id) => Boolean(doc.entities[id]));
      setArraySourceIds(validSel);
      if (validSel.length > 0) {
        const suggested = suggestArraySpacing(doc, validSel);
        setArrayColSpacingInput(String(suggested.colSpacing));
        setArrayRowSpacingInput(String(suggested.rowSpacing));
      }
    } else {
      setArraySourceIds([]);
    }
  }, [tool]);

  // Enter executes Mirror when ready; Escape clears Mirror selections before exiting
  useEffect(() => {
    if (tool !== 'MIRROR') return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Enter' && validMirrorSourceIds.length > 0 && validMirrorAxisId) {
        e.preventDefault();
        onMirrorEntities({
          entityIds: validMirrorSourceIds,
          axisLineId: validMirrorAxisId,
          createSymmetryConstraints: mirrorParametric,
        });
        setMirrorSourceIds([]);
        setMirrorPickStep('ENTITIES');
      } else if (e.key === 'Escape' && (validMirrorAxisId || validMirrorSourceIds.length > 0)) {
        e.preventDefault();
        e.stopPropagation();
        if (validMirrorAxisId) {
          setMirrorAxisId(null);
        } else {
          setMirrorSourceIds([]);
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [mirrorParametric, onMirrorEntities, tool, validMirrorAxisId, validMirrorSourceIds]);

  // Enter executes Rectangular Matrix Array when valid; Escape clears source selection before exiting
  useEffect(() => {
    if (tool !== 'ARRAY') return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Enter' && arrayValidation.ok) {
        e.preventDefault();
        onApplyRectangularArray({
          entityIds: arrayValidation.validEntityIds,
          rows: parsedArrayParams.rows,
          cols: parsedArrayParams.cols,
          rowSpacing: parsedArrayParams.rowSpacing,
          colSpacing: parsedArrayParams.colSpacing,
          createConstraints: arrayParametric,
        });
      } else if (e.key === 'Escape' && validArraySourceIds.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        setArraySourceIds([]);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [
    arrayParametric,
    arrayValidation,
    onApplyRectangularArray,
    parsedArrayParams,
    tool,
    validArraySourceIds.length,
  ]);

  // Escape cancels active drawing chain first; if no draft is active, returns to SELECT tool
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (marqueeBox) {
          setMarqueeBox(null);
        } else if (rotateDrag || rotatePickingPivot) {
          setRotateDrag(null);
          setRotatePickingPivot(false);
        } else if (lineStart || rectStart || circleCenter || arcDraft || inlineDim) {
          setLineStart(null);
          setRectStart(null);
          setCircleCenter(null);
          setArcDraft(null);
          setInlineDim(null);
        } else if (tool !== 'SELECT') {
          onExitToSelect?.();
        } else if (editingGroupId) {
          onExitGroupEdit();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    arcDraft,
    circleCenter,
    editingGroupId,
    inlineDim,
    lineStart,
    marqueeBox,
    onExitGroupEdit,
    onExitToSelect,
    rectStart,
    rotateDrag,
    rotatePickingPivot,
    tool,
  ]);

  // Measure container via ResizeObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Fit viewport to document bounds
  const fitToDocument = useCallback(() => {
    const b = computeDocumentBounds(doc);
    const w = Math.max(40, b.maxX - b.minX);
    const h = Math.max(40, b.maxY - b.minY);
    const padX = Math.max(120, size.width * 0.24);
    const padY = Math.max(120, size.height * 0.24);
    const scaleX = (size.width - padX) / w;
    const scaleY = (size.height - padY) / h;
    const nextScale = Math.max(0.4, Math.min(12, Math.min(scaleX, scaleY)));
    setCamera({
      cx: (b.minX + b.maxX) / 2,
      cy: (b.minY + b.maxY) / 2,
      scale: nextScale,
    });
  }, [doc, size.width, size.height]);

  useEffect(() => {
    fitToDocument();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitTrigger, size.width > 0 && size.height > 0]);

  // Coordinate conversions (CAD world is Y-up in mm)
  const worldToScreen = useCallback(
    (wx: number, wy: number): Vec2 => ({
      x: size.width / 2 + (wx - camera.cx) * camera.scale,
      y: size.height / 2 - (wy - camera.cy) * camera.scale,
    }),
    [camera, size]
  );

  const screenToWorld = useCallback(
    (sx: number, sy: number): Vec2 => ({
      x: camera.cx + (sx - size.width / 2) / camera.scale,
      y: camera.cy - (sy - size.height / 2) / camera.scale,
    }),
    [camera, size]
  );

  // Snap cursor to vertices, midpoints, circle centers, or grid
  const computeSnap = useCallback(
    (rawWorld: Vec2): SnapResult => {
      if (!snapEnabled) return { x: rawWorld.x, y: rawWorld.y, kind: 'NONE' };
      const snapTolWorld = 11 / camera.scale;

      // 1. Existing visible vertices / centers (visible locked vertices remain snappable for drafting reference)
      let bestDist = snapTolWorld;
      let bestPt: SnapResult | null = null;
      for (const pt of Object.values(doc.points)) {
        if (!isPointVisible(doc, pt.id)) continue;
        const d = dist(rawWorld, pt);
        if (d < bestDist) {
          bestDist = d;
          bestPt = { x: pt.x, y: pt.y, pointId: pt.id, kind: 'ENDPOINT' };
        }
      }
      if (bestPt) return bestPt;

      // 2. Visible line midpoints
      for (const e of Object.values(doc.entities)) {
        if (!isEntityVisible(doc, e)) continue;
        if (e.type === 'LINE') {
          const a = doc.points[e.p1];
          const b = doc.points[e.p2];
          if (!a || !b) continue;
          const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          if (dist(rawWorld, mid) < snapTolWorld) {
            return { x: mid.x, y: mid.y, kind: 'MIDPOINT' };
          }
        }
      }

      // 3. Adaptive grid snap (5mm)
      const gridStep = camera.scale > 4 ? 5 : 10;
      const gx = Math.round(rawWorld.x / gridStep) * gridStep;
      const gy = Math.round(rawWorld.y / gridStep) * gridStep;
      if (Math.hypot(rawWorld.x - gx, rawWorld.y - gy) < 7 / camera.scale) {
        return { x: gx, y: gy, kind: 'GRID' };
      }

      return { x: rawWorld.x, y: rawWorld.y, kind: 'NONE' };
    },
    [camera.scale, doc, snapEnabled]
  );

  // Hit-test constraint markers, dimension boxes, points, and entities under screen position
  const hitTest = useCallback(
    (
      sx: number,
      sy: number
    ): {
      pointId: PointId | null;
      entityId: EntityId | null;
      dimId: ConstraintId | null;
      markerBox: ConstraintHitBox | null;
    } => {
      // Check dimension callout boxes first
      for (const box of dimHitBoxesRef.current) {
        if (
          sx >= box.sx - box.w / 2 &&
          sx <= box.sx + box.w / 2 &&
          sy >= box.sy - box.h / 2 &&
          sy <= box.sy + box.h / 2
        ) {
          return { pointId: null, entityId: null, dimId: box.constraintId, markerBox: null };
        }
      }

      // Check geometric constraint micro-icons
      for (const mbox of constraintHitBoxesRef.current) {
        if (Math.hypot(sx - mbox.sx, sy - mbox.sy) <= mbox.r + 2) {
          return { pointId: null, entityId: null, dimId: null, markerBox: mbox };
        }
      }

      const w = screenToWorld(sx, sy);
      const ptTol = 9 / camera.scale;
      let hitPt: PointId | null = null;
      let bestPtDist = ptTol;
      for (const p of Object.values(doc.points)) {
        if (!isPointVisible(doc, p.id)) continue;
        const d = dist(w, p);
        if (d < bestPtDist) {
          bestPtDist = d;
          hitPt = p.id;
        }
      }

      const entTol = 8 / camera.scale;
      let hitEnt: EntityId | null = null;
      let bestEntDist = entTol;
      for (const e of Object.values(doc.entities)) {
        if (!isEntityVisible(doc, e)) continue;
        let d = Infinity;
        if (e.type === 'LINE') {
          const a = doc.points[e.p1];
          const b = doc.points[e.p2];
          if (a && b) d = pointToSegmentDist(w, a, b);
        } else if (e.type === 'CIRCLE') {
          const c = doc.points[e.center];
          if (c) d = Math.abs(dist(w, c) - e.radius);
        } else if (e.type === 'ARC') {
          const c = doc.points[e.center];
          const p1 = doc.points[e.p1];
          const p2 = doc.points[e.p2];
          if (c && p1 && p2) {
            const radDist = Math.abs(dist(w, c) - e.radius);
            // Check angular range
            const a1 = Math.atan2(p1.y - c.y, p1.x - c.x);
            const a2 = Math.atan2(p2.y - c.y, p2.x - c.x);
            const ap = Math.atan2(w.y - c.y, w.x - c.x);
            const norm = (ang: number) => ((ang % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
            const s = norm(e.ccw ? a1 : a2);
            const en = norm(e.ccw ? a2 : a1);
            const p = norm(ap);
            const inSpan = s <= en ? p >= s - 0.12 && p <= en + 0.12 : p >= s - 0.12 || p <= en + 0.12;
            if (inSpan) d = radDist;
          }
        }
        if (d < bestEntDist) {
          bestEntDist = d;
          hitEnt = e.id;
        }
      }

      return { pointId: hitPt, entityId: hitEnt, dimId: null, markerBox: null };
    },
    [camera.scale, doc, screenToWorld]
  );

  // Render entire CAD scene onto HiDPI Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(size.width * dpr);
    canvas.height = Math.floor(size.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Crisp light engineering blueprint drafting paper background
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(0, 0, size.width, size.height);

    // 2. Precision Engineering Grid (with major-axis coordinate alignment ticks)
    if (showGrid) {
      const { minorStep, majorStep } = computeGridStep(camera.scale);

      const topLeft = screenToWorld(0, 0);
      const botRight = screenToWorld(size.width, size.height);
      const xStart = Math.floor(topLeft.x / minorStep) * minorStep;
      const xEnd = Math.ceil(botRight.x / minorStep) * minorStep;
      const yStart = Math.floor(botRight.y / minorStep) * minorStep;
      const yEnd = Math.ceil(topLeft.y / minorStep) * minorStep;

      ctx.lineWidth = 1;
      for (let x = xStart; x <= xEnd; x += minorStep) {
        const sx = Math.round(worldToScreen(x, 0).x) + 0.5;
        const isMajor = Math.abs(x % majorStep) < 1e-6;
        ctx.strokeStyle = isMajor ? '#DCE3ED' : '#EFF3F8';
        ctx.beginPath();
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, size.height);
        ctx.stroke();
      }
      for (let y = yStart; y <= yEnd; y += minorStep) {
        const sy = Math.round(worldToScreen(0, y).y) + 0.5;
        const isMajor = Math.abs(y % majorStep) < 1e-6;
        ctx.strokeStyle = isMajor ? '#DCE3ED' : '#EFF3F8';
        ctx.beginPath();
        ctx.moveTo(0, sy);
        ctx.lineTo(size.width, sy);
        ctx.stroke();
      }

      // Origin axes (X = red tint, Y = emerald tint, subtle hairline)
      const origin = worldToScreen(0, 0);
      ctx.strokeStyle = 'rgba(220, 38, 38, 0.24)';
      ctx.beginPath();
      ctx.moveTo(0, origin.y);
      ctx.lineTo(size.width, origin.y);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(22, 163, 74, 0.24)';
      ctx.beginPath();
      ctx.moveTo(origin.x, 0);
      ctx.lineTo(origin.x, size.height);
      ctx.stroke();

      // Subtle coordinate tick labels at major grid intervals along X/Y axes
      ctx.save();
      ctx.fillStyle = '#94A3B8';
      ctx.font = '500 9.5px "IBM Plex Mono", monospace';
      const xAxisLabelY = Math.min(Math.max(origin.y + 11, 56), size.height - 34);
      const yAxisLabelX = Math.min(Math.max(origin.x + 6, 10), size.width - 42);

      const xMajorStart = Math.floor(topLeft.x / majorStep) * majorStep;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let x = xMajorStart; x <= xEnd; x += majorStep) {
        if (Math.abs(x) < 1e-6) continue;
        const sx = worldToScreen(x, 0).x;
        if (sx < 28 || sx > size.width - 28) continue;
        ctx.fillText(String(Math.round(x)), sx, xAxisLabelY);
      }

      const yMajorStart = Math.floor(botRight.y / majorStep) * majorStep;
      ctx.textAlign = 'left';
      for (let y = yMajorStart; y <= yEnd; y += majorStep) {
        if (Math.abs(y) < 1e-6) continue;
        const sy = worldToScreen(0, y).y;
        if (sy < 54 || sy > size.height - 34) continue;
        ctx.fillText(String(Math.round(y)), yAxisLabelX, sy);
      }
      ctx.restore();

      // Origin triad marker
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(origin.x, origin.y);
      ctx.lineTo(origin.x + 22, origin.y);
      ctx.moveTo(origin.x, origin.y);
      ctx.lineTo(origin.x, origin.y - 22);
      ctx.stroke();

      ctx.fillStyle = '#64748B';
      ctx.font = '600 10px "IBM Plex Mono", monospace';
      ctx.fillText('X', origin.x + 25, origin.y + 3);
      ctx.fillText('Y', origin.x - 3, origin.y - 26);
    }

    // Entities highlighted by hovering a constraint in inspector
    const hoveredConstraint = hoveredConstraintId ? doc.constraints[hoveredConstraintId] : null;
    const hoveredConstraintEnts = new Set<EntityId>(hoveredConstraint?.entities ?? []);
    const conflictSet = new Set<EntityId>(conflictEntityIds);
    const diagnosticEntSet = new Set<EntityId>(diagnosticEntityIds);
    const diagnosticPtSet = new Set<PointId>(diagnosticPointIds);
    const selectedSet = new Set<EntityId>(selectedEntities);
    const allGroups = getDocumentGroups(doc);
    const activeEditGroup = editingGroupId ? doc.groups?.[editingGroupId] ?? null : null;
    const editingGroupMemberSet = activeEditGroup ? new Set<EntityId>(activeEditGroup.entityIds) : null;
    const hoveredGroup =
      hoveredEntityId && tool === 'SELECT' ? findGroupForEntity(doc, hoveredEntityId) : null;
    const hoveredGroupMemberSet =
      hoveredGroup && hoveredGroup.id !== editingGroupId
        ? new Set<EntityId>(hoveredGroup.entityIds)
        : null;

    // 2.4 Subtle translucent interior fill for selected closed polygons (visual affordance for rigid interior drag)
    if (tool === 'SELECT' && selectedEntities.length >= 3) {
      const selectedPolys = extractSelectedClosedPolygons(doc, selectedEntities);
      for (const poly of selectedPolys) {
        if (poly.length < 3) continue;
        ctx.save();
        ctx.beginPath();
        const first = worldToScreen(poly[0].x, poly[0].y);
        ctx.moveTo(first.x, first.y);
        for (let i = 1; i < poly.length; i++) {
          const p = worldToScreen(poly[i].x, poly[i].y);
          ctx.lineTo(p.x, p.y);
        }
        ctx.closePath();
        ctx.fillStyle = 'rgba(37, 99, 235, 0.055)';
        ctx.fill();
        ctx.restore();
      }
    }

    // 2.5 Draw Entity Group Bounding Frames & Unit Badges
    if (allGroups.length > 0) {
      for (const grp of allGroups) {
        if (!grp.entityIds.some((id) => isEntityVisible(doc, id))) continue;
        const bounds = computeGroupBounds(doc, grp.id);
        if (!bounds) continue;
        const tl = worldToScreen(bounds.minX, bounds.maxY);
        const br = worldToScreen(bounds.maxX, bounds.minY);
        const pad = 11;
        const rx = tl.x - pad;
        const ry = tl.y - pad;
        const rw = Math.max(16, br.x - tl.x + pad * 2);
        const rh = Math.max(16, br.y - tl.y + pad * 2);

        const isEditingGrp = editingGroupId === grp.id;
        const isArrayGrp = Boolean(grp.arrayMeta);
        const isGroupSelected = grp.entityIds.some((id) => selectedSet.has(id));
        const isGroupHovered = hoveredGroup?.id === grp.id;
        const isDimmedByOtherEdit = Boolean(editingGroupMemberSet && !isEditingGrp);

        ctx.save();
        if (isDimmedByOtherEdit) ctx.globalAlpha = 0.25;

        if (isEditingGrp) {
          ctx.fillStyle = 'rgba(79, 70, 229, 0.045)';
          ctx.fillRect(rx, ry, rw, rh);
          ctx.strokeStyle = '#4F46E5';
          ctx.lineWidth = 1.8;
          ctx.setLineDash([6, 4]);
          ctx.strokeRect(rx + 0.5, ry + 0.5, rw, rh);
          ctx.setLineDash([]);
        } else if (isGroupSelected) {
          ctx.fillStyle = isArrayGrp ? 'rgba(2, 132, 199, 0.055)' : 'rgba(13, 148, 136, 0.05)';
          ctx.fillRect(rx, ry, rw, rh);
          ctx.strokeStyle = isArrayGrp ? '#0284C7' : '#0D9488';
          ctx.lineWidth = 1.4;
          ctx.setLineDash([5, 4]);
          ctx.strokeRect(rx + 0.5, ry + 0.5, rw, rh);
          ctx.setLineDash([]);

          // Crisp corner brackets to indicate logical unit lock
          const arm = 7;
          ctx.strokeStyle = isArrayGrp ? '#0369A1' : '#0F766E';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(rx, ry + arm);
          ctx.lineTo(rx, ry);
          ctx.lineTo(rx + arm, ry);
          ctx.moveTo(rx + rw - arm, ry);
          ctx.lineTo(rx + rw, ry);
          ctx.lineTo(rx + rw, ry + arm);
          ctx.moveTo(rx + rw, ry + rh - arm);
          ctx.lineTo(rx + rw, ry + rh);
          ctx.lineTo(rx + rw - arm, ry + rh);
          ctx.moveTo(rx + arm, ry + rh);
          ctx.lineTo(rx, ry + rh);
          ctx.lineTo(rx, ry + rh - arm);
          ctx.stroke();
        } else if (isGroupHovered) {
          ctx.fillStyle = isArrayGrp ? 'rgba(2, 132, 199, 0.035)' : 'rgba(13, 148, 136, 0.03)';
          ctx.fillRect(rx, ry, rw, rh);
          ctx.strokeStyle = isArrayGrp ? 'rgba(2, 132, 199, 0.65)' : 'rgba(13, 148, 136, 0.65)';
          ctx.lineWidth = 1.25;
          ctx.setLineDash([4, 4]);
          ctx.strokeRect(rx + 0.5, ry + 0.5, rw, rh);
          ctx.setLineDash([]);
        } else {
          ctx.strokeStyle = isArrayGrp ? 'rgba(3, 105, 161, 0.34)' : 'rgba(15, 118, 110, 0.28)';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.strokeRect(rx + 0.5, ry + 0.5, rw, rh);
          ctx.setLineDash([]);
        }

        // Group badge anchored cleanly above the top-left corner of the frame
        const prefix = isArrayGrp ? '⊞ ' : '';
        const badgeText = isEditingGrp
          ? `编辑中 · ${prefix}${grp.name} (${grp.entityIds.length})`
          : isGroupSelected
            ? `${prefix}${grp.name} (${grp.entityIds.length}) · 双击编辑`
            : `${prefix}${grp.name} (${grp.entityIds.length})`;
        ctx.font = '600 10px "IBM Plex Sans", system-ui, sans-serif';
        const tw = ctx.measureText(badgeText).width + 10;
        const th = 17;
        const bx = Math.min(Math.max(rx, 8), Math.max(8, size.width - tw - 8));
        const by = ry - th - 3 >= 48 ? ry - th - 3 : Math.min(ry + 4, size.height - th - 48);

        ctx.fillStyle = isEditingGrp
          ? '#4F46E5'
          : isGroupSelected
            ? isArrayGrp
              ? '#0369A1'
              : '#0F766E'
            : isGroupHovered
              ? isArrayGrp
                ? 'rgba(240, 249, 255, 0.96)'
                : 'rgba(240, 253, 250, 0.96)'
              : 'rgba(248, 250, 252, 0.9)';
        ctx.strokeStyle = isEditingGrp
          ? '#4F46E5'
          : isGroupSelected
            ? isArrayGrp
              ? '#0369A1'
              : '#0F766E'
            : isArrayGrp
              ? 'rgba(2, 132, 199, 0.48)'
              : 'rgba(13, 148, 136, 0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bx, by, tw, th, 3.5);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = isEditingGrp || isGroupSelected ? '#FFFFFF' : isArrayGrp ? '#0369A1' : '#0F766E';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeText, bx + 5, by + th / 2 + 0.5);
        ctx.restore();
      }
    }

    // Helper to draw a compact DOF count micro-badge when DOF View is active
    const drawDofTag = (x: number, y: number, remaining: number, level: DofLevel) => {
      const pal = DOF_PALETTE[level];
      const text = `${remaining} DOF`;
      ctx.save();
      ctx.setLineDash([]);
      ctx.font = '600 9.5px "IBM Plex Mono", monospace';
      const tw = ctx.measureText(text).width + 8;
      const th = 14;
      ctx.fillStyle = pal.badgeBg;
      ctx.strokeStyle = pal.badgeBorder;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(x - tw / 2, y - th / 2, tw, th, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = pal.badgeText;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, x, y + 0.5);
      ctx.restore();
    };

    // 3. Draw CAD Entities (respecting Layer visibility, colors, line styles, and lock dimming)
    for (const e of Object.values(doc.entities)) {
      if (!isEntityVisible(doc, e)) continue;
      const entLayer = getEntityLayer(doc, e);
      const isLayerLocked = entLayer.locked;
      const isSelected = selectedSet.has(e.id) || chamferFirstLine === e.id;
      const isConflict = conflictSet.has(e.id);
      const isConstraintHovered = hoveredConstraintEnts.has(e.id);
      const isHovered =
        hoveredEntityId === e.id || Boolean(hoveredGroupMemberSet?.has(e.id));
      const isFully = solveResult.entityStatus[e.id] === 'FULLY';
      const dofInfo = solveResult.entityDof[e.id];
      const dofPal = dofInfo ? DOF_PALETTE[dofInfo.level] : DOF_PALETTE.HIGH;

      const isFilterMatch = filterState.isActive && filterState.matchingEntityIds.has(e.id);
      const isDimmedByGroupEdit =
        Boolean(editingGroupMemberSet && !editingGroupMemberSet.has(e.id)) &&
        !isSelected &&
        !isConflict;
      const isDimmedByFilter =
        (filterState.isActive && !isFilterMatch && !isSelected && !isConflict) ||
        isDimmedByGroupEdit;
      const isDiagnostic = !filterState.isActive && diagnosticEntSet.has(e.id);

      let strokeColor = dofViewEnabled
        ? dofPal.stroke
        : entLayer.id !== DEFAULT_LAYER_ID
          ? entLayer.color
          : isFully
            ? '#0F172A'
            : '#2563EB';
      let lineWidth = dofViewEnabled ? 2.5 : entLayer.lineWidth;

      if (e.construction && !dofViewEnabled && entLayer.id === DEFAULT_LAYER_ID) {
        strokeColor = '#64748B';
        lineWidth = 1.2;
      } else if (e.construction && dofViewEnabled) {
        lineWidth = 1.7;
      }
      if (isDiagnostic) {
        if (!dofViewEnabled) strokeColor = '#D97706';
        lineWidth = 2.9;
      }
      if (isFilterMatch) {
        if (!dofViewEnabled) strokeColor = '#7C3AED';
        lineWidth = 2.8;
      }
      if (isDimmedByFilter && !dofViewEnabled) {
        strokeColor = '#94A3B8';
        lineWidth = 1.5;
      }
      if (isHovered || isConstraintHovered) {
        if (!dofViewEnabled && !isLayerLocked) strokeColor = '#0284C7';
        lineWidth = isLayerLocked ? lineWidth : 3.0;
      }
      if (isSelected) {
        if (!dofViewEnabled) strokeColor = '#EA580C';
        lineWidth = 3.0;
      }
      if (isConflict) {
        strokeColor = '#DC2626';
        lineWidth = 3.2;
      }

      const strokeEntityPath = () => {
        if (e.type === 'LINE') {
          const a = doc.points[e.p1];
          const b = doc.points[e.p2];
          if (!a || !b) return;
          const sa = worldToScreen(a.x, a.y);
          const sb = worldToScreen(b.x, b.y);
          ctx.beginPath();
          ctx.moveTo(sa.x, sa.y);
          ctx.lineTo(sb.x, sb.y);
          ctx.stroke();
        } else if (e.type === 'CIRCLE') {
          const c = doc.points[e.center];
          if (!c) return;
          const sc = worldToScreen(c.x, c.y);
          const sr = e.radius * camera.scale;
          ctx.beginPath();
          ctx.arc(sc.x, sc.y, Math.max(1, sr), 0, Math.PI * 2);
          ctx.stroke();
        } else if (e.type === 'ARC') {
          const c = doc.points[e.center];
          const p1 = doc.points[e.p1];
          const p2 = doc.points[e.p2];
          if (!c || !p1 || !p2) return;
          const sc = worldToScreen(c.x, c.y);
          const sr = e.radius * camera.scale;
          const a1 = Math.atan2(-(p1.y - c.y), p1.x - c.x);
          const a2 = Math.atan2(-(p2.y - c.y), p2.x - c.x);
          ctx.beginPath();
          ctx.arc(sc.x, sc.y, Math.max(1, sr), a1, a2, e.ccw);
          ctx.stroke();
        }
      };

      // Highlight halo under entities for Constraint Filter, DOF Diagnosis, or DOF View
      if (isFilterMatch) {
        ctx.save();
        ctx.strokeStyle = 'rgba(124, 58, 237, 0.24)';
        ctx.lineWidth = 9;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        strokeEntityPath();
        ctx.restore();
      } else if (isDiagnostic) {
        ctx.save();
        ctx.strokeStyle =
          dofInfo && dofInfo.level === 'HIGH'
            ? 'rgba(239, 68, 68, 0.26)'
            : 'rgba(245, 158, 11, 0.30)';
        ctx.lineWidth = 10;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        strokeEntityPath();
        ctx.restore();
      } else if (dofViewEnabled) {
        ctx.save();
        if (isDimmedByFilter) ctx.globalAlpha = 0.22;
        ctx.strokeStyle = isSelected ? 'rgba(234, 88, 12, 0.28)' : dofPal.halo;
        ctx.lineWidth = isSelected ? 9 : 7.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        strokeEntityPath();
        ctx.restore();
      }

      ctx.save();
      if (isDimmedByFilter) {
        ctx.globalAlpha = 0.24;
      } else if (isLayerLocked && !isSelected && !isConflict) {
        ctx.globalAlpha = 0.72;
      }
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const layerDash = LAYER_LINE_STYLE_META[entLayer.lineStyle].dash;
      if (layerDash.length > 0) {
        ctx.setLineDash(layerDash);
      } else if (e.construction) {
        ctx.setLineDash([7, 4, 2, 4]);
      }

      if (e.type === 'LINE') {
        const a = doc.points[e.p1];
        const b = doc.points[e.p2];
        if (a && b) {
          const sa = worldToScreen(a.x, a.y);
          const sb = worldToScreen(b.x, b.y);
          ctx.beginPath();
          ctx.moveTo(sa.x, sa.y);
          ctx.lineTo(sb.x, sb.y);
          ctx.stroke();

          const mx = (sa.x + sb.x) / 2;
          const my = (sa.y + sb.y) / 2;
          const isMostlyVertical = Math.abs(sb.y - sa.y) > Math.abs(sb.x - sa.x);
          const tagX = isMostlyVertical ? mx - 20 : mx;
          const tagY = isMostlyVertical ? my : my + 14;

          // Subtle entity ID tag positioned below line midpoint so it never collides with constraint glyphs above
          if (isSelected || isConflict || isConstraintHovered || isFilterMatch || isDiagnostic) {
            ctx.setLineDash([]);
            ctx.font = '600 10px "IBM Plex Mono", monospace';
            const label =
              (dofViewEnabled || isDiagnostic) && dofInfo
                ? `${e.id} · +${dofInfo.remaining} DOF`
                : e.id;
            const tw = ctx.measureText(label).width + 8;
            ctx.fillStyle = isConflict
              ? '#DC2626'
              : isSelected
                ? '#EA580C'
                : isConstraintHovered
                  ? '#0284C7'
                  : isFilterMatch
                    ? '#7C3AED'
                    : '#D97706';
            ctx.beginPath();
            ctx.roundRect(tagX - tw / 2, tagY - 7.5, tw, 15, 3);
            ctx.fill();
            ctx.fillStyle = '#FFFFFF';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, tagX, tagY + 0.5);
          } else if (dofViewEnabled && dofInfo && !isDimmedByFilter && (dofInfo.remaining > 0 || isHovered)) {
            drawDofTag(tagX, tagY, dofInfo.remaining, dofInfo.level);
          }
        }
      } else if (e.type === 'CIRCLE') {
        const c = doc.points[e.center];
        if (c) {
          const sc = worldToScreen(c.x, c.y);
          const sr = e.radius * camera.scale;
          ctx.beginPath();
          ctx.arc(sc.x, sc.y, Math.max(1, sr), 0, Math.PI * 2);
          ctx.stroke();

          // Subtle center crosshair
          ctx.setLineDash([]);
          ctx.lineWidth = 1;
          ctx.strokeStyle = isSelected
            ? '#EA580C'
            : isFilterMatch && !dofViewEnabled
              ? '#7C3AED'
              : isDiagnostic && !dofViewEnabled
                ? '#D97706'
                : dofViewEnabled
                  ? dofPal.stroke
                  : '#94A3B8';
          ctx.beginPath();
          ctx.moveTo(sc.x - 5, sc.y);
          ctx.lineTo(sc.x + 5, sc.y);
          ctx.moveTo(sc.x, sc.y - 5);
          ctx.lineTo(sc.x, sc.y + 5);
          ctx.stroke();

          if ((isFilterMatch || isDiagnostic) && !isSelected && !isConflict) {
            ctx.font = '600 10px "IBM Plex Mono", monospace';
            const label =
              (dofViewEnabled || isDiagnostic) && dofInfo
                ? `${e.id} · +${dofInfo.remaining} DOF`
                : e.id;
            const tw = ctx.measureText(label).width + 8;
            const ty = sc.y + Math.max(12, sr) + 11;
            ctx.fillStyle = isFilterMatch ? '#7C3AED' : '#D97706';
            ctx.beginPath();
            ctx.roundRect(sc.x - tw / 2, ty - 7.5, tw, 15, 3);
            ctx.fill();
            ctx.fillStyle = '#FFFFFF';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, sc.x, ty + 0.5);
          } else if (dofViewEnabled && dofInfo && !isDimmedByFilter && (dofInfo.remaining > 0 || isHovered || isSelected)) {
            drawDofTag(sc.x, sc.y + Math.max(12, sr) + 11, dofInfo.remaining, dofInfo.level);
          }
        }
      } else if (e.type === 'ARC') {
        const c = doc.points[e.center];
        const p1 = doc.points[e.p1];
        const p2 = doc.points[e.p2];
        if (c && p1 && p2) {
          const sc = worldToScreen(c.x, c.y);
          const sr = e.radius * camera.scale;
          // Screen Y is flipped relative to CAD world Y!
          const a1 = Math.atan2(-(p1.y - c.y), p1.x - c.x);
          const a2 = Math.atan2(-(p2.y - c.y), p2.x - c.x);
          ctx.beginPath();
          ctx.arc(sc.x, sc.y, Math.max(1, sr), a1, a2, e.ccw);
          ctx.stroke();

          if (isDiagnostic && dofInfo && !isSelected && !isConflict) {
            const midA = Math.atan2((p1.y + p2.y) / 2 - c.y, (p1.x + p2.x) / 2 - c.x);
            const tagPos = worldToScreen(
              c.x + Math.cos(midA) * e.radius,
              c.y + Math.sin(midA) * e.radius
            );
            ctx.setLineDash([]);
            ctx.font = '600 10px "IBM Plex Mono", monospace';
            const label = `${e.id} · +${dofInfo.remaining} DOF`;
            const tw = ctx.measureText(label).width + 8;
            ctx.fillStyle = '#D97706';
            ctx.beginPath();
            ctx.roundRect(tagPos.x - tw / 2, tagPos.y + 6.5, tw, 15, 3);
            ctx.fill();
            ctx.fillStyle = '#FFFFFF';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, tagPos.x, tagPos.y + 14.5);
          } else if (dofViewEnabled && dofInfo && !isDimmedByFilter && (dofInfo.remaining > 0 || isHovered || isSelected)) {
            const midA = Math.atan2((p1.y + p2.y) / 2 - c.y, (p1.x + p2.x) / 2 - c.x);
            const tagPos = worldToScreen(
              c.x + Math.cos(midA) * e.radius,
              c.y + Math.sin(midA) * e.radius
            );
            drawDofTag(tagPos.x, tagPos.y + 14, dofInfo.remaining, dofInfo.level);
          }
        }
      }
      ctx.restore();
    }

    // 4. Draw Lightweight Vector Geometric Constraint Micro-Icons on Canvas
    const nextConstraintBoxes: ConstraintHitBox[] = [];
    const filterIsGeometric = isGeometricConstraintFilter(constraintFilter);
    const filterIsDimensional = isDimensionalConstraintFilter(constraintFilter);

    if ((showConstraints && !filterIsDimensional) || filterIsGeometric) {
      const allMarkers = computeConstraintMarkers(doc);
      const markers = filterIsGeometric
        ? allMarkers.filter((m) => isConstraintTypeVisibleUnderFilter(m.type, constraintFilter))
        : allMarkers;
      const glyphPlacedCount: Record<string, number> = {};

      const categoryPalette: Record<
        MarkerCategory,
        { stroke: string; border: string; bg: string; hiBg: string; hiBorder: string }
      > = {
        ORIENTATION: {
          stroke: '#1D4ED8',
          border: 'rgba(37, 99, 235, 0.34)',
          bg: 'rgba(255, 255, 255, 0.92)',
          hiBg: '#DBEAFE',
          hiBorder: '#2563EB',
        },
        POSITION: {
          stroke: '#047857',
          border: 'rgba(5, 150, 105, 0.38)',
          bg: 'rgba(255, 255, 255, 0.92)',
          hiBg: '#D1FAE5',
          hiBorder: '#059669',
        },
        RELATION: {
          stroke: '#0369A1',
          border: 'rgba(2, 132, 199, 0.36)',
          bg: 'rgba(255, 255, 255, 0.92)',
          hiBg: '#E0F2FE',
          hiBorder: '#0284C7',
        },
      };

      const drawMicroVectorIcon = (
        type: CadConstraint['type'],
        cx: number,
        cy: number,
        color: string
      ) => {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = 1.35;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        switch (type) {
          case 'HORIZONTAL':
            ctx.beginPath();
            ctx.moveTo(cx - 4.5, cy);
            ctx.lineTo(cx + 4.5, cy);
            ctx.stroke();
            break;
          case 'VERTICAL':
            ctx.beginPath();
            ctx.moveTo(cx, cy - 4.5);
            ctx.lineTo(cx, cy + 4.5);
            ctx.stroke();
            break;
          case 'PARALLEL':
            ctx.beginPath();
            ctx.moveTo(cx - 3.5, cy + 4);
            ctx.lineTo(cx + 0.5, cy - 4);
            ctx.moveTo(cx - 0.5, cy + 4);
            ctx.lineTo(cx + 3.5, cy - 4);
            ctx.stroke();
            break;
          case 'PERPENDICULAR':
            ctx.beginPath();
            ctx.moveTo(cx - 4.5, cy + 3.5);
            ctx.lineTo(cx + 4.5, cy + 3.5);
            ctx.moveTo(cx, cy + 3.5);
            ctx.lineTo(cx, cy - 4);
            ctx.stroke();
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(cx, cy + 0.5);
            ctx.lineTo(cx + 3, cy + 0.5);
            ctx.lineTo(cx + 3, cy + 3.5);
            ctx.stroke();
            break;
          case 'COLLINEAR':
            ctx.beginPath();
            ctx.moveTo(cx - 4.5, cy + 2);
            ctx.lineTo(cx - 1, cy + 2);
            ctx.moveTo(cx + 1, cy + 2);
            ctx.lineTo(cx + 4.5, cy + 2);
            ctx.moveTo(cx - 3, cy - 2);
            ctx.lineTo(cx + 3, cy - 2);
            ctx.stroke();
            break;
          case 'CONCENTRIC':
            ctx.beginPath();
            ctx.arc(cx, cy, 4.3, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(cx, cy, 1.7, 0, Math.PI * 2);
            ctx.stroke();
            break;
          case 'TANGENT':
            ctx.beginPath();
            ctx.arc(cx - 1, cy + 1, 3.2, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(cx - 4.5, cy - 3.5);
            ctx.lineTo(cx + 4.5, cy - 1);
            ctx.stroke();
            break;
          case 'EQUAL':
            ctx.beginPath();
            ctx.moveTo(cx - 4, cy - 1.8);
            ctx.lineTo(cx + 4, cy - 1.8);
            ctx.moveTo(cx - 4, cy + 1.8);
            ctx.lineTo(cx + 4, cy + 1.8);
            ctx.stroke();
            break;
          case 'SYMMETRIC':
            ctx.beginPath();
            ctx.moveTo(cx, cy - 4.6);
            ctx.lineTo(cx, cy + 4.6);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(cx - 1.7, cy - 2.6);
            ctx.lineTo(cx - 4.8, cy);
            ctx.lineTo(cx - 1.7, cy + 2.6);
            ctx.closePath();
            ctx.moveTo(cx + 1.7, cy - 2.6);
            ctx.lineTo(cx + 4.8, cy);
            ctx.lineTo(cx + 1.7, cy + 2.6);
            ctx.closePath();
            ctx.stroke();
            break;
          case 'COINCIDENT':
            ctx.beginPath();
            ctx.arc(cx, cy, 3.8, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(cx, cy, 1.5, 0, Math.PI * 2);
            ctx.fill();
            break;
          case 'OFFSET':
            // Crisp 2x2 matrix array offset glyph
            ctx.fillRect(cx - 4, cy - 4, 3, 3);
            ctx.fillRect(cx + 1, cy - 4, 3, 3);
            ctx.fillRect(cx - 4, cy + 1, 3, 3);
            ctx.fillRect(cx + 1, cy + 1, 3, 3);
            break;
          case 'FIXED':
            // Crisp datum anchor symbol
            ctx.beginPath();
            ctx.arc(cx, cy - 2.6, 1.5, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(cx, cy - 1);
            ctx.lineTo(cx, cy + 4);
            ctx.moveTo(cx - 3.5, cy + 1.8);
            ctx.quadraticCurveTo(cx, cy + 4.8, cx + 3.5, cy + 1.8);
            ctx.stroke();
            break;
          default:
            break;
        }
        ctx.restore();
      };

      // Draw dashed relationship connectors for all paired markers under an active geometric filter, or on hover
      const pairsByConstraint = new Map<ConstraintId, typeof markers>();
      for (const m of markers) {
        if (filterIsGeometric || m.constraintId === hoveredConstraintId) {
          const list = pairsByConstraint.get(m.constraintId) ?? [];
          list.push(m);
          pairsByConstraint.set(m.constraintId, list);
        }
      }
      for (const [, pair] of pairsByConstraint) {
        if (pair.length >= 2) {
          const s1 = worldToScreen(pair[0].x, pair[0].y);
          const s2 = worldToScreen(pair[1].x, pair[1].y);
          ctx.save();
          ctx.strokeStyle = filterIsGeometric
            ? 'rgba(124, 58, 237, 0.58)'
            : 'rgba(37, 99, 235, 0.55)';
          ctx.lineWidth = filterIsGeometric ? 1.5 : 1.25;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(s1.x, s1.y);
          ctx.lineTo(s2.x, s2.y);
          ctx.stroke();
          ctx.restore();
        }
      }

      for (const m of markers) {
        const idx = glyphPlacedCount[m.anchorKey] ?? 0;
        glyphPlacedCount[m.anchorKey] = idx + 1;
        const s = worldToScreen(m.x, m.y);
        const isHi = hoveredConstraintId === m.constraintId || filterIsGeometric;
        const pal = categoryPalette[m.category];

        // Offset neatly next to the exact constraint point so it never covers the vertex itself
        const gx = s.x + 12 + idx * 20;
        const gy = s.y - 12;

        ctx.save();
        // Delicate 1px hairline leader tick from exact constraint point to first micro-icon
        if (idx === 0) {
          ctx.strokeStyle = filterIsGeometric
            ? '#7C3AED'
            : isHi
              ? pal.hiBorder
              : 'rgba(148, 163, 184, 0.55)';
          ctx.lineWidth = filterIsGeometric ? 1.3 : 1;
          ctx.beginPath();
          ctx.moveTo(s.x + 2, s.y - 2);
          ctx.lineTo(gx - 6, gy + 6);
          ctx.stroke();
        }

        const badgeHalf = filterIsGeometric ? 9.5 : 8;
        ctx.fillStyle = filterIsGeometric ? '#F5F3FF' : isHi ? pal.hiBg : pal.bg;
        ctx.strokeStyle = filterIsGeometric ? '#7C3AED' : isHi ? pal.hiBorder : pal.border;
        ctx.lineWidth = filterIsGeometric ? 1.6 : isHi ? 1.4 : 1;
        ctx.beginPath();
        ctx.roundRect(gx - badgeHalf, gy - badgeHalf, badgeHalf * 2, badgeHalf * 2, 4);
        ctx.fill();
        ctx.stroke();

        drawMicroVectorIcon(m.type, gx, gy, filterIsGeometric ? '#6D28D9' : pal.stroke);
        ctx.restore();

        nextConstraintBoxes.push({
          constraintId: m.constraintId,
          sx: gx,
          sy: gy,
          r: badgeHalf + 1,
          tooltip: m.tooltip,
          entities: m.entities,
          points: m.points,
        });
      }
    }
    constraintHitBoxesRef.current = nextConstraintBoxes;

    // 5. Draw Dimensional Constraints (Engineering Dimension Lines & Clickable Value Labels)
    const nextDimBoxes: DimensionHitBox[] = [];
    if ((showDimensions && !filterIsGeometric) || filterIsDimensional) {
      const drawArrow = (x: number, y: number, angle: number, color: string) => {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(angle);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(-7, -2.5);
        ctx.lineTo(-7, 2.5);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      };

      const drawDimBox = (
        c: CadConstraint,
        sx: number,
        sy: number,
        text: string,
        isHi: boolean,
        accent: 'DEFAULT' | 'MISMATCH' | 'REFLEX' = 'DEFAULT'
      ) => {
        ctx.save();
        ctx.font = '600 11px "IBM Plex Mono", monospace';
        const tw = ctx.measureText(text).width + 12;
        const th = 19;
        if (filterIsDimensional) {
          ctx.fillStyle = '#F5F3FF';
          ctx.strokeStyle = '#7C3AED';
          ctx.lineWidth = 1.4;
        } else if (isHi) {
          ctx.fillStyle = '#FEF3C7';
          ctx.strokeStyle = '#D97706';
          ctx.lineWidth = 1.3;
        } else if (accent === 'MISMATCH') {
          ctx.fillStyle = '#FFFBEB';
          ctx.strokeStyle = '#D97706';
          ctx.lineWidth = 1.3;
        } else if (accent === 'REFLEX') {
          ctx.fillStyle = '#EEF2FF';
          ctx.strokeStyle = '#6366F1';
          ctx.lineWidth = 1.1;
        } else {
          ctx.fillStyle = '#FFFFFF';
          ctx.strokeStyle = '#CBD5E1';
          ctx.lineWidth = 1;
        }
        ctx.beginPath();
        ctx.roundRect(sx - tw / 2, sy - th / 2, tw, th, 3);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = filterIsDimensional
          ? '#5B21B6'
          : isHi || accent === 'MISMATCH'
            ? '#B45309'
            : accent === 'REFLEX'
              ? '#3730A3'
              : '#0F172A';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, sx, sy + 0.5);
        ctx.restore();

        nextDimBoxes.push({ constraintId: c.id, sx, sy, w: tw, h: th });
      };

      for (const c of Object.values(doc.constraints)) {
        const meta = CONSTRAINT_META[c.type];
        if (!meta.isDimensional || c.value === undefined) continue;
        if (!isConstraintVisibleByLayers(doc, c)) continue;
        if (!isConstraintVisibleUnderFilter(c, constraintFilter)) continue;
        const isHi = hoveredConstraintId === c.id;
        const dimColor = filterIsDimensional ? '#7C3AED' : isHi ? '#D97706' : '#64748B';

        if (c.type === 'DISTANCE') {
          let pA: Vec2 | null = null;
          let pB: Vec2 | null = null;

          if (c.points && c.points.length === 2) {
            pA = doc.points[c.points[0]] ?? null;
            pB = doc.points[c.points[1]] ?? null;
          } else if (c.entities.length === 1) {
            const e = doc.entities[c.entities[0]];
            if (e?.type === 'LINE') {
              pA = doc.points[e.p1] ?? null;
              pB = doc.points[e.p2] ?? null;
            }
          } else if (c.entities.length === 2) {
            const e1 = doc.entities[c.entities[0]];
            const e2 = doc.entities[c.entities[1]];
            if (e1?.type === 'LINE' && e2?.type === 'LINE') {
              const a1 = doc.points[e1.p1], a2 = doc.points[e1.p2];
              const b1 = doc.points[e2.p1], b2 = doc.points[e2.p2];
              if (a1 && a2 && b1 && b2) {
                pA = { x: (a1.x + a2.x) / 2, y: (a1.y + a2.y) / 2 };
                pB = { x: (b1.x + b2.x) / 2, y: (b1.y + b2.y) / 2 };
              }
            } else if (
              (e1?.type === 'CIRCLE' || e1?.type === 'ARC') &&
              (e2?.type === 'CIRCLE' || e2?.type === 'ARC')
            ) {
              pA = doc.points[e1.center] ?? null;
              pB = doc.points[e2.center] ?? null;
            }
          }

          if (pA && pB) {
            const sA = worldToScreen(pA.x, pA.y);
            const sB = worldToScreen(pB.x, pB.y);
            const dx = sB.x - sA.x;
            const dy = sB.y - sA.y;
            const lenPx = Math.hypot(dx, dy);
            if (lenPx < 6) continue;

            // Normal offset (push outward from sketch center slightly)
            let nx = -dy / lenPx;
            let ny = dx / lenPx;
            const midW = { x: (pA.x + pB.x) / 2, y: (pA.y + pB.y) / 2 };
            const sMid = worldToScreen(midW.x, midW.y);
            const sCenter = worldToScreen(camera.cx, camera.cy);
            if ((sMid.x - sCenter.x) * nx + (sMid.y - sCenter.y) * ny < 0) {
              nx = -nx;
              ny = -ny;
            }

            const offsetPx = c.points ? 18 : 26;
            const dA = { x: sA.x + nx * offsetPx, y: sA.y + ny * offsetPx };
            const dB = { x: sB.x + nx * offsetPx, y: sB.y + ny * offsetPx };

            ctx.save();
            ctx.strokeStyle = dimColor;
            ctx.lineWidth = 1;
            // Extension lines
            ctx.beginPath();
            ctx.moveTo(sA.x + nx * 4, sA.y + ny * 4);
            ctx.lineTo(dA.x + nx * 4, dA.y + ny * 4);
            ctx.moveTo(sB.x + nx * 4, sB.y + ny * 4);
            ctx.lineTo(dB.x + nx * 4, dB.y + ny * 4);
            // Dimension line
            ctx.moveTo(dA.x, dA.y);
            ctx.lineTo(dB.x, dB.y);
            ctx.stroke();

            const ang = Math.atan2(dB.y - dA.y, dB.x - dA.x);
            drawArrow(dB.x, dB.y, ang, dimColor);
            drawArrow(dA.x, dA.y, ang + Math.PI, dimColor);
            ctx.restore();

            drawDimBox(c, (dA.x + dB.x) / 2, (dA.y + dB.y) / 2, `${c.value.toFixed(1)}`, isHi);
          }
        } else if (c.type === 'RADIUS' || c.type === 'DIAMETER') {
          const e = doc.entities[c.entities[0]];
          if (e && (e.type === 'CIRCLE' || e.type === 'ARC')) {
            const ctr = doc.points[e.center];
            if (!ctr) continue;
            const sc = worldToScreen(ctr.x, ctr.y);
            const sr = e.radius * camera.scale;
            const ang = e.type === 'CIRCLE' ? -Math.PI / 4 : -Math.PI / 3;
            const edgeX = sc.x + Math.cos(ang) * sr;
            const edgeY = sc.y + Math.sin(ang) * sr;
            const labelX = sc.x + Math.cos(ang) * (sr + 26);
            const labelY = sc.y + Math.sin(ang) * (sr + 26);

            ctx.save();
            ctx.strokeStyle = dimColor;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(sc.x, sc.y);
            ctx.lineTo(labelX, labelY);
            ctx.stroke();
            drawArrow(edgeX, edgeY, ang, dimColor);
            ctx.restore();

            const prefix = c.type === 'DIAMETER' ? 'Ø' : 'R';
            drawDimBox(c, labelX, labelY, `${prefix}${c.value.toFixed(1)}`, isHi);
          }
        } else if (c.type === 'ANGLE' && c.entities.length === 2) {
          const e1 = doc.entities[c.entities[0]] as LineEntity | undefined;
          const e2 = doc.entities[c.entities[1]] as LineEntity | undefined;
          if (e1?.type === 'LINE' && e2?.type === 'LINE') {
            const a1 = doc.points[e1.p1];
            const a2 = doc.points[e1.p2];
            const b1 = doc.points[e2.p1];
            const b2 = doc.points[e2.p2];
            if (a1 && a2 && b1 && b2) {
              const geom = computeSegmentAngleGeometry(
                a1,
                a2,
                b1,
                b2,
                c.angleOrient,
                Boolean(c.angleReflex)
              );
              const angleInfo = analyzeAngleConstraintVisual(doc, c.id);
              const isMismatch = Boolean(angleInfo?.visualMismatch);
              const angleAccent: 'DEFAULT' | 'MISMATCH' | 'REFLEX' = isMismatch
                ? 'MISMATCH'
                : geom.isReflex
                  ? 'REFLEX'
                  : 'DEFAULT';
              const arcColor = filterIsDimensional
                ? '#7C3AED'
                : isHi || isMismatch
                  ? '#D97706'
                  : geom.isReflex
                    ? '#4F46E5'
                    : dimColor;
              const angleBoxLabel = isMismatch
                ? `⇄ ${c.value.toFixed(1)}°`
                : `${c.value.toFixed(1)}°`;
              const len1 = dist(a1, a2);
              const len2 = dist(b1, b2);
              const maxSegLen = Math.max(len1, len2, 1);

              const v = geom.vertex;
              const p1ProjA = v ? dot({ x: a1.x - v.x, y: a1.y - v.y }, geom.u1) : 0;
              const p1ProjB = v ? dot({ x: a2.x - v.x, y: a2.y - v.y }, geom.u1) : 0;
              const p2ProjA = v ? dot({ x: b1.x - v.x, y: b1.y - v.y }, geom.u2) : 0;
              const p2ProjB = v ? dot({ x: b2.x - v.x, y: b2.y - v.y }, geom.u2) : 0;
              const minP1 = Math.min(p1ProjA, p1ProjB);
              const maxP1 = Math.max(p1ProjA, p1ProjB);
              const minP2 = Math.min(p2ProjA, p2ProjB);
              const maxP2 = Math.max(p2ProjA, p2ProjB);

              const canDrawArc =
                v !== null &&
                Math.abs(geom.delta) > 0.02 &&
                Math.max(minP1, minP2) < maxSegLen * 4;

              if (canDrawArc && v) {
                const sv = worldToScreen(v.x, v.y);
                const pxPerMm = camera.scale;
                let arcRWorld: number;
                if (minP1 <= 1e-3 && minP2 <= 1e-3) {
                  // Shared / crossing corner: keep arc comfortably inside the shorter physical arm
                  const targetPx = Math.max(24, Math.min(54, Math.min(len1, len2) * pxPerMm * 0.36));
                  arcRWorld = targetPx / Math.max(pxPerMm, 1e-4);
                  const maxArm = Math.min(Math.max(maxP1, 0), Math.max(maxP2, 0));
                  if (maxArm > 1e-3) {
                    arcRWorld = Math.min(arcRWorld, maxArm * 0.85);
                  }
                } else {
                  // Extrapolated corner (e.g. chamfered/disconnected lines): place arc across physical arms
                  const startDist = Math.max(0, Math.max(minP1, minP2));
                  arcRWorld = startDist + Math.min(len1, len2) * 0.28;
                }
                const arcRPx = Math.max(14, arcRWorld * pxPerMm);
                const actualRWorld = arcRPx / Math.max(pxPerMm, 1e-4);

                const sAng1 = -geom.ang1;
                const sAng2 = -geom.ang2;
                const anticlockwise = geom.delta > 0;
                const stepSign = anticlockwise ? -1 : 1;

                const arcPt1World = {
                  x: v.x + actualRWorld * Math.cos(geom.ang1),
                  y: v.y + actualRWorld * Math.sin(geom.ang1),
                };
                const arcPt2World = {
                  x: v.x + actualRWorld * Math.cos(geom.ang2),
                  y: v.y + actualRWorld * Math.sin(geom.ang2),
                };
                const arcPt1 = worldToScreen(arcPt1World.x, arcPt1World.y);
                const arcPt2 = worldToScreen(arcPt2World.x, arcPt2World.y);

                ctx.save();
                ctx.strokeStyle = arcColor;
                ctx.lineWidth = isHi || isMismatch ? 1.5 : geom.isReflex ? 1.25 : 1;

                // Subtle extension lines if the arc touches outside a finite segment's span
                const drawExtensionIfNeeded = (
                  pA: Vec2,
                  pB: Vec2,
                  projA: number,
                  projB: number,
                  arcPtScreen: Vec2
                ) => {
                  const lo = Math.min(projA, projB);
                  const hi = Math.max(projA, projB);
                  if (actualRWorld < lo - 1e-3 || actualRWorld > hi + 1e-3) {
                    const nearest =
                      Math.abs(projA - actualRWorld) <= Math.abs(projB - actualRWorld) ? pA : pB;
                    const sNear = worldToScreen(nearest.x, nearest.y);
                    ctx.save();
                    ctx.setLineDash([3, 3]);
                    ctx.globalAlpha = 0.65;
                    ctx.beginPath();
                    ctx.moveTo(sNear.x, sNear.y);
                    ctx.lineTo(arcPtScreen.x, arcPtScreen.y);
                    ctx.stroke();
                    ctx.restore();
                  }
                };
                drawExtensionIfNeeded(a1, a2, p1ProjA, p1ProjB, arcPt1);
                drawExtensionIfNeeded(b1, b2, p2ProjA, p2ProjB, arcPt2);

                // Angular dimension arc (minor or reflex major arc)
                ctx.beginPath();
                ctx.arc(sv.x, sv.y, arcRPx, sAng1, sAng2, anticlockwise);
                ctx.stroke();

                // Dual arrowheads pointing cleanly into each ray
                drawArrow(arcPt1.x, arcPt1.y, sAng1 - stepSign * (Math.PI / 2), arcColor);
                drawArrow(arcPt2.x, arcPt2.y, sAng2 + stepSign * (Math.PI / 2), arcColor);
                ctx.restore();

                // Place angle box along the physical angle bisector
                const chordPx = 2 * arcRPx * Math.sin(Math.abs(geom.delta) / 2);
                const labelRPx = geom.isReflex || chordPx >= 46 ? arcRPx : arcRPx + 18;
                const labelX = sv.x + labelRPx * Math.cos(-geom.midAng);
                const labelY = sv.y + labelRPx * Math.sin(-geom.midAng);
                drawDimBox(c, labelX, labelY, angleBoxLabel, isHi, angleAccent);
              } else {
                const m1 = worldToScreen((a1.x + a2.x) / 2, (a1.y + a2.y) / 2);
                const m2 = worldToScreen((b1.x + b2.x) / 2, (b1.y + b2.y) / 2);
                drawDimBox(
                  c,
                  (m1.x + m2.x) / 2,
                  (m1.y + m2.y) / 2,
                  angleBoxLabel,
                  isHi,
                  angleAccent
                );
              }
            }
          }
        }
      }
    }
    dimHitBoxesRef.current = nextDimBoxes;

    // 6. Draw Vertices / Endpoints
    const selPtSet = new Set<PointId>(selectedPoints);
    const matchingEntityPointIds = new Set<PointId>();
    if (filterState.isActive) {
      for (const eid of filterState.matchingEntityIds) {
        const ent = doc.entities[eid];
        if (!ent) continue;
        if (ent.type === 'LINE') {
          matchingEntityPointIds.add(ent.p1);
          matchingEntityPointIds.add(ent.p2);
        } else if (ent.type === 'CIRCLE') {
          matchingEntityPointIds.add(ent.center);
        } else if (ent.type === 'ARC') {
          matchingEntityPointIds.add(ent.center);
          matchingEntityPointIds.add(ent.p1);
          matchingEntityPointIds.add(ent.p2);
        }
      }
    }

    for (const p of Object.values(doc.points)) {
      if (!isPointVisible(doc, p.id)) continue;
      const s = worldToScreen(p.x, p.y);
      const isPtSel = selPtSet.has(p.id);
      const isPtHov = hoveredPointId === p.id;
      const isPtFilterDirect = filterState.isActive && filterState.matchingPointIds.has(p.id);
      const isPtDiagnostic = !filterState.isActive && diagnosticPtSet.has(p.id);
      const isPtDimmed =
        filterState.isActive &&
        !isPtFilterDirect &&
        !matchingEntityPointIds.has(p.id) &&
        !isPtSel;
      const isFixed =
        p.fixed ||
        Object.values(doc.constraints).some((c) => c.type === 'FIXED' && c.points?.includes(p.id));
      const pDof = solveResult.pointDof[p.id] ?? 0;

      ctx.save();
      if (isPtDimmed) ctx.globalAlpha = 0.22;

      if (isPtFilterDirect) {
        ctx.strokeStyle = 'rgba(124, 58, 237, 0.35)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 7.5, 0, Math.PI * 2);
        ctx.stroke();
      } else if (isPtDiagnostic) {
        ctx.strokeStyle = 'rgba(217, 119, 6, 0.42)';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 7.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (isFixed) {
        // Datum anchor diamond
        ctx.fillStyle = isPtSel
          ? '#EA580C'
          : isPtFilterDirect
            ? '#7C3AED'
            : dofViewEnabled
              ? '#16A34A'
              : '#059669';
        ctx.beginPath();
        ctx.moveTo(s.x, s.y - 5);
        ctx.lineTo(s.x + 5, s.y);
        ctx.lineTo(s.x, s.y + 5);
        ctx.lineTo(s.x - 5, s.y);
        ctx.closePath();
        ctx.fill();
      } else if (dofViewEnabled) {
        const ptColor = pDof === 0 ? '#16A34A' : pDof === 1 ? '#D97706' : '#DC2626';
        ctx.fillStyle = isPtSel ? '#EA580C' : ptColor;
        ctx.strokeStyle = isPtFilterDirect ? '#7C3AED' : '#FFFFFF';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(s.x, s.y, isPtSel || isPtHov || isPtFilterDirect ? 5 : 3.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillStyle = isPtSel
          ? '#EA580C'
          : isPtFilterDirect
            ? '#7C3AED'
            : isPtHov
              ? '#0284C7'
              : '#FFFFFF';
        ctx.strokeStyle = isPtSel ? '#EA580C' : isPtFilterDirect ? '#5B21B6' : '#334155';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(s.x, s.y, isPtSel || isPtHov || isPtFilterDirect ? 4.5 : 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // 7. Draw Active Drawing Previews & Snap Indicator
    const previewPt = activeSnap ? { x: activeSnap.x, y: activeSnap.y } : cursorWorld;
    const sCur = worldToScreen(previewPt.x, previewPt.y);

    ctx.save();
    ctx.strokeStyle = '#2563EB';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);

    if (tool === 'LINE' && lineStart) {
      const s0 = worldToScreen(lineStart.x, lineStart.y);
      ctx.beginPath();
      ctx.moveTo(s0.x, s0.y);
      ctx.lineTo(sCur.x, sCur.y);
      ctx.stroke();
      const len = dist(lineStart, previewPt);
      const ang = ((Math.atan2(previewPt.y - lineStart.y, previewPt.x - lineStart.x) * 180) / Math.PI + 360) % 360;
      ctx.setLineDash([]);
      ctx.fillStyle = '#1E293B';
      ctx.font = '500 11px "IBM Plex Mono", monospace';
      ctx.fillText(`L=${len.toFixed(1)}mm  ${ang.toFixed(1)}°`, sCur.x + 12, sCur.y - 10);
    } else if (tool === 'RECTANGLE' && rectStart) {
      const s0 = worldToScreen(rectStart.x, rectStart.y);
      ctx.strokeRect(
        Math.min(s0.x, sCur.x),
        Math.min(s0.y, sCur.y),
        Math.abs(sCur.x - s0.x),
        Math.abs(sCur.y - s0.y)
      );
      const w = Math.abs(previewPt.x - rectStart.x);
      const h = Math.abs(previewPt.y - rectStart.y);
      ctx.setLineDash([]);
      ctx.fillStyle = '#1E293B';
      ctx.font = '500 11px "IBM Plex Mono", monospace';
      ctx.fillText(`${w.toFixed(1)} × ${h.toFixed(1)} mm`, sCur.x + 12, sCur.y - 10);
    } else if (tool === 'CIRCLE' && circleCenter) {
      const s0 = worldToScreen(circleCenter.x, circleCenter.y);
      const rWorld = dist(circleCenter, previewPt);
      ctx.beginPath();
      ctx.arc(s0.x, s0.y, Math.max(1, rWorld * camera.scale), 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#1E293B';
      ctx.font = '500 11px "IBM Plex Mono", monospace';
      ctx.fillText(`Ø${(rWorld * 2).toFixed(1)} mm`, sCur.x + 12, sCur.y - 10);
    } else if (tool === 'ARC' && arcDraft) {
      const s0 = worldToScreen(arcDraft.center.x, arcDraft.center.y);
      if (!arcDraft.p1) {
        const rWorld = dist(arcDraft.center, previewPt);
        ctx.beginPath();
        ctx.arc(s0.x, s0.y, Math.max(1, rWorld * camera.scale), 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#1E293B';
        ctx.font = '500 11px "IBM Plex Mono", monospace';
        ctx.fillText(`起点 R=${rWorld.toFixed(1)} mm`, sCur.x + 12, sCur.y - 10);
      } else {
        const rWorld = arcDraft.radius ?? dist(arcDraft.center, arcDraft.p1);
        const a1 = Math.atan2(-(arcDraft.p1.y - arcDraft.center.y), arcDraft.p1.x - arcDraft.center.x);
        const a2 = Math.atan2(-(previewPt.y - arcDraft.center.y), previewPt.x - arcDraft.center.x);
        ctx.beginPath();
        ctx.arc(s0.x, s0.y, Math.max(1, rWorld * camera.scale), a1, a2, true);
        ctx.stroke();
      }
    }

    // Snap badge ring
    if (activeSnap && activeSnap.kind !== 'NONE' && tool !== 'SELECT' && tool !== 'PAN') {
      ctx.setLineDash([]);
      ctx.strokeStyle = activeSnap.kind === 'ENDPOINT' ? '#059669' : '#2563EB';
      ctx.lineWidth = 1.8;
      if (activeSnap.kind === 'ENDPOINT') {
        ctx.strokeRect(sCur.x - 5, sCur.y - 5, 10, 10);
      } else {
        ctx.beginPath();
        ctx.arc(sCur.x, sCur.y, 5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Smart recommendation geometric proximity preview on canvas (hovered or primary match)
    if (smartRecs) {
      const previewRec =
        smartRecs.recommendations.find((r) => r.id === hoveredSmartRecId) ??
        (smartRecs.recommendations[0]?.primary ? smartRecs.recommendations[0] : null);
      if (previewRec) {
        const isHoveredPreview = hoveredSmartRecId === previewRec.id;
        ctx.save();
        if (previewRec.previewPoints && previewRec.previewPoints.length === 2) {
          const pA = doc.points[previewRec.previewPoints[0]];
          const pB = doc.points[previewRec.previewPoints[1]];
          if (pA && pB) {
            const sA = worldToScreen(pA.x, pA.y);
            const sB = worldToScreen(pB.x, pB.y);
            ctx.strokeStyle = isHoveredPreview ? '#2563EB' : 'rgba(37, 99, 235, 0.72)';
            ctx.lineWidth = isHoveredPreview ? 2 : 1.5;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(sA.x, sA.y);
            ctx.lineTo(sB.x, sB.y);
            ctx.stroke();
            ctx.setLineDash([]);
            for (const sp of [sA, sB]) {
              ctx.fillStyle = isHoveredPreview
                ? 'rgba(37, 99, 235, 0.22)'
                : 'rgba(37, 99, 235, 0.14)';
              ctx.beginPath();
              ctx.arc(sp.x, sp.y, isHoveredPreview ? 8 : 6.5, 0, Math.PI * 2);
              ctx.fill();
              ctx.strokeStyle = '#2563EB';
              ctx.lineWidth = 1.5;
              ctx.stroke();
            }
          }
        } else if (previewRec.previewAnchor) {
          const sa = worldToScreen(previewRec.previewAnchor.x, previewRec.previewAnchor.y);
          ctx.fillStyle = isHoveredPreview
            ? 'rgba(37, 99, 235, 0.20)'
            : 'rgba(37, 99, 235, 0.12)';
          ctx.beginPath();
          ctx.arc(sa.x, sa.y, isHoveredPreview ? 10 : 8, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#2563EB';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([3, 2]);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#2563EB';
          ctx.beginPath();
          ctx.arc(sa.x, sa.y, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // Boolean Operations visual highlights (hovered contour, Contour A, Contour B, & live result preview)
    if (tool === 'BOOLEAN') {
      const traceLoop = (loop: ContourSegment[]) => {
        if (loop.length === 0) return;
        const p0 = worldToScreen(segmentStart(loop[0]).x, segmentStart(loop[0]).y);
        ctx.moveTo(p0.x, p0.y);
        for (const seg of loop) {
          if (seg.kind === 'LINE') {
            const sp2 = worldToScreen(seg.p2.x, seg.p2.y);
            ctx.lineTo(sp2.x, sp2.y);
          } else {
            const sc = worldToScreen(seg.center.x, seg.center.y);
            const sr = Math.max(1, seg.radius * camera.scale);
            const a1 = -seg.startAngle;
            const a2 = seg.ccw ? -(seg.startAngle + seg.sweep) : -(seg.startAngle - seg.sweep);
            ctx.arc(sc.x, sc.y, sr, a1, a2, seg.ccw);
          }
        }
        ctx.closePath();
      };

      const drawContourTag = (contour: ClosedContour, tag: string, bg: string) => {
        const cx = (contour.bounds.minX + contour.bounds.maxX) / 2;
        const cy = (contour.bounds.minY + contour.bounds.maxY) / 2;
        const sp = worldToScreen(cx, cy);
        ctx.save();
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.roundRect(sp.x - 11, sp.y - 10, 22, 20, 5);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '700 11px "IBM Plex Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, sp.x, sp.y + 0.5);
        ctx.restore();
      };

      ctx.save();
      // Subtle hover tint on hovered closed contour
      if (
        hoveredBooleanContour &&
        hoveredBooleanContour.id !== booleanContourA?.id &&
        hoveredBooleanContour.id !== booleanContourB?.id
      ) {
        ctx.beginPath();
        traceLoop(hoveredBooleanContour.segments);
        ctx.fillStyle = 'rgba(37, 99, 235, 0.08)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(37, 99, 235, 0.65)';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      const showPreviewOverlay =
        booleanLivePreview && Boolean(booleanPreview?.ok && booleanPreview.loops.length > 0);

      // Contour A (Primary operand)
      if (booleanContourA) {
        ctx.beginPath();
        traceLoop(booleanContourA.segments);
        ctx.fillStyle = showPreviewOverlay ? 'rgba(37, 99, 235, 0.05)' : 'rgba(37, 99, 235, 0.14)';
        ctx.fill();
        ctx.strokeStyle = showPreviewOverlay ? 'rgba(37, 99, 235, 0.55)' : '#2563EB';
        ctx.lineWidth = showPreviewOverlay ? 1.5 : 2.4;
        ctx.setLineDash(showPreviewOverlay ? [4, 4] : []);
        ctx.stroke();
        ctx.setLineDash([]);
        drawContourTag(booleanContourA, 'A', '#2563EB');
      }

      // Contour B (Secondary operand)
      const activeB = booleanContourB ?? (booleanLivePreview && booleanPreview ? booleanPreview.targetB : null);
      if (activeB) {
        ctx.beginPath();
        traceLoop(activeB.segments);
        ctx.fillStyle = showPreviewOverlay ? 'rgba(234, 88, 12, 0.05)' : 'rgba(234, 88, 12, 0.13)';
        ctx.fill();
        ctx.strokeStyle = showPreviewOverlay ? 'rgba(234, 88, 12, 0.55)' : '#EA580C';
        ctx.lineWidth = showPreviewOverlay ? 1.5 : 2.2;
        ctx.setLineDash(showPreviewOverlay ? [4, 4] : []);
        ctx.stroke();
        ctx.setLineDash([]);
        drawContourTag(activeB, 'B', '#EA580C');
      }

      // Interactive Live Preview Layer: translucent fill + translucent dashed result outline + dashed bounding frame
      if (showPreviewOverlay && booleanPreview) {
        const isLocked = booleanPreview.locked;

        // 1. Translucent dashed bounding preview box around exact resulting geometry
        if (booleanPreview.metrics) {
          const { minX, minY, maxX, maxY } = booleanPreview.metrics.bounds;
          const tl = worldToScreen(minX, maxY);
          const br = worldToScreen(maxX, minY);
          const pad = 12;
          const fx = tl.x - pad;
          const fy = tl.y - pad;
          const fw = Math.max(24, br.x - tl.x + pad * 2);
          const fh = Math.max(24, br.y - tl.y + pad * 2);

          ctx.save();
          // Soft translucent frame wash
          ctx.fillStyle = isLocked ? 'rgba(16, 185, 129, 0.04)' : 'rgba(16, 185, 129, 0.025)';
          ctx.beginPath();
          ctx.roundRect(fx, fy, fw, fh, 6);
          ctx.fill();

          // Translucent dashed frame border
          ctx.strokeStyle = isLocked ? 'rgba(5, 150, 105, 0.56)' : 'rgba(5, 150, 105, 0.42)';
          ctx.lineWidth = 1.3;
          ctx.setLineDash([6, 4]);
          ctx.stroke();
          ctx.setLineDash([]);

          // Crisp CAD corner registration brackets on the preview frame
          const cornerLen = 7;
          ctx.strokeStyle = isLocked ? 'rgba(5, 150, 105, 0.85)' : 'rgba(5, 150, 105, 0.6)';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          // Top-left
          ctx.moveTo(fx, fy + cornerLen);
          ctx.lineTo(fx, fy);
          ctx.lineTo(fx + cornerLen, fy);
          // Top-right
          ctx.moveTo(fx + fw - cornerLen, fy);
          ctx.lineTo(fx + fw, fy);
          ctx.lineTo(fx + fw, fy + cornerLen);
          // Bottom-left
          ctx.moveTo(fx, fy + fh - cornerLen);
          ctx.lineTo(fx, fy + fh);
          ctx.lineTo(fx + cornerLen, fy + fh);
          // Bottom-right
          ctx.moveTo(fx + fw - cornerLen, fy + fh);
          ctx.lineTo(fx + fw, fy + fh);
          ctx.lineTo(fx + fw, fy + fh - cornerLen);
          ctx.stroke();

          // Translucent preview label pill anchored at top-left of preview frame
          const meta = BOOLEAN_OP_META[booleanOp];
          const areaStr = Math.round(booleanPreview.metrics.netArea).toLocaleString();
          const badgeText = isLocked
            ? `实时预览 · ${meta.label} · ${booleanPreview.metrics.segmentCount}段 · ${areaStr} mm²`
            : `悬停实时预览 · ${meta.label} · 点击确认 B`;
          ctx.font = '600 10.5px "IBM Plex Sans", system-ui, sans-serif';
          const tw = ctx.measureText(badgeText).width + 16;
          const th = 20;
          const bx = Math.min(Math.max(fx, 12), Math.max(12, size.width - tw - 12));
          const by = Math.max(54, fy - th - 6);

          ctx.fillStyle = isLocked ? 'rgba(236, 253, 245, 0.92)' : 'rgba(240, 253, 250, 0.88)';
          ctx.strokeStyle = isLocked ? 'rgba(16, 185, 129, 0.65)' : 'rgba(16, 185, 129, 0.45)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(bx, by, tw, th, 4);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#047857';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(badgeText, bx + 8, by + th / 2 + 0.5);
          ctx.restore();
        }

        // 2. Translucent merged result fill + outer preview halo + translucent dashed contour outline
        ctx.beginPath();
        for (const loop of booleanPreview.loops) {
          traceLoop(loop);
        }
        ctx.fillStyle = isLocked ? 'rgba(16, 185, 129, 0.18)' : 'rgba(16, 185, 129, 0.11)';
        ctx.fill('evenodd');

        // Outer soft halo so the dashed preview contour stays legible over dark/blue base edges
        ctx.strokeStyle = isLocked ? 'rgba(16, 185, 129, 0.24)' : 'rgba(16, 185, 129, 0.16)';
        ctx.lineWidth = 6;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.setLineDash([]);
        ctx.stroke();

        // Translucent dashed result contour outline
        ctx.strokeStyle = isLocked ? 'rgba(5, 150, 105, 0.92)' : 'rgba(5, 150, 105, 0.72)';
        ctx.lineWidth = 2.6;
        ctx.setLineDash([8, 5]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }

    // Rotate tool overlay: pivot datum reticle, live rotated ghost entities & protractor arc
    if (tool === 'ROTATE' && effectiveRotateEntityIds.length > 0) {
      ctx.save();
      const pivotW = { x: activeRotatePivot.x, y: activeRotatePivot.y };
      const pivotS = worldToScreen(pivotW.x, pivotW.y);

      const parsedInputDeg = parseFloat(rotateAngleInput);
      const previewDeg = rotateDrag
        ? rotateDrag.currentAngleDeg
        : !rotatePickingPivot && rotateHoveredPresetDeg !== null
          ? rotateHoveredPresetDeg
          : !rotatePickingPivot && rotatePreviewVisible && Number.isFinite(parsedInputDeg)
            ? parsedInputDeg
            : 0;

      if (Math.abs(previewDeg) > 0.05) {
        const rad = (previewDeg * Math.PI) / 180;
        const cosA = Math.cos(rad);
        const sinA = Math.sin(rad);
        const rotPt = (p: Vec2): Vec2 => {
          const dx = p.x - pivotW.x;
          const dy = p.y - pivotW.y;
          return {
            x: pivotW.x + dx * cosA - dy * sinA,
            y: pivotW.y + dx * sinA + dy * cosA,
          };
        };

        // 1. Draw rotated ghost preview of all target entities
        const strokeGhost = (strokeStyle: string, lineWidth: number, dash: number[]) => {
          ctx.strokeStyle = strokeStyle;
          ctx.lineWidth = lineWidth;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.setLineDash(dash);
          for (const eid of effectiveRotateEntityIds) {
            const ent = doc.entities[eid];
            if (!ent) continue;
            ctx.beginPath();
            if (ent.type === 'LINE') {
              const a = doc.points[ent.p1];
              const b = doc.points[ent.p2];
              if (!a || !b) continue;
              const ra = worldToScreen(rotPt(a).x, rotPt(a).y);
              const rb = worldToScreen(rotPt(b).x, rotPt(b).y);
              ctx.moveTo(ra.x, ra.y);
              ctx.lineTo(rb.x, rb.y);
            } else if (ent.type === 'CIRCLE') {
              const c = doc.points[ent.center];
              if (!c) continue;
              const rc = worldToScreen(rotPt(c).x, rotPt(c).y);
              ctx.arc(rc.x, rc.y, ent.radius * camera.scale, 0, Math.PI * 2);
            } else {
              const c = doc.points[ent.center];
              const p1 = doc.points[ent.p1];
              const p2 = doc.points[ent.p2];
              if (!c || !p1 || !p2) continue;
              const rcW = rotPt(c);
              const rp1W = rotPt(p1);
              const rp2W = rotPt(p2);
              const rc = worldToScreen(rcW.x, rcW.y);
              const a1 = Math.atan2(-(rp1W.y - rcW.y), rp1W.x - rcW.x);
              const a2 = Math.atan2(-(rp2W.y - rcW.y), rp2W.x - rcW.x);
              ctx.arc(rc.x, rc.y, ent.radius * camera.scale, a1, a2, ent.ccw);
            }
            ctx.stroke();
          }
        };

        strokeGhost('rgba(37, 99, 235, 0.16)', 6, []);
        strokeGhost('rgba(37, 99, 235, 0.92)', 2.1, [7, 4]);
        ctx.setLineDash([]);

        // 2. Protractor sector, reference ray, swept ray & live degree readout
        const startWorldAngle = rotateDrag ? rotateDrag.startAngleRad : 0;
        const endWorldAngle = startWorldAngle + rad;
        const arcR = rotateDrag
          ? Math.min(Math.max(rotateDrag.radiusPx, 44), 140)
          : 64;

        // Canvas screen Y is inverted relative to world Y
        const startScreenAngle = -startWorldAngle;
        const endScreenAngle = -endWorldAngle;
        const anticlockwise = previewDeg > 0;

        // Filled angular wedge
        ctx.beginPath();
        ctx.moveTo(pivotS.x, pivotS.y);
        ctx.arc(pivotS.x, pivotS.y, arcR, startScreenAngle, endScreenAngle, anticlockwise);
        ctx.closePath();
        ctx.fillStyle = 'rgba(37, 99, 235, 0.10)';
        ctx.fill();

        // Start & end guide rays
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.6)';
        ctx.lineWidth = 1.25;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(pivotS.x, pivotS.y);
        ctx.lineTo(
          pivotS.x + Math.cos(startScreenAngle) * (arcR + 18),
          pivotS.y + Math.sin(startScreenAngle) * (arcR + 18)
        );
        ctx.stroke();

        ctx.strokeStyle = '#2563EB';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(pivotS.x, pivotS.y);
        ctx.lineTo(
          pivotS.x + Math.cos(endScreenAngle) * (arcR + 18),
          pivotS.y + Math.sin(endScreenAngle) * (arcR + 18)
        );
        ctx.stroke();

        // Protractor arc stroke
        ctx.beginPath();
        ctx.arc(pivotS.x, pivotS.y, arcR, startScreenAngle, endScreenAngle, anticlockwise);
        ctx.strokeStyle = '#2563EB';
        ctx.lineWidth = 2;
        ctx.stroke();

        // Angle readout pill
        const midScreenAngle = -(startWorldAngle + rad / 2);
        const lx = pivotS.x + Math.cos(midScreenAngle) * (arcR + 26);
        const ly = pivotS.y + Math.sin(midScreenAngle) * (arcR + 26);
        const sign = previewDeg > 0 ? '+' : '';
        const degText = `${rotateDrag ? '拖拽 ' : '预览 '}${sign}${previewDeg.toFixed(1)}°`;
        ctx.font = '600 11px "IBM Plex Mono", monospace';
        const tw = ctx.measureText(degText).width + 14;
        const th = 20;
        const bx = Math.min(Math.max(lx - tw / 2, 10), size.width - tw - 10);
        const by = Math.min(Math.max(ly - th / 2, 54), size.height - th - 58);

        ctx.fillStyle = '#2563EB';
        ctx.beginPath();
        ctx.roundRect(bx, by, tw, th, 4);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(degText, bx + tw / 2, by + th / 2 + 0.5);
      }

      // 3. Pivot datum bullseye crosshair
      ctx.strokeStyle = '#D97706';
      ctx.fillStyle = '#FFFBEB';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pivotS.x, pivotS.y, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(pivotS.x - 16, pivotS.y);
      ctx.lineTo(pivotS.x + 16, pivotS.y);
      ctx.moveTo(pivotS.x, pivotS.y - 16);
      ctx.lineTo(pivotS.x, pivotS.y + 16);
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.fillStyle = '#D97706';
      ctx.beginPath();
      ctx.arc(pivotS.x, pivotS.y, 3.2, 0, Math.PI * 2);
      ctx.fill();

      // Compact pivot label pill
      const pivotTag = `旋转中心 · ${activeRotatePivot.label}`;
      ctx.font = '600 10.5px "IBM Plex Sans", system-ui, sans-serif';
      const ptw = ctx.measureText(pivotTag).width + 12;
      const pth = 18;
      const pbx = Math.min(Math.max(pivotS.x + 14, 10), size.width - ptw - 10);
      const pby = Math.min(Math.max(pivotS.y + 12, 54), size.height - pth - 58);
      ctx.fillStyle = 'rgba(255, 251, 235, 0.96)';
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(pbx, pby, ptw, pth, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#B45309';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(pivotTag, pbx + 6, pby + pth / 2 + 0.5);

      ctx.restore();
    }

    // Mirror tool overlay: source highlights, highlighted construction symmetry axis & live dashed mirror ghost preview
    if (tool === 'MIRROR') {
      ctx.save();

      // 1. Highlight selected source entities with an indigo halo
      if (validMirrorSourceIds.length > 0) {
        ctx.strokeStyle = 'rgba(79, 70, 229, 0.24)';
        ctx.lineWidth = 6.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.setLineDash([]);
        for (const eid of validMirrorSourceIds) {
          const ent = doc.entities[eid];
          if (!ent) continue;
          ctx.beginPath();
          if (ent.type === 'LINE') {
            const a = doc.points[ent.p1];
            const b = doc.points[ent.p2];
            if (!a || !b) continue;
            const sa = worldToScreen(a.x, a.y);
            const sb = worldToScreen(b.x, b.y);
            ctx.moveTo(sa.x, sa.y);
            ctx.lineTo(sb.x, sb.y);
          } else if (ent.type === 'CIRCLE') {
            const c = doc.points[ent.center];
            if (!c) continue;
            const sc = worldToScreen(c.x, c.y);
            ctx.arc(sc.x, sc.y, ent.radius * camera.scale, 0, Math.PI * 2);
          } else {
            const c = doc.points[ent.center];
            const p1 = doc.points[ent.p1];
            const p2 = doc.points[ent.p2];
            if (!c || !p1 || !p2) continue;
            const sc = worldToScreen(c.x, c.y);
            const a1 = Math.atan2(-(p1.y - c.y), p1.x - c.x);
            const a2 = Math.atan2(-(p2.y - c.y), p2.x - c.x);
            ctx.arc(sc.x, sc.y, ent.radius * camera.scale, a1, a2, ent.ccw);
          }
          ctx.stroke();
        }
      }

      // 2. Highlight symmetry axis (locked or hovered candidate) + extended centerline rays
      const axisEnt = previewMirrorAxisId ? doc.entities[previewMirrorAxisId] : null;
      if (axisEnt && axisEnt.type === 'LINE') {
        const a1 = doc.points[axisEnt.p1];
        const a2 = doc.points[axisEnt.p2];
        if (a1 && a2 && dist(a1, a2) > 1e-6) {
          const isLocked = previewMirrorAxisId === validMirrorAxisId;
          const sa1 = worldToScreen(a1.x, a1.y);
          const sa2 = worldToScreen(a2.x, a2.y);
          const sdx = sa2.x - sa1.x;
          const sdy = sa2.y - sa1.y;
          const sLen = Math.hypot(sdx, sdy) || 1;
          const ux = sdx / sLen;
          const uy = sdy / sLen;
          const extendPx = Math.max(size.width, size.height) * 1.4;

          // Infinite extended centerline guide
          ctx.strokeStyle = isLocked ? 'rgba(124, 58, 237, 0.36)' : 'rgba(124, 58, 237, 0.22)';
          ctx.lineWidth = 1.4;
          ctx.setLineDash([10, 5, 2, 5]);
          ctx.beginPath();
          ctx.moveTo(sa1.x - ux * extendPx, sa1.y - uy * extendPx);
          ctx.lineTo(sa2.x + ux * extendPx, sa2.y + uy * extendPx);
          ctx.stroke();

          // Highlighted axis segment
          ctx.strokeStyle = isLocked ? '#7C3AED' : 'rgba(124, 58, 237, 0.72)';
          ctx.lineWidth = isLocked ? 2.8 : 2.2;
          ctx.setLineDash([8, 4, 2, 4]);
          ctx.beginPath();
          ctx.moveTo(sa1.x, sa1.y);
          ctx.lineTo(sa2.x, sa2.y);
          ctx.stroke();
          ctx.setLineDash([]);

          // Axis label tag
          const mx = (sa1.x + sa2.x) / 2;
          const my = (sa1.y + sa2.y) / 2;
          const axisTag = isLocked ? `对称轴 ${axisEnt.id}` : `候选对称轴 ${axisEnt.id}`;
          ctx.font = '600 10.5px "IBM Plex Sans", system-ui, sans-serif';
          const tw = ctx.measureText(axisTag).width + 12;
          const th = 19;
          const bx = Math.min(Math.max(mx + 10, 10), Math.max(10, size.width - tw - 10));
          const by = Math.min(Math.max(my - th / 2, 54), Math.max(54, size.height - th - 64));

          ctx.fillStyle = isLocked ? '#7C3AED' : 'rgba(245, 243, 255, 0.95)';
          ctx.strokeStyle = '#7C3AED';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(bx, by, tw, th, 4);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = isLocked ? '#FFFFFF' : '#6D28D9';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(axisTag, bx + 6, by + th / 2 + 0.5);

          // 3. Real-time translucent dashed ghost preview of mirrored geometry
          if (validMirrorSourceIds.length > 0) {
            const strokeMirrorGhost = (strokeStyle: string, lineWidth: number, dash: number[]) => {
              ctx.strokeStyle = strokeStyle;
              ctx.lineWidth = lineWidth;
              ctx.lineCap = 'round';
              ctx.lineJoin = 'round';
              ctx.setLineDash(dash);

              for (const eid of validMirrorSourceIds) {
                if (eid === axisEnt.id) continue;
                const ent = doc.entities[eid];
                if (!ent) continue;
                ctx.beginPath();
                if (ent.type === 'LINE') {
                  const p1 = doc.points[ent.p1];
                  const p2 = doc.points[ent.p2];
                  if (!p1 || !p2) continue;
                  const r1 = reflectPointAcrossLine(p1, a1, a2);
                  const r2 = reflectPointAcrossLine(p2, a1, a2);
                  const sr1 = worldToScreen(r1.x, r1.y);
                  const sr2 = worldToScreen(r2.x, r2.y);
                  ctx.moveTo(sr1.x, sr1.y);
                  ctx.lineTo(sr2.x, sr2.y);
                } else if (ent.type === 'CIRCLE') {
                  const c = doc.points[ent.center];
                  if (!c) continue;
                  const rc = reflectPointAcrossLine(c, a1, a2);
                  const src = worldToScreen(rc.x, rc.y);
                  ctx.arc(src.x, src.y, ent.radius * camera.scale, 0, Math.PI * 2);
                } else {
                  const c = doc.points[ent.center];
                  const p1 = doc.points[ent.p1];
                  const p2 = doc.points[ent.p2];
                  if (!c || !p1 || !p2) continue;
                  const rc = reflectPointAcrossLine(c, a1, a2);
                  const rp1 = reflectPointAcrossLine(p1, a1, a2);
                  const rp2 = reflectPointAcrossLine(p2, a1, a2);
                  const src = worldToScreen(rc.x, rc.y);
                  const ang1 = Math.atan2(-(rp1.y - rc.y), rp1.x - rc.x);
                  const ang2 = Math.atan2(-(rp2.y - rc.y), rp2.x - rc.x);
                  // Reflection flips arc winding order
                  ctx.arc(src.x, src.y, ent.radius * camera.scale, ang1, ang2, !ent.ccw);
                }
                ctx.stroke();
              }
            };

            strokeMirrorGhost(
              isLocked ? 'rgba(124, 58, 237, 0.17)' : 'rgba(124, 58, 237, 0.10)',
              6,
              []
            );
            strokeMirrorGhost(
              isLocked ? 'rgba(124, 58, 237, 0.92)' : 'rgba(124, 58, 237, 0.65)',
              2.2,
              [7, 4]
            );
            ctx.setLineDash([]);
          }
        }
      }

      ctx.restore();
    }

    // Rectangular Matrix Array Tool: source highlight + real-time translucent matrix ghost preview & ΔX/ΔY pitch guides
    if (tool === 'ARRAY' && validArraySourceIds.length > 0) {
      ctx.save();

      // 1. Highlight selected (0, 0) source entities
      const strokeEntitiesAtOffset = (
        dx: number,
        dy: number,
        strokeStyle: string,
        lineWidth: number,
        dash: number[]
      ) => {
        ctx.strokeStyle = strokeStyle;
        ctx.lineWidth = lineWidth;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.setLineDash(dash);

        for (const eid of validArraySourceIds) {
          const ent = doc.entities[eid];
          if (!ent) continue;
          ctx.beginPath();
          if (ent.type === 'LINE') {
            const p1 = doc.points[ent.p1];
            const p2 = doc.points[ent.p2];
            if (!p1 || !p2) continue;
            const s1 = worldToScreen(p1.x + dx, p1.y + dy);
            const s2 = worldToScreen(p2.x + dx, p2.y + dy);
            ctx.moveTo(s1.x, s1.y);
            ctx.lineTo(s2.x, s2.y);
          } else if (ent.type === 'CIRCLE') {
            const c = doc.points[ent.center];
            if (!c) continue;
            const sc = worldToScreen(c.x + dx, c.y + dy);
            ctx.arc(sc.x, sc.y, ent.radius * camera.scale, 0, Math.PI * 2);
          } else {
            const c = doc.points[ent.center];
            const p1 = doc.points[ent.p1];
            const p2 = doc.points[ent.p2];
            if (!c || !p1 || !p2) continue;
            const sc = worldToScreen(c.x + dx, c.y + dy);
            const a1 = Math.atan2(-(p1.y - c.y), p1.x - c.x);
            const a2 = Math.atan2(-(p2.y - c.y), p2.x - c.x);
            ctx.arc(sc.x, sc.y, ent.radius * camera.scale, a1, a2, ent.ccw);
          }
          ctx.stroke();
        }
      };

      strokeEntitiesAtOffset(0, 0, 'rgba(2, 132, 199, 0.24)', 7, []);
      strokeEntitiesAtOffset(0, 0, '#0284C7', 2.4, []);

      // 2. Render live cloned cells for (row, col) != (0, 0)
      if (arrayValidation.ok) {
        const { rows, cols, colSpacing, rowSpacing } = parsedArrayParams;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            if (r === 0 && c === 0) continue;
            const dx = c * colSpacing;
            const dy = r * rowSpacing;
            strokeEntitiesAtOffset(dx, dy, 'rgba(2, 132, 199, 0.14)', 5.5, []);
            strokeEntitiesAtOffset(dx, dy, 'rgba(2, 132, 199, 0.88)', 2, [6, 4]);
          }
        }
        ctx.setLineDash([]);

        // 3. Draw ΔX and ΔY pitch guide arrows from source bounds center
        const srcBounds = computeEntitiesBounds(doc, validArraySourceIds);
        if (srcBounds) {
          const cx0 = (srcBounds.minX + srcBounds.maxX) * 0.5;
          const cy0 = (srcBounds.minY + srcBounds.maxY) * 0.5;
          const s0 = worldToScreen(cx0, cy0);

          const drawPitchGuide = (
            targetWorldX: number,
            targetWorldY: number,
            label: string
          ) => {
            const st = worldToScreen(targetWorldX, targetWorldY);
            const distPx = Math.hypot(st.x - s0.x, st.y - s0.y);
            if (distPx < 14) return;

            ctx.strokeStyle = 'rgba(3, 105, 161, 0.78)';
            ctx.fillStyle = '#0369A1';
            ctx.lineWidth = 1.4;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(s0.x, s0.y);
            ctx.lineTo(st.x, st.y);
            ctx.stroke();
            ctx.setLineDash([]);

            // Arrowhead at target end
            const ang = Math.atan2(st.y - s0.y, st.x - s0.x);
            const hl = 7;
            ctx.beginPath();
            ctx.moveTo(st.x, st.y);
            ctx.lineTo(st.x - hl * Math.cos(ang - 0.42), st.y - hl * Math.sin(ang - 0.42));
            ctx.lineTo(st.x - hl * Math.cos(ang + 0.42), st.y - hl * Math.sin(ang + 0.42));
            ctx.closePath();
            ctx.fill();

            // Compact midpoint label
            const mx = (s0.x + st.x) * 0.5;
            const my = (s0.y + st.y) * 0.5;
            ctx.font = '600 10px "IBM Plex Mono", monospace';
            const tw = ctx.measureText(label).width + 8;
            const th = 16;
            ctx.fillStyle = 'rgba(240, 249, 255, 0.94)';
            ctx.strokeStyle = 'rgba(2, 132, 199, 0.55)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.roundRect(mx - tw / 2, my - th / 2, tw, th, 3.5);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#0369A1';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, mx, my + 0.5);
          };

          if (cols > 1) {
            drawPitchGuide(cx0 + colSpacing, cy0, `ΔX ${colSpacing}mm`);
          }
          if (rows > 1) {
            drawPitchGuide(cx0, cy0 + rowSpacing, `ΔY ${rowSpacing}mm`);
          }
        }
      }

      ctx.restore();
    }

    // Marquee (box) selection overlay: live candidate entity halos + Window (blue solid) / Crossing (emerald dashed) rectangle
    if (marqueeBox && marqueeBox.active && marqueePreview) {
      ctx.save();
      const isCrossing = marqueePreview.mode === 'CROSSING';
      const strokeColor = isCrossing ? '#059669' : '#2563EB';
      const fillColor = isCrossing ? 'rgba(16, 185, 129, 0.11)' : 'rgba(37, 99, 235, 0.10)';
      const haloColor = isCrossing ? 'rgba(16, 185, 129, 0.28)' : 'rgba(37, 99, 235, 0.26)';

      // 1. Live candidate highlight halo around matched entities before mouse release
      if (marqueePreview.entityIds.length > 0) {
        ctx.strokeStyle = haloColor;
        ctx.lineWidth = 6.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.setLineDash([]);
        for (const eid of marqueePreview.entityIds) {
          const ent = doc.entities[eid];
          if (!ent) continue;
          ctx.beginPath();
          if (ent.type === 'LINE') {
            const p1 = doc.points[ent.p1];
            const p2 = doc.points[ent.p2];
            if (!p1 || !p2) continue;
            const s1 = worldToScreen(p1.x, p1.y);
            const s2 = worldToScreen(p2.x, p2.y);
            ctx.moveTo(s1.x, s1.y);
            ctx.lineTo(s2.x, s2.y);
          } else if (ent.type === 'CIRCLE') {
            const c = doc.points[ent.center];
            if (!c) continue;
            const sc = worldToScreen(c.x, c.y);
            ctx.arc(sc.x, sc.y, ent.radius * camera.scale, 0, Math.PI * 2);
          } else {
            const c = doc.points[ent.center];
            const p1 = doc.points[ent.p1];
            const p2 = doc.points[ent.p2];
            if (!c || !p1 || !p2) continue;
            const sc = worldToScreen(c.x, c.y);
            const a1 = Math.atan2(-(p1.y - c.y), p1.x - c.x);
            const a2 = Math.atan2(-(p2.y - c.y), p2.x - c.x);
            ctx.arc(sc.x, sc.y, ent.radius * camera.scale, a1, a2, ent.ccw);
          }
          ctx.stroke();
        }
      }

      // 2. Selection rectangle in screen space
      const rx = Math.min(marqueeBox.startScreen.x, marqueeBox.currentScreen.x);
      const ry = Math.min(marqueeBox.startScreen.y, marqueeBox.currentScreen.y);
      const rw = Math.abs(marqueeBox.currentScreen.x - marqueeBox.startScreen.x);
      const rh = Math.abs(marqueeBox.currentScreen.y - marqueeBox.startScreen.y);

      ctx.fillStyle = fillColor;
      ctx.fillRect(rx, ry, rw, rh);

      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1.4;
      ctx.setLineDash(isCrossing ? [6, 4] : []);
      ctx.strokeRect(rx + 0.5, ry + 0.5, rw, rh);
      ctx.setLineDash([]);

      // 3. Compact mode + live count badge anchored above the top-left corner of the marquee box
      const modeText = isCrossing
        ? `交叉框选 · 碰触 (${marqueePreview.entityIds.length})`
        : `窗口框选 · 包含 (${marqueePreview.entityIds.length})`;
      ctx.font = '600 10.5px "IBM Plex Sans", system-ui, sans-serif';
      const tw = ctx.measureText(modeText).width + 12;
      const th = 19;
      const bx = Math.min(Math.max(rx, 8), Math.max(8, size.width - tw - 8));
      const by = ry - th - 5 >= 48 ? ry - th - 5 : Math.min(ry + rh + 5, size.height - th - 48);

      ctx.fillStyle = strokeColor;
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, th, 4);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(modeText, bx + 6, by + th / 2 + 0.5);

      ctx.restore();
    }

    // 7. Live Sketch Edit Overlays (TRIM / EXTEND / OFFSET)
    if (tool === 'TRIM' && trimPreview) {
      ctx.save();
      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.setLineDash([6, 4]);
      if (trimPreview.kind === 'LINE') {
        const sa = worldToScreen(trimPreview.removeStart.x, trimPreview.removeStart.y);
        const sb = worldToScreen(trimPreview.removeEnd.x, trimPreview.removeEnd.y);
        ctx.beginPath();
        ctx.moveTo(sa.x, sa.y);
        ctx.lineTo(sb.x, sb.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#EF4444';
        for (const sp of [sa, sb]) {
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        const sc = worldToScreen(trimPreview.center.x, trimPreview.center.y);
        const sr = trimPreview.radius * camera.scale;
        ctx.beginPath();
        ctx.arc(sc.x, sc.y, Math.max(1, sr), -trimPreview.removeStartAngle, -trimPreview.removeEndAngle, true);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (tool === 'EXTEND' && extendPreview) {
      ctx.save();
      ctx.strokeStyle = '#2563EB';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.setLineDash([6, 4]);
      if (extendPreview.kind === 'LINE') {
        const sa = worldToScreen(extendPreview.fromPt.x, extendPreview.fromPt.y);
        const sb = worldToScreen(extendPreview.toPt.x, extendPreview.toPt.y);
        ctx.beginPath();
        ctx.moveTo(sa.x, sa.y);
        ctx.lineTo(sb.x, sb.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = '#2563EB';
        ctx.fillStyle = '#FFFFFF';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sb.x, sb.y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        const sc = worldToScreen(extendPreview.center.x, extendPreview.center.y);
        const sr = extendPreview.radius * camera.scale;
        ctx.beginPath();
        ctx.arc(sc.x, sc.y, Math.max(1, sr), -extendPreview.extStartAngle, -extendPreview.extEndAngle, true);
        ctx.stroke();
        const st = worldToScreen(extendPreview.toPt.x, extendPreview.toPt.y);
        ctx.setLineDash([]);
        ctx.fillStyle = '#2563EB';
        ctx.beginPath();
        ctx.arc(st.x, st.y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    if (tool === 'OFFSET' && offsetPreview) {
      ctx.save();
      ctx.strokeStyle = '#0891B2';
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.setLineDash([6, 4]);
      for (const item of offsetPreview.items) {
        if (item.kind === 'LINE') {
          const sa = worldToScreen(item.p1.x, item.p1.y);
          const sb = worldToScreen(item.p2.x, item.p2.y);
          ctx.beginPath();
          ctx.moveTo(sa.x, sa.y);
          ctx.lineTo(sb.x, sb.y);
          ctx.stroke();
        } else if (item.kind === 'CIRCLE') {
          const sc = worldToScreen(item.center.x, item.center.y);
          ctx.beginPath();
          ctx.arc(sc.x, sc.y, Math.max(1, item.radius * camera.scale), 0, Math.PI * 2);
          ctx.stroke();
        } else {
          const sc = worldToScreen(item.center.x, item.center.y);
          ctx.beginPath();
          ctx.arc(sc.x, sc.y, Math.max(1, item.radius * camera.scale), -item.startAngle, -item.endAngle, true);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    ctx.restore();
  }, [
    activeRotatePivot,
    activeSnap,
    arcDraft,
    arrayValidation,
    booleanContourA,
    booleanContourB,
    booleanLivePreview,
    booleanOp,
    booleanPreview,
    camera,
    chamferFirstLine,
    circleCenter,
    conflictEntityIds,
    constraintFilter,
    cursorWorld,
    diagnosticEntityIds,
    diagnosticPointIds,
    doc,
    dofViewEnabled,
    editingGroupId,
    effectiveRotateEntityIds,
    extendPreview,
    filterState,
    hoveredBooleanContour,
    hoveredConstraintId,
    hoveredEntityId,
    hoveredMirrorAxisId,
    hoveredPointId,
    hoveredSmartRecId,
    lineStart,
    marqueeBox,
    marqueePreview,
    mirrorPickStep,
    offsetPreview,
    parsedArrayParams,
    previewMirrorAxisId,
    rectStart,
    rotateAngleInput,
    rotateDrag,
    rotateHoveredPresetDeg,
    rotatePickingPivot,
    rotatePreviewVisible,
    screenToWorld,
    selectedEntities,
    selectedPoints,
    showConstraints,
    showDimensions,
    showGrid,
    size,
    smartRecs,
    solveResult,
    tool,
    trimPreview,
    validArraySourceIds,
    validMirrorAxisId,
    validMirrorSourceIds,
    worldToScreen,
  ]);

  // Mouse handlers
  const getLocalMouse = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { sx: e.clientX - rect.left, sy: e.clientY - rect.top };
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const { sx, sy } = getLocalMouse(e);
    const before = screenToWorld(sx, sy);
    const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
    const nextScale = Math.max(0.35, Math.min(25, camera.scale * factor));
    const nextCx = before.x - (sx - size.width / 2) / nextScale;
    const nextCy = before.y + (sy - size.height / 2) / nextScale;
    setCamera({ cx: nextCx, cy: nextCy, scale: nextScale });
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { sx, sy } = getLocalMouse(e);

    // Right click cancels current drawing operation
    if (e.button === 2) {
      setLineStart(null);
      setRectStart(null);
      setCircleCenter(null);
      setArcDraft(null);
      setRotateDrag(null);
      setRotatePickingPivot(false);
      setMarqueeBox(null);
      return;
    }

    // Middle click or Pan tool pans viewport
    if (e.button === 1 || tool === 'PAN') {
      isPanningRef.current = true;
      panStartRef.current = { mx: e.clientX, my: e.clientY, cx: camera.cx, cy: camera.cy };
      return;
    }

    const rawW = screenToWorld(sx, sy);
    const snapped = computeSnap(rawW);

    if (tool === 'SELECT') {
      const hit = hitTest(sx, sy);

      // Clicking a dimension box opens inline value editor right over the canvas!
      if (hit.dimId) {
        const c = doc.constraints[hit.dimId];
        if (c && c.value !== undefined) {
          const meta = CONSTRAINT_META[c.type];
          const unit = c.type === 'ANGLE' ? '°' : 'mm';
          setInlineDim({
            constraintId: c.id,
            constraintType: c.type,
            sx,
            sy,
            value: c.value.toFixed(1),
            label: meta.label,
            unit,
          });
        }
        return;
      }

      // Clicking a geometric constraint micro-icon selects all entities/points in that relationship!
      if (hit.markerBox) {
        setInlineDim(null);
        onSelectEntities(hit.markerBox.entities, hit.markerBox.points);
        return;
      }

      setInlineDim(null);

      if (hit.pointId) {
        if (isPointLocked(doc, hit.pointId)) {
          const lockedOwner = Object.values(doc.entities).find((ent) => {
            if (!isEntityLocked(doc, ent)) return false;
            if (ent.type === 'LINE') return ent.p1 === hit.pointId || ent.p2 === hit.pointId;
            if (ent.type === 'CIRCLE') return ent.center === hit.pointId;
            return ent.center === hit.pointId || ent.p1 === hit.pointId || ent.p2 === hit.pointId;
          });
          if (lockedOwner) {
            onLockedEntityAttempt?.(lockedOwner.id, getEntityLayer(doc, lockedOwner).name);
          }
          return;
        }

        const ptGroups = findGroupsForPoint(doc, hit.pointId);
        const lockedGroup = ptGroups.find((g) => g.id !== editingGroupId) ?? null;

        // Outside group edit mode, clicking/dragging any vertex of a grouped entity selects & moves the whole group as a unit
        if (lockedGroup && !ptGroups.some((g) => g.id === editingGroupId)) {
          if (editingGroupId) {
            onExitGroupEdit();
          }
          const nextEnts = toggleEntityWithGroupAwareness(
            doc,
            selectedEntities,
            lockedGroup.entityIds[0],
            e.shiftKey,
            null
          ).filter((id) => isEntityVisible(doc, id) && !isEntityLocked(doc, id));
          onSelectEntities(nextEnts, e.shiftKey ? selectedPoints : []);

          const pids = collectDragPointIdsForEntities(doc, lockedGroup.entityIds).filter(
            (pid) => !isPointLocked(doc, pid)
          );
          const origPositions: Record<PointId, Vec2> = {};
          for (const pid of pids) {
            if (doc.points[pid]) {
              origPositions[pid] = { x: doc.points[pid].x, y: doc.points[pid].y };
            }
          }
          if (pids.length > 0) {
            draggingRef.current = {
              pointIds: pids,
              origPositions,
              startWorld: rawW,
              mode: 'RIGID_MOVE',
              normalAxis: null,
              didDrag: false,
              deferredClickSelection: null,
              clearSelectionOnClick: false,
            };
          }
          return;
        }

        const nextPts = e.shiftKey
          ? selectedPoints.includes(hit.pointId)
            ? selectedPoints.filter((id) => id !== hit.pointId)
            : [...selectedPoints, hit.pointId]
          : [hit.pointId];
        onSelectEntities(e.shiftKey ? selectedEntities : [], nextPts);

        // Begin live parametric dragging of this vertex (pure corner/vertex resize)
        const pt = doc.points[hit.pointId];
        if (pt) {
          draggingRef.current = {
            pointIds: [hit.pointId],
            origPositions: { [hit.pointId]: { x: pt.x, y: pt.y } },
            startWorld: rawW,
            mode: 'VERTEX_RESIZE',
            normalAxis: null,
            didDrag: false,
            deferredClickSelection: null,
            clearSelectionOnClick: false,
          };
        }
        return;
      }

      if (hit.entityId) {
        if (isEntityLocked(doc, hit.entityId)) {
          onLockedEntityAttempt?.(hit.entityId, getEntityLayer(doc, hit.entityId).name);
          return;
        }

        let effectiveEditGroupId = editingGroupId;
        if (effectiveEditGroupId) {
          const activeMembers = doc.groups?.[effectiveEditGroupId]?.entityIds ?? [];
          if (!activeMembers.includes(hit.entityId)) {
            onExitGroupEdit();
            effectiveEditGroupId = null;
          }
        }

        const dragPlan = resolveEntityDragPlan(
          doc,
          selectedEntities,
          hit.entityId,
          effectiveEditGroupId,
          e.shiftKey
        );

        // Preserve multi-selection while dragging an already-selected entity (narrow on click-without-drag)
        if (!dragPlan.deferredClickSelection) {
          const nextEnts = toggleEntityWithGroupAwareness(
            doc,
            selectedEntities,
            hit.entityId,
            e.shiftKey,
            effectiveEditGroupId
          ).filter((id) => isEntityVisible(doc, id) && !isEntityLocked(doc, id));
          onSelectEntities(nextEnts, e.shiftKey ? selectedPoints : []);
        }

        const pids = collectDragPointIdsForEntities(doc, dragPlan.dragEntityIds).filter(
          (pid) => !isPointLocked(doc, pid)
        );
        if (pids.length > 0) {
          const origPositions: Record<PointId, Vec2> = {};
          for (const pid of pids) {
            if (doc.points[pid]) {
              origPositions[pid] = { x: doc.points[pid].x, y: doc.points[pid].y };
            }
          }
          draggingRef.current = {
            pointIds: pids,
            origPositions,
            startWorld: rawW,
            mode: dragPlan.mode,
            normalAxis: dragPlan.normalAxis,
            didDrag: false,
            deferredClickSelection: dragPlan.deferredClickSelection,
            clearSelectionOnClick: false,
          };
        }
        return;
      }

      // Pressing inside a selected closed polygon (e.g., selected rectangle) initiates pure RIGID_MOVE
      if (
        !e.shiftKey &&
        selectedEntities.length >= 3 &&
        isPointInsideSelectedClosedPolygon(doc, selectedEntities, rawW)
      ) {
        const pids = collectDragPointIdsForEntities(doc, selectedEntities).filter(
          (pid) => !isPointLocked(doc, pid)
        );
        if (pids.length > 0) {
          const origPositions: Record<PointId, Vec2> = {};
          for (const pid of pids) {
            if (doc.points[pid]) {
              origPositions[pid] = { x: doc.points[pid].x, y: doc.points[pid].y };
            }
          }
          draggingRef.current = {
            pointIds: pids,
            origPositions,
            startWorld: rawW,
            mode: 'RIGID_MOVE',
            normalAxis: null,
            didDrag: false,
            deferredClickSelection: null,
            clearSelectionOnClick: true,
          };
          return;
        }
      }

      // Pressed on empty canvas space -> begin marquee box selection (or clear on simple click release)
      setMarqueeBox({
        target: 'SELECT',
        startScreen: { x: sx, y: sy },
        currentScreen: { x: sx, y: sy },
        startWorld: rawW,
        currentWorld: rawW,
        additive: e.shiftKey,
        active: false,
      });
      return;
    }

    if (tool === 'LINE') {
      if (!lineStart) {
        setLineStart({ x: snapped.x, y: snapped.y, existingId: snapped.pointId });
      } else {
        if (dist(lineStart, snapped) > 1.0) {
          const endPid = onCreateLine(lineStart, {
            x: snapped.x,
            y: snapped.y,
            existingId: snapped.pointId,
          });
          // Chain seamlessly from end point unless closed onto existing vertex
          if (snapped.pointId) {
            setLineStart(null);
          } else {
            setLineStart({ x: snapped.x, y: snapped.y, existingId: endPid ?? undefined });
          }
        }
      }
      return;
    }

    if (tool === 'RECTANGLE') {
      if (!rectStart) {
        setRectStart({ x: snapped.x, y: snapped.y });
      } else {
        if (Math.abs(snapped.x - rectStart.x) > 2 && Math.abs(snapped.y - rectStart.y) > 2) {
          onCreateRect(rectStart.x, rectStart.y, snapped.x, snapped.y);
        }
        setRectStart(null);
      }
      return;
    }

    if (tool === 'CIRCLE') {
      if (!circleCenter) {
        setCircleCenter({ x: snapped.x, y: snapped.y, existingId: snapped.pointId });
      } else {
        const r = dist(circleCenter, snapped);
        if (r > 1.5) {
          onCreateCircle(circleCenter, r);
        }
        setCircleCenter(null);
      }
      return;
    }

    if (tool === 'ARC') {
      if (!arcDraft) {
        setArcDraft({ center: { x: snapped.x, y: snapped.y, existingId: snapped.pointId } });
      } else if (!arcDraft.p1) {
        const r = dist(arcDraft.center, snapped);
        if (r > 1.5) {
          setArcDraft({ ...arcDraft, p1: { x: snapped.x, y: snapped.y }, radius: r });
        }
      } else {
        const r = arcDraft.radius ?? dist(arcDraft.center, arcDraft.p1);
        const ang2 = Math.atan2(snapped.y - arcDraft.center.y, snapped.x - arcDraft.center.x);
        const p2OnCircle = {
          x: arcDraft.center.x + Math.cos(ang2) * r,
          y: arcDraft.center.y + Math.sin(ang2) * r,
        };
        if (dist(arcDraft.p1, p2OnCircle) > 1.5) {
          onCreateArc(arcDraft.center, arcDraft.p1, p2OnCircle, r);
        }
        setArcDraft(null);
      }
      return;
    }

    if (tool === 'ROTATE') {
      if (rotatePickingPivot) {
        const label = snapped.pointId
          ? snapped.pointId
          : snapped.kind === 'CENTER'
            ? '圆心'
            : snapped.kind === 'MIDPOINT'
              ? '中点'
              : '自定义点';
        setManualRotatePivot({
          x: snapped.x,
          y: snapped.y,
          pointId: snapped.pointId,
          label,
        });
        setRotatePickingPivot(false);
        return;
      }

      if (effectiveRotateEntityIds.length === 0) return;

      const dx = rawW.x - activeRotatePivot.x;
      const dy = rawW.y - activeRotatePivot.y;
      const distPx = Math.hypot(dx, dy) * camera.scale;
      if (distPx < 8) {
        // Clicking directly on the pivot bullseye enters pivot picking mode
        setRotatePickingPivot(true);
        return;
      }

      setRotateDrag({
        startAngleRad: Math.atan2(dy, dx),
        currentAngleDeg: 0,
        startWorld: rawW,
        radiusPx: distPx,
      });
      return;
    }

    if (tool === 'MIRROR') {
      const hit = hitTest(sx, sy);
      if (!hit.entityId) {
        if (mirrorPickStep === 'ENTITIES') {
          setMarqueeBox({
            target: 'MIRROR',
            startScreen: { x: sx, y: sy },
            currentScreen: { x: sx, y: sy },
            startWorld: rawW,
            currentWorld: rawW,
            additive: e.shiftKey,
            active: false,
          });
        }
        return;
      }
      const ent = doc.entities[hit.entityId];
      if (!ent) return;

      if (mirrorPickStep === 'AXIS') {
        if (ent.type === 'LINE') {
          setMirrorAxisId(ent.id);
          setMirrorSourceIds((prev) => prev.filter((id) => id !== ent.id));
        }
        return;
      }

      // In ENTITIES step: clicking a construction line when sources are already chosen smartly assigns it as axis
      if (
        ent.type === 'LINE' &&
        ent.construction &&
        validMirrorSourceIds.length > 0 &&
        !validMirrorAxisId &&
        !e.shiftKey
      ) {
        setMirrorAxisId(ent.id);
        return;
      }

      // Toggle entity in mirror source set
      if (ent.id === validMirrorAxisId) {
        setMirrorAxisId(null);
      }
      setMirrorSourceIds((prev) =>
        prev.includes(ent.id) ? prev.filter((id) => id !== ent.id) : [...prev, ent.id]
      );
      return;
    }

    if (tool === 'ARRAY') {
      const hit = hitTest(sx, sy);
      if (!hit.entityId) {
        setMarqueeBox({
          target: 'ARRAY',
          startScreen: { x: sx, y: sy },
          currentScreen: { x: sx, y: sy },
          startWorld: rawW,
          currentWorld: rawW,
          additive: e.shiftKey,
          active: false,
        });
        return;
      }
      const ent = doc.entities[hit.entityId];
      if (!ent) return;
      setArraySourceIds((prev) => {
        const next = prev.includes(ent.id)
          ? prev.filter((id) => id !== ent.id)
          : [...prev, ent.id];
        if (prev.length === 0 && next.length > 0) {
          const suggested = suggestArraySpacing(doc, next);
          setArrayColSpacingInput(String(suggested.colSpacing));
          setArrayRowSpacingInput(String(suggested.rowSpacing));
        }
        return next;
      });
      return;
    }

    if (tool === 'TRIM') {
      onTrimAtPoint?.(rawW, Math.max(4, 14 / camera.scale));
      return;
    }

    if (tool === 'EXTEND') {
      onExtendAtPoint?.(rawW, Math.max(4, 14 / camera.scale));
      return;
    }

    if (tool === 'OFFSET') {
      const targetId = offsetHoverTargetId ?? hitTest(sx, sy).entityId;
      if (targetId) {
        onOffsetEntity?.(targetId, rawW, offsetDistance, {
          parametric: offsetParametric,
          offsetContour,
        });
      }
      return;
    }

    if (tool === 'CHAMFER' || tool === 'FILLET') {
      const hit = hitTest(sx, sy);
      if (hit.entityId && doc.entities[hit.entityId]?.type === 'LINE') {
        onCornerToolPick(hit.entityId);
      }
      return;
    }

    if (tool === 'BOOLEAN') {
      const pickContourAt = (): ClosedContour | null => {
        const hit = hitTest(sx, sy);
        if (hit.entityId) {
          const byEdge = findContourByEntity(closedContours, hit.entityId);
          if (byEdge) return byEdge;
        }
        // Also allow clicking anywhere inside a closed contour (preferring smallest enclosing area)
        const enclosing = closedContours
          .filter((c) => classifyPointInContour(rawW, c).state === 'INSIDE')
          .sort((a, b) => a.area - b.area);
        return enclosing[0] ?? null;
      };

      const picked = pickContourAt();
      if (!picked) {
        setBooleanContourAId(null);
        setBooleanContourBId(null);
        return;
      }

      if (!booleanContourAId || (booleanContourAId && booleanContourBId)) {
        setBooleanContourAId(picked.id);
        setBooleanContourBId(null);
      } else if (picked.id === booleanContourAId) {
        setBooleanContourAId(null);
      } else {
        setBooleanContourBId(picked.id);
      }
      return;
    }

    if (tool === 'DIMENSION') {
      const hit = hitTest(sx, sy);
      if (hit.dimId) {
        const c = doc.constraints[hit.dimId];
        if (c && c.value !== undefined) {
          setInlineDim({
            constraintId: c.id,
            constraintType: c.type,
            sx,
            sy,
            value: c.formula ? `=${c.formula}` : c.value.toFixed(1),
            label: CONSTRAINT_META[c.type].label,
            unit: c.type === 'ANGLE' ? '°' : 'mm',
          });
        }
        return;
      }
      if (hit.entityId) {
        onDimensionToolPick(hit.entityId);
      }
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { sx, sy } = getLocalMouse(e);
    const w = screenToWorld(sx, sy);
    setCursorWorld(w);

    if (isPanningRef.current) {
      const dx = (e.clientX - panStartRef.current.mx) / camera.scale;
      const dy = (e.clientY - panStartRef.current.my) / camera.scale;
      setCamera((prev) => ({
        ...prev,
        cx: panStartRef.current.cx - dx,
        cy: panStartRef.current.cy + dy,
      }));
      return;
    }

    if (marqueeBox) {
      const dragPx = Math.hypot(sx - marqueeBox.startScreen.x, sy - marqueeBox.startScreen.y);
      setMarqueeBox((prev) =>
        prev
          ? {
              ...prev,
              currentScreen: { x: sx, y: sy },
              currentWorld: w,
              active: prev.active || dragPx >= 4,
            }
          : null
      );
      return;
    }

    if (draggingRef.current) {
      const drag = draggingRef.current;
      const dx = w.x - drag.startWorld.x;
      const dy = w.y - drag.startWorld.y;
      if (drag.didDrag || Math.hypot(dx, dy) > 0.25) {
        drag.didDrag = true;
        if (activeDragMode !== drag.mode) {
          setActiveDragMode(drag.mode);
        }
        const targets = computeDragTargets(
          drag.pointIds,
          drag.origPositions,
          dx,
          dy,
          drag.mode,
          drag.normalAxis
        );
        onDragPoints(targets, false, drag.mode);
      }
      return;
    }

    if (rotateDrag) {
      const dx = w.x - activeRotatePivot.x;
      const dy = w.y - activeRotatePivot.y;
      if (Math.hypot(dx, dy) > 1e-4) {
        const curAngleRad = Math.atan2(dy, dx);
        let deltaDeg = ((curAngleRad - rotateDrag.startAngleRad) * 180) / Math.PI;
        while (deltaDeg > 180) deltaDeg -= 360;
        while (deltaDeg <= -180) deltaDeg += 360;
        if (e.shiftKey) {
          deltaDeg = Math.round(deltaDeg / 15) * 15;
        } else {
          deltaDeg = Math.round(deltaDeg * 2) / 2;
        }
        setRotateDrag((prev) =>
          prev
            ? {
                ...prev,
                currentAngleDeg: deltaDeg,
                radiusPx: Math.hypot(dx, dy) * camera.scale,
              }
            : null
        );
      }
      return;
    }

    if (tool === 'ROTATE') {
      setHoveredEntityId(null);
      setHoveredPointId(null);
      if (hoveredMarkerTip) {
        setHoveredMarkerTip(null);
        onHoverConstraint(null);
      }
      setActiveSnap(rotatePickingPivot ? computeSnap(w) : null);
      return;
    }

    if (tool === 'MIRROR') {
      const hit = hitTest(sx, sy);
      setHoveredEntityId(hit.entityId);
      setHoveredPointId(null);
      const isLine = Boolean(hit.entityId && doc.entities[hit.entityId]?.type === 'LINE');
      setHoveredMirrorAxisId(isLine ? hit.entityId : null);
      if (hoveredMarkerTip) {
        setHoveredMarkerTip(null);
        onHoverConstraint(null);
      }
      setActiveSnap(null);
      return;
    }

    if (tool === 'ARRAY') {
      const hit = hitTest(sx, sy);
      setHoveredEntityId(hit.entityId);
      setHoveredPointId(null);
      if (hoveredMarkerTip) {
        setHoveredMarkerTip(null);
        onHoverConstraint(null);
      }
      setActiveSnap(null);
      return;
    }

    if (tool === 'BOOLEAN') {
      const hit = hitTest(sx, sy);
      let hoverContour = hit.entityId ? findContourByEntity(closedContours, hit.entityId) : null;
      if (!hoverContour) {
        const enclosing = closedContours
          .filter((c) => classifyPointInContour(w, c).state === 'INSIDE')
          .sort((a, b) => a.area - b.area);
        hoverContour = enclosing[0] ?? null;
      }
      setHoveredBooleanContourId(hoverContour?.id ?? null);
      setHoveredEntityId(hit.entityId);
      setHoveredPointId(null);
      setActiveSnap(null);
      return;
    }

    if (
      tool === 'SELECT' ||
      tool === 'CHAMFER' ||
      tool === 'FILLET' ||
      tool === 'DIMENSION' ||
      tool === 'TRIM' ||
      tool === 'EXTEND' ||
      tool === 'OFFSET'
    ) {
      const hit = hitTest(sx, sy);
      setHoveredEntityId(hit.entityId);
      setHoveredPointId(hit.pointId);
      if (tool === 'SELECT') {
        if (hit.pointId) {
          const ptGroups = findGroupsForPoint(doc, hit.pointId);
          const lockedGrp = ptGroups.find((g) => g.id !== editingGroupId);
          setHoveredSelectCursor(lockedGrp ? 'move' : 'pointer');
        } else if (hit.entityId) {
          const grp = findGroupForEntity(doc, hit.entityId);
          const inLockedGrp = Boolean(grp && grp.id !== editingGroupId);
          if (
            inLockedGrp ||
            (selectedEntities.length > 1 && selectedEntities.includes(hit.entityId))
          ) {
            setHoveredSelectCursor('move');
          } else {
            const norm = getConnectedEdgeNormalAxis(doc, hit.entityId);
            if (norm?.orientation === 'HORIZONTAL') {
              setHoveredSelectCursor('ns-resize');
            } else if (norm?.orientation === 'VERTICAL') {
              setHoveredSelectCursor('ew-resize');
            } else {
              setHoveredSelectCursor('move');
            }
          }
        } else if (
          selectedEntities.length >= 3 &&
          isPointInsideSelectedClosedPolygon(doc, selectedEntities, w)
        ) {
          setHoveredSelectCursor('move');
        } else if (hit.markerBox || hit.dimId) {
          setHoveredSelectCursor('pointer');
        } else {
          setHoveredSelectCursor(null);
        }
      } else {
        setHoveredSelectCursor(null);
      }
      if (hit.markerBox) {
        onHoverConstraint(hit.markerBox.constraintId);
        setHoveredMarkerTip({ sx: hit.markerBox.sx, sy: hit.markerBox.sy, text: hit.markerBox.tooltip });
      } else {
        if (hoveredMarkerTip) {
          setHoveredMarkerTip(null);
          onHoverConstraint(null);
        }
      }
      setActiveSnap(null);
    } else {
      setHoveredEntityId(null);
      setHoveredPointId(null);
      setHoveredSelectCursor(null);
      if (hoveredMarkerTip) {
        setHoveredMarkerTip(null);
        onHoverConstraint(null);
      }
      setActiveSnap(computeSnap(w));
    }
  };

  const handleMouseUp = () => {
    isPanningRef.current = false;
    if (draggingRef.current) {
      const drag = draggingRef.current;
      draggingRef.current = null;
      setActiveDragMode(null);
      if (drag.didDrag) {
        onDragPoints([], true, drag.mode);
      } else if (drag.deferredClickSelection) {
        onSelectEntities(drag.deferredClickSelection, []);
      } else if (drag.clearSelectionOnClick) {
        onSelectEntities([], []);
      }
    }
    if (rotateDrag) {
      const committedDeg = rotateDrag.currentAngleDeg;
      setRotateDrag(null);
      if (Math.abs(committedDeg) >= 0.5) {
        setRotatePreviewVisible(false);
        onRotateEntities({
          entityIds: effectiveRotateEntityIds,
          pivot: { x: activeRotatePivot.x, y: activeRotatePivot.y },
          angleDeg: committedDeg,
          pivotLabel: activeRotatePivot.label,
        });
      }
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (tool !== 'SELECT') return;
    const { sx, sy } = getLocalMouse(e);
    const hit = hitTest(sx, sy);
    if (hit.dimId || hit.markerBox) return;

    if (hit.entityId) {
      const grp = findGroupForEntity(doc, hit.entityId);
      if (grp && editingGroupId !== grp.id) {
        onEnterGroupEdit(grp.id);
        onSelectEntities([hit.entityId], []);
        return;
      }
      // Double-clicking an edge of a closed contour (e.g. rectangle) selects the whole loop for rigid moving
      const loopIds = findConnectedContourEntityIds(doc, hit.entityId);
      if (loopIds.length > 1) {
        onSelectEntities(loopIds, []);
      }
      return;
    }

    if (hit.pointId) {
      const ptGroups = findGroupsForPoint(doc, hit.pointId);
      if (ptGroups.length > 0 && editingGroupId !== ptGroups[0].id) {
        onEnterGroupEdit(ptGroups[0].id);
        onSelectEntities([], [hit.pointId]);
      }
      return;
    }

    if (editingGroupId) {
      onExitGroupEdit();
    }
  };

  const selectCursorClass =
    activeDragMode === 'RIGID_MOVE'
      ? 'cursor-grabbing'
      : hoveredSelectCursor === 'move'
        ? 'cursor-move'
        : hoveredSelectCursor === 'ns-resize'
          ? 'cursor-ns-resize'
          : hoveredSelectCursor === 'ew-resize'
            ? 'cursor-ew-resize'
            : hoveredSelectCursor === 'pointer' ||
                hoveredEntityId ||
                hoveredPointId ||
                hoveredMarkerTip
              ? 'cursor-pointer'
              : 'cursor-default';

  const cursorClass =
    marqueeBox?.active
      ? 'cursor-crosshair'
      : tool === 'PAN'
        ? 'cursor-grab active:cursor-grabbing'
        : tool === 'ROTATE'
          ? rotatePickingPivot
            ? 'cursor-crosshair'
            : rotateDrag
              ? 'cursor-grabbing'
              : 'cursor-grab'
          : tool === 'MIRROR' || tool === 'ARRAY'
            ? hoveredEntityId
              ? 'cursor-pointer'
              : 'cursor-default'
            : tool === 'BOOLEAN'
              ? hoveredBooleanContour
                ? 'cursor-pointer'
                : 'cursor-default'
              : tool === 'SELECT'
                ? selectCursorClass
                : 'cursor-crosshair';

  const dofCounts = Object.values(solveResult.entityDof).reduce(
    (acc, info) => {
      acc[info.level] += 1;
      return acc;
    },
    { FULLY: 0, PARTIAL: 0, HIGH: 0 }
  );

  const activeGridStep = computeGridStep(camera.scale);
  const arrayGroupCount = Object.values(doc.groups ?? {}).filter((g) => Boolean(g.arrayMeta)).length;
  const docLayers = getDocumentLayers(doc);
  const activeLayer = getActiveLayer(doc);
  const layerStats = getHiddenAndLockedEntityCounts(doc);

  return (
    <div
      ref={containerRef}
      className="relative flex-1 h-full overflow-hidden bg-slate-50 select-none"
      data-testid="cad-viewport"
      data-dof={solveResult.dof}
      data-dof-view={dofViewEnabled ? 'on' : 'off'}
      data-marquee-active={marqueeBox?.active ? 'yes' : 'no'}
      data-marquee-mode={marqueePreview?.mode ?? 'none'}
      data-marquee-count={marqueePreview?.entityIds.length ?? 0}
      data-grid-visible={showGrid ? 'on' : 'off'}
      data-constraint-filter={serializeConstraintFilterValue(constraintFilter)}
      data-filtered-constraint-count={filterState.matchCount}
      data-filtered-entity-count={filterState.matchingEntityIds.size}
      data-diagnostic-entity-count={diagnosticEntityIds.length}
      data-diagnostic-point-count={diagnosticPointIds.length}
      data-smart-rec-count={smartRecs?.recommendations.length ?? 0}
      data-boolean-contours={closedContours.length}
      data-boolean-ready={booleanContourA && booleanContourB && booleanPreview?.ok ? 'yes' : 'no'}
      data-boolean-live-preview={booleanLivePreview ? 'on' : 'off'}
      data-boolean-preview-visible={
        tool === 'BOOLEAN' && booleanLivePreview && booleanPreview?.ok ? 'yes' : 'no'
      }
      data-boolean-preview-mode={
        tool === 'BOOLEAN' && booleanLivePreview && booleanPreview?.ok
          ? booleanPreview.locked
            ? 'locked'
            : 'hover'
          : 'none'
      }
      data-tool={tool}
      data-rotate-pivot={`${activeRotatePivot.x.toFixed(1)},${activeRotatePivot.y.toFixed(1)}`}
      data-mirror-sources={validMirrorSourceIds.length}
      data-mirror-axis={validMirrorAxisId ?? ''}
      data-mirror-preview={validMirrorSourceIds.length > 0 && previewMirrorAxisId ? 'yes' : 'no'}
      data-array-sources={validArraySourceIds.length}
      data-array-group-count={arrayGroupCount}
      data-group-count={Object.keys(doc.groups ?? {}).length}
      data-editing-group={editingGroupId ?? ''}
      data-layer-count={docLayers.length}
      data-active-layer={activeLayer.id}
      data-hidden-entity-count={layerStats.hiddenCount}
      data-locked-entity-count={layerStats.lockedCount}
      data-selected-entities={selectedEntities.join(',')}
      data-active-drag-mode={activeDragMode ?? 'none'}
      data-entity-count={Object.keys(doc.entities).length}
      data-constraint-count={Object.keys(doc.constraints).length}
    >
      {/* Top-of-Canvas DOF View Switch, Constraint Filter Dropdown & Live Legend */}
      <div
        className="absolute top-3 left-3 z-20 flex flex-wrap items-center gap-2.5 max-w-[calc(100%-180px)] px-2.5 py-1.5 bg-white/95 backdrop-blur-sm border border-slate-200 rounded-md shadow-xs"
        data-testid="dof-view-bar"
      >
        <button
          type="button"
          role="switch"
          aria-checked={dofViewEnabled}
          aria-label="切换 DOF 自由度视图"
          data-testid="dof-view-toggle"
          onClick={onToggleDofView}
          className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
        >
          <Gauge
            className={`w-3.5 h-3.5 transition-colors ${
              dofViewEnabled ? 'text-blue-600' : 'text-slate-500'
            }`}
          />
          <span className="whitespace-nowrap">DOF 视图</span>
          <span
            aria-hidden="true"
            className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
              dofViewEnabled ? 'bg-blue-600' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-xs transition-transform ${
                dofViewEnabled ? 'translate-x-3.5' : 'translate-x-0.5'
              }`}
            />
          </span>
        </button>

        <span className="w-px h-3.5 bg-slate-200" aria-hidden="true" />

        {/* Constraint Type Filter Dropdown */}
        <div className="inline-flex items-center gap-1.5">
          <Filter
            className={`w-3.5 h-3.5 shrink-0 ${
              filterState.isActive ? 'text-violet-600' : 'text-slate-500'
            }`}
            aria-hidden="true"
          />
          <label
            htmlFor="constraint-filter-select"
            className="text-xs font-medium text-slate-700 whitespace-nowrap"
          >
            约束过滤
          </label>
          {(() => {
            const serializedFilter = serializeConstraintFilterValue(constraintFilter);
            const hvCount =
              (filterState.countsByType.HORIZONTAL ?? 0) +
              (filterState.countsByType.VERTICAL ?? 0);
            const ppCount =
              (filterState.countsByType.PARALLEL ?? 0) +
              (filterState.countsByType.PERPENDICULAR ?? 0);
            const isKnownOption =
              serializedFilter === 'ALL' ||
              serializedFilter === 'GEO:HORIZONTAL,VERTICAL' ||
              serializedFilter === 'GEO:PARALLEL,PERPENDICULAR' ||
              !serializedFilter.startsWith('GEO:');
            return (
              <select
                id="constraint-filter-select"
                aria-label="约束过滤"
                data-testid="constraint-filter-select"
                value={serializedFilter}
                onChange={(e) =>
                  onChangeConstraintFilter(parseConstraintFilterSelectValue(e.target.value))
                }
                className={`text-xs font-medium rounded border px-2 py-0.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600 ${
                  filterState.isActive
                    ? 'bg-violet-50 border-violet-300 text-violet-900'
                    : 'bg-slate-50 border-slate-200 text-slate-800 hover:border-slate-300'
                }`}
              >
                <option value="ALL">全部约束 ({filterState.totalConstraints})</option>
                {!isKnownOption && (
                  <option value={serializedFilter}>
                    组合：{describeConstraintFilter(constraintFilter)} ({filterState.matchCount})
                  </option>
                )}
                <optgroup label="常用几何组合">
                  <option value="GEO:HORIZONTAL,VERTICAL">H/V 水平/竖直 ({hvCount})</option>
                  <option value="GEO:PARALLEL,PERPENDICULAR">//⊥ 平行/垂直 ({ppCount})</option>
                </optgroup>
                <optgroup label="几何关系约束">
                  {GEOMETRIC_FILTER_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {formatConstraintFilterOptionLabel(t, filterState.countsByType[t] ?? 0)}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="尺寸驱动约束">
                  {DIMENSIONAL_FILTER_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {formatConstraintFilterOptionLabel(t, filterState.countsByType[t] ?? 0)}
                    </option>
                  ))}
                </optgroup>
              </select>
            );
          })()}

          {filterState.isActive && (
            <>
              <span
                className={`text-[11px] font-mono tabular-nums whitespace-nowrap ${
                  filterState.matchCount > 0 ? 'text-violet-700 font-semibold' : 'text-slate-400'
                }`}
                data-testid="constraint-filter-count"
              >
                命中 {filterState.matchCount} 项
              </span>
              <button
                type="button"
                onClick={() => onChangeConstraintFilter('ALL')}
                aria-label="清除约束过滤"
                data-testid="clear-constraint-filter"
                title="显示全部约束"
                className="p-0.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>

        <span className="w-px h-3.5 bg-slate-200" aria-hidden="true" />

        {/* Active Drawing Layer Quick Button */}
        <button
          type="button"
          data-testid="canvas-active-layer-btn"
          onClick={onOpenLayersTab}
          title={`当前绘图图层：${activeLayer.name}（点击打开右侧图层管理器）`}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-blue-700 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded px-1 py-0.5"
        >
          <Layers className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span
            className="w-2.5 h-2.5 rounded-[2px] border border-black/15 shrink-0"
            style={{ backgroundColor: activeLayer.color }}
            aria-hidden="true"
          />
          <span className="max-w-[78px] truncate">{activeLayer.name}</span>
          {!activeLayer.visible && (
            <EyeOff className="w-3 h-3 text-slate-400 shrink-0" aria-label="当前图层已隐藏" />
          )}
          {activeLayer.locked && (
            <Lock className="w-3 h-3 text-amber-600 shrink-0" aria-label="当前图层已锁定" />
          )}
          {layerStats.hiddenCount > 0 && (
            <span className="text-[10.5px] font-mono tabular-nums text-slate-400">
              · {layerStats.hiddenCount}隐藏
            </span>
          )}
        </button>

        {dofViewEnabled && (
          <>
            <span className="w-px h-3.5 bg-slate-200" aria-hidden="true" />
            <div
              className="flex items-center gap-3 text-[11px] font-medium text-slate-600 whitespace-nowrap"
              data-testid="dof-legend"
            >
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-green-600" aria-hidden="true" />
                完全约束
                <span className="font-mono tabular-nums text-slate-900">{dofCounts.FULLY}</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-amber-600" aria-hidden="true" />
                部分约束
                <span className="font-mono tabular-nums text-slate-900">{dofCounts.PARTIAL}</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-red-600" aria-hidden="true" />
                自由度高
                <span className="font-mono tabular-nums text-slate-900">{dofCounts.HIGH}</span>
              </span>
            </div>
          </>
        )}
      </div>

      {/* Top-Right Grid Background Toggle Switch */}
      <div
        className="absolute top-3 right-3 z-20 flex items-center px-2.5 py-1.5 bg-white/95 backdrop-blur-sm border border-slate-200 rounded-md shadow-xs"
        data-testid="grid-toggle-bar"
      >
        <button
          type="button"
          role="switch"
          aria-checked={showGrid}
          aria-label="切换网格背景显示"
          data-testid="grid-toggle"
          onClick={() => setShowGrid((v) => !v)}
          className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
        >
          <Grid3X3
            className={`w-3.5 h-3.5 transition-colors ${
              showGrid ? 'text-blue-600' : 'text-slate-400'
            }`}
          />
          <span className="whitespace-nowrap">网格</span>
          {showGrid && (
            <span
              className="text-[11px] font-mono tabular-nums text-slate-400 whitespace-nowrap"
              data-testid="grid-step-label"
            >
              {activeGridStep.minorStep}mm
            </span>
          )}
          <span
            aria-hidden="true"
            className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
              showGrid ? 'bg-blue-600' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-xs transition-transform ${
                showGrid ? 'translate-x-3.5' : 'translate-x-0.5'
              }`}
            />
          </span>
        </button>
      </div>

      <canvas
        ref={canvasRef}
        style={{ width: size.width, height: size.height }}
        className={`block ${cursorClass}`}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onDoubleClick={handleDoubleClick}
        onContextMenu={(e) => e.preventDefault()}
        data-testid="cad-canvas"
      />

      {/* Lightweight Floating Tooltip for Hovered Constraint Micro-Icon */}
      {hoveredMarkerTip && (
        <div
          style={{
            left: Math.min(Math.max(hoveredMarkerTip.sx + 12, 8), size.width - 170),
            top: Math.max(hoveredMarkerTip.sy - 32, 8),
          }}
          className="absolute z-20 pointer-events-none px-2 py-1 rounded bg-slate-900/90 text-white text-[11px] font-medium whitespace-nowrap shadow-sm"
        >
          {hoveredMarkerTip.text}
        </div>
      )}

      {/* Smart Constraint Recommendation Floating Translucent Mini Toolbar (2 Entities Selected) */}
      {smartRecs && (() => {
        const anchorScreen = worldToScreen(smartRecs.anchorWorld.x, smartRecs.anchorWorld.y);
        const approxHalfW = Math.min(250, Math.max(130, smartRecs.recommendations.length * 48 + 40));
        const clampedX = Math.min(
          Math.max(anchorScreen.x, approxHalfW + 14),
          Math.max(approxHalfW + 14, size.width - approxHalfW - 14)
        );
        const preferAbove = anchorScreen.y > 142;
        const clampedY = preferAbove
          ? Math.max(62, Math.min(anchorScreen.y - 78, size.height - 118))
          : Math.min(size.height - 118, Math.max(62, anchorScreen.y + 24));

        const activeRec =
          smartRecs.recommendations.find((r) => r.id === hoveredSmartRecId) ??
          smartRecs.recommendations[0];

        return (
          <div
            role="toolbar"
            aria-label="智能约束推荐工具条"
            data-testid="smart-constraint-toolbar"
            onMouseDown={(e) => e.stopPropagation()}
            onMouseLeave={() => setHoveredSmartRecId(null)}
            style={{
              left: clampedX,
              top: clampedY,
              transform: 'translateX(-50%)',
            }}
            className="absolute z-25 w-max bg-white/82 backdrop-blur-md border border-slate-200/90 shadow-lg rounded-lg px-2.5 py-1.5 max-w-[calc(100%-28px)]"
          >
            <div className="flex items-center justify-between gap-3 mb-1 text-[10px] leading-none">
              <span className="inline-flex items-center gap-1 font-semibold text-blue-700 whitespace-nowrap">
                <Sparkles className="w-3 h-3 shrink-0" />
                智能约束
                <span className="font-mono text-slate-500 font-medium">
                  {smartRecs.entityIds[0]}·{smartRecs.entityIds[1]}
                </span>
              </span>
              {activeRec && (
                <span
                  className="text-slate-600 font-medium truncate max-w-[180px]"
                  data-testid="smart-rec-reason"
                >
                  {activeRec.reason}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 flex-nowrap overflow-x-auto">
              {smartRecs.recommendations.map((rec) => (
                <button
                  key={rec.id}
                  type="button"
                  data-testid={`smart-rec-${rec.type}`}
                  data-recommended={rec.primary ? 'primary' : rec.recommended ? 'true' : 'false'}
                  aria-label={`施加${rec.label}约束（${rec.reason}）`}
                  title={`${rec.label}：${rec.reason}`}
                  onMouseEnter={() => setHoveredSmartRecId(rec.id)}
                  onFocus={() => setHoveredSmartRecId(rec.id)}
                  onClick={() => {
                    onApplySmartConstraint(rec.candidate);
                    setHoveredSmartRecId(null);
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border transition-all cursor-pointer whitespace-nowrap ${
                    rec.primary
                      ? 'bg-blue-600/95 hover:bg-blue-700 text-white border-blue-600 shadow-xs'
                      : rec.recommended
                        ? 'bg-blue-50/90 hover:bg-blue-100 text-blue-800 border-blue-300'
                        : 'bg-white/75 hover:bg-slate-100/90 text-slate-700 border-slate-200/90'
                  }`}
                >
                  <span
                    className={`font-mono text-[11px] font-semibold ${
                      rec.primary ? 'text-blue-100' : rec.recommended ? 'text-blue-600' : 'text-slate-500'
                    }`}
                  >
                    {rec.symbol}
                  </span>
                  <span>{rec.label}</span>
                  {rec.primary && (
                    <span className="text-[9px] font-semibold px-1 py-0.5 rounded bg-white/20 text-white leading-none">
                      推荐
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        );
      })()}

      {/* Floating Boolean Operations Control Bar (Active when tool === 'BOOLEAN') */}
      {tool === 'BOOLEAN' && (
        <div
          role="toolbar"
          aria-label="布尔运算工具栏"
          data-testid="boolean-hud"
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute bottom-14 left-1/2 -translate-x-1/2 z-25 w-max max-w-[calc(100%-32px)] bg-white/95 backdrop-blur-md border border-slate-200 shadow-lg rounded-lg px-3 py-2 flex flex-col gap-1.5"
        >
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 whitespace-nowrap">
              <Combine className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>布尔运算</span>
            </div>

            {/* 3-mode operation switcher */}
            <div
              className="inline-flex items-center bg-slate-100 p-0.5 rounded-md border border-slate-200/80"
              role="radiogroup"
              aria-label="选择布尔运算类型"
            >
              {(['UNION', 'INTERSECT', 'SUBTRACT'] as BooleanOpType[]).map((opKey) => {
                const meta = BOOLEAN_OP_META[opKey];
                const active = booleanOp === opKey;
                return (
                  <button
                    key={opKey}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-testid={`boolean-op-${opKey.toLowerCase()}`}
                    onClick={() => onChangeBooleanOp(opKey)}
                    title={meta.shortDesc}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-blue-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span className="font-mono text-[11px]">{meta.symbol}</span>
                    <span>{meta.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Action buttons */}
            {(booleanContourA || booleanContourB) && (
              <div className="flex items-center gap-1.5 ml-auto">
                {booleanContourA && booleanContourB && (
                  <button
                    type="button"
                    data-testid="boolean-swap-btn"
                    onClick={() => {
                      setBooleanContourAId(booleanContourB.id);
                      setBooleanContourBId(booleanContourA.id);
                    }}
                    title="交换主轮廓 A 与对象 B（用于切换差集被减对象）"
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded border border-slate-200 cursor-pointer whitespace-nowrap"
                  >
                    <ArrowLeftRight className="w-3 h-3" />
                    交换 A/B
                  </button>
                )}
                <button
                  type="button"
                  data-testid="boolean-reset-btn"
                  onClick={() => {
                    setBooleanContourAId(null);
                    setBooleanContourBId(null);
                  }}
                  title="清空已选轮廓"
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded border border-slate-200 cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  重选
                </button>
                {booleanContourA && booleanContourB && (
                  <button
                    type="button"
                    data-testid="boolean-execute-btn"
                    disabled={!booleanPreview?.ok}
                    onClick={() => {
                      if (!booleanPreview?.ok) return;
                      onApplyBoolean(booleanContourA, booleanContourB, booleanOp);
                      setBooleanContourAId(null);
                      setBooleanContourBId(null);
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                      booleanPreview?.ok
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs cursor-pointer'
                        : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" />
                    执行{BOOLEAN_OP_META[booleanOp].label}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Operand status & live preview mode feedback */}
          <div className="flex items-center justify-between gap-3 text-[11px] min-w-0">
            {!booleanContourA ? (
              <span className="text-slate-600 truncate" data-testid="boolean-status">
                {closedContours.length < 2
                  ? `检测到 ${closedContours.length} 个封闭轮廓（至少需 2 个重叠封闭图形）`
                  : `已识别 ${closedContours.length} 个封闭轮廓，请点击主轮廓 A`}
              </span>
            ) : !booleanContourB ? (
              <span className="text-slate-700 truncate" data-testid="boolean-status">
                <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-blue-600 text-white font-mono text-[10px] font-bold mr-1">
                  A
                </span>
                {booleanContourA.label} →{' '}
                {booleanLivePreview
                  ? '悬停即可虚线框实时预览，点击确认轮廓 B'
                  : '请点击第 2 个轮廓 B'}
              </span>
            ) : (
              <span
                className={`truncate font-medium ${
                  booleanPreview?.ok ? 'text-emerald-700' : 'text-amber-700'
                }`}
                data-testid="boolean-status"
              >
                {booleanPreview?.ok
                  ? booleanLivePreview
                    ? `实时预览（虚线框）：${booleanContourA.label} ${BOOLEAN_OP_META[booleanOp].symbol} ${booleanContourB.label}`
                    : `已就绪（实时预览已关闭）：${booleanContourA.label} ${BOOLEAN_OP_META[booleanOp].symbol} ${booleanContourB.label}`
                  : booleanPreview?.error ?? '所选轮廓无法运算'}
              </span>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={booleanLivePreview}
              aria-label="交互式实时预览模式"
              onClick={onToggleBooleanLivePreview}
              data-testid="boolean-hud-preview-badge"
              title="点击切换交互式实时预览模式"
              className={`shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                booleanLivePreview
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                  : 'bg-slate-50 border-slate-200 text-slate-500 hover:bg-slate-100'
              }`}
            >
              <span
                aria-hidden="true"
                className={`w-1.5 h-1.5 rounded-full ${
                  booleanLivePreview ? 'bg-emerald-500' : 'bg-slate-300'
                }`}
              />
              {booleanLivePreview ? '实时预览：开' : '实时预览：关'}
            </button>
          </div>
        </div>
      )}

      {/* Floating Rotate Tool Control Bar (Active when tool === 'ROTATE') */}
      {tool === 'ROTATE' && (
        <div
          role="toolbar"
          aria-label="旋转图元工具栏"
          data-testid="rotate-hud"
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute bottom-12 left-1/2 -translate-x-1/2 z-25 w-max max-w-[calc(100%-32px)] bg-white/95 backdrop-blur-md border border-slate-200 shadow-lg rounded-lg px-3 py-2 flex flex-col gap-1.5"
        >
          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 whitespace-nowrap">
              <RotateCw className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>旋转</span>
            </div>

            {/* Scope switcher: All vs Selected */}
            <div
              className="inline-flex items-center bg-slate-100 p-0.5 rounded-md border border-slate-200/80"
              role="radiogroup"
              aria-label="选择旋转范围"
            >
              <button
                type="button"
                role="radio"
                aria-checked={rotateScope === 'ALL' || selectedEntities.length === 0}
                data-testid="rotate-scope-all"
                onClick={() => setRotateScope('ALL')}
                className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  rotateScope === 'ALL' || selectedEntities.length === 0
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                全部 ({Object.keys(doc.entities).length})
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={rotateScope === 'SELECTED' && selectedEntities.length > 0}
                disabled={selectedEntities.length === 0}
                data-testid="rotate-scope-selected"
                onClick={() => setRotateScope('SELECTED')}
                className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  selectedEntities.length === 0
                    ? 'text-slate-400 cursor-not-allowed'
                    : rotateScope === 'SELECTED'
                      ? 'bg-blue-600 text-white shadow-2xs cursor-pointer'
                      : 'text-slate-600 hover:text-slate-900 cursor-pointer'
                }`}
              >
                已选 ({selectedEntities.length})
              </button>
            </div>

            <div className="w-px h-4 bg-slate-200" />

            {/* Pivot picker */}
            <button
              type="button"
              data-testid="rotate-pick-pivot-btn"
              onClick={() => setRotatePickingPivot((v) => !v)}
              title="点击后在画布上选择新的旋转基准点（支持端点/圆心捕捉）"
              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                rotatePickingPivot
                  ? 'bg-amber-50 border-amber-400 text-amber-800'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Crosshair className="w-3 h-3 text-amber-600 shrink-0" />
              <span>{rotatePickingPivot ? '点击画布选中心...' : '重选中心'}</span>
            </button>

            <div className="w-px h-4 bg-slate-200" />

            {/* Exact angle form */}
            <form
              className="inline-flex items-center gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                const deg = parseFloat(rotateAngleInput);
                if (!Number.isFinite(deg)) return;
                setRotatePreviewVisible(false);
                setRotateHoveredPresetDeg(null);
                onRotateEntities({
                  entityIds: effectiveRotateEntityIds,
                  pivot: { x: activeRotatePivot.x, y: activeRotatePivot.y },
                  angleDeg: deg,
                  pivotLabel: activeRotatePivot.label,
                });
              }}
            >
              <label htmlFor="rotate-angle-input" className="text-[11px] text-slate-600 whitespace-nowrap">
                角度
              </label>
              <input
                id="rotate-angle-input"
                data-testid="rotate-angle-input"
                type="number"
                step="5"
                value={rotateAngleInput}
                onFocus={() => setRotatePreviewVisible(true)}
                onChange={(e) => {
                  setRotateAngleInput(e.target.value);
                  setRotatePreviewVisible(true);
                }}
                className="w-16 px-1.5 py-0.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-blue-600"
              />
              <span className="text-[11px] font-mono text-slate-500">°</span>
              <button
                type="submit"
                data-testid="rotate-apply-btn"
                onMouseEnter={() => setRotatePreviewVisible(true)}
                disabled={effectiveRotateEntityIds.length === 0 || !Number.isFinite(parseFloat(rotateAngleInput))}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                  effectiveRotateEntityIds.length > 0 && Number.isFinite(parseFloat(rotateAngleInput))
                    ? 'bg-blue-600 hover:bg-blue-700 text-white cursor-pointer'
                    : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                }`}
              >
                <Check className="w-3.5 h-3.5" />
                应用旋转
              </button>
            </form>

            {/* Quick angle presets */}
            <div className="inline-flex items-center gap-1">
              {[-90, -45, 45, 90].map((presetDeg) => (
                <button
                  key={presetDeg}
                  type="button"
                  data-testid={`rotate-preset-${presetDeg}`}
                  disabled={effectiveRotateEntityIds.length === 0}
                  onMouseEnter={() => setRotateHoveredPresetDeg(presetDeg)}
                  onMouseLeave={() => setRotateHoveredPresetDeg(null)}
                  onClick={() => {
                    setRotatePreviewVisible(false);
                    setRotateHoveredPresetDeg(null);
                    onRotateEntities({
                      entityIds: effectiveRotateEntityIds,
                      pivot: { x: activeRotatePivot.x, y: activeRotatePivot.y },
                      angleDeg: presetDeg,
                      pivotLabel: activeRotatePivot.label,
                    });
                  }}
                  title={`绕当前中心立即旋转 ${presetDeg > 0 ? '+' : ''}${presetDeg}°`}
                  className={`px-1.5 py-0.5 text-[11px] font-mono font-medium rounded border transition-colors whitespace-nowrap ${
                    effectiveRotateEntityIds.length > 0
                      ? 'bg-white border-slate-200 text-slate-700 hover:border-blue-400 hover:text-blue-700 hover:bg-blue-50/60 cursor-pointer'
                      : 'bg-slate-50 border-slate-200 text-slate-300 cursor-not-allowed'
                  }`}
                >
                  {presetDeg > 0 ? `+${presetDeg}°` : `${presetDeg}°`}
                </button>
              ))}
            </div>
          </div>

          {/* Pivot & gesture hint row */}
          <div className="flex items-center justify-between gap-3 text-[11px] text-slate-600">
            <span data-testid="rotate-pivot-status" className="font-mono text-amber-800 bg-amber-50 border border-amber-200/80 px-1.5 py-0.5 rounded whitespace-nowrap">
              中心：{activeRotatePivot.label} ({activeRotatePivot.x.toFixed(1)}, {activeRotatePivot.y.toFixed(1)})
            </span>
            <span className="truncate text-slate-500">
              {rotatePickingPivot
                ? '请在画布上点击新的旋转中心（自动捕捉端点/圆心/中点），按 Esc 取消'
                : '支持直接按住画布拖拽旋转（按住 Shift 吸附 15°），正值为逆时针'}
            </span>
          </div>
        </div>
      )}

      {/* Mirror Tool Floating Control HUD */}
      {tool === 'MIRROR' && (
        <div
          data-testid="mirror-hud"
          className="absolute bottom-12 left-1/2 -translate-x-1/2 z-20 flex flex-col gap-1.5 px-3 py-2 bg-white/95 backdrop-blur-sm border border-violet-200 shadow-md rounded-md text-xs text-slate-800 max-w-[96%]"
        >
          {/* Row 1: Core workflow steps + parametric toggle + Execute */}
          <div className="flex items-center gap-2 flex-nowrap">
            <span className="inline-flex items-center gap-1 font-semibold text-violet-700 whitespace-nowrap">
              <FlipHorizontal2 className="w-3.5 h-3.5" />
              镜像图元
            </span>

            {/* Step 1 & Step 2 switcher */}
            <div className="inline-flex items-center bg-slate-100 rounded p-0.5 border border-slate-200/80">
              <button
                type="button"
                data-testid="mirror-step-entities"
                onClick={() => setMirrorPickStep('ENTITIES')}
                className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  mirrorPickStep === 'ENTITIES'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                1. 选择图元 ({validMirrorSourceIds.length})
              </button>
              <button
                type="button"
                data-testid="mirror-step-axis"
                onClick={() => setMirrorPickStep('AXIS')}
                className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  mirrorPickStep === 'AXIS'
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                2. 指定对称轴 ({validMirrorAxisId ?? '未选'})
              </button>
            </div>

            {/* Select all solid entities helper */}
            <button
              type="button"
              data-testid="mirror-select-all"
              onClick={() => {
                const solidIds = Object.values(doc.entities)
                  .filter((e) => !e.construction && e.id !== validMirrorAxisId)
                  .map((e) => e.id);
                setMirrorSourceIds(solidIds);
                if (solidIds.length > 0 && !validMirrorAxisId) {
                  setMirrorPickStep('AXIS');
                }
              }}
              className="px-2 py-0.5 text-[11px] font-medium rounded border border-slate-200 bg-white text-slate-700 hover:border-indigo-400 hover:text-indigo-700 transition-colors cursor-pointer whitespace-nowrap"
            >
              全选实线
            </button>

            <div className="w-px h-4 bg-slate-200 shrink-0" />

            {/* Parametric symmetry toggle */}
            <label
              className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer whitespace-nowrap select-none"
              title="开启后自动生成 ⇹ 对称约束与等径约束，修改一侧尺寸时另一侧实时联动"
            >
              <input
                type="checkbox"
                data-testid="mirror-parametric-toggle"
                checked={mirrorParametric}
                onChange={(e) => setMirrorParametric(e.target.checked)}
                className="rounded border-slate-300 text-violet-600 focus:ring-violet-500 cursor-pointer"
              />
              <span>参数化对称约束 (⇹)</span>
            </label>

            {/* Execute button */}
            <button
              type="button"
              data-testid="mirror-apply-btn"
              disabled={validMirrorSourceIds.length === 0 || !validMirrorAxisId}
              onClick={() => {
                if (validMirrorSourceIds.length === 0 || !validMirrorAxisId) return;
                onMirrorEntities({
                  entityIds: validMirrorSourceIds,
                  axisLineId: validMirrorAxisId,
                  createSymmetryConstraints: mirrorParametric,
                });
                setMirrorSourceIds([]);
                setMirrorPickStep('ENTITIES');
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                validMirrorSourceIds.length > 0 && validMirrorAxisId
                  ? 'bg-violet-600 hover:bg-violet-700 text-white cursor-pointer'
                  : 'bg-slate-200 text-slate-400 cursor-not-allowed'
              }`}
            >
              <Check className="w-3.5 h-3.5" />
              执行镜像 (Enter)
            </button>
          </div>

          {/* Row 2: Quick construction axis creators + status readout + reset */}
          <div className="flex items-center justify-between gap-3 text-[11px] text-slate-600">
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="mirror-create-v-axis"
                onClick={() => {
                  const newAxisId = onCreateMirrorAxis('VERTICAL', validMirrorSourceIds);
                  if (newAxisId) {
                    setMirrorAxisId(newAxisId);
                  }
                }}
                title="在图元右侧自动生成一条固定的竖直点划线构造轴并设为对称轴"
                className="px-2 py-0.5 text-[11px] font-medium rounded border border-violet-200 bg-violet-50/70 text-violet-700 hover:bg-violet-100 transition-colors cursor-pointer whitespace-nowrap"
              >
                + 竖直构造轴
              </button>
              <button
                type="button"
                data-testid="mirror-create-h-axis"
                onClick={() => {
                  const newAxisId = onCreateMirrorAxis('HORIZONTAL', validMirrorSourceIds);
                  if (newAxisId) {
                    setMirrorAxisId(newAxisId);
                  }
                }}
                title="在图元下方自动生成一条固定的水平点划线构造轴并设为对称轴"
                className="px-2 py-0.5 text-[11px] font-medium rounded border border-violet-200 bg-violet-50/70 text-violet-700 hover:bg-violet-100 transition-colors cursor-pointer whitespace-nowrap"
              >
                + 水平构造轴
              </button>
            </div>

            <span data-testid="mirror-status-readout" className="truncate text-slate-500">
              {validMirrorSourceIds.length === 0
                ? '点击选择待镜像图元，或点击「全选实线」'
                : !validMirrorAxisId
                  ? '点击画布上的构造线/直线作为对称轴，或一键生成构造轴'
                  : `已就绪：镜像 ${validMirrorSourceIds.length} 个图元 · 对称轴 ${validMirrorAxisId}`}
            </span>

            {(validMirrorSourceIds.length > 0 || validMirrorAxisId) && (
              <button
                type="button"
                onClick={() => {
                  setMirrorSourceIds([]);
                  setMirrorAxisId(null);
                  setMirrorPickStep('ENTITIES');
                }}
                className="text-slate-400 hover:text-slate-700 underline underline-offset-2 whitespace-nowrap cursor-pointer shrink-0"
              >
                重置
              </button>
            )}
          </div>
        </div>
      )}

      {/* Rectangular Matrix Array Floating Control HUD */}
      {tool === 'ARRAY' && (
        <form
          data-testid="array-hud"
          onMouseDown={(e) => e.stopPropagation()}
          onSubmit={(e) => {
            e.preventDefault();
            if (!arrayValidation.ok) return;
            onApplyRectangularArray({
              entityIds: arrayValidation.validEntityIds,
              rows: parsedArrayParams.rows,
              cols: parsedArrayParams.cols,
              rowSpacing: parsedArrayParams.rowSpacing,
              colSpacing: parsedArrayParams.colSpacing,
              createConstraints: arrayParametric,
            });
          }}
          className="absolute bottom-12 left-1/2 -translate-x-1/2 z-20 flex flex-col gap-1.5 px-3 py-2 bg-white/95 backdrop-blur-sm border border-sky-200 shadow-md rounded-md text-xs text-slate-800 max-w-[96%]"
        >
          {/* Row 1: Rows, Cols, X/Y spacing, parametric constraint toggle, Generate CTA */}
          <div className="flex items-center gap-2 flex-nowrap">
            <span className="inline-flex items-center gap-1 font-semibold text-sky-700 whitespace-nowrap">
              <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
              矩阵阵列
            </span>

            <div className="w-px h-4 bg-slate-200 shrink-0" />

            <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 whitespace-nowrap">
              <span>行</span>
              <input
                type="number"
                min={1}
                max={MAX_ARRAY_DIM}
                step={1}
                aria-label="阵列行数"
                data-testid="array-rows-input"
                value={arrayRowsInput}
                onChange={(e) => setArrayRowsInput(e.target.value)}
                className="w-11 px-1.5 py-0.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-sky-500"
              />
            </label>

            <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 whitespace-nowrap">
              <span>列</span>
              <input
                type="number"
                min={1}
                max={MAX_ARRAY_DIM}
                step={1}
                aria-label="阵列列数"
                data-testid="array-cols-input"
                value={arrayColsInput}
                onChange={(e) => setArrayColsInput(e.target.value)}
                className="w-11 px-1.5 py-0.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-sky-500"
              />
            </label>

            <div className="w-px h-4 bg-slate-200 shrink-0" />

            <div className="inline-flex items-center gap-1 text-[11px] text-slate-600 whitespace-nowrap">
              <label htmlFor="array-col-spacing-input">X间距</label>
              <input
                id="array-col-spacing-input"
                type="number"
                step={1}
                aria-label="X 列间距 (mm)"
                data-testid="array-col-spacing-input"
                value={arrayColSpacingInput}
                onChange={(e) => setArrayColSpacingInput(e.target.value)}
                className="w-14 px-1.5 py-0.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-sky-500"
              />
              <button
                type="button"
                data-testid="array-flip-x"
                title="反转 X 列方向（正/负）"
                onClick={() => {
                  const v = Number.parseFloat(arrayColSpacingInput);
                  if (Number.isFinite(v) && v !== 0) setArrayColSpacingInput(String(-v));
                }}
                className="px-1 py-0.5 text-[10px] font-mono rounded border border-slate-200 bg-slate-50 hover:bg-sky-50 hover:border-sky-300 text-slate-600 cursor-pointer"
              >
                ±
              </button>
            </div>

            <div className="inline-flex items-center gap-1 text-[11px] text-slate-600 whitespace-nowrap">
              <label htmlFor="array-row-spacing-input">Y间距</label>
              <input
                id="array-row-spacing-input"
                type="number"
                step={1}
                aria-label="Y 行间距 (mm)"
                data-testid="array-row-spacing-input"
                value={arrayRowSpacingInput}
                onChange={(e) => setArrayRowSpacingInput(e.target.value)}
                className="w-14 px-1.5 py-0.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-sky-500"
              />
              <button
                type="button"
                data-testid="array-flip-y"
                title="反转 Y 行方向（正/负）"
                onClick={() => {
                  const v = Number.parseFloat(arrayRowSpacingInput);
                  if (Number.isFinite(v) && v !== 0) setArrayRowSpacingInput(String(-v));
                }}
                className="px-1 py-0.5 text-[10px] font-mono rounded border border-slate-200 bg-slate-50 hover:bg-sky-50 hover:border-sky-300 text-slate-600 cursor-pointer"
              >
                ±
              </button>
              <span className="text-[10px] font-mono text-slate-400">mm</span>
            </div>

            <div className="w-px h-4 bg-slate-200 shrink-0" />

            <label
              className="inline-flex items-center gap-1 text-[11px] text-slate-700 cursor-pointer whitespace-nowrap select-none"
              title="开启后自动添加 ⊞ 位置偏移约束与等径约束，编辑源图元或间距时整个阵列实时联动"
            >
              <input
                type="checkbox"
                data-testid="array-parametric-toggle"
                checked={arrayParametric}
                onChange={(e) => setArrayParametric(e.target.checked)}
                className="rounded border-slate-300 text-sky-600 focus:ring-sky-500 cursor-pointer"
              />
              <span>位置约束 (⊞)</span>
            </label>

            <button
              type="submit"
              data-testid="array-apply-btn"
              disabled={!arrayValidation.ok}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                arrayValidation.ok
                  ? 'bg-sky-600 hover:bg-sky-700 text-white cursor-pointer'
                  : 'bg-slate-200 text-slate-400 cursor-not-allowed'
              }`}
            >
              <Check className="w-3.5 h-3.5" />
              生成阵列 (Enter)
            </button>
          </div>

          {/* Row 2: Quick source helpers + live readout + clear */}
          <div className="flex items-center justify-between gap-3 text-[11px] text-slate-600">
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="array-select-all"
                onClick={() => {
                  const solidIds = Object.values(doc.entities)
                    .filter((e) => !e.construction)
                    .map((e) => e.id);
                  setArraySourceIds(solidIds);
                  if (solidIds.length > 0) {
                    const suggested = suggestArraySpacing(doc, solidIds);
                    setArrayColSpacingInput(String(suggested.colSpacing));
                    setArrayRowSpacingInput(String(suggested.rowSpacing));
                  }
                }}
                className="px-2 py-0.5 text-[11px] font-medium rounded border border-slate-200 bg-white text-slate-700 hover:border-sky-400 hover:text-sky-700 transition-colors cursor-pointer whitespace-nowrap"
              >
                全选实线
              </button>
              <button
                type="button"
                data-testid="array-auto-spacing"
                disabled={validArraySourceIds.length === 0}
                onClick={() => {
                  if (validArraySourceIds.length === 0) return;
                  const suggested = suggestArraySpacing(doc, validArraySourceIds);
                  setArrayColSpacingInput(String(suggested.colSpacing));
                  setArrayRowSpacingInput(String(suggested.rowSpacing));
                }}
                className={`px-2 py-0.5 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
                  validArraySourceIds.length > 0
                    ? 'border-sky-200 bg-sky-50/70 text-sky-700 hover:bg-sky-100 cursor-pointer'
                    : 'border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed'
                }`}
              >
                推荐间距
              </button>
            </div>

            <span
              data-testid="array-status-readout"
              className={`truncate font-mono tabular-nums ${
                !arrayValidation.ok && validArraySourceIds.length > 0
                  ? 'text-red-600 font-sans'
                  : 'text-slate-500 font-sans'
              }`}
            >
              {validArraySourceIds.length === 0
                ? '点击或框选画布图元作为阵列源对象'
                : !arrayValidation.ok
                  ? arrayValidation.error
                  : `源图元 ${validArraySourceIds.length} 个 · ${parsedArrayParams.rows}行×${parsedArrayParams.cols}列 = ${parsedArrayParams.rows * parsedArrayParams.cols} 组实例（共 ${arrayValidation.totalEntityCount} 个图元）`}
            </span>

            {validArraySourceIds.length > 0 && (
              <button
                type="button"
                onClick={() => setArraySourceIds([])}
                className="text-slate-400 hover:text-slate-700 underline underline-offset-2 whitespace-nowrap cursor-pointer shrink-0"
              >
                清空
              </button>
            )}
          </div>
        </form>
      )}

      {/* Floating Group Edit Mode HUD (Active when editingGroupId is set) */}
      {editingGroupId && doc.groups?.[editingGroupId] && tool === 'SELECT' && (() => {
        const grp = doc.groups[editingGroupId];
        return (
          <div
            role="toolbar"
            aria-label="编组展开编辑工具栏"
            data-testid="group-edit-hud"
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute bottom-12 left-1/2 -translate-x-1/2 z-25 w-max max-w-[calc(100%-32px)] bg-white/95 backdrop-blur-md border border-indigo-300 shadow-lg rounded-lg px-3 py-2 flex items-center gap-2.5 text-xs text-slate-800"
          >
            <span className="inline-flex items-center gap-1.5 font-semibold text-indigo-700 whitespace-nowrap">
              <FolderOpen className="w-3.5 h-3.5 shrink-0" />
              正在编辑编组
            </span>

            {renamingGroupHud ? (
              <form
                className="inline-flex items-center gap-1"
                onSubmit={(ev) => {
                  ev.preventDefault();
                  if (groupHudName.trim()) {
                    onRenameGroup(grp.id, groupHudName.trim());
                  }
                  setRenamingGroupHud(false);
                }}
              >
                <input
                  type="text"
                  autoFocus
                  data-testid="group-edit-rename-input"
                  value={groupHudName}
                  onChange={(ev) => setGroupHudName(ev.target.value)}
                  onBlur={() => {
                    if (groupHudName.trim()) {
                      onRenameGroup(grp.id, groupHudName.trim());
                    }
                    setRenamingGroupHud(false);
                  }}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Escape') {
                      ev.stopPropagation();
                      setRenamingGroupHud(false);
                    }
                  }}
                  className="w-28 px-1.5 py-0.5 text-xs bg-white border border-indigo-400 rounded text-slate-900 focus:outline-none"
                />
              </form>
            ) : (
              <button
                type="button"
                data-testid="group-edit-rename-btn"
                onClick={() => {
                  setGroupHudName(grp.name);
                  setRenamingGroupHud(true);
                }}
                title="点击重命名该编组"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-900 font-semibold hover:bg-indigo-100 cursor-pointer whitespace-nowrap"
              >
                <Group className="w-3 h-3 text-indigo-600" />
                <span>{grp.name}</span>
                <Pencil className="w-2.5 h-2.5 text-indigo-500" />
              </button>
            )}

            <span className="text-[11px] text-slate-500 whitespace-nowrap">
              {grp.entityIds.length} 个图元 · 可单独选择、移动或修改约束
            </span>

            <div className="w-px h-4 bg-slate-200 shrink-0" />

            <button
              type="button"
              data-testid="group-edit-ungroup-btn"
              onClick={() => onUngroupGroup(grp.id)}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-200 bg-white text-slate-700 hover:border-amber-400 hover:text-amber-700 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Ungroup className="w-3 h-3" />
              解散编组
            </button>

            <button
              type="button"
              data-testid="group-edit-exit-btn"
              onClick={onExitGroupEdit}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded bg-indigo-600 hover:bg-indigo-700 text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              完成编辑 (Esc)
            </button>
          </div>
        );
      })()}

      {/* Floating Angle Visual Mismatch Detection Banner */}
      {mismatchedAngles.length > 0 && (
        <div
          data-testid="angle-mismatch-banner"
          className={`absolute left-1/2 -translate-x-1/2 z-20 flex items-center gap-2.5 px-3 py-2 bg-amber-50/95 backdrop-blur-sm border border-amber-300 shadow-md rounded-md text-xs text-amber-950 max-w-[92%] ${
            tool === 'BOOLEAN' || tool === 'ROTATE' || tool === 'MIRROR' || tool === 'ARRAY' || Boolean(editingGroupId) ? 'top-14' : 'bottom-12'
          }`}
        >
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span className="truncate">
            检测到角度视觉偏差：实体夹角约{' '}
            <strong className="font-mono">{mismatchedAngles[0].naturalInteriorDeg.toFixed(1)}°</strong>
            ，当前标注{' '}
            <strong className="font-mono">{mismatchedAngles[0].currentDeg.toFixed(1)}°</strong>
            （补角侧）
          </span>
          <button
            type="button"
            data-testid="angle-mismatch-flip-btn"
            onClick={() => onSwitchAngleMode(mismatchedAngles[0].constraintId, 'INTERIOR')}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white font-semibold whitespace-nowrap transition-colors cursor-pointer"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            反转标注方向 ({mismatchedAngles[0].naturalInteriorDeg.toFixed(1)}°) [{ANGLE_FLIP_SHORTCUT}]
          </button>
          <button
            type="button"
            data-testid="angle-mismatch-reflex-btn"
            onClick={() => onSwitchAngleMode(mismatchedAngles[0].constraintId, 'REFLEX')}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white hover:bg-indigo-50 border border-amber-300 text-indigo-800 font-medium whitespace-nowrap transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            反向角 ({(360 - mismatchedAngles[0].naturalInteriorDeg).toFixed(1)}°)
          </button>
        </div>
      )}

      {/* Floating HUD for TRIM / EXTEND / OFFSET */}
      {tool === 'OFFSET' && (
        <div
          data-testid="offset-tool-hud"
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute top-14 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2.5 bg-white/95 backdrop-blur-xs border border-slate-200 rounded-md px-3 py-1.5 shadow-sm text-xs"
        >
          <span className="font-semibold text-cyan-700 whitespace-nowrap">等距偏移</span>
          <label className="inline-flex items-center gap-1 text-slate-600 whitespace-nowrap">
            <span>距离</span>
            <input
              type="number"
              min="0.5"
              step="1"
              data-testid="offset-distance-input"
              value={offsetDistance}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                if (Number.isFinite(v) && v > 0) onChangeOffsetDistance?.(v);
              }}
              className="w-16 px-1.5 py-0.5 text-xs font-mono tabular-nums border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-cyan-600"
            />
            <span className="font-mono text-[11px] text-slate-400">mm</span>
          </label>
          <label className="inline-flex items-center gap-1 text-[11px] text-slate-700 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={offsetContour}
              data-testid="offset-contour-checkbox"
              onChange={(e) => setOffsetContour(e.target.checked)}
              className="rounded border-slate-300 text-cyan-600 cursor-pointer"
            />
            整圈偏移
          </label>
          <label className="inline-flex items-center gap-1 text-[11px] text-slate-700 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={offsetParametric}
              data-testid="offset-parametric-checkbox"
              onChange={(e) => setOffsetParametric(e.target.checked)}
              className="rounded border-slate-300 text-cyan-600 cursor-pointer"
            />
            绑定约束
          </label>
          <span className="text-[11px] text-slate-400 hidden md:inline whitespace-nowrap">
            悬停偏移侧单击生成
          </span>
        </div>
      )}

      {(tool === 'TRIM' || tool === 'EXTEND') && (
        <div
          data-testid="trim-extend-hud"
          className="absolute top-14 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 bg-white/95 backdrop-blur-xs border border-slate-200 rounded-md px-3 py-1.5 shadow-sm text-xs pointer-events-none"
        >
          <span className={`font-semibold whitespace-nowrap ${tool === 'TRIM' ? 'text-red-600' : 'text-blue-600'}`}>
            {tool === 'TRIM' ? '修剪模式 (1)' : '延伸模式 (2)'}
          </span>
          <span className="text-slate-500 whitespace-nowrap">
            {tool === 'TRIM'
              ? '悬停两交点间的多余线段/圆弧（红色虚线预览）单击裁除'
              : '悬停直线或圆弧端头附近（蓝色虚线预览）单击延伸至边界'}
          </span>
        </div>
      )}

      {/* Inline Dimension Value / Formula Popover on Canvas */}
      {inlineDim && (() => {
        const inlineAngleInfo =
          inlineDim.constraintType === 'ANGLE'
            ? analyzeAngleConstraintVisual(doc, inlineDim.constraintId)
            : null;
        const popW = inlineAngleInfo ? 286 : 230;
        const popH = inlineAngleInfo ? (inlineAngleInfo.visualMismatch ? 120 : 88) : 60;
        return (
          <form
            data-testid="inline-dim-popover"
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = inlineDim.value.trim();
              if (trimmed) {
                if (onEditDimensionExpression) {
                  onEditDimensionExpression(inlineDim.constraintId, trimmed);
                } else {
                  const val = parseFloat(trimmed);
                  if (Number.isFinite(val) && val > 0) {
                    onEditDimensionValue(inlineDim.constraintId, val);
                  }
                }
              }
              setInlineDim(null);
            }}
            style={{
              left: Math.min(Math.max(inlineDim.sx - popW / 2, 12), Math.max(12, size.width - popW - 12)),
              top: Math.min(Math.max(inlineDim.sy - 46, 12), Math.max(12, size.height - popH - 12)),
            }}
            className="absolute z-30 bg-white border border-slate-300 shadow-lg rounded-md px-2.5 py-2 flex flex-col gap-1.5"
          >
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-600 whitespace-nowrap">
                {inlineDim.label}
              </span>
              <input
                type="text"
                autoFocus
                aria-label="修改驱动尺寸数值或公式"
                placeholder="数值或 W/2"
                value={inlineDim.value}
                onChange={(e) => setInlineDim({ ...inlineDim, value: e.target.value })}
                className="w-24 px-1.5 py-0.5 text-xs font-mono tabular-nums border border-blue-500 rounded text-slate-900 focus:outline-none"
              />
              <span className="text-[11px] font-mono text-slate-500">{inlineDim.unit}</span>
              <button
                type="submit"
                className="px-2 py-0.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded cursor-pointer"
              >
                确定
              </button>
              <button
                type="button"
                aria-label="关闭尺寸编辑"
                onClick={() => setInlineDim(null)}
                className="p-0.5 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {inlineAngleInfo && (
              <>
                {inlineAngleInfo.visualMismatch && (
                  <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                    <span className="whitespace-nowrap">
                      实体夹角约 {inlineAngleInfo.naturalInteriorDeg.toFixed(1)}°
                    </span>
                    <button
                      type="button"
                      data-testid="inline-angle-fix-mismatch"
                      onClick={() => {
                        onSwitchAngleMode(inlineDim.constraintId, 'INTERIOR');
                        setInlineDim((prev) =>
                          prev ? { ...prev, value: inlineAngleInfo.naturalInteriorDeg.toFixed(1) } : null
                        );
                      }}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white font-semibold whitespace-nowrap cursor-pointer"
                    >
                      <ArrowLeftRight className="w-3 h-3" />
                      反转修正 ({ANGLE_FLIP_SHORTCUT})
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-1.5 pt-0.5 border-t border-slate-100">
                  <button
                    type="button"
                    data-testid="inline-angle-supplementary"
                    onClick={() => {
                      const nextVal =
                        inlineAngleInfo.mode === 'SUPPLEMENTARY'
                          ? inlineAngleInfo.naturalInteriorDeg
                          : inlineAngleInfo.supplementaryDeg;
                      onSwitchAngleMode(inlineDim.constraintId, 'SUPPLEMENTARY');
                      setInlineDim((prev) => (prev ? { ...prev, value: nextVal.toFixed(1) } : null));
                    }}
                    className={`flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 text-[11px] rounded border transition-colors cursor-pointer whitespace-nowrap ${
                      inlineAngleInfo.mode === 'SUPPLEMENTARY'
                        ? 'bg-amber-50 border-amber-300 text-amber-800 font-medium'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-blue-300 hover:text-blue-700'
                    }`}
                  >
                    <ArrowLeftRight className="w-3 h-3" />
                    {inlineAngleInfo.mode === 'SUPPLEMENTARY'
                      ? `切回内角 (${ANGLE_FLIP_SHORTCUT})`
                      : `补角 ${inlineAngleInfo.supplementaryDeg.toFixed(1)}° (${ANGLE_FLIP_SHORTCUT})`}
                  </button>

                  <button
                    type="button"
                    data-testid="inline-angle-reflex"
                    onClick={() => {
                      const nextVal =
                        inlineAngleInfo.mode === 'REFLEX'
                          ? inlineAngleInfo.naturalInteriorDeg
                          : inlineAngleInfo.reflexDeg;
                      onSwitchAngleMode(inlineDim.constraintId, 'REFLEX');
                      setInlineDim((prev) => (prev ? { ...prev, value: nextVal.toFixed(1) } : null));
                    }}
                    className={`flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 text-[11px] rounded border transition-colors cursor-pointer whitespace-nowrap ${
                      inlineAngleInfo.mode === 'REFLEX'
                        ? 'bg-indigo-50 border-indigo-300 text-indigo-800 font-medium'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-indigo-300 hover:text-indigo-700'
                    }`}
                  >
                    <RotateCcw className="w-3 h-3" />
                    {inlineAngleInfo.mode === 'REFLEX'
                      ? `切回内角 (Shift+${ANGLE_FLIP_SHORTCUT})`
                      : `反向角 ${inlineAngleInfo.reflexDeg.toFixed(1)}°`}
                  </button>
                </div>
              </>
            )}
          </form>
        );
      })()}

      {/* Unified Bottom Status, Command Bar & Viewport Controls (zero-overlap flex row) */}
      <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex items-center justify-between gap-2.5">
        {/* Bottom-left Coordinate & Legend Bar */}
        <div
          data-testid="cad-coords-bar"
          className="shrink-0 flex items-center gap-2.5 px-2.5 h-8 bg-white/95 border border-slate-200 rounded-md text-[11px] font-mono tabular-nums text-slate-600 shadow-xs"
        >
          <span className="whitespace-nowrap">
            X: <strong className="text-slate-900 font-medium">{cursorWorld.x.toFixed(2)}</strong>
          </span>
          <span className="whitespace-nowrap">
            Y: <strong className="text-slate-900 font-medium">{cursorWorld.y.toFixed(2)}</strong> mm
          </span>
          <span className="text-slate-300 hidden 2xl:inline">|</span>
          {dofViewEnabled ? (
            <div className="hidden 2xl:flex items-center gap-2">
              <span className="font-sans text-slate-500 whitespace-nowrap">
                <span className="text-green-600 font-semibold">—</span> 完全(0)
              </span>
              <span className="font-sans text-slate-500 whitespace-nowrap">
                <span className="text-amber-600 font-semibold">—</span> 部分
              </span>
              <span className="font-sans text-slate-500 whitespace-nowrap">
                <span className="text-red-600 font-semibold">—</span> 高自由度
              </span>
            </div>
          ) : (
            <div className="hidden 2xl:flex items-center gap-2">
              <span className="font-sans text-slate-500 whitespace-nowrap">
                <span className="text-slate-900 font-semibold">—</span> 完全约束
              </span>
              <span className="font-sans text-slate-500 whitespace-nowrap">
                <span className="text-blue-600 font-semibold">—</span> 欠约束
              </span>
            </div>
          )}
        </div>

        {/* Bottom-center Docked CAD Command & Exact Numeric Input Bar */}
        {onExecuteCommand && (
          <CommandBar
            onExecuteCommand={onExecuteCommand}
            activeToolLabel={
              (
                {
                  SELECT: '选择',
                  PAN: '平移',
                  LINE: '直线',
                  RECTANGLE: '矩形',
                  CIRCLE: '圆',
                  ARC: '圆弧',
                  TRIM: '修剪',
                  EXTEND: '延伸',
                  OFFSET: `偏移 ${offsetDistance}mm`,
                  FILLET: '倒圆角',
                  CHAMFER: '倒角',
                  ROTATE: '旋转',
                  MIRROR: '镜像',
                  ARRAY: '阵列',
                  BOOLEAN: '布尔',
                  DIMENSION: '尺寸',
                } as Record<ToolMode, string>
              )[tool]
            }
          />
        )}

        {/* Bottom-right Viewport Controls */}
        <div
          data-testid="cad-viewport-controls"
          className="shrink-0 pointer-events-auto flex items-center gap-1 h-8 bg-white/95 border border-slate-200 rounded-md px-1 shadow-xs"
        >
          <button
            type="button"
            onClick={() => setSnapEnabled((v) => !v)}
            aria-label="切换对象捕捉"
            aria-pressed={snapEnabled}
            title="开启/关闭端点与网格捕捉"
            className={`p-1.5 rounded cursor-pointer transition-colors ${
              snapEnabled ? 'bg-slate-100 text-slate-900' : 'text-slate-400 hover:text-slate-700'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowConstraints((v) => !v)}
            aria-label="切换几何约束符号显示"
            aria-pressed={showConstraints}
            title="显示/隐藏约束图标"
            className={`p-1.5 rounded cursor-pointer transition-colors ${
              showConstraints ? 'bg-slate-100 text-slate-900' : 'text-slate-400 hover:text-slate-700'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowDimensions((v) => !v)}
            aria-label="切换尺寸标注显示"
            aria-pressed={showDimensions}
            title="显示/隐藏尺寸标注"
            className={`p-1.5 rounded cursor-pointer transition-colors ${
              showDimensions ? 'bg-slate-100 text-slate-900' : 'text-slate-400 hover:text-slate-700'
            }`}
          >
            <Ruler className="w-3.5 h-3.5" />
          </button>
          <div className="w-px h-4 bg-slate-200 mx-0.5" />
          <button
            type="button"
            onClick={() => setCamera((c) => ({ ...c, scale: Math.min(25, c.scale * 1.25) }))}
            aria-label="放大视图"
            title="放大"
            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setCamera((c) => ({ ...c, scale: Math.max(0.35, c.scale / 1.25) }))}
            aria-label="缩小视图"
            title="缩小"
            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={fitToDocument}
            aria-label="居中适应画布"
            title="适应视图"
            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
