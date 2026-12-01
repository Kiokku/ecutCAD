/**
 * Precision 2D Computational Geometry & Linear Algebra Utilities
 * Used by the constraint solver, over-constraint rank analyzer, and chamfer/fillet engine.
 */

export interface Vec2 {
  x: number;
  y: number;
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

export function cross(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x;
}

export function normalize(v: Vec2): Vec2 {
  const len = Math.hypot(v.x, v.y);
  if (len < 1e-12) return { x: 1, y: 0 };
  return { x: v.x / len, y: v.y / len };
}

/** Distance from point p to finite segment [a, b] */
export function pointToSegmentDist(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return dist(p, a);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Signed perpendicular distance from point p to infinite line (a -> b) */
export function pointToLineSignedDist(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-12) return dist(p, a);
  return ((p.x - a.x) * dy - (p.y - a.y) * dx) / len;
}

/** Infinite line intersection of (a1, a2) and (b1, b2). Returns null if parallel. */
export function intersectInfiniteLines(
  a1: Vec2,
  a2: Vec2,
  b1: Vec2,
  b2: Vec2
): { x: number; y: number; tA: number; tB: number } | null {
  const dA = { x: a2.x - a1.x, y: a2.y - a1.y };
  const dB = { x: b2.x - b1.x, y: b2.y - b1.y };
  const denom = cross(dA, dB);
  if (Math.abs(denom) < 1e-9) return null;
  const diff = { x: b1.x - a1.x, y: b1.y - a1.y };
  const tA = cross(diff, dB) / denom;
  const tB = cross(diff, dA) / denom;
  return {
    x: a1.x + tA * dA.x,
    y: a1.y + tA * dA.y,
    tA,
    tB,
  };
}

/**
 * Angle in degrees between two direction vectors in [0, 180].
 */
export function angleBetweenDeg(v1: Vec2, v2: Vec2): number {
  const l1 = Math.hypot(v1.x, v1.y);
  const l2 = Math.hypot(v2.x, v2.y);
  if (l1 < 1e-12 || l2 < 1e-12) return 0;
  const cos = Math.max(-1, Math.min(1, dot(v1, v2) / (l1 * l2)));
  return (Math.acos(cos) * 180) / Math.PI;
}

export interface SegmentAngleGeometry {
  /** Infinite-line intersection vertex (null if lines are parallel) */
  vertex: Vec2 | null;
  /** Orientation signs [+1|-1, +1|-1] multiplying (a2-a1) and (b2-b1) to point along physical segments away from vertex */
  orient: [1 | -1, 1 | -1];
  /** Unit ray from vertex along physical segment 1 */
  u1: Vec2;
  /** Unit ray from vertex along physical segment 2 */
  u2: Vec2;
  /** Physical interior angle (or reflex angle in [180, 360] when isReflex=true) in degrees */
  angleDeg: number;
  /** World-space angle (radians, Y-up) of u1 */
  ang1: number;
  /** World-space angle (radians, Y-up) of u2 */
  ang2: number;
  /** Signed sweep from ang1 to ang2; |delta| = angleDeg in radians (in (-PI, PI] or (-2PI, -PI]/[PI, 2PI) for reflex) */
  delta: number;
  /** World-space angle (radians, Y-up) of the angle bisector */
  midAng: number;
  /** Whether this geometry represents the reflex (360° - minor) major-arc sweep */
  isReflex: boolean;
}

/**
 * Compute the physical angle between two finite line segments [a1, a2] and [b1, b2].
 *
 * Unlike a raw directed-vector angleBetweenDeg(a2 - a1, b2 - b1) — which depends on
 * arbitrary drawing order and reports an exterior deflection angle (e.g. 30° instead of
 * 150°) on continuous polylines — this projects rays from the intersection vertex V toward
 * each segment's physical midpoint, making the result 100% invariant to endpoint reversal.
 *
 * When `forcedOrient` is supplied (stored on an ANGLE constraint), those exact ray signs
 * are preserved so editing the angle across 90° smoothly drives the same physical corner,
 * or flipping one sign annotates the supplementary angle (180° - θ).
 * When `reflex` is true, sweeps the reverse major arc (360° - θ ∈ [180°, 360°]).
 */
export function computeSegmentAngleGeometry(
  a1: Vec2,
  a2: Vec2,
  b1: Vec2,
  b2: Vec2,
  forcedOrient?: [1 | -1, 1 | -1],
  reflex = false
): SegmentAngleGeometry {
  const d1 = normalize({ x: a2.x - a1.x, y: a2.y - a1.y });
  const d2 = normalize({ x: b2.x - b1.x, y: b2.y - b1.y });
  const inter = intersectInfiniteLines(a1, a2, b1, b2);
  const vertex: Vec2 | null = inter ? { x: inter.x, y: inter.y } : null;

  let s1: 1 | -1 = 1;
  let s2: 1 | -1 = 1;

  if (forcedOrient) {
    s1 = forcedOrient[0];
    s2 = forcedOrient[1];
  } else if (inter) {
    // (0.5 - tA) * (a2 - a1) = midpoint(L1) - vertex
    const rA = 0.5 - inter.tA;
    const rB = 0.5 - inter.tB;
    const eps = 1e-6;
    const hasA = Math.abs(rA) > eps;
    const hasB = Math.abs(rB) > eps;

    if (hasA && hasB) {
      s1 = rA > 0 ? 1 : -1;
      s2 = rB > 0 ? 1 : -1;
    } else if (hasA && !hasB) {
      // T-junction where V is the exact midpoint of segment 2: pick acute side
      s1 = rA > 0 ? 1 : -1;
      s2 = dot({ x: s1 * d1.x, y: s1 * d1.y }, d2) >= 0 ? 1 : -1;
    } else if (!hasA && hasB) {
      // T-junction where V is the exact midpoint of segment 1: pick acute side
      s2 = rB > 0 ? 1 : -1;
      s1 = dot(d1, { x: s2 * d2.x, y: s2 * d2.y }) >= 0 ? 1 : -1;
    } else {
      // Symmetric X-crossing at both midpoints: pick acute side
      s1 = 1;
      s2 = dot(d1, d2) >= 0 ? 1 : -1;
    }
  } else {
    // Strictly parallel lines
    s1 = 1;
    s2 = dot(d1, d2) >= 0 ? 1 : -1;
  }

  const u1: Vec2 = { x: s1 * d1.x, y: s1 * d1.y };
  const u2: Vec2 = { x: s2 * d2.x, y: s2 * d2.y };
  const minorAngleDeg = angleBetweenDeg(u1, u2);
  const ang1 = Math.atan2(u1.y, u1.x);
  const ang2 = Math.atan2(u2.y, u2.x);
  let minorDelta = ang2 - ang1;
  while (minorDelta > Math.PI) minorDelta -= Math.PI * 2;
  while (minorDelta <= -Math.PI) minorDelta += Math.PI * 2;

  const isReflex = Boolean(reflex);
  const angleDeg = isReflex ? 360 - minorAngleDeg : minorAngleDeg;
  const delta = isReflex
    ? minorDelta >= 0
      ? minorDelta - Math.PI * 2
      : minorDelta + Math.PI * 2
    : minorDelta;
  const midAng = ang1 + delta / 2;

  return {
    vertex,
    orient: [s1, s2],
    u1,
    u2,
    angleDeg,
    ang1,
    ang2,
    delta,
    midAng,
    isReflex,
  };
}

/**
 * Solve linear system A x = b using Gaussian elimination with partial pivoting.
 * A is n x n (will not be mutated). Returns null if singular.
 */
export function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  if (n === 0) return [];
  const M: number[][] = Array.from({ length: n }, (_, i) => [...A[i], b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > maxAbs) {
        maxAbs = v;
        pivotRow = r;
      }
    }
    if (maxAbs < 1e-12) {
      return null;
    }
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }
    const pivot = M[col][col];
    for (let r = col + 1; r < n; r++) {
      const factor = M[r][col] / pivot;
      if (Math.abs(factor) < 1e-15) continue;
      for (let c = col; c <= n; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }

  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = M[r][n];
    for (let c = r + 1; c < n; c++) {
      sum -= M[r][c] * x[c];
    }
    x[r] = sum / M[r][r];
  }
  return x;
}

/**
 * Compute numerical row rank of a matrix using Modified Gram-Schmidt orthogonalization
 * with row normalization. Also returns the orthonormal row basis so we can test whether
 * any candidate row is linearly dependent on existing rows!
 */
export interface RowSpaceBasis {
  rank: number;
  basis: number[][];
  /** Row indices from original matrix that were linearly independent */
  independentRows: number[];
  /** Row indices that were linearly dependent on earlier rows */
  dependentRows: number[];
}

export function computeRowSpaceBasis(rows: number[][], eps = 1e-5): RowSpaceBasis {
  const basis: number[][] = [];
  const independentRows: number[] = [];
  const dependentRows: number[] = [];

  for (let r = 0; r < rows.length; r++) {
    const raw = rows[r];
    let norm = 0;
    for (let i = 0; i < raw.length; i++) norm += raw[i] * raw[i];
    norm = Math.sqrt(norm);
    if (norm < 1e-9) {
      dependentRows.push(r);
      continue;
    }

    // Normalize row so scale differences (mm vs radians) never skew rank detection
    const v = raw.map((val) => val / norm);

    // Two-pass Modified Gram-Schmidt for numerical stability
    for (let pass = 0; pass < 2; pass++) {
      for (const b of basis) {
        let proj = 0;
        for (let i = 0; i < v.length; i++) proj += v[i] * b[i];
        for (let i = 0; i < v.length; i++) v[i] -= proj * b[i];
      }
    }

    let remNorm = 0;
    for (let i = 0; i < v.length; i++) remNorm += v[i] * v[i];
    remNorm = Math.sqrt(remNorm);

    if (remNorm > eps) {
      basis.push(v.map((val) => val / remNorm));
      independentRows.push(r);
    } else {
      dependentRows.push(r);
    }
  }

  return {
    rank: basis.length,
    basis,
    independentRows,
    dependentRows,
  };
}

/**
 * Check if a single candidate row vector lies in the span of an existing orthonormal basis.
 * Returns the residual orthogonal component norm (0 => linearly dependent).
 */
export function orthogonalResidualNorm(row: number[], basis: number[][]): number {
  let norm = 0;
  for (let i = 0; i < row.length; i++) norm += row[i] * row[i];
  norm = Math.sqrt(norm);
  if (norm < 1e-9) return 0;

  const v = row.map((val) => val / norm);
  for (let pass = 0; pass < 2; pass++) {
    for (const b of basis) {
      let proj = 0;
      for (let i = 0; i < v.length; i++) proj += v[i] * b[i];
      for (let i = 0; i < v.length; i++) v[i] -= proj * b[i];
    }
  }

  let rem = 0;
  for (let i = 0; i < v.length; i++) rem += v[i] * v[i];
  return Math.sqrt(rem);
}

/**
 * Given a matrix of rows and a dependent target row, find the minimal subset of row indices
 * needed to linearly span the target row (i.e. the exact conflict/implication chain!).
 */
export function findMinimalSpanningSubset(
  existingRows: number[][],
  targetRow: number[],
  eps = 1e-4
): number[] {
  const fullBasis = computeRowSpaceBasis(existingRows, eps);
  if (orthogonalResidualNorm(targetRow, fullBasis.basis) > eps) {
    return [];
  }

  // Start with independent rows only, then greedily prune unnecessary rows
  let active = [...fullBasis.independentRows];
  for (let i = active.length - 1; i >= 0; i--) {
    const without = active.filter((_, idx) => idx !== i);
    const subRows = without.map((rIdx) => existingRows[rIdx]);
    const subBasis = computeRowSpaceBasis(subRows, eps);
    if (orthogonalResidualNorm(targetRow, subBasis.basis) <= eps) {
      active = without;
    }
  }
  return active;
}

/**
 * Solve the damped least-squares problem:
 *   min_{x} || [J; sqrt(lambda) * I] x - [-r; 0] ||_2
 * directly via Householder QR factorization WITHOUT forming normal equations J^T J.
 *
 * Benefits over (J^T J + lambda I) x = -J^T r:
 * - Preserves condition number kappa(J) instead of squaring it to kappa(J)^2.
 * - Numerically stable for near-tangent / ill-conditioned CAD constraint Jacobians.
 * - Guaranteed full column rank whenever lambda > 0.
 */
export function solveDampedLeastSquaresQR(
  J: number[][],
  r: number[],
  lambda: number
): number[] | null {
  const m = J.length;
  const n = m > 0 ? J[0].length : 0;
  if (n === 0) return [];

  const sqrtLam = Math.sqrt(Math.max(1e-14, lambda));
  const totalRows = m + n;

  // Build augmented matrix A = [J; sqrtLam * I] and rhs b = [-r; 0]
  const A: number[][] = new Array(totalRows);
  const b = new Float64Array(totalRows);
  for (let i = 0; i < m; i++) {
    A[i] = [...J[i]];
    b[i] = -r[i];
  }
  for (let j = 0; j < n; j++) {
    const row = new Array<number>(n).fill(0);
    row[j] = sqrtLam;
    A[m + j] = row;
    b[m + j] = 0;
  }

  // Householder QR reduction of A into upper-triangular R (top n rows)
  for (let k = 0; k < n; k++) {
    let normSq = 0;
    for (let i = k; i < totalRows; i++) {
      const val = A[i][k];
      normSq += val * val;
    }
    const norm = Math.sqrt(normSq);
    if (norm < 1e-15) return null;

    const alpha = A[k][k] >= 0 ? -norm : norm;
    const v0 = A[k][k] - alpha;
    const vNormSq = normSq - A[k][k] * A[k][k] + v0 * v0;
    if (vNormSq < 1e-30) continue;

    // Store Householder vector implicitly: v[k] = v0, v[i] = A[i][k] for i > k
    const beta = 2.0 / vNormSq;

    // Apply reflection to remaining columns k+1 .. n-1
    A[k][k] = alpha;
    for (let col = k + 1; col < n; col++) {
      let dotVal = v0 * A[k][col];
      for (let i = k + 1; i < totalRows; i++) {
        dotVal += A[i][k] * A[i][col];
      }
      const scale = beta * dotVal;
      if (scale === 0) continue;
      A[k][col] -= scale * v0;
      for (let i = k + 1; i < totalRows; i++) {
        A[i][col] -= scale * A[i][k];
      }
    }

    // Apply reflection to RHS vector b
    let dotB = v0 * b[k];
    for (let i = k + 1; i < totalRows; i++) {
      dotB += A[i][k] * b[i];
    }
    const scaleB = beta * dotB;
    if (scaleB !== 0) {
      b[k] -= scaleB * v0;
      for (let i = k + 1; i < totalRows; i++) {
        b[i] -= scaleB * A[i][k];
      }
    }
  }

  // Back-substitution on upper-triangular R * x = b[0..n-1]
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    const diag = A[i][i];
    if (Math.abs(diag) < 1e-14) return null;
    let sum = b[i];
    for (let j = i + 1; j < n; j++) {
      sum -= A[i][j] * x[j];
    }
    const val = sum / diag;
    if (!Number.isFinite(val)) return null;
    x[i] = val;
  }
  return x;
}

export interface JacobiSvdResult {
  /** Left singular vectors U (m x k) where k = min(m, n) */
  U: number[][];
  /** Singular values (length k, sorted descending) */
  S: number[];
  /** Right singular vectors V (n x k) */
  V: number[][];
}

/**
 * One-sided Jacobi SVD for dense matrix A (m x n): A ≈ U * diag(S) * V^T.
 * Handles square, tall (over-determined), and wide (under-determined) systems.
 */
export function computeJacobiSVD(
  A: number[][],
  maxSweeps = 35,
  eps = 1e-12
): JacobiSvdResult {
  const m = A.length;
  const n = m > 0 ? A[0].length : 0;
  if (m === 0 || n === 0) return { U: [], S: [], V: [] };

  // If wide (m < n), compute SVD of A^T and swap U/V
  if (m < n) {
    const AT: number[][] = Array.from({ length: n }, (_, j) =>
      Array.from({ length: m }, (_, i) => A[i][j])
    );
    const res = computeJacobiSVD(AT, maxSweeps, eps);
    return { U: res.V, S: res.S, V: res.U };
  }

  // Working copy B (m x n) whose columns become U * diag(S), and V (n x n) = I
  const B: number[][] = A.map((row) => [...row]);
  const V: number[][] = Array.from({ length: n }, (_, i) => {
    const row = new Array<number>(n).fill(0);
    row[i] = 1;
    return row;
  });

  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let converged = true;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        let app = 0;
        let aqq = 0;
        let apq = 0;
        for (let i = 0; i < m; i++) {
          const bp = B[i][p];
          const bq = B[i][q];
          app += bp * bp;
          aqq += bq * bq;
          apq += bp * bq;
        }
        if (Math.abs(apq) <= eps * Math.sqrt(app * aqq)) continue;
        converged = false;

        const tau = (aqq - app) / (2 * apq);
        const t =
          tau >= 0
            ? 1 / (tau + Math.sqrt(1 + tau * tau))
            : -1 / (-tau + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;

        for (let i = 0; i < m; i++) {
          const bp = B[i][p];
          const bq = B[i][q];
          B[i][p] = c * bp - s * bq;
          B[i][q] = s * bp + c * bq;
        }
        for (let i = 0; i < n; i++) {
          const vp = V[i][p];
          const vq = V[i][q];
          V[i][p] = c * vp - s * vq;
          V[i][q] = s * vp + c * vq;
        }
      }
    }
    if (converged) break;
  }

  const norms = new Array<number>(n);
  for (let j = 0; j < n; j++) {
    let s = 0;
    for (let i = 0; i < m; i++) s += B[i][j] * B[i][j];
    norms[j] = Math.sqrt(s);
  }

  // Sort singular values descending
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => norms[b] - norms[a]);
  const S = order.map((j) => norms[j]);
  const U: number[][] = Array.from({ length: m }, () => new Array<number>(n).fill(0));
  const VSorted: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));

  for (let k = 0; k < n; k++) {
    const col = order[k];
    const sig = norms[col];
    for (let i = 0; i < m; i++) {
      U[i][k] = sig > 1e-14 ? B[i][col] / sig : 0;
    }
    for (let i = 0; i < n; i++) {
      VSorted[i][k] = V[i][col];
    }
  }

  return { U, S, V: VSorted };
}

/**
 * Solve min || J x + r ||_2 + lambda || x ||_2 via damped Jacobi-SVD pseudoinverse.
 * Returns the unique minimum-norm least-squares step even for rank-deficient systems.
 */
export function solveLeastSquaresSVD(
  J: number[][],
  r: number[],
  lambda = 0
): number[] {
  const m = J.length;
  const n = m > 0 ? J[0].length : 0;
  if (n === 0) return [];

  const { U, S, V } = computeJacobiSVD(J);
  const k = S.length;
  const maxS = k > 0 ? S[0] : 0;
  const cutoff = Math.max(1e-11, maxS * 1e-10);

  const x = new Array<number>(n).fill(0);
  for (let j = 0; j < k; j++) {
    const sig = S[j];
    if (sig <= cutoff) continue;
    let utNegR = 0;
    for (let i = 0; i < m; i++) {
      utNegR -= U[i][j] * r[i];
    }
    const factor = (sig / (sig * sig + lambda)) * utNegR;
    for (let i = 0; i < n; i++) {
      x[i] += factor * V[i][j];
    }
  }
  return x;
}

