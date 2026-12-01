/**
 * High-Frequency 2D CAD Sketch Editing Operations:
 * 1. TRIM (修剪): Click any segment of a LINE, CIRCLE, or ARC between intersection boundaries
 *    to remove that piece (trim end, split line into two lines, convert circle to arc, or split arc).
 * 2. EXTEND (延伸): Click near either end of a LINE or ARC to extend it smoothly to the nearest
 *    visible boundary entity (LINE, CIRCLE, or ARC).
 * 3. OFFSET (等距偏移): Offset a single LINE, CIRCLE, ARC, or a closed connected polygon contour
 *    by an exact distance `d` toward the cursor side, with optional parametric constraint binding.
 */

import {
  addArc,
  addCircle,
  addConstraintRecord,
  addLine,
  addPoint,
  cloneDocument,
  deleteEntitiesFromDoc,
} from './document';
import { isEntityLocked, isEntityVisible } from './layers';
import { intersectInfiniteLines, pointToSegmentDist, Vec2 } from './math';
import {
  ArcEntity,
  CadDocument,
  CadEntity,
  CircleEntity,
  EntityId,
  LineEntity,
  PointId,
} from './types';

const TWO_PI = Math.PI * 2;
const EPS = 1e-6;

function normalizeAngle(a: number): number {
  let r = a % TWO_PI;
  if (r < 0) r += TWO_PI;
  return r;
}

function ccwSweep(startAngle: number, endAngle: number): number {
  const s = normalizeAngle(startAngle);
  const e = normalizeAngle(endAngle);
  let sweep = e - s;
  if (sweep <= 1e-9) sweep += TWO_PI;
  return sweep;
}

function getArcAngles(doc: CadDocument, arc: ArcEntity): { start: number; end: number; sweep: number } | null {
  const c = doc.points[arc.center];
  const p1 = doc.points[arc.p1];
  const p2 = doc.points[arc.p2];
  if (!c || !p1 || !p2) return null;
  const a1 = normalizeAngle(Math.atan2(p1.y - c.y, p1.x - c.x));
  const a2 = normalizeAngle(Math.atan2(p2.y - c.y, p2.x - c.x));
  const start = arc.ccw ? a1 : a2;
  const end = arc.ccw ? a2 : a1;
  return { start, end, sweep: ccwSweep(start, end) };
}

function isAngleOnArc(angle: number, start: number, sweep: number, tol = 1e-5): boolean {
  const delta = normalizeAngle(angle - start);
  return delta <= sweep + tol || delta >= TWO_PI - tol;
}

function distPointToEntity(doc: CadDocument, pt: Vec2, ent: CadEntity): number {
  if (ent.type === 'LINE') {
    const a = doc.points[ent.p1];
    const b = doc.points[ent.p2];
    if (!a || !b) return Infinity;
    return pointToSegmentDist(pt, a, b);
  }
  if (ent.type === 'CIRCLE') {
    const c = doc.points[ent.center];
    if (!c) return Infinity;
    return Math.abs(Math.hypot(pt.x - c.x, pt.y - c.y) - ent.radius);
  }
  const c = doc.points[ent.center];
  const ang = getArcAngles(doc, ent);
  if (!c || !ang) return Infinity;
  const theta = normalizeAngle(Math.atan2(pt.y - c.y, pt.x - c.x));
  if (isAngleOnArc(theta, ang.start, ang.sweep, 0.02)) {
    return Math.abs(Math.hypot(pt.x - c.x, pt.y - c.y) - ent.radius);
  }
  const p1 = doc.points[ent.p1];
  const p2 = doc.points[ent.p2];
  return Math.min(
    Math.hypot(pt.x - p1.x, pt.y - p1.y),
    Math.hypot(pt.x - p2.x, pt.y - p2.y)
  );
}

// ============================================================================
// Exact Pairwise Geometric Intersection Solvers
// ============================================================================

function intersectInfiniteLineWithCircle(
  a: Vec2,
  b: Vec2,
  center: Vec2,
  radius: number
): Array<{ pt: Vec2; t: number; angle: number }> {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return [];

  const fx = a.x - center.x;
  const fy = a.y - center.y;
  const B = 2 * (fx * dx + fy * dy);
  const C = fx * fx + fy * fy - radius * radius;
  const disc = B * B - 4 * lenSq * C;
  if (disc < -1e-7) return [];

  const out: Array<{ pt: Vec2; t: number; angle: number }> = [];
  const sqrtDisc = Math.sqrt(Math.max(0, disc));
  const ts = sqrtDisc < 1e-7 ? [-B / (2 * lenSq)] : [(-B - sqrtDisc) / (2 * lenSq), (-B + sqrtDisc) / (2 * lenSq)];
  for (const t of ts) {
    const pt = { x: a.x + t * dx, y: a.y + t * dy };
    const angle = normalizeAngle(Math.atan2(pt.y - center.y, pt.x - center.x));
    out.push({ pt, t, angle });
  }
  return out;
}

function intersectCircleWithCircle(
  c1: Vec2,
  r1: number,
  c2: Vec2,
  r2: number
): Vec2[] {
  const dx = c2.x - c1.x;
  const dy = c2.y - c1.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-7 || d > r1 + r2 + 1e-5 || d < Math.abs(r1 - r2) - 1e-5) return [];

  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const hSq = r1 * r1 - a * a;
  if (hSq < -1e-6) return [];
  const h = Math.sqrt(Math.max(0, hSq));
  const xm = c1.x + (a * dx) / d;
  const ym = c1.y + (a * dy) / d;
  if (h < 1e-6) {
    return [{ x: xm, y: ym }];
  }
  const rx = (-dy * h) / d;
  const ry = (dx * h) / d;
  return [
    { x: xm + rx, y: ym + ry },
    { x: xm - rx, y: ym - ry },
  ];
}

/**
 * Find all intersection points lying ON both target entity `target` and boundary entity `other`.
 * When `extendTarget` is true, `target` is treated as infinite (infinite line or full circle)
 * while `other` remains bounded to its actual segment/arc!
 */
function intersectEntities(
  doc: CadDocument,
  target: CadEntity,
  other: CadEntity,
  extendTarget = false
): Vec2[] {
  const pts: Vec2[] = [];

  if (target.type === 'LINE') {
    const a1 = doc.points[target.p1];
    const a2 = doc.points[target.p2];
    if (!a1 || !a2) return [];

    if (other.type === 'LINE') {
      const b1 = doc.points[other.p1];
      const b2 = doc.points[other.p2];
      if (!b1 || !b2) return [];
      const hit = intersectInfiniteLines(a1, a2, b1, b2);
      if (!hit) return [];
      const onTarget = extendTarget || (hit.tA >= -1e-5 && hit.tA <= 1 + 1e-5);
      const onOther = hit.tB >= -1e-5 && hit.tB <= 1 + 1e-5;
      if (onTarget && onOther) pts.push({ x: hit.x, y: hit.y });
    } else {
      const oc = doc.points[other.center];
      if (!oc) return [];
      const otherArc = other.type === 'ARC' ? getArcAngles(doc, other) : null;
      for (const h of intersectInfiniteLineWithCircle(a1, a2, oc, other.radius)) {
        const onTarget = extendTarget || (h.t >= -1e-5 && h.t <= 1 + 1e-5);
        const onOther = !otherArc || isAngleOnArc(h.angle, otherArc.start, otherArc.sweep, 1e-4);
        if (onTarget && onOther) pts.push(h.pt);
      }
    }
    return pts;
  }

  // Target is CIRCLE or ARC
  const tc = doc.points[target.center];
  if (!tc) return [];
  const targetArc = target.type === 'ARC' ? getArcAngles(doc, target) : null;

  if (other.type === 'LINE') {
    const b1 = doc.points[other.p1];
    const b2 = doc.points[other.p2];
    if (!b1 || !b2) return [];
    for (const h of intersectInfiniteLineWithCircle(b1, b2, tc, target.radius)) {
      const onOther = h.t >= -1e-5 && h.t <= 1 + 1e-5;
      const onTarget =
        extendTarget || !targetArc || isAngleOnArc(h.angle, targetArc.start, targetArc.sweep, 1e-4);
      if (onOther && onTarget) pts.push(h.pt);
    }
    return pts;
  }

  const oc = doc.points[other.center];
  if (!oc) return [];
  const otherArc = other.type === 'ARC' ? getArcAngles(doc, other) : null;
  for (const p of intersectCircleWithCircle(tc, target.radius, oc, other.radius)) {
    const tAng = normalizeAngle(Math.atan2(p.y - tc.y, p.x - tc.x));
    const oAng = normalizeAngle(Math.atan2(p.y - oc.y, p.x - oc.x));
    const onTarget =
      extendTarget || !targetArc || isAngleOnArc(tAng, targetArc.start, targetArc.sweep, 1e-4);
    const onOther = !otherArc || isAngleOnArc(oAng, otherArc.start, otherArc.sweep, 1e-4);
    if (onTarget && onOther) pts.push(p);
  }
  return pts;
}

function findClosestVisibleUnlockedEntity(
  doc: CadDocument,
  pt: Vec2,
  tolerance: number
): { entity: CadEntity; dist: number } | null {
  let best: { entity: CadEntity; dist: number } | null = null;
  for (const ent of Object.values(doc.entities)) {
    if (!isEntityVisible(doc, ent)) continue;
    const d = distPointToEntity(doc, pt, ent);
    if (d <= tolerance && (!best || d < best.dist)) {
      best = { entity: ent, dist: d };
    }
  }
  return best;
}

function deduplicateSortedNumbers(vals: number[], eps = 1e-4): number[] {
  const sorted = [...vals].sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of sorted) {
    if (out.length === 0 || Math.abs(v - out[out.length - 1]) > eps) {
      out.push(v);
    }
  }
  return out;
}

// ============================================================================
// 1. TRIM (修剪)
// ============================================================================

export type TrimPreview =
  | {
      kind: 'LINE';
      targetEntityId: EntityId;
      /** Segment that will be removed (highlighted in red dashed on canvas) */
      removeStart: Vec2;
      removeEnd: Vec2;
      /** Remaining pieces (0, 1, or 2) */
      keepSegments: Array<{ start: Vec2; end: Vec2; keepP1?: boolean; keepP2?: boolean }>;
    }
  | {
      kind: 'ARC_OR_CIRCLE';
      targetEntityId: EntityId;
      center: Vec2;
      radius: number;
      /** Angle span [removeStartAngle, removeEndAngle] CCW that will be removed */
      removeStartAngle: number;
      removeEndAngle: number;
      keepArcs: Array<{ startAngle: number; endAngle: number }>;
    };

export function computeTrimPreview(
  doc: CadDocument,
  clickPt: Vec2,
  tolerance = 8
): TrimPreview | null {
  const hit = findClosestVisibleUnlockedEntity(doc, clickPt, tolerance);
  if (!hit) return null;
  const target = hit.entity;
  if (isEntityLocked(doc, target)) return null;

  const boundaries = Object.values(doc.entities).filter(
    (e) => e.id !== target.id && isEntityVisible(doc, e)
  );

  if (target.type === 'LINE') {
    const a = doc.points[target.p1];
    const b = doc.points[target.p2];
    if (!a || !b) return null;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-8) return null;

    const rawTs: number[] = [0, 1];
    for (const other of boundaries) {
      for (const ip of intersectEntities(doc, target, other, false)) {
        const t = ((ip.x - a.x) * dx + (ip.y - a.y) * dy) / lenSq;
        if (t > 1e-4 && t < 1 - 1e-4) {
          rawTs.push(t);
        }
      }
    }
    const ts = deduplicateSortedNumbers(rawTs, 1e-4);
    if (ts.length < 3) {
      // No interior intersection; cannot partial-trim
      return null;
    }

    const clickT = Math.max(0, Math.min(1, ((clickPt.x - a.x) * dx + (clickPt.y - a.y) * dy) / lenSq));
    let segIdx = 0;
    for (let i = 0; i < ts.length - 1; i++) {
      if (clickT >= ts[i] - 1e-5 && clickT <= ts[i + 1] + 1e-5) {
        segIdx = i;
        break;
      }
    }

    const tLow = ts[segIdx];
    const tHigh = ts[segIdx + 1];
    const ptAt = (t: number): Vec2 => ({ x: a.x + t * dx, y: a.y + t * dy });

    const keepSegments: Array<{ start: Vec2; end: Vec2; keepP1?: boolean; keepP2?: boolean }> = [];
    if (tLow > 1e-4) {
      keepSegments.push({ start: ptAt(0), end: ptAt(tLow), keepP1: true, keepP2: false });
    }
    if (tHigh < 1 - 1e-4) {
      keepSegments.push({ start: ptAt(tHigh), end: ptAt(1), keepP1: false, keepP2: true });
    }

    return {
      kind: 'LINE',
      targetEntityId: target.id,
      removeStart: ptAt(tLow),
      removeEnd: ptAt(tHigh),
      keepSegments,
    };
  }

  if (target.type === 'CIRCLE') {
    const c = doc.points[target.center];
    if (!c) return null;
    const rawAngles: number[] = [];
    for (const other of boundaries) {
      for (const ip of intersectEntities(doc, target, other, false)) {
        rawAngles.push(normalizeAngle(Math.atan2(ip.y - c.y, ip.x - c.x)));
      }
    }
    const angles = deduplicateSortedNumbers(rawAngles, 1e-3);
    // Deduplicate wrap-around near 0 and 2*PI
    if (angles.length >= 2 && TWO_PI - angles[angles.length - 1] + angles[0] < 1e-3) {
      angles.pop();
    }
    if (angles.length < 2) return null;

    const clickAng = normalizeAngle(Math.atan2(clickPt.y - c.y, clickPt.x - c.x));
    let sectorIdx = angles.length - 1;
    for (let i = 0; i < angles.length - 1; i++) {
      if (clickAng >= angles[i] && clickAng <= angles[i + 1]) {
        sectorIdx = i;
        break;
      }
    }
    const remStart = angles[sectorIdx];
    const remEnd = angles[(sectorIdx + 1) % angles.length];

    return {
      kind: 'ARC_OR_CIRCLE',
      targetEntityId: target.id,
      center: { x: c.x, y: c.y },
      radius: target.radius,
      removeStartAngle: remStart,
      removeEndAngle: remEnd,
      keepArcs: [{ startAngle: remEnd, endAngle: remStart }],
    };
  }

  // ARC trim
  const c = doc.points[target.center];
  const arcInfo = getArcAngles(doc, target);
  if (!c || !arcInfo) return null;

  const rawDeltas: number[] = [0, arcInfo.sweep];
  for (const other of boundaries) {
    for (const ip of intersectEntities(doc, target, other, false)) {
      const a = normalizeAngle(Math.atan2(ip.y - c.y, ip.x - c.x));
      const d = normalizeAngle(a - arcInfo.start);
      if (d > 1e-3 && d < arcInfo.sweep - 1e-3) {
        rawDeltas.push(d);
      }
    }
  }
  const deltas = deduplicateSortedNumbers(rawDeltas, 1e-3);
  if (deltas.length < 3) return null;

  const clickDelta = normalizeAngle(
    normalizeAngle(Math.atan2(clickPt.y - c.y, clickPt.x - c.x)) - arcInfo.start
  );
  let segIdx = 0;
  for (let i = 0; i < deltas.length - 1; i++) {
    if (clickDelta >= deltas[i] - 1e-3 && clickDelta <= deltas[i + 1] + 1e-3) {
      segIdx = i;
      break;
    }
  }
  const dLow = deltas[segIdx];
  const dHigh = deltas[segIdx + 1];
  const keepArcs: Array<{ startAngle: number; endAngle: number }> = [];
  if (dLow > 1e-3) {
    keepArcs.push({
      startAngle: arcInfo.start,
      endAngle: normalizeAngle(arcInfo.start + dLow),
    });
  }
  if (dHigh < arcInfo.sweep - 1e-3) {
    keepArcs.push({
      startAngle: normalizeAngle(arcInfo.start + dHigh),
      endAngle: arcInfo.end,
    });
  }

  return {
    kind: 'ARC_OR_CIRCLE',
    targetEntityId: target.id,
    center: { x: c.x, y: c.y },
    radius: target.radius,
    removeStartAngle: normalizeAngle(arcInfo.start + dLow),
    removeEndAngle: normalizeAngle(arcInfo.start + dHigh),
    keepArcs,
  };
}

export interface SketchEditResult {
  ok: boolean;
  doc: CadDocument;
  createdEntityIds: EntityId[];
  message: string;
}

function findOrCreatePointNear(doc: CadDocument, pt: Vec2, snapTol = 0.05): PointId {
  for (const existing of Object.values(doc.points)) {
    if (Math.hypot(existing.x - pt.x, existing.y - pt.y) <= snapTol) {
      return existing.id;
    }
  }
  return addPoint(doc, pt.x, pt.y);
}

export function applyTrimAtPoint(
  doc: CadDocument,
  clickPt: Vec2,
  tolerance = 8
): SketchEditResult {
  const hit = findClosestVisibleUnlockedEntity(doc, clickPt, tolerance);
  if (!hit) {
    return { ok: false, doc, createdEntityIds: [], message: '请点击需要修剪的直线、圆或圆弧段。' };
  }
  if (isEntityLocked(doc, hit.entity)) {
    return { ok: false, doc, createdEntityIds: [], message: '目标图元位于已锁定图层，无法修剪。' };
  }

  const preview = computeTrimPreview(doc, clickPt, tolerance);
  if (!preview) {
    return {
      ok: false,
      doc,
      createdEntityIds: [],
      message: '该图元上没有足够的其他图元交点边界，无法执行修剪（可直接删除）。',
    };
  }

  const origEnt = doc.entities[preview.targetEntityId];
  const origLayer = origEnt.layer;
  const origConstruction = Boolean(origEnt.construction);
  const createdIds: EntityId[] = [];

  if (preview.kind === 'LINE' && origEnt.type === 'LINE') {
    if (preview.keepSegments.length === 1) {
      // Shorten the existing line in place (preserves its ID & orientation constraints!)
      const seg = preview.keepSegments[0];
      const next = cloneDocument(doc);
      const line = next.entities[origEnt.id] as LineEntity;
      if (seg.keepP1 && !seg.keepP2) {
        const newEndId = findOrCreatePointNear(next, seg.end);
        line.p2 = newEndId;
      } else if (!seg.keepP1 && seg.keepP2) {
        const newStartId = findOrCreatePointNear(next, seg.start);
        line.p1 = newStartId;
      }
      // Remove length constraint on trimmed line since length deliberately changed
      for (const [cid, c] of Object.entries(next.constraints)) {
        if (c.type === 'DISTANCE' && c.entities.length === 1 && c.entities[0] === origEnt.id) {
          delete next.constraints[cid];
        }
      }
      return {
        ok: true,
        doc: next,
        createdEntityIds: [origEnt.id],
        message: `已修剪直线 ${origEnt.id} 至交点边界。`,
      };
    }

    // Middle section removed -> split into 2 lines
    const next = deleteEntitiesFromDoc(doc, [origEnt.id]);
    for (const seg of preview.keepSegments) {
      const p1 = findOrCreatePointNear(next, seg.start);
      const p2 = findOrCreatePointNear(next, seg.end);
      const added = addLine(next, p1, p2, origLayer, origConstruction);
      createdIds.push(added.id);
    }
    return {
      ok: true,
      doc: next,
      createdEntityIds: createdIds,
      message: `已修剪并打断直线 ${origEnt.id}，保留 ${createdIds.length} 段。`,
    };
  }

  if (preview.kind === 'ARC_OR_CIRCLE') {
    const next = deleteEntitiesFromDoc(doc, [origEnt.id]);
    const centerId = findOrCreatePointNear(next, preview.center);
    for (const arcSeg of preview.keepArcs) {
      const p1Pt = {
        x: preview.center.x + preview.radius * Math.cos(arcSeg.startAngle),
        y: preview.center.y + preview.radius * Math.sin(arcSeg.startAngle),
      };
      const p2Pt = {
        x: preview.center.x + preview.radius * Math.cos(arcSeg.endAngle),
        y: preview.center.y + preview.radius * Math.sin(arcSeg.endAngle),
      };
      const p1Id = findOrCreatePointNear(next, p1Pt);
      const p2Id = findOrCreatePointNear(next, p2Pt);
      const added = addArc(
        next,
        centerId,
        p1Id,
        p2Id,
        preview.radius,
        true,
        origLayer,
        origConstruction
      );
      createdIds.push(added.id);
    }
    return {
      ok: true,
      doc: next,
      createdEntityIds: createdIds,
      message: `已修剪${origEnt.type === 'CIRCLE' ? '圆' : '圆弧'} ${origEnt.id}，生成 ${createdIds.length} 段圆弧。`,
    };
  }

  return { ok: false, doc, createdEntityIds: [], message: '修剪失败。' };
}

// ============================================================================
// 2. EXTEND (延伸)
// ============================================================================

export type ExtendPreview =
  | {
      kind: 'LINE';
      targetEntityId: EntityId;
      endpointToMove: 'p1' | 'p2';
      fromPt: Vec2;
      toPt: Vec2;
    }
  | {
      kind: 'ARC';
      targetEntityId: EntityId;
      endpointToMove: 'p1' | 'p2';
      center: Vec2;
      radius: number;
      extStartAngle: number;
      extEndAngle: number;
      toPt: Vec2;
    };

export function computeExtendPreview(
  doc: CadDocument,
  clickPt: Vec2,
  tolerance = 8
): ExtendPreview | null {
  const hit = findClosestVisibleUnlockedEntity(doc, clickPt, tolerance);
  if (!hit) return null;
  const target = hit.entity;
  if (isEntityLocked(doc, target) || target.type === 'CIRCLE') return null;

  const boundaries = Object.values(doc.entities).filter(
    (e) => e.id !== target.id && isEntityVisible(doc, e)
  );

  if (target.type === 'LINE') {
    const a = doc.points[target.p1];
    const b = doc.points[target.p2];
    if (!a || !b) return null;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-8) return null;

    const clickT = ((clickPt.x - a.x) * dx + (clickPt.y - a.y) * dy) / lenSq;
    const extendP2 = clickT >= 0.5;

    let bestT: number | null = null;
    let bestPt: Vec2 | null = null;

    for (const other of boundaries) {
      for (const ip of intersectEntities(doc, target, other, true)) {
        const t = ((ip.x - a.x) * dx + (ip.y - a.y) * dy) / lenSq;
        if (extendP2) {
          if (t > 1 + 1e-3 && (bestT === null || t < bestT)) {
            bestT = t;
            bestPt = ip;
          }
        } else {
          if (t < -1e-3 && (bestT === null || t > bestT)) {
            bestT = t;
            bestPt = ip;
          }
        }
      }
    }

    if (!bestPt) return null;
    return {
      kind: 'LINE',
      targetEntityId: target.id,
      endpointToMove: extendP2 ? 'p2' : 'p1',
      fromPt: extendP2 ? { x: b.x, y: b.y } : { x: a.x, y: a.y },
      toPt: bestPt,
    };
  }

  // ARC extend
  const c = doc.points[target.center];
  const arcInfo = getArcAngles(doc, target);
  if (!c || !arcInfo) return null;

  const clickAng = normalizeAngle(Math.atan2(clickPt.y - c.y, clickPt.x - c.x));
  const clickDelta = normalizeAngle(clickAng - arcInfo.start);
  const extendEnd = clickDelta >= arcInfo.sweep * 0.5;
  const remainingGap = TWO_PI - arcInfo.sweep;

  let bestGap: number | null = null;
  let bestAng: number | null = null;
  let bestPt: Vec2 | null = null;

  for (const other of boundaries) {
    for (const ip of intersectEntities(doc, target, other, true)) {
      const a = normalizeAngle(Math.atan2(ip.y - c.y, ip.x - c.x));
      if (isAngleOnArc(a, arcInfo.start, arcInfo.sweep, 1e-3)) continue;
      if (extendEnd) {
        const gap = normalizeAngle(a - arcInfo.end);
        if (gap > 1e-3 && gap < remainingGap - 1e-3 && (bestGap === null || gap < bestGap)) {
          bestGap = gap;
          bestAng = a;
          bestPt = ip;
        }
      } else {
        const gap = normalizeAngle(arcInfo.start - a);
        if (gap > 1e-3 && gap < remainingGap - 1e-3 && (bestGap === null || gap < bestGap)) {
          bestGap = gap;
          bestAng = a;
          bestPt = ip;
        }
      }
    }
  }

  if (bestPt === null || bestAng === null) return null;
  const endpointToMove: 'p1' | 'p2' = extendEnd
    ? target.ccw
      ? 'p2'
      : 'p1'
    : target.ccw
    ? 'p1'
    : 'p2';

  return {
    kind: 'ARC',
    targetEntityId: target.id,
    endpointToMove,
    center: { x: c.x, y: c.y },
    radius: target.radius,
    extStartAngle: extendEnd ? arcInfo.end : bestAng,
    extEndAngle: extendEnd ? bestAng : arcInfo.start,
    toPt: bestPt,
  };
}

export function applyExtendAtPoint(
  doc: CadDocument,
  clickPt: Vec2,
  tolerance = 8
): SketchEditResult {
  const hit = findClosestVisibleUnlockedEntity(doc, clickPt, tolerance);
  if (!hit) {
    return { ok: false, doc, createdEntityIds: [], message: '请点击需要延伸的直线或圆弧端附近。' };
  }
  if (isEntityLocked(doc, hit.entity)) {
    return { ok: false, doc, createdEntityIds: [], message: '目标图元位于已锁定图层，无法延伸。' };
  }
  if (hit.entity.type === 'CIRCLE') {
    return { ok: false, doc, createdEntityIds: [], message: '封闭整圆无需延伸，请选择直线或圆弧。' };
  }

  const preview = computeExtendPreview(doc, clickPt, tolerance);
  if (!preview) {
    return {
      ok: false,
      doc,
      createdEntityIds: [],
      message: '沿该延伸方向未找到可相交的可见边界图元。',
    };
  }

  const next = cloneDocument(doc);
  const ent = next.entities[preview.targetEntityId];
  const newPtId = findOrCreatePointNear(next, preview.toPt);

  if (ent.type === 'LINE') {
    if (preview.endpointToMove === 'p1') ent.p1 = newPtId;
    else ent.p2 = newPtId;
    for (const [cid, c] of Object.entries(next.constraints)) {
      if (c.type === 'DISTANCE' && c.entities.length === 1 && c.entities[0] === ent.id) {
        delete next.constraints[cid];
      }
    }
    return {
      ok: true,
      doc: next,
      createdEntityIds: [ent.id],
      message: `已将直线 ${ent.id} 延伸至边界交点。`,
    };
  }

  if (ent.type === 'ARC') {
    if (preview.endpointToMove === 'p1') ent.p1 = newPtId;
    else ent.p2 = newPtId;
    return {
      ok: true,
      doc: next,
      createdEntityIds: [ent.id],
      message: `已将圆弧 ${ent.id} 延伸至边界交点。`,
    };
  }

  return { ok: false, doc, createdEntityIds: [], message: '延伸失败。' };
}

// ============================================================================
// 3. OFFSET (等距偏移 — Single Entity & Closed Polygon Contour)
// ============================================================================

export type OffsetPreviewItem =
  | { kind: 'LINE'; p1: Vec2; p2: Vec2 }
  | { kind: 'CIRCLE'; center: Vec2; radius: number }
  | { kind: 'ARC'; center: Vec2; radius: number; startAngle: number; endAngle: number; ccw: boolean };

export interface OffsetPreview {
  sourceEntityIds: EntityId[];
  items: OffsetPreviewItem[];
  isClosedContour: boolean;
  sideSign: 1 | -1;
}

/**
 * Trace a closed loop of LINE entities connected by shared PointIds starting at `startLineId`.
 * Returns ordered directed segments if a clean simple closed polygon loop is found, else null.
 */
function traceClosedLineLoop(
  doc: CadDocument,
  startLineId: EntityId
): Array<{ lineId: EntityId; fromPid: PointId; toPid: PointId }> | null {
  const startEnt = doc.entities[startLineId];
  if (!startEnt || startEnt.type !== 'LINE') return null;

  // Build adjacency map for visible LINE entities
  const adj = new Map<PointId, Array<{ lineId: EntityId; otherPid: PointId }>>();
  for (const e of Object.values(doc.entities)) {
    if (e.type !== 'LINE' || !isEntityVisible(doc, e)) continue;
    if (!adj.has(e.p1)) adj.set(e.p1, []);
    if (!adj.has(e.p2)) adj.set(e.p2, []);
    adj.get(e.p1)!.push({ lineId: e.id, otherPid: e.p2 });
    adj.get(e.p2)!.push({ lineId: e.id, otherPid: e.p1 });
  }

  const loop: Array<{ lineId: EntityId; fromPid: PointId; toPid: PointId }> = [
    { lineId: startEnt.id, fromPid: startEnt.p1, toPid: startEnt.p2 },
  ];
  const visitedLines = new Set<EntityId>([startEnt.id]);
  let currPid = startEnt.p2;
  const targetPid = startEnt.p1;

  for (let step = 0; step < 64; step++) {
    if (currPid === targetPid && loop.length >= 3) {
      return loop;
    }
    const edges = (adj.get(currPid) ?? []).filter((e) => !visitedLines.has(e.lineId));
    if (edges.length !== 1) return null; // Branch or open chain
    const nextEdge = edges[0];
    visitedLines.add(nextEdge.lineId);
    loop.push({ lineId: nextEdge.lineId, fromPid: currPid, toPid: nextEdge.otherPid });
    currPid = nextEdge.otherPid;
  }

  return currPid === targetPid && loop.length >= 3 ? loop : null;
}

function pointInPolygon(pt: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function signedPolygonArea(poly: Vec2[]): number {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

export function computeOffsetPreview(
  doc: CadDocument,
  entityId: EntityId,
  cursorPt: Vec2,
  distance: number,
  offsetContour = false
): OffsetPreview | null {
  if (!Number.isFinite(distance) || distance <= 0.05) return null;
  const ent = doc.entities[entityId];
  if (!ent || !isEntityVisible(doc, ent)) return null;

  if (ent.type === 'LINE' && offsetContour) {
    const loop = traceClosedLineLoop(doc, entityId);
    if (loop) {
      const verts = loop.map((seg) => ({
        x: doc.points[seg.fromPid].x,
        y: doc.points[seg.fromPid].y,
      }));
      const area = signedPolygonArea(verts);
      if (Math.abs(area) > 1e-3) {
        const isCcw = area > 0;
        const inside = pointInPolygon(cursorPt, verts);
        // Outward normal for CCW polygon is (dy, -dx)/len (right-hand side).
        // If inside => offset inward (reverse outward normal).
        const normalSign = (isCcw ? 1 : -1) * (inside ? -1 : 1);

        // Compute shifted infinite line for each edge
        const shiftedEdges: Array<{ a: Vec2; b: Vec2 }> = [];
        for (let i = 0; i < verts.length; i++) {
          const p1 = verts[i];
          const p2 = verts[(i + 1) % verts.length];
          const dx = p2.x - p1.x;
          const dy = p2.y - p1.y;
          const len = Math.hypot(dx, dy);
          if (len < EPS) return null;
          const nx = (dy / len) * normalSign;
          const ny = (-dx / len) * normalSign;
          shiftedEdges.push({
            a: { x: p1.x + nx * distance, y: p1.y + ny * distance },
            b: { x: p2.x + nx * distance, y: p2.y + ny * distance },
          });
        }

        // Compute miter vertices at adjacent shifted-edge intersections
        const offsetVerts: Vec2[] = [];
        for (let i = 0; i < shiftedEdges.length; i++) {
          const prev = shiftedEdges[(i - 1 + shiftedEdges.length) % shiftedEdges.length];
          const curr = shiftedEdges[i];
          const hit = intersectInfiniteLines(prev.a, prev.b, curr.a, curr.b);
          if (!hit) {
            offsetVerts.push(curr.a);
          } else {
            offsetVerts.push({ x: hit.x, y: hit.y });
          }
        }

        // Reject self-inverting inward offset (area flips sign or collapses)
        const newArea = signedPolygonArea(offsetVerts);
        if (newArea * area <= 1e-2) {
          return null;
        }

        const items: OffsetPreviewItem[] = [];
        for (let i = 0; i < offsetVerts.length; i++) {
          items.push({
            kind: 'LINE',
            p1: offsetVerts[i],
            p2: offsetVerts[(i + 1) % offsetVerts.length],
          });
        }
        return {
          sourceEntityIds: loop.map((s) => s.lineId),
          items,
          isClosedContour: true,
          sideSign: inside ? -1 : 1,
        };
      }
    }
  }

  if (ent.type === 'LINE') {
    const a = doc.points[ent.p1];
    const b = doc.points[ent.p2];
    if (!a || !b) return null;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < EPS) return null;
    // Left normal (-dy/len, dx/len)
    const nx = -dy / len;
    const ny = dx / len;
    const cross = (cursorPt.x - a.x) * nx + (cursorPt.y - a.y) * ny;
    const sideSign: 1 | -1 = cross >= 0 ? 1 : -1;
    const ox = nx * distance * sideSign;
    const oy = ny * distance * sideSign;
    return {
      sourceEntityIds: [ent.id],
      items: [
        {
          kind: 'LINE',
          p1: { x: a.x + ox, y: a.y + oy },
          p2: { x: b.x + ox, y: b.y + oy },
        },
      ],
      isClosedContour: false,
      sideSign,
    };
  }

  if (ent.type === 'CIRCLE') {
    const c = doc.points[ent.center];
    if (!c) return null;
    const dCursor = Math.hypot(cursorPt.x - c.x, cursorPt.y - c.y);
    const sideSign: 1 | -1 = dCursor >= ent.radius ? 1 : -1;
    const newRadius = ent.radius + sideSign * distance;
    if (newRadius < 0.5) return null;
    return {
      sourceEntityIds: [ent.id],
      items: [{ kind: 'CIRCLE', center: { x: c.x, y: c.y }, radius: newRadius }],
      isClosedContour: false,
      sideSign,
    };
  }

  // ARC offset
  const c = doc.points[ent.center];
  const arcInfo = getArcAngles(doc, ent);
  if (!c || !arcInfo) return null;
  const dCursor = Math.hypot(cursorPt.x - c.x, cursorPt.y - c.y);
  const sideSign: 1 | -1 = dCursor >= ent.radius ? 1 : -1;
  const newRadius = ent.radius + sideSign * distance;
  if (newRadius < 0.5) return null;
  return {
    sourceEntityIds: [ent.id],
    items: [
      {
        kind: 'ARC',
        center: { x: c.x, y: c.y },
        radius: newRadius,
        startAngle: arcInfo.start,
        endAngle: arcInfo.end,
        ccw: true,
      },
    ],
    isClosedContour: false,
    sideSign,
  };
}

export function applyOffsetEntity(
  doc: CadDocument,
  entityId: EntityId,
  cursorPt: Vec2,
  distance: number,
  options?: { parametric?: boolean; offsetContour?: boolean; layerId?: string }
): SketchEditResult {
  const ent = doc.entities[entityId];
  if (!ent) {
    return { ok: false, doc, createdEntityIds: [], message: '未找到目标偏移图元。' };
  }
  if (!Number.isFinite(distance) || distance <= 0.05) {
    return { ok: false, doc, createdEntityIds: [], message: '偏移距离必须大于 0.05 mm。' };
  }

  const preview = computeOffsetPreview(
    doc,
    entityId,
    cursorPt,
    distance,
    options?.offsetContour ?? false
  );
  if (!preview) {
    return {
      ok: false,
      doc,
      createdEntityIds: [],
      message: '偏移距离过大导致内偏移轮廓坍缩或半径小于 0.5 mm，请调小偏移距离或切换外侧偏移。',
    };
  }

  const next = cloneDocument(doc);
  const layer = options?.layerId ?? ent.layer;
  const parametric = options?.parametric ?? true;
  const createdIds: EntityId[] = [];

  if (preview.isClosedContour && preview.items.length >= 3) {
    // Create shared corner vertices around the closed offset polygon
    const cornerIds: PointId[] = [];
    for (const item of preview.items) {
      if (item.kind === 'LINE') {
        cornerIds.push(addPoint(next, item.p1.x, item.p1.y));
      }
    }
    for (let i = 0; i < cornerIds.length; i++) {
      const line = addLine(next, cornerIds[i], cornerIds[(i + 1) % cornerIds.length], layer);
      createdIds.push(line.id);
      if (parametric && preview.sourceEntityIds[i]) {
        addConstraintRecord(next, 'PARALLEL', [preview.sourceEntityIds[i], line.id]);
        addConstraintRecord(next, 'DISTANCE', [preview.sourceEntityIds[i], line.id], {
          value: Number(distance.toFixed(3)),
        });
      }
    }
    return {
      ok: true,
      doc: next,
      createdEntityIds: createdIds,
      message: `已生成闭合轮廓等距偏移（${createdIds.length} 条边，间距 ${distance.toFixed(1)}mm${parametric ? '，已绑定平行+间距约束' : ''}）。`,
    };
  }

  const item = preview.items[0];
  if (item.kind === 'LINE' && ent.type === 'LINE') {
    const p1 = addPoint(next, item.p1.x, item.p1.y);
    const p2 = addPoint(next, item.p2.x, item.p2.y);
    const created = addLine(next, p1, p2, layer);
    createdIds.push(created.id);
    if (parametric) {
      addConstraintRecord(next, 'PARALLEL', [ent.id, created.id]);
      addConstraintRecord(next, 'DISTANCE', [ent.id, created.id], {
        value: Number(distance.toFixed(3)),
      });
    }
    return {
      ok: true,
      doc: next,
      createdEntityIds: createdIds,
      message: `已偏移直线 ${ent.id} → ${created.id}（间距 ${distance.toFixed(1)}mm${parametric ? '，含平行+间距约束' : ''}）。`,
    };
  }

  if (item.kind === 'CIRCLE' && ent.type === 'CIRCLE') {
    const cId = addPoint(next, item.center.x, item.center.y);
    const created = addCircle(next, cId, item.radius, layer);
    createdIds.push(created.id);
    if (parametric) {
      addConstraintRecord(next, 'CONCENTRIC', [ent.id, created.id]);
      addConstraintRecord(next, 'RADIUS', [created.id], {
        value: Number(item.radius.toFixed(3)),
      });
    }
    return {
      ok: true,
      doc: next,
      createdEntityIds: createdIds,
      message: `已偏移圆 ${ent.id} → ${created.id}（R=${item.radius.toFixed(1)}mm${parametric ? '，含同心+半径约束' : ''}）。`,
    };
  }

  if (item.kind === 'ARC' && ent.type === 'ARC') {
    const cId = addPoint(next, item.center.x, item.center.y);
    const p1 = addPoint(
      next,
      item.center.x + item.radius * Math.cos(item.startAngle),
      item.center.y + item.radius * Math.sin(item.startAngle)
    );
    const p2 = addPoint(
      next,
      item.center.x + item.radius * Math.cos(item.endAngle),
      item.center.y + item.radius * Math.sin(item.endAngle)
    );
    const created = addArc(next, cId, p1, p2, item.radius, true, layer);
    createdIds.push(created.id);
    if (parametric) {
      addConstraintRecord(next, 'CONCENTRIC', [ent.id, created.id]);
      addConstraintRecord(next, 'RADIUS', [created.id], {
        value: Number(item.radius.toFixed(3)),
      });
    }
    return {
      ok: true,
      doc: next,
      createdEntityIds: createdIds,
      message: `已偏移圆弧 ${ent.id} → ${created.id}（R=${item.radius.toFixed(1)}mm）。`,
    };
  }

  return { ok: false, doc, createdEntityIds: [], message: '偏移执行失败。' };
}
