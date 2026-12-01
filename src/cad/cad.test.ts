import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeRemainingToastMs,
  getToastAutoDismissMs,
  TOAST_FADE_DURATION_MS,
  TOAST_RESUME_MAX_MS,
  TOAST_RESUME_MIN_MS,
} from './toastPolicy';
import {
  applyDragToDocument,
  applyDragWithFeedback,
  computeDragTargets,
  findConnectedContourEntityIds,
  getConnectedEdgeNormalAxis,
  isPointInsideSelectedClosedPolygon,
  resolveEntityDragPlan,
} from './dragMode';
import {
  addArc,
  addCircle,
  addConstraintRecord,
  addLine,
  addPoint,
  createEmptyDocument,
  deleteEntitiesFromDoc,
  exportDocumentToDXF,
  scaleDocument,
} from './document';
import {
  canCreateGroupFromSelection,
  collectDragPointIdsForEntities,
  computeGroupBounds,
  createEntityGroup,
  expandSelectionByGroups,
  findGroupForEntity,
  renameEntityGroup,
  toggleEntityWithGroupAwareness,
  ungroupByEntityIds,
} from './groups';
import { dist } from './math';
import {
  addParametricRectangle,
  applyChamfer,
  applyFillet,
  createQuickMirrorAxis,
  mirrorSketchEntities,
  reflectPointAcrossLine,
  toggleEntitiesConstruction,
  tryAddConstraint,
} from './operations';
import { computeEntitiesInMarquee, mergeBoxSelection } from './selection';
import {
  buildParamMap,
  checkCandidateConstraint,
  compileAllEquations,
  computeAnalyticJacobian,
  solveDocument,
  validateDimensionExpressionChange,
  validateDimensionValueChange,
  validateParameterUpdate,
} from './solver';
import { runAutoConstrain } from './autoConstrain';
import {
  buildImportedDwgFlange,
  buildImportedPdfPlate,
  buildOverConstraintDemo,
  buildParametricBracket,
  importDrawingFile,
  parseDXFContent,
  parseSVGContent,
} from './importer';
import {
  evaluateDocumentFormulas,
  evaluateFormula,
  extractFormulaVariables,
  parseFormula,
} from './expressions';
import {
  applyExtendAtPoint,
  applyOffsetEntity,
  applyTrimAtPoint,
} from './sketchEditOps';
import { exportDocumentToStandardDXF } from './dxfExport';
import { getCommandSuggestions, parseCadCommand } from './commandParser';
import {
  findFlyoutSlotForTool,
  resolveSlotDisplayTool,
  toggleToolRailMode,
  TOOL_FLYOUT_SLOTS,
  TOOL_PALETTE_SECTIONS,
  updateLastUsedSlotMap,
} from './toolRailLayout';
import { ArcEntity, CircleEntity, LineEntity } from './types';

test('Over-constraint interception: L1⊥L2 and L1∥L3 intercepts redundant L2⊥L3', () => {
  const doc = buildOverConstraintDemo();
  const lines = Object.values(doc.entities).filter((e): e is LineEntity => e.type === 'LINE');
  assert.equal(lines.length, 3);
  const [, l2, l3] = lines;

  // Attempting to add PERPENDICULAR(L2, L3) MUST be intercepted as REDUNDANT!
  const check = checkCandidateConstraint(doc, {
    type: 'PERPENDICULAR',
    entities: [l2.id, l3.id],
  });

  assert.equal(check.allowed, false);
  assert.equal(check.kind, 'REDUNDANT');
  assert.ok(check.conflictingConstraintIds.length >= 2, 'Should cite the implying constraints');
  assert.ok(check.reason && check.reason.includes('冗余'), `Unexpected reason: ${check.reason}`);
});

test('Over-constraint interception: Contradictory constraint (L1∥L3 and L1⊥L3) is blocked', () => {
  const doc = buildOverConstraintDemo();
  const lines = Object.values(doc.entities).filter((e): e is LineEntity => e.type === 'LINE');
  const [l1, , l3] = lines;

  // L1 is already PARALLEL to L3 -> trying to make L1 PERPENDICULAR to L3 is CONTRADICTORY!
  const check = checkCandidateConstraint(doc, {
    type: 'PERPENDICULAR',
    entities: [l1.id, l3.id],
  });

  assert.equal(check.allowed, false);
  assert.equal(check.kind, 'CONTRADICTORY');
});

test('Over-constraint interception: Conflicting duplicate dimension is blocked', () => {
  const doc = createEmptyDocument('dim-test');
  const p1 = addPoint(doc, 0, 0, true);
  const p2 = addPoint(doc, 100, 0);
  const l1 = addLine(doc, p1, p2);
  addConstraintRecord(doc, 'HORIZONTAL', [l1.id]);
  addConstraintRecord(doc, 'DISTANCE', [l1.id], { value: 100 });

  const res = tryAddConstraint(doc, {
    type: 'DISTANCE',
    entities: [l1.id],
    value: 140,
  });
  assert.equal(res.check.allowed, false);
  assert.equal(res.check.kind, 'CONTRADICTORY');
});

test('Parametric rectangle solves cleanly and dimension edit reshapes accurately', () => {
  const base = createEmptyDocument('rect-test');
  const { doc: rectDoc, entityIds } = addParametricRectangle(base, 0, 0, 100, 60);
  const bottomLine = rectDoc.entities[entityIds[0]] as LineEntity;
  const rightLine = rectDoc.entities[entityIds[1]] as LineEntity;

  // Ground bottom-left corner and dimension width + height
  let d = tryAddConstraint(rectDoc, {
    type: 'FIXED',
    entities: [],
    points: [bottomLine.p1],
    fixedPos: { x: 0, y: 0 },
  }).doc;

  const wRes = tryAddConstraint(d, { type: 'DISTANCE', entities: [bottomLine.id], value: 100 });
  assert.equal(wRes.check.allowed, true);
  d = wRes.doc;

  const hRes = tryAddConstraint(d, { type: 'DISTANCE', entities: [rightLine.id], value: 60 });
  assert.equal(hRes.check.allowed, true);
  d = hRes.doc;

  const solved = solveDocument(d);
  assert.equal(solved.dof, 0, 'Fully constrained rectangle should have 0 DOF');
  assert.equal(solved.status, 'FULLY_CONSTRAINED');

  // Now trying to constrain top edge length should be intercepted as REDUNDANT!
  const topLineId = entityIds[2];
  const topCheck = checkCandidateConstraint(d, {
    type: 'DISTANCE',
    entities: [topLineId],
    value: 100,
  });
  assert.equal(topCheck.allowed, false);
  assert.equal(topCheck.kind, 'REDUNDANT');

  // Now edit bottom width from 100 to 165 -> top edge must follow to 165, height stays 60!
  const edited = validateDimensionValueChange(d, wRes.addedConstraint!.id, 165);
  assert.equal(edited.ok, true);
  const topLine = edited.solvedDoc!.entities[topLineId] as LineEntity;
  const topLen = dist(edited.solvedDoc!.points[topLine.p1], edited.solvedDoc!.points[topLine.p2]);
  assert.ok(Math.abs(topLen - 165) < 1e-2, `Expected top length 165, got ${topLen}`);
});

test('Chamfer (倒角) trims two lines and inserts angled chamfer line', () => {
  const base = createEmptyDocument('chamfer-test');
  const { doc: rectDoc, entityIds } = addParametricRectangle(base, 0, 0, 100, 80);
  const res = applyChamfer(rectDoc, entityIds[0], entityIds[1], 15);
  assert.equal(res.ok, true);
  assert.ok(res.newEntityId);
  const lines = Object.values(res.doc.entities).filter((e) => e.type === 'LINE');
  assert.equal(lines.length, 5);
  const chamferLine = res.doc.entities[res.newEntityId!] as LineEntity;
  const chamferLen = dist(res.doc.points[chamferLine.p1], res.doc.points[chamferLine.p2]);
  assert.ok(Math.abs(chamferLen - Math.SQRT2 * 15) < 0.2);
});

test('Fillet (倒圆角) trims two lines and inserts tangent ARC with RADIUS constraint', () => {
  const base = createEmptyDocument('fillet-test');
  const { doc: rectDoc, entityIds } = addParametricRectangle(base, 0, 0, 100, 80);
  const res = applyFillet(rectDoc, entityIds[0], entityIds[1], 12);
  assert.equal(res.ok, true);
  assert.ok(res.newEntityId);
  const arc = res.doc.entities[res.newEntityId!];
  assert.equal(arc.type, 'ARC');
  const hasRadius = Object.values(res.doc.constraints).some(
    (c) => c.type === 'RADIUS' && c.entities.includes(arc.id)
  );
  const hasTangent = Object.values(res.doc.constraints).some(
    (c) => c.type === 'TANGENT' && c.entities.includes(arc.id)
  );
  assert.equal(hasRadius, true);
  assert.equal(hasTangent, true);
});

test('Auto-Constrain heals imported PDF plate (merges gaps, straightens skew, eliminates DOF)', () => {
  const rawPdf = buildImportedPdfPlate();
  assert.equal(Object.keys(rawPdf.constraints).length, 0);

  const { doc: constrained, report } = runAutoConstrain(rawPdf);
  assert.ok(report.verticesMerged >= 4, `Expected vertex healing, got ${report.verticesMerged}`);
  assert.ok(report.geometricConstraintsAdded >= 4, 'Should detect H/V/Equal constraints');
  assert.ok(report.dimensionsAdded >= 3, 'Should add key dimensions');
  assert.ok(report.dofAfter < report.dofBefore, 'DOF should drop significantly');

  const solved = solveDocument(constrained);
  assert.equal(solved.converged, true);
  assert.ok(solved.maxResidual < 0.05);
});

test('Auto-Constrain converts imported DWG Flange with CONCENTRIC + EQUAL bolt holes', () => {
  const rawFlange = buildImportedDwgFlange();
  const { doc: constrained, report } = runAutoConstrain(rawFlange);

  const hasConcentric = Object.values(constrained.constraints).some(
    (c) => c.type === 'CONCENTRIC'
  );
  const equalConstraints = Object.values(constrained.constraints).filter(
    (c) => c.type === 'EQUAL'
  );
  assert.equal(hasConcentric, true, 'Should detect concentric outer & inner bore');
  assert.ok(equalConstraints.length >= 3, '4 bolt holes should share 3 EQUAL constraints');
  assert.equal(report.dofAfter, 0, 'Flange should become fully constrained (DOF = 0)');
});

test('DXF roundtrip export/import and SVG import work accurately', () => {
  const bracket = buildParametricBracket();
  const dxf = exportDocumentToDXF(bracket);
  const parsed = parseDXFContent(dxf, 'roundtrip.dxf');
  assert.equal(
    Object.keys(parsed.entities).length,
    Object.keys(bracket.entities).length,
    'DXF roundtrip should preserve all entities'
  );

  const svg = `<svg><rect x="10" y="10" width="80" height="50"/><circle cx="50" cy="35" r="10"/></svg>`;
  const svgDoc = parseSVGContent(svg, 'part.svg');
  assert.equal(Object.keys(svgDoc.entities).length, 5);

  const scaled = scaleDocument(svgDoc, 2.0);
  const circle = Object.values(scaled.entities).find((e): e is CircleEntity => e.type === 'CIRCLE')!;
  assert.ok(Math.abs(circle.radius - 20) < 1e-6);
});

import {
  CONSTRAINT_SHORTCUTS,
  CONSTRUCTION_TOGGLE_SHORTCUT,
  resolveKeyboardShortcut,
  TOOL_SHORTCUTS,
} from './shortcuts';

test('Tool and geometric constraint shortcuts are 100% disjoint with zero duplicate keys', () => {
  const toolKeys = Object.values(TOOL_SHORTCUTS).map((k) => k.toUpperCase());
  const constraintKeys = Object.values(CONSTRAINT_SHORTCUTS)
    .filter((k): k is string => Boolean(k))
    .map((k) => k.toUpperCase());

  assert.equal(toolKeys.length, 16, 'Expected 16 left-rail tool shortcuts');
  assert.equal(TOOL_SHORTCUTS.TRIM, '1');
  assert.equal(TOOL_SHORTCUTS.EXTEND, '2');
  assert.equal(TOOL_SHORTCUTS.OFFSET, '3');
  assert.equal(TOOL_SHORTCUTS.ARRAY, 'Z', 'Matrix Array tool must use unused shortcut Z');
  assert.equal(constraintKeys.length, 11, 'Expected 11 top-ribbon geometric constraint shortcuts');
  assert.equal(new Set(toolKeys).size, toolKeys.length, 'Tool shortcuts must have zero duplicates');
  assert.equal(
    new Set(constraintKeys).size,
    constraintKeys.length,
    'Constraint shortcuts must have zero duplicates'
  );
  const overlap = toolKeys.filter((k) => constraintKeys.includes(k));
  assert.deepEqual(overlap, [], 'Tool and constraint shortcuts must have zero overlap');

  // Utility shortcuts (I, U) must also be strictly disjoint from tool & constraint keys
  const allCoreKeys = new Set([...toolKeys, ...constraintKeys]);
  assert.equal(CONSTRUCTION_TOGGLE_SHORTCUT, 'U');
  assert.equal(allCoreKeys.has(CONSTRUCTION_TOGGLE_SHORTCUT), false);
  assert.notEqual(CONSTRUCTION_TOGGLE_SHORTCUT, ANGLE_FLIP_SHORTCUT);

  const doc = createEmptyDocument('shortcut-test');
  const p1 = addPoint(doc, 0, 0);
  const p2 = addPoint(doc, 50, 0);
  const p3 = addPoint(doc, 10, 30);
  const p4 = addPoint(doc, 60, 40);
  const l1 = addLine(doc, p1, p2);
  const l2 = addLine(doc, p3, p4);
  const c1 = addCircle(doc, addPoint(doc, 80, 20), 15);
  const c2 = addCircle(doc, addPoint(doc, 120, 20), 15);

  // J: COINCIDENT when 2 points selected, HINT otherwise (never conflicts with C = CIRCLE)
  assert.deepEqual(resolveKeyboardShortcut('j', doc, [], [p1, p3]), {
    kind: 'CONSTRAINT',
    constraint: 'COINCIDENT',
  });
  assert.equal(resolveKeyboardShortcut('j', doc, [], []).kind, 'HINT');

  // C: always switches to CIRCLE tool even when 2 points are selected
  assert.deepEqual(resolveKeyboardShortcut('c', doc, [], [p1, p3]), {
    kind: 'TOOL',
    tool: 'CIRCLE',
  });
  assert.deepEqual(resolveKeyboardShortcut('z', doc, [], []), {
    kind: 'TOOL',
    tool: 'ARRAY',
  });

  // P: PARALLEL when 2 lines selected, HINT otherwise
  assert.deepEqual(resolveKeyboardShortcut('p', doc, [l1.id, l2.id], []), {
    kind: 'CONSTRAINT',
    constraint: 'PARALLEL',
  });
  assert.equal(resolveKeyboardShortcut('p', doc, [l1.id], []).kind, 'HINT');

  // N: PERPENDICULAR when 2 lines selected, HINT otherwise (separated from V = VERTICAL)
  assert.deepEqual(resolveKeyboardShortcut('n', doc, [l1.id, l2.id], []), {
    kind: 'CONSTRAINT',
    constraint: 'PERPENDICULAR',
  });
  assert.equal(resolveKeyboardShortcut('n', doc, [l1.id], []).kind, 'HINT');

  // V: VERTICAL when 1 line selected, HINT otherwise (separated from S = SELECT)
  assert.deepEqual(resolveKeyboardShortcut('v', doc, [l1.id], []), {
    kind: 'CONSTRAINT',
    constraint: 'VERTICAL',
  });
  assert.equal(resolveKeyboardShortcut('v', doc, [], []).kind, 'HINT');

  // H: HORIZONTAL when 1 line selected, HINT otherwise (separated from M = PAN)
  assert.deepEqual(resolveKeyboardShortcut('h', doc, [l1.id], []), {
    kind: 'CONSTRAINT',
    constraint: 'HORIZONTAL',
  });
  assert.equal(resolveKeyboardShortcut('h', doc, [], []).kind, 'HINT');

  // T: TANGENT, E: EQUAL, G: COLLINEAR, O: CONCENTRIC, X: FIXED
  assert.deepEqual(resolveKeyboardShortcut('t', doc, [l1.id, c1.id], []), {
    kind: 'CONSTRAINT',
    constraint: 'TANGENT',
  });
  assert.deepEqual(resolveKeyboardShortcut('t', doc, [c1.id, c2.id], []), {
    kind: 'CONSTRAINT',
    constraint: 'TANGENT',
  });
  assert.deepEqual(resolveKeyboardShortcut('e', doc, [c1.id, c2.id], []), {
    kind: 'CONSTRAINT',
    constraint: 'EQUAL',
  });
  assert.deepEqual(resolveKeyboardShortcut('g', doc, [l1.id, l2.id], []), {
    kind: 'CONSTRAINT',
    constraint: 'COLLINEAR',
  });
  assert.deepEqual(resolveKeyboardShortcut('o', doc, [c1.id, c2.id], []), {
    kind: 'CONSTRAINT',
    constraint: 'CONCENTRIC',
  });
  assert.deepEqual(resolveKeyboardShortcut('x', doc, [], [p1]), {
    kind: 'CONSTRAINT',
    constraint: 'FIXED',
  });
});

import { computeConstraintMarkers } from './constraintMarkers';

test('Constraint markers anchor at exact geometric points (coincident, concentric, tangent, perpendicular, paired parallel)', () => {
  const doc = createEmptyDocument('marker-test');
  const p1 = addPoint(doc, 0, 0);
  const p2 = addPoint(doc, 100, 0);
  const p3 = addPoint(doc, 0, 0);
  const p4 = addPoint(doc, 0, 80);
  const p5 = addPoint(doc, 20, 40);
  const p6 = addPoint(doc, 120, 40);
  const l1 = addLine(doc, p1, p2);
  const l2 = addLine(doc, p3, p4);
  const l3 = addLine(doc, p5, p6);
  const c1 = addCircle(doc, addPoint(doc, 50, 20), 20);
  const c2 = addCircle(doc, addPoint(doc, 50, 20), 10);

  addConstraintRecord(doc, 'COINCIDENT', [], { points: [p1, p3] });
  addConstraintRecord(doc, 'PERPENDICULAR', [l1.id, l2.id]);
  addConstraintRecord(doc, 'PARALLEL', [l1.id, l3.id]);
  addConstraintRecord(doc, 'CONCENTRIC', [c1.id, c2.id]);
  addConstraintRecord(doc, 'TANGENT', [l1.id, c1.id]);

  const markers = computeConstraintMarkers(doc);

  // COINCIDENT anchored at (0, 0)
  const coinc = markers.find((m) => m.type === 'COINCIDENT');
  assert.ok(coinc, 'Should produce COINCIDENT marker');
  assert.ok(Math.abs(coinc!.x) < 1e-6 && Math.abs(coinc!.y) < 1e-6);

  // PERPENDICULAR at shared intersection (0, 0)
  const perp = markers.find((m) => m.type === 'PERPENDICULAR');
  assert.ok(perp, 'Should produce PERPENDICULAR marker');
  assert.ok(Math.abs(perp!.x) < 1e-6 && Math.abs(perp!.y) < 1e-6);

  // PARALLEL produces paired markers on BOTH l1 and l3
  const parMarkers = markers.filter((m) => m.type === 'PARALLEL');
  assert.equal(parMarkers.length, 2, 'PARALLEL should emit paired markers on both lines');

  // CONCENTRIC anchored at exact center (50, 20)
  const conc = markers.find((m) => m.type === 'CONCENTRIC');
  assert.ok(conc, 'Should produce CONCENTRIC marker');
  assert.ok(Math.abs(conc!.x - 50) < 1e-6 && Math.abs(conc!.y - 20) < 1e-6);

  // TANGENT between horizontal y=0 line and circle centered at (50, 20) r=20 -> exact contact point (50, 0)!
  const tan = markers.find((m) => m.type === 'TANGENT');
  assert.ok(tan, 'Should produce TANGENT marker');
  assert.ok(Math.abs(tan!.x - 50) < 1e-6 && Math.abs(tan!.y - 0) < 1e-6);
});

test('Per-entity & per-point DOF analysis classifies FULLY (0), PARTIAL, and HIGH DOF accurately', () => {
  const doc = createEmptyDocument('dof-view-test');

  // Fully constrained line L1: P1 fixed, HORIZONTAL, LENGTH=100 -> 0 DOF (FULLY)
  const p1 = addPoint(doc, 0, 0, true);
  const p2 = addPoint(doc, 100, 0);
  const l1 = addLine(doc, p1, p2);
  addConstraintRecord(doc, 'FIXED', [], { points: [p1], fixedPos: { x: 0, y: 0 } });
  addConstraintRecord(doc, 'HORIZONTAL', [l1.id]);
  addConstraintRecord(doc, 'DISTANCE', [l1.id], { value: 100 });

  // Partially constrained line L2: P3 fixed, VERTICAL (length free) -> 1 DOF (PARTIAL)
  const p3 = addPoint(doc, 0, 30, true);
  const p4 = addPoint(doc, 0, 90);
  const l2 = addLine(doc, p3, p4);
  addConstraintRecord(doc, 'FIXED', [], { points: [p3], fixedPos: { x: 0, y: 30 } });
  addConstraintRecord(doc, 'VERTICAL', [l2.id]);

  // Completely free line L3 -> 4 DOF (HIGH)
  const p5 = addPoint(doc, 40, 40);
  const p6 = addPoint(doc, 110, 60);
  const l3 = addLine(doc, p5, p6);

  // Circle C1 with fixed center only -> 1 DOF (radius free, PARTIAL)
  const pc1 = addPoint(doc, 80, 20, true);
  const c1 = addCircle(doc, pc1, 15);
  addConstraintRecord(doc, 'FIXED', [], { points: [pc1], fixedPos: { x: 80, y: 20 } });

  // Completely free circle C2 -> 3 DOF (HIGH)
  const pc2 = addPoint(doc, 150, 20);
  const c2 = addCircle(doc, pc2, 12);

  const res = solveDocument(doc);

  assert.equal(res.entityDof[l1.id].remaining, 0);
  assert.equal(res.entityDof[l1.id].level, 'FULLY');
  assert.equal(res.pointDof[p2], 0);

  assert.equal(res.entityDof[l2.id].remaining, 1);
  assert.equal(res.entityDof[l2.id].level, 'PARTIAL');
  assert.equal(res.pointDof[p4], 1);

  assert.equal(res.entityDof[l3.id].remaining, 4);
  assert.equal(res.entityDof[l3.id].level, 'HIGH');
  assert.equal(res.pointDof[p5], 2);

  assert.equal(res.entityDof[c1.id].remaining, 1);
  assert.equal(res.entityDof[c1.id].level, 'PARTIAL');

  assert.equal(res.entityDof[c2.id].remaining, 3);
  assert.equal(res.entityDof[c2.id].level, 'HIGH');
});

import {
  AUTOSAVE_STORAGE_KEY,
  clearAutosaveStorage,
  loadDocumentFromStorage,
  parseAutosavePayload,
  saveDocumentToStorage,
  StorageLike,
} from './storage';

test('Autosave localStorage round-trips CadDocument faithfully and rejects corrupted payloads', () => {
  const store = new Map<string, string>();
  const mockStorage: StorageLike = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => {
      store.set(k, v);
    },
    removeItem: (k) => {
      store.delete(k);
    },
  };

  const doc = createEmptyDocument('autosave-part');
  const p1 = addPoint(doc, 10, 20, true);
  const p2 = addPoint(doc, 110, 20);
  const l1 = addLine(doc, p1, p2);
  addConstraintRecord(doc, 'HORIZONTAL', [l1.id]);
  addConstraintRecord(doc, 'DISTANCE', [l1.id], { value: 100 });

  const saveRes = saveDocumentToStorage(doc, 'bracket', mockStorage, 1700000000000);
  assert.equal(saveRes.ok, true);
  assert.ok(store.has(AUTOSAVE_STORAGE_KEY));

  const restored = loadDocumentFromStorage(mockStorage);
  assert.ok(restored, 'Should restore valid saved payload');
  assert.equal(restored!.activePresetId, 'bracket');
  assert.equal(restored!.savedAt, 1700000000000);
  assert.deepEqual(restored!.doc, doc);

  // Corrupted JSON or invalid schema version should safely return null
  assert.equal(parseAutosavePayload('{invalid-json'), null);
  assert.equal(
    parseAutosavePayload(JSON.stringify({ version: 999, savedAt: 1, activePresetId: null, doc })),
    null
  );

  // Entity referencing a missing point should be rejected
  const brokenDoc = {
    ...doc,
    entities: {
      ...doc.entities,
      L99: { id: 'L99', handle: 'E099', type: 'LINE', layer: '0', p1: 'MISSING', p2 },
    },
  };
  assert.equal(
    parseAutosavePayload(
      JSON.stringify({ version: 1, savedAt: 1, activePresetId: null, doc: brokenDoc })
    ),
    null
  );

  clearAutosaveStorage(mockStorage);
  assert.equal(loadDocumentFromStorage(mockStorage), null);
});

test('Left-rail tool shortcuts (S/M/L/R/C/A/K/F/B/D) switch tools deterministically in every mode regardless of selection', () => {
  const doc = createEmptyDocument('tool-shortcut-test');
  const p1 = addPoint(doc, 0, 0);
  const p2 = addPoint(doc, 80, 0);
  const l1 = addLine(doc, p1, p2);

  // Tool keys never collide with constraint keys, so switching works in both LINE and SELECT modes
  assert.deepEqual(resolveKeyboardShortcut('s', doc, [l1.id], [], 'LINE'), {
    kind: 'TOOL',
    tool: 'SELECT',
  });
  assert.deepEqual(resolveKeyboardShortcut('m', doc, [l1.id], [], 'LINE'), {
    kind: 'TOOL',
    tool: 'PAN',
  });
  assert.deepEqual(resolveKeyboardShortcut('r', doc, [l1.id], [], 'LINE'), {
    kind: 'TOOL',
    tool: 'RECTANGLE',
  });
  assert.deepEqual(resolveKeyboardShortcut('c', doc, [l1.id], [p1, p2], 'SELECT'), {
    kind: 'TOOL',
    tool: 'CIRCLE',
  });
  assert.deepEqual(resolveKeyboardShortcut('a', doc, [l1.id], [], 'PAN'), {
    kind: 'TOOL',
    tool: 'ARC',
  });
  assert.deepEqual(resolveKeyboardShortcut('q', doc, [l1.id], [], 'SELECT'), {
    kind: 'TOOL',
    tool: 'ROTATE',
  });
  assert.deepEqual(resolveKeyboardShortcut('w', doc, [l1.id], [], 'SELECT'), {
    kind: 'TOOL',
    tool: 'MIRROR',
  });
  assert.deepEqual(resolveKeyboardShortcut('k', doc, [l1.id], [], 'LINE'), {
    kind: 'TOOL',
    tool: 'CHAMFER',
  });
  assert.deepEqual(resolveKeyboardShortcut('f', doc, [l1.id], [], 'LINE'), {
    kind: 'TOOL',
    tool: 'FILLET',
  });
  assert.deepEqual(resolveKeyboardShortcut('b', doc, [l1.id], [], 'SELECT'), {
    kind: 'TOOL',
    tool: 'BOOLEAN',
  });
  assert.deepEqual(resolveKeyboardShortcut('d', doc, [l1.id], [], 'LINE'), {
    kind: 'TOOL',
    tool: 'DIMENSION',
  });
  assert.deepEqual(resolveKeyboardShortcut('l', doc, [l1.id], [], 'SELECT'), {
    kind: 'TOOL',
    tool: 'LINE',
  });
});

import {
  buildEngineeringArchiveReport,
  exportArchiveToCSV,
  exportArchiveToHTML,
  exportArchiveToJSON,
  exportArchiveToMarkdown,
  sanitizeArchiveFilename,
} from './archiveExport';

test('Engineering archive report generates entity dimension variable table and parametric constraint checklist', () => {
  const bracket = buildParametricBracket();
  const solved = solveDocument(bracket);
  const report = buildEngineeringArchiveReport(bracket, solved, '2026-11-26 12:00:00');

  assert.equal(report.metadata.documentName, bracket.name);
  assert.equal(report.metadata.entityCount, Object.keys(bracket.entities).length);
  assert.equal(
    report.metadata.dimensionalConstraintCount + report.metadata.geometricConstraintCount,
    Object.keys(bracket.constraints).length
  );
  assert.equal(report.entityDimensions.length, Object.keys(bracket.entities).length);
  assert.equal(report.constraints.length, Object.keys(bracket.constraints).length);

  // Every line gets L_<id>, circle gets Ø_<id>, arc gets R_<id>
  for (const row of report.entityDimensions) {
    if (row.entityType === 'LINE') {
      assert.equal(row.varCode, `L_${row.entityId}`);
      assert.equal(row.primaryDimLabel, '长度 L');
      assert.ok(row.value > 0);
    } else if (row.entityType === 'CIRCLE') {
      assert.equal(row.varCode, `Ø_${row.entityId}`);
      assert.equal(row.primaryDimLabel, '直径 Ø');
      assert.ok(row.value > 0);
    } else {
      assert.equal(row.varCode, `R_${row.entityId}`);
      assert.equal(row.primaryDimLabel, '半径 R');
      assert.ok(row.value > 0);
    }
  }

  // Dimensional constraints receive variable codes (D1, Ø1, R1, etc.) and actual measured values
  const dimRows = report.constraints.filter((c) => c.category === '尺寸驱动');
  assert.ok(dimRows.length >= 3, 'Bracket should have multiple driving dimensions');
  for (const r of dimRows) {
    assert.notEqual(r.varCode, '—');
    assert.notEqual(r.actualValue, '—');
  }

  // CSV export includes UTF-8 BOM and both section headers
  const csv = exportArchiveToCSV(report);
  assert.ok(csv.startsWith('\uFEFF'), 'CSV should start with UTF-8 BOM for Excel compatibility');
  assert.ok(csv.includes('【表一：各图元尺寸变量表】'));
  assert.ok(csv.includes('【表二：参数化约束清单】'));
  assert.ok(csv.includes('L_L1'));

  // Markdown export includes structured Markdown tables
  const md = exportArchiveToMarkdown(report);
  assert.ok(md.includes('## 表一：图元尺寸变量表'));
  assert.ok(md.includes('## 表二：参数化约束清单'));
  assert.ok(md.includes('`L_L1`'));

  // HTML export escapes unsafe characters and embeds both tables
  const unsafeDoc = createEmptyDocument('支架 <A&B>');
  const emptySolved = solveDocument(unsafeDoc);
  const emptyReport = buildEngineeringArchiveReport(unsafeDoc, emptySolved, '2026-11-26 12:00:00');
  const html = exportArchiveToHTML(emptyReport);
  assert.ok(html.includes('支架 &lt;A&amp;B&gt;'), 'HTML export must escape document name');
  assert.ok(html.includes('当前草图暂无图元'));

  // JSON export round-trips cleanly
  const parsedJson = JSON.parse(exportArchiveToJSON(report));
  assert.equal(parsedJson.entityDimensions.length, report.entityDimensions.length);
  assert.equal(parsedJson.constraints.length, report.constraints.length);

  // Ensure no "-0.0" artifacts appear in secondary parameters
  for (const row of report.entityDimensions) {
    assert.equal(row.secondaryParams.includes('-0.0'), false, `Unexpected -0.0 in ${row.secondaryParams}`);
  }

  // Filename sanitization collapses repeated separators cleanly
  assert.equal(
    sanitizeArchiveFilename('L型支架 / v1）', '工程归档清单', 'csv'),
    'L型支架_v1_工程归档清单.csv'
  );
});

import {
  computeConstraintFilterState,
  describeConstraintFilter,
  getActiveGeometricFilterTypes,
  getDefaultGeometricFilterTypesForDoc,
  isConstraintVisibleUnderFilter,
  isDimensionalConstraintFilter,
  isGeometricConstraintFilter,
  matchesGeometricFilterPreset,
  normalizeGeometricFilterTypes,
  parseConstraintFilterSelectValue,
  serializeConstraintFilterValue,
  toggleGeometricFilterType,
} from './constraintFilter';

test('Constraint filter isolates specific constraint types (TANGENT, HORIZONTAL, FIXED) and resolves owning entities', () => {
  // 1. Filleted rectangle has exactly 2 TANGENT constraints on the fillet arc + 2 trimmed lines
  const base = createEmptyDocument('filter-fillet-test');
  const { doc: rectDoc, entityIds } = addParametricRectangle(base, 0, 0, 100, 80);
  const filletRes = applyFillet(rectDoc, entityIds[0], entityIds[1], 12);
  assert.equal(filletRes.ok, true);
  const fDoc = filletRes.doc;

  const tanState = computeConstraintFilterState(fDoc, 'TANGENT');
  assert.equal(tanState.isActive, true);
  assert.equal(tanState.matchCount, 2);
  assert.equal(tanState.countsByType.TANGENT, 2);
  assert.equal(tanState.matchingEntityIds.has(filletRes.newEntityId!), true);
  assert.equal(tanState.matchingEntityIds.has(entityIds[0]), true);
  assert.equal(tanState.matchingEntityIds.has(entityIds[1]), true);
  assert.equal(tanState.matchingEntityIds.has(entityIds[2]), false);

  for (const c of Object.values(fDoc.constraints)) {
    assert.equal(isConstraintVisibleUnderFilter(c, 'TANGENT'), c.type === 'TANGENT');
  }

  // 2. Bracket horizontal & fixed filter checks
  const bracket = buildParametricBracket();
  const hState = computeConstraintFilterState(bracket, 'HORIZONTAL');
  assert.equal(hState.matchCount, 3);
  assert.equal(hState.matchingEntityIds.size, 3);

  const fixedState = computeConstraintFilterState(bracket, 'FIXED');
  assert.equal(fixedState.matchCount, 1);
  assert.equal(fixedState.matchingPointIds.size, 1);
  // Fixed vertex P1 anchors L1 and L7, so both lines are highlighted
  assert.ok(fixedState.matchingEntityIds.size >= 2);

  // 3. Unmatched constraint type returns 0 matches cleanly
  const noneState = computeConstraintFilterState(bracket, 'TANGENT');
  assert.equal(noneState.isActive, true);
  assert.equal(noneState.matchCount, 0);
  assert.equal(noneState.matchingEntityIds.size, 0);

  // 4. ALL filter is inactive and includes all constraints
  const allState = computeConstraintFilterState(bracket, 'ALL');
  assert.equal(allState.isActive, false);
  assert.equal(allState.matchCount, Object.keys(bracket.constraints).length);
});

import { diagnoseUnderConstrainedDof } from './dofDiagnosis';

test('DOF diagnosis detects fully constrained state, missing datum anchor, and specific missing entity constraints', () => {
  // 1. Fully constrained bracket -> 0 issues
  const bracket = buildParametricBracket();
  const bracketSolved = solveDocument(bracket);
  const fullReport = diagnoseUnderConstrainedDof(bracket, bracketSolved);
  assert.equal(fullReport.status, 'FULLY_CONSTRAINED');
  assert.equal(fullReport.totalDof, 0);
  assert.equal(fullReport.issues.length, 0);
  assert.equal(fullReport.highlightedEntityIds.length, 0);

  // 2. Single unanchored nearly-horizontal line -> detects DATUM_MISSING + HORIZONTAL + DISTANCE hints
  const freeDoc = createEmptyDocument('free-line-diag');
  const p1 = addPoint(freeDoc, 0, 0);
  const p2 = addPoint(freeDoc, 80, 2);
  const l1 = addLine(freeDoc, p1, p2);
  const freeSolved = solveDocument(freeDoc);
  const freeReport = diagnoseUnderConstrainedDof(freeDoc, freeSolved);

  assert.equal(freeReport.status, 'UNDER_CONSTRAINED');
  assert.equal(freeReport.totalDof, 4);
  assert.ok(freeReport.issues.some((i) => i.kind === 'DATUM_MISSING'));
  const lineIssue = freeReport.issues.find((i) => i.entityId === l1.id);
  assert.ok(lineIssue, 'Should diagnose free line L1');
  assert.ok(lineIssue!.missingHints.some((h) => h.type === 'HORIZONTAL'));
  assert.ok(lineIssue!.missingHints.some((h) => h.type === 'DISTANCE'));
  assert.ok(freeReport.highlightedEntityIds.includes(l1.id));

  // 3. Circle with fixed center only -> no DATUM_MISSING, only missing DIAMETER
  const cDoc = createEmptyDocument('circle-diag');
  const pc = addPoint(cDoc, 20, 20, true);
  const c1 = addCircle(cDoc, pc, 18);
  addConstraintRecord(cDoc, 'FIXED', [], { points: [pc], fixedPos: { x: 20, y: 20 } });
  const cSolved = solveDocument(cDoc);
  const cReport = diagnoseUnderConstrainedDof(cDoc, cSolved);

  assert.equal(cReport.status, 'UNDER_CONSTRAINED');
  assert.equal(cReport.totalDof, 1);
  assert.equal(cReport.issues.some((i) => i.kind === 'DATUM_MISSING'), false);
  const cIssue = cReport.issues.find((i) => i.entityId === c1.id);
  assert.ok(cIssue);
  assert.ok(cIssue!.missingHints.some((h) => h.type === 'DIAMETER'));

  // 4. Imported DWG Flange (unconstrained) -> detects datum + concentric/equal + diameter hints
  const flange = buildImportedDwgFlange();
  const flangeSolved = solveDocument(flange);
  const flangeReport = diagnoseUnderConstrainedDof(flange, flangeSolved);
  assert.equal(flangeReport.status, 'UNDER_CONSTRAINED');
  assert.ok(flangeReport.highlightedEntityIds.length === Object.keys(flange.entities).length);
  assert.ok(
    flangeReport.issues.some((i) => i.missingHints.some((h) => h.type === 'CONCENTRIC')),
    'Should suggest CONCENTRIC on concentric flange circles'
  );
  assert.ok(
    flangeReport.issues.some((i) => i.missingHints.some((h) => h.type === 'EQUAL')),
    'Should suggest EQUAL on equal bolt holes'
  );
});

import { computeSmartRecommendations } from './smartRecommendations';

test('Smart constraint recommendation predicts TANGENT, COINCIDENT, PARALLEL, and CONCENTRIC from proximity and filters redundant ones', () => {
  // 1. Nearly tangent Line + Circle -> predicts TANGENT as primary
  const tanDoc = createEmptyDocument('smart-tangent');
  const pc = addPoint(tanDoc, 0, 0, true);
  const c1 = addCircle(tanDoc, pc, 25);
  addConstraintRecord(tanDoc, 'FIXED', [], { points: [pc], fixedPos: { x: 0, y: 0 } });
  const lp1 = addPoint(tanDoc, -30, 25.8);
  const lp2 = addPoint(tanDoc, 30, 25.6);
  const l1 = addLine(tanDoc, lp1, lp2);

  const tanRec = computeSmartRecommendations(tanDoc, [l1.id, c1.id]);
  assert.ok(tanRec, 'Expected smart recommendations for Line + Circle');
  assert.equal(tanRec!.recommendations[0].type, 'TANGENT');
  assert.equal(tanRec!.recommendations[0].primary, true);
  assert.equal(tanRec!.recommendations[0].recommended, true);
  assert.ok(tanRec!.recommendations[0].previewAnchor, 'Should include tangent contact preview anchor');

  // 2. Two Lines with nearly touching endpoints (0.8mm gap) -> predicts COINCIDENT with exact endpoints
  const gapDoc = createEmptyDocument('smart-coincident');
  const a1 = addPoint(gapDoc, 0, 0);
  const a2 = addPoint(gapDoc, 40, 0);
  const b1 = addPoint(gapDoc, 40.6, 0.5);
  const b2 = addPoint(gapDoc, 65, 35);
  const la = addLine(gapDoc, a1, a2);
  const lb = addLine(gapDoc, b1, b2);

  const gapRec = computeSmartRecommendations(gapDoc, [la.id, lb.id]);
  assert.ok(gapRec);
  assert.equal(gapRec!.recommendations[0].type, 'COINCIDENT');
  assert.equal(gapRec!.recommendations[0].primary, true);
  assert.deepEqual(gapRec!.recommendations[0].candidate.points, [a2, b1]);

  // 3. Two nearly parallel separated Lines -> predicts PARALLEL as primary
  const parDoc = createEmptyDocument('smart-parallel');
  const pa1 = addPoint(parDoc, 0, 0);
  const pa2 = addPoint(parDoc, 60, 0);
  const pb1 = addPoint(parDoc, 0, 30);
  const pb2 = addPoint(parDoc, 60, 31.2);
  const lpA = addLine(parDoc, pa1, pa2);
  const lpB = addLine(parDoc, pb1, pb2);

  const parRec = computeSmartRecommendations(parDoc, [lpA.id, lpB.id]);
  assert.ok(parRec);
  assert.equal(parRec!.recommendations[0].type, 'PARALLEL');
  assert.equal(parRec!.recommendations[0].primary, true);

  // 4. Imported Flange C1 + C2 -> predicts CONCENTRIC, and applying it removes CONCENTRIC from recommendations
  const flange = buildImportedDwgFlange();
  const concentricRec = computeSmartRecommendations(flange, ['C1', 'C2']);
  assert.ok(concentricRec);
  assert.equal(concentricRec!.recommendations[0].type, 'CONCENTRIC');
  assert.equal(concentricRec!.recommendations[0].primary, true);

  const applied = tryAddConstraint(flange, concentricRec!.recommendations[0].candidate);
  assert.equal(applied.check.allowed, true);
  const afterApply = computeSmartRecommendations(applied.doc, ['C1', 'C2']);
  assert.equal(
    afterApply?.recommendations.some((r) => r.type === 'CONCENTRIC') ?? false,
    false,
    'Already-applied CONCENTRIC must be filtered out'
  );

  // 5. Fewer or more than 2 entities -> returns null
  assert.equal(computeSmartRecommendations(flange, ['C1']), null);
  assert.equal(computeSmartRecommendations(flange, ['C1', 'C2', 'C3']), null);
});

import {
  applyBooleanOperation,
  computeBooleanLoops,
  computeBooleanPreviewMetrics,
  computeSignedArea,
  detectClosedContours,
} from './booleanOps';

test('Boolean operations (UNION / INTERSECT / SUBTRACT) compute exact areas and clean closed LINE/ARC contours', () => {
  // 1. Overlapping Rectangle [0,0]-[80,60] (area=4800) + Circle center (80,30) R=20 (area=400π, half inside rect = 200π)
  const { doc: base } = addParametricRectangle(
    createEmptyDocument('bool-rect-circle'),
    0,
    0,
    80,
    60
  );
  const cCenter = addPoint(base, 80, 30);
  addCircle(base, cCenter, 20);

  const contours = detectClosedContours(base);
  assert.equal(contours.length, 2, 'Should detect rectangle loop and circle');
  const rectContour = contours.find((c) => c.kind === 'LOOP')!;
  const circleContour = contours.find((c) => c.kind === 'CIRCLE')!;
  assert.ok(Math.abs(rectContour.area - 4800) < 0.1);
  assert.ok(Math.abs(circleContour.area - Math.PI * 400) < 0.1);

  const halfCircleArea = 0.5 * Math.PI * 400;

  // UNION: rect + semicircle boss
  const uRes = applyBooleanOperation(base, rectContour, circleContour, 'UNION');
  assert.equal(uRes.ok, true, uRes.error);
  assert.equal(uRes.resultLoops.length, 1);
  const uArea = Math.abs(computeSignedArea(uRes.resultLoops[0]));
  assert.ok(
    Math.abs(uArea - (4800 + halfCircleArea)) < 0.2,
    `Expected union area ~${(4800 + halfCircleArea).toFixed(2)}, got ${uArea.toFixed(2)}`
  );
  // Output document has native LINE + ARC entities and re-detects as 1 closed contour
  assert.ok(uRes.doc);
  const uTypes = Object.values(uRes.doc!.entities).map((e) => e.type);
  assert.ok(uTypes.includes('LINE') && uTypes.includes('ARC'));
  assert.equal(detectClosedContours(uRes.doc!).length, 1);

  // SUBTRACT (Rect - Circle): rect with semicircular notch
  const sRes = applyBooleanOperation(base, rectContour, circleContour, 'SUBTRACT');
  assert.equal(sRes.ok, true, sRes.error);
  assert.equal(sRes.resultLoops.length, 1);
  const sArea = Math.abs(computeSignedArea(sRes.resultLoops[0]));
  assert.ok(
    Math.abs(sArea - (4800 - halfCircleArea)) < 0.2,
    `Expected subtract area ~${(4800 - halfCircleArea).toFixed(2)}, got ${sArea.toFixed(2)}`
  );

  // INTERSECT (Rect ∩ Circle): exact half-circle
  const iRes = applyBooleanOperation(base, rectContour, circleContour, 'INTERSECT');
  assert.equal(iRes.ok, true, iRes.error);
  assert.equal(iRes.resultLoops.length, 1);
  const iArea = Math.abs(computeSignedArea(iRes.resultLoops[0]));
  assert.ok(
    Math.abs(iArea - halfCircleArea) < 0.2,
    `Expected intersect area ~${halfCircleArea.toFixed(2)}, got ${iArea.toFixed(2)}`
  );

  // 2. Overlapping Circle + Circle: Area(A ∪ B) + Area(A ∩ B) == Area(A) + Area(B)
  const ccDoc = createEmptyDocument('bool-circle-circle');
  const pA = addPoint(ccDoc, 0, 0);
  const pB = addPoint(ccDoc, 20, 0);
  addCircle(ccDoc, pA, 20);
  addCircle(ccDoc, pB, 20);
  const ccContours = detectClosedContours(ccDoc);
  assert.equal(ccContours.length, 2);
  const ccUnion = applyBooleanOperation(ccDoc, ccContours[0], ccContours[1], 'UNION');
  const ccInter = applyBooleanOperation(ccDoc, ccContours[0], ccContours[1], 'INTERSECT');
  const ccSub = applyBooleanOperation(ccDoc, ccContours[0], ccContours[1], 'SUBTRACT');
  assert.equal(ccUnion.ok, true);
  assert.equal(ccInter.ok, true);
  assert.equal(ccSub.ok, true);
  const aUnion = Math.abs(computeSignedArea(ccUnion.resultLoops[0]));
  const aInter = Math.abs(computeSignedArea(ccInter.resultLoops[0]));
  const aSub = Math.abs(computeSignedArea(ccSub.resultLoops[0]));
  const singleCircle = Math.PI * 400;
  assert.ok(Math.abs(aUnion + aInter - 2 * singleCircle) < 0.2);
  assert.ok(Math.abs(aSub + aInter - singleCircle) < 0.2);

  // 3. Chained Boolean: Take Union(Rect, Circle) and subtract a second circle on the left edge (0,30) R=15
  const chainedDoc = uRes.doc!;
  const leftC = addPoint(chainedDoc, 0, 30);
  addCircle(chainedDoc, leftC, 15);
  const chainedContours = detectClosedContours(chainedDoc);
  assert.equal(chainedContours.length, 2, 'Chained boolean loop + new circle should both be detected');
  const mainLoop = chainedContours.find((c) => c.kind === 'LOOP')!;
  const notchCircle = chainedContours.find((c) => c.kind === 'CIRCLE')!;
  const chainedSub = applyBooleanOperation(chainedDoc, mainLoop, notchCircle, 'SUBTRACT');
  assert.equal(chainedSub.ok, true, chainedSub.error);
  const expectedChainedArea = 4800 + halfCircleArea - 0.5 * Math.PI * 225;
  const actualChainedArea = Math.abs(computeSignedArea(chainedSub.resultLoops[0]));
  assert.ok(
    Math.abs(actualChainedArea - expectedChainedArea) < 0.3,
    `Expected chained area ~${expectedChainedArea.toFixed(2)}, got ${actualChainedArea.toFixed(2)}`
  );

  // 4. Disjoint circles -> clean error rejection
  const disDoc = createEmptyDocument('bool-disjoint');
  addCircle(disDoc, addPoint(disDoc, 0, 0), 10);
  addCircle(disDoc, addPoint(disDoc, 100, 0), 10);
  const disContours = detectClosedContours(disDoc);
  const disRes = applyBooleanOperation(disDoc, disContours[0], disContours[1], 'UNION');
  assert.equal(disRes.ok, false);
  assert.ok(disRes.error && disRes.error.includes('不相交'));
});

test('Boolean interactive live preview metrics compute exact bounding box, segment counts, and net area (with holes)', () => {
  // 1. Rect [0,0]-[80,60] + Circle (80,30) R=20 -> Union bounds should span [0,0] to [100,60]
  const { doc } = addParametricRectangle(createEmptyDocument('preview-metrics-rect'), 0, 0, 80, 60);
  addCircle(doc, addPoint(doc, 80, 30), 20);
  const contours = detectClosedContours(doc);
  const rect = contours.find((c) => c.kind === 'LOOP')!;
  const circle = contours.find((c) => c.kind === 'CIRCLE')!;

  const unionPreview = computeBooleanLoops(rect, circle, 'UNION');
  assert.equal(unionPreview.ok, true);
  const unionMetrics = computeBooleanPreviewMetrics(unionPreview.loops);
  assert.equal(unionMetrics.loopCount, 1);
  assert.ok(unionMetrics.segmentCount >= 5);
  assert.ok(Math.abs(unionMetrics.bounds.minX - 0) < 0.05);
  assert.ok(Math.abs(unionMetrics.bounds.maxX - 100) < 0.05);
  assert.ok(Math.abs(unionMetrics.bounds.minY - 0) < 0.05);
  assert.ok(Math.abs(unionMetrics.bounds.maxY - 60) < 0.05);
  assert.ok(Math.abs(unionMetrics.width - 100) < 0.05);
  assert.ok(Math.abs(unionMetrics.height - 60) < 0.05);
  assert.ok(Math.abs(unionMetrics.netArea - (4800 + 200 * Math.PI)) < 0.25);

  // 2. Concentric circles (outer R=30, inner R=10) SUBTRACT -> 2 loops (outer CCW + inner CW hole), netArea = π(900-100)
  const ringDoc = createEmptyDocument('preview-metrics-ring');
  const c1 = addPoint(ringDoc, 0, 0);
  const c2 = addPoint(ringDoc, 0, 0);
  addCircle(ringDoc, c1, 30);
  addCircle(ringDoc, c2, 10);
  const ringContours = detectClosedContours(ringDoc).sort((a, b) => b.area - a.area);
  assert.equal(ringContours.length, 2);
  const ringSub = computeBooleanLoops(ringContours[0], ringContours[1], 'SUBTRACT');
  assert.equal(ringSub.ok, true);
  const ringMetrics = computeBooleanPreviewMetrics(ringSub.loops);
  assert.equal(ringMetrics.loopCount, 2);
  assert.ok(Math.abs(ringMetrics.width - 60) < 0.05);
  assert.ok(Math.abs(ringMetrics.height - 60) < 0.05);
  assert.ok(
    Math.abs(ringMetrics.netArea - Math.PI * (900 - 100)) < 0.25,
    `Expected ring net area ${(Math.PI * 800).toFixed(2)}, got ${ringMetrics.netArea.toFixed(2)}`
  );
});

import { exportDocumentToSVG } from './svgExport';

test('Layered SVG vector export outputs standard SVG with distinct geometry, dimension, and constraint marker layers', () => {
  // 1. Parametric bracket (lines + circles + 12 dimensions + 7 geometric constraints)
  const bracket = buildParametricBracket();
  const solved = solveDocument(bracket);
  const res = exportDocumentToSVG(bracket, solved);

  assert.ok(res.svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(res.svg.includes('xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(res.svg.includes('xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"'));
  assert.ok(res.widthPx >= 520 && res.heightPx >= 380);

  // Verify explicit semantic SVG layers exist in clear order
  const bgIdx = res.svg.indexOf('id="layer-background"');
  const geoIdx = res.svg.indexOf('id="layer-geometry"');
  const vtxIdx = res.svg.indexOf('id="layer-vertices"');
  const dimIdx = res.svg.indexOf('id="layer-dimensions"');
  const conIdx = res.svg.indexOf('id="layer-constraints"');
  const titleIdx = res.svg.indexOf('id="layer-titleblock"');
  assert.ok(bgIdx > 0 && geoIdx > bgIdx && vtxIdx > geoIdx && dimIdx > vtxIdx && conIdx > dimIdx && titleIdx > conIdx);

  // Verify Inkscape/Illustrator layer metadata + actual entities/dimensions/constraints
  assert.ok(res.svg.includes('inkscape:groupmode="layer" inkscape:label="几何轮廓"'));
  assert.ok(res.svg.includes('inkscape:groupmode="layer" inkscape:label="几何尺寸标注"'));
  assert.ok(res.svg.includes('inkscape:groupmode="layer" inkscape:label="几何约束标记"'));
  assert.ok(res.svg.includes('id="entity-L1"'));
  assert.ok(res.svg.includes('id="entity-C1"'));
  assert.ok(res.svg.includes('data-value="120.0"'));
  assert.ok(res.svg.includes('data-value="Ø24.0"'));
  assert.ok(res.svg.includes('data-constraint-type="HORIZONTAL"'));
  assert.ok(res.svg.includes('data-constraint-type="VERTICAL"'));
  assert.ok(res.svg.includes('data-constraint-type="FIXED"'));

  const dimLayer = res.layers.find((l) => l.id === 'layer-dimensions');
  const conLayer = res.layers.find((l) => l.id === 'layer-constraints');
  assert.ok(dimLayer && dimLayer.count >= 10);
  assert.ok(conLayer && conLayer.count >= 7);

  // 2. Filleted rectangle exports ARC <path> with SVG A command, RADIUS dimension, and TANGENT constraint markers
  const { doc: rectDoc, entityIds } = addParametricRectangle(
    createEmptyDocument('支架 <A&B>'),
    0,
    0,
    100,
    60
  );
  const filletRes = applyFillet(rectDoc, entityIds[0], entityIds[1], 12);
  assert.equal(filletRes.ok, true);
  const filletSolved = solveDocument(filletRes.doc);
  const filletSvg = exportDocumentToSVG(filletRes.doc, filletSolved);

  assert.ok(filletSvg.svg.includes('支架 &lt;A&amp;B&gt;'), 'Must XML-escape document title');
  assert.ok(filletSvg.svg.includes('data-entity-type="ARC"'), 'Should export fillet ARC entity');
  assert.ok(/d="M [-\d.]+ [-\d.]+ A [-\d.]+ [-\d.]+ 0 [01] [01]/.test(filletSvg.svg), 'Should emit valid SVG elliptical arc path');
  assert.ok(filletSvg.svg.includes('data-value="R12.0"'), 'Should export fillet radius dimension');
  assert.ok(filletSvg.svg.includes('data-constraint-type="TANGENT"'), 'Should export tangent constraint markers');

  // 3. Layer visibility options cleanly omit disabled layers
  const minimal = exportDocumentToSVG(bracket, solved, {
    includeGrid: false,
    includeDimensions: false,
    includeConstraints: false,
    includeTitleBlock: false,
  });
  assert.equal(minimal.svg.includes('id="layer-dimensions"'), false);
  assert.equal(minimal.svg.includes('id="layer-constraints"'), false);
  assert.equal(minimal.svg.includes('id="layer-titleblock"'), false);
  assert.ok(minimal.svg.includes('id="layer-geometry"'));
});

import {
  buildProjectFilename,
  deleteSketchFromLibrary,
  loadSketchLibrary,
  parseProjectFile,
  renameSketchInLibrary,
  saveSketchAsCopyInLibrary,
  saveSketchToLibrary,
  serializeProjectFile,
  SKETCH_LIBRARY_STORAGE_KEY,
} from './storage';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

test('Multi-sketch local library supports save, update-in-place, save-as copy, rename, delete, and ignores corrupted entries', () => {
  const mem = createMemoryStorage();
  const sketchA = addParametricRectangle(createEmptyDocument('底座草图'), 0, 0, 100, 60).doc;
  const sketchB = buildParametricBracket();

  // 1. Save two separate sketches cleanly without overwriting each other
  const resA = saveSketchToLibrary(sketchA, { storage: mem, now: 1000 });
  assert.equal(resA.ok, true);
  assert.equal(resA.library.length, 1);
  assert.equal(resA.record.name, '底座草图');
  assert.equal(resA.record.entityCount, 4);

  const resB = saveSketchToLibrary(sketchB, { storage: mem, now: 2000 });
  assert.equal(resB.ok, true);
  assert.equal(resB.library.length, 2);
  // Sorted newest first
  assert.equal(resB.library[0].id, resB.record.id);

  // 2. Update sketchA in place preserves id & createdAt while bumping updatedAt
  const updatedA = addParametricRectangle(resA.record.doc, 120, 0, 160, 40).doc;
  const resA2 = saveSketchToLibrary(updatedA, {
    sketchId: resA.record.id,
    storage: mem,
    now: 3000,
  });
  assert.equal(resA2.record.id, resA.record.id);
  assert.equal(resA2.record.createdAt, 1000);
  assert.equal(resA2.record.updatedAt, 3000);
  assert.equal(resA2.record.entityCount, 8);
  assert.equal(resA2.library.length, 2);
  assert.equal(resA2.library[0].id, resA.record.id);

  // 3. Save As creates a brand-new record with distinct id
  const copyRes = saveSketchAsCopyInLibrary(resA2.record.doc, '底座草图 v2', mem, 4000);
  assert.equal(copyRes.ok, true);
  assert.notEqual(copyRes.record.id, resA.record.id);
  assert.equal(copyRes.record.name, '底座草图 v2');
  assert.equal(copyRes.library.length, 3);

  // 4. Rename updates both record.name and record.doc.name
  const renameRes = renameSketchInLibrary(resB.record.id, '定位支架终版', mem, 5000);
  assert.equal(renameRes.ok, true);
  assert.equal(renameRes.record?.name, '定位支架终版');
  assert.equal(renameRes.record?.doc.name, '定位支架终版');

  // 5. Delete removes only the target record
  const delRes = deleteSketchFromLibrary(copyRes.record.id, mem);
  assert.equal(delRes.ok, true);
  assert.equal(delRes.library.length, 2);
  assert.equal(loadSketchLibrary(mem).length, 2);

  // 6. Corrupted entries in library JSON are safely skipped while valid sketches survive
  const raw = JSON.parse(mem.getItem(SKETCH_LIBRARY_STORAGE_KEY)!);
  raw.sketches.push({ id: 'broken', name: 'bad', doc: { broken: true } });
  mem.setItem(SKETCH_LIBRARY_STORAGE_KEY, JSON.stringify(raw));
  const recovered = loadSketchLibrary(mem);
  assert.equal(recovered.length, 2);
});

test('Lossless .ecut.json project file round-trips all geometry and parametric constraints via importDrawingFile', () => {
  const bracket = buildParametricBracket();
  const filename = buildProjectFilename(bracket.name);
  assert.ok(filename.endsWith('.ecut.json'));
  assert.equal(buildProjectFilename('demo.ecut.json'), 'demo.ecut.json');

  const serialized = serializeProjectFile(bracket, '2026-11-27T01:40:00.000Z');
  const parsed = parseProjectFile(serialized);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.isEcutProject, true);
    assert.equal(parsed.doc.name, bracket.name);
    assert.equal(Object.keys(parsed.doc.points).length, Object.keys(bracket.points).length);
    assert.equal(Object.keys(parsed.doc.entities).length, Object.keys(bracket.entities).length);
    assert.equal(
      Object.keys(parsed.doc.constraints).length,
      Object.keys(bracket.constraints).length
    );
    // Solver confirms restored model remains fully constrained (DOF = 0)
    assert.equal(solveDocument(parsed.doc).dof, 0);
  }

  // Round-trip through unified importDrawingFile dispatcher
  const imported = importDrawingFile(filename, serialized);
  assert.equal(imported.ok, true);
  assert.ok(imported.doc);
  assert.equal(Object.keys(imported.doc!.constraints).length, Object.keys(bracket.constraints).length);
  assert.ok(imported.message.includes('无损恢复'));

  // Rejects invalid / non-CAD JSON cleanly
  const bad = importDrawingFile('broken.ecut.json', '{"hello":"world"}');
  assert.equal(bad.ok, false);
});

import { computeSegmentAngleGeometry } from './math';

test('ANGLE constraint measures physical segment-to-segment angle (150° obtuse corner, invariant to line direction) and drives cleanly across 90°', () => {
  // Continuous polyline forming a 150° obtuse corner at P2(100, 0):
  // L1: (0,0) -> (100,0)  [raw vector = (+100, 0)]
  // L2: (100,0) -> (100 + 50*cos(30°), 50*sin(30°))  [raw vector = (+43.3, +25)]
  // Raw directed angleBetweenDeg would wrongly return 30°; physical segment angle MUST be 150°!
  const a1 = { x: 0, y: 0 };
  const a2 = { x: 100, y: 0 };
  const b1 = { x: 100, y: 0 };
  const b2 = {
    x: 100 + 50 * Math.cos((30 * Math.PI) / 180),
    y: 50 * Math.sin((30 * Math.PI) / 180),
  };

  // 1. Endpoint-direction invariance for all 4 endpoint orderings
  const g1 = computeSegmentAngleGeometry(a1, a2, b1, b2);
  const g2 = computeSegmentAngleGeometry(a2, a1, b1, b2);
  const g3 = computeSegmentAngleGeometry(a1, a2, b2, b1);
  const g4 = computeSegmentAngleGeometry(a2, a1, b2, b1);
  assert.ok(Math.abs(g1.angleDeg - 150) < 1e-6, `Expected 150°, got ${g1.angleDeg}`);
  assert.ok(Math.abs(g2.angleDeg - 150) < 1e-6, `Expected 150° (L1 reversed), got ${g2.angleDeg}`);
  assert.ok(Math.abs(g3.angleDeg - 150) < 1e-6, `Expected 150° (L2 reversed), got ${g3.angleDeg}`);
  assert.ok(Math.abs(g4.angleDeg - 150) < 1e-6, `Expected 150° (both reversed), got ${g4.angleDeg}`);

  // 2. Acute 30° folded-back polyline corner must return 30° regardless of direction
  const b2Acute = {
    x: 100 - 50 * Math.cos((30 * Math.PI) / 180),
    y: 50 * Math.sin((30 * Math.PI) / 180),
  };
  const gAcute1 = computeSegmentAngleGeometry(a1, a2, b1, b2Acute);
  const gAcute2 = computeSegmentAngleGeometry(a1, a2, b2Acute, b1);
  assert.ok(Math.abs(gAcute1.angleDeg - 30) < 1e-6, `Expected 30°, got ${gAcute1.angleDeg}`);
  assert.ok(Math.abs(gAcute2.angleDeg - 30) < 1e-6, `Expected 30° (reversed), got ${gAcute2.angleDeg}`);

  // 3. Disjoint chamfered obtuse corner (~135°)
  const gChamfer = computeSegmentAngleGeometry(
    { x: 0, y: 0 },
    { x: 80, y: 0 },
    { x: 110, y: 10 },
    { x: 150, y: 50 }
  );
  assert.ok(Math.abs(gChamfer.angleDeg - 135) < 1e-6, `Expected 135°, got ${gChamfer.angleDeg}`);

  // 4. Full document + solver + smart recommendations + archive + SVG export round-trip
  const doc = createEmptyDocument('obtuse-angle-test');
  const p1 = addPoint(doc, a1.x, a1.y, true);
  const p2 = addPoint(doc, a2.x, a2.y, true);
  const p3 = addPoint(doc, b2.x, b2.y);
  const l1 = addLine(doc, p1, p2);
  const l2 = addLine(doc, p2, p3);
  addConstraintRecord(doc, 'FIXED', [], { points: [p1], fixedPos: a1 });
  addConstraintRecord(doc, 'FIXED', [], { points: [p2], fixedPos: a2 });
  addConstraintRecord(doc, 'DISTANCE', [l2.id], { value: 50 });

  // Smart recommendation should propose 150.0° (NOT 30.0°)
  const recs = computeSmartRecommendations(doc, [l1.id, l2.id]);
  assert.ok(recs, 'Expected smart recommendation result');
  const angleRec = recs!.recommendations.find((item) => item.type === 'ANGLE');
  assert.ok(angleRec, 'Expected ANGLE smart recommendation');
  assert.ok(
    Math.abs((angleRec!.candidate.value ?? 0) - 150) < 0.1,
    `Smart recommendation should propose 150°, got ${angleRec!.candidate.value}`
  );

  // Adding ANGLE = 150° must keep P3 right where it is (no flipping to 30°!)
  const addRes = tryAddConstraint(doc, {
    type: 'ANGLE',
    entities: [l1.id, l2.id],
    value: 150,
    angleOrient: g1.orient,
  });
  assert.equal(addRes.check.allowed, true);
  assert.ok(addRes.addedConstraint);
  const solvedP3 = addRes.doc.points[p3];
  assert.ok(
    Math.hypot(solvedP3.x - b2.x, solvedP3.y - b2.y) < 1e-3,
    `Adding 150° constraint should not flip L2: got (${solvedP3.x.toFixed(2)}, ${solvedP3.y.toFixed(2)})`
  );

  // Archive actual value and SVG export must both show 150.0° and render an arc <path>
  const archive = buildEngineeringArchiveReport(addRes.doc, solveDocument(addRes.doc));
  const angRow = archive.constraints.find((row) => row.type === 'ANGLE');
  assert.ok(angRow && angRow.actualValue.includes('150.0°'), `Expected 150.0°, got ${angRow?.actualValue}`);
  const svgRes = exportDocumentToSVG(addRes.doc, solveDocument(addRes.doc));
  assert.ok(svgRes.svg.includes('data-constraint-type="ANGLE"'));
  assert.ok(svgRes.svg.includes('150.0°'));
  assert.ok(svgRes.svg.includes('<path d="M '), 'SVG export should render angular dimension arc path');

  // 5. Editing the angle dimension from 150° -> 120° -> 60° drives the physical corner smoothly
  const edit120 = validateDimensionValueChange(addRes.doc, addRes.addedConstraint!.id, 120);
  assert.equal(edit120.ok, true, edit120.error);
  const after120 = computeSegmentAngleGeometry(
    edit120.solvedDoc!.points[p1],
    edit120.solvedDoc!.points[p2],
    edit120.solvedDoc!.points[p2],
    edit120.solvedDoc!.points[p3]
  );
  assert.ok(Math.abs(after120.angleDeg - 120) < 0.2, `Expected 120°, got ${after120.angleDeg}`);

  const edit60 = validateDimensionValueChange(edit120.solvedDoc!, addRes.addedConstraint!.id, 60);
  assert.equal(edit60.ok, true, edit60.error);
  const after60 = computeSegmentAngleGeometry(
    edit60.solvedDoc!.points[p1],
    edit60.solvedDoc!.points[p2],
    edit60.solvedDoc!.points[p2],
    edit60.solvedDoc!.points[p3]
  );
  assert.ok(Math.abs(after60.angleDeg - 60) < 0.2, `Expected 60°, got ${after60.angleDeg}`);
});

test('Over-constraint interception blocks HORIZONTAL+VERTICAL on a single line, self-COINCIDENT, and transitive zero-length collapses', () => {
  // 1. Direct contradiction: single line with HORIZONTAL -> adding VERTICAL must be intercepted (NOT collapse to a point!)
  const doc1 = createEmptyDocument('hv-contradiction');
  const p1 = addPoint(doc1, 0, 0);
  const p2 = addPoint(doc1, 80, 10);
  const l1 = addLine(doc1, p1, p2);

  const addH = tryAddConstraint(doc1, { type: 'HORIZONTAL', entities: [l1.id] });
  assert.equal(addH.check.allowed, true);
  const addV = tryAddConstraint(addH.doc, { type: 'VERTICAL', entities: [l1.id] });
  assert.equal(addV.check.allowed, false);
  assert.equal(addV.check.kind, 'CONTRADICTORY');
  assert.ok(addV.check.reason?.includes('不能同时施加「水平」与「竖直」'));
  // Line length must remain intact (not collapsed to 0)
  const lenAfterBlock = Math.hypot(
    addV.doc.points[p2].x - addV.doc.points[p1].x,
    addV.doc.points[p2].y - addV.doc.points[p1].y
  );
  assert.ok(lenAfterBlock > 70, `Expected line length preserved (>70), got ${lenAfterBlock}`);

  // Reverse order: VERTICAL -> HORIZONTAL must also be intercepted
  const docRev = createEmptyDocument('vh-contradiction');
  const rp1 = addPoint(docRev, 0, 0);
  const rp2 = addPoint(docRev, 10, 80);
  const rl1 = addLine(docRev, rp1, rp2);
  const addVFirst = tryAddConstraint(docRev, { type: 'VERTICAL', entities: [rl1.id] });
  assert.equal(addVFirst.check.allowed, true);
  const addHSecond = tryAddConstraint(addVFirst.doc, { type: 'HORIZONTAL', entities: [rl1.id] });
  assert.equal(addHSecond.check.allowed, false);
  assert.equal(addHSecond.check.kind, 'CONTRADICTORY');

  // 2. Direct self-collapse: COINCIDENT on the two endpoints of the same line
  const selfCoinc = tryAddConstraint(doc1, {
    type: 'COINCIDENT',
    entities: [],
    points: [p1, p2],
  });
  assert.equal(selfCoinc.check.allowed, false);
  assert.equal(selfCoinc.check.kind, 'CONTRADICTORY');

  // 3. Transitive zero-length collapse: L1 is HORIZONTAL, L2 is VERTICAL -> PARALLEL(L1, L2) is contradictory!
  const doc2 = createEmptyDocument('transitive-collapse');
  const a1 = addPoint(doc2, 0, 0);
  const a2 = addPoint(doc2, 60, 0);
  const b1 = addPoint(doc2, 100, 0);
  const b2 = addPoint(doc2, 100, 60);
  const la = addLine(doc2, a1, a2);
  const lb = addLine(doc2, b1, b2);
  addConstraintRecord(doc2, 'HORIZONTAL', [la.id]);
  addConstraintRecord(doc2, 'VERTICAL', [lb.id]);

  const addPar = tryAddConstraint(doc2, { type: 'PARALLEL', entities: [la.id, lb.id] });
  assert.equal(addPar.check.allowed, false);
  assert.equal(addPar.check.kind, 'CONTRADICTORY');

  // 4. Smart recommendations on a HORIZONTAL line must NOT suggest VERTICAL
  const singleLineRecs = computeSmartRecommendations(addH.doc, [l1.id]);
  assert.equal(
    singleLineRecs?.recommendations.some((r) => r.type === 'VERTICAL') ?? false,
    false,
    'Smart recommendations must not suggest VERTICAL on a HORIZONTAL line'
  );
});

import {
  analyzeAngleConstraintVisual,
  computeDefaultRotatePivot,
  findVisualMismatchAngleConstraints,
  rotateSketchEntities,
  switchAngleConstraintMode,
} from './operations';
import { ANGLE_FLIP_SHORTCUT } from './shortcuts';

test('Rotate tool rigidly rotates the fully-constrained L-bracket around its fixed datum and preserves parametric integrity', () => {
  const bracket = buildParametricBracket();
  assert.equal(solveDocument(bracket).dof, 0);

  // 1. Default pivot auto-targets the FIXED datum P1 (-60, -40)
  const pivot = computeDefaultRotatePivot(bracket, Object.keys(bracket.entities));
  assert.equal(pivot.pointId, 'P1');
  assert.ok(Math.abs(pivot.x - -60) < 1e-4 && Math.abs(pivot.y - -40) < 1e-4);

  // 2. Arbitrary angle (+30° CCW around P1):
  //    - P1 remains pinned at (-60, -40)
  //    - P2 rotates from (60, -40) to (-60 + 120*cos30°, -40 + 120*sin30°)
  //    - All 6 absolute H/V constraints auto-convert to 5 relative PARALLEL/PERPENDICULAR constraints
  //    - Solver converges cleanly with DOF = 1 (exact rigid rotation DOF around P1)
  const rot30 = rotateSketchEntities(bracket, { pivot, angleDeg: 30 });
  assert.equal(rot30.ok, true, rot30.error);
  assert.equal(rot30.rotatedEntityCount, 9);
  assert.equal(rot30.hvConvertedFrom, 6);
  assert.equal(rot30.relativeAddedCount, 5);
  assert.equal(rot30.hvSwappedCount, 0);

  const solved30 = solveDocument(rot30.doc);
  assert.equal(solved30.converged, true);
  assert.ok(solved30.maxResidual < 1e-4, `Expected residual < 1e-4, got ${solved30.maxResidual}`);
  assert.equal(solved30.dof, 1, 'After converting 6 H/V -> 5 relative constraints, bracket should have 1 rotational DOF');

  // Verify exact rigid coordinates of P1 (pinned) and P2 (bottom-right corner)
  assert.ok(Math.hypot(rot30.doc.points['P1'].x - -60, rot30.doc.points['P1'].y - -40) < 1e-4);
  const expectedP2X = -60 + 120 * Math.cos((30 * Math.PI) / 180);
  const expectedP2Y = -40 + 120 * Math.sin((30 * Math.PI) / 180);
  assert.ok(
    Math.hypot(rot30.doc.points['P2'].x - expectedP2X, rot30.doc.points['P2'].y - expectedP2Y) < 1e-3,
    `Expected P2=(${expectedP2X.toFixed(2)}, ${expectedP2Y.toFixed(2)}), got (${rot30.doc.points['P2'].x.toFixed(2)}, ${rot30.doc.points['P2'].y.toFixed(2)})`
  );
  // Bottom edge length remains exactly 120mm
  const lenBottom = Math.hypot(
    rot30.doc.points['P2'].x - rot30.doc.points['P1'].x,
    rot30.doc.points['P2'].y - rot30.doc.points['P1'].y
  );
  assert.ok(Math.abs(lenBottom - 120) < 1e-3);

  // Rotating a second time (+15° more -> 45° total) preserves all 5 relative constraints with zero loss
  const rot45 = rotateSketchEntities(rot30.doc, { pivot, angleDeg: 15 });
  assert.equal(rot45.ok, true);
  assert.equal(rot45.hvConvertedFrom, 0);
  assert.equal(solveDocument(rot45.doc).dof, 1);
  const expectedP2X45 = -60 + 120 * Math.cos((45 * Math.PI) / 180);
  const expectedP2Y45 = -40 + 120 * Math.sin((45 * Math.PI) / 180);
  assert.ok(
    Math.hypot(rot45.doc.points['P2'].x - expectedP2X45, rot45.doc.points['P2'].y - expectedP2Y45) < 1e-3
  );

  // 3. Orthogonal rotation (+90°): H <-> V swap cleanly, preserving DOF = 0 (fully constrained!)
  const rot90 = rotateSketchEntities(bracket, { pivot, angleDeg: 90 });
  assert.equal(rot90.ok, true);
  assert.equal(rot90.hvSwappedCount, 6);
  assert.equal(rot90.hvConvertedFrom, 0);
  const solved90 = solveDocument(rot90.doc);
  assert.equal(solved90.dof, 0, '+90° rotation must keep bracket fully constrained (DOF = 0)');
  assert.ok(Math.hypot(rot90.doc.points['P2'].x - -60, rot90.doc.points['P2'].y - 80) < 1e-3);

  // 4. 180° rotation: H/V stay intact, DOF = 0
  const rot180 = rotateSketchEntities(bracket, { pivot, angleDeg: 180 });
  assert.equal(rot180.ok, true);
  assert.equal(rot180.hvSwappedCount, 0);
  assert.equal(rot180.hvConvertedFrom, 0);
  assert.equal(solveDocument(rot180.doc).dof, 0);
  assert.ok(Math.hypot(rot180.doc.points['P2'].x - -180, rot180.doc.points['P2'].y - -40) < 1e-3);

  // 5. Partial selection: rotating only 1 selected line leaves other entities untouched
  const freeDoc = createEmptyDocument('partial-rotate');
  const a1 = addPoint(freeDoc, 0, 0);
  const a2 = addPoint(freeDoc, 50, 0);
  const b1 = addPoint(freeDoc, 0, 100);
  const b2 = addPoint(freeDoc, 50, 100);
  const la = addLine(freeDoc, a1, a2);
  addLine(freeDoc, b1, b2);
  const partRes = rotateSketchEntities(freeDoc, {
    entityIds: [la.id],
    pivot: { x: 0, y: 0 },
    angleDeg: 90,
  });
  assert.equal(partRes.ok, true);
  assert.equal(partRes.rotatedEntityCount, 1);
  assert.ok(Math.hypot(partRes.doc.points[a2].x - 0, partRes.doc.points[a2].y - 50) < 1e-5);
  assert.ok(Math.hypot(partRes.doc.points[b2].x - 50, partRes.doc.points[b2].y - 100) < 1e-5);
});

test('ANGLE supplementary & reflex mode switching, visual mismatch detection, reflex driving/SVG export, and shortcut disjointness', () => {
  // 0. Shortcut 'I' must be strictly disjoint from all tool & constraint shortcuts
  const allExistingKeys = new Set<string>([
    ...Object.values(TOOL_SHORTCUTS),
    ...Object.values(CONSTRAINT_SHORTCUTS).filter((s): s is string => Boolean(s)),
  ]);
  assert.equal(ANGLE_FLIP_SHORTCUT, 'I');
  assert.equal(allExistingKeys.has(ANGLE_FLIP_SHORTCUT), false, 'ANGLE_FLIP_SHORTCUT must not collide with any tool or constraint key');

  // 1. Reflex arc geometry computation on a 150° obtuse corner -> 210° major arc
  const a1 = { x: 0, y: 0 };
  const a2 = { x: 100, y: 0 };
  const b1 = { x: 100, y: 0 };
  const b2 = {
    x: 100 + 50 * Math.cos((30 * Math.PI) / 180),
    y: 50 * Math.sin((30 * Math.PI) / 180),
  };
  const gInterior = computeSegmentAngleGeometry(a1, a2, b1, b2);
  const gReflex = computeSegmentAngleGeometry(a1, a2, b1, b2, gInterior.orient, true);
  assert.ok(Math.abs(gInterior.angleDeg - 150) < 1e-5);
  assert.equal(gInterior.isReflex, false);
  assert.ok(Math.abs(gReflex.angleDeg - 210) < 1e-5, `Expected reflex 210°, got ${gReflex.angleDeg}`);
  assert.equal(gReflex.isReflex, true);
  assert.ok(Math.abs(gReflex.delta) > Math.PI, 'Reflex arc sweep |delta| must exceed PI');

  // 2. Build a 150° corner document with fixed L1 & fixed length L2
  const doc = createEmptyDocument('angle-mode-switch');
  const p1 = addPoint(doc, a1.x, a1.y, true);
  const p2 = addPoint(doc, a2.x, a2.y, true);
  const p3 = addPoint(doc, b2.x, b2.y);
  const l1 = addLine(doc, p1, p2);
  const l2 = addLine(doc, p2, p3);
  addConstraintRecord(doc, 'FIXED', [], { points: [p1], fixedPos: a1 });
  addConstraintRecord(doc, 'FIXED', [], { points: [p2], fixedPos: a2 });
  addConstraintRecord(doc, 'DISTANCE', [l2.id], { value: 50 });

  const addRes = tryAddConstraint(doc, {
    type: 'ANGLE',
    entities: [l1.id, l2.id],
    value: 150,
    angleOrient: gInterior.orient,
  });
  assert.equal(addRes.check.allowed, true);
  const cid = addRes.addedConstraint!.id;

  // Initially in INTERIOR mode -> no visual mismatch
  const infoInit = analyzeAngleConstraintVisual(addRes.doc, cid)!;
  assert.equal(infoInit.mode, 'INTERIOR');
  assert.equal(infoInit.visualMismatch, false);
  assert.ok(Math.abs(infoInit.naturalInteriorDeg - 150) < 0.1);
  assert.ok(Math.abs(infoInit.supplementaryDeg - 30) < 0.1);
  assert.ok(Math.abs(infoInit.reflexDeg - 210) < 0.1);
  assert.equal(findVisualMismatchAngleConstraints(addRes.doc).length, 0);

  // 3. Switch to SUPPLEMENTARY -> 30.0° without moving P3, and visual mismatch detector flags it!
  const toSupp = switchAngleConstraintMode(addRes.doc, cid, 'SUPPLEMENTARY');
  assert.equal(toSupp.ok, true, toSupp.error);
  assert.equal(toSupp.nextMode, 'SUPPLEMENTARY');
  assert.ok(Math.abs((toSupp.nextValue ?? 0) - 30) < 0.1);
  assert.ok(
    Math.hypot(toSupp.doc.points[p3].x - b2.x, toSupp.doc.points[p3].y - b2.y) < 1e-4,
    'Switching to supplementary angle must NOT move sketch geometry'
  );
  const infoSupp = analyzeAngleConstraintVisual(toSupp.doc, cid)!;
  assert.equal(infoSupp.mode, 'SUPPLEMENTARY');
  assert.equal(infoSupp.visualMismatch, true, '30° annotation on a 150° physical corner must trigger visualMismatch');
  const mismatches = findVisualMismatchAngleConstraints(toSupp.doc);
  assert.equal(mismatches.length, 1);
  assert.equal(mismatches[0].constraintId, cid);

  // 4. One-click invert (SUPPLEMENTARY toggle or INTERIOR) restores 150.0° and clears mismatch
  const backInterior = switchAngleConstraintMode(toSupp.doc, cid, 'SUPPLEMENTARY');
  assert.equal(backInterior.ok, true);
  assert.equal(backInterior.nextMode, 'INTERIOR');
  assert.ok(Math.abs((backInterior.nextValue ?? 0) - 150) < 0.1);
  assert.equal(findVisualMismatchAngleConstraints(backInterior.doc).length, 0);

  // 5. Switch to REFLEX -> 210.0° major arc without moving geometry (works directly from both INTERIOR and SUPPLEMENTARY!)
  const toReflexFromSupp = switchAngleConstraintMode(toSupp.doc, cid, 'REFLEX');
  assert.equal(toReflexFromSupp.ok, true, toReflexFromSupp.error);
  assert.equal(toReflexFromSupp.nextMode, 'REFLEX');
  assert.ok(Math.abs((toReflexFromSupp.nextValue ?? 0) - 210) < 0.1);

  const toReflex = switchAngleConstraintMode(backInterior.doc, cid, 'REFLEX');
  assert.equal(toReflex.ok, true, toReflex.error);
  assert.equal(toReflex.nextMode, 'REFLEX');
  assert.ok(Math.abs((toReflex.nextValue ?? 0) - 210) < 0.1);
  assert.equal(toReflex.doc.constraints[cid].angleReflex, true);
  assert.ok(Math.hypot(toReflex.doc.points[p3].x - b2.x, toReflex.doc.points[p3].y - b2.y) < 1e-4);
  assert.equal(analyzeAngleConstraintVisual(toReflex.doc, cid)?.mode, 'REFLEX');
  assert.equal(analyzeAngleConstraintVisual(toReflex.doc, cid)?.visualMismatch, false);

  // SVG export of 210° reflex angle uses large-arc-flag = 1 and archive shows 210.0°
  const solvedReflex = solveDocument(toReflex.doc);
  assert.equal(solvedReflex.converged, true);
  assert.ok(solvedReflex.maxResidual < 1e-4);
  const svgReflex = exportDocumentToSVG(toReflex.doc, solvedReflex);
  assert.ok(svgReflex.svg.includes('data-value="210.0°"'), 'SVG should label 210.0° reflex angle');
  assert.ok(
    /A [-\d.]+ [-\d.]+ 0 1 [01]/.test(svgReflex.svg),
    'SVG reflex arc path must set large-arc-flag = 1'
  );
  const archiveReflex = buildEngineeringArchiveReport(toReflex.doc, solvedReflex);
  const reflexRow = archiveReflex.constraints.find((r) => r.type === 'ANGLE');
  assert.ok(reflexRow?.actualValue.includes('210.0°'), `Expected archive actualValue 210.0°, got ${reflexRow?.actualValue}`);

  // 6. Driving a reflex angle value (210° -> 240°) smoothly adjusts physical interior corner to 120°
  const edit240 = validateDimensionValueChange(toReflex.doc, cid, 240);
  assert.equal(edit240.ok, true, edit240.error);
  assert.equal(edit240.solvedDoc!.constraints[cid].angleReflex, true);
  const after240 = computeSegmentAngleGeometry(
    edit240.solvedDoc!.points[p1],
    edit240.solvedDoc!.points[p2],
    edit240.solvedDoc!.points[p2],
    edit240.solvedDoc!.points[p3]
  );
  assert.ok(Math.abs(after240.angleDeg - 120) < 0.2, `Expected interior 120° for 240° reflex, got ${after240.angleDeg}`);

  // Editing an interior 150° directly to 220° automatically activates reflex mode
  const edit220 = validateDimensionValueChange(backInterior.doc, cid, 220);
  assert.equal(edit220.ok, true, edit220.error);
  assert.equal(edit220.solvedDoc!.constraints[cid].angleReflex, true);

  // 7. Legacy unoriented ANGLE constraint storing 30° on a 150° corner is detected as visualMismatch
  const legacyDoc = createEmptyDocument('legacy-angle-mismatch');
  const lp1 = addPoint(legacyDoc, a1.x, a1.y, true);
  const lp2 = addPoint(legacyDoc, a2.x, a2.y, true);
  const lp3 = addPoint(legacyDoc, b2.x, b2.y);
  const ll1 = addLine(legacyDoc, lp1, lp2);
  const ll2 = addLine(legacyDoc, lp2, lp3);
  const legacyC = addConstraintRecord(legacyDoc, 'ANGLE', [ll1.id, ll2.id], { value: 30 });
  const legacyInfo = analyzeAngleConstraintVisual(legacyDoc, legacyC.id)!;
  assert.equal(legacyInfo.visualMismatch, true, 'Legacy 30° on 150° physical corner must be detected as visualMismatch');
  assert.ok(Math.abs(legacyInfo.naturalInteriorDeg - 150) < 0.1);
});

test('Parametric Mirror reflects LINE/CIRCLE/ARC across construction axis, fuses axis vertices, and propagates live parametric updates', () => {
  // 1. Point reflection accuracy across vertical, horizontal, and 45° diagonal lines
  const rV = reflectPointAcrossLine({ x: 30, y: 20 }, { x: 0, y: -50 }, { x: 0, y: 50 });
  assert.ok(Math.hypot(rV.x - -30, rV.y - 20) < 1e-6);
  const rH = reflectPointAcrossLine({ x: 30, y: 20 }, { x: -50, y: 10 }, { x: 50, y: 10 });
  assert.ok(Math.hypot(rH.x - 30, rH.y - 0) < 1e-6);
  const rDiag = reflectPointAcrossLine({ x: 40, y: 10 }, { x: 0, y: 0 }, { x: 100, y: 100 });
  assert.ok(Math.hypot(rDiag.x - 10, rDiag.y - 40) < 1e-6);

  // 2. Build a fully-constrained half-profile on the right of vertical axis x = 0:
  //    - Axis line A (x=0, y∈[-60, 80]), initially solid to verify auto-conversion to construction
  //    - Bottom half edge L_bot: P0(0,0) -> P1(40,0) (P0 lies ON the symmetry axis!)
  //    - Right vertical edge L_right: P1(40,0) -> P2(40,50)
  //    - Top sloped edge L_top: P2(40,50) -> P3(0,30) (P3 lies ON the symmetry axis!)
  //    - Mounting hole circle C1 at (20, 20), R=8
  //    - Decorative fillet-style arc ARC1 centered at (25, 35) from (30, 35) to (25, 40), R=5, ccw=true
  const doc = createEmptyDocument('mirror-parametric-test');
  const ax1 = addPoint(doc, 0, -60, true);
  const ax2 = addPoint(doc, 0, 80, true);
  const axisLine = addLine(doc, ax1, ax2);
  addConstraintRecord(doc, 'FIXED', [], { points: [ax1], fixedPos: { x: 0, y: -60 } });
  addConstraintRecord(doc, 'FIXED', [], { points: [ax2], fixedPos: { x: 0, y: 80 } });

  // Verify construction toggle helper
  const toggledOn = toggleEntitiesConstruction(doc, [axisLine.id]);
  assert.equal(toggledOn.ok, true);
  assert.equal(toggledOn.construction, true);
  assert.equal(toggledOn.doc.entities[axisLine.id].construction, true);
  const toggledOff = toggleEntitiesConstruction(toggledOn.doc, [axisLine.id]);
  assert.equal(toggledOff.construction, false);
  assert.equal(Boolean(toggledOff.doc.entities[axisLine.id].construction), false);

  const p0 = addPoint(doc, 0, 0, true);
  const p1 = addPoint(doc, 40, 0);
  const p2 = addPoint(doc, 40, 50);
  const p3 = addPoint(doc, 0, 30, true);
  const lBot = addLine(doc, p0, p1);
  const lRight = addLine(doc, p1, p2);
  const lTop = addLine(doc, p2, p3);

  addConstraintRecord(doc, 'FIXED', [], { points: [p0], fixedPos: { x: 0, y: 0 } });
  addConstraintRecord(doc, 'FIXED', [], { points: [p3], fixedPos: { x: 0, y: 30 } });
  addConstraintRecord(doc, 'HORIZONTAL', [lBot.id]);
  const widthDim = addConstraintRecord(doc, 'DISTANCE', [lBot.id], { value: 40 });
  addConstraintRecord(doc, 'VERTICAL', [lRight.id]);
  addConstraintRecord(doc, 'DISTANCE', [lRight.id], { value: 50 });

  const pc = addPoint(doc, 20, 20, true);
  const hole = addCircle(doc, pc, 8);
  addConstraintRecord(doc, 'FIXED', [], { points: [pc], fixedPos: { x: 20, y: 20 } });
  const diaDim = addConstraintRecord(doc, 'DIAMETER', [hole.id], { value: 16 });

  const ac = addPoint(doc, 25, 35, true);
  const ap1 = addPoint(doc, 30, 35, true);
  const ap2 = addPoint(doc, 25, 40, true);
  const arc = addArc(doc, ac, ap1, ap2, 5, true);
  addConstraintRecord(doc, 'FIXED', [], { points: [ac], fixedPos: { x: 25, y: 35 } });
  addConstraintRecord(doc, 'FIXED', [], { points: [ap1], fixedPos: { x: 30, y: 35 } });
  addConstraintRecord(doc, 'FIXED', [], { points: [ap2], fixedPos: { x: 25, y: 40 } });

  const beforeSolve = solveDocument(doc);
  assert.equal(beforeSolve.dof, 0, 'Source half-profile + axis must start fully constrained (DOF = 0)');

  // 3. Execute parametric Mirror across axisLine
  const mirrorRes = mirrorSketchEntities(doc, {
    entityIds: [lBot.id, lRight.id, lTop.id, hole.id, arc.id],
    axisLineId: axisLine.id,
    createSymmetryConstraints: true,
  });
  assert.equal(mirrorRes.ok, true, mirrorRes.error);
  assert.equal(mirrorRes.mirroredEntityIds.length, 5, 'Should mirror all 5 entities');
  assert.equal(mirrorRes.fusedAxisPointCount, 2, 'P0 and P3 lie on x=0 and must be fused without duplication');
  assert.equal(mirrorRes.doc.entities[axisLine.id].construction, true, 'Axis must be auto-marked as construction line');
  assert.equal(mirrorRes.equalConstraintIds.length, 1, 'Mirrored circle should receive 1 EQUAL constraint');
  assert.equal(mirrorRes.symmetryConstraintIds.length, 6, '6 non-axis source points (P1, P2, pc, ac, ap1, ap2) -> 6 SYMMETRIC constraints');

  const solvedMirrored = solveDocument(mirrorRes.doc);
  assert.equal(solvedMirrored.converged, true);
  assert.ok(solvedMirrored.maxResidual < 1e-4, `Expected residual < 1e-4, got ${solvedMirrored.maxResidual}`);
  assert.equal(solvedMirrored.dof, 0, 'Parametric mirror of a DOF=0 profile must preserve DOF = 0');

  // Verify exact mirrored coordinates & arc winding reversal
  const [mBotId, mRightId, mTopId, mHoleId, mArcId] = mirrorRes.mirroredEntityIds;
  const mBot = mirrorRes.doc.entities[mBotId] as LineEntity;
  const mRight = mirrorRes.doc.entities[mRightId] as LineEntity;
  const mTop = mirrorRes.doc.entities[mTopId] as LineEntity;
  const mHole = mirrorRes.doc.entities[mHoleId] as CircleEntity;
  const mArc = mirrorRes.doc.entities[mArcId] as ArcEntity;

  assert.equal(mBot.p1, p0, 'Mirrored bottom edge must share fused vertex P0 on axis');
  assert.equal(mTop.p2, p3, 'Mirrored top edge must share fused vertex P3 on axis');
  assert.equal(mBot.p2, mRight.p1, 'Mirrored lines must preserve shared corner topology');
  assert.ok(Math.hypot(mirrorRes.doc.points[mBot.p2].x - -40, mirrorRes.doc.points[mBot.p2].y - 0) < 1e-4);
  assert.ok(Math.hypot(mirrorRes.doc.points[mRight.p2].x - -40, mirrorRes.doc.points[mRight.p2].y - 50) < 1e-4);
  assert.ok(Math.hypot(mirrorRes.doc.points[mHole.center].x - -20, mirrorRes.doc.points[mHole.center].y - 20) < 1e-4);
  assert.ok(Math.abs(mHole.radius - 8) < 1e-4);
  assert.equal(mArc.ccw, false, 'Reflection must flip arc winding order (ccw: true -> false)');
  assert.ok(Math.hypot(mirrorRes.doc.points[mArc.p1].x - -30, mirrorRes.doc.points[mArc.p1].y - 35) < 1e-4);

  // 4. Parametric live propagation: edit half-width 40 -> 65 and hole diameter 16 -> 26
  const editedWidth = validateDimensionValueChange(mirrorRes.doc, widthDim.id, 65);
  assert.equal(editedWidth.ok, true, editedWidth.error);
  const wDoc = editedWidth.solvedDoc!;
  assert.ok(Math.abs(wDoc.points[p1].x - 65) < 1e-3);
  assert.ok(
    Math.abs(wDoc.points[mBot.p2].x - -65) < 1e-3,
    `Mirrored corner must parametrically track width change to x=-65, got ${wDoc.points[mBot.p2].x}`
  );
  assert.ok(
    Math.abs(wDoc.points[mRight.p2].x - -65) < 1e-3,
    `Mirrored upper corner must parametrically track width change to x=-65, got ${wDoc.points[mRight.p2].x}`
  );

  const editedDia = validateDimensionValueChange(wDoc, diaDim.id, 26);
  assert.equal(editedDia.ok, true, editedDia.error);
  const dDoc = editedDia.solvedDoc!;
  assert.ok(
    Math.abs((dDoc.entities[mHoleId] as CircleEntity).radius - 13) < 1e-3,
    'Mirrored circle radius must parametrically track diameter edit to R=13'
  );

  // 5. SYMMETRIC constraint markers & SVG export
  const markers = computeConstraintMarkers(dDoc);
  const symMarkers = markers.filter((m) => m.type === 'SYMMETRIC');
  assert.equal(symMarkers.length, 12, '6 SYMMETRIC constraints should emit 12 paired markers');
  const svgOut = exportDocumentToSVG(dDoc, solveDocument(dDoc));
  assert.ok(svgOut.svg.includes('layer-construction'), 'SVG export must include construction layer for symmetry axis');
  assert.ok(svgOut.svg.includes('data-constraint-type="SYMMETRIC"'), 'SVG export must render SYMMETRIC glyphs');

  // 6. Live soft-pull dragging on an unconstrained mirrored line drags its symmetric twin across the axis
  const dragDoc = createEmptyDocument('mirror-drag');
  const da1 = addPoint(dragDoc, 0, -50, true);
  const da2 = addPoint(dragDoc, 0, 50, true);
  const dAxis = addLine(dragDoc, da1, da2);
  addConstraintRecord(dragDoc, 'FIXED', [], { points: [da1], fixedPos: { x: 0, y: -50 } });
  addConstraintRecord(dragDoc, 'FIXED', [], { points: [da2], fixedPos: { x: 0, y: 50 } });
  const dp1 = addPoint(dragDoc, 20, 10);
  const dp2 = addPoint(dragDoc, 40, 30);
  const dLine = addLine(dragDoc, dp1, dp2);
  const dMirror = mirrorSketchEntities(dragDoc, {
    entityIds: [dLine.id],
    axisLineId: dAxis.id,
    createSymmetryConstraints: true,
  });
  assert.equal(dMirror.ok, true);
  const mLine = dMirror.doc.entities[dMirror.mirroredEntityIds[0]] as LineEntity;
  const dragged = solveDocument(dMirror.doc, {
    maxIterations: 35,
    softPulls: [{ pointId: dp2, x: 55, y: 45, weight: 0.1 }],
  });
  assert.ok(
    Math.abs(dragged.points[dp2].x + dragged.points[mLine.p2].x) < 1e-3 &&
      Math.abs(dragged.points[dp2].y - dragged.points[mLine.p2].y) < 1e-3,
    'Dragging source vertex must keep mirrored twin exactly symmetric across x=0'
  );

  // 7. Quick construction axis creation helper & manual SYMMETRIC shortcut Y
  const quickRes = createQuickMirrorAxis(dragDoc, 'VERTICAL', [dLine.id]);
  assert.equal(quickRes.doc.entities[quickRes.axisLineId].construction, true);
  assert.equal(
    resolveKeyboardShortcut('y', dMirror.doc, [dAxis.id], [dp1, mLine.p1]).kind,
    'CONSTRAINT'
  );
});

test('Marquee box selection supports dual-mode WINDOW (containment) and CROSSING (intersection) for LINE, CIRCLE, and ARC', () => {
  const doc = createEmptyDocument('marquee-test');

  // Horizontal line L1: (0, 0) -> (100, 0)
  const p1 = addPoint(doc, 0, 0);
  const p2 = addPoint(doc, 100, 0);
  const l1 = addLine(doc, p1, p2);

  // Small vertical line L2: (20, 10) -> (20, 40)
  const p3 = addPoint(doc, 20, 10);
  const p4 = addPoint(doc, 20, 40);
  const l2 = addLine(doc, p3, p4);

  // Small circle C1 at (50, 25), R=10 -> bounds [40, 60] x [15, 35]
  const c1 = addCircle(doc, addPoint(doc, 50, 25), 10);

  // Large circle C2 at (200, 200), R=80 -> hollow center around (200, 200)
  const c2 = addCircle(doc, addPoint(doc, 200, 200), 80);

  // Quarter ARC A1 centered at (0, 100), R=20, from (20, 100) to (0, 120), ccw=true -> bounds [0, 20] x [100, 120]
  const ac = addPoint(doc, 0, 100);
  const ap1 = addPoint(doc, 20, 100);
  const ap2 = addPoint(doc, 0, 120);
  const a1 = addArc(doc, ac, ap1, ap2, 20, true);

  // 1. Left-to-Right (WINDOW): box [10, 65] x [5, 45] fully encloses L2 and C1, but NOT L1 (endpoints at x=0,100)
  const win1 = computeEntitiesInMarquee(doc, { x: 10, y: 45 }, { x: 65, y: 5 });
  assert.equal(win1.mode, 'WINDOW');
  assert.deepEqual(win1.entityIds.sort(), [c1.id, l2.id].sort());

  // 2. Right-to-Left (CROSSING): box [65, 10] x [-5, 25] crosses L1 (middle of segment!), L2, and C1
  const cross1 = computeEntitiesInMarquee(doc, { x: 65, y: 25 }, { x: 10, y: -5 });
  assert.equal(cross1.mode, 'CROSSING');
  assert.deepEqual(cross1.entityIds.sort(), [c1.id, l1.id, l2.id].sort());

  // 3. CROSSING box strictly inside the hollow interior of large circle C2 must NOT select C2!
  const hollowBox = computeEntitiesInMarquee(doc, { x: 210, y: 210 }, { x: 190, y: 190 });
  assert.equal(hollowBox.mode, 'CROSSING');
  assert.deepEqual(hollowBox.entityIds, []);

  // 4. CROSSING box touching C2's circumference DOES select C2
  const touchC2 = computeEntitiesInMarquee(doc, { x: 290, y: 210 }, { x: 270, y: 190 });
  assert.equal(touchC2.mode, 'CROSSING');
  assert.deepEqual(touchC2.entityIds, [c2.id]);

  // 5. ARC exact WINDOW containment vs CROSSING intersection
  const arcWinTight = computeEntitiesInMarquee(doc, { x: -1, y: 121 }, { x: 21, y: 99 });
  assert.equal(arcWinTight.mode, 'WINDOW');
  assert.deepEqual(arcWinTight.entityIds, [a1.id]);

  // Box intersecting only the middle curve of A1 (around 45°: (14.14, 114.14)), containing neither endpoint
  const arcCrossMid = computeEntitiesInMarquee(doc, { x: 18, y: 118 }, { x: 10, y: 110 });
  assert.equal(arcCrossMid.mode, 'CROSSING');
  assert.deepEqual(arcCrossMid.entityIds, [a1.id]);

  // Box near center (0, 100) that does NOT touch the swept arc at R=20
  const arcMiss = computeEntitiesInMarquee(doc, { x: 8, y: 108 }, { x: -5, y: 95 });
  assert.equal(arcMiss.mode, 'CROSSING');
  assert.deepEqual(arcMiss.entityIds, []);

  // 6. excludeEntityIds (used by Mirror mode to keep symmetry axis out of source selection)
  const excluded = computeEntitiesInMarquee(
    doc,
    { x: 65, y: 25 },
    { x: 10, y: -5 },
    { excludeEntityIds: [l1.id] }
  );
  assert.deepEqual(excluded.entityIds.sort(), [c1.id, l2.id].sort());

  // 7. Additive Shift merge deduplicates cleanly
  assert.deepEqual(mergeBoxSelection([l1.id, l2.id], [l2.id, c1.id], true), [l1.id, l2.id, c1.id]);
  assert.deepEqual(mergeBoxSelection([l1.id, l2.id], [c1.id], false), [c1.id]);
});

test('Entity Grouping binds entities into a logical unit for selection, rigid dragging, expand-to-edit, deletion pruning, and persistence', () => {
  const doc = createEmptyDocument('group-kernel-test');
  const p1 = addPoint(doc, 0, 0);
  const p2 = addPoint(doc, 40, 0);
  const p3 = addPoint(doc, 40, 30);
  const l1 = addLine(doc, p1, p2);
  const l2 = addLine(doc, p2, p3);
  const pc = addPoint(doc, 20, 15);
  const c1 = addCircle(doc, pc, 8);
  const q1 = addPoint(doc, 100, 0);
  const q2 = addPoint(doc, 130, 0);
  const lOut = addLine(doc, q1, q2);

  // 1. Validation: cannot create a group from fewer than 2 entities
  assert.equal(canCreateGroupFromSelection(doc, [l1.id]), false);
  assert.equal(createEntityGroup(doc, [l1.id]).ok, false);
  assert.equal(canCreateGroupFromSelection(doc, [l1.id, l2.id, c1.id]), true);

  // 2. Create group G1 from [L1, L2, C1]
  const created = createEntityGroup(doc, [l1.id, l2.id, c1.id]);
  assert.equal(created.ok, true, created.error);
  const g1 = created.group!;
  assert.equal(g1.id, 'G1');
  assert.equal(g1.name, '编组 1');
  assert.deepEqual(g1.entityIds, [l1.id, l2.id, c1.id]);
  assert.equal(canCreateGroupFromSelection(created.doc, [l1.id, l2.id, c1.id]), false, 'Identical single-group selection should not allow duplicate grouping');
  assert.equal(findGroupForEntity(created.doc, c1.id)?.id, 'G1');
  assert.equal(findGroupForEntity(created.doc, lOut.id), null);

  // 3. Unit selection: clicking or box-selecting ANY member outside edit mode selects the entire group
  const unitClick = toggleEntityWithGroupAwareness(created.doc, [], l1.id, false, null);
  assert.deepEqual(unitClick, [l1.id, l2.id, c1.id]);
  const unitShiftOff = toggleEntityWithGroupAwareness(created.doc, unitClick, c1.id, true, null);
  assert.deepEqual(unitShiftOff, [], 'Shift-clicking any member of an already-selected group deselects the whole group');
  const boxExpanded = expandSelectionByGroups(created.doc, [l2.id, lOut.id], null);
  assert.deepEqual(boxExpanded.sort(), [c1.id, l1.id, l2.id, lOut.id].sort());

  // 4. Expand-to-edit mode: inside editingGroupId='G1', members select individually without pulling in siblings!
  const editClick = toggleEntityWithGroupAwareness(created.doc, [], c1.id, false, g1.id);
  assert.deepEqual(editClick, [c1.id]);
  const editBox = expandSelectionByGroups(created.doc, [l1.id], g1.id);
  assert.deepEqual(editBox, [l1.id]);

  // 5. Rigid unit movement: dragging all unique points of G1 by (+25, -10) shifts L1, L2, C1 in exact lockstep while lOut stays fixed
  const dragPids = collectDragPointIdsForEntities(created.doc, g1.entityIds);
  assert.deepEqual(dragPids.sort(), [p1, p2, p3, pc].sort());
  const moved = solveDocument(created.doc, {
    maxIterations: 25,
    softPulls: dragPids.map((pid) => ({
      pointId: pid,
      x: created.doc.points[pid].x + 25,
      y: created.doc.points[pid].y - 10,
      weight: 0.08,
    })),
  });
  assert.ok(Math.hypot(moved.points[p1].x - 25, moved.points[p1].y - -10) < 1e-3);
  assert.ok(Math.hypot(moved.points[p2].x - 65, moved.points[p2].y - -10) < 1e-3);
  assert.ok(Math.hypot(moved.points[p3].x - 65, moved.points[p3].y - 20) < 1e-3);
  assert.ok(Math.hypot(moved.points[pc].x - 45, moved.points[pc].y - 5) < 1e-3);
  assert.ok(Math.hypot(moved.points[q1].x - 100, moved.points[q1].y - 0) < 1e-5, 'Ungrouped entity outside G1 must not move');

  // 6. Group bounds cover line endpoints AND circle radius cleanly
  const bounds = computeGroupBounds(created.doc, g1.id)!;
  assert.equal(bounds.minX, 0);
  assert.equal(bounds.maxX, 40);
  assert.equal(bounds.minY, 0);
  assert.equal(bounds.maxY, 30);

  // 7. Rename group & persistence round-trip (.ecut.json + autosave)
  const renamed = renameEntityGroup(created.doc, g1.id, '定位孔组件');
  assert.equal(renamed.ok, true);
  assert.equal(renamed.doc.groups?.G1.name, '定位孔组件');
  const serialized = serializeProjectFile(renamed.doc);
  const parsed = parseProjectFile(serialized);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.doc.groups?.G1.name, '定位孔组件');
    assert.deepEqual(parsed.doc.groups?.G1.entityIds, [l1.id, l2.id, c1.id]);
  }

  // 8. Deleting one member shrinks the group; deleting a second (< 2 remaining) auto-dissolves the group
  const afterDel1 = deleteEntitiesFromDoc(renamed.doc, [c1.id]);
  assert.deepEqual(afterDel1.groups?.G1.entityIds, [l1.id, l2.id]);
  const afterDel2 = deleteEntitiesFromDoc(afterDel1, [l2.id]);
  assert.equal(afterDel2.groups, undefined, 'Group with < 2 remaining members must auto-dissolve');

  // 9. Ungroup dissolves group while keeping all entities intact
  const ungrouped = ungroupByEntityIds(renamed.doc, [l1.id]);
  assert.equal(ungrouped.ok, true);
  assert.equal(ungrouped.doc.groups, undefined);
  assert.equal(Object.keys(ungrouped.doc.entities).length, 4, 'Ungroup must preserve all 4 entities');
});

import {
  createRectangularArray,
  suggestArraySpacing,
  updateRectangularArraySpacing,
  validateRectangularArrayParams,
} from './arrayOps';

test('Rectangular Matrix Array clones LINE/CIRCLE/ARC with rank-safe OFFSET+EQUAL constraints, live parametric sync, spacing updates, and persistence', () => {
  // 1. Build a rank-clean fully-constrained source profile combining a LINE, an ARC sharing endpoint p2, and a CIRCLE
  const doc = createEmptyDocument('matrix-array-test');
  const p1 = addPoint(doc, 0, 0, true);
  const p2 = addPoint(doc, 20, 0);
  const l1 = addLine(doc, p1, p2);
  addConstraintRecord(doc, 'FIXED', [], { points: [p1], fixedPos: { x: 0, y: 0 } });
  addConstraintRecord(doc, 'HORIZONTAL', [l1.id]);

  // Arc sharing p2=(20,0) as p2, centered at (12,6), p1 at (22,6), R=10 (|p2-ac|=hypot(8,-6)=10, transverse to y=0)
  const ac = addPoint(doc, 12, 6, true);
  const ap1 = addPoint(doc, 22, 6, true);
  const arc = addArc(doc, ac, ap1, p2, 10, false);
  addConstraintRecord(doc, 'FIXED', [], { points: [ac], fixedPos: { x: 12, y: 6 } });
  addConstraintRecord(doc, 'FIXED', [], { points: [ap1], fixedPos: { x: 22, y: 6 } });

  // Mounting hole circle at (10, 10), R = 5 (D = 10)
  const cc = addPoint(doc, 10, 10, true);
  const hole = addCircle(doc, cc, 5);
  addConstraintRecord(doc, 'FIXED', [], { points: [cc], fixedPos: { x: 10, y: 10 } });
  const diaDim = addConstraintRecord(doc, 'DIAMETER', [hole.id], { value: 10 });

  const beforeSolve = solveDocument(doc);
  assert.equal(beforeSolve.status, 'FULLY_CONSTRAINED');
  assert.equal(beforeSolve.dof, 0, 'Source profile must start with DOF = 0');

  // 2. Suggested spacing and validation guardrails
  const suggested = suggestArraySpacing(doc, [l1.id, arc.id, hole.id]);
  assert.ok(suggested.colSpacing >= 35, `Expected sensible X spacing >= 35, got ${suggested.colSpacing}`);
  assert.ok(suggested.rowSpacing >= 25, `Expected sensible Y spacing >= 25, got ${suggested.rowSpacing}`);

  assert.equal(
    validateRectangularArrayParams(doc, {
      entityIds: [l1.id],
      rows: 1,
      cols: 1,
      colSpacing: 30,
      rowSpacing: 30,
    }).ok,
    false,
    '1x1 array must be rejected'
  );
  assert.equal(
    validateRectangularArrayParams(doc, {
      entityIds: [l1.id],
      rows: 9,
      cols: 2,
      colSpacing: 30,
      rowSpacing: 30,
    }).ok,
    false,
    'Dimension > MAX_ARRAY_DIM must be rejected'
  );

  // 3. Execute 2x3 Rectangular Matrix Array (X=50, Y=40) with parametric OFFSET + EQUAL constraints
  const arr = createRectangularArray(doc, {
    entityIds: [l1.id, arc.id, hole.id],
    rows: 2,
    cols: 3,
    colSpacing: 50,
    rowSpacing: 40,
    createConstraints: true,
  });
  assert.equal(arr.ok, true, arr.error);
  assert.equal(arr.totalInstanceCount, 6);
  assert.equal(arr.sourceEntityIds.length, 3);
  assert.equal(arr.clonedEntityIds.length, 15, '5 cloned cells × 3 entities = 15 cloned entities');
  assert.equal(arr.equalConstraintIds.length, 5, '5 cloned circles -> 5 EQUAL constraints');
  assert.equal(arr.offsetConstraintIds.length, 25, '5 cells × 5 unique points -> 25 OFFSET constraints');

  // Verify Array Combination metadata in groups
  assert.ok(arr.group, 'Array combination EntityGroup must be created');
  assert.equal(arr.group!.entityIds.length, 18, '3 source + 15 cloned = 18 group members');
  assert.equal(arr.group!.arrayMeta?.kind, 'RECTANGULAR');
  assert.equal(arr.group!.arrayMeta?.rows, 2);
  assert.equal(arr.group!.arrayMeta?.cols, 3);
  assert.equal(arr.group!.arrayMeta?.colSpacing, 50);
  assert.equal(arr.group!.arrayMeta?.rowSpacing, 40);

  // 4. Exact Jacobian rank safety: 0 redundant rows and preserved DOF = 0 (NOT OVER_CONSTRAINED!)
  const afterSolve = solveDocument(arr.doc);
  assert.equal(afterSolve.converged, true, 'Arrayed sketch must converge cleanly');
  assert.ok(afterSolve.maxResidual < 1e-4, `Expected near-zero residual, got ${afterSolve.maxResidual}`);
  assert.equal(
    afterSolve.status,
    'FULLY_CONSTRAINED',
    `Expected FULLY_CONSTRAINED (0 redundant rows), got ${afterSolve.status}`
  );
  assert.equal(afterSolve.dof, beforeSolve.dof, 'Parametric array must preserve exact DOF');

  // 5. Verify exact coordinates of cloned cell (row=1, col=2) => dx=+100, dy=+40
  const clonedCircles = arr.clonedEntityIds
    .map((id) => arr.doc.entities[id])
    .filter((e): e is CircleEntity => Boolean(e && e.type === 'CIRCLE'));
  assert.equal(clonedCircles.length, 5);
  const farCircle = clonedCircles.find((c) => {
    const pt = arr.doc.points[c.center];
    return Math.hypot(pt.x - 110, pt.y - 50) < 1e-3;
  });
  assert.ok(farCircle, 'Expected cloned circle at (10+100, 10+40) = (110, 50)');

  // 6. Parametric propagation: editing source circle diameter 10 -> 14 updates ALL 5 cloned circles!
  const resized = validateDimensionValueChange(arr.doc, diaDim.id, 14);
  assert.equal(resized.ok, true, resized.error);
  for (const cid of arr.clonedEntityIds) {
    const ent = resized.solvedDoc!.entities[cid];
    if (ent.type === 'CIRCLE') {
      assert.ok(
        Math.abs(ent.radius - 7) < 1e-3,
        `Cloned circle ${cid} must resize to R=7, got ${ent.radius}`
      );
    }
  }

  // 7. Live spacing update via updateRectangularArraySpacing: X 50->70, Y 40->-30
  const respaced = updateRectangularArraySpacing(resized.solvedDoc!, arr.group!.id, 70, -30);
  assert.equal(respaced.ok, true, respaced.error);
  assert.equal(respaced.group!.arrayMeta?.colSpacing, 70);
  assert.equal(respaced.group!.arrayMeta?.rowSpacing, -30);
  const farPtAfter = respaced.doc.points[farCircle!.center];
  assert.ok(
    Math.hypot(farPtAfter.x - 150, farPtAfter.y - -20) < 1e-2,
    `Expected cell (1,2) circle center at (150, -20), got (${farPtAfter.x}, ${farPtAfter.y})`
  );
  const respacedSolve = solveDocument(respaced.doc);
  assert.equal(respacedSolve.status, 'FULLY_CONSTRAINED');

  // 8. Under-constrained drag propagation: dragging an unconstrained source circle moves all cloned cells in lockstep
  const dragDoc = createEmptyDocument('array-drag-test');
  const dCenter = addPoint(dragDoc, 0, 0);
  const dCircle = addCircle(dragDoc, dCenter, 8);
  const dragArr = createRectangularArray(dragDoc, {
    entityIds: [dCircle.id],
    rows: 2,
    cols: 2,
    colSpacing: 30,
    rowSpacing: 25,
    createConstraints: true,
  });
  assert.equal(dragArr.ok, true);
  assert.equal(solveDocument(dragArr.doc).dof, solveDocument(dragDoc).dof, 'DOF must stay 3');
  const dragged = solveDocument(dragArr.doc, {
    maxIterations: 30,
    softPulls: [{ pointId: dCenter, x: 15, y: -10, weight: 0.1 }],
  });
  const c11 = dragArr.clonedEntityIds
    .map((id) => dragArr.doc.entities[id] as CircleEntity)
    .find((c) => Math.hypot(dragArr.doc.points[c.center].x - 30, dragArr.doc.points[c.center].y - 25) < 1e-3)!;
  assert.ok(
    Math.hypot(dragged.points[c11.center].x - 45, dragged.points[c11.center].y - 15) < 1e-2,
    'Dragging source circle by (+15, -10) must move cell (1,1) to (45, 15)'
  );

  // 9. Lossless .ecut.json round-trip preserves OFFSET constraints and arrayMeta
  const serialized = serializeProjectFile(respaced.doc);
  const parsed = parseProjectFile(serialized);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    const grp = parsed.doc.groups?.[arr.group!.id];
    assert.ok(grp?.arrayMeta, 'arrayMeta must survive .ecut.json serialization round-trip');
    assert.equal(grp!.arrayMeta!.colSpacing, 70);
    assert.equal(grp!.arrayMeta!.rowSpacing, -30);
    const offsetConstraints = Object.values(parsed.doc.constraints).filter((c) => c.type === 'OFFSET');
    assert.equal(offsetConstraints.length, 25);
    assert.ok(offsetConstraints.every((c) => c.offsetVec && c.arrayCell));
  }

  // 10. Deleting a cloned entity prunes arrayMeta cleanly; ungrouping preserves all entities & OFFSET constraints
  const afterDel = deleteEntitiesFromDoc(respaced.doc, [farCircle!.id]);
  assert.equal(afterDel.groups?.[arr.group!.id]?.entityIds.includes(farCircle!.id), false);
  const ungroupedArr = ungroupByEntityIds(respaced.doc, [l1.id]);
  assert.equal(ungroupedArr.ok, true);
  assert.equal(ungroupedArr.doc.groups, undefined);
  assert.equal(Object.keys(ungroupedArr.doc.entities).length, 18);
  assert.equal(
    Object.values(ungroupedArr.doc.constraints).filter((c) => c.type === 'OFFSET').length,
    25,
    'Dissolving array combination must keep OFFSET constraints intact'
  );
});

import {
  AUX_LAYER_ID,
  CENTER_LAYER_ID,
  DEFAULT_LAYER_ID,
  assignEntitiesToLayer,
  createLayer,
  deleteLayer,
  getActiveLayerId,
  getDocumentLayers,
  getDocumentLayersMap,
  getEntityLayer,
  getHiddenAndLockedEntityCounts,
  getLayerEntityCounts,
  isConstraintVisibleByLayers,
  isEntityLocked,
  isEntityVisible,
  isPointLocked,
  isPointVisible,
  setActiveLayer,
  toggleLayerLock,
  toggleLayerVisibility,
  updateLayer,
} from './layers';

test('Layer system: default layers, custom CRUD, entity assignment, visibility/lock semantics, marquee/SVG filtering, and lossless persistence', () => {
  // 1. Default engineering layers (0 轮廓线, CENTER 中心线, AUX 辅助线) & hydration for legacy/DXF docs
  const bracket = buildParametricBracket();
  const initLayers = getDocumentLayers(bracket);
  assert.equal(initLayers.length, 3);
  assert.deepEqual(
    initLayers.map((l) => l.id),
    [DEFAULT_LAYER_ID, CENTER_LAYER_ID, AUX_LAYER_ID]
  );
  assert.equal(getActiveLayerId(bracket), DEFAULT_LAYER_ID);

  // Legacy doc without `layers` field + an imported DXF layer name 'CUT_PROFILE'
  const legacyDoc = createEmptyDocument('legacy-dxf');
  delete legacyDoc.layers;
  delete legacyDoc.activeLayerId;
  const lp1 = addPoint(legacyDoc, 0, 0);
  const lp2 = addPoint(legacyDoc, 50, 0);
  const dxfLine = addLine(legacyDoc, lp1, lp2, 'CUT_PROFILE');
  const hydratedMap = getDocumentLayersMap(legacyDoc);
  assert.ok(hydratedMap[DEFAULT_LAYER_ID]);
  assert.ok(hydratedMap['CUT_PROFILE'], 'External DXF layer name should be auto-hydrated');
  assert.equal(getEntityLayer(legacyDoc, dxfLine.id).id, 'CUT_PROFILE');

  // 2. Create custom layer + reject empty & duplicate names
  assert.equal(createLayer(bracket, { name: '   ' }).ok, false, 'Empty layer name must be rejected');
  assert.equal(createLayer(bracket, { name: '中心线' }).ok, false, 'Duplicate layer name must be rejected');

  const created = createLayer(bracket, {
    name: '工艺基准',
    color: '#059669',
    lineStyle: 'DASHED',
  });
  assert.equal(created.ok, true, created.error);
  assert.ok(created.layer);
  const customId = created.layer!.id;
  assert.equal(created.layer!.name, '工艺基准');
  assert.equal(created.layer!.color, '#059669');
  assert.equal(created.layer!.lineStyle, 'DASHED');
  assert.equal(getDocumentLayers(created.doc).length, 4);

  // Update layer (rename + restyle + reject duplicate rename)
  assert.equal(updateLayer(created.doc, customId, { name: '轮廓线' }).ok, false);
  const updated = updateLayer(created.doc, customId, {
    name: '加工基准线',
    color: '#0284C7',
    lineStyle: 'DOTTED',
  });
  assert.equal(updated.ok, true, updated.error);
  assert.equal(updated.layer!.name, '加工基准线');
  assert.equal(updated.layer!.color, '#0284C7');
  assert.equal(updated.layer!.lineStyle, 'DOTTED');

  // Set active layer
  const activated = setActiveLayer(updated.doc, CENTER_LAYER_ID);
  assert.equal(activated.ok, true);
  assert.equal(getActiveLayerId(activated.doc), CENTER_LAYER_ID);

  // 3. Assign entities to CENTER and custom layer & check counts
  const assignedCenter = assignEntitiesToLayer(activated.doc, ['C1', 'C2'], CENTER_LAYER_ID);
  assert.equal(assignedCenter.ok, true, assignedCenter.error);
  assert.deepEqual(assignedCenter.movedIds, ['C1', 'C2']);
  assert.equal(assignedCenter.doc.entities['C1'].layer, CENTER_LAYER_ID);
  assert.equal(assignedCenter.doc.entities['C2'].layer, CENTER_LAYER_ID);

  const assignedCustom = assignEntitiesToLayer(assignedCenter.doc, ['L1'], customId);
  assert.equal(assignedCustom.ok, true);
  const counts = getLayerEntityCounts(assignedCustom.doc);
  assert.equal(counts[CENTER_LAYER_ID], 2);
  assert.equal(counts[customId], 1);
  assert.equal(counts[DEFAULT_LAYER_ID], Object.keys(bracket.entities).length - 3);

  // 4. Visibility toggle: hides entities, hidden-only points, hidden constraints, marquee selection, and SVG export
  const hiddenCenter = toggleLayerVisibility(assignedCustom.doc, CENTER_LAYER_ID);
  assert.equal(hiddenCenter.ok, true);
  assert.equal(isEntityVisible(hiddenCenter.doc, 'C1'), false);
  assert.equal(isEntityVisible(hiddenCenter.doc, 'C2'), false);
  assert.equal(isEntityVisible(hiddenCenter.doc, 'L1'), true);
  // Circle centers PC1 / PC2 belong only to hidden circles -> hidden!
  const c1CenterId = (hiddenCenter.doc.entities['C1'] as CircleEntity).center;
  assert.equal(isPointVisible(hiddenCenter.doc, c1CenterId), false);
  // L1 endpoints remain visible
  const l1Entity = hiddenCenter.doc.entities['L1'] as LineEntity;
  assert.equal(isPointVisible(hiddenCenter.doc, l1Entity.p1), true);
  // Diameter constraint on C1 AND point-to-point locating distance referencing C1's hidden center are both hidden;
  // distance constraint on L1 remains visible
  const c1DiaConstraint = Object.values(hiddenCenter.doc.constraints).find(
    (c) => c.type === 'DIAMETER' && c.entities.includes('C1')
  )!;
  const c1CenterDistConstraint = Object.values(hiddenCenter.doc.constraints).find(
    (c) => c.type === 'DISTANCE' && (c.points ?? []).includes(c1CenterId)
  )!;
  const l1DistConstraint = Object.values(hiddenCenter.doc.constraints).find(
    (c) => c.type === 'DISTANCE' && c.entities.includes('L1')
  )!;
  assert.equal(isConstraintVisibleByLayers(hiddenCenter.doc, c1DiaConstraint), false);
  assert.equal(
    isConstraintVisibleByLayers(hiddenCenter.doc, c1CenterDistConstraint),
    false,
    'Point-to-point dimension referencing a hidden circle center must also hide'
  );
  assert.equal(isConstraintVisibleByLayers(hiddenCenter.doc, l1DistConstraint), true);
  assert.deepEqual(getHiddenAndLockedEntityCounts(hiddenCenter.doc), {
    hiddenCount: 2,
    lockedCount: 0,
  });

  // Solver preserves full parametric topology (DOF stays 0 even when layers are hidden!)
  const solvedWhileHidden = solveDocument(hiddenCenter.doc);
  assert.equal(solvedWhileHidden.dof, 0);

  // Marquee selection across entire sketch excludes hidden C1/C2
  const marqueeHidden = computeEntitiesInMarquee(
    hiddenCenter.doc,
    { x: 500, y: 500 },
    { x: -500, y: -500 }
  );
  assert.equal(marqueeHidden.entityIds.includes('C1'), false);
  assert.equal(marqueeHidden.entityIds.includes('C2'), false);
  assert.equal(marqueeHidden.entityIds.includes('L1'), true);

  // SVG export omits hidden C1/C2 while styling visible custom layer L1 with its color & dasharray
  const svgWhileHidden = exportDocumentToSVG(hiddenCenter.doc, solvedWhileHidden);
  assert.equal(svgWhileHidden.svg.includes('id="entity-C1"'), false, 'Hidden layer entity must not appear in SVG');
  assert.equal(svgWhileHidden.svg.includes('id="entity-C2"'), false);
  assert.ok(svgWhileHidden.svg.includes('id="entity-L1"'));
  assert.ok(svgWhileHidden.svg.includes(`data-cad-layer="${customId}"`));
  assert.ok(svgWhileHidden.svg.includes('stroke="#0284C7"'));
  assert.ok(svgWhileHidden.svg.includes('stroke-dasharray="2 3.5"'));

  // Show CENTER again -> SVG now includes C1 with red centerline styling
  const shownCenter = toggleLayerVisibility(hiddenCenter.doc, CENTER_LAYER_ID);
  const svgShown = exportDocumentToSVG(shownCenter.doc, solveDocument(shownCenter.doc));
  assert.ok(svgShown.svg.includes('id="entity-C1"'));
  assert.ok(svgShown.svg.includes(`data-cad-layer="${CENTER_LAYER_ID}"`));
  assert.ok(svgShown.svg.includes('stroke="#DC2626"'));
  assert.ok(svgShown.svg.includes('stroke-dasharray="14 4 3 4"'));

  // 5. Lock semantics: visible, protected from marquee (excludeLocked), reassignment, point drag, and layer deletion
  const lockedCenter = toggleLayerLock(shownCenter.doc, CENTER_LAYER_ID);
  assert.equal(lockedCenter.ok, true);
  assert.equal(isEntityVisible(lockedCenter.doc, 'C1'), true);
  assert.equal(isEntityLocked(lockedCenter.doc, 'C1'), true);
  assert.equal(isPointLocked(lockedCenter.doc, c1CenterId), true);
  assert.equal(isPointLocked(lockedCenter.doc, l1Entity.p1), false);
  assert.deepEqual(getHiddenAndLockedEntityCounts(lockedCenter.doc), {
    hiddenCount: 0,
    lockedCount: 2,
  });

  // Marquee with excludeLocked=true skips locked C1/C2; without excludeLocked includes them
  const marqueeNoLocked = computeEntitiesInMarquee(
    lockedCenter.doc,
    { x: 500, y: 500 },
    { x: -500, y: -500 },
    { excludeLocked: true }
  );
  assert.equal(marqueeNoLocked.entityIds.includes('C1'), false);
  assert.equal(marqueeNoLocked.entityIds.includes('L1'), true);

  // Reassigning locked entities is blocked; mixed selection skips locked and moves unlocked
  const blockedAssign = assignEntitiesToLayer(lockedCenter.doc, ['C1'], DEFAULT_LAYER_ID);
  assert.equal(blockedAssign.ok, false);
  const blockedIntoLocked = assignEntitiesToLayer(lockedCenter.doc, ['L1'], CENTER_LAYER_ID);
  assert.equal(blockedIntoLocked.ok, false);
  const mixedAssign = assignEntitiesToLayer(lockedCenter.doc, ['C1', 'L1'], AUX_LAYER_ID);
  assert.equal(mixedAssign.ok, true);
  assert.deepEqual(mixedAssign.movedIds, ['L1']);
  assert.deepEqual(mixedAssign.skippedLockedIds, ['C1']);

  // Deleting default layer '0' or a locked layer is blocked
  assert.equal(deleteLayer(mixedAssign.doc, DEFAULT_LAYER_ID).ok, false);
  assert.equal(deleteLayer(mixedAssign.doc, CENTER_LAYER_ID).ok, false);

  // Deleting an unlocked custom layer migrates its members back to '0' and resets activeLayerId if needed
  const assignBackCustom = assignEntitiesToLayer(mixedAssign.doc, ['L1'], customId).doc;
  const setCustomActive = setActiveLayer(assignBackCustom, customId).doc;
  const deletedCustom = deleteLayer(setCustomActive, customId);
  assert.equal(deletedCustom.ok, true, deletedCustom.error);
  assert.equal(deletedCustom.reassignedCount, 1);
  assert.equal(deletedCustom.doc.entities['L1'].layer, DEFAULT_LAYER_ID);
  assert.equal(getActiveLayerId(deletedCustom.doc), DEFAULT_LAYER_ID);

  // 6. Lossless .ecut.json round-trip preserves custom layers, visibility/lock flags, activeLayerId, and entity.layer
  const withCustomForSave = createLayer(lockedCenter.doc, {
    name: '焊接标注层',
    color: '#D97706',
    lineStyle: 'DASHED',
  }).doc;
  const serialized = serializeProjectFile(withCustomForSave);
  const parsed = parseProjectFile(serialized);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.doc.activeLayerId, CENTER_LAYER_ID);
    assert.equal(parsed.doc.layers?.[CENTER_LAYER_ID]?.locked, true);
    assert.equal(parsed.doc.entities['C1'].layer, CENTER_LAYER_ID);
    const savedCustom = Object.values(parsed.doc.layers ?? {}).find((l) => l.name === '焊接标注层');
    assert.ok(savedCustom, 'Custom layer must survive .ecut.json round-trip');
    assert.equal(savedCustom!.color, '#D97706');
    assert.equal(savedCustom!.lineStyle, 'DASHED');
  }
});

import type { ToolMode } from './types';
import {
  LEFT_RAIL_TOOL_GUIDES,
  TOOL_GUIDE_GROUPS,
  getAdjacentToolGuideId,
  getToolGuideById,
} from './toolGuideData';

test('Left ToolRail guide dataset covers every ToolMode and bottom edit action with exact shortcuts and wrap-around navigation', () => {
  // 1. All 16 interactive ToolModes + 3 bottom edit controls = 19 total entries
  assert.equal(LEFT_RAIL_TOOL_GUIDES.length, 19);
  const allToolModes = Object.keys(TOOL_SHORTCUTS) as ToolMode[];
  for (const mode of allToolModes) {
    const entry = getToolGuideById(mode);
    assert.ok(entry, `Missing guide entry for ToolMode ${mode}`);
    assert.equal(entry!.toolMode, mode);
    assert.equal(entry!.shortcut, TOOL_SHORTCUTS[mode]);
    assert.ok(entry!.overview.length >= 20, `Overview too short for ${mode}`);
    assert.ok(entry!.steps.length >= 2, `Expected at least 2 steps for ${mode}`);
    assert.ok(entry!.constraintNotes.length >= 1, `Expected constraint notes for ${mode}`);
    assert.ok(entry!.tips.length >= 1, `Expected tips for ${mode}`);
    assert.ok(entry!.relatedShortcuts.length >= 1, `Expected related shortcuts for ${mode}`);
  }

  for (const editId of ['UNDO', 'REDO', 'DELETE'] as const) {
    const entry = getToolGuideById(editId);
    assert.ok(entry, `Missing bottom edit guide entry ${editId}`);
    assert.equal(entry!.toolMode, null);
    assert.equal(entry!.group, 'edit');
    assert.ok(entry!.steps.length >= 2);
  }

  // 2. Every group has at least 2 items
  for (const group of TOOL_GUIDE_GROUPS) {
    const groupItems = LEFT_RAIL_TOOL_GUIDES.filter((item) => item.group === group.key);
    assert.ok(groupItems.length >= 2, `Group ${group.key} should contain multiple items`);
  }

  // 3. Adjacent navigation wraps cleanly at both ends
  const firstId = LEFT_RAIL_TOOL_GUIDES[0].id;
  const lastId = LEFT_RAIL_TOOL_GUIDES[LEFT_RAIL_TOOL_GUIDES.length - 1].id;
  assert.equal(getAdjacentToolGuideId(firstId, 'prev'), lastId);
  assert.equal(getAdjacentToolGuideId(lastId, 'next'), firstId);
  assert.equal(getAdjacentToolGuideId('ROTATE', 'next'), 'MIRROR');
  assert.equal(getAdjacentToolGuideId('MIRROR', 'prev'), 'ROTATE');
});

import { describePendingAction, shouldPromptUnsavedChanges } from './unsavedGuard';
import { PRESET_BLUEPRINTS } from './importer';

test('Unsaved changes guard protects new drafts, restored untitled drafts, and modified sketches while skipping empty/clean switches', () => {
  const emptyDoc = createEmptyDocument('新建零件草图');
  const draftDoc = createEmptyDocument('新建零件草图');
  const dp1 = addPoint(draftDoc, 0, 0);
  const dp2 = addPoint(draftDoc, 60, 0);
  addLine(draftDoc, dp1, dp2);
  const presetTarget = PRESET_BLUEPRINTS[0];

  // 1. Clean blank new sketch -> no prompt
  assert.equal(
    shouldPromptUnsavedChanges(
      { doc: emptyDoc, isDirty: false, activeSketchId: null, activePresetId: null },
      { kind: 'PRESET', preset: presetTarget }
    ),
    false
  );

  // 2. New sketch after drawing a line -> MUST prompt!
  assert.equal(
    shouldPromptUnsavedChanges(
      { doc: draftDoc, isDirty: true, activeSketchId: null, activePresetId: null },
      { kind: 'PRESET', preset: presetTarget }
    ),
    true
  );

  // 3. Restored untitled draft after browser refresh (isDirty=false, no activeSketchId/preset, has geometry) -> MUST still prompt!
  assert.equal(
    shouldPromptUnsavedChanges(
      { doc: draftDoc, isDirty: false, activeSketchId: null, activePresetId: null },
      { kind: 'NEW_SKETCH' }
    ),
    true
  );

  // 4. Untitled draft where user drew then deleted everything -> nothing to lose -> no prompt
  assert.equal(
    shouldPromptUnsavedChanges(
      { doc: emptyDoc, isDirty: true, activeSketchId: null, activePresetId: null },
      { kind: 'PRESET', preset: presetTarget }
    ),
    false
  );

  // 5. Clean preset -> no prompt; modified preset -> prompts
  const bracket = buildParametricBracket();
  assert.equal(
    shouldPromptUnsavedChanges(
      { doc: bracket, isDirty: false, activeSketchId: null, activePresetId: 'bracket' },
      { kind: 'NEW_SKETCH' }
    ),
    false
  );
  assert.equal(
    shouldPromptUnsavedChanges(
      { doc: bracket, isDirty: true, activeSketchId: null, activePresetId: 'bracket' },
      { kind: 'NEW_SKETCH' }
    ),
    true
  );

  // 6. Clean saved sketch -> no prompt; modified saved sketch -> prompts
  assert.equal(
    shouldPromptUnsavedChanges(
      { doc: draftDoc, isDirty: false, activeSketchId: 'sketch_1', activePresetId: null },
      { kind: 'PRESET', preset: presetTarget }
    ),
    false
  );
  assert.equal(
    shouldPromptUnsavedChanges(
      { doc: draftDoc, isDirty: true, activeSketchId: 'sketch_1', activePresetId: null },
      { kind: 'PRESET', preset: presetTarget }
    ),
    true
  );

  // 7. Action copy descriptors match each action kind
  assert.equal(describePendingAction({ kind: 'NEW_SKETCH' }).saveButtonLabel, '保存并新建');
  assert.equal(
    describePendingAction({ kind: 'PRESET', preset: presetTarget }).saveButtonLabel,
    '保存并切换'
  );
  assert.ok(
    describePendingAction({ kind: 'PRESET', preset: presetTarget }).targetSummary.includes(
      presetTarget.name
    )
  );
});

test('Toast auto-dismiss policy computes deterministic durations per severity, action links, and hover pause/resume', () => {
  const infoMs = getToastAutoDismissMs({ kind: 'info', detailLength: 24 });
  const successMs = getToastAutoDismissMs({ kind: 'success', detailLength: 24 });
  const conflictMs = getToastAutoDismissMs({ kind: 'conflict', detailLength: 24 });
  const actionMs = getToastAutoDismissMs({
    kind: 'success',
    hasInteractiveActions: true,
    detailLength: 40,
  });
  const longDetailMs = getToastAutoDismissMs({ kind: 'info', detailLength: 120 });

  assert.ok(infoMs >= 2500 && infoMs <= 4000, `Expected concise info duration, got ${infoMs}`);
  assert.ok(successMs >= infoMs, 'Success toast should stay at least as long as info');
  assert.ok(conflictMs > successMs, 'Conflict alert should give more reading time than success');
  assert.ok(actionMs > conflictMs, 'Toast with interactive buttons should stay longer');
  assert.ok(longDetailMs > infoMs, 'Long detail text should extend reading time');
  assert.ok(TOAST_FADE_DURATION_MS >= 200 && TOAST_FADE_DURATION_MS <= 500);

  // Hover pause / resume math
  assert.equal(computeRemainingToastMs(3400, 1900), 1500);
  // Early hover caps post-leave lingering so toast dismisses crisply after reading
  assert.equal(computeRemainingToastMs(3400, 100), TOAST_RESUME_MAX_MS);
  // Nearly expired toast still receives minimum grace time after mouse leaves
  assert.equal(computeRemainingToastMs(3400, 3200), TOAST_RESUME_MIN_MS);
  assert.equal(computeRemainingToastMs(3400, 5000), TOAST_RESUME_MIN_MS);
  // Negative elapsed clocks are clamped safely
  assert.equal(computeRemainingToastMs(3400, -50), TOAST_RESUME_MAX_MS);
});

test('Drag mode cleanly separates rigid rectangle move (zero size change) from single-edge normal-axis resize', () => {
  const { doc: rectDoc, entityIds } = addParametricRectangle(
    createEmptyDocument('rect-drag'),
    0,
    0,
    100,
    60
  );
  const [lBottom, lRight, lTop, lLeft] = entityIds;

  // Helper to measure rectangle width, height, and bounding box
  const measureRect = (d: typeof rectDoc) => {
    const xs = Object.values(d.points).map((p) => p.x);
    const ys = Object.values(d.points).map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    return { minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY };
  };

  // 1. Multi-selected rectangle edge press preserves all 4 edges in RIGID_MOVE mode
  const multiPlan = resolveEntityDragPlan(rectDoc, entityIds, lBottom, null, false);
  assert.equal(multiPlan.mode, 'RIGID_MOVE');
  assert.equal(multiPlan.dragEntityIds.length, 4);
  assert.deepEqual(multiPlan.deferredClickSelection, [lBottom]);

  // 2. Dragging all 4 selected rectangle edges diagonally by (+73.5, -42.25) translates rigidly with 0.000mm size change
  const allPids = collectDragPointIdsForEntities(rectDoc, multiPlan.dragEntityIds);
  const origAll: Record<string, { x: number; y: number }> = {};
  for (const pid of allPids) {
    origAll[pid] = { x: rectDoc.points[pid].x, y: rectDoc.points[pid].y };
  }
  const moveTargets = computeDragTargets(allPids, origAll, 73.5, -42.25, multiPlan.mode, null);
  const movedDoc = applyDragToDocument(rectDoc, moveTargets, multiPlan.mode);
  const movedBox = measureRect(movedDoc);
  assert.ok(Math.abs(movedBox.width - 100) < 1e-6, `Width drifted: ${movedBox.width}`);
  assert.ok(Math.abs(movedBox.height - 60) < 1e-6, `Height drifted: ${movedBox.height}`);
  assert.ok(Math.abs(movedBox.minX - 73.5) < 1e-6);
  assert.ok(Math.abs(movedBox.minY - -42.25) < 1e-6);

  // 3. Single-edge drag on bottom horizontal edge uses EDGE_NORMAL_RESIZE (0, 1):
  //    diagonal drag (+50, -25) changes ONLY height (60 -> 85), with ZERO X-shift and ZERO width change!
  const singleBottomPlan = resolveEntityDragPlan(rectDoc, [lBottom], lBottom, null, false);
  assert.equal(singleBottomPlan.mode, 'EDGE_NORMAL_RESIZE');
  assert.equal(singleBottomPlan.normalAxis?.orientation, 'HORIZONTAL');
  const bottomPids = collectDragPointIdsForEntities(rectDoc, [lBottom]);
  const origBottom: Record<string, { x: number; y: number }> = {};
  for (const pid of bottomPids) {
    origBottom[pid] = { x: rectDoc.points[pid].x, y: rectDoc.points[pid].y };
  }
  const resizeTargets = computeDragTargets(
    bottomPids,
    origBottom,
    50,
    -25,
    singleBottomPlan.mode,
    singleBottomPlan.normalAxis
  );
  const resizedDoc = applyDragToDocument(rectDoc, resizeTargets, singleBottomPlan.mode);
  const resizedBox = measureRect(resizedDoc);
  assert.ok(Math.abs(resizedBox.minX - 0) < 1e-4, `X drifted during H-edge resize: ${resizedBox.minX}`);
  assert.ok(Math.abs(resizedBox.maxX - 100) < 1e-4, `maxX drifted: ${resizedBox.maxX}`);
  assert.ok(Math.abs(resizedBox.width - 100) < 1e-4, `Width changed during H-edge resize: ${resizedBox.width}`);
  assert.ok(Math.abs(resizedBox.height - 85) < 1e-2, `Height should be 85, got ${resizedBox.height}`);
  assert.ok(Math.abs(resizedBox.maxY - 60) < 1e-4, `Top edge should stay anchored at 60, got ${resizedBox.maxY}`);

  // 4. Vertical edge normal axis is VERTICAL (1, 0)
  assert.equal(getConnectedEdgeNormalAxis(rectDoc, lRight)?.orientation, 'VERTICAL');
  assert.equal(getConnectedEdgeNormalAxis(rectDoc, lLeft)?.orientation, 'VERTICAL');

  // 5. Standalone disconnected line returns null normalAxis and uses RIGID_MOVE
  const soloDoc = createEmptyDocument('solo-line');
  const sp1 = addPoint(soloDoc, 0, 0);
  const sp2 = addPoint(soloDoc, 50, 0);
  const soloLine = addLine(soloDoc, sp1, sp2);
  assert.equal(getConnectedEdgeNormalAxis(soloDoc, soloLine.id), null);
  assert.equal(resolveEntityDragPlan(soloDoc, [soloLine.id], soloLine.id, null, false).mode, 'RIGID_MOVE');

  // 6. Rigid move of a rectangle with a FIXED corner does NOT stretch/resize the rectangle
  const fixedDoc = createEmptyDocument('fixed-rect');
  const { doc: rectFixedDoc, entityIds: fixedEnts } = addParametricRectangle(fixedDoc, 0, 0, 100, 60);
  const firstPid = Object.keys(rectFixedDoc.points)[0];
  addConstraintRecord(rectFixedDoc, 'FIXED', [], { points: [firstPid] });
  const fixedPids = collectDragPointIdsForEntities(rectFixedDoc, fixedEnts);
  const origFixed: Record<string, { x: number; y: number }> = {};
  for (const pid of fixedPids) {
    origFixed[pid] = { x: rectFixedDoc.points[pid].x, y: rectFixedDoc.points[pid].y };
  }
  const fixedMoved = applyDragToDocument(
    rectFixedDoc,
    computeDragTargets(fixedPids, origFixed, 40, 30, 'RIGID_MOVE', null),
    'RIGID_MOVE'
  );
  const fixedBox = measureRect(fixedMoved);
  assert.ok(Math.abs(fixedBox.width - 100) < 1e-6);
  assert.ok(Math.abs(fixedBox.height - 60) < 1e-6);
  assert.ok(Math.abs(fixedBox.minX - 0) < 1e-6);

  // 7. Closed contour loop detection & interior point-in-polygon detection
  const loop = findConnectedContourEntityIds(rectDoc, lTop);
  assert.equal(loop.length, 4);
  assert.equal(isPointInsideSelectedClosedPolygon(rectDoc, entityIds, { x: 50, y: 30 }), true);
  assert.equal(isPointInsideSelectedClosedPolygon(rectDoc, entityIds, { x: 150, y: 30 }), false);
});

test('Dragging an element blocked by a FIXED constraint reports structured fixed-block feedback without false positives', () => {
  const { doc: rectDoc, entityIds } = addParametricRectangle(
    createEmptyDocument('fixed-feedback'),
    0,
    0,
    100,
    60
  );
  const [lBottom, lRight] = entityIds;
  const bottomLine = rectDoc.entities[lBottom];
  assert.equal(bottomLine.type, 'LINE');
  const pBL = bottomLine.p1;
  const fixedConstraint = addConstraintRecord(rectDoc, 'FIXED', [], { points: [pBL] });

  // 1. RIGID_MOVE on whole rectangle containing FIXED(pBL) -> blocked & reports pBL + constraint ID
  const allPids = collectDragPointIdsForEntities(rectDoc, entityIds);
  const origAll: Record<string, { x: number; y: number }> = {};
  for (const pid of allPids) {
    origAll[pid] = { x: rectDoc.points[pid].x, y: rectDoc.points[pid].y };
  }
  const rigidRes = applyDragWithFeedback(
    rectDoc,
    computeDragTargets(allPids, origAll, 25, 15, 'RIGID_MOVE', null),
    'RIGID_MOVE'
  );
  assert.equal(rigidRes.moved, false);
  assert.ok(rigidRes.blockedByFixed);
  assert.equal(rigidRes.blockedByFixed.reason, 'RIGID_MOVE_ANCHORED');
  assert.ok(rigidRes.blockedByFixed.fixedPointIds.includes(pBL));
  assert.ok(rigidRes.blockedByFixed.fixedConstraintIds.includes(fixedConstraint.id));

  // 2. Micro-jitter (< 1.5mm) stays blocked (moved=false) without prematurely spamming toast
  const jitterRes = applyDragWithFeedback(
    rectDoc,
    computeDragTargets(allPids, origAll, 0.5, 0.3, 'RIGID_MOVE', null),
    'RIGID_MOVE'
  );
  assert.equal(jitterRes.moved, false);
  assert.equal(jitterRes.blockedByFixed, null);

  // 3. VERTEX_RESIZE on fixed vertex pBL -> blocked & reports VERTEX_FIXED
  const vertexRes = applyDragWithFeedback(
    rectDoc,
    [{ pointId: pBL, x: 20, y: 20 }],
    'VERTEX_RESIZE'
  );
  assert.equal(vertexRes.moved, false);
  assert.equal(vertexRes.blockedByFixed?.reason, 'VERTEX_FIXED');
  assert.deepEqual(vertexRes.blockedByFixed?.fixedPointIds, [pBL]);

  // 4. EDGE_NORMAL_RESIZE on bottom edge anchored by pBL -> blocked & reports EDGE_FIXED
  const bottomPids = collectDragPointIdsForEntities(rectDoc, [lBottom]);
  const origBottom: Record<string, { x: number; y: number }> = {};
  for (const pid of bottomPids) {
    origBottom[pid] = { x: rectDoc.points[pid].x, y: rectDoc.points[pid].y };
  }
  const anchoredEdgeRes = applyDragWithFeedback(
    rectDoc,
    computeDragTargets(bottomPids, origBottom, 0, -20, 'EDGE_NORMAL_RESIZE', {
      nx: 0,
      ny: 1,
      orientation: 'HORIZONTAL',
    }),
    'EDGE_NORMAL_RESIZE'
  );
  assert.equal(anchoredEdgeRes.moved, false);
  assert.equal(anchoredEdgeRes.blockedByFixed?.reason, 'EDGE_FIXED');
  assert.ok(anchoredEdgeRes.blockedByFixed?.fixedPointIds.includes(pBL));

  // 5. EDGE_NORMAL_RESIZE on opposite free right edge (lRight) -> succeeds with ZERO false positive!
  const rightPids = collectDragPointIdsForEntities(rectDoc, [lRight]);
  const origRight: Record<string, { x: number; y: number }> = {};
  for (const pid of rightPids) {
    origRight[pid] = { x: rectDoc.points[pid].x, y: rectDoc.points[pid].y };
  }
  const freeEdgeRes = applyDragWithFeedback(
    rectDoc,
    computeDragTargets(rightPids, origRight, 25, 0, 'EDGE_NORMAL_RESIZE', {
      nx: 1,
      ny: 0,
      orientation: 'VERTICAL',
    }),
    'EDGE_NORMAL_RESIZE'
  );
  assert.equal(freeEdgeRes.moved, true);
  assert.equal(freeEdgeRes.blockedByFixed, null);

  // 6. Fully constrained L-bracket: dragging circle C1 (indirectly locked to FIXED P1) reports P1!
  const bracket = buildParametricBracket();
  const c1 = bracket.entities['C1'];
  assert.equal(c1?.type, 'CIRCLE');
  const c1Center = bracket.points[c1.center];
  const bracketDragRes = applyDragWithFeedback(
    bracket,
    [{ pointId: c1.center, x: c1Center.x + 30, y: c1Center.y + 20 }],
    'RIGID_MOVE'
  );
  assert.equal(bracketDragRes.moved, false);
  assert.ok(bracketDragRes.blockedByFixed);
  assert.ok(bracketDragRes.blockedByFixed.fixedPointIds.includes('P1'));
});

test('Geometric constraint filter switch supports multi-type H/V presets, single-type tangent isolation, toggling, and round-trip serialization', () => {
  const bracket = buildParametricBracket();

  // 1. Horizontal + Vertical multi-type filter isolates all 6 H/V constraints and excludes FIXED + dimensional constraints
  const hvFilter = normalizeGeometricFilterTypes(['HORIZONTAL', 'VERTICAL']);
  assert.equal(isGeometricConstraintFilter(hvFilter), true);
  assert.equal(isDimensionalConstraintFilter(hvFilter), false);
  assert.equal(matchesGeometricFilterPreset(hvFilter, 'HORIZONTAL_VERTICAL'), true);
  assert.equal(matchesGeometricFilterPreset(hvFilter, 'TANGENT'), false);
  assert.equal(describeConstraintFilter(hvFilter), '水平/竖直');

  const hvState = computeConstraintFilterState(bracket, hvFilter);
  assert.equal(hvState.isActive, true);
  assert.equal(hvState.matchCount, 6); // 3 HORIZONTAL + 3 VERTICAL
  assert.equal(hvState.matchingEntityIds.has('L1'), true);
  assert.equal(hvState.matchingEntityIds.has('L2'), true);
  assert.equal(hvState.matchingEntityIds.has('L3'), true);
  assert.equal(hvState.matchingEntityIds.has('L4'), true);
  assert.equal(hvState.matchingEntityIds.has('L5'), true);
  assert.equal(hvState.matchingEntityIds.has('L7'), true);
  assert.equal(hvState.matchingEntityIds.has('L6'), false); // chamfer diagonal
  assert.equal(hvState.matchingEntityIds.has('C1'), false);
  assert.equal(hvState.matchingEntityIds.has('C2'), false);

  for (const c of Object.values(bracket.constraints)) {
    const expected = c.type === 'HORIZONTAL' || c.type === 'VERTICAL';
    assert.equal(isConstraintVisibleUnderFilter(c, hvFilter), expected);
  }

  // 2. Single-type canonicalization (TANGENT) + toggle behavior
  const tanFilter = normalizeGeometricFilterTypes(['TANGENT']);
  assert.equal(tanFilter, 'TANGENT');
  assert.equal(matchesGeometricFilterPreset(tanFilter, 'TANGENT'), true);

  // Toggling HORIZONTAL onto TANGENT produces a 2-type set; removing both returns 'ALL'
  const tanPlusH = toggleGeometricFilterType(tanFilter, 'HORIZONTAL');
  assert.deepEqual(getActiveGeometricFilterTypes(tanPlusH), ['TANGENT', 'HORIZONTAL']);
  const onlyH = toggleGeometricFilterType(tanPlusH, 'TANGENT');
  assert.equal(onlyH, 'HORIZONTAL');
  const cleared = toggleGeometricFilterType(onlyH, 'HORIZONTAL');
  assert.equal(cleared, 'ALL');

  // 3. Serialization & select-value parsing round-trip
  const serializedHv = serializeConstraintFilterValue(hvFilter);
  assert.equal(serializedHv, 'GEO:HORIZONTAL,VERTICAL');
  assert.deepEqual(parseConstraintFilterSelectValue(serializedHv), hvFilter);
  assert.equal(parseConstraintFilterSelectValue('TANGENT'), 'TANGENT');
  assert.equal(parseConstraintFilterSelectValue('ALL'), 'ALL');

  // 4. Smart default selection for the switch
  assert.deepEqual(getDefaultGeometricFilterTypesForDoc(bracket), ['HORIZONTAL', 'VERTICAL']);

  // Sketch with only TANGENT constraints defaults switch ON to ['TANGENT']
  const tanOnlyDoc = createEmptyDocument('tan-only');
  const { doc: rectDoc, entityIds } = addParametricRectangle(tanOnlyDoc, 0, 0, 80, 60);
  const fillet = applyFillet(rectDoc, entityIds[0], entityIds[1], 10);
  assert.equal(fillet.ok, true);
  // Remove H/V constraints so only TANGENT remains
  for (const c of Object.values(fillet.doc.constraints)) {
    if (c.type !== 'TANGENT') delete fillet.doc.constraints[c.id];
  }
  assert.deepEqual(getDefaultGeometricFilterTypesForDoc(fillet.doc), ['TANGENT']);
});

test('Test 39: Symbolic reverse-mode analytic Jacobian matches finite differences & connected-component block QR/SVD solver decomposes islands', () => {
  // 1. Exactness of reverse-mode AD Jacobian against central finite differences on Parametric L-Bracket
  const bracket = buildParametricBracket();
  const pm = buildParamMap(bracket);
  const eqs = compileAllEquations(bracket, pm);
  // Slightly perturb q0 to test non-zero residual & general point derivatives
  const q0 = pm.q0.map((v, i) => v + (i % 3 === 0 ? 0.37 : -0.21));
  const { r: rAnalytic, J: jAnalytic } = computeAnalyticJacobian(eqs, q0);
  assert.equal(rAnalytic.length, eqs.length);
  assert.equal(jAnalytic.length, eqs.length);

  const eps = 1e-6;
  let maxDiff = 0;
  for (let col = 0; col < q0.length; col++) {
    const qPlus = q0.slice();
    const qMinus = q0.slice();
    qPlus[col] += eps;
    qMinus[col] -= eps;
    const rPlus = computeAnalyticJacobian(eqs, qPlus).r;
    const rMinus = computeAnalyticJacobian(eqs, qMinus).r;
    for (let row = 0; row < eqs.length; row++) {
      const fd = (rPlus[row] - rMinus[row]) / (2 * eps);
      const diff = Math.abs(jAnalytic[row][col] - fd);
      if (diff > maxDiff) maxDiff = diff;
    }
  }
  assert.ok(maxDiff < 1e-4, `Analytic Jacobian max error vs central FD should be < 1e-4, got ${maxDiff}`);

  // 2. Two disconnected constrained rectangles must decompose into >= 2 independent connected blocks
  const multiDoc = createEmptyDocument('two-islands');
  const rectA = addParametricRectangle(multiDoc, 0, 0, 80, 40);
  const rectB = addParametricRectangle(rectA.doc, 200, 100, 60, 50);
  const solvedMulti = solveDocument(rectB.doc);
  assert.equal(solvedMulti.converged, true);
  assert.ok(solvedMulti.maxResidual < 1e-5);
  assert.ok(
    (solvedMulti.blockCount ?? 0) >= 2,
    `Expected >= 2 independent constraint blocks, got ${solvedMulti.blockCount}`
  );
  assert.ok(
    solvedMulti.solverMethod === 'BLOCK_QR_LM' || solvedMulti.solverMethod === 'BLOCK_SVD_LM',
    `Expected BLOCK_QR_LM or BLOCK_SVD_LM, got ${solvedMulti.solverMethod}`
  );

  // 3. Ill-conditioned near-tangent circle + line constraint converges cleanly via QR/SVD without blow-up
  const tanDoc = createEmptyDocument('near-tangent-svd');
  const lp1 = addPoint(tanDoc, 0, 0, true);
  const lp2 = addPoint(tanDoc, 120, 0, true);
  const line = addLine(tanDoc, lp1, lp2);
  addConstraintRecord(tanDoc, 'FIXED', [], { points: [lp1], fixedPos: { x: 0, y: 0 } });
  addConstraintRecord(tanDoc, 'FIXED', [], { points: [lp2], fixedPos: { x: 120, y: 0 } });
  const cc = addPoint(tanDoc, 60, 20.002);
  const circ = addCircle(tanDoc, cc, 20);
  addConstraintRecord(tanDoc, 'RADIUS', [circ.id], { value: 20 });
  addConstraintRecord(tanDoc, 'TANGENT', [line.id, circ.id]);
  const tanSolved = solveDocument(tanDoc);
  assert.equal(tanSolved.converged, true);
  assert.ok(tanSolved.maxResidual < 1e-4);
  assert.ok(Math.abs(tanSolved.points[cc].y - 20) < 1e-3);
});

test('Test 40: Dimension variables, formula AST evaluation, cycle detection, cascading parametric updates, and .ecut.json round-trip', () => {
  // 1. AST parser & math functions
  const ast = parseFormula('sqrt(W^2 + H^2) / 2 + min(10, 20)');
  assert.deepEqual(extractFormulaVariables(ast).sort(), ['H', 'W']);
  const evalOk = evaluateFormula('sqrt(W^2 + H^2) / 2 + min(10, 20)', { W: 60, H: 80 });
  assert.equal(evalOk.ok, true);
  if (evalOk.ok) {
    assert.ok(Math.abs(evalOk.value - 60) < 1e-9);
  }

  // 2. Build a constrained rectangle driven by W=120, H=W*0.5
  const base = createEmptyDocument('formula-rect');
  const rect = addParametricRectangle(base, 0, 0, 100, 60);
  const doc = rect.doc;
  const bottomLineId = rect.entityIds[0];
  const rightLineId = rect.entityIds[1];
  const bottomLine = doc.entities[bottomLineId] as LineEntity;
  addConstraintRecord(doc, 'FIXED', [], {
    points: [bottomLine.p1],
    fixedPos: { x: doc.points[bottomLine.p1].x, y: doc.points[bottomLine.p1].y },
  });
  const wDim = addConstraintRecord(doc, 'DISTANCE', [bottomLineId], { value: 100 });
  const hDim = addConstraintRecord(doc, 'DISTANCE', [rightLineId], { value: 60 });

  // Add W=120 and H=W*0.5
  const pW = validateParameterUpdate(doc, 'W', '120');
  assert.equal(pW.ok, true, pW.error);
  const pH = validateParameterUpdate(pW.solvedDoc!, 'H', 'W * 0.5');
  assert.equal(pH.ok, true, pH.error);
  assert.equal(pH.evaluatedValue, 60);

  // Bind width dimension to "=W" and height dimension to "H"
  const bindW = validateDimensionExpressionChange(pH.solvedDoc!, wDim.id, '=W');
  assert.equal(bindW.ok, true, bindW.error);
  assert.equal(bindW.formula, 'W');
  assert.equal(bindW.resolvedValue, 120);

  const bindH = validateDimensionExpressionChange(bindW.solvedDoc!, hDim.id, 'H');
  assert.equal(bindH.ok, true, bindH.error);
  assert.equal(bindH.formula, 'H');
  assert.equal(bindH.resolvedValue, 60);

  // Cascade update: change W=120 -> W=180 => H auto-evaluates to 90, rectangle resizes to 180 x 90!
  const updatedW = validateParameterUpdate(bindH.solvedDoc!, 'W', '180');
  assert.equal(updatedW.ok, true, updatedW.error);
  const dAfter = updatedW.solvedDoc!;
  assert.equal(dAfter.parameters?.W.value, 180);
  assert.equal(dAfter.parameters?.H.value, 90);
  assert.equal(dAfter.constraints[wDim.id].value, 180);
  assert.equal(dAfter.constraints[hDim.id].value, 90);
  const lenBottom = dist(dAfter.points[bottomLine.p1], dAfter.points[bottomLine.p2]);
  const rightLine = dAfter.entities[rightLineId] as LineEntity;
  const lenRight = dist(dAfter.points[rightLine.p1], dAfter.points[rightLine.p2]);
  assert.ok(Math.abs(lenBottom - 180) < 1e-3, `Expected width 180, got ${lenBottom}`);
  assert.ok(Math.abs(lenRight - 90) < 1e-3, `Expected height 90, got ${lenRight}`);

  // 3. Cycle detection rejects circular parameter definitions (W = H + 10 while H = W * 0.5)
  const cyclic = validateParameterUpdate(dAfter, 'W', 'H + 10');
  assert.equal(cyclic.ok, false, 'Circular parameter reference must be rejected');
  assert.ok(cyclic.error && cyclic.error.includes('循环'), `Expected cycle error, got: ${cyclic.error}`);

  // 4. Direct evaluateDocumentFormulas catches self-cycle as well
  const cycleCheckDoc = {
    ...dAfter,
    parameters: {
      A: { name: 'A', expression: 'B + 1', value: 0 },
      B: { name: 'B', expression: 'A + 1', value: 0 },
    },
  };
  const evalReport = evaluateDocumentFormulas(cycleCheckDoc);
  assert.equal(evalReport.ok, false);

  // 5. .ecut.json persistence preserves parameters & constraint formulas
  const saved = serializeProjectFile(dAfter);
  const reloaded = parseProjectFile(saved);
  assert.equal(reloaded.ok, true);
  if (reloaded.ok) {
    assert.equal(reloaded.doc.parameters?.W?.value, 180);
    assert.equal(reloaded.doc.parameters?.H?.expression, 'W * 0.5');
    assert.equal(reloaded.doc.constraints[wDim.id]?.formula, 'W');
    assert.equal(reloaded.doc.constraints[hDim.id]?.formula, 'H');
  }
});

test('Test 41: Sketch editing tools TRIM (line end, middle split, circle->arc), EXTEND, and OFFSET (line, circle, closed contour)', () => {
  // 1. TRIM line end: horizontal line (0,0)->(100,0) crossed by vertical line at x=60; click near x=85 trims right tail
  const trimEndDoc = createEmptyDocument('trim-end');
  const h1 = addLine(trimEndDoc, addPoint(trimEndDoc, 0, 0), addPoint(trimEndDoc, 100, 0));
  addLine(trimEndDoc, addPoint(trimEndDoc, 60, -40), addPoint(trimEndDoc, 60, 40));
  const resEnd = applyTrimAtPoint(trimEndDoc, { x: 85, y: 0 }, 8);
  assert.equal(resEnd.ok, true, resEnd.message);
  const trimmedH1 = resEnd.doc.entities[h1.id] as LineEntity;
  assert.ok(trimmedH1, 'Shortened line preserves its entity ID');
  const trimmedLen = dist(resEnd.doc.points[trimmedH1.p1], resEnd.doc.points[trimmedH1.p2]);
  assert.ok(Math.abs(trimmedLen - 60) < 1e-3, `Expected trimmed length 60, got ${trimmedLen}`);

  // 2. TRIM line middle split: horizontal line (0,0)->(120,0) crossed at x=30 and x=90; click at x=60 splits into 2 lines
  const trimSplitDoc = createEmptyDocument('trim-split');
  addLine(trimSplitDoc, addPoint(trimSplitDoc, 0, 0), addPoint(trimSplitDoc, 120, 0));
  addLine(trimSplitDoc, addPoint(trimSplitDoc, 30, -30), addPoint(trimSplitDoc, 30, 30));
  addLine(trimSplitDoc, addPoint(trimSplitDoc, 90, -30), addPoint(trimSplitDoc, 90, 30));
  const resSplit = applyTrimAtPoint(trimSplitDoc, { x: 60, y: 0 }, 8);
  assert.equal(resSplit.ok, true, resSplit.message);
  assert.equal(resSplit.createdEntityIds.length, 2, 'Middle trim should produce 2 remaining segments');

  // 3. TRIM circle between 2 intersecting lines converts CIRCLE -> ARC
  const trimCircDoc = createEmptyDocument('trim-circle');
  const circ = addCircle(trimCircDoc, addPoint(trimCircDoc, 0, 0), 30);
  addLine(trimCircDoc, addPoint(trimCircDoc, -50, 0), addPoint(trimCircDoc, 50, 0));
  const resCirc = applyTrimAtPoint(trimCircDoc, { x: 0, y: 30 }, 8);
  assert.equal(resCirc.ok, true, resCirc.message);
  assert.equal(resCirc.doc.entities[circ.id], undefined, 'Original circle should be replaced');
  const newArc = resCirc.doc.entities[resCirc.createdEntityIds[0]];
  assert.equal(newArc?.type, 'ARC', 'Trimmed circle becomes an ARC');

  // 4. EXTEND short horizontal line (0,0)->(40,0) toward vertical boundary at x=100
  const extDoc = createEmptyDocument('extend-line');
  const shortLine = addLine(extDoc, addPoint(extDoc, 0, 0), addPoint(extDoc, 40, 0));
  addLine(extDoc, addPoint(extDoc, 100, -50), addPoint(extDoc, 100, 50));
  const resExt = applyExtendAtPoint(extDoc, { x: 35, y: 0 }, 8);
  assert.equal(resExt.ok, true, resExt.message);
  const extLine = resExt.doc.entities[shortLine.id] as LineEntity;
  assert.ok(Math.abs(resExt.doc.points[extLine.p2].x - 100) < 1e-3, 'Extended endpoint should reach x=100');

  // 5. OFFSET single line with parametric PARALLEL + DISTANCE constraints
  const offDoc = createEmptyDocument('offset-ops');
  const baseLine = addLine(offDoc, addPoint(offDoc, 0, 0), addPoint(offDoc, 80, 0));
  const resOffLine = applyOffsetEntity(offDoc, baseLine.id, { x: 40, y: 25 }, 15, {
    parametric: true,
    offsetContour: false,
  });
  assert.equal(resOffLine.ok, true, resOffLine.message);
  assert.equal(resOffLine.createdEntityIds.length, 1);
  const offLine = resOffLine.doc.entities[resOffLine.createdEntityIds[0]] as LineEntity;
  assert.ok(Math.abs(resOffLine.doc.points[offLine.p1].y - 15) < 1e-3);
  const hasParallel = Object.values(resOffLine.doc.constraints).some((c) => c.type === 'PARALLEL');
  const hasDist = Object.values(resOffLine.doc.constraints).some(
    (c) => c.type === 'DISTANCE' && Math.abs((c.value ?? 0) - 15) < 1e-6
  );
  assert.equal(hasParallel, true);
  assert.equal(hasDist, true);

  // 6. OFFSET circle outward by +10mm -> R=20 becomes R=30 with CONCENTRIC constraint
  const offCircDoc = createEmptyDocument('offset-circle');
  const baseCircle = addCircle(offCircDoc, addPoint(offCircDoc, 0, 0), 20);
  const resOffCirc = applyOffsetEntity(offCircDoc, baseCircle.id, { x: 35, y: 0 }, 10, {
    parametric: true,
  });
  assert.equal(resOffCirc.ok, true, resOffCirc.message);
  const newCirc = resOffCirc.doc.entities[resOffCirc.createdEntityIds[0]] as CircleEntity;
  assert.ok(Math.abs(newCirc.radius - 30) < 1e-3);
  assert.equal(
    Object.values(resOffCirc.doc.constraints).some((c) => c.type === 'CONCENTRIC'),
    true
  );

  // 7. OFFSET closed rectangle contour inward by 10mm (100x60 -> 80x40 closed mitered contour)
  const rectOff = addParametricRectangle(createEmptyDocument('offset-contour'), 0, 0, 100, 60);
  const resContour = applyOffsetEntity(rectOff.doc, rectOff.entityIds[0], { x: 50, y: 30 }, 10, {
    parametric: false,
    offsetContour: true,
  });
  assert.equal(resContour.ok, true, resContour.message);
  assert.equal(resContour.createdEntityIds.length, 4, 'Closed rectangle contour offset must create 4 mitered edges');
  const lengths = resContour.createdEntityIds
    .map((id) => {
      const l = resContour.doc.entities[id] as LineEntity;
      return dist(resContour.doc.points[l.p1], resContour.doc.points[l.p2]);
    })
    .sort((a, b) => a - b);
  assert.ok(Math.abs(lengths[0] - 40) < 1e-3 && Math.abs(lengths[3] - 80) < 1e-3);
});

test('Test 42: Standard ASCII DXF export emits HEADER/TABLES/LTYPE/LAYER/ENTITIES/TEXT, filters hidden layers, and round-trips cleanly', () => {
  const bracket = buildParametricBracket();
  // Customize layers: make CENTER hidden and AUX locked so we verify negative ACI color & 70=4 lock flag
  if (bracket.layers?.['CENTER']) bracket.layers['CENTER'].visible = false;
  if (bracket.layers?.['AUX']) bracket.layers['AUX'].locked = true;
  // Add an entity on CENTER layer to verify visibleLayersOnly filtering
  const hiddenLine = addLine(bracket, addPoint(bracket, -50, 0), addPoint(bracket, 50, 0));
  bracket.entities[hiddenLine.id].layer = 'CENTER';

  const fullRes = exportDocumentToStandardDXF(bracket, {
    visibleLayersOnly: false,
    includeDimensionText: true,
  });
  assert.ok(fullRes.dxf.includes('SECTION\n2\nHEADER'));
  assert.ok(fullRes.dxf.includes('$ACADVER\n1\nAC1009'));
  assert.ok(fullRes.dxf.includes('$INSUNITS\n70\n4'));
  assert.ok(fullRes.dxf.includes('$EXTMIN'));
  assert.ok(fullRes.dxf.includes('$EXTMAX'));
  assert.ok(fullRes.dxf.includes('TABLE\n2\nLTYPE'));
  assert.ok(fullRes.dxf.includes('DASHED'));
  assert.ok(fullRes.dxf.includes('CENTER'));
  assert.ok(fullRes.dxf.includes('TABLE\n2\nLAYER'));
  assert.ok(fullRes.dxf.includes('70\n4\n62'), 'Locked layer AUX must emit flag 70=4');
  assert.ok(/\n62\n-\d+/.test(fullRes.dxf), 'Hidden layer CENTER must emit negative ACI color');
  assert.ok(fullRes.dxf.includes('SECTION\n2\nENTITIES'));
  assert.ok(
    /\n0\nTEXT\n5\n[0-9A-F]+\n8\nDIMENSIONS/.test(fullRes.dxf),
    'Dimension TEXT entities must be written on DIMENSIONS layer'
  );
  assert.ok(fullRes.dxf.trim().endsWith('EOF'));
  assert.ok(fullRes.annotationCount >= 4);

  // visibleLayersOnly omits entities on hidden CENTER layer
  const visOnlyRes = exportDocumentToStandardDXF(bracket, {
    visibleLayersOnly: true,
    includeDimensionText: false,
  });
  assert.equal(visOnlyRes.entityCount, fullRes.entityCount - 1);
  assert.equal(visOnlyRes.annotationCount, 0);

  // Round-trip: parseDXFContent cleanly parses standard ASCII DXF back into geometry
  const parsed = parseDXFContent(visOnlyRes.dxf, 'roundtrip.dxf');
  assert.ok(
    Object.keys(parsed.entities).length === visOnlyRes.entityCount,
    `Expected ${visOnlyRes.entityCount} parsed entities, got ${Object.keys(parsed.entities).length}`
  );
  // Wrapper exportDocumentToDXF delegates to standard exporter
  assert.equal(exportDocumentToDXF(bracket), fullRes.dxf);
});

test('Test 43: Lightweight CAD command parser handles absolute/relative/polar coords, primitives, variables, formulas, and autocomplete', () => {
  // 1. Absolute + relative line
  const cmdLine = parseCadCommand('L 0,0 @100,20');
  assert.equal(cmdLine.kind, 'DRAW_LINE');
  if (cmdLine.kind === 'DRAW_LINE') {
    assert.deepEqual(cmdLine.p1, { x: 0, y: 0 });
    assert.deepEqual(cmdLine.p2, { x: 100, y: 20 });
  }

  // 2. Polar coordinate line: L 10,10 @100<60
  const cmdPolar = parseCadCommand('L 10,10 @100<60');
  assert.equal(cmdPolar.kind, 'DRAW_LINE');
  if (cmdPolar.kind === 'DRAW_LINE') {
    assert.ok(Math.abs(cmdPolar.p2.x - (10 + 50)) < 1e-6);
    assert.ok(Math.abs(cmdPolar.p2.y - (10 + 100 * Math.sin(Math.PI / 3))) < 1e-6);
  }

  // 3. Rectangle by two corners
  const cmdRect1 = parseCadCommand('R 0,0 120,60');
  assert.equal(cmdRect1.kind, 'DRAW_RECT');
  if (cmdRect1.kind === 'DRAW_RECT') {
    assert.deepEqual(cmdRect1.p2, { x: 120, y: 60 });
  }

  // 4. Circle with diameter prefix D30 -> radius 15
  const cmdCircD = parseCadCommand('C 20,10 D30');
  assert.equal(cmdCircD.kind, 'DRAW_CIRCLE');
  if (cmdCircD.kind === 'DRAW_CIRCLE') {
    assert.deepEqual(cmdCircD.center, { x: 20, y: 10 });
    assert.equal(cmdCircD.radius, 15);
  }

  // 5. Variable assignment shorthand & explicit VAR
  const cmdVar1 = parseCadCommand('W = 120');
  assert.equal(cmdVar1.kind, 'SET_PARAM');
  if (cmdVar1.kind === 'SET_PARAM') {
    assert.equal(cmdVar1.name, 'W');
    assert.equal(cmdVar1.expression, '120');
  }
  const cmdVar2 = parseCadCommand('VAR H = W * 0.5');
  assert.equal(cmdVar2.kind, 'SET_PARAM');
  if (cmdVar2.kind === 'SET_PARAM') {
    assert.equal(cmdVar2.name, 'H');
    assert.equal(cmdVar2.expression, 'W * 0.5');
  }

  // 6. Formula-based DIM, OFFSET, TRIM, EXTEND, FIT, DXF
  const cmdDim = parseCadCommand('DIM W/2');
  assert.equal(cmdDim.kind, 'SET_DIMENSION');
  if (cmdDim.kind === 'SET_DIMENSION') {
    assert.equal(cmdDim.expression, 'W/2');
  }
  const cmdOff = parseCadCommand('O 12.5');
  assert.equal(cmdOff.kind, 'SET_OFFSET_DISTANCE');
  if (cmdOff.kind === 'SET_OFFSET_DISTANCE') {
    assert.equal(cmdOff.distance, 12.5);
  }
  assert.deepEqual(parseCadCommand('TR'), { kind: 'SET_TOOL', tool: 'TRIM', label: '修剪' });
  assert.deepEqual(parseCadCommand('EX'), { kind: 'SET_TOOL', tool: 'EXTEND', label: '延伸' });
  assert.deepEqual(parseCadCommand('FIT'), { kind: 'ACTION', action: 'FIT' });
  assert.deepEqual(parseCadCommand('DXF'), { kind: 'ACTION', action: 'EXPORT_DXF' });

  // 7. Suggestions return matching entries
  const sugg = getCommandSuggestions('O');
  assert.ok(
    sugg.some((s) => s.command === 'OFFSET' || s.aliases.includes('O')),
    'Autocomplete for O should include OFFSET'
  );
});

test('Test 44: Dual-mode ToolRail layout covers all 16 ToolModes in both PALETTE (Plan B) and FLYOUT (Plan A) modes with slot memory', () => {
  const allExpectedTools = Object.keys(TOOL_SHORTCUTS).sort();
  assert.equal(allExpectedTools.length, 16);

  // 1. Plan B (2-column palette) covers every ToolMode exactly once across 3 sections
  const paletteTools = TOOL_PALETTE_SECTIONS.flatMap((s) => s.tools);
  assert.equal(paletteTools.length, 16);
  assert.deepEqual([...paletteTools].sort(), allExpectedTools);

  // 2. Plan A (collapsed 10-slot flyout rail) covers every ToolMode exactly once
  assert.equal(TOOL_FLYOUT_SLOTS.length, 10);
  const flyoutTools = TOOL_FLYOUT_SLOTS.flatMap((s) => s.tools);
  assert.equal(flyoutTools.length, 16);
  assert.deepEqual([...flyoutTools].sort(), allExpectedTools);

  // 3. Flyout slot memory updates and resolves cleanly
  const trimSlot = findFlyoutSlotForTool('OFFSET')!;
  assert.equal(trimSlot.id, 'trim-group');
  assert.deepEqual(trimSlot.tools, ['TRIM', 'EXTEND', 'OFFSET']);

  // Initially defaults to TRIM
  let memory = {};
  assert.equal(resolveSlotDisplayTool(trimSlot, 'SELECT', memory), 'TRIM');
  // Switching to OFFSET updates slot memory so slot displays OFFSET even after returning to SELECT
  memory = updateLastUsedSlotMap(memory, 'OFFSET');
  assert.equal(resolveSlotDisplayTool(trimSlot, 'SELECT', memory), 'OFFSET');
  // Active tool inside the slot always wins immediately
  assert.equal(resolveSlotDisplayTool(trimSlot, 'EXTEND', memory), 'EXTEND');

  // 4. Mode toggle alternates cleanly
  assert.equal(toggleToolRailMode('PALETTE'), 'FLYOUT');
  assert.equal(toggleToolRailMode('FLYOUT'), 'PALETTE');
});


