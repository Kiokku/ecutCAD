/**
 * Exact 2D Analytical Boolean Operations Engine (UNION / INTERSECT / SUBTRACT)
 * Operates natively on closed CAD contours composed of LINE, CIRCLE, and ARC entities,
 * using exact analytical curve intersections, exact analytical winding numbers, and
 * topological loop stitching to output clean native LINE / ARC / CIRCLE CAD entities.
 */

import {
  addArc,
  addCircle,
  addLine,
  addPoint,
  cloneDocument,
  deleteEntitiesFromDoc,
} from './document';
import { cross, dist, dot, Vec2 } from './math';
import { CadDocument, EntityId, PointId } from './types';

export type BooleanOpType = 'UNION' | 'INTERSECT' | 'SUBTRACT';

export const BOOLEAN_OP_META: Record<
  BooleanOpType,
  { label: string; symbol: string; shortDesc: string }
> = {
  UNION: { label: '并集', symbol: '∪', shortDesc: '合并两个封闭轮廓为一个外轮廓' },
  INTERSECT: { label: '交集', symbol: '∩', shortDesc: '仅保留两个轮廓的重叠公共区域' },
  SUBTRACT: { label: '差集', symbol: '−', shortDesc: '从主轮廓 A 中挖去对象 B 的重叠区域' },
};

export interface LineContourSegment {
  kind: 'LINE';
  p1: Vec2;
  p2: Vec2;
}

export interface ArcContourSegment {
  kind: 'ARC';
  center: Vec2;
  radius: number;
  /** Start angle in radians in [0, 2π) */
  startAngle: number;
  /** Positive sweep magnitude in radians in (0, 2π] */
  sweep: number;
  /** True = counter-clockwise in CAD world coordinates (+Y up), false = clockwise */
  ccw: boolean;
}

export type ContourSegment = LineContourSegment | ArcContourSegment;

export interface ClosedContour {
  id: string;
  kind: 'CIRCLE' | 'LOOP';
  entityIds: EntityId[];
  label: string;
  /** Oriented counter-clockwise (positive area) */
  segments: ContourSegment[];
  area: number;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

export interface BooleanResult {
  ok: boolean;
  op: BooleanOpType;
  error?: string;
  doc?: CadDocument;
  /** Preview loops (each loop is an ordered closed array of LINE/ARC segments) */
  resultLoops: ContourSegment[][];
  addedEntityIds: EntityId[];
  removedEntityIds: EntityId[];
  summary: string;
}

const EPS = 1e-6;
const TWO_PI = Math.PI * 2;

function normAngle(a: number): number {
  let r = a % TWO_PI;
  if (r < 0) r += TWO_PI;
  return r;
}

function arcPointAt(seg: ArcContourSegment, t: number): Vec2 {
  const ang = seg.ccw ? seg.startAngle + seg.sweep * t : seg.startAngle - seg.sweep * t;
  return {
    x: seg.center.x + Math.cos(ang) * seg.radius,
    y: seg.center.y + Math.sin(ang) * seg.radius,
  };
}

export function segmentStart(seg: ContourSegment): Vec2 {
  return seg.kind === 'LINE' ? seg.p1 : arcPointAt(seg, 0);
}

export function segmentEnd(seg: ContourSegment): Vec2 {
  return seg.kind === 'LINE' ? seg.p2 : arcPointAt(seg, 1);
}

export function segmentMidpoint(seg: ContourSegment): Vec2 {
  if (seg.kind === 'LINE') {
    return { x: (seg.p1.x + seg.p2.x) / 2, y: (seg.p1.y + seg.p2.y) / 2 };
  }
  return arcPointAt(seg, 0.5);
}

function segmentTangentAt(seg: ContourSegment, pt: Vec2): Vec2 {
  if (seg.kind === 'LINE') {
    const dx = seg.p2.x - seg.p1.x;
    const dy = seg.p2.y - seg.p1.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: dx / len, y: dy / len };
  }
  const ang = Math.atan2(pt.y - seg.center.y, pt.x - seg.center.x);
  return seg.ccw
    ? { x: -Math.sin(ang), y: Math.cos(ang) }
    : { x: Math.sin(ang), y: -Math.cos(ang) };
}

function segmentLength(seg: ContourSegment): number {
  if (seg.kind === 'LINE') return dist(seg.p1, seg.p2);
  return seg.radius * seg.sweep;
}

function reverseSegment(seg: ContourSegment): ContourSegment {
  if (seg.kind === 'LINE') {
    return { kind: 'LINE', p1: { ...seg.p2 }, p2: { ...seg.p1 } };
  }
  const endAngle = normAngle(seg.ccw ? seg.startAngle + seg.sweep : seg.startAngle - seg.sweep);
  return {
    kind: 'ARC',
    center: { ...seg.center },
    radius: seg.radius,
    startAngle: endAngle,
    sweep: seg.sweep,
    ccw: !seg.ccw,
  };
}

/** Exact signed area of a closed loop of LINE & ARC segments (positive = CCW) */
export function computeSignedArea(segments: ContourSegment[]): number {
  let area2 = 0;
  for (const seg of segments) {
    const a = segmentStart(seg);
    const b = segmentEnd(seg);
    area2 += a.x * b.y - b.x * a.y;
    if (seg.kind === 'ARC') {
      // Exact circular segment area between chord and arc: 0.5 * r^2 * (sweep - sin(sweep))
      const sign = seg.ccw ? 1 : -1;
      area2 += sign * seg.radius * seg.radius * (seg.sweep - Math.sin(seg.sweep));
    }
  }
  return area2 * 0.5;
}

function computeSegmentsBounds(segments: ContourSegment[]) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const include = (p: Vec2) => {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  };
  for (const seg of segments) {
    include(segmentStart(seg));
    include(segmentEnd(seg));
    if (seg.kind === 'ARC') {
      // Check cardinal angles (0, π/2, π, 3π/2) inside the arc sweep
      const cardinals = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
      for (const ang of cardinals) {
        if (angleParamOnArc(seg, ang) !== null) {
          include({
            x: seg.center.x + Math.cos(ang) * seg.radius,
            y: seg.center.y + Math.sin(ang) * seg.radius,
          });
        }
      }
    }
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return { minX, minY, maxX, maxY };
}

/** Returns parameter t in [0, 1] if world angle `ang` lies on `arc`, else null */
function angleParamOnArc(arc: ArcContourSegment, ang: number, tolRad = 1e-6): number | null {
  if (arc.sweep >= TWO_PI - 1e-6) {
    const delta = arc.ccw
      ? normAngle(ang - arc.startAngle)
      : normAngle(arc.startAngle - ang);
    return delta / TWO_PI;
  }
  const delta = arc.ccw
    ? normAngle(ang - arc.startAngle)
    : normAngle(arc.startAngle - ang);
  if (delta <= arc.sweep + tolRad) {
    return Math.min(1, Math.max(0, delta / arc.sweep));
  }
  if (TWO_PI - delta <= tolRad) {
    return 0;
  }
  return null;
}

/** Split an arc segment whose sweep > π into two halves <= π for analytical cap testing */
function splitArcAtHalf(arc: ArcContourSegment): ArcContourSegment[] {
  if (arc.sweep <= Math.PI + 1e-7) return [arc];
  const half = arc.sweep / 2;
  const midAngle = normAngle(arc.ccw ? arc.startAngle + half : arc.startAngle - half);
  return [
    { ...arc, sweep: half },
    { ...arc, startAngle: midAngle, sweep: half },
  ];
}

function pointToSegmentDistance(pt: Vec2, seg: ContourSegment): number {
  if (seg.kind === 'LINE') {
    const dx = seg.p2.x - seg.p1.x;
    const dy = seg.p2.y - seg.p1.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-12) return dist(pt, seg.p1);
    const t = Math.max(0, Math.min(1, ((pt.x - seg.p1.x) * dx + (pt.y - seg.p1.y) * dy) / lenSq));
    return Math.hypot(pt.x - (seg.p1.x + t * dx), pt.y - (seg.p1.y + t * dy));
  }
  const dCenter = dist(pt, seg.center);
  const ang = normAngle(Math.atan2(pt.y - seg.center.y, pt.x - seg.center.x));
  if (angleParamOnArc(seg, ang, 1e-5) !== null) {
    return Math.abs(dCenter - seg.radius);
  }
  return Math.min(dist(pt, segmentStart(seg)), dist(pt, segmentEnd(seg)));
}

export type PointClassification =
  | { state: 'INSIDE' }
  | { state: 'OUTSIDE' }
  | { state: 'BOUNDARY'; tangent: Vec2 };

/**
 * Exact analytical point-in-contour classifier using exact winding numbers for LINE + ARC loops.
 */
export function classifyPointInContour(
  pt: Vec2,
  contour: ClosedContour,
  boundaryTol = 1e-3
): PointClassification {
  // Fast bounding-box reject
  const b = contour.bounds;
  if (
    pt.x < b.minX - boundaryTol ||
    pt.x > b.maxX + boundaryTol ||
    pt.y < b.minY - boundaryTol ||
    pt.y > b.maxY + boundaryTol
  ) {
    return { state: 'OUTSIDE' };
  }

  // Check exact boundary proximity first
  for (const seg of contour.segments) {
    if (pointToSegmentDistance(pt, seg) <= boundaryTol) {
      return { state: 'BOUNDARY', tangent: segmentTangentAt(seg, pt) };
    }
  }

  // Exact fast path for a pure circle contour
  if (contour.kind === 'CIRCLE' && contour.segments.length >= 1 && contour.segments[0].kind === 'ARC') {
    const cSeg = contour.segments[0];
    const d = dist(pt, cSeg.center);
    if (Math.abs(d - cSeg.radius) <= boundaryTol) {
      return { state: 'BOUNDARY', tangent: segmentTangentAt(cSeg, pt) };
    }
    return d < cSeg.radius ? { state: 'INSIDE' } : { state: 'OUTSIDE' };
  }

  // Exact analytical winding number for arbitrary CCW LINE + ARC closed loop
  let winding = 0;
  for (const seg of contour.segments) {
    if (seg.kind === 'LINE') {
      const v1 = { x: seg.p1.x - pt.x, y: seg.p1.y - pt.y };
      const v2 = { x: seg.p2.x - pt.x, y: seg.p2.y - pt.y };
      winding += Math.atan2(cross(v1, v2), dot(v1, v2));
    } else {
      for (const sub of splitArcAtHalf(seg)) {
        const a = segmentStart(sub);
        const bPt = segmentEnd(sub);
        const v1 = { x: a.x - pt.x, y: a.y - pt.y };
        const v2 = { x: bPt.x - pt.x, y: bPt.y - pt.y };
        winding += Math.atan2(cross(v1, v2), dot(v1, v2));

        // Exact circular cap correction: for CCW arc (sweep <= π), cap interior is inside circle
        // and to the RIGHT of directed chord a->b (cross(b-a, pt-a) < 0).
        if (dist(pt, sub.center) < sub.radius) {
          const chord = { x: bPt.x - a.x, y: bPt.y - a.y };
          const rel = { x: pt.x - a.x, y: pt.y - a.y };
          const side = cross(chord, rel);
          if (sub.ccw && side < 0) {
            winding += TWO_PI;
          } else if (!sub.ccw && side > 0) {
            winding -= TWO_PI;
          }
        }
      }
    }
  }

  return Math.abs(winding) > Math.PI ? { state: 'INSIDE' } : { state: 'OUTSIDE' };
}

/**
 * Detect all closed contours (CIRCLE entities + closed topological loops of LINE/ARC entities)
 * present in a CadDocument.
 */
export function detectClosedContours(doc: CadDocument): ClosedContour[] {
  const contours: ClosedContour[] = [];

  // 1. Every non-construction CIRCLE is a closed contour (represented as 2 CCW semicircles so intersections split cleanly)
  for (const e of Object.values(doc.entities)) {
    if (e.construction) continue;
    if (e.type === 'CIRCLE') {
      const c = doc.points[e.center];
      if (!c) continue;
      const segs: ContourSegment[] = [
        { kind: 'ARC', center: { x: c.x, y: c.y }, radius: e.radius, startAngle: 0, sweep: Math.PI, ccw: true },
        { kind: 'ARC', center: { x: c.x, y: c.y }, radius: e.radius, startAngle: Math.PI, sweep: Math.PI, ccw: true },
      ];
      contours.push({
        id: `contour-${e.id}`,
        kind: 'CIRCLE',
        entityIds: [e.id],
        label: `圆 ${e.id} (Ø${(e.radius * 2).toFixed(1)})`,
        segments: segs,
        area: Math.PI * e.radius * e.radius,
        bounds: {
          minX: c.x - e.radius,
          minY: c.y - e.radius,
          maxX: c.x + e.radius,
          maxY: c.y + e.radius,
        },
      });
    }
  }

  // 2. Build spatial vertex clusters (merge shared PointId or points within 0.25mm) for LINE & ARC edges
  const openEntities = Object.values(doc.entities).filter(
    (e) => !e.construction && (e.type === 'LINE' || e.type === 'ARC')
  );
  if (openEntities.length === 0) return contours;

  const pointToCluster = new Map<PointId, number>();
  const clusterCoords: Vec2[] = [];
  const getCluster = (pid: PointId): number => {
    const existing = pointToCluster.get(pid);
    if (existing !== undefined) return existing;
    const p = doc.points[pid];
    if (!p) return -1;
    for (let i = 0; i < clusterCoords.length; i++) {
      if (dist(clusterCoords[i], p) <= 0.25) {
        pointToCluster.set(pid, i);
        return i;
      }
    }
    const idx = clusterCoords.length;
    clusterCoords.push({ x: p.x, y: p.y });
    pointToCluster.set(pid, idx);
    return idx;
  };

  interface GraphEdge {
    entityId: EntityId;
    u: number;
    v: number;
    forwardSeg: ContourSegment;
  }

  const edges: GraphEdge[] = [];
  const adj = new Map<number, number[]>(); // cluster -> edge indices

  for (const e of openEntities) {
    if (e.type === 'LINE') {
      const p1 = doc.points[e.p1];
      const p2 = doc.points[e.p2];
      if (!p1 || !p2 || dist(p1, p2) < 1e-4) continue;
      const u = getCluster(e.p1);
      const v = getCluster(e.p2);
      if (u === v || u < 0 || v < 0) continue;
      const idx = edges.length;
      edges.push({
        entityId: e.id,
        u,
        v,
        forwardSeg: { kind: 'LINE', p1: { x: p1.x, y: p1.y }, p2: { x: p2.x, y: p2.y } },
      });
      adj.set(u, [...(adj.get(u) ?? []), idx]);
      adj.set(v, [...(adj.get(v) ?? []), idx]);
    } else if (e.type === 'ARC') {
      const c = doc.points[e.center];
      const p1 = doc.points[e.p1];
      const p2 = doc.points[e.p2];
      if (!c || !p1 || !p2) continue;
      const u = getCluster(e.p1);
      const v = getCluster(e.p2);
      if (u === v || u < 0 || v < 0) continue;
      const a1 = normAngle(Math.atan2(p1.y - c.y, p1.x - c.x));
      const a2 = normAngle(Math.atan2(p2.y - c.y, p2.x - c.x));
      let sweep = e.ccw ? normAngle(a2 - a1) : normAngle(a1 - a2);
      if (sweep < 1e-5) sweep = TWO_PI;
      const idx = edges.length;
      edges.push({
        entityId: e.id,
        u,
        v,
        forwardSeg: {
          kind: 'ARC',
          center: { x: c.x, y: c.y },
          radius: e.radius,
          startAngle: a1,
          sweep,
          ccw: e.ccw,
        },
      });
      adj.set(u, [...(adj.get(u) ?? []), idx]);
      adj.set(v, [...(adj.get(v) ?? []), idx]);
    }
  }

  // Extract connected components where every node has degree 2 (clean closed loops),
  // plus fallback minimal cycle extraction if a vertex has degree > 2.
  const visitedEdge = new Set<number>();

  for (let startIdx = 0; startIdx < edges.length; startIdx++) {
    if (visitedEdge.has(startIdx)) continue;
    const startEdge = edges[startIdx];
    const startNode = startEdge.u;
    let curNode = startEdge.v;
    const loopEdgeIndices: number[] = [startIdx];
    const loopSegs: ContourSegment[] = [startEdge.forwardSeg];
    const usedInWalk = new Set<number>([startIdx]);
    let closed = false;

    for (let guard = 0; guard < edges.length + 2; guard++) {
      if (curNode === startNode) {
        closed = true;
        break;
      }
      const nextCandidates = (adj.get(curNode) ?? []).filter((ei) => !usedInWalk.has(ei));
      if (nextCandidates.length === 0) break;
      // If branching occurs, pick the next edge making the sharpest left/CCW turn or first unvisited
      const nextEdgeIdx =
        nextCandidates.find((ei) => !visitedEdge.has(ei)) ?? nextCandidates[0];
      const nextEdge = edges[nextEdgeIdx];
      usedInWalk.add(nextEdgeIdx);
      loopEdgeIndices.push(nextEdgeIdx);
      if (nextEdge.u === curNode) {
        loopSegs.push(nextEdge.forwardSeg);
        curNode = nextEdge.v;
      } else {
        loopSegs.push(reverseSegment(nextEdge.forwardSeg));
        curNode = nextEdge.u;
      }
    }

    if (closed && loopEdgeIndices.length >= 2) {
      for (const ei of loopEdgeIndices) visitedEdge.add(ei);
      const signedArea = computeSignedArea(loopSegs);
      if (Math.abs(signedArea) < 1e-2) continue;

      const orientedSegs =
        signedArea > 0 ? loopSegs : loopSegs.slice().reverse().map(reverseSegment);
      const entityIds = loopEdgeIndices.map((ei) => edges[ei].entityId);
      const sortedIds = [...entityIds].sort();
      const bounds = computeSegmentsBounds(orientedSegs);
      const label =
        entityIds.length === 4 &&
        entityIds.every((id) => doc.entities[id]?.type === 'LINE')
          ? `矩形/四边形 (${sortedIds[0]}–${sortedIds[sortedIds.length - 1]})`
          : `封闭轮廓 (${sortedIds[0]}–${sortedIds[sortedIds.length - 1]}, ${entityIds.length}段)`;

      contours.push({
        id: `contour-${sortedIds.join('_')}`,
        kind: 'LOOP',
        entityIds,
        label,
        segments: orientedSegs,
        area: Math.abs(signedArea),
        bounds,
      });
    }
  }

  return contours;
}

/** Find the closed contour that owns a given entityId (if any) */
export function findContourByEntity(
  contours: ClosedContour[],
  entityId: EntityId
): ClosedContour | null {
  return contours.find((c) => c.entityIds.includes(entityId)) ?? null;
}

// ============================================================================
// Exact Analytical Curve-Curve Intersections (returns parameter pairs tA, tB in [0, 1])
// ============================================================================

function lineParam(seg: LineContourSegment, p: Vec2): number | null {
  const dx = seg.p2.x - seg.p1.x;
  const dy = seg.p2.y - seg.p1.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return null;
  const t = ((p.x - seg.p1.x) * dx + (p.y - seg.p1.y) * dy) / lenSq;
  if (t < -1e-5 || t > 1 + 1e-5) return null;
  const proj = { x: seg.p1.x + t * dx, y: seg.p1.y + t * dy };
  if (dist(proj, p) > 1e-3) return null;
  return Math.max(0, Math.min(1, t));
}

function intersectLineLineParams(
  a: LineContourSegment,
  b: LineContourSegment
): { tA: number; tB: number }[] {
  const dA = { x: a.p2.x - a.p1.x, y: a.p2.y - a.p1.y };
  const dB = { x: b.p2.x - b.p1.x, y: b.p2.y - b.p1.y };
  const denom = cross(dA, dB);
  const res: { tA: number; tB: number }[] = [];

  if (Math.abs(denom) > 1e-9) {
    const diff = { x: b.p1.x - a.p1.x, y: b.p1.y - a.p1.y };
    const tA = cross(diff, dB) / denom;
    const tB = cross(diff, dA) / denom;
    if (tA >= -1e-5 && tA <= 1 + 1e-5 && tB >= -1e-5 && tB <= 1 + 1e-5) {
      res.push({ tA: Math.max(0, Math.min(1, tA)), tB: Math.max(0, Math.min(1, tB)) });
    }
    return res;
  }

  // Parallel / potentially collinear overlapping lines: split each at the other's endpoints
  const checkPts: Vec2[] = [a.p1, a.p2, b.p1, b.p2];
  for (const p of checkPts) {
    const tA = lineParam(a, p);
    const tB = lineParam(b, p);
    if (tA !== null && tB !== null) {
      res.push({ tA, tB });
    }
  }
  return res;
}

function intersectLineArcParams(
  line: LineContourSegment,
  arc: ArcContourSegment
): { tA: number; tB: number }[] {
  const dx = line.p2.x - line.p1.x;
  const dy = line.p2.y - line.p1.y;
  const fx = line.p1.x - arc.center.x;
  const fy = line.p1.y - arc.center.y;

  const A = dx * dx + dy * dy;
  if (A < 1e-12) return [];
  const B = 2 * (fx * dx + fy * dy);
  const C = fx * fx + fy * fy - arc.radius * arc.radius;
  let disc = B * B - 4 * A * C;
  if (disc < -1e-5) return [];
  if (disc < 0) disc = 0;

  const sqrtD = Math.sqrt(disc);
  const roots = sqrtD < 1e-9 ? [-B / (2 * A)] : [(-B - sqrtD) / (2 * A), (-B + sqrtD) / (2 * A)];
  const res: { tA: number; tB: number }[] = [];

  for (const t of roots) {
    if (t < -1e-5 || t > 1 + 1e-5) continue;
    const tClamped = Math.max(0, Math.min(1, t));
    const ix = line.p1.x + tClamped * dx;
    const iy = line.p1.y + tClamped * dy;
    const ang = normAngle(Math.atan2(iy - arc.center.y, ix - arc.center.x));
    const tArc = angleParamOnArc(arc, ang, 1e-4);
    if (tArc !== null) {
      res.push({ tA: tClamped, tB: tArc });
    }
  }
  return res;
}

function intersectArcArcParams(
  a: ArcContourSegment,
  b: ArcContourSegment
): { tA: number; tB: number }[] {
  const d = dist(a.center, b.center);
  const res: { tA: number; tB: number }[] = [];

  // Co-circular overlapping arcs
  if (d < 1e-4 && Math.abs(a.radius - b.radius) < 1e-3) {
    const pts = [segmentStart(a), segmentEnd(a), segmentStart(b), segmentEnd(b)];
    for (const p of pts) {
      const angA = normAngle(Math.atan2(p.y - a.center.y, p.x - a.center.x));
      const angB = normAngle(Math.atan2(p.y - b.center.y, p.x - b.center.x));
      const tA = angleParamOnArc(a, angA, 1e-4);
      const tB = angleParamOnArc(b, angB, 1e-4);
      if (tA !== null && tB !== null) {
        res.push({ tA, tB });
      }
    }
    return res;
  }

  if (d < 1e-6 || d > a.radius + b.radius + 1e-4 || d < Math.abs(a.radius - b.radius) - 1e-4) {
    return [];
  }

  const x = (a.radius * a.radius - b.radius * b.radius + d * d) / (2 * d);
  let hSq = a.radius * a.radius - x * x;
  if (hSq < 0) hSq = 0;
  const h = Math.sqrt(hSq);

  const ux = (b.center.x - a.center.x) / d;
  const uy = (b.center.y - a.center.y) / d;
  const mx = a.center.x + x * ux;
  const my = a.center.y + x * uy;

  const candidates: Vec2[] =
    h < 1e-7
      ? [{ x: mx, y: my }]
      : [
          { x: mx - h * uy, y: my + h * ux },
          { x: mx + h * uy, y: my - h * ux },
        ];

  for (const p of candidates) {
    const angA = normAngle(Math.atan2(p.y - a.center.y, p.x - a.center.x));
    const angB = normAngle(Math.atan2(p.y - b.center.y, p.x - b.center.x));
    const tA = angleParamOnArc(a, angA, 1e-4);
    const tB = angleParamOnArc(b, angB, 1e-4);
    if (tA !== null && tB !== null) {
      res.push({ tA, tB });
    }
  }
  return res;
}

function intersectSegments(
  a: ContourSegment,
  b: ContourSegment
): { tA: number; tB: number }[] {
  if (a.kind === 'LINE' && b.kind === 'LINE') {
    return intersectLineLineParams(a, b);
  }
  if (a.kind === 'LINE' && b.kind === 'ARC') {
    return intersectLineArcParams(a, b);
  }
  if (a.kind === 'ARC' && b.kind === 'LINE') {
    return intersectLineArcParams(b, a).map(({ tA, tB }) => ({ tA: tB, tB: tA }));
  }
  return intersectArcArcParams(a as ArcContourSegment, b as ArcContourSegment);
}

function splitSegmentByParams(seg: ContourSegment, rawParams: number[]): ContourSegment[] {
  const params = [0, 1, ...rawParams.filter((t) => t > 1e-5 && t < 1 - 1e-5)].sort(
    (x, y) => x - y
  );
  const uniq: number[] = [];
  for (const t of params) {
    if (uniq.length === 0 || t - uniq[uniq.length - 1] > 1e-5) {
      uniq.push(t);
    }
  }
  if (uniq[uniq.length - 1] < 1 - 1e-5) uniq.push(1);
  else uniq[uniq.length - 1] = 1;

  const out: ContourSegment[] = [];
  for (let i = 0; i < uniq.length - 1; i++) {
    const t0 = uniq[i];
    const t1 = uniq[i + 1];
    if (t1 - t0 < 1e-5) continue;
    if (seg.kind === 'LINE') {
      const p1 = {
        x: seg.p1.x + (seg.p2.x - seg.p1.x) * t0,
        y: seg.p1.y + (seg.p2.y - seg.p1.y) * t0,
      };
      const p2 = {
        x: seg.p1.x + (seg.p2.x - seg.p1.x) * t1,
        y: seg.p1.y + (seg.p2.y - seg.p1.y) * t1,
      };
      if (dist(p1, p2) > 1e-4) out.push({ kind: 'LINE', p1, p2 });
    } else {
      const startAngle = normAngle(
        seg.ccw ? seg.startAngle + seg.sweep * t0 : seg.startAngle - seg.sweep * t0
      );
      const sweep = seg.sweep * (t1 - t0);
      if (sweep * seg.radius > 1e-4) {
        out.push({
          kind: 'ARC',
          center: { ...seg.center },
          radius: seg.radius,
          startAngle,
          sweep,
          ccw: seg.ccw,
        });
      }
    }
  }
  return out;
}

/** Merge consecutive collinear LINE segments and consecutive co-circular same-direction ARC segments */
function simplifyClosedLoop(loop: ContourSegment[]): ContourSegment[] {
  if (loop.length <= 1) return loop;
  let items = [...loop];

  const canMerge = (a: ContourSegment, b: ContourSegment): ContourSegment | null => {
    if (a.kind === 'LINE' && b.kind === 'LINE') {
      const va = { x: a.p2.x - a.p1.x, y: a.p2.y - a.p1.y };
      const vb = { x: b.p2.x - b.p1.x, y: b.p2.y - b.p1.y };
      const la = Math.hypot(va.x, va.y);
      const lb = Math.hypot(vb.x, vb.y);
      if (la < 1e-6 || lb < 1e-6) return null;
      const cos = dot(va, vb) / (la * lb);
      if (cos > 1 - 1e-5) {
        return { kind: 'LINE', p1: { ...a.p1 }, p2: { ...b.p2 } };
      }
    } else if (a.kind === 'ARC' && b.kind === 'ARC') {
      if (
        a.ccw === b.ccw &&
        dist(a.center, b.center) < 1e-3 &&
        Math.abs(a.radius - b.radius) < 1e-3 &&
        a.sweep + b.sweep <= TWO_PI + 1e-4
      ) {
        return {
          kind: 'ARC',
          center: { ...a.center },
          radius: a.radius,
          startAngle: a.startAngle,
          sweep: Math.min(TWO_PI, a.sweep + b.sweep),
          ccw: a.ccw,
        };
      }
    }
    return null;
  };

  let changed = true;
  while (changed && items.length > 1) {
    changed = false;
    for (let i = 0; i < items.length; i++) {
      const next = (i + 1) % items.length;
      const merged = canMerge(items[i], items[next]);
      if (merged) {
        if (next === 0) {
          items[0] = merged;
          items.pop();
        } else {
          items.splice(i, 2, merged);
        }
        changed = true;
        break;
      }
    }
  }
  return items;
}

/** Stitch kept directed sub-segments into ordered closed loops */
function stitchSegmentsIntoLoops(segments: ContourSegment[]): ContourSegment[][] {
  const remaining = segments.filter((s) => segmentLength(s) > 1e-3);
  const used = new Array<boolean>(remaining.length).fill(false);
  const loops: ContourSegment[][] = [];

  for (let i = 0; i < remaining.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    const chain: ContourSegment[] = [remaining[i]];
    const startPt = segmentStart(remaining[i]);
    let curEnd = segmentEnd(remaining[i]);
    let closed = dist(startPt, curEnd) <= 1e-2;

    while (!closed) {
      let bestIdx = -1;
      let bestDist = 0.08;
      for (let j = 0; j < remaining.length; j++) {
        if (used[j]) continue;
        const d = dist(curEnd, segmentStart(remaining[j]));
        if (d < bestDist) {
          bestDist = d;
          bestIdx = j;
        }
      }
      if (bestIdx === -1) break;
      used[bestIdx] = true;
      chain.push(remaining[bestIdx]);
      curEnd = segmentEnd(remaining[bestIdx]);
      if (dist(startPt, curEnd) <= 0.08) {
        closed = true;
      }
    }

    if (closed && chain.length >= 1) {
      const simplified = simplifyClosedLoop(chain);
      if (Math.abs(computeSignedArea(simplified)) > 1e-2) {
        loops.push(simplified);
      }
    }
  }

  return loops;
}

/**
 * Pure preview / geometric computation for Boolean operation between Contour A and Contour B.
 */
export function computeBooleanLoops(
  contourA: ClosedContour,
  contourB: ClosedContour,
  op: BooleanOpType
): { ok: boolean; loops: ContourSegment[][]; error?: string } {
  const bA = contourA.bounds;
  const bB = contourB.bounds;
  const boxesDisjoint =
    bA.maxX < bB.minX - 1e-3 ||
    bB.maxX < bA.minX - 1e-3 ||
    bA.maxY < bB.minY - 1e-3 ||
    bB.maxY < bA.minY - 1e-3;

  if (boxesDisjoint) {
    return {
      ok: false,
      loops: [],
      error: `两个封闭轮廓互不相交，无法执行${BOOLEAN_OP_META[op].label}运算。`,
    };
  }

  // Split every segment of A and B at all mutual intersection points
  const splitParamsA: number[][] = contourA.segments.map(() => []);
  const splitParamsB: number[][] = contourB.segments.map(() => []);
  let totalIntersections = 0;

  for (let i = 0; i < contourA.segments.length; i++) {
    for (let j = 0; j < contourB.segments.length; j++) {
      const hits = intersectSegments(contourA.segments[i], contourB.segments[j]);
      for (const h of hits) {
        totalIntersections++;
        splitParamsA[i].push(h.tA);
        splitParamsB[j].push(h.tB);
      }
    }
  }

  const piecesA: ContourSegment[] = [];
  for (let i = 0; i < contourA.segments.length; i++) {
    piecesA.push(...splitSegmentByParams(contourA.segments[i], splitParamsA[i]));
  }
  const piecesB: ContourSegment[] = [];
  for (let j = 0; j < contourB.segments.length; j++) {
    piecesB.push(...splitSegmentByParams(contourB.segments[j], splitParamsB[j]));
  }

  // Handle strict containment (no boundary crossings)
  if (totalIntersections === 0) {
    const sampleA = segmentMidpoint(contourA.segments[0]);
    const sampleB = segmentMidpoint(contourB.segments[0]);
    const aInB = classifyPointInContour(sampleA, contourB).state === 'INSIDE';
    const bInA = classifyPointInContour(sampleB, contourA).state === 'INSIDE';

    if (!aInB && !bInA) {
      return {
        ok: false,
        loops: [],
        error: `两个封闭轮廓不相交且无包含关系，无法执行${BOOLEAN_OP_META[op].label}运算。`,
      };
    }

    if (op === 'UNION') {
      return { ok: true, loops: [simplifyClosedLoop(aInB ? contourB.segments : contourA.segments)] };
    }
    if (op === 'INTERSECT') {
      return { ok: true, loops: [simplifyClosedLoop(aInB ? contourA.segments : contourB.segments)] };
    }
    // SUBTRACT (A - B)
    if (aInB) {
      return {
        ok: false,
        loops: [],
        error: '主轮廓 A 完全位于减数轮廓 B 内部，差集结果为空。',
      };
    }
    // B strictly inside A -> outer A + reversed inner hole B
    return {
      ok: true,
      loops: [
        simplifyClosedLoop(contourA.segments),
        simplifyClosedLoop(contourB.segments.slice().reverse().map(reverseSegment)),
      ],
    };
  }

  // Classify every sub-segment midpoint against the opposite contour
  const kept: ContourSegment[] = [];

  for (const seg of piecesA) {
    const mid = segmentMidpoint(seg);
    const cls = classifyPointInContour(mid, contourB);
    if (cls.state === 'BOUNDARY') {
      const sameDir = dot(segmentTangentAt(seg, mid), cls.tangent) > 0;
      if (op === 'UNION' && sameDir) kept.push(seg);
      else if (op === 'INTERSECT' && sameDir) kept.push(seg);
      else if (op === 'SUBTRACT' && !sameDir) kept.push(seg);
    } else if (op === 'UNION' && cls.state === 'OUTSIDE') {
      kept.push(seg);
    } else if (op === 'INTERSECT' && cls.state === 'INSIDE') {
      kept.push(seg);
    } else if (op === 'SUBTRACT' && cls.state === 'OUTSIDE') {
      kept.push(seg);
    }
  }

  for (const seg of piecesB) {
    const mid = segmentMidpoint(seg);
    const cls = classifyPointInContour(mid, contourA);
    if (cls.state === 'BOUNDARY') {
      // Boundary overlaps already handled deterministically from A's side
      continue;
    }
    if (op === 'UNION' && cls.state === 'OUTSIDE') {
      kept.push(seg);
    } else if (op === 'INTERSECT' && cls.state === 'INSIDE') {
      kept.push(seg);
    } else if (op === 'SUBTRACT' && cls.state === 'INSIDE') {
      kept.push(reverseSegment(seg));
    }
  }

  if (kept.length === 0) {
    return {
      ok: false,
      loops: [],
      error:
        op === 'INTERSECT'
          ? '两个封闭轮廓没有重叠面积，交集为空。'
          : op === 'SUBTRACT'
            ? '主轮廓 A 已被完全减去，差集结果为空。'
            : '未能生成有效封闭轮廓。',
    };
  }

  const loops = stitchSegmentsIntoLoops(kept);
  if (loops.length === 0) {
    return {
      ok: false,
      loops: [],
      error: '布尔结果未能闭合，请确认两个轮廓为有效重叠图形。',
    };
  }

  return { ok: true, loops };
}

/**
 * Execute a Boolean operation (UNION / INTERSECT / SUBTRACT) on two closed contours in a CadDocument,
 * replacing the input entities cleanly with native shared-vertex LINE / ARC / CIRCLE CAD entities.
 */
export function applyBooleanOperation(
  doc: CadDocument,
  contourA: ClosedContour,
  contourB: ClosedContour,
  op: BooleanOpType
): BooleanResult {
  if (contourA.id === contourB.id) {
    return {
      ok: false,
      op,
      error: '请选择两个不同的封闭轮廓。',
      resultLoops: [],
      addedEntityIds: [],
      removedEntityIds: [],
      summary: '',
    };
  }

  const computed = computeBooleanLoops(contourA, contourB, op);
  if (!computed.ok) {
    return {
      ok: false,
      op,
      error: computed.error,
      resultLoops: [],
      addedEntityIds: [],
      removedEntityIds: [],
      summary: '',
    };
  }

  const removedEntityIds = Array.from(new Set([...contourA.entityIds, ...contourB.entityIds]));
  const nextDoc = deleteEntitiesFromDoc(cloneDocument(doc), removedEntityIds);

  // Deduplicate shared corner points across each loop so all adjacent segments share exact PointIds
  const createdPoints: { id: PointId; x: number; y: number }[] = [];
  const getOrCreatePoint = (pt: Vec2): PointId => {
    for (const existing of createdPoints) {
      if (Math.hypot(existing.x - pt.x, existing.y - pt.y) <= 1e-2) {
        return existing.id;
      }
    }
    const id = addPoint(nextDoc, Number(pt.x.toFixed(4)), Number(pt.y.toFixed(4)));
    createdPoints.push({ id, x: pt.x, y: pt.y });
    return id;
  };

  const addedEntityIds: EntityId[] = [];

  for (const loop of computed.loops) {
    // Full uncut circle loop -> emit clean CIRCLE entity
    if (loop.length === 1 && loop[0].kind === 'ARC' && loop[0].sweep >= TWO_PI - 1e-3) {
      const arc = loop[0];
      const cid = addPoint(nextDoc, Number(arc.center.x.toFixed(4)), Number(arc.center.y.toFixed(4)));
      const circle = addCircle(nextDoc, cid, Number(arc.radius.toFixed(4)));
      addedEntityIds.push(circle.id);
      continue;
    }

    for (const seg of loop) {
      if (seg.kind === 'LINE') {
        const p1Id = getOrCreatePoint(seg.p1);
        const p2Id = getOrCreatePoint(seg.p2);
        if (p1Id === p2Id) continue;
        const line = addLine(nextDoc, p1Id, p2Id);
        addedEntityIds.push(line.id);
      } else {
        // Ensure arcs with sweep close to 2π split into 2 clean semicircles if ever reached
        const pieces = seg.sweep >= TWO_PI - 1e-3 ? splitArcAtHalf(seg) : [seg];
        for (const piece of pieces) {
          const p1Id = getOrCreatePoint(segmentStart(piece));
          const p2Id = getOrCreatePoint(segmentEnd(piece));
          const cId = addPoint(
            nextDoc,
            Number(piece.center.x.toFixed(4)),
            Number(piece.center.y.toFixed(4))
          );
          const arcEnt = addArc(
            nextDoc,
            cId,
            p1Id,
            p2Id,
            Number(piece.radius.toFixed(4)),
            piece.ccw
          );
          addedEntityIds.push(arcEnt.id);
        }
      }
    }
  }

  const meta = BOOLEAN_OP_META[op];
  return {
    ok: true,
    op,
    doc: nextDoc,
    resultLoops: computed.loops,
    addedEntityIds,
    removedEntityIds,
    summary: `布尔${meta.label}完成：合并生成 ${computed.loops.length} 个封闭轮廓（${addedEntityIds.length} 个图元），已清理内部冗余线段。`,
  };
}

/** Bounding box and geometric metrics for the interactive Boolean live preview overlay */
export interface BooleanPreviewMetrics {
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  width: number;
  height: number;
  loopCount: number;
  segmentCount: number;
  netArea: number;
}

/**
 * Pure computation of preview bounding frame and summary metrics (area, dimensions, loop/segment counts)
 * from Boolean result loops. Supports outer CCW loops and inner CW holes cleanly.
 */
export function computeBooleanPreviewMetrics(loops: ContourSegment[][]): BooleanPreviewMetrics {
  const allSegments: ContourSegment[] = [];
  let signedAreaSum = 0;
  for (const loop of loops) {
    signedAreaSum += computeSignedArea(loop);
    for (const seg of loop) {
      allSegments.push(seg);
    }
  }
  const bounds = computeSegmentsBounds(allSegments);
  return {
    bounds,
    width: Math.max(0, bounds.maxX - bounds.minX),
    height: Math.max(0, bounds.maxY - bounds.minY),
    loopCount: loops.length,
    segmentCount: allSegments.length,
    netArea: Math.abs(signedAreaSum),
  };
}

/** Suppress unused warning for EPS constant */
export const BOOLEAN_EPS = EPS;
