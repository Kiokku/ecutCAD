import { findGroupForEntity } from './groups';
import { isEntityLocked, isEntityVisible, isPointLocked } from './layers';
import { Vec2 } from './math';
import { solveDocument } from './solver';
import {
  CadDocument,
  ConstraintId,
  EntityId,
  GroupId,
  LineEntity,
  PointId,
} from './types';

export type DragActionKind =
  | 'RIGID_MOVE'
  | 'EDGE_NORMAL_RESIZE'
  | 'VERTEX_RESIZE';

export interface EdgeNormalAxis {
  nx: number;
  ny: number;
  orientation: 'HORIZONTAL' | 'VERTICAL' | 'ANGLED';
}

export interface EntityDragPlan {
  mode: DragActionKind;
  /** Entities whose points are dragged together */
  dragEntityIds: EntityId[];
  /** Selection to apply immediately on mousedown (null means keep current selection) */
  immediateSelection: EntityId[] | null;
  /** Selection to apply on mouseup ONLY if the user clicked without dragging */
  deferredClickSelection: EntityId[] | null;
  /** Unit normal axis when mode === 'EDGE_NORMAL_RESIZE' */
  normalAxis: EdgeNormalAxis | null;
}

export interface DragTargetPoint {
  pointId: PointId;
  x: number;
  y: number;
}

/**
 * Check if a LINE entity shares at least one endpoint with another visible entity,
 * and if so return its perpendicular unit normal for pure single-axis edge resize.
 * Standalone disconnected lines return null so dragging them translates rigidly.
 */
export function getConnectedEdgeNormalAxis(
  doc: CadDocument,
  entityId: EntityId
): EdgeNormalAxis | null {
  const ent = doc.entities[entityId];
  if (!ent || ent.type !== 'LINE') return null;

  const p1 = doc.points[ent.p1];
  const p2 = doc.points[ent.p2];
  if (!p1 || !p2) return null;

  // Check if either endpoint is shared by another entity (e.g., rectangle/polygon edge)
  let sharedEndpoint = false;
  for (const other of Object.values(doc.entities)) {
    if (other.id === entityId) continue;
    if (other.type === 'LINE') {
      if (
        other.p1 === ent.p1 ||
        other.p2 === ent.p1 ||
        other.p1 === ent.p2 ||
        other.p2 === ent.p2
      ) {
        sharedEndpoint = true;
        break;
      }
    } else if (other.type === 'ARC') {
      if (
        other.p1 === ent.p1 ||
        other.p2 === ent.p1 ||
        other.p1 === ent.p2 ||
        other.p2 === ent.p2
      ) {
        sharedEndpoint = true;
        break;
      }
    }
  }
  if (!sharedEndpoint) return null;

  // Check explicit H/V constraints first so axis-aligned edges lock cleanly
  for (const c of Object.values(doc.constraints)) {
    if (!c.entities.includes(entityId)) continue;
    if (c.type === 'HORIZONTAL') {
      return { nx: 0, ny: 1, orientation: 'HORIZONTAL' };
    }
    if (c.type === 'VERTICAL') {
      return { nx: 1, ny: 0, orientation: 'VERTICAL' };
    }
  }

  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return null;

  const ux = dx / len;
  const uy = dy / len;
  if (Math.abs(uy) < 1e-3) {
    return { nx: 0, ny: 1, orientation: 'HORIZONTAL' };
  }
  if (Math.abs(ux) < 1e-3) {
    return { nx: 1, ny: 0, orientation: 'VERTICAL' };
  }
  return { nx: -uy, ny: ux, orientation: 'ANGLED' };
}

/**
 * Find a closed contour loop of connected LINE/ARC entities starting from seedEntityId.
 * Returns all entity IDs in the loop if every vertex in the connected chain has degree >= 2,
 * otherwise returns [seedEntityId].
 */
export function findConnectedContourEntityIds(
  doc: CadDocument,
  seedEntityId: EntityId
): EntityId[] {
  const seed = doc.entities[seedEntityId];
  if (!seed || (seed.type !== 'LINE' && seed.type !== 'ARC')) {
    return seed ? [seedEntityId] : [];
  }

  const endpointsOf = (eId: EntityId): [PointId, PointId] | null => {
    const e = doc.entities[eId];
    if (!e || !isEntityVisible(doc, eId) || isEntityLocked(doc, eId)) return null;
    if (e.type === 'LINE') return [e.p1, e.p2];
    if (e.type === 'ARC') return [e.p1, e.p2];
    return null;
  };

  // Build point -> connected entity adjacency map
  const ptToEnts = new Map<PointId, EntityId[]>();
  for (const e of Object.values(doc.entities)) {
    const ends = endpointsOf(e.id);
    if (!ends) continue;
    for (const pid of ends) {
      const list = ptToEnts.get(pid);
      if (list) list.push(e.id);
      else ptToEnts.set(pid, [e.id]);
    }
  }

  // BFS from seedEntityId
  const visited = new Set<EntityId>([seedEntityId]);
  const queue: EntityId[] = [seedEntityId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const ends = endpointsOf(cur);
    if (!ends) continue;
    for (const pid of ends) {
      for (const nxt of ptToEnts.get(pid) ?? []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }
  }

  if (visited.size < 3) return [seedEntityId];

  // Verify closed loop: every vertex touched by visited entities has degree >= 2 inside visited
  const degree = new Map<PointId, number>();
  for (const eId of visited) {
    const ends = endpointsOf(eId);
    if (!ends) continue;
    for (const pid of ends) {
      degree.set(pid, (degree.get(pid) ?? 0) + 1);
    }
  }
  for (const deg of degree.values()) {
    if (deg < 2) return [seedEntityId];
  }

  return Array.from(visited);
}

/**
 * Extract ordered closed polygon vertices (Vec2[]) from selectedEntities if they
 * contain a simple closed loop of LINE entities (e.g., a selected 4-edge rectangle).
 */
export function extractSelectedClosedPolygons(
  doc: CadDocument,
  selectedEntities: EntityId[]
): Vec2[][] {
  if (selectedEntities.length < 3) return [];

  const lineEnts: LineEntity[] = [];
  for (const id of selectedEntities) {
    const e = doc.entities[id];
    if (e && e.type === 'LINE' && isEntityVisible(doc, id)) {
      lineEnts.push(e);
    }
  }
  if (lineEnts.length < 3) return [];

  const adj = new Map<PointId, { next: PointId; lineId: EntityId }[]>();
  for (const l of lineEnts) {
    const a = adj.get(l.p1) ?? [];
    a.push({ next: l.p2, lineId: l.id });
    adj.set(l.p1, a);
    const b = adj.get(l.p2) ?? [];
    b.push({ next: l.p1, lineId: l.id });
    adj.set(l.p2, b);
  }

  const usedLines = new Set<EntityId>();
  const polygons: Vec2[][] = [];

  for (const startLine of lineEnts) {
    if (usedLines.has(startLine.id)) continue;
    // Only trace clean degree-2 closed chains
    const startDeg = adj.get(startLine.p1)?.length ?? 0;
    if (startDeg !== 2) continue;

    const ringPoints: PointId[] = [startLine.p1];
    const chainLines: EntityId[] = [startLine.id];
    let prevPt = startLine.p1;
    let curPt = startLine.p2;
    let closed = false;

    for (let step = 0; step < lineEnts.length + 1; step++) {
      if (curPt === startLine.p1) {
        closed = true;
        break;
      }
      const neighbors = adj.get(curPt);
      if (!neighbors || neighbors.length !== 2) break;
      const nxt = neighbors.find((n) => n.next !== prevPt);
      if (!nxt || chainLines.includes(nxt.lineId)) break;
      ringPoints.push(curPt);
      chainLines.push(nxt.lineId);
      prevPt = curPt;
      curPt = nxt.next;
    }

    if (closed && ringPoints.length >= 3) {
      for (const lid of chainLines) usedLines.add(lid);
      const verts: Vec2[] = [];
      let valid = true;
      for (const pid of ringPoints) {
        const pt = doc.points[pid];
        if (!pt) {
          valid = false;
          break;
        }
        verts.push({ x: pt.x, y: pt.y });
      }
      if (valid) polygons.push(verts);
    }
  }

  return polygons;
}

/** Standard ray-casting point-in-polygon check. */
export function isPointInPolygon(pt: Vec2, polygon: Vec2[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Returns true if world coordinate `pt` lies inside any closed polygon formed
 * by the currently selected entities (e.g., inside a selected rectangle).
 */
export function isPointInsideSelectedClosedPolygon(
  doc: CadDocument,
  selectedEntities: EntityId[],
  pt: Vec2
): boolean {
  const polys = extractSelectedClosedPolygons(doc, selectedEntities);
  return polys.some((poly) => isPointInPolygon(pt, poly));
}

/**
 * Pure planner deciding whether pressing on an entity initiates a RIGID_MOVE
 * (preserving multi-selection / group dimensions 100%) or an EDGE_NORMAL_RESIZE
 * (single-axis resize without simultaneous lateral translation).
 */
export function resolveEntityDragPlan(
  doc: CadDocument,
  selectedEntities: EntityId[],
  hitEntityId: EntityId,
  editingGroupId: GroupId | null,
  shiftKey: boolean
): EntityDragPlan {
  const hitGroup = findGroupForEntity(doc, hitEntityId);
  const inLockedGroup = Boolean(hitGroup && hitGroup.id !== editingGroupId);

  // 1. Non-shift press on an entity that is ALREADY part of a multi-selection:
  //    Keep the entire multi-selection alive so dragging moves the whole shape rigidly!
  //    If the user releases without dragging, deferredClickSelection narrows to the single clicked item.
  if (!shiftKey && selectedEntities.length > 1 && selectedEntities.includes(hitEntityId)) {
    const singleClickTarget = inLockedGroup && hitGroup ? hitGroup.entityIds : [hitEntityId];
    return {
      mode: 'RIGID_MOVE',
      dragEntityIds: selectedEntities,
      immediateSelection: null,
      deferredClickSelection: singleClickTarget,
      normalAxis: null,
    };
  }

  // 2. Pressing a grouped entity outside group-edit mode moves the entire group rigidly
  if (inLockedGroup && hitGroup) {
    return {
      mode: 'RIGID_MOVE',
      dragEntityIds: hitGroup.entityIds,
      immediateSelection: null, // Caller uses toggleEntityWithGroupAwareness
      deferredClickSelection: null,
      normalAxis: null,
    };
  }

  // 3. Pressing a single ungrouped entity (or single entity inside group-edit mode):
  //    If it is an edge of a connected shape (like a rectangle), project drag strictly
  //    onto its perpendicular normal so it ONLY resizes without drifting sideways.
  //    If it is a standalone disconnected entity (line/circle/arc), move it rigidly.
  const normalAxis = getConnectedEdgeNormalAxis(doc, hitEntityId);
  if (normalAxis) {
    return {
      mode: 'EDGE_NORMAL_RESIZE',
      dragEntityIds: [hitEntityId],
      immediateSelection: null,
      deferredClickSelection: null,
      normalAxis,
    };
  }

  return {
    mode: 'RIGID_MOVE',
    dragEntityIds: [hitEntityId],
    immediateSelection: null,
    deferredClickSelection: null,
    normalAxis: null,
  };
}

/**
 * Compute target coordinates for a drag step given the active DragActionKind.
 * Ensures EDGE_NORMAL_RESIZE moves strictly perpendicular to the edge (zero lateral drift).
 */
export function computeDragTargets(
  pointIds: PointId[],
  origPositions: Record<PointId, Vec2>,
  dx: number,
  dy: number,
  mode: DragActionKind,
  normalAxis: EdgeNormalAxis | null
): DragTargetPoint[] {
  let effDx = dx;
  let effDy = dy;

  if (mode === 'EDGE_NORMAL_RESIZE' && normalAxis) {
    const proj = dx * normalAxis.nx + dy * normalAxis.ny;
    effDx = proj * normalAxis.nx;
    effDy = proj * normalAxis.ny;
  }

  const targets: DragTargetPoint[] = [];
  for (const pid of pointIds) {
    const orig = origPositions[pid];
    if (!orig) continue;
    targets.push({
      pointId: pid,
      x: orig.x + effDx,
      y: orig.y + effDy,
    });
  }
  return targets;
}

/** Collect all point IDs referenced by an entity. */
function getEntityPointIds(doc: CadDocument, entityId: EntityId): PointId[] {
  const e = doc.entities[entityId];
  if (!e) return [];
  if (e.type === 'LINE') return [e.p1, e.p2];
  if (e.type === 'CIRCLE') return [e.center];
  if (e.type === 'ARC') return [e.center, e.p1, e.p2];
  return [];
}

export interface FixedDragBlockInfo {
  fixedPointIds: PointId[];
  fixedConstraintIds: ConstraintId[];
  reason: 'RIGID_MOVE_ANCHORED' | 'VERTEX_FIXED' | 'EDGE_FIXED';
}

export interface DragApplicationResult {
  doc: CadDocument;
  moved: boolean;
  blockedByFixed: FixedDragBlockInfo | null;
}

/** Collect all explicitly fixed points (via FIXED constraint or point.fixed), propagated through COINCIDENT. */
export function collectFixedPointIds(doc: CadDocument): Set<PointId> {
  const fixed = new Set<PointId>();
  for (const pt of Object.values(doc.points)) {
    if (pt.fixed) fixed.add(pt.id);
  }
  for (const c of Object.values(doc.constraints)) {
    if (c.type !== 'FIXED') continue;
    for (const pid of c.points ?? []) fixed.add(pid);
    for (const eid of c.entities) {
      for (const pid of getEntityPointIds(doc, eid)) fixed.add(pid);
    }
  }

  // Propagate through COINCIDENT constraints
  let changed = true;
  while (changed) {
    changed = false;
    for (const c of Object.values(doc.constraints)) {
      const pts = c.points ?? [];
      if (c.type !== 'COINCIDENT' || pts.length < 2) continue;
      const anyFixed = pts.some((pid) => fixed.has(pid));
      if (anyFixed) {
        for (const pid of pts) {
          if (!fixed.has(pid)) {
            fixed.add(pid);
            changed = true;
          }
        }
      }
    }
  }
  return fixed;
}

/**
 * Find FIXED point IDs and FIXED constraint IDs reachable from seedPointIds
 * through shared entities and constraints.
 */
function findReachableFixedAnchors(
  doc: CadDocument,
  seedPointIds: Iterable<PointId>,
  fixedPts: Set<PointId>
): { fixedPointIds: PointId[]; fixedConstraintIds: ConstraintId[] } {
  const adj = new Map<PointId, Set<PointId>>();
  const linkGroup = (pts: PointId[]) => {
    for (let i = 0; i < pts.length; i++) {
      let s = adj.get(pts[i]);
      if (!s) {
        s = new Set<PointId>();
        adj.set(pts[i], s);
      }
      for (let j = 0; j < pts.length; j++) {
        if (i !== j) s.add(pts[j]);
      }
    }
  };

  for (const e of Object.values(doc.entities)) {
    linkGroup(getEntityPointIds(doc, e.id));
  }
  for (const c of Object.values(doc.constraints)) {
    const pts = new Set<PointId>(c.points);
    for (const eid of c.entities) {
      for (const pid of getEntityPointIds(doc, eid)) pts.add(pid);
    }
    linkGroup(Array.from(pts));
  }

  const visited = new Set<PointId>();
  const queue: PointId[] = [];
  for (const pid of seedPointIds) {
    if (!visited.has(pid)) {
      visited.add(pid);
      queue.push(pid);
    }
  }
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const nxt of adj.get(cur) ?? []) {
      if (!visited.has(nxt)) {
        visited.add(nxt);
        queue.push(nxt);
      }
    }
  }

  const foundPts: PointId[] = [];
  for (const pid of visited) {
    if (fixedPts.has(pid)) foundPts.push(pid);
  }
  const foundPtSet = new Set<PointId>(foundPts);
  const foundConstraints: ConstraintId[] = [];
  for (const c of Object.values(doc.constraints)) {
    if (c.type !== 'FIXED') continue;
    const cPts = new Set<PointId>(c.points);
    for (const eid of c.entities) {
      for (const pid of getEntityPointIds(doc, eid)) cPts.add(pid);
    }
    for (const pid of cPts) {
      if (foundPtSet.has(pid)) {
        foundConstraints.push(c.id);
        break;
      }
    }
  }

  return { fixedPointIds: foundPts, fixedConstraintIds: foundConstraints };
}

/** Minimum requested drag distance (mm) before surfacing a "blocked by FIXED" toast */
const FIXED_BLOCK_NOTIFY_THRESHOLD_MM = 1.5;

/**
 * Apply a drag update to a CadDocument and report whether motion succeeded or
 * was blocked by a FIXED constraint (so the UI can display a toast once per drag).
 */
export function applyDragWithFeedback(
  doc: CadDocument,
  targets: DragTargetPoint[],
  mode: DragActionKind
): DragApplicationResult {
  const unlockedTargets = targets.filter((t) => !isPointLocked(doc, t.pointId));
  if (unlockedTargets.length === 0) {
    return { doc, moved: false, blockedByFixed: null };
  }

  let maxRequestedDist = 0;
  for (const t of unlockedTargets) {
    const cur = doc.points[t.pointId];
    if (!cur) continue;
    const d = Math.hypot(t.x - cur.x, t.y - cur.y);
    if (d > maxRequestedDist) maxRequestedDist = d;
  }

  const fixedPts = collectFixedPointIds(doc);
  const targetSet = new Set<PointId>(unlockedTargets.map((t) => t.pointId));
  const directFixedPts = unlockedTargets
    .map((t) => t.pointId)
    .filter((pid) => fixedPts.has(pid));

  const collectFixedConstraintIdsForPoints = (pts: Set<PointId>): ConstraintId[] => {
    const out: ConstraintId[] = [];
    for (const c of Object.values(doc.constraints)) {
      if (c.type !== 'FIXED') continue;
      const cPts = new Set<PointId>(c.points);
      for (const eid of c.entities) {
        for (const pid of getEntityPointIds(doc, eid)) cPts.add(pid);
      }
      for (const pid of cPts) {
        if (pts.has(pid)) {
          out.push(c.id);
          break;
        }
      }
    }
    return out;
  };

  // 1. Direct FIXED vertex drag: always blocked without running unnecessary solver iterations
  if (mode === 'VERTEX_RESIZE' && directFixedPts.length > 0) {
    const directSet = new Set<PointId>(directFixedPts);
    return {
      doc,
      moved: false,
      blockedByFixed:
        maxRequestedDist >= FIXED_BLOCK_NOTIFY_THRESHOLD_MM
          ? {
              fixedPointIds: directFixedPts,
              fixedConstraintIds: collectFixedConstraintIdsForPoints(directSet),
              reason: 'VERTEX_FIXED',
            }
          : null,
    };
  }

  if (mode === 'RIGID_MOVE') {
    let hasExternalPositionalLink = false;

    for (const c of Object.values(doc.constraints)) {
      const touchedPts = new Set<PointId>(c.points);
      for (const eid of c.entities) {
        for (const pid of getEntityPointIds(doc, eid)) {
          touchedPts.add(pid);
        }
      }

      let touchesInside = false;
      let touchesOutside = false;
      for (const pid of touchedPts) {
        if (targetSet.has(pid)) touchesInside = true;
        else touchesOutside = true;
      }

      if (!touchesInside) continue;

      if (c.type === 'FIXED') {
        for (const pid of touchedPts) {
          if (targetSet.has(pid) && !directFixedPts.includes(pid)) {
            directFixedPts.push(pid);
          }
        }
        break;
      }

      if (touchesOutside) {
        // Only cross-entity orientation/length constraints (PARALLEL, PERPENDICULAR, EQUAL)
        // where EVERY entity in the constraint is either wholly inside or wholly outside
        // targetSet are mathematically invariant under rigid translation.
        const everyEntityAtomic = c.entities.every((eid) => {
          const ePts = getEntityPointIds(doc, eid);
          if (ePts.length === 0) return true;
          const allIn = ePts.every((pid) => targetSet.has(pid));
          const allOut = ePts.every((pid) => !targetSet.has(pid));
          return allIn || allOut;
        });

        const translationInvariantType =
          c.type === 'PARALLEL' || c.type === 'PERPENDICULAR' || c.type === 'EQUAL';

        if (!translationInvariantType || !everyEntityAtomic) {
          hasExternalPositionalLink = true;
        }
      }
    }

    // If any point in the rigidly moved selection is anchored by FIXED, do not stretch
    // the remaining vertices away from the fixed anchor (preserves pure Move-only contract).
    if (directFixedPts.length > 0) {
      const directSet = new Set<PointId>(directFixedPts);
      return {
        doc,
        moved: false,
        blockedByFixed:
          maxRequestedDist >= FIXED_BLOCK_NOTIFY_THRESHOLD_MM
            ? {
                fixedPointIds: directFixedPts,
                fixedConstraintIds: collectFixedConstraintIdsForPoints(directSet),
                reason: 'RIGID_MOVE_ANCHORED',
              }
            : null,
      };
    }

    // Free rigid component (e.g., freshly drawn or box-selected rectangle, group, standalone line/circle):
    // Translate directly to exact target coordinates — zero solver lag and 0.000000mm size change!
    if (!hasExternalPositionalLink) {
      const nextPoints = { ...doc.points };
      for (const t of unlockedTargets) {
        const pt = nextPoints[t.pointId];
        if (pt) {
          nextPoints[t.pointId] = { ...pt, x: t.x, y: t.y };
        }
      }
      return {
        doc: {
          ...doc,
          points: nextPoints,
        },
        moved: maxRequestedDist > 1e-6,
        blockedByFixed: null,
      };
    }
  }

  // Solver-driven drag for EDGE_NORMAL_RESIZE, VERTEX_RESIZE, or externally linked shapes
  const res = solveDocument(doc, {
    maxIterations: 22,
    softPulls: unlockedTargets.map((t) => ({ ...t, weight: 0.08 })),
  });

  // Check actual displacement across dragged points to detect immobilization by a FIXED anchor.
  // Because drag softPulls have finite weight (0.08 vs hard constraint weight 1.0), an immobilized
  // point can exhibit ~0.6%–3% elastic compliance during a large drag; treat displacement under
  // max(0.05mm, 8% of requested drag) as immobilized and snap cleanly back to original `doc`.
  let maxActualDist = 0;
  for (const t of unlockedTargets) {
    const before = doc.points[t.pointId];
    const after = res.points[t.pointId];
    if (!before || !after) continue;
    const d = Math.hypot(after.x - before.x, after.y - before.y);
    if (d > maxActualDist) maxActualDist = d;
  }

  const isImmobilized =
    maxRequestedDist > 1e-4 &&
    maxActualDist < Math.max(0.05, maxRequestedDist * 0.08);

  if (isImmobilized) {
    const reachable =
      directFixedPts.length > 0
        ? {
            fixedPointIds: directFixedPts,
            fixedConstraintIds: collectFixedConstraintIdsForPoints(new Set(directFixedPts)),
          }
        : findReachableFixedAnchors(doc, targetSet, fixedPts);

    if (reachable.fixedPointIds.length > 0) {
      const reason: FixedDragBlockInfo['reason'] =
        mode === 'RIGID_MOVE'
          ? 'RIGID_MOVE_ANCHORED'
          : mode === 'EDGE_NORMAL_RESIZE'
            ? 'EDGE_FIXED'
            : 'VERTEX_FIXED';
      return {
        doc,
        moved: false,
        blockedByFixed:
          maxRequestedDist >= FIXED_BLOCK_NOTIFY_THRESHOLD_MM
            ? {
                fixedPointIds: reachable.fixedPointIds,
                fixedConstraintIds: reachable.fixedConstraintIds,
                reason,
              }
            : null,
      };
    }
  }

  return {
    doc: {
      ...doc,
      points: res.points,
      entities: res.entities,
    },
    moved: maxActualDist > 1e-6,
    blockedByFixed: null,
  };
}

/**
 * Convenience wrapper returning only the updated CadDocument.
 */
export function applyDragToDocument(
  doc: CadDocument,
  targets: DragTargetPoint[],
  mode: DragActionKind
): CadDocument {
  return applyDragWithFeedback(doc, targets, mode).doc;
}
