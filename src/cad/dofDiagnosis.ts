/**
 * Pure DOF Root-Cause Diagnosis Engine for 2D Parametric CAD Sketches.
 * Uses exact solver per-entity / per-point DOF projections combined with Jacobian-rank
 * independence checks (`checkCandidateConstraint`) to identify:
 * 1. Missing global datum anchor (rigid-body translation drift)
 * 2. Exact under-constrained entities & free vertices
 * 3. Mathematically verified missing geometric / dimensional constraints that will reduce DOF
 */

import { dist } from './math';
import { checkCandidateConstraint } from './solver';
import {
  CadConstraint,
  CadDocument,
  CadEntity,
  CircleEntity,
  CONSTRAINT_META,
  ConstraintType,
  DofLevel,
  EntityId,
  LineEntity,
  PointId,
  SolveResult,
} from './types';

export interface MissingConstraintHint {
  id: string;
  label: string;
  type: ConstraintType;
  /** Optional 1-click constraint payload that can be applied directly via tryAddConstraint */
  quickApply?: Omit<CadConstraint, 'id'>;
}

export interface DiagnosticIssue {
  id: string;
  kind: 'DATUM_MISSING' | 'ENTITY_UNDER_CONSTRAINED';
  severity: 'HIGH' | 'PARTIAL';
  title: string;
  entityId?: EntityId;
  entityIds: EntityId[];
  pointIds: PointId[];
  remainingDof: number;
  maxDof?: number;
  reasons: string[];
  missingHints: MissingConstraintHint[];
}

export interface DofDiagnosisReport {
  status: 'EMPTY' | 'FULLY_CONSTRAINED' | 'UNDER_CONSTRAINED' | 'OVER_CONSTRAINED';
  totalDof: number;
  jacobianRank: number;
  totalParams: number;
  summary: string;
  issues: DiagnosticIssue[];
  highlightedEntityIds: EntityId[];
  highlightedPointIds: PointId[];
}

function hasAnyFixedAnchor(doc: CadDocument): boolean {
  for (const p of Object.values(doc.points)) {
    if (p.fixed) return true;
  }
  for (const c of Object.values(doc.constraints)) {
    if (c.type === 'FIXED' && c.points && c.points.length > 0) return true;
  }
  return false;
}

function pickBestDatumPoint(doc: CadDocument): { pointId: PointId; entityId?: EntityId } | null {
  const usedPoints = new Map<PointId, { entityId: EntityId; degree: number }>();
  const touch = (pid: PointId, eid: EntityId) => {
    const prev = usedPoints.get(pid);
    if (prev) prev.degree += 1;
    else usedPoints.set(pid, { entityId: eid, degree: 1 });
  };
  for (const e of Object.values(doc.entities)) {
    if (e.type === 'LINE') {
      touch(e.p1, e.id);
      touch(e.p2, e.id);
    } else {
      touch(e.center, e.id);
    }
  }

  // First preference: a point at or very close to the sketch origin (0, 0), breaking ties by connectivity then distance
  let originBestPid: PointId | null = null;
  let originBestDegree = -1;
  let originBestDist = Infinity;
  for (const [pid, meta] of usedPoints.entries()) {
    const pt = doc.points[pid];
    if (!pt) continue;
    const d0 = Math.hypot(pt.x, pt.y);
    if (d0 <= 5.0) {
      if (
        meta.degree > originBestDegree ||
        (meta.degree === originBestDegree && d0 < originBestDist)
      ) {
        originBestPid = pid;
        originBestDegree = meta.degree;
        originBestDist = d0;
      }
    }
  }
  if (originBestPid) {
    return { pointId: originBestPid, entityId: usedPoints.get(originBestPid)?.entityId };
  }

  // Fallback: bottom-leftmost vertex (standard CAD datum corner)
  let bestPid: PointId | null = null;
  let bestScore = Infinity;
  for (const pid of usedPoints.keys()) {
    const pt = doc.points[pid];
    if (!pt) continue;
    const score = pt.x + pt.y;
    if (score < bestScore) {
      bestScore = score;
      bestPid = pid;
    }
  }
  if (!bestPid) return null;
  return { pointId: bestPid, entityId: usedPoints.get(bestPid)?.entityId };
}

function isIndependentCandidate(
  doc: CadDocument,
  candidate: Omit<CadConstraint, 'id'>
): boolean {
  return checkCandidateConstraint(doc, candidate).allowed;
}

function findNearbyUnmergedPoint(
  doc: CadDocument,
  pid: PointId,
  toleranceMm = 4.0
): PointId | null {
  const p = doc.points[pid];
  if (!p) return null;
  for (const other of Object.values(doc.points)) {
    if (other.id === pid) continue;
    if (dist(p, other) <= toleranceMm) {
      const alreadyCoincident = Object.values(doc.constraints).some(
        (c) =>
          c.type === 'COINCIDENT' &&
          c.points &&
          c.points.includes(pid) &&
          c.points.includes(other.id)
      );
      if (!alreadyCoincident) return other.id;
    }
  }
  return null;
}

function diagnoseLine(
  doc: CadDocument,
  line: LineEntity,
  solveResult: SolveResult,
  remaining: number,
  maxDof: number,
  level: DofLevel
): DiagnosticIssue {
  const a = doc.points[line.p1];
  const b = doc.points[line.p2];
  const p1Dof = solveResult.pointDof[line.p1] ?? 0;
  const p2Dof = solveResult.pointDof[line.p2] ?? 0;

  const reasons: string[] = [];
  const missingHints: MissingConstraintHint[] = [];
  const pointIds: PointId[] = [];
  if (p1Dof > 0) pointIds.push(line.p1);
  if (p2Dof > 0) pointIds.push(line.p2);

  if (a && b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    const angleDeg = (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;

    // 1. Check orientation freedom
    if (angleDeg <= 15) {
      const cand: Omit<CadConstraint, 'id'> = { type: 'HORIZONTAL', entities: [line.id] };
      if (isIndependentCandidate(doc, cand)) {
        reasons.push('直线方向未锁定（接近水平）');
        missingHints.push({
          id: `${line.id}-H`,
          label: `施加 水平 ${CONSTRAINT_META.HORIZONTAL.symbol}`,
          type: 'HORIZONTAL',
          quickApply: cand,
        });
      }
    } else if (angleDeg >= 75) {
      const cand: Omit<CadConstraint, 'id'> = { type: 'VERTICAL', entities: [line.id] };
      if (isIndependentCandidate(doc, cand)) {
        reasons.push('直线方向未锁定（接近竖直）');
        missingHints.push({
          id: `${line.id}-V`,
          label: `施加 竖直 ${CONSTRAINT_META.VERTICAL.symbol}`,
          type: 'VERTICAL',
          quickApply: cand,
        });
      }
    } else {
      // Tilted line: check if it can accept an independent angle/orientation constraint
      const hasOrient = Object.values(doc.constraints).some(
        (c) =>
          (c.type === 'ANGLE' ||
            c.type === 'PARALLEL' ||
            c.type === 'PERPENDICULAR' ||
            c.type === 'COLLINEAR') &&
          c.entities.includes(line.id)
      );
      if (!hasOrient && (p1Dof > 0 || p2Dof > 0)) {
        reasons.push('斜线倾角未约束（可标注角度或施加平行/垂直）');
      }
    }

    // 2. Check length freedom
    if (len > 0.5) {
      const roundedLen = Number(len.toFixed(1));
      const lenCand: Omit<CadConstraint, 'id'> = {
        type: 'DISTANCE',
        entities: [line.id],
        value: roundedLen,
      };
      if (isIndependentCandidate(doc, lenCand)) {
        reasons.push(`缺少长度尺寸（当前约 ${roundedLen.toFixed(1)} mm）`);
        missingHints.push({
          id: `${line.id}-LEN`,
          label: `标注长度 L=${roundedLen.toFixed(1)}`,
          type: 'DISTANCE',
          quickApply: lenCand,
        });
      }
    }

    // 3. Check nearby unmerged gap endpoints
    for (const pid of [line.p1, line.p2]) {
      const near = findNearbyUnmergedPoint(doc, pid, 4.0);
      if (near) {
        const coincCand: Omit<CadConstraint, 'id'> = {
          type: 'COINCIDENT',
          entities: [],
          points: [pid, near],
        };
        if (isIndependentCandidate(doc, coincCand)) {
          reasons.push(`端点 ${pid} 与邻近点 ${near} 存在断口未重合`);
          missingHints.push({
            id: `${line.id}-COINC-${pid}`,
            label: `重合 ${pid}•${near}`,
            type: 'COINCIDENT',
            quickApply: coincCand,
          });
          break;
        }
      }
    }

    // 4. Endpoint positional freedom summary if still unexplained
    if (p1Dof > 0 || p2Dof > 0) {
      const freePts: string[] = [];
      if (p1Dof > 0) freePts.push(`${line.p1}(${p1Dof} DOF)`);
      if (p2Dof > 0) freePts.push(`${line.p2}(${p2Dof} DOF)`);
      if (reasons.length === 0 || (p1Dof === 2 && p2Dof === 2)) {
        reasons.push(`端点位置未完全定位：${freePts.join('、')}`);
      }
    }
  }

  if (reasons.length === 0) {
    reasons.push(`直线存在 ${remaining} 个未定义自由度，请补充定位距离或几何关系`);
  }

  return {
    id: `entity-${line.id}`,
    kind: 'ENTITY_UNDER_CONSTRAINED',
    severity: level === 'HIGH' ? 'HIGH' : 'PARTIAL',
    title: `直线 ${line.id}`,
    entityId: line.id,
    entityIds: [line.id],
    pointIds,
    remainingDof: remaining,
    maxDof,
    reasons,
    missingHints,
  };
}

function diagnoseCircle(
  doc: CadDocument,
  circle: CircleEntity,
  solveResult: SolveResult,
  remaining: number,
  maxDof: number,
  level: DofLevel
): DiagnosticIssue {
  const center = doc.points[circle.center];
  const centerDof = solveResult.pointDof[circle.center] ?? 0;
  const reasons: string[] = [];
  const missingHints: MissingConstraintHint[] = [];
  const pointIds: PointId[] = centerDof > 0 ? [circle.center] : [];

  // 1. Check diameter / radius freedom
  const diaVal = Number((circle.radius * 2).toFixed(1));
  const diaCand: Omit<CadConstraint, 'id'> = {
    type: 'DIAMETER',
    entities: [circle.id],
    value: diaVal,
  };
  if (isIndependentCandidate(doc, diaCand)) {
    // Check if another circle has almost identical radius (suggest EQUAL too)
    const peerEqual = Object.values(doc.entities).find(
      (o): o is CircleEntity =>
        o.type === 'CIRCLE' &&
        o.id !== circle.id &&
        Math.abs(o.radius - circle.radius) <= 1.2 &&
        isIndependentCandidate(doc, { type: 'EQUAL', entities: [o.id, circle.id] })
    );

    reasons.push(`缺少直径/半径尺寸（当前 Ø${diaVal.toFixed(1)} mm）`);
    missingHints.push({
      id: `${circle.id}-DIA`,
      label: `标注 Ø${diaVal.toFixed(1)}`,
      type: 'DIAMETER',
      quickApply: diaCand,
    });
    if (peerEqual) {
      missingHints.push({
        id: `${circle.id}-EQ-${peerEqual.id}`,
        label: `与 ${peerEqual.id} 等径 =`,
        type: 'EQUAL',
        quickApply: { type: 'EQUAL', entities: [peerEqual.id, circle.id] },
      });
    }
  }

  // 2. Check center position freedom
  if (centerDof > 0 && center) {
    // Check if nearly concentric with another circle
    const peerConcentric = Object.values(doc.entities).find((o) => {
      if (o.id === circle.id || (o.type !== 'CIRCLE' && o.type !== 'ARC')) return false;
      const oc = doc.points[o.center];
      return (
        oc &&
        dist(center, oc) <= 4.0 &&
        isIndependentCandidate(doc, { type: 'CONCENTRIC', entities: [o.id, circle.id] })
      );
    });

    if (peerConcentric) {
      reasons.push(`圆心 ${circle.center} 接近 ${peerConcentric.id} 圆心但未施加同心约束`);
      missingHints.push({
        id: `${circle.id}-CONC-${peerConcentric.id}`,
        label: `与 ${peerConcentric.id} 同心 ◎`,
        type: 'CONCENTRIC',
        quickApply: { type: 'CONCENTRIC', entities: [peerConcentric.id, circle.id] },
      });
    } else {
      reasons.push(`圆心 ${circle.center} 位置未完全定位（剩余 ${centerDof} DOF，可标注圆心距或固定基准）`);
    }
  }

  if (reasons.length === 0) {
    reasons.push(`圆存在 ${remaining} 个未定义自由度`);
  }

  return {
    id: `entity-${circle.id}`,
    kind: 'ENTITY_UNDER_CONSTRAINED',
    severity: level === 'HIGH' ? 'HIGH' : 'PARTIAL',
    title: `圆 ${circle.id}`,
    entityId: circle.id,
    entityIds: [circle.id],
    pointIds,
    remainingDof: remaining,
    maxDof,
    reasons,
    missingHints,
  };
}

function diagnoseArc(
  doc: CadDocument,
  arc: Extract<CadEntity, { type: 'ARC' }>,
  solveResult: SolveResult,
  remaining: number,
  maxDof: number,
  level: DofLevel
): DiagnosticIssue {
  const cDof = solveResult.pointDof[arc.center] ?? 0;
  const p1Dof = solveResult.pointDof[arc.p1] ?? 0;
  const p2Dof = solveResult.pointDof[arc.p2] ?? 0;
  const reasons: string[] = [];
  const missingHints: MissingConstraintHint[] = [];
  const pointIds: PointId[] = [];
  if (cDof > 0) pointIds.push(arc.center);
  if (p1Dof > 0) pointIds.push(arc.p1);
  if (p2Dof > 0) pointIds.push(arc.p2);

  const rVal = Number(arc.radius.toFixed(1));
  const rCand: Omit<CadConstraint, 'id'> = {
    type: 'RADIUS',
    entities: [arc.id],
    value: rVal,
  };
  if (isIndependentCandidate(doc, rCand)) {
    reasons.push(`缺少圆弧半径尺寸（当前 R${rVal.toFixed(1)} mm）`);
    missingHints.push({
      id: `${arc.id}-RAD`,
      label: `标注 R${rVal.toFixed(1)}`,
      type: 'RADIUS',
      quickApply: rCand,
    });
  }
  if (cDof > 0) {
    reasons.push(`圆心 ${arc.center} 坐标未完全定位（剩余 ${cDof} DOF）`);
  }
  if (p1Dof > 0 || p2Dof > 0) {
    reasons.push('圆弧起点或终点未锁定（可施加相切、重合或定位尺寸）');
  }
  if (reasons.length === 0) {
    reasons.push(`圆弧存在 ${remaining} 个未定义自由度`);
  }

  return {
    id: `entity-${arc.id}`,
    kind: 'ENTITY_UNDER_CONSTRAINED',
    severity: level === 'HIGH' ? 'HIGH' : 'PARTIAL',
    title: `圆弧 ${arc.id}`,
    entityId: arc.id,
    entityIds: [arc.id],
    pointIds,
    remainingDof: remaining,
    maxDof,
    reasons,
    missingHints,
  };
}

/**
 * Analyzes an entire CAD document and solver state to produce an actionable DOF diagnosis report.
 */
export function diagnoseUnderConstrainedDof(
  doc: CadDocument,
  solveResult: SolveResult
): DofDiagnosisReport {
  const entities = Object.values(doc.entities);
  if (entities.length === 0) {
    return {
      status: 'EMPTY',
      totalDof: 0,
      jacobianRank: 0,
      totalParams: 0,
      summary: '当前草图暂无图元，请先绘制图形或导入图纸后再执行 DOF 诊断。',
      issues: [],
      highlightedEntityIds: [],
      highlightedPointIds: [],
    };
  }

  if (solveResult.status === 'OVER_CONSTRAINED') {
    return {
      status: 'OVER_CONSTRAINED',
      totalDof: solveResult.dof,
      jacobianRank: solveResult.jacobianRank,
      totalParams: solveResult.totalParams,
      summary: '检测到求解异常或过约束，请检查近期添加的尺寸或删除冲突约束后重试。',
      issues: [],
      highlightedEntityIds: [],
      highlightedPointIds: [],
    };
  }

  if (solveResult.dof === 0 && solveResult.status === 'FULLY_CONSTRAINED') {
    return {
      status: 'FULLY_CONSTRAINED',
      totalDof: 0,
      jacobianRank: solveResult.jacobianRank,
      totalParams: solveResult.totalParams,
      summary: `当前草图已完全约束（DOF = 0，雅可比秩 ${solveResult.jacobianRank}/${solveResult.totalParams}），所有图元均已唯一确定。`,
      issues: [],
      highlightedEntityIds: [],
      highlightedPointIds: [],
    };
  }

  const issues: DiagnosticIssue[] = [];
  const highlightedEntitySet = new Set<EntityId>();
  const highlightedPointSet = new Set<PointId>();

  // 1. Check global datum anchor
  if (!hasAnyFixedAnchor(doc)) {
    const datum = pickBestDatumPoint(doc);
    if (datum && doc.points[datum.pointId]) {
      const pt = doc.points[datum.pointId];
      const fixCand: Omit<CadConstraint, 'id'> = {
        type: 'FIXED',
        entities: [],
        points: [datum.pointId],
        fixedPos: { x: pt.x, y: pt.y },
      };
      if (isIndependentCandidate(doc, fixCand)) {
        issues.push({
          id: 'datum-missing',
          kind: 'DATUM_MISSING',
          severity: 'HIGH',
          title: '缺少全局基准固定点',
          entityIds: datum.entityId ? [datum.entityId] : [],
          pointIds: [datum.pointId],
          remainingDof: 2,
          reasons: [
            `草图未固定任何基准原点，整体可自由平移（+2 DOF）；建议锚定参考点 ${datum.pointId}。`,
          ],
          missingHints: [
            {
              id: `fix-${datum.pointId}`,
              label: `固定基准点 ${datum.pointId} ⚓`,
              type: 'FIXED',
              quickApply: fixCand,
            },
          ],
        });
        highlightedPointSet.add(datum.pointId);
        if (datum.entityId) highlightedEntitySet.add(datum.entityId);
      }
    }
  }

  // 2. Per-entity root-cause analysis sorted by remaining DOF descending
  const underEntities = entities
    .map((e) => ({
      entity: e,
      dof: solveResult.entityDof[e.id] ?? {
        remaining: 0,
        max: e.type === 'LINE' ? 4 : e.type === 'CIRCLE' ? 3 : 5,
        ratio: 0,
        level: 'FULLY' as DofLevel,
      },
    }))
    .filter((item) => item.dof.remaining > 0)
    .sort((a, b) => b.dof.remaining - a.dof.remaining);

  for (const { entity, dof } of underEntities) {
    let issue: DiagnosticIssue;
    if (entity.type === 'LINE') {
      issue = diagnoseLine(doc, entity, solveResult, dof.remaining, dof.max, dof.level);
    } else if (entity.type === 'CIRCLE') {
      issue = diagnoseCircle(doc, entity, solveResult, dof.remaining, dof.max, dof.level);
    } else {
      issue = diagnoseArc(doc, entity, solveResult, dof.remaining, dof.max, dof.level);
    }

    issues.push(issue);
    for (const eid of issue.entityIds) highlightedEntitySet.add(eid);
    for (const pid of issue.pointIds) highlightedPointSet.add(pid);
  }

  const entityCount = underEntities.length;
  const datumNote = !hasAnyFixedAnchor(doc) ? '（含缺少基准固定点）' : '';
  const summary = `检测到 ${solveResult.dof} 个未定义自由度，涉及 ${entityCount} 个欠约束图元${datumNote}，已在画布高亮定位。`;

  return {
    status: 'UNDER_CONSTRAINED',
    totalDof: solveResult.dof,
    jacobianRank: solveResult.jacobianRank,
    totalParams: solveResult.totalParams,
    summary,
    issues,
    highlightedEntityIds: Array.from(highlightedEntitySet),
    highlightedPointIds: Array.from(highlightedPointSet),
  };
}
