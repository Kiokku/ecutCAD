/**
 * Parametric 2D Geometric Constraint Solver & Over-Constraint Interception Engine
 *
 * Upgraded Architecture:
 * 1. Formula & Parameter Evaluation: Resolves named variables (W, H, ...) and
 *    dimensional formulas (e.g. "W / 2", "sqrt(W^2 + H^2)") in topological order.
 * 2. Lightweight Symbolic Expression DAG + Exact Reverse-Mode Analytic Jacobian:
 *    Every constraint compiles into a `SymExpr` DAG; exact residuals and sparse
 *    analytic gradients df/dq_j are computed in a single forward+reverse pass.
 * 3. Connected-Component Block Decomposition: Partitions independent sketch islands
 *    into decoupled equation/variable blocks via exact `SymExpr.depVars` sparsity.
 * 4. Householder QR + Jacobi-SVD Levenberg-Marquardt: Solves each block via
 *    augmented Householder QR without forming J^T J, falling back to Jacobi-SVD
 *    on near-singular / ill-conditioned tangent configurations.
 * 5. Over-Constraint Interception Gate: Detects redundant and contradictory
 *    constraints via analytic row-space analysis and non-degeneracy verification.
 */

import {
  evaluateDocumentFormulas,
  evaluateFormula,
  evalSymValue,
  evalSymValueAndGrad,
  isFormulaInput,
  isValidParameterName,
  SymBuilder,
  SymExpr,
} from './expressions';
import {
  computeRowSpaceBasis,
  computeSegmentAngleGeometry,
  findMinimalSpanningSubset,
  orthogonalResidualNorm,
  solveDampedLeastSquaresQR,
  solveLeastSquaresSVD,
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

export interface ParamMap {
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

export interface EquationSpec {
  /** Which constraint produced this equation (null for intrinsic entity equations like arc radius) */
  constraintId: ConstraintId | null;
  /** Symbolic expression DAG representing residual f(q) = 0 */
  sym: SymExpr;
  weight: number;
  /** Whether this equation is a hard geometric/dimensional constraint (false for soft drag pulls) */
  isHard: boolean;
}

interface ConnectedBlock {
  vars: number[];
  varToCol: Int32Array;
  eqs: EquationSpec[];
  hardEqs: EquationSpec[];
}

export function buildParamMap(doc: CadDocument): ParamMap {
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

/**
 * Compile a single constraint into 1 or 2 symbolic residual equations f(q) = 0.
 * All angular/direction residuals are normalized by line length so Jacobian rows are well-scaled.
 */
function compileConstraintEquations(
  doc: CadDocument,
  pm: ParamMap,
  c: CadConstraint
): EquationSpec[] {
  const eqs: EquationSpec[] = [];
  const pushSym = (sym: SymExpr, weight = 1.0) => {
    eqs.push({ constraintId: c.id, sym, weight, isHard: true });
  };

  const getLine = (idx: number): LineEntity | null => {
    const e = doc.entities[c.entities[idx]];
    return e && e.type === 'LINE' ? e : null;
  };
  const getRound = (idx: number): CircleEntity | ArcEntity | null => {
    const e = doc.entities[c.entities[idx]];
    return e && (e.type === 'CIRCLE' || e.type === 'ARC') ? e : null;
  };

  const ptNodes = (b: SymBuilder, pid: PointId): { x: number; y: number } => ({
    x: b.var(pm.pointX[pid]),
    y: b.var(pm.pointY[pid]),
  });

  switch (c.type) {
    case 'HORIZONTAL': {
      const l = getLine(0);
      if (!l) break;
      const b = new SymBuilder();
      const root = b.sub(b.var(pm.pointY[l.p2]), b.var(pm.pointY[l.p1]));
      pushSym(b.build(root));
      break;
    }

    case 'VERTICAL': {
      const l = getLine(0);
      if (!l) break;
      const b = new SymBuilder();
      const root = b.sub(b.var(pm.pointX[l.p2]), b.var(pm.pointX[l.p1]));
      pushSym(b.build(root));
      break;
    }

    case 'PARALLEL': {
      const l1 = getLine(0);
      const l2 = getLine(1);
      if (!l1 || !l2) break;
      const b = new SymBuilder();
      const a1 = ptNodes(b, l1.p1);
      const a2 = ptNodes(b, l1.p2);
      const b1 = ptNodes(b, l2.p1);
      const b2 = ptNodes(b, l2.p2);
      const dx1 = b.sub(a2.x, a1.x);
      const dy1 = b.sub(a2.y, a1.y);
      const dx2 = b.sub(b2.x, b1.x);
      const dy2 = b.sub(b2.y, b1.y);
      const len1 = b.hypot(dx1, dy1, 1e-8);
      const len2 = b.hypot(dx2, dy2, 1e-8);
      const cross = b.sub(b.mul(dx1, dy2), b.mul(dy1, dx2));
      const root = b.scale(b.div(cross, b.mul(len1, len2)), 50);
      pushSym(b.build(root));
      break;
    }

    case 'PERPENDICULAR': {
      const l1 = getLine(0);
      const l2 = getLine(1);
      if (!l1 || !l2) break;
      const b = new SymBuilder();
      const a1 = ptNodes(b, l1.p1);
      const a2 = ptNodes(b, l1.p2);
      const b1 = ptNodes(b, l2.p1);
      const b2 = ptNodes(b, l2.p2);
      const dx1 = b.sub(a2.x, a1.x);
      const dy1 = b.sub(a2.y, a1.y);
      const dx2 = b.sub(b2.x, b1.x);
      const dy2 = b.sub(b2.y, b1.y);
      const len1 = b.hypot(dx1, dy1, 1e-8);
      const len2 = b.hypot(dx2, dy2, 1e-8);
      const dot = b.add(b.mul(dx1, dx2), b.mul(dy1, dy2));
      const root = b.scale(b.div(dot, b.mul(len1, len2)), 50);
      pushSym(b.build(root));
      break;
    }

    case 'COLLINEAR': {
      const l1 = getLine(0);
      const l2 = getLine(1);
      if (!l1 || !l2) break;
      // Equation 1: b1 lies on infinite line l1
      {
        const b = new SymBuilder();
        const a1 = ptNodes(b, l1.p1);
        const a2 = ptNodes(b, l1.p2);
        const p = ptNodes(b, l2.p1);
        const dx1 = b.sub(a2.x, a1.x);
        const dy1 = b.sub(a2.y, a1.y);
        const len1 = b.hypot(dx1, dy1, 1e-8);
        const num = b.sub(b.mul(b.sub(p.x, a1.x), dy1), b.mul(b.sub(p.y, a1.y), dx1));
        pushSym(b.build(b.div(num, len1)));
      }
      // Equation 2: b2 lies on infinite line l1
      {
        const b = new SymBuilder();
        const a1 = ptNodes(b, l1.p1);
        const a2 = ptNodes(b, l1.p2);
        const p = ptNodes(b, l2.p2);
        const dx1 = b.sub(a2.x, a1.x);
        const dy1 = b.sub(a2.y, a1.y);
        const len1 = b.hypot(dx1, dy1, 1e-8);
        const num = b.sub(b.mul(b.sub(p.x, a1.x), dy1), b.mul(b.sub(p.y, a1.y), dx1));
        pushSym(b.build(b.div(num, len1)));
      }
      break;
    }

    case 'COINCIDENT': {
      if (!c.points || c.points.length < 2) break;
      const [p1, p2] = c.points;
      if (pm.pointX[p1] === undefined || pm.pointX[p2] === undefined) break;
      {
        const b = new SymBuilder();
        pushSym(b.build(b.sub(b.var(pm.pointX[p1]), b.var(pm.pointX[p2]))));
      }
      {
        const b = new SymBuilder();
        pushSym(b.build(b.sub(b.var(pm.pointY[p1]), b.var(pm.pointY[p2]))));
      }
      break;
    }

    case 'CONCENTRIC': {
      const r1 = getRound(0);
      const r2 = getRound(1);
      if (!r1 || !r2) break;
      if (r1.center === r2.center) break;
      {
        const b = new SymBuilder();
        pushSym(b.build(b.sub(b.var(pm.pointX[r1.center]), b.var(pm.pointX[r2.center]))));
      }
      {
        const b = new SymBuilder();
        pushSym(b.build(b.sub(b.var(pm.pointY[r1.center]), b.var(pm.pointY[r2.center]))));
      }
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

        // If an ARC shares an endpoint with the LINE (fillet tangency),
        // radius vector (sharedPt - center) ⊥ line avoids degenerate Jacobian rows!
        let sharedPt: PointId | null = null;
        if (round.type === 'ARC') {
          if (line.p1 === round.p1 || line.p2 === round.p1) sharedPt = round.p1;
          else if (line.p1 === round.p2 || line.p2 === round.p2) sharedPt = round.p2;
        }

        if (sharedPt) {
          const b = new SymBuilder();
          const a = ptNodes(b, line.p1);
          const pb = ptNodes(b, line.p2);
          const ctr = ptNodes(b, round.center);
          const tPt = ptNodes(b, sharedPt);
          const dx = b.sub(pb.x, a.x);
          const dy = b.sub(pb.y, a.y);
          const rx = b.sub(tPt.x, ctr.x);
          const ry = b.sub(tPt.y, ctr.y);
          const lenL = b.hypot(dx, dy, 1e-8);
          const lenR = b.hypot(rx, ry, 1e-8);
          const dot = b.add(b.mul(dx, rx), b.mul(dy, ry));
          pushSym(b.build(b.scale(b.div(dot, b.mul(lenL, lenR)), 50)));
        } else {
          // Signed perpendicular distance from center to line equals ±r
          const a0 = doc.points[line.p1];
          const b0 = doc.points[line.p2];
          const c0 = doc.points[round.center];
          const dx0 = b0.x - a0.x;
          const dy0 = b0.y - a0.y;
          const len0 = Math.max(1e-4, Math.hypot(dx0, dy0));
          const signed0 = ((c0.x - a0.x) * dy0 - (c0.y - a0.y) * dx0) / len0;
          const sign = signed0 >= 0 ? 1 : -1;

          const b = new SymBuilder();
          const a = ptNodes(b, line.p1);
          const pb = ptNodes(b, line.p2);
          const ctr = ptNodes(b, round.center);
          const r = b.var(pm.entityR[round.id]);
          const dx = b.sub(pb.x, a.x);
          const dy = b.sub(pb.y, a.y);
          const len = b.hypot(dx, dy, 1e-8);
          const signedDist = b.div(
            b.sub(b.mul(b.sub(ctr.x, a.x), dy), b.mul(b.sub(ctr.y, a.y), dx)),
            len
          );
          const root = sign > 0 ? b.sub(signedDist, r) : b.add(signedDist, r);
          pushSym(b.build(root));
        }
      } else if (
        (e1.type === 'CIRCLE' || e1.type === 'ARC') &&
        (e2.type === 'CIRCLE' || e2.type === 'ARC')
      ) {
        const c1 = doc.points[e1.center];
        const c2 = doc.points[e2.center];
        const d0 = Math.hypot(c2.x - c1.x, c2.y - c1.y);
        const internal =
          Math.abs(d0 - Math.abs(e1.radius - e2.radius)) < Math.abs(d0 - (e1.radius + e2.radius));

        const b = new SymBuilder();
        const p1 = ptNodes(b, e1.center);
        const p2 = ptNodes(b, e2.center);
        const r1 = b.var(pm.entityR[e1.id]);
        const r2 = b.var(pm.entityR[e2.id]);
        const d = b.hypot(b.sub(p2.x, p1.x), b.sub(p2.y, p1.y), 1e-8);
        const target = internal ? b.abs(b.sub(r1, r2)) : b.add(r1, r2);
        pushSym(b.build(b.sub(d, target)));
      }
      break;
    }

    case 'EQUAL': {
      const e1 = doc.entities[c.entities[0]];
      const e2 = doc.entities[c.entities[1]];
      if (!e1 || !e2) break;
      if (e1.type === 'LINE' && e2.type === 'LINE') {
        const b = new SymBuilder();
        const a1 = ptNodes(b, e1.p1);
        const a2 = ptNodes(b, e1.p2);
        const b1 = ptNodes(b, e2.p1);
        const b2 = ptNodes(b, e2.p2);
        const len1 = b.hypot(b.sub(a2.x, a1.x), b.sub(a2.y, a1.y), 1e-8);
        const len2 = b.hypot(b.sub(b2.x, b1.x), b.sub(b2.y, b1.y), 1e-8);
        pushSym(b.build(b.sub(len1, len2)));
      } else if (
        (e1.type === 'CIRCLE' || e1.type === 'ARC') &&
        (e2.type === 'CIRCLE' || e2.type === 'ARC')
      ) {
        const b = new SymBuilder();
        pushSym(b.build(b.sub(b.var(pm.entityR[e1.id]), b.var(pm.entityR[e2.id]))));
      }
      break;
    }

    case 'SYMMETRIC': {
      const axis = getLine(0);
      if (!axis || !c.points || c.points.length < 2) break;
      const [pA, pB] = c.points;
      if (pA === pB || pm.pointX[pA] === undefined || pm.pointX[pB] === undefined) break;
      // Equation 1: Midpoint of (pA, pB) lies on the infinite symmetry axis line
      {
        const b = new SymBuilder();
        const a1 = ptNodes(b, axis.p1);
        const a2 = ptNodes(b, axis.p2);
        const ptA = ptNodes(b, pA);
        const ptB = ptNodes(b, pB);
        const dx = b.sub(a2.x, a1.x);
        const dy = b.sub(a2.y, a1.y);
        const len = b.hypot(dx, dy, 1e-8);
        const mx = b.scale(b.add(ptA.x, ptB.x), 0.5);
        const my = b.scale(b.add(ptA.y, ptB.y), 0.5);
        const num = b.sub(b.mul(b.sub(mx, a1.x), dy), b.mul(b.sub(my, a1.y), dx));
        pushSym(b.build(b.div(num, len)));
      }
      // Equation 2: Vector (pB - pA) is perpendicular to the symmetry axis line
      {
        const b = new SymBuilder();
        const a1 = ptNodes(b, axis.p1);
        const a2 = ptNodes(b, axis.p2);
        const ptA = ptNodes(b, pA);
        const ptB = ptNodes(b, pB);
        const dx = b.sub(a2.x, a1.x);
        const dy = b.sub(a2.y, a1.y);
        const len = b.hypot(dx, dy, 1e-8);
        const num = b.add(b.mul(b.sub(ptB.x, ptA.x), dx), b.mul(b.sub(ptB.y, ptA.y), dy));
        pushSym(b.build(b.div(num, len)));
      }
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
        const b = new SymBuilder();
        pushSym(b.build(b.addConst(b.sub(b.var(pm.pointX[clonePid]), b.var(pm.pointX[srcPid])), -dx)));
      }
      if (axis === 'XY' || axis === 'Y') {
        const b = new SymBuilder();
        pushSym(b.build(b.addConst(b.sub(b.var(pm.pointY[clonePid]), b.var(pm.pointY[srcPid])), -dy)));
      }
      break;
    }

    case 'FIXED': {
      const pid = c.points?.[0];
      if (!pid || pm.pointX[pid] === undefined) break;
      const fx = c.fixedPos?.x ?? doc.points[pid].x;
      const fy = c.fixedPos?.y ?? doc.points[pid].y;
      {
        const b = new SymBuilder();
        pushSym(b.build(b.addConst(b.var(pm.pointX[pid]), -fx)));
      }
      {
        const b = new SymBuilder();
        pushSym(b.build(b.addConst(b.var(pm.pointY[pid]), -fy)));
      }
      break;
    }

    case 'DISTANCE': {
      const val = c.value ?? 50;
      if (c.points && c.points.length === 2) {
        const [p1, p2] = c.points;
        if (pm.pointX[p1] === undefined || pm.pointX[p2] === undefined) break;
        const b = new SymBuilder();
        const a = ptNodes(b, p1);
        const pb = ptNodes(b, p2);
        const dist = b.hypot(b.sub(pb.x, a.x), b.sub(pb.y, a.y), 1e-8);
        pushSym(b.build(b.addConst(dist, -val)));
      } else if (c.entities.length === 1) {
        const l = getLine(0);
        if (!l) break;
        const b = new SymBuilder();
        const a = ptNodes(b, l.p1);
        const pb = ptNodes(b, l.p2);
        const dist = b.hypot(b.sub(pb.x, a.x), b.sub(pb.y, a.y), 1e-8);
        pushSym(b.build(b.addConst(dist, -val)));
      } else if (c.entities.length === 2) {
        const l1 = getLine(0);
        const l2 = getLine(1);
        if (l1 && l2) {
          // Signed perpendicular distance from midpoint of l2 to infinite line l1
          const a0 = doc.points[l1.p1];
          const b0 = doc.points[l1.p2];
          const m0x = (doc.points[l2.p1].x + doc.points[l2.p2].x) / 2;
          const m0y = (doc.points[l2.p1].y + doc.points[l2.p2].y) / 2;
          const dx0 = b0.x - a0.x;
          const dy0 = b0.y - a0.y;
          const len0 = Math.max(1e-4, Math.hypot(dx0, dy0));
          const signed0 = ((m0x - a0.x) * dy0 - (m0y - a0.y) * dx0) / len0;
          const sign = signed0 >= 0 ? 1 : -1;

          const b = new SymBuilder();
          const a = ptNodes(b, l1.p1);
          const pb = ptNodes(b, l1.p2);
          const c1 = ptNodes(b, l2.p1);
          const c2 = ptNodes(b, l2.p2);
          const mx = b.scale(b.add(c1.x, c2.x), 0.5);
          const my = b.scale(b.add(c1.y, c2.y), 0.5);
          const dx = b.sub(pb.x, a.x);
          const dy = b.sub(pb.y, a.y);
          const len = b.hypot(dx, dy, 1e-8);
          const signed = b.div(
            b.sub(b.mul(b.sub(mx, a.x), dy), b.mul(b.sub(my, a.y), dx)),
            len
          );
          pushSym(b.build(b.addConst(signed, -sign * val)));
        } else {
          // Center-to-center distance between two circles/arcs
          const r1 = getRound(0);
          const r2 = getRound(1);
          if (r1 && r2) {
            const b = new SymBuilder();
            const p1 = ptNodes(b, r1.center);
            const p2 = ptNodes(b, r2.center);
            const dist = b.hypot(b.sub(p2.x, p1.x), b.sub(p2.y, p1.y), 1e-8);
            pushSym(b.build(b.addConst(dist, -val)));
          }
        }
      }
      break;
    }

    case 'RADIUS': {
      const rEnt = getRound(0);
      if (!rEnt) break;
      const val = Math.max(0.5, c.value ?? rEnt.radius);
      const b = new SymBuilder();
      pushSym(b.build(b.addConst(b.var(pm.entityR[rEnt.id]), -val)));
      break;
    }

    case 'DIAMETER': {
      const rEnt = getRound(0);
      if (!rEnt) break;
      const val = Math.max(1, c.value ?? rEnt.radius * 2);
      const b = new SymBuilder();
      pushSym(b.build(b.addConst(b.scale(b.var(pm.entityR[rEnt.id]), 2), -val)));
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

      const b = new SymBuilder();
      const a1 = ptNodes(b, l1.p1);
      const a2 = ptNodes(b, l1.p2);
      const b1 = ptNodes(b, l2.p1);
      const b2 = ptNodes(b, l2.p2);
      const dx1 = b.scale(b.sub(a2.x, a1.x), s1);
      const dy1 = b.scale(b.sub(a2.y, a1.y), s1);
      const dx2 = b.scale(b.sub(b2.x, b1.x), s2);
      const dy2 = b.scale(b.sub(b2.y, b1.y), s2);
      const len1 = b.hypot(dx1, dy1, 1e-8);
      const len2 = b.hypot(dx2, dy2, 1e-8);
      const curCos = b.div(b.add(b.mul(dx1, dx2), b.mul(dy1, dy2)), b.mul(len1, len2));
      pushSym(b.build(b.scale(b.addConst(curCos, -targetCos), 50)));
      break;
    }
  }

  return eqs;
}

/**
 * Compile all implicit entity consistency equations (e.g., Arc p1 & p2 must stay at distance `radius` from center)
 * plus all user/auto constraints into symbolic DAG equations.
 */
export function compileAllEquations(
  doc: CadDocument,
  pm: ParamMap,
  extraConstraint?: CadConstraint
): EquationSpec[] {
  const eqs: EquationSpec[] = [];

  // Implicit entity invariants for ARC: dist(p1, center) = r and dist(p2, center) = r
  for (const e of Object.values(doc.entities)) {
    if (e.type === 'ARC') {
      {
        const b = new SymBuilder();
        const cx = b.var(pm.pointX[e.center]);
        const cy = b.var(pm.pointY[e.center]);
        const px = b.var(pm.pointX[e.p1]);
        const py = b.var(pm.pointY[e.p1]);
        const r = b.var(pm.entityR[e.id]);
        eqs.push({
          constraintId: null,
          weight: 1.5,
          isHard: true,
          sym: b.build(b.sub(b.hypot(b.sub(px, cx), b.sub(py, cy), 1e-8), r)),
        });
      }
      {
        const b = new SymBuilder();
        const cx = b.var(pm.pointX[e.center]);
        const cy = b.var(pm.pointY[e.center]);
        const px = b.var(pm.pointX[e.p2]);
        const py = b.var(pm.pointY[e.p2]);
        const r = b.var(pm.entityR[e.id]);
        eqs.push({
          constraintId: null,
          weight: 1.5,
          isHard: true,
          sym: b.build(b.sub(b.hypot(b.sub(px, cx), b.sub(py, cy), 1e-8), r)),
        });
      }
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
      {
        const b = new SymBuilder();
        eqs.push({
          constraintId: null,
          weight: 1.0,
          isHard: true,
          sym: b.build(b.addConst(b.var(pm.pointX[p.id]), -fx)),
        });
      }
      {
        const b = new SymBuilder();
        eqs.push({
          constraintId: null,
          weight: 1.0,
          isHard: true,
          sym: b.build(b.addConst(b.var(pm.pointY[p.id]), -fy)),
        });
      }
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

/**
 * Compute exact analytic Jacobian matrix J (m x colCount) via reverse-mode AD
 * over compiled symbolic expression DAGs.
 */
export function computeAnalyticJacobian(
  eqs: EquationSpec[],
  q: number[],
  colCount: number = q.length,
  varToCol: Int32Array | null = null
): { r: number[]; J: number[][] } {
  const m = eqs.length;
  const r = new Array<number>(m);
  const J: number[][] = Array.from({ length: m }, () => new Array<number>(colCount).fill(0));
  for (let i = 0; i < m; i++) {
    const eq = eqs[i];
    const rawVal = evalSymValueAndGrad(eq.sym, q, eq.weight, J[i], varToCol);
    r[i] = rawVal * eq.weight;
  }
  return { r, J };
}

/**
 * Partition equations and variables into independent connected components (constraint islands)
 * using Union-Find over each equation's exact sparse `depVars` list.
 * Each block can be solved independently without cross-coupling.
 */
function decomposeIntoBlocks(eqs: EquationSpec[], totalParams: number): ConnectedBlock[] {
  if (eqs.length === 0 || totalParams === 0) return [];

  const parent = new Int32Array(totalParams);
  const varActive = new Uint8Array(totalParams);
  for (let i = 0; i < totalParams; i++) parent[i] = i;

  const find = (x: number): number => {
    let cur = x;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]];
      cur = parent[cur];
    }
    return cur;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  for (const eq of eqs) {
    const deps = eq.sym.depVars;
    if (deps.length === 0) continue;
    const first = deps[0];
    varActive[first] = 1;
    for (let k = 1; k < deps.length; k++) {
      varActive[deps[k]] = 1;
      union(first, deps[k]);
    }
  }

  const rootToVars = new Map<number, number[]>();
  for (let v = 0; v < totalParams; v++) {
    if (!varActive[v]) continue;
    const r = find(v);
    let list = rootToVars.get(r);
    if (!list) {
      list = [];
      rootToVars.set(r, list);
    }
    list.push(v);
  }

  const rootToEqs = new Map<number, EquationSpec[]>();
  for (const eq of eqs) {
    if (eq.sym.depVars.length === 0) continue;
    const r = find(eq.sym.depVars[0]);
    let list = rootToEqs.get(r);
    if (!list) {
      list = [];
      rootToEqs.set(r, list);
    }
    list.push(eq);
  }

  const blocks: ConnectedBlock[] = [];
  for (const [root, vars] of rootToVars.entries()) {
    const blockEqs = rootToEqs.get(root) ?? [];
    if (blockEqs.length === 0) continue;
    const varToCol = new Int32Array(totalParams).fill(-1);
    for (let col = 0; col < vars.length; col++) {
      varToCol[vars[col]] = col;
    }
    blocks.push({
      vars,
      varToCol,
      eqs: blockEqs,
      hardEqs: blockEqs.filter((e) => e.isHard),
    });
  }
  return blocks;
}

/**
 * Solve a single connected-component block via Levenberg-Marquardt with
 * Householder QR damped least-squares (primary) and Jacobi-SVD (ill-conditioned fallback).
 */
function solveConnectedBlock(
  block: ConnectedBlock,
  q: number[],
  radiusVarSet: Set<number>,
  maxIterations: number,
  tol: number,
  hasSoftPulls: boolean
): { iterations: number; maxResidual: number; usedSvd: boolean } {
  const { vars, varToCol, eqs, hardEqs } = block;
  const bn = vars.length;
  if (bn === 0 || eqs.length === 0) {
    return { iterations: 0, maxResidual: 0, usedSvd: false };
  }

  const computeHardMax = (vec: number[]) => {
    let mx = 0;
    for (const eq of hardEqs) {
      const v = Math.abs(evalSymValue(eq.sym, vec));
      if (v > mx) mx = v;
    }
    return mx;
  };

  const computeCost = (vec: number[]) => {
    let s = 0;
    for (const eq of eqs) {
      const r = evalSymValue(eq.sym, vec) * eq.weight;
      s += r * r;
    }
    return 0.5 * s;
  };

  let lambda = 1e-4;
  let currentCost = computeCost(q);
  let maxResidual = computeHardMax(q);
  let iterations = 0;
  let usedSvd = false;
  let consecutiveRejects = 0;

  const qTrial = [...q];

  for (let iter = 0; iter < maxIterations; iter++) {
    iterations = iter + 1;
    if (maxResidual < tol && !hasSoftPulls) break;

    const { r, J } = computeAnalyticJacobian(eqs, q, bn, varToCol);

    // Primary: Householder QR on augmented [J; sqrt(lambda) I] (preserves kappa(J))
    // Fallback: Jacobi-SVD damped least-squares if QR fails or stalling on near-singular tangent
    let dq: number[] | null = null;
    if (consecutiveRejects >= 3 && bn <= 40) {
      dq = solveLeastSquaresSVD(J, r, lambda);
      usedSvd = true;
    } else {
      dq = solveDampedLeastSquaresQR(J, r, lambda);
      if (!dq) {
        dq = solveLeastSquaresSVD(J, r, lambda);
        usedSvd = true;
      }
    }

    if (!dq) {
      lambda = Math.min(1e4, lambda * 10);
      consecutiveRejects++;
      continue;
    }

    // Clamp single step norm to prevent wild jumps on large dimension edits
    let stepNormSq = 0;
    for (let j = 0; j < bn; j++) stepNormSq += dq[j] * dq[j];
    const stepNorm = Math.sqrt(stepNormSq);
    const scale = stepNorm > 250 ? 250 / stepNorm : 1;

    for (let j = 0; j < bn; j++) {
      const gIdx = vars[j];
      let nextVal = q[gIdx] + dq[j] * scale;
      if (radiusVarSet.has(gIdx) && nextVal < 1.0) {
        nextVal = 1.0;
      }
      qTrial[gIdx] = nextVal;
    }

    const nextCost = computeCost(qTrial);
    if (nextCost < currentCost || nextCost < 1e-10) {
      for (let j = 0; j < bn; j++) {
        const gIdx = vars[j];
        q[gIdx] = qTrial[gIdx];
      }
      currentCost = nextCost;
      maxResidual = computeHardMax(q);
      lambda = Math.max(1e-7, lambda * 0.35);
      consecutiveRejects = 0;
      if (stepNorm < 1e-6 && maxResidual < tol) break;
    } else {
      // Restore trial entries for this block
      for (let j = 0; j < bn; j++) {
        const gIdx = vars[j];
        qTrial[gIdx] = q[gIdx];
      }
      lambda = Math.min(1e5, lambda * 5);
      consecutiveRejects++;
    }
  }

  return { iterations, maxResidual, usedSvd };
}

/**
 * Solve the constraint system via:
 * 1. Topological formula evaluation (named parameters -> dimensional constraints)
 * 2. Symbolic expression compilation + exact reverse-mode analytic Jacobian
 * 3. Connected-component block decomposition (solving independent islands separately)
 * 4. Householder QR + Jacobi-SVD damped Levenberg-Marquardt per block
 *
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

  // Resolve named parameters & formula-driven dimensions before compiling equations
  const formulaReport =
    doc.parameters || Object.values(doc.constraints).some((c) => Boolean(c.formula))
      ? evaluateDocumentFormulas(doc)
      : null;
  const activeDoc = formulaReport ? formulaReport.doc : doc;

  const pm = buildParamMap(activeDoc);
  const hardEqs = compileAllEquations(activeDoc, pm);
  const allEqs: EquationSpec[] = [...hardEqs];

  // Add soft drag targets with low weight so hard constraints strictly dominate
  for (const sp of softPulls) {
    if (pm.pointX[sp.pointId] !== undefined) {
      const w = sp.weight ?? 0.04;
      {
        const b = new SymBuilder();
        allEqs.push({
          constraintId: null,
          weight: w,
          isHard: false,
          sym: b.build(b.addConst(b.var(pm.pointX[sp.pointId]), -sp.x)),
        });
      }
      {
        const b = new SymBuilder();
        allEqs.push({
          constraintId: null,
          weight: w,
          isHard: false,
          sym: b.build(b.addConst(b.var(pm.pointY[sp.pointId]), -sp.y)),
        });
      }
    }
  }

  const n = pm.count;
  const q = [...pm.q0];
  let iterations = 0;
  let maxResidual = 0;
  let usedSvdAny = false;

  const radiusVarSet = new Set<number>(Object.values(pm.entityR));
  const solveBlocks = n > 0 && allEqs.length > 0 ? decomposeIntoBlocks(allEqs, n) : [];

  for (const block of solveBlocks) {
    const res = solveConnectedBlock(
      block,
      q,
      radiusVarSet,
      maxIterations,
      tol,
      softPulls.length > 0
    );
    if (res.iterations > iterations) iterations = res.iterations;
    if (res.maxResidual > maxResidual) maxResidual = res.maxResidual;
    if (res.usedSvd) usedSvdAny = true;
  }

  // Analyze final analytic Jacobian rank of HARD equations block-by-block for exact DOF!
  const hardBlocks = n > 0 && hardEqs.length > 0 ? decomposeIntoBlocks(hardEqs, n) : [];
  const globalBasis: number[][] = [];
  let rank = 0;
  let hasRedundant = false;

  for (const hBlock of hardBlocks) {
    const { J: JLocal } = computeAnalyticJacobian(
      hBlock.eqs,
      q,
      hBlock.vars.length,
      hBlock.varToCol
    );
    const localRowSpace = computeRowSpaceBasis(JLocal, 1e-4);
    rank += localRowSpace.rank;
    if (localRowSpace.dependentRows.length > 0) {
      hasRedundant = true;
    }
    // Embed block-local orthonormal basis vectors into global n-space (mutually orthogonal across blocks)
    for (const localVec of localRowSpace.basis) {
      const fullVec = new Array<number>(n).fill(0);
      for (let col = 0; col < hBlock.vars.length; col++) {
        fullVec[hBlock.vars[col]] = localVec[col];
      }
      globalBasis.push(fullVec);
    }
  }

  const dof = Math.max(0, n - rank);

  // Determine per-parameter constrained status:
  // Parameter j is fully constrained iff unit vector e_j lies in the row space of JHard!
  const paramConstrained = new Array<boolean>(n).fill(false);
  if (n > 0 && globalBasis.length > 0) {
    for (let j = 0; j < n; j++) {
      let projSq = 0;
      for (const b of globalBasis) {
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
  for (const [pid, pt] of Object.entries(activeDoc.points)) {
    if (pm.pointX[pid] !== undefined) {
      nextPoints[pid] = {
        ...pt,
        x: Number.isFinite(q[pm.pointX[pid]]) ? q[pm.pointX[pid]] : pt.x,
        y: Number.isFinite(q[pm.pointY[pid]]) ? q[pm.pointY[pid]] : pt.y,
      };
      pointDof[pid] = computeSubsetDof(globalBasis, [pm.pointX[pid], pm.pointY[pid]]);
    } else {
      nextPoints[pid] = { ...pt };
      pointDof[pid] = pt.fixed ? 0 : 2;
    }
  }

  const nextEntities: Record<EntityId, CadEntity> = {};
  const entityStatus: Record<EntityId, 'FULLY' | 'UNDER'> = {};
  const entityDof: Record<EntityId, EntityDofInfo> = {};

  for (const [eid, ent] of Object.entries(activeDoc.entities)) {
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
      : Math.min(maxDof, computeSubsetDof(globalBasis, paramIndices));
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
    blockCount: Math.max(hardBlocks.length, solveBlocks.length),
    solverMethod: usedSvdAny ? 'BLOCK_SVD_LM' : 'BLOCK_QR_LM',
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
    const formulaSuffix = c.formula ? ` [=${c.formula}]` : '';
    return `${meta.label}(${targets}=${c.value.toFixed(1)}${unit}${formulaSuffix})`;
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
 * Uses the exact analytic Jacobian to evaluate a candidate constraint BEFORE adding it:
 * 1. Structural & duplicate check
 * 2. Analytic Jacobian row-space linear dependency check at the solved state
 * 3. Trial solve with candidate constraint added + non-degeneracy check + post-solve rank check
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

  // 3. Evaluate existing solved state and analytic Jacobian row-space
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
  const JExisting =
    existingEqs.length > 0 ? computeAnalyticJacobian(existingEqs, qSolved).J : [];
  const existingBasis = computeRowSpaceBasis(JExisting, 1e-4);
  const JCand = computeAnalyticJacobian(candEqsSolved, qSolved).J;

  // Check each candidate equation row for linear dependency on existing equations
  for (let i = 0; i < candEqsSolved.length; i++) {
    const orthoRem = orthogonalResidualNorm(JCand[i], existingBasis.basis);
    if (orthoRem < 1e-3) {
      const resVal = Math.abs(evalSymValue(candEqsSolved[i].sym, qSolved));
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

  // 4. Trial solve with candidate constraint added
  const trialDoc: CadDocument = {
    ...solvedDoc,
    constraints: {
      ...solvedDoc.constraints,
      __CANDIDATE__: candidateWithId,
    },
  };

  const trialSolve = solveDocument(trialDoc, { maxIterations: 60, tolerance: 1e-4 });
  if (!trialSolve.converged || trialSolve.maxResidual > 0.08) {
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

  // 4b. Non-degeneracy check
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

  // 5. Post-solve analytic Jacobian rank check
  const solvedTrialDoc: CadDocument = {
    ...solvedDoc,
    points: trialSolve.points,
    entities: trialSolve.entities,
  };
  const pmPost = buildParamMap(solvedTrialDoc);
  const postExistingEqs = compileAllEquations(solvedTrialDoc, pmPost);
  const postCandEqs = compileConstraintEquations(solvedTrialDoc, pmPost, candidateWithId);
  const JPostExisting =
    postExistingEqs.length > 0 ? computeAnalyticJacobian(postExistingEqs, pmPost.q0).J : [];
  const postBasis = computeRowSpaceBasis(JPostExisting, 1e-4);
  const JPostCand = computeAnalyticJacobian(postCandEqs, pmPost.q0).J;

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
 * Helper: Safely attempt to update a dimensional constraint's numeric value (clears any bound formula).
 */
export function validateDimensionValueChange(
  doc: CadDocument,
  constraintId: ConstraintId,
  newValue: number,
  formula?: string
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

  const updatedConstraint: CadConstraint = {
    ...existing,
    value: newValue,
    ...(frozenAngleOrient ? { angleOrient: frozenAngleOrient } : {}),
    ...(existing.type === 'ANGLE' ? { angleReflex: nextAngleReflex } : {}),
  };
  if (formula && formula.trim()) {
    updatedConstraint.formula = formula.trim().replace(/^=\s*/, '');
  } else {
    delete updatedConstraint.formula;
  }

  const nextDoc: CadDocument = {
    ...doc,
    constraints: {
      ...doc.constraints,
      [constraintId]: updatedConstraint,
    },
  };

  const res = solveDocument(nextDoc, { maxIterations: 80, tolerance: 1e-4 });
  if (!res.converged || res.maxResidual > 0.15) {
    const unit = existing.type === 'ANGLE' ? '°' : 'mm';
    return {
      ok: false,
      error: `尺寸 ${newValue.toFixed(2)}${unit} 无法在当前几何约束下求解（残差 ${res.maxResidual.toFixed(2)}），请检查相邻约束。`,
    };
  }

  const degeneratedIds = findDegeneratedEntities(doc, res.points, res.entities);
  if (degeneratedIds.length > 0) {
    const unit = existing.type === 'ANGLE' ? '°' : 'mm';
    return {
      ok: false,
      error: `尺寸 ${newValue.toFixed(2)}${unit} 会导致图元 [${degeneratedIds.join('、')}] 退化为零长度点，已拒绝修改。`,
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

/**
 * Validate and apply a user-entered string (plain number OR formula like "W / 2", "=W*0.5+10")
 * to a dimensional constraint.
 */
export function validateDimensionExpressionChange(
  doc: CadDocument,
  constraintId: ConstraintId,
  rawInput: string
): { ok: boolean; solvedDoc?: CadDocument; resolvedValue?: number; formula?: string; error?: string } {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: '请输入有效数值或公式表达式。' };
  }

  const envReport = evaluateDocumentFormulas(doc);
  if (!isFormulaInput(trimmed)) {
    const num = parseFloat(trimmed);
    const res = validateDimensionValueChange(doc, constraintId, num);
    return res.ok ? { ok: true, solvedDoc: res.solvedDoc, resolvedValue: num } : res;
  }

  const cleanFormula = trimmed.replace(/^=\s*/, '');
  const evalRes = evaluateFormula(cleanFormula, envReport.env);
  if (!evalRes.ok) {
    return { ok: false, error: `公式求值失败：${evalRes.error}` };
  }

  const res = validateDimensionValueChange(doc, constraintId, evalRes.value, cleanFormula);
  if (!res.ok) return res;
  return {
    ok: true,
    solvedDoc: res.solvedDoc,
    resolvedValue: evalRes.value,
    formula: cleanFormula,
  };
}

/**
 * Safely upsert a named parameter (e.g. W = 120 or H = W * 0.5) and re-solve all formula-driven
 * constraints atomically. Rejects syntax errors, dependency cycles, or unsolvable geometry.
 */
export function validateParameterUpdate(
  doc: CadDocument,
  rawName: string,
  rawExpression: string,
  description?: string
): {
  ok: boolean;
  solvedDoc?: CadDocument;
  evaluatedValue?: number;
  updatedConstraintCount?: number;
  error?: string;
} {
  const name = rawName.trim();
  const expression = rawExpression.trim().replace(/^=\s*/, '');
  if (!isValidParameterName(name)) {
    return {
      ok: false,
      error: `变量名 "${name}" 无效（请使用字母/下划线开头，且不可与 PI、sqrt 等内置名冲突）。`,
    };
  }
  if (!expression) {
    return { ok: false, error: '变量表达式不能为空。' };
  }

  const prevParam = doc.parameters?.[name];
  const candidateDoc: CadDocument = {
    ...doc,
    parameters: {
      ...(doc.parameters ?? {}),
      [name]: {
        name,
        expression,
        value: prevParam?.value ?? 0,
        description: description ?? prevParam?.description,
      },
    },
  };

  const report = evaluateDocumentFormulas(candidateDoc);
  if (!report.ok) {
    const firstErr = Object.entries(report.errors)[0];
    return {
      ok: false,
      error: firstErr ? `${firstErr[0]}: ${firstErr[1]}` : '参数公式求值失败。',
    };
  }

  const res = solveDocument(report.doc, { maxIterations: 80, tolerance: 1e-4 });
  if (!res.converged || res.maxResidual > 0.15) {
    return {
      ok: false,
      error: `更新参数 ${name} = ${expression} 后草图约束无法收敛（残差 ${res.maxResidual.toFixed(2)}mm），已回滚。`,
    };
  }

  const degeneratedIds = findDegeneratedEntities(doc, res.points, res.entities);
  if (degeneratedIds.length > 0) {
    return {
      ok: false,
      error: `更新参数 ${name} 会导致图元 [${degeneratedIds.join('、')}] 退化为零长度点，已回滚。`,
    };
  }

  return {
    ok: true,
    solvedDoc: {
      ...report.doc,
      points: res.points,
      entities: res.entities,
    },
    evaluatedValue: report.env[name],
    updatedConstraintCount: report.updatedConstraintIds.length,
  };
}
