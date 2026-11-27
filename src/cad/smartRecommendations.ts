/**
 * Smart Constraint Recommendation Engine for 2-Entity Selections
 * Analyzes exact geometric proximity and relative alignment between two selected CAD entities
 * and filters candidates through Jacobian-rank independence (`checkCandidateConstraint`) to predict
 * and highlight the most likely intended constraints (e.g., TANGENT, COINCIDENT, CONCENTRIC,
 * PARALLEL, PERPENDICULAR, COLLINEAR, EQUAL).
 */

import {
  angleBetweenDeg,
  computeSegmentAngleGeometry,
  dist,
  intersectInfiniteLines,
  pointToLineSignedDist,
  Vec2,
} from './math';
import { checkCandidateConstraint } from './solver';
import {
  ArcEntity,
  CadConstraint,
  CadDocument,
  CadEntity,
  CircleEntity,
  CONSTRAINT_META,
  ConstraintType,
  EntityId,
  LineEntity,
  PointId,
} from './types';

export interface SmartConstraintRecommendation {
  id: string;
  type: ConstraintType;
  label: string;
  symbol: string;
  /** Concise geometric rationale, e.g. "间距 0.4mm", "切距差 0.6mm", "夹角 1.2°" */
  reason: string;
  /** Confidence score in [0, 100]; >= 65 indicates geometric proximity match */
  score: number;
  /** Highlighted in the floating toolbar as a geometrically predicted constraint */
  recommended: boolean;
  /** Highest-confidence predicted constraint (primary CTA style) */
  primary: boolean;
  /** Ready-to-apply constraint payload verified independent by the solver */
  candidate: Omit<CadConstraint, 'id'>;
  /** Optional vertices to highlight on canvas when hovering this recommendation */
  previewPoints?: PointId[];
  /** Optional world-space focus point (e.g. tangent contact or midpoint of gap) */
  previewAnchor?: Vec2;
}

export interface SmartRecommendationResult {
  entityIds: [EntityId, EntityId];
  /** World-space anchor point where the floating translucent mini toolbar should appear */
  anchorWorld: Vec2;
  /** Sorted recommendations (predicted matches first, then secondary valid constraints) */
  recommendations: SmartConstraintRecommendation[];
}

function getEntityMidpoint(doc: CadDocument, entity: CadEntity): Vec2 | null {
  if (entity.type === 'LINE') {
    const p1 = doc.points[entity.p1];
    const p2 = doc.points[entity.p2];
    if (!p1 || !p2) return null;
    return { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  }
  const c = doc.points[entity.center];
  if (!c) return null;
  if (entity.type === 'ARC') {
    const p1 = doc.points[entity.p1];
    const p2 = doc.points[entity.p2];
    if (p1 && p2) {
      const midA = Math.atan2((p1.y + p2.y) / 2 - c.y, (p1.x + p2.x) / 2 - c.x);
      return { x: c.x + Math.cos(midA) * entity.radius, y: c.y + Math.sin(midA) * entity.radius };
    }
  }
  return { x: c.x, y: c.y };
}

function getLinePoints(doc: CadDocument, line: LineEntity): { p1: Vec2; p2: Vec2 } | null {
  const p1 = doc.points[line.p1];
  const p2 = doc.points[line.p2];
  if (!p1 || !p2) return null;
  return { p1, p2 };
}

function footOfPerpendicular(p: Vec2, a: Vec2, b: Vec2): { point: Vec2; t: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return { point: { x: a.x, y: a.y }, t: 0 };
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  return { point: { x: a.x + t * dx, y: a.y + t * dy }, t };
}

function getEntityKeyPoints(entity: CadEntity): PointId[] {
  if (entity.type === 'LINE') return [entity.p1, entity.p2];
  if (entity.type === 'ARC') return [entity.p1, entity.p2, entity.center];
  return [entity.center];
}

function findClosestDistinctPointPair(
  doc: CadDocument,
  ptsA: PointId[],
  ptsB: PointId[]
): { pA: PointId; pB: PointId; distance: number; midpoint: Vec2 } | null {
  let best: { pA: PointId; pB: PointId; distance: number; midpoint: Vec2 } | null = null;
  for (const pA of ptsA) {
    const ptA = doc.points[pA];
    if (!ptA) continue;
    for (const pB of ptsB) {
      if (pA === pB) continue;
      const ptB = doc.points[pB];
      if (!ptB) continue;
      const d = dist(ptA, ptB);
      if (!best || d < best.distance) {
        best = {
          pA,
          pB,
          distance: d,
          midpoint: { x: (ptA.x + ptB.x) / 2, y: (ptA.y + ptB.y) / 2 },
        };
      }
    }
  }
  return best;
}

function fmtMm(v: number): string {
  if (v < 0.05) return '<0.1mm';
  return `${v.toFixed(1)}mm`;
}

function fmtDeg(v: number): string {
  if (v < 0.05) return '0.0°';
  return `${v.toFixed(1)}°`;
}

interface RawCandidate {
  type: ConstraintType;
  score: number;
  reason: string;
  candidate: Omit<CadConstraint, 'id'>;
  previewPoints?: PointId[];
  previewAnchor?: Vec2;
}

function evaluateLineLine(
  doc: CadDocument,
  l1: LineEntity,
  l2: LineEntity
): { candidates: RawCandidate[]; anchorWorld: Vec2 } {
  const g1 = getLinePoints(doc, l1);
  const g2 = getLinePoints(doc, l2);
  if (!g1 || !g2) return { candidates: [], anchorWorld: { x: 0, y: 0 } };

  const candidates: RawCandidate[] = [];
  const v1 = { x: g1.p2.x - g1.p1.x, y: g1.p2.y - g1.p1.y };
  const v2 = { x: g2.p2.x - g2.p1.x, y: g2.p2.y - g2.p1.y };
  const len1 = Math.hypot(v1.x, v1.y);
  const len2 = Math.hypot(v2.x, v2.y);

  const segAngle = computeSegmentAngleGeometry(g1.p1, g1.p2, g2.p1, g2.p2);
  const physicalAngle = segAngle.angleDeg;
  const acuteAngle = Math.min(physicalAngle, 180 - physicalAngle);
  const perpDiff = Math.abs(90 - physicalAngle);

  // 1. Endpoint COINCIDENT proximity
  const closestPair = findClosestDistinctPointPair(doc, [l1.p1, l1.p2], [l2.p1, l2.p2]);
  if (closestPair) {
    const gap = closestPair.distance;
    const score =
      gap <= 2.5
        ? 96 - gap * 2
        : gap <= 8
          ? 88 - ((gap - 2.5) / 5.5) * 18
          : gap <= 16
            ? 68 - ((gap - 8) / 8) * 18
            : 32;
    candidates.push({
      type: 'COINCIDENT',
      score,
      reason: gap <= 16 ? `端点间距 ${fmtMm(gap)}` : `合并最近端点 ${closestPair.pA}·${closestPair.pB}`,
      candidate: {
        type: 'COINCIDENT',
        entities: [l1.id, l2.id],
        points: [closestPair.pA, closestPair.pB],
      },
      previewPoints: [closestPair.pA, closestPair.pB],
      previewAnchor: closestPair.midpoint,
    });
  }

  // 2. COLLINEAR (nearly parallel AND small transverse offset)
  const dOffset1 = Math.abs(pointToLineSignedDist(g2.p1, g1.p1, g1.p2));
  const dOffset2 = Math.abs(pointToLineSignedDist(g2.p2, g1.p1, g1.p2));
  const maxOffset = Math.max(dOffset1, dOffset2);
  if (acuteAngle <= 10 && maxOffset <= 8) {
    const score = Math.max(66, 94 - acuteAngle * 1.8 - maxOffset * 2.5);
    candidates.push({
      type: 'COLLINEAR',
      score,
      reason: `共线偏移 ${fmtMm(maxOffset)}`,
      candidate: { type: 'COLLINEAR', entities: [l1.id, l2.id] },
    });
  }

  // 3. PARALLEL
  {
    const score =
      acuteAngle <= 4
        ? 92 - acuteAngle * 2
        : acuteAngle <= 15
          ? 82 - ((acuteAngle - 4) / 11) * 17
          : 38;
    candidates.push({
      type: 'PARALLEL',
      score,
      reason: acuteAngle <= 15 ? `夹角 ${fmtDeg(acuteAngle)}` : '保持两线平行',
      candidate: { type: 'PARALLEL', entities: [l1.id, l2.id] },
    });
  }

  // 4. PERPENDICULAR
  {
    const score =
      perpDiff <= 4
        ? 93 - perpDiff * 2
        : perpDiff <= 15
          ? 83 - ((perpDiff - 4) / 11) * 18
          : 36;
    const inter = intersectInfiniteLines(g1.p1, g1.p2, g2.p1, g2.p2);
    candidates.push({
      type: 'PERPENDICULAR',
      score,
      reason: perpDiff <= 15 ? `接近直角 (${fmtDeg(physicalAngle)})` : '施加 90° 垂直',
      candidate: { type: 'PERPENDICULAR', entities: [l1.id, l2.id] },
      previewAnchor:
        inter && dist(inter, getEntityMidpoint(doc, l1)!) < Math.max(len1, len2) * 2
          ? { x: inter.x, y: inter.y }
          : undefined,
    });
  }

  // 5. EQUAL length
  if (len1 > 1e-3 && len2 > 1e-3) {
    const diff = Math.abs(len1 - len2);
    const rel = diff / Math.max(len1, len2);
    const score =
      rel <= 0.06 || diff <= 2
        ? 84 - rel * 120
        : rel <= 0.18 || diff <= 5
          ? 74 - rel * 50
          : 30;
    candidates.push({
      type: 'EQUAL',
      score,
      reason: rel <= 0.18 || diff <= 5 ? `长度差 ${fmtMm(diff)}` : '设定两线等长',
      candidate: { type: 'EQUAL', entities: [l1.id, l2.id] },
    });
  }

  // 6. ANGLE (useful fallback when lines meet at a non-cardinal angle)
  if (acuteAngle > 12 && perpDiff > 12) {
    candidates.push({
      type: 'ANGLE',
      score: 48,
      reason: `当前夹角 ${fmtDeg(physicalAngle)}`,
      candidate: {
        type: 'ANGLE',
        entities: [l1.id, l2.id],
        value: Number(physicalAngle.toFixed(1)),
        angleOrient: segAngle.orient,
      },
    });
  }

  // Smart anchor: prefer close endpoint pair, else shared vertex, else midpoint between line midpoints
  const mid1 = getEntityMidpoint(doc, l1)!;
  const mid2 = getEntityMidpoint(doc, l2)!;
  let anchorWorld: Vec2 = { x: (mid1.x + mid2.x) / 2, y: (mid1.y + mid2.y) / 2 };
  if (closestPair && closestPair.distance <= 12) {
    anchorWorld = closestPair.midpoint;
  } else {
    const shared = [l1.p1, l1.p2].find((id) => id === l2.p1 || id === l2.p2);
    if (shared && doc.points[shared]) {
      anchorWorld = { x: doc.points[shared].x, y: doc.points[shared].y };
    }
  }

  return { candidates, anchorWorld };
}

function evaluateLineCurve(
  doc: CadDocument,
  line: LineEntity,
  curve: CircleEntity | ArcEntity
): { candidates: RawCandidate[]; anchorWorld: Vec2 } {
  const g = getLinePoints(doc, line);
  const center = doc.points[curve.center];
  if (!g || !center) return { candidates: [], anchorWorld: { x: 0, y: 0 } };

  const candidates: RawCandidate[] = [];

  // 1. TANGENT proximity: compare perpendicular distance from center to line against radius
  const signedDist = pointToLineSignedDist(center, g.p1, g.p2);
  const absDist = Math.abs(signedDist);
  const tangentGap = Math.abs(absDist - curve.radius);
  const foot = footOfPerpendicular(center, g.p1, g.p2);
  const nearSegment = foot.t >= -0.35 && foot.t <= 1.35;
  const tangentTol = Math.max(8, curve.radius * 0.28);

  {
    const score =
      nearSegment && tangentGap <= 2.5
        ? 97 - tangentGap * 2
        : nearSegment && tangentGap <= tangentTol
          ? 88 - ((tangentGap - 2.5) / Math.max(1, tangentTol - 2.5)) * 20
          : 44;
    candidates.push({
      type: 'TANGENT',
      score,
      reason:
        nearSegment && tangentGap <= tangentTol
          ? `切距差 ${fmtMm(tangentGap)}`
          : '令直线与圆/弧相切',
      candidate: { type: 'TANGENT', entities: [line.id, curve.id] },
      previewAnchor: foot.point,
    });
  }

  // 2. COINCIDENT: line endpoint near circle center or arc endpoints
  const curvePoints = getEntityKeyPoints(curve);
  const closestPair = findClosestDistinctPointPair(doc, [line.p1, line.p2], curvePoints);
  if (closestPair) {
    const gap = closestPair.distance;
    const isCenterTarget = closestPair.pB === curve.center;
    const score =
      gap <= 2.5
        ? 95 - gap * 2
        : gap <= 10
          ? 86 - ((gap - 2.5) / 7.5) * 18
          : gap <= 18
            ? 66 - ((gap - 10) / 8) * 16
            : 30;
    candidates.push({
      type: 'COINCIDENT',
      score,
      reason:
        gap <= 18
          ? `${isCenterTarget ? '端点近圆心' : '端点间距'} ${fmtMm(gap)}`
          : `端点与 ${closestPair.pB} 重合`,
      candidate: {
        type: 'COINCIDENT',
        entities: [line.id, curve.id],
        points: [closestPair.pA, closestPair.pB],
      },
      previewPoints: [closestPair.pA, closestPair.pB],
      previewAnchor: closestPair.midpoint,
    });
  }

  const lineMid = getEntityMidpoint(doc, line)!;
  let anchorWorld: Vec2 = { x: (lineMid.x + center.x) / 2, y: (lineMid.y + center.y) / 2 };
  if (nearSegment && tangentGap <= tangentTol) {
    anchorWorld = foot.point;
  } else if (closestPair && closestPair.distance <= 12) {
    anchorWorld = closestPair.midpoint;
  }

  return { candidates, anchorWorld };
}

function evaluateCurveCurve(
  doc: CadDocument,
  c1: CircleEntity | ArcEntity,
  c2: CircleEntity | ArcEntity
): { candidates: RawCandidate[]; anchorWorld: Vec2 } {
  const p1 = doc.points[c1.center];
  const p2 = doc.points[c2.center];
  if (!p1 || !p2) return { candidates: [], anchorWorld: { x: 0, y: 0 } };

  const candidates: RawCandidate[] = [];
  const dCenters = dist(p1, p2);
  const centerMid: Vec2 = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };

  // 1. CONCENTRIC
  {
    const score =
      dCenters <= 2.5
        ? 96 - dCenters * 2
        : dCenters <= 10
          ? 86 - ((dCenters - 2.5) / 7.5) * 18
          : 34;
    candidates.push({
      type: 'CONCENTRIC',
      score,
      reason: dCenters <= 10 ? `圆心距 ${fmtMm(dCenters)}` : '对齐两圆圆心',
      candidate: { type: 'CONCENTRIC', entities: [c1.id, c2.id] },
      previewPoints: c1.center !== c2.center ? [c1.center, c2.center] : [c1.center],
      previewAnchor: centerMid,
    });
  }

  // 2. TANGENT (external or internal)
  {
    const extGap = Math.abs(dCenters - (c1.radius + c2.radius));
    const intGap = Math.abs(dCenters - Math.abs(c1.radius - c2.radius));
    const isExternal = extGap <= intGap;
    const gap = Math.min(extGap, intGap);
    const tangentTol = Math.max(8, Math.min(c1.radius, c2.radius) * 0.35);

    let tangentAnchor: Vec2 = centerMid;
    if (dCenters > 1e-4) {
      const ux = (p2.x - p1.x) / dCenters;
      const uy = (p2.y - p1.y) / dCenters;
      if (isExternal) {
        tangentAnchor = { x: p1.x + ux * c1.radius, y: p1.y + uy * c1.radius };
      } else if (c1.radius >= c2.radius) {
        tangentAnchor = { x: p1.x + ux * c1.radius, y: p1.y + uy * c1.radius };
      } else {
        tangentAnchor = { x: p2.x - ux * c2.radius, y: p2.y - uy * c2.radius };
      }
    }

    // Avoid falsely recommending internal tangency when concentricity is clearly intended (centers < 1mm apart & different radii)
    const suppressInternalForConcentric =
      !isExternal && dCenters <= 2.0 && Math.abs(c1.radius - c2.radius) > 3.0;

    if (!suppressInternalForConcentric) {
      const score =
        gap <= 2.5
          ? 95 - gap * 2
          : gap <= tangentTol
            ? 85 - ((gap - 2.5) / Math.max(1, tangentTol - 2.5)) * 18
            : 38;
      candidates.push({
        type: 'TANGENT',
        score,
        reason:
          gap <= tangentTol
            ? `${isExternal ? '外切' : '内切'}差 ${fmtMm(gap)}`
            : '令两圆/弧相切',
        candidate: { type: 'TANGENT', entities: [c1.id, c2.id] },
        previewAnchor: tangentAnchor,
      });
    }
  }

  // 3. EQUAL radius
  {
    const rDiff = Math.abs(c1.radius - c2.radius);
    const rel = rDiff / Math.max(1e-3, Math.max(c1.radius, c2.radius));
    const score =
      rel <= 0.06 || rDiff <= 1.5
        ? 89 - rel * 100
        : rel <= 0.18 || rDiff <= 4
          ? 76 - rel * 50
          : 36;
    candidates.push({
      type: 'EQUAL',
      score,
      reason: rel <= 0.18 || rDiff <= 4 ? `半径差 ${fmtMm(rDiff)}` : '设定两圆等径',
      candidate: { type: 'EQUAL', entities: [c1.id, c2.id] },
    });
  }

  // 4. COINCIDENT for ARC + ARC endpoints
  if (c1.type === 'ARC' && c2.type === 'ARC') {
    const closestPair = findClosestDistinctPointPair(doc, [c1.p1, c1.p2], [c2.p1, c2.p2]);
    if (closestPair && closestPair.distance <= 14) {
      const gap = closestPair.distance;
      candidates.push({
        type: 'COINCIDENT',
        score: gap <= 2.5 ? 94 - gap * 2 : 84 - gap * 1.4,
        reason: `弧端点间距 ${fmtMm(gap)}`,
        candidate: {
          type: 'COINCIDENT',
          entities: [c1.id, c2.id],
          points: [closestPair.pA, closestPair.pB],
        },
        previewPoints: [closestPair.pA, closestPair.pB],
        previewAnchor: closestPair.midpoint,
      });
    }
  }

  // Smart anchor
  let anchorWorld: Vec2 = centerMid;
  const topCandidate = [...candidates].sort((a, b) => b.score - a.score)[0];
  if (topCandidate?.previewAnchor && topCandidate.score >= 65) {
    anchorWorld = topCandidate.previewAnchor;
  }

  return { candidates, anchorWorld };
}

/**
 * Computes smart constraint recommendations for a 2-entity selection.
 * Returns null if fewer/more than 2 entities are selected or if no mathematically valid constraints exist.
 */
export function computeSmartRecommendations(
  doc: CadDocument,
  selectedEntities: EntityId[]
): SmartRecommendationResult | null {
  if (selectedEntities.length !== 2) return null;
  const e1 = doc.entities[selectedEntities[0]];
  const e2 = doc.entities[selectedEntities[1]];
  if (!e1 || !e2 || e1.id === e2.id) return null;

  let raw: { candidates: RawCandidate[]; anchorWorld: Vec2 };
  if (e1.type === 'LINE' && e2.type === 'LINE') {
    raw = evaluateLineLine(doc, e1, e2);
  } else if (e1.type === 'LINE' && (e2.type === 'CIRCLE' || e2.type === 'ARC')) {
    raw = evaluateLineCurve(doc, e1, e2);
  } else if ((e1.type === 'CIRCLE' || e1.type === 'ARC') && e2.type === 'LINE') {
    raw = evaluateLineCurve(doc, e2, e1);
  } else if (
    (e1.type === 'CIRCLE' || e1.type === 'ARC') &&
    (e2.type === 'CIRCLE' || e2.type === 'ARC')
  ) {
    raw = evaluateCurveCurve(doc, e1, e2);
  } else {
    return null;
  }

  // Filter strictly through the Jacobian-rank over-constraint checker so only valid independent constraints appear
  const valid: RawCandidate[] = [];
  const seenTypes = new Set<ConstraintType>();
  const sortedRaw = [...raw.candidates].sort((a, b) => b.score - a.score);

  for (const item of sortedRaw) {
    if (seenTypes.has(item.type)) continue;
    const check = checkCandidateConstraint(doc, item.candidate);
    if (!check.allowed) continue;
    seenTypes.add(item.type);
    valid.push(item);
  }

  if (valid.length === 0) return null;

  // Keep up to 5 most relevant buttons so the mini floating toolbar remains ultra-crisp and single-row
  const topValid = valid.slice(0, 5);
  const topScore = topValid[0].score;

  const recommendations: SmartConstraintRecommendation[] = topValid.map((item, idx) => {
    const meta = CONSTRAINT_META[item.type];
    const recommended = item.score >= 65;
    const primary = idx === 0 && topScore >= 60;
    return {
      id: `smart-${item.type}-${e1.id}-${e2.id}`,
      type: item.type,
      label: meta.label,
      symbol: meta.symbol,
      reason: item.reason,
      score: Math.round(item.score),
      recommended,
      primary,
      candidate: item.candidate,
      previewPoints: item.previewPoints,
      previewAnchor: item.previewAnchor,
    };
  });

  // Refine anchorWorld to the primary recommendation's geometric focus point if available
  const anchorWorld =
    recommendations[0]?.primary && recommendations[0].previewAnchor
      ? recommendations[0].previewAnchor
      : raw.anchorWorld;

  return {
    entityIds: [e1.id, e2.id],
    anchorWorld,
    recommendations,
  };
}
