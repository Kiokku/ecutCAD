/**
 * Parametric 2D Geometric Constraint Solver & Over-Constraint Interception Engine
 *
 * Modeled after open-source CAD kernels (SolveSpace / FreeCAD PlaneGCS / D-Cubed):
 * 1. Builds parameter vector q = [x_i, y_i, ..., r_k, ...]
 * 2. Evaluates smooth constraint residual equations F(q) = 0 (including implicit ARC radius consistency)
 * 3. Computes numerical Jacobian J(q) via central differences
 * 4. Solves F(q) = 0 with damped Levenberg-Marquardt / Gauss-Newton iterations
 * 5. Detects BOTH redundant over-constraints (linear dependency in Jacobian with 0 residual,
 *    e.g., L1 ⊥ L2 and L1 ∥ L3 => L2 ⊥ L3 is redundant!) AND contradictory over-constraints
 *    (unsatisfiable residual or incompatible equations), returning the exact minimal
 *    implying/conflicting constraint chain.
 */

import {
  computeRowSpaceBasis,
  computeSegmentAngleGeometry,
  findMinimalSpanningSubset,
  orthogonalResidualNorm,
  solveLinearSystem,
} from './math';
import {
  ArcEntity,
  CadConstraint,
  CadDocument,
  CadEntity,
  CadPoint,
  CircleEntity,
  CONSTRAINT_META,
  ConstraintId,
  DofLevel,
  EntityDofInfo,
  EntityId,
  LineEntity,
  OverConstraintCheck,
  PointId,
  SolveResult,
} from './types';

/**
 * Classify an entity's remaining degrees of freedom into color-coding tiers:
 * - FULLY: 0 DOF (green)
 * - PARTIAL: partially constrained, remaining <= 50% of max DOF (amber)
 * - HIGH: high freedom / largely unconstrained, remaining > 50% of max DOF (red)
 */
export function classifyDofLevel(remaining: number, max: number): DofLevel {
  if (remaining <= 0) return 'FULLY';
  const ratio = max > 0 ? remaining / max : 1;
  if (remaining === 1 || ratio <= 0.5) return 'PARTIAL';
  return 'HIGH';
}

/**
 * Compute exact integer local degrees of freedom for a parameter index subset S
 * given an orthonormal basis B of the Jacobian row space.
 * The projection of the null space onto coordinates S has Gram matrix G = I - B_S^T B_S,
 * whose rank equals the exact number of independent free motions of those coordinates.
 */
function computeSubsetDof(basis: number[][], indices: number[]): number {
  const k = indices.length;
  if (k === 0) return 0;
  if (basis.length === 0) return k;

  const G: number[][] = Array.from({ length: k }, (_, a) => {
    const row = new Array<number>(k);
    const ia = indices[a];
    for (let b = 0; b < k; b++) {
      const ib = indices[b];
      let dot = 0;
      for (let r = 0; r < basis.length; r++) {
        dot += basis[r][ia] * basis[r][ib];
      }
      row[b] = (a === b ? 1 : 0) - dot;
    }
    return row;
  });

  return computeRowSpaceBasis(G, 1e-3).rank;
}

interface ParamMap {
  /** Total scalar parameters */
  count: number;
  pointX: Record<PointId, number>;
  pointY: Record<PointId, number>;
  entityR: Record<EntityId, number>;
  /** Initial parameter values */
  q0: number[];
}

export interface SoftPullTarget {
  pointId: PointId;
  x: number;
  y: number;
  weight?: number;
}

interface EquationSpec {
  /** Which constraint produced this equation (null for intrinsic entity equations like arc radius) */
  constraintId: ConstraintId | null;
  evalResidual: (q: number[]) => number;
  weight: number;
}

function buildParamMap(doc: CadDocument): ParamMap {
  const pointX: Record<PointId, number> = {};
  const pointY: Record<PointId, number> = {};
  const entityR: Record<EntityId, number> = {};
  const q0: number[] = [];

  // Only include points referenced by at least one entity
  const usedPoints = new Set<PointId>();
  for (const e of Object.values(doc.entities)) {
    if (e.type === 'LINE') {
      usedPoints.add(e.p1);
      usedPoints.add(e.p2);
    } else if (e.type === 'CIRCLE') {
      usedPoints.add(e.center);
    } else if (e.type === 'ARC') {
      usedPoints.add(e.center);
      usedPoints.add(e.p1);
      usedPoints.add(e.p2);
    }
  }

  for (const pid of Object.keys(doc.points).sort()) {
    if (!usedPoints.has(pid)) continue;
    const pt = doc.points[pid];
    pointX[pid] = q0.length;
    q0.push(pt.x);
    pointY[pid] = q0.length;
    q0.push(pt.y);
  }

  for (const eid of Object.keys(doc.entities).sort()) {
    const e = doc.entities[eid];
    if (e.type === 'CIRCLE' || e.type === 'ARC') {
      entityR[eid] = q0.length;
      q0.push(e.radius);
    }
  }

  return { count: q0.length, pointX, pointY, entityR, q0 };
}

function getPt(q: number[], pm: ParamMap, pid: PointId): { x: number; y: number } {
  return { x: q[pm.pointX[pid]], y: q[pm.pointY[pid]] };
}

/**
 * Compile a single constraint into 1 or 2 smooth residual equations f(q) = 0.
 * All angular/direction residuals are normalized by line length so Jacobian rows are well-scaled.
 */
function compileConstraintEquations(
  doc: CadDocument,
  pm: ParamMap,
  c: CadConstraint
): EquationSpec[] {
  const eqs: EquationSpec[] = [];
  const push = (fn: (q: number[]) => number, weight = 1.0) => {
    eqs.push({ constraintId: c.id, evalResidual: fn, weight });
  };

  const getLine = (idx: number): LineEntity | null => {
    const e = doc.entities[c.entities[idx]];
    return e && e.type === 'LINE' ? e : null;
  };
  const getRound = (idx: number): CircleEntity | ArcEntity | null => {
    const e = doc.entities[c.entities[idx]];
    return e && (e.type === 'CIRCLE' || e.type === 'ARC') ? e : null;
  };

  switch (c.type) {
    case 'HORIZONTAL': {
      const l = getLine(0);
      if (!l) break;
      push((q) => {
        const a = getPt(q, pm, l.p1);
        const b = getPt(q, pm, l.p2);
        return b.y - a.y;
      });
      break;
    }

    case 'VERTICAL': {
      const l = getLine(0);
      if (!l) break;
      push((q) => {
        const a = getPt(q, pm, l.p1);
        const b = getPt(q, pm, l.p2);
        return b.x - a.x;
      });
      break;
    }

    case 'PARALLEL': {
      const l1 = getLine(0);
      const l2 = getLine(1);
      if (!l1 || !l2) break;
      push((q) => {
        const a1 = getPt(q, pm, l1.p1);
        const a2 = getPt(q, pm, l1.p2);
        const b1 = getPt(q, pm, l2.p1);
        const b2 = getPt(q, pm, l2.p2);
        const dx1 = a2.x - a1.x;
        const dy1 = a2.y - a1.y;
        const dx2 = b2.x - b1.x;
        const dy2 = b2.y - b1.y;
        const len1 = Math.max(1e-4, Math.hypot(dx1, dy1));
        const len2 = Math.max(1e-4, Math.hypot(dx2, dy2));
        return ((dx1 * dy2 - dy1 * dx2) / (len1 * len2)) * 50;
      });
      break;
    }

    case 'PERPENDICULAR': {
      const l1 = getLine(0);
      const l2 = getLine(1);
      if (!l1 || !l2) break;
      push((q) => {
        const a1 = getPt(q, pm, l1.p1);
        const a2 = getPt(q, pm, l1.p2);
        const b1 = getPt(q, pm, l2.p1);
        const b2 = getPt(q, pm, l2.p2);
        const dx1 = a2.x - a1.x;
        const dy1 = a2.y - a1.y;
        const dx2 = b2.x - b1.x;
        const dy2 = b2.y - b1.y;
        const len1 = Math.max(1e-4, Math.hypot(dx1, dy1));
        const len2 = Math.max(1e-4, Math.hypot(dx2, dy2));
        return ((dx1 * dx2 + dy1 * dy2) / (len1 * len2)) * 50;
      });
      break;
    }

    case 'COLLINEAR': {
      const l1 = getLine(0);
      const l2 = getLine(1);
      if (!l1 || !l2) break;
      // Equation 1: b1 lies on infinite line l1
      push((q) => {
        const a1 = getPt(q, pm, l1.p1);
        const a2 = getPt(q, pm, l1.p2);
        const b1 = getPt(q, pm, l2.p1);
        const dx1 = a2.x - a1.x;
        const dy1 = a2.y - a1.y;
        const len1 = Math.max(1e-4, Math.hypot(dx1, dy1));
        return ((b1.x - a1.x) * dy1 - (b1.y - a1.y) * dx1) / len1;
      });
      // Equation 2: b2 lies on infinite line l1
      push((q) => {
        const a1 = getPt(q, pm, l1.p1);
        const a2 = getPt(q, pm, l1.p2);
        const b2 = getPt(q, pm, l2.p2);
        const dx1 = a2.x - a1.x;
        const dy1 = a2.y - a1.y;
        const len1 = Math.max(1e-4, Math.hypot(dx1, dy1));
        return ((b2.x - a1.x) * dy1 - (b2.y - a1.y) * dx1) / len1;
      });
      break;
    }

    case 'COINCIDENT': {
      if (!c.points || c.points.length < 2) break;
      const [p1, p2] = c.points;
      if (pm.pointX[p1] === undefined || pm.pointX[p2] === undefined) break;
      push((q) => q[pm.pointX[p1]] - q[pm.pointX[p2]]);
      push((q) => q[pm.pointY[p1]] - q[pm.pointY[p2]]);
      break;
    }

    case 'CONCENTRIC': {
      const r1 = getRound(0);
      const r2 = getRound(1);
      if (!r1 || !r2) break;
      if (r1.center === r2.center) break;
      push((q) => q[pm.pointX[r1.center]] - q[pm.pointX[r2.center]]);
      push((q) => q[pm.pointY[r1.center]] - q[pm.pointY[r2.center]]);
      break;
    }

    case 'TANGENT': {
      const e1 = doc.entities[c.entities[0]];
      const e2 = doc.entities[c.entities[1]];
      if (!e1 || !e2) break;

      if (
        (e1.type === 'LINE' && (e2.type === 'CIRCLE' || e2.type === 'ARC')) ||
        (e2.type === 'LINE' && (e1.type === 'CIRCLE' || e1.type === 'ARC'))
      ) {
        const line = (e1.type === 'LINE' ? e1 : e2) as LineEntity;
        const round = (e1.type === 'LINE' ? e2 : e1) as CircleEntity | ArcEntity;

        // If an ARC shares an endpoint with the LINE (classic fillet tangency),
        // point-to-line distance has a degenerate gradient parallel to the arc radius invariant!
        // Standard CAD kernel formulation (PlaneGCS/SolveSpace): radius vector (sharedPt - center) ⊥ line!
        let sharedPt: PointId | null = null;
        if (round.type === 'ARC') {
          if (line.p1 === round.p1 || line.p2 === round.p1) sharedPt = round.p1;
          else if (line.p1 === round.p2 || line.p2 === round.p2) sharedPt = round.p2;
        }

        if (sharedPt) {
          const sp = sharedPt;
          push((q) => {
            const a = getPt(q, pm, line.p1);
            const b = getPt(q, pm, line.p2);
            const ctr = getPt(q, pm, round.center);
            const tPt = getPt(q, pm, sp);
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const rx = tPt.x - ctr.x;
            const ry = tPt.y - ctr.y;
            const lenL = Math.max(1e-4, Math.hypot(dx, dy));
            const lenR = Math.max(1e-4, Math.hypot(rx, ry));
            return ((dx * rx + dy * ry) / (lenL * lenR)) * 50;
          });
        } else {
          // Non-endpoint tangency: signed perpendicular distance from center to line equals ±r
          const a0 = doc.points[line.p1];
          const b0 = doc.points[line.p2];
          const c0 = doc.points[round.center];
          const dx0 = b0.x - a0.x;
          const dy0 = b0.y - a0.y;
          const len0 = Math.max(1e-4, Math.hypot(dx0, dy0));
          const signed0 = ((c0.x - a0.x) * dy0 - (c0.y - a0.y) * dx0) / len0;
          const sign = signed0 >= 0 ? 1 : -1;

          push((q) => {
            const a = getPt(q, pm, line.p1);
            const b = getPt(q, pm, line.p2);
            const ctr = getPt(q, pm, round.center);
            const r = q[pm.entityR[round.id]];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const len = Math.max(1e-4, Math.hypot(dx, dy));
            const signedDist = ((ctr.x - a.x) * dy - (ctr.y - a.y) * dx) / len;
            return signedDist - sign * r;
          });
        }
      } else if (
        (e1.type === 'CIRCLE' || e1.type === 'ARC') &&
        (e2.type === 'CIRCLE' || e2.type === 'ARC')
      ) {
        const c1 = doc.points[e1.center];
        const c2 = doc.points[e2.center];
        const d0 = Math.hypot(c2.x - c1.x, c2.y - c1.y);
        const internal = Math.abs(d0 - Math.abs(e1.radius - e2.radius)) < Math.abs(d0 - (e1.radius + e2.radius));
        push((q) => {
          const p1 = getPt(q, pm, e1.center);
          const p2 = getPt(q, pm, e2.center);
          const r1 = q[pm.entityR[e1.id]];
          const r2 = q[pm.entityR[e2.id]];
          const d = Math.hypot(p2.x - p1.x, p2.y - p1.y);
          return internal ? d - Math.abs(r1 - r2) : d - (r1 + r2);
        });
      }
      break;
    }

    case 'EQUAL': {
      const e1 = doc.entities[c.entities[0]];
      const e2 = doc.entities[c.entities[1]];
      if (!e1 || !e2) break;
      if (e1.type === 'LINE' && e2.type === 'LINE') {
        push((q) => {
          const a1 = getPt(q, pm, e1.p1);
          const a2 = getPt(q, pm, e1.p2);
          const b1 = getPt(q, pm, e2.p1);
          const b2 = getPt(q, pm, e2.p2);
          return Math.hypot(a2.x - a1.x, a2.y - a1.y) - Math.hypot(b2.x - b1.x, b2.y - b1.y);
        });
      } else if (
        (e1.type === 'CIRCLE' || e1.type === 'ARC') &&
        (e2.type === 'CIRCLE' || e2.type === 'ARC')
      ) {
        push((q) => q[pm.entityR[e1.id]] - q[pm.entityR[e2.id]]);
      }
      break;
    }

    case 'SYMMETRIC': {
      const axis = getLine(0);
      if (!axis || !c.points || c.points.length < 2) break;
      const [pA, pB] = c.points;
      if (pA === pB || pm.pointX[pA] === undefined || pm.pointX[pB] === undefined) break;
      // Equation 1: Midpoint of (pA, pB) lies on the infinite symmetry axis line
      push((q) => {
        const a1 = getPt(q, pm, axis.p1);
        const a2 = getPt(q, pm, axis.p2);
        const ptA = getPt(q, pm, pA);
        const ptB = getPt(q, pm, pB);
        const dx = a2.x - a1.x;
        const dy = a2.y - a1.y;
        const len = Math.max(1e-4, Math.hypot(dx, dy));
        const mx = (ptA.x + ptB.x) * 0.5;
        const my = (ptA.y + ptB.y) * 0.5;
        return ((mx - a1.x) * dy - (my - a1.y) * dx) / len;
      });
      // Equation 2: Vector (pB - pA) is perpendicular to the symmetry axis line
      push((q) => {
        const a1 = getPt(q, pm, axis.p1);
        const a2 = getPt(q, pm, axis.p2);
        const ptA = getPt(q, pm, pA);
        const ptB = getPt(q, pm, pB);
        const dx = a2.x - a1.x;
        const dy = a2.y - a1.y;
        const len = Math.max(1e-4, Math.hypot(dx, dy));
        return ((ptB.x - ptA.x) * dx + (ptB.y - ptA.y) * dy) / len;
      });
      break;
    }

    case 'OFFSET': {
      if (!c.points || c.points.length < 2 || !c.offsetVec) break;
      const [srcPid, clonePid] = c.points;
      if (
        srcPid === clonePid ||
        pm.pointX[srcPid] === undefined ||
        pm.pointX[clonePid] === undefined
      ) {
        break;
      }
      const { dx, dy } = c.offsetVec;
      const axis = c.offsetAxis ?? 'XY';
      if (axis === 'XY' || axis === 'X') {
        push((q) => q[pm.pointX[clonePid]] - q[pm.pointX[srcPid]] - dx);
      }
      if (axis === 'XY' || axis === 'Y') {
        push((q) => q[pm.pointY[clonePid]] - q[pm.pointY[srcPid]] - dy);
      }
      break;
    }

    case 'FIXED': {
      const pid = c.points?.[0];
      if (!pid || pm.pointX[pid] === undefined) break;
      const fx = c.fixedPos?.x ?? doc.points[pid].x;
      const fy = c.fixedPos?.y ?? doc.points[pid].y;
      push((q) => q[pm.pointX[pid]] - fx);
      push((q) => q[pm.pointY[pid]] - fy);
      break;
    }

    case 'DISTANCE': {
      const val = c.value ?? 50;
      if (c.points && c.points.length === 2) {
        const [p1, p2] = c.points;
        if (pm.pointX[p1] === undefined || pm.pointX[p2] === undefined) break;
        push((q) => {
          const a = getPt(q, pm, p1);
          const b = getPt(q, pm, p2);
          return Math.hypot(b.x - a.x, b.y - a.y) - val;
        });
      } else if (c.entities.length === 1) {
        const l = getLine(0);
        if (!l) break;
        push((q) => {
          const a = getPt(q, pm, l.p1);
          const b = getPt(q, pm, l.p2);
          return Math.hypot(b.x - a.x, b.y - a.y) - val;
        });
      } else if (c.entities.length === 2) {
        const l1 = getLine(0);
        const l2 = getLine(1);
        if (l1 && l2) {
          // Distance between parallel lines: signed perpendicular distance from midpoint of l2 to infinite line l1
          const a0 = doc.points[l1.p1];
          const b0 = doc.points[l1.p2];
          const m0x = (doc.points[l2.p1].x + doc.points[l2.p2].x) / 2;
          const m0y = (doc.points[l2.p1].y + doc.points[l2.p2].y) / 2;
          const dx0 = b0.x - a0.x;
          const dy0 = b0.y - a0.y;
          const len0 = Math.max(1e-4, Math.hypot(dx0, dy0));
          const signed0 = ((m0x - a0.x) * dy0 - (m0y - a0.y) * dx0) / len0;
          const sign = signed0 >= 0 ? 1 : -1;

          push((q) => {
            const a = getPt(q, pm, l1.p1);
            const b = getPt(q, pm, l1.p2);
            const c1 = getPt(q, pm, l2.p1);
            const c2 = getPt(q, pm, l2.p2);
            const mx = (c1.x + c2.x) / 2;
            const my = (c1.y + c2.y) / 2;
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const len = Math.max(1e-4, Math.hypot(dx, dy));
            const signed = ((mx - a.x) * dy - (my - a.y) * dx) / len;
            return signed - sign * val;
          });
        } else {
          // Center-to-center distance between two circles/arcs
          const r1 = getRound(0);
          const r2 = getRound(1);
          if (r1 && r2) {
            push((q) => {
              const p1 = getPt(q, pm, r1.center);
              const p2 = getPt(q, pm, r2.center);
              return Math.hypot(p2.x - p1.x, p2.y - p1.y) - val;
            });
          }
        }
      }
      break;
    }

    case 'RADIUS': {
      const rEnt = getRound(0);
      if (!rEnt) break;
      const val = Math.max(0.5, c.value ?? rEnt.radius);
      push((q) => q[pm.entityR[rEnt.id]] - val);
      break;
    }

    case 'DIAMETER': {
      const rEnt = getRound(0);
      if (!rEnt) break;
      const val = Math.max(1, c.value ?? rEnt.radius * 2);
      push((q) => 2 * q[pm.entityR[rEnt.id]] - val);
      break;
    }

    case 'ANGLE': {
      const l1 = getLine(0);
      const l2 = getLine(1);
      if (!l1 || !l2) break;
      const p1a = doc.points[l1.p1];
      const p1b = doc.points[l1.p2];
      const p2a = doc.points[l2.p1];
      const p2b = doc.points[l2.p2];
      const [s1, s2] =
        c.angleOrient ??
        (p1a && p1b && p2a && p2b
          ? computeSegmentAngleGeometry(p1a, p1b, p2a, p2b).orient
          : [1, 1]);
      const targetRad = ((c.value ?? 90) * Math.PI) / 180;
      const targetCos = Math.cos(targetRad);
      push((q) => {
        const a1 = getPt(q, pm, l1.p1);
        const a2 = getPt(q, pm, l1.p2);
        const b1 = getPt(q, pm, l2.p1);
        const b2 = getPt(q, pm, l2.p2);
        const dx1 = s1 * (a2.x - a1.x);
        const dy1 = s1 * (a2.y - a1.y);
        const dx2 = s2 * (b2.x - b1.x);
        const dy2 = s2 * (b2.y - b1.y);
        const len1 = Math.max(1e-4, Math.hypot(dx1, dy1));
        const len2 = Math.max(1e-4, Math.hypot(dx2, dy2));
        const curCos = (dx1 * dx2 + dy1 * dy2) / (len1 * len2);
        return (curCos - targetCos) * 50;
      });
      break;
    }
  }

  return eqs;
}

/**
 * Compile all implicit entity consistency equations (e.g., Arc p1 & p2 must stay at distance `radius` from center)
 * plus all user/auto constraints.
 */
function compileAllEquations(
  doc: CadDocument,
  pm: ParamMap,
  extraConstraint?: CadConstraint
): EquationSpec[] {
  const eqs: EquationSpec[] = [];

  // Implicit entity invariants for ARC: dist(p1, center) = r and dist(p2, center) = r
  for (const e of Object.values(doc.entities)) {
    if (e.type === 'ARC') {
      eqs.push({
        constraintId: null,
        weight: 1.5,
        evalResidual: (q) => {
          const c = getPt(q, pm, e.center);
          const p1 = getPt(q, pm, e.p1);
          return Math.hypot(p1.x - c.x, p1.y - c.y) - q[pm.entityR[e.id]];
        },
      });
      eqs.push({
        constraintId: null,
        weight: 1.5,
        evalResidual: (q) => {
          const c = getPt(q, pm, e.center);
          const p2 = getPt(q, pm, e.p2);
          return Math.hypot(p2.x - c.x, p2.y - c.y) - q[pm.entityR[e.id]];
        },
      });
    }
  }

  // Implicit FIXED points marked directly on point.fixed without an explicit FIXED constraint
  const explicitFixedPoints = new Set<PointId>();
  for (const c of Object.values(doc.constraints)) {
    if (c.type === 'FIXED' && c.points) {
      for (const pid of c.points) explicitFixedPoints.add(pid);
    }
  }
  for (const p of Object.values(doc.points)) {
    if (p.fixed && !explicitFixedPoints.has(p.id) && pm.pointX[p.id] !== undefined) {
      const fx = p.x;
      const fy = p.y;
      eqs.push({ constraintId: null, weight: 1.0, evalResidual: (q) => q[pm.pointX[p.id]] - fx });
      eqs.push({ constraintId: null, weight: 1.0, evalResidual: (q) => q[pm.pointY[p.id]] - fy });
    }
  }

  for (const c of Object.values(doc.constraints)) {
    eqs.push(...compileConstraintEquations(doc, pm, c));
  }
  if (extraConstraint) {
    eqs.push(...compileConstraintEquations(doc, pm, extraConstraint));
  }
  return eqs;
}

function evaluateResiduals(eqs: EquationSpec[], q: number[]): number[] {
  return eqs.map((eq) => eq.evalResidual(q) * eq.weight);
}

function computeJacobian(eqs: EquationSpec[], q: number[]): number[][] {
  const m = eqs.length;
  const n = q.length;
  const J: number[][] = Array.from({ length: m }, () => new Array<number>(n).fill(0));
  const h = 1e-6;
  const qTemp = [...q];

  for (let j = 0; j < n; j++) {
    const orig = qTemp[j];
    qTemp[j] = orig + h;
    const fPlus = eqs.map((eq) => eq.evalResidual(qTemp) * eq.weight);
    qTemp[j] = orig - h;
    const fMinus = eqs.map((eq) => eq.evalResidual(qTemp) * eq.weight);
    qTemp[j] = orig;

    for (let i = 0; i < m; i++) {
      J[i][j] = (fPlus[i] - fMinus[i]) / (2 * h);
    }
  }
  return J;
}

/**
 * Solve the constraint system via damped Gauss-Newton / Levenberg-Marquardt.
 * Optional `softPulls` allows interactive SolidWorks-like dragging while satisfying all hard constraints!
 */
export function solveDocument(
  doc: CadDocument,
  options?: {
    maxIterations?: number;
    tolerance?: number;
    softPulls?: SoftPullTarget[];
  }
): SolveResult {
  const maxIterations = options?.maxIterations ?? 45;
  const tol = options?.tolerance ?? 1e-5;
  const softPulls = options?.softPulls ?? [];

  const pm = buildParamMap(doc);
  const hardEqs = compileAllEquations(doc, pm);
  const allEqs: EquationSpec[] = [...hardEqs];

  // Add soft drag targets with low weight so hard constraints strictly dominate
  for (const sp of softPulls) {
    if (pm.pointX[sp.pointId] !== undefined) {
      const w = sp.weight ?? 0.04;
      allEqs.push({
        constraintId: null,
        weight: w,
        evalResidual: (q) => q[pm.pointX[sp.pointId]] - sp.x,
      });
      allEqs.push({
        constraintId: null,
        weight: w,
        evalResidual: (q) => q[pm.pointY[sp.pointId]] - sp.y,
      });
    }
  }

  const n = pm.count;
  let q = [...pm.q0];
  let iterations = 0;
  let maxResidual = 0;
  let lambda = 1e-4;

  if (n > 0 && allEqs.length > 0) {
    const computeHardMax = (vec: number[]) => {
      let mx = 0;
      for (const eq of hardEqs) {
        const v = Math.abs(eq.evalResidual(vec));
        if (v > mx) mx = v;
      }
      return mx;
    };

    const computeCost = (vec: number[]) => {
      let s = 0;
      for (const eq of allEqs) {
        const r = eq.evalResidual(vec) * eq.weight;
        s += r * r;
      }
      return 0.5 * s;
    };

    let currentCost = computeCost(q);
    maxResidual = computeHardMax(q);

    for (let iter = 0; iter < maxIterations; iter++) {
      iterations = iter + 1;
      if (maxResidual < tol && softPulls.length === 0) break;

      const r = evaluateResiduals(allEqs, q);
      const J = computeJacobian(allEqs, q);
      const m = allEqs.length;

      // Normal equations: (J^T J + lambda I) dq = -J^T r
      const JTJ: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
      const JTr: number[] = new Array<number>(n).fill(0);

      for (let i = 0; i < m; i++) {
        const Ji = J[i];
        const ri = r[i];
        for (let a = 0; a < n; a++) {
          const Jia = Ji[a];
          if (Jia === 0) continue;
          JTr[a] -= Jia * ri;
          for (let b = a; b < n; b++) {
            JTJ[a][b] += Jia * Ji[b];
          }
        }
      }
      for (let a = 0; a < n; a++) {
        for (let b = 0; b < a; b++) {
          JTJ[a][b] = JTJ[b][a];
        }
        JTJ[a][a] += lambda;
      }

      const dq = solveLinearSystem(JTJ, JTr);
      if (!dq) {
        lambda = Math.min(1e4, lambda * 10);
        continue;
      }

      // Clamp single step to avoid wild jumps on large dimension edits
      let stepNorm = 0;
      for (let i = 0; i < n; i++) stepNorm += dq[i] * dq[i];
      stepNorm = Math.sqrt(stepNorm);
      const scale = stepNorm > 250 ? 250 / stepNorm : 1;

      const qNext = q.map((v, i) => v + dq[i] * scale);
      // Enforce positive radii
      for (const idx of Object.values(pm.entityR)) {
        if (qNext[idx] < 1.0) qNext[idx] = 1.0;
      }

      const nextCost = computeCost(qNext);
      if (nextCost < currentCost || nextCost < 1e-10) {
        q = qNext;
        currentCost = nextCost;
        maxResidual = computeHardMax(q);
        lambda = Math.max(1e-7, lambda * 0.35);
        if (stepNorm < 1e-6 && maxResidual < tol) break;
      } else {
        lambda = Math.min(1e5, lambda * 5);
      }
    }
  }

  // Analyze final Jacobian rank of HARD equations only for DOF & per-entity constraint status
  const JHard = hardEqs.length > 0 && n > 0 ? computeJacobian(hardEqs, q) : [];
  const rowSpace = computeRowSpaceBasis(JHard, 1e-4);
  const rank = rowSpace.rank;
  const dof = Math.max(0, n - rank);

  // Determine per-parameter constrained status:
  // Parameter j is fully constrained iff unit vector e_j lies in the row space of JHard!
  const paramConstrained = new Array<boolean>(n).fill(false);
  if (n > 0 && rowSpace.basis.length > 0) {
    for (let j = 0; j < n; j++) {
      // || proj_rowSpace(e_j) ||^2 = sum_k (basis[k][j])^2
      let projSq = 0;
      for (const b of rowSpace.basis) {
        projSq += b[j] * b[j];
      }
      if (1 - projSq < 1e-3) {
        paramConstrained[j] = true;
      }
    }
  }

  // Build updated immutable points & compute exact per-point DOF (0, 1, or 2)
  const nextPoints: Record<PointId, CadPoint> = {};
  const pointDof: Record<PointId, number> = {};
  for (const [pid, pt] of Object.entries(doc.points)) {
    if (pm.pointX[pid] !== undefined) {
      nextPoints[pid] = {
        ...pt,
        x: Number.isFinite(q[pm.pointX[pid]]) ? q[pm.pointX[pid]] : pt.x,
        y: Number.isFinite(q[pm.pointY[pid]]) ? q[pm.pointY[pid]] : pt.y,
      };
      pointDof[pid] = computeSubsetDof(rowSpace.basis, [pm.pointX[pid], pm.pointY[pid]]);
    } else {
      nextPoints[pid] = { ...pt };
      pointDof[pid] = pt.fixed ? 0 : 2;
    }
  }

  const nextEntities: Record<EntityId, CadEntity> = {};
  const entityStatus: Record<EntityId, 'FULLY' | 'UNDER'> = {};
  const entityDof: Record<EntityId, EntityDofInfo> = {};

  for (const [eid, ent] of Object.entries(doc.entities)) {
    let paramIndices: number[];
    let maxDof: number;
    if (ent.type === 'LINE') {
      nextEntities[eid] = { ...ent };
      paramIndices = [pm.pointX[ent.p1], pm.pointY[ent.p1], pm.pointX[ent.p2], pm.pointY[ent.p2]];
      maxDof = 4;
    } else if (ent.type === 'CIRCLE') {
      const r = Number.isFinite(q[pm.entityR[eid]]) ? Math.max(1, q[pm.entityR[eid]]) : ent.radius;
      nextEntities[eid] = { ...ent, radius: r };
      paramIndices = [pm.pointX[ent.center], pm.pointY[ent.center], pm.entityR[eid]];
      maxDof = 3;
    } else {
      const r = Number.isFinite(q[pm.entityR[eid]]) ? Math.max(1, q[pm.entityR[eid]]) : ent.radius;
      nextEntities[eid] = { ...ent, radius: r };
      paramIndices = [
        pm.pointX[ent.center],
        pm.pointY[ent.center],
        pm.pointX[ent.p1],
        pm.pointY[ent.p1],
        pm.pointX[ent.p2],
        pm.pointY[ent.p2],
        pm.entityR[eid],
      ];
      maxDof = 5;
    }

    const fullyByParams = paramIndices.every((idx) => paramConstrained[idx]);
    const remaining = fullyByParams
      ? 0
      : Math.min(maxDof, computeSubsetDof(rowSpace.basis, paramIndices));
    const ratio = maxDof > 0 ? remaining / maxDof : 0;

    entityStatus[eid] = remaining === 0 ? 'FULLY' : 'UNDER';
    entityDof[eid] = {
      remaining,
      max: maxDof,
      ratio,
      level: classifyDofLevel(remaining, maxDof),
    };
  }

  const converged = maxResidual < 1e-2;
  const hasRedundant = rowSpace.dependentRows.length > 0;
  let status: SolveResult['status'] = 'UNDER_CONSTRAINED';
  if (!converged || hasRedundant) {
    status = 'OVER_CONSTRAINED';
  } else if (dof === 0 && n > 0) {
    status = 'FULLY_CONSTRAINED';
  }

  return {
    converged,
    maxResidual,
    iterations,
    totalParams: n,
    constraintRows: hardEqs.length,
    jacobianRank: rank,
    dof,
    status,
    entityStatus,
    entityDof,
    pointDof,
    points: nextPoints,
    entities: nextEntities,
  };
}

/**
 * Format a concise Chinese label for an existing constraint to display in interception messages.
 */
export function describeConstraintShort(c: CadConstraint): string {
  const meta = CONSTRAINT_META[c.type];
  if (c.type === 'OFFSET' && c.points && c.points.length >= 2 && c.offsetVec) {
    const sx = c.offsetVec.dx >= 0 ? `+${c.offsetVec.dx.toFixed(1)}` : c.offsetVec.dx.toFixed(1);
    const sy = c.offsetVec.dy >= 0 ? `+${c.offsetVec.dy.toFixed(1)}` : c.offsetVec.dy.toFixed(1);
    return `${meta.label}(${c.points[0]}→${c.points[1]}, ΔX${sx}, ΔY${sy})`;
  }
  const targets = c.entities.length > 0 ? c.entities.join('-') : c.points?.join('-') ?? '';
  if (meta.isDimensional && c.value !== undefined) {
    const unit = c.type === 'ANGLE' ? '°' : 'mm';
    return `${meta.label}(${targets}=${c.value.toFixed(1)}${unit})`;
  }
  return `${meta.label}(${targets})`;
}

/**
 * Detect any non-degenerate entity (LINE / ARC) that collapsed to a zero-length point
 * during a trial solve (e.g., when contradictory orientation constraints such as
 * HORIZONTAL + VERTICAL are algebraically satisfied only at P1 == P2).
 */
function findDegeneratedEntities(
  beforeDoc: CadDocument,
  afterPoints: Record<PointId, CadPoint>,
  afterEntities: Record<EntityId, CadEntity>
): EntityId[] {
  const collapsed: EntityId[] = [];
  for (const e of Object.values(beforeDoc.entities)) {
    if (e.type === 'LINE') {
      const a1 = beforeDoc.points[e.p1];
      const a2 = beforeDoc.points[e.p2];
      const b1 = afterPoints[e.p1];
      const b2 = afterPoints[e.p2];
      if (!a1 || !a2 || !b1 || !b2) continue;
      const lenBefore = Math.hypot(a2.x - a1.x, a2.y - a1.y);
      const lenAfter = Math.hypot(b2.x - b1.x, b2.y - b1.y);
      if (lenBefore >= 0.5 && (lenAfter < 0.25 || lenAfter < lenBefore * 0.01)) {
        collapsed.push(e.id);
      }
    } else if (e.type === 'ARC') {
      const a1 = beforeDoc.points[e.p1];
      const a2 = beforeDoc.points[e.p2];
      const b1 = afterPoints[e.p1];
      const b2 = afterPoints[e.p2];
      const afterEnt = afterEntities[e.id];
      if (!a1 || !a2 || !b1 || !b2 || afterEnt?.type !== 'ARC') continue;
      const chordBefore = Math.hypot(a2.x - a1.x, a2.y - a1.y);
      const chordAfter = Math.hypot(b2.x - b1.x, b2.y - b1.y);
      if (
        (e.radius >= 0.5 && afterEnt.radius < 0.25) ||
        (chordBefore >= 0.5 && chordAfter < 0.1)
      ) {
        collapsed.push(e.id);
      }
    }
  }
  return collapsed;
}

/**
 * Over-Constraint & Redundancy Interception Gate (核心过约束拦截器)
 *
 * Evaluates a candidate constraint BEFORE adding it to the document:
 * 1. Structural & duplicate check
 * 2. Jacobian row-space linear dependency check at the solved state:
 *    - If ANY equation of the candidate lies in the linear span of existing equations:
 *      - If candidate residual ≈ 0 => REDUNDANT over-constraint (e.g. L1⊥L2 + L1∥L3 => L2⊥L3)
 *      - If candidate residual > tol => CONTRADICTORY over-constraint (e.g. L1∥L2 & L1⊥L2)
 *    - Computes the exact minimal spanning subset of existing constraints that caused it!
 * 3. Nonlinear feasibility check:
 *    - Attempts to solve the combined system; if it cannot converge (< 0.05 mm residual),
 *      intercepts as CONTRADICTORY over-constraint!
 *    - Also checks post-solve Jacobian rank to catch nonlinearly induced redundancies!
 */
export function checkCandidateConstraint(
  doc: CadDocument,
  candidate: Omit<CadConstraint, 'id'>
): OverConstraintCheck {
  const candidateWithId: CadConstraint = { ...candidate, id: '__CANDIDATE__' };
  const involvedEntities = [...candidate.entities];

  // 1. Validate targets exist and produce equations
  const pm = buildParamMap(doc);
  const candEqs = compileConstraintEquations(doc, pm, candidateWithId);
  if (candEqs.length === 0) {
    return {
      allowed: false,
      kind: 'INVALID_TARGET',
      reason: '当前选中的几何图元不支持该类型约束，请检查图元类型与数量。',
      conflictingConstraintIds: [],
      involvedEntityIds: involvedEntities,
    };
  }

  // 2. Direct duplicate check
  const sortedCandEnts = [...candidate.entities].sort().join(',');
  const sortedCandPts = candidate.points ? [...candidate.points].sort().join(',') : '';
  for (const existing of Object.values(doc.constraints)) {
    const sameEnts = [...existing.entities].sort().join(',') === sortedCandEnts;
    const samePts = (existing.points ? [...existing.points].sort().join(',') : '') === sortedCandPts;
    if (existing.type === candidate.type && sameEnts && samePts) {
      const sameVal =
        candidate.value === undefined ||
        existing.value === undefined ||
        Math.abs(candidate.value - existing.value) < 1e-3;
      return {
        allowed: false,
        kind: sameVal ? 'REDUNDANT' : 'CONTRADICTORY',
        reason: sameVal
          ? `已拦截重复约束：${describeConstraintShort(existing)} 已存在，禁止重复添加。`
          : `已拦截矛盾约束：与已有标注 ${describeConstraintShort(existing)} 冲突（同一图元不可标注两个不同尺寸）。`,
        conflictingConstraintIds: [existing.id],
        involvedEntityIds: Array.from(new Set([...involvedEntities, ...existing.entities])),
      };
    }

    // Direct geometric mutual exclusion: a single line cannot be both HORIZONTAL and VERTICAL
    if (
      sameEnts &&
      candidate.entities.length === 1 &&
      ((candidate.type === 'HORIZONTAL' && existing.type === 'VERTICAL') ||
        (candidate.type === 'VERTICAL' && existing.type === 'HORIZONTAL'))
    ) {
      const lineId = candidate.entities[0];
      return {
        allowed: false,
        kind: 'CONTRADICTORY',
        reason: `已拦截矛盾过约束：直线 ${lineId} 不能同时施加「水平」与「竖直」约束（否则线段将退化为零长度点），与已有约束 [${describeConstraintShort(existing)}] 冲突。`,
        conflictingConstraintIds: [existing.id],
        involvedEntityIds: [lineId],
      };
    }
  }

  // Prevent collapsing a single line's two endpoints onto each other via COINCIDENT
  if (candidate.type === 'COINCIDENT' && candidate.points && candidate.points.length >= 2) {
    const [cp1, cp2] = candidate.points;
    for (const ent of Object.values(doc.entities)) {
      if (
        ent.type === 'LINE' &&
        ((ent.p1 === cp1 && ent.p2 === cp2) || (ent.p1 === cp2 && ent.p2 === cp1))
      ) {
        return {
          allowed: false,
          kind: 'CONTRADICTORY',
          reason: `已拦截矛盾过约束：不能将直线 ${ent.id} 的两个端点设为重合，否则该直线将退化为零长度点。`,
          conflictingConstraintIds: [],
          involvedEntityIds: [ent.id],
        };
      }
    }
  }

  // 3. Evaluate existing solved state and Jacobian row-space
  const baseSolve = solveDocument(doc);
  const solvedDoc: CadDocument = {
    ...doc,
    points: baseSolve.points,
    entities: baseSolve.entities,
  };
  const pmSolved = buildParamMap(solvedDoc);
  const existingEqs = compileAllEquations(solvedDoc, pmSolved);
  const candEqsSolved = compileConstraintEquations(solvedDoc, pmSolved, candidateWithId);

  const qSolved = pmSolved.q0;
  const JExisting = existingEqs.length > 0 ? computeJacobian(existingEqs, qSolved) : [];
  const existingBasis = computeRowSpaceBasis(JExisting, 1e-4);
  const JCand = computeJacobian(candEqsSolved, qSolved);

  // Check each candidate equation row for linear dependency on existing equations
  for (let i = 0; i < candEqsSolved.length; i++) {
    const orthoRem = orthogonalResidualNorm(JCand[i], existingBasis.basis);
    if (orthoRem < 1e-3) {
      const resVal = Math.abs(candEqsSolved[i].evalResidual(qSolved));
      const spanningRows = findMinimalSpanningSubset(JExisting, JCand[i], 1e-3);
      const causeIds = Array.from(
        new Set(
          spanningRows
            .map((rIdx) => existingEqs[rIdx]?.constraintId)
            .filter((cid): cid is ConstraintId => Boolean(cid))
        )
      );
      const causeEntities = new Set<EntityId>(involvedEntities);
      const causeLabels: string[] = [];
      for (const cid of causeIds) {
        const c = doc.constraints[cid];
        if (c) {
          causeLabels.push(describeConstraintShort(c));
          c.entities.forEach((eid) => causeEntities.add(eid));
        }
      }

      const candName = CONSTRAINT_META[candidate.type].label;
      const targetStr =
        candidate.entities.length > 0
          ? candidate.entities.join(' 与 ')
          : candidate.points?.join(' 与 ') ?? '';

      if (resVal < 0.25) {
        return {
          allowed: false,
          kind: 'REDUNDANT',
          reason:
            causeLabels.length > 0
              ? `已拦截冗余过约束：由已有约束 [${causeLabels.join('、')}] 已几何推导出「${targetStr} ${candName}」，无需重复定义。`
              : `已拦截冗余过约束：「${targetStr} ${candName}」已被现有几何拓扑完全确定，禁止重复约束。`,
          conflictingConstraintIds: causeIds,
          involvedEntityIds: Array.from(causeEntities),
        };
      } else {
        return {
          allowed: false,
          kind: 'CONTRADICTORY',
          reason:
            causeLabels.length > 0
              ? `已拦截矛盾过约束：「${targetStr} ${candName}」与已有约束 [${causeLabels.join('、')}] 存在几何冲突，无法同时满足。`
              : `已拦截矛盾过约束：「${targetStr} ${candName}」与现有约束矛盾，已自动拦截。`,
          conflictingConstraintIds: causeIds,
          involvedEntityIds: Array.from(causeEntities),
        };
      }
    }
  }

  // 4. Trial solve with candidate constraint added to detect nonlinear contradictions or rank drop at solution!
  const trialDoc: CadDocument = {
    ...solvedDoc,
    constraints: {
      ...solvedDoc.constraints,
      __CANDIDATE__: candidateWithId,
    },
  };

  const trialSolve = solveDocument(trialDoc, { maxIterations: 60, tolerance: 1e-4 });
  if (!trialSolve.converged || trialSolve.maxResidual > 0.08) {
    // Identify constraints touching same entities as likely conflict sources
    const relatedIds = Object.values(doc.constraints)
      .filter((c) => c.entities.some((e) => involvedEntities.includes(e)))
      .map((c) => c.id);
    const relatedLabels = relatedIds
      .slice(0, 4)
      .map((cid) => describeConstraintShort(doc.constraints[cid]));
    return {
      allowed: false,
      kind: 'CONTRADICTORY',
      reason:
        relatedLabels.length > 0
          ? `已拦截矛盾过约束：添加「${CONSTRAINT_META[candidate.type].label}」后方程组无解（残差 ${trialSolve.maxResidual.toFixed(2)}mm），与 [${relatedLabels.join('、')}] 冲突。`
          : `已拦截矛盾过约束：该约束导致几何方程组无解（残差 ${trialSolve.maxResidual.toFixed(2)}mm）。`,
      conflictingConstraintIds: relatedIds,
      involvedEntityIds: involvedEntities,
    };
  }

  // 4b. Non-degeneracy check: reject constraints whose only "solution" collapses a line/arc to a point!
  const degeneratedIds = findDegeneratedEntities(solvedDoc, trialSolve.points, trialSolve.entities);
  if (degeneratedIds.length > 0) {
    const conflictEntitySet = new Set<EntityId>([...involvedEntities, ...degeneratedIds]);
    const relatedIds = Object.values(doc.constraints)
      .filter((c) => c.entities.some((e) => conflictEntitySet.has(e)))
      .map((c) => c.id);
    const relatedLabels = relatedIds
      .slice(0, 4)
      .map((cid) => describeConstraintShort(doc.constraints[cid]));
    return {
      allowed: false,
      kind: 'CONTRADICTORY',
      reason:
        relatedLabels.length > 0
          ? `已拦截矛盾过约束：添加「${CONSTRAINT_META[candidate.type].label}」会导致图元 [${degeneratedIds.join('、')}] 退化为零长度点，与已有约束 [${relatedLabels.join('、')}] 存在几何矛盾。`
          : `已拦截矛盾过约束：添加「${CONSTRAINT_META[candidate.type].label}」会导致图元 [${degeneratedIds.join('、')}] 退化为零长度点。`,
      conflictingConstraintIds: relatedIds,
      involvedEntityIds: Array.from(conflictEntitySet),
    };
  }

  // Check rank at the newly solved configuration (catches nonlinearly redundant constraints that became collinear/parallel after solving!)
  const solvedTrialDoc: CadDocument = {
    ...solvedDoc,
    points: trialSolve.points,
    entities: trialSolve.entities,
  };
  const pmPost = buildParamMap(solvedTrialDoc);
  const postExistingEqs = compileAllEquations(solvedTrialDoc, pmPost);
  const postCandEqs = compileConstraintEquations(solvedTrialDoc, pmPost, candidateWithId);
  const JPostExisting = postExistingEqs.length > 0 ? computeJacobian(postExistingEqs, pmPost.q0) : [];
  const postBasis = computeRowSpaceBasis(JPostExisting, 1e-4);
  const JPostCand = computeJacobian(postCandEqs, pmPost.q0);

  for (let i = 0; i < postCandEqs.length; i++) {
    const orthoRem = orthogonalResidualNorm(JPostCand[i], postBasis.basis);
    if (orthoRem < 1e-3) {
      const spanningRows = findMinimalSpanningSubset(JPostExisting, JPostCand[i], 1e-3);
      const causeIds = Array.from(
        new Set(
          spanningRows
            .map((rIdx) => postExistingEqs[rIdx]?.constraintId)
            .filter((cid): cid is ConstraintId => Boolean(cid))
        )
      );
      const causeLabels = causeIds
        .map((cid) => doc.constraints[cid])
        .filter(Boolean)
        .map(describeConstraintShort);
      return {
        allowed: false,
        kind: 'REDUNDANT',
        reason:
          causeLabels.length > 0
            ? `已拦截冗余过约束：在求解构型下该约束与 [${causeLabels.join('、')}] 线性相关，属于冗余约束。`
            : `已拦截冗余过约束：该约束未减少自由度，属于冗余约束。`,
        conflictingConstraintIds: causeIds,
        involvedEntityIds: involvedEntities,
      };
    }
  }

  return {
    allowed: true,
    conflictingConstraintIds: [],
    involvedEntityIds: involvedEntities,
  };
}

/**
 * Helper: Safely attempt to update a dimensional constraint's value.
 * If the new value creates a geometric contradiction (e.g., triangle inequality violation),
 * intercepts and returns an OverConstraintCheck failure instead of corrupting the sketch.
 */
export function validateDimensionValueChange(
  doc: CadDocument,
  constraintId: ConstraintId,
  newValue: number
): { ok: boolean; solvedDoc?: CadDocument; error?: string } {
  const existing = doc.constraints[constraintId];
  if (!existing) return { ok: false, error: '未找到该尺寸约束。' };
  if (!Number.isFinite(newValue) || newValue <= 0.1) {
    return { ok: false, error: '尺寸数值必须大于 0.1。' };
  }
  if (existing.type === 'ANGLE') {
    if (newValue <= 0.5 || newValue >= 359.5 || (newValue >= 179.5 && newValue <= 180.5)) {
      return {
        ok: false,
        error: '角度约束必须在 0.5° 至 179.5°（内角/补角）或 180.5° 至 359.5°（反向角）之间。',
      };
    }
  }

  let frozenAngleOrient = existing.angleOrient;
  if (existing.type === 'ANGLE' && !frozenAngleOrient && existing.entities.length >= 2) {
    const l1 = doc.entities[existing.entities[0]];
    const l2 = doc.entities[existing.entities[1]];
    if (l1?.type === 'LINE' && l2?.type === 'LINE') {
      const a1 = doc.points[l1.p1];
      const a2 = doc.points[l1.p2];
      const b1 = doc.points[l2.p1];
      const b2 = doc.points[l2.p2];
      if (a1 && a2 && b1 && b2) {
        frozenAngleOrient = computeSegmentAngleGeometry(a1, a2, b1, b2).orient;
      }
    }
  }

  const nextAngleReflex =
    existing.type === 'ANGLE' ? newValue > 180 : existing.angleReflex;

  const nextDoc: CadDocument = {
    ...doc,
    constraints: {
      ...doc.constraints,
      [constraintId]: {
        ...existing,
        value: newValue,
        ...(frozenAngleOrient ? { angleOrient: frozenAngleOrient } : {}),
        ...(existing.type === 'ANGLE' ? { angleReflex: nextAngleReflex } : {}),
      },
    },
  };

  const res = solveDocument(nextDoc, { maxIterations: 80, tolerance: 1e-4 });
  if (!res.converged || res.maxResidual > 0.15) {
    const unit = existing.type === 'ANGLE' ? '°' : 'mm';
    return {
      ok: false,
      error: `尺寸 ${newValue}${unit} 无法在当前几何约束下求解（残差 ${res.maxResidual.toFixed(2)}），请检查相邻约束。`,
    };
  }

  const degeneratedIds = findDegeneratedEntities(doc, res.points, res.entities);
  if (degeneratedIds.length > 0) {
    const unit = existing.type === 'ANGLE' ? '°' : 'mm';
    return {
      ok: false,
      error: `尺寸 ${newValue}${unit} 会导致图元 [${degeneratedIds.join('、')}] 退化为零长度点，已拒绝修改。`,
    };
  }

  return {
    ok: true,
    solvedDoc: {
      ...nextDoc,
      points: res.points,
      entities: res.entities,
    },
  };
}
