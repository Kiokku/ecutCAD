/**
 * Pure geometric CAD marquee (box) selection engine.
 *
 * Follows standard mechanical CAD (AutoCAD / SolidWorks) dual-mode convention:
 * - Left-to-Right drag (`WINDOW`): selects entities completely contained inside the box.
 * - Right-to-Left drag (`CROSSING`): selects entities contained inside OR intersecting the box.
 */

import { isEntityLocked, isEntityVisible } from './layers';
import { Vec2 } from './math';
import { ArcEntity, CadDocument, CadEntity, CircleEntity, EntityId, LineEntity } from './types';

export type MarqueeMode = 'WINDOW' | 'CROSSING';

export interface WorldRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface MarqueeSelectionResult {
  mode: MarqueeMode;
  rect: WorldRect;
  entityIds: EntityId[];
}

const EPS = 1e-6;

export function normalizeWorldRect(a: Vec2, b: Vec2): WorldRect {
  return {
    minX: Math.min(a.x, b.x),
    minY: Math.min(a.y, b.y),
    maxX: Math.max(a.x, b.x),
    maxY: Math.max(a.y, b.y),
  };
}

export function isPointInRect(p: Vec2, r: WorldRect, eps = EPS): boolean {
  return (
    p.x >= r.minX - eps &&
    p.x <= r.maxX + eps &&
    p.y >= r.minY - eps &&
    p.y <= r.maxY + eps
  );
}

/**
 * Exact Liang-Barsky segment vs axis-aligned bounding box intersection test.
 */
export function segmentIntersectsRect(p1: Vec2, p2: Vec2, r: WorldRect): boolean {
  if (isPointInRect(p1, r) || isPointInRect(p2, r)) return true;

  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  let t0 = 0;
  let t1 = 1;

  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) {
      return q >= -EPS;
    }
    const t = q / p;
    if (p < 0) {
      if (t > t1 + EPS) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0 - EPS) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };

  if (!clip(-dx, p1.x - r.minX)) return false;
  if (!clip(dx, r.maxX - p1.x)) return false;
  if (!clip(-dy, p1.y - r.minY)) return false;
  if (!clip(dy, r.maxY - p1.y)) return false;

  return t0 <= t1 + EPS;
}

/**
 * Normalize angle to [0, 2*PI).
 */
function normAngle(rad: number): number {
  const twoPi = Math.PI * 2;
  return ((rad % twoPi) + twoPi) % twoPi;
}

/**
 * Determine whether `angle` lies on the swept arc from `startAng` to `endAng` with winding `ccw`.
 */
function isAngleOnArc(angle: number, startAng: number, endAng: number, ccw: boolean): boolean {
  const twoPi = Math.PI * 2;
  const a = normAngle(angle);
  const s = normAngle(startAng);
  const e = normAngle(endAng);

  if (ccw) {
    const sweep = (e - s + twoPi) % twoPi;
    const rel = (a - s + twoPi) % twoPi;
    return rel <= sweep + 1e-5 || rel >= twoPi - 1e-5;
  } else {
    const sweep = (s - e + twoPi) % twoPi;
    const rel = (s - a + twoPi) % twoPi;
    return rel <= sweep + 1e-5 || rel >= twoPi - 1e-5;
  }
}

/**
 * Compute the exact axis-aligned bounding box of an ARC entity (checking endpoints + cardinal extremes).
 */
function computeArcBounds(center: Vec2, p1: Vec2, p2: Vec2, radius: number, ccw: boolean): WorldRect {
  let minX = Math.min(p1.x, p2.x);
  let maxX = Math.max(p1.x, p2.x);
  let minY = Math.min(p1.y, p2.y);
  let maxY = Math.max(p1.y, p2.y);

  const startAng = Math.atan2(p1.y - center.y, p1.x - center.x);
  const endAng = Math.atan2(p2.y - center.y, p2.x - center.x);

  const cardinals = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
  for (const ang of cardinals) {
    if (isAngleOnArc(ang, startAng, endAng, ccw)) {
      const px = center.x + Math.cos(ang) * radius;
      const py = center.y + Math.sin(ang) * radius;
      minX = Math.min(minX, px);
      maxX = Math.max(maxX, px);
      minY = Math.min(minY, py);
      maxY = Math.max(maxY, py);
    }
  }

  return { minX, minY, maxX, maxY };
}

/**
 * Check if a line segment `(s1, s2)` intersects an arc centered at `center` with radius `r`.
 */
function segmentIntersectsArc(
  s1: Vec2,
  s2: Vec2,
  center: Vec2,
  r: number,
  startAng: number,
  endAng: number,
  ccw: boolean
): boolean {
  const dx = s2.x - s1.x;
  const dy = s2.y - s1.y;
  const fx = s1.x - center.x;
  const fy = s1.y - center.y;

  const a = dx * dx + dy * dy;
  if (a < 1e-12) return false;
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - r * r;
  const disc = b * b - 4 * a * c;
  if (disc < -1e-6) return false;

  const sqrtDisc = Math.sqrt(Math.max(0, disc));
  const ts = [(-b - sqrtDisc) / (2 * a), (-b + sqrtDisc) / (2 * a)];

  for (const t of ts) {
    if (t >= -1e-5 && t <= 1 + 1e-5) {
      const ix = s1.x + t * dx;
      const iy = s1.y + t * dy;
      const ang = Math.atan2(iy - center.y, ix - center.x);
      if (isAngleOnArc(ang, startAng, endAng, ccw)) {
        return true;
      }
    }
  }
  return false;
}

export function isLineMatchedByRect(
  p1: Vec2,
  p2: Vec2,
  rect: WorldRect,
  mode: MarqueeMode
): boolean {
  if (mode === 'WINDOW') {
    return isPointInRect(p1, rect) && isPointInRect(p2, rect);
  }
  return segmentIntersectsRect(p1, p2, rect);
}

export function isCircleMatchedByRect(
  center: Vec2,
  radius: number,
  rect: WorldRect,
  mode: MarqueeMode
): boolean {
  if (mode === 'WINDOW') {
    return (
      center.x - radius >= rect.minX - EPS &&
      center.x + radius <= rect.maxX + EPS &&
      center.y - radius >= rect.minY - EPS &&
      center.y + radius <= rect.maxY + EPS
    );
  }

  // Exact circle-circumference vs AABB test:
  // Selected iff circumference touches or lies inside rect (a tiny box inside the hollow center does NOT match).
  const nearX = Math.max(rect.minX, Math.min(center.x, rect.maxX));
  const nearY = Math.max(rect.minY, Math.min(center.y, rect.maxY));
  const minDistSq = (center.x - nearX) ** 2 + (center.y - nearY) ** 2;
  const rSq = radius * radius;
  if (minDistSq > rSq + EPS) return false;

  const farX = Math.max(Math.abs(center.x - rect.minX), Math.abs(center.x - rect.maxX));
  const farY = Math.max(Math.abs(center.y - rect.minY), Math.abs(center.y - rect.maxY));
  const maxDistSq = farX * farX + farY * farY;
  return maxDistSq >= rSq - EPS;
}

export function isArcMatchedByRect(
  center: Vec2,
  p1: Vec2,
  p2: Vec2,
  radius: number,
  ccw: boolean,
  rect: WorldRect,
  mode: MarqueeMode
): boolean {
  if (mode === 'WINDOW') {
    const b = computeArcBounds(center, p1, p2, radius, ccw);
    return (
      b.minX >= rect.minX - EPS &&
      b.maxX <= rect.maxX + EPS &&
      b.minY >= rect.minY - EPS &&
      b.maxY <= rect.maxY + EPS
    );
  }

  // CROSSING: either endpoint inside rect, or any rect edge intersects the swept arc
  if (isPointInRect(p1, rect) || isPointInRect(p2, rect)) return true;

  const startAng = Math.atan2(p1.y - center.y, p1.x - center.x);
  const endAng = Math.atan2(p2.y - center.y, p2.x - center.x);

  const corners: [Vec2, Vec2][] = [
    [
      { x: rect.minX, y: rect.minY },
      { x: rect.maxX, y: rect.minY },
    ],
    [
      { x: rect.maxX, y: rect.minY },
      { x: rect.maxX, y: rect.maxY },
    ],
    [
      { x: rect.maxX, y: rect.maxY },
      { x: rect.minX, y: rect.maxY },
    ],
    [
      { x: rect.minX, y: rect.maxY },
      { x: rect.minX, y: rect.minY },
    ],
  ];

  for (const [e1, e2] of corners) {
    if (segmentIntersectsArc(e1, e2, center, radius, startAng, endAng, ccw)) {
      return true;
    }
  }
  return false;
}

function isEntityMatchedByRect(
  doc: CadDocument,
  entity: CadEntity,
  rect: WorldRect,
  mode: MarqueeMode
): boolean {
  if (entity.type === 'LINE') {
    const l = entity as LineEntity;
    const p1 = doc.points[l.p1];
    const p2 = doc.points[l.p2];
    if (!p1 || !p2) return false;
    return isLineMatchedByRect(p1, p2, rect, mode);
  }
  if (entity.type === 'CIRCLE') {
    const c = entity as CircleEntity;
    const center = doc.points[c.center];
    if (!center) return false;
    return isCircleMatchedByRect(center, c.radius, rect, mode);
  }
  const a = entity as ArcEntity;
  const center = doc.points[a.center];
  const p1 = doc.points[a.p1];
  const p2 = doc.points[a.p2];
  if (!center || !p1 || !p2) return false;
  return isArcMatchedByRect(center, p1, p2, a.radius, a.ccw, rect, mode);
}

/**
 * Evaluate which entities in `doc` are selected by dragging from `startWorld` to `endWorld`.
 * Left-to-right drag (`endWorld.x >= startWorld.x`) uses `WINDOW` containment mode;
 * Right-to-left drag (`endWorld.x < startWorld.x`) uses `CROSSING` intersection mode.
 */
export function computeEntitiesInMarquee(
  doc: CadDocument,
  startWorld: Vec2,
  endWorld: Vec2,
  options?: { excludeEntityIds?: EntityId[]; excludeLocked?: boolean }
): MarqueeSelectionResult {
  const mode: MarqueeMode = endWorld.x >= startWorld.x ? 'WINDOW' : 'CROSSING';
  const rect = normalizeWorldRect(startWorld, endWorld);
  const exclude = options?.excludeEntityIds ? new Set(options.excludeEntityIds) : null;
  const excludeLocked = options?.excludeLocked ?? false;

  const entityIds: EntityId[] = [];
  for (const ent of Object.values(doc.entities)) {
    if (exclude && exclude.has(ent.id)) continue;
    if (!isEntityVisible(doc, ent)) continue;
    if (excludeLocked && isEntityLocked(doc, ent)) continue;
    if (isEntityMatchedByRect(doc, ent, rect, mode)) {
      entityIds.push(ent.id);
    }
  }

  return { mode, rect, entityIds };
}

/**
 * Merge newly box-selected entities with the current selection.
 * - `additive = false`: replaces selection with `matched`.
 * - `additive = true` (Shift held): appends unique entities from `matched` into `current`.
 */
export function mergeBoxSelection(
  current: EntityId[],
  matched: EntityId[],
  additive: boolean
): EntityId[] {
  if (!additive) return [...matched];
  const next = [...current];
  const seen = new Set(current);
  for (const id of matched) {
    if (!seen.has(id)) {
      seen.add(id);
      next.push(id);
    }
  }
  return next;
}
