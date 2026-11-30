import { findGroupForEntity } from './groups';
import { isEntityLocked, isEntityVisible, isPointLocked } from './layers';
import { Vec2 } from './math';
import { solveDocument } from './solver';
import {
  CadDocument,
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

/**
 * Apply a drag update to a CadDocument while cleanly enforcing the separation
 * between RIGID_MOVE (zero size distortion) and RESIZE (solver-driven deformation).
 */
export function applyDragToDocument(
  doc: CadDocument,
  targets: DragTargetPoint[],
  mode: DragActionKind
): CadDocument {
  const unlockedTargets = targets.filter((t) => !isPointLocked(doc, t.pointId));
  if (unlockedTargets.length === 0) return doc;

  if (mode === 'RIGID_MOVE') {
    const targetSet = new Set<PointId>(unlockedTargets.map((t) => t.pointId));
    let hasFixedAnchor = false;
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
        hasFixedAnchor = true;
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
    if (hasFixedAnchor) {
      return doc;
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
        ...doc,
        points: nextPoints,
      };
    }
  }

  // Solver-driven drag for EDGE_NORMAL_RESIZE, VERTEX_RESIZE, or externally linked shapes
  const res = solveDocument(doc, {
    maxIterations: 22,
    softPulls: unlockedTargets.map((t) => ({ ...t, weight: 0.08 })),
  });
  return {
    ...doc,
    points: res.points,
    entities: res.entities,
  };
}
