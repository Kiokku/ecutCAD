/**
 * Pure Parametric Rectangular Matrix Array Kernel for eCutCAD.
 *
 * Clones selected entities across a (rows × cols) grid while preserving shared vertex topology,
 * attaches Jacobian rank-safe parametric position constraints (`OFFSET` + `EQUAL` for circles)
 * so editing or dragging source geometry propagates live to every cell with 0 redundant rows,
 * and binds the source + cloned instances into a named array combination (`EntityGroup` with `arrayMeta`).
 */

import {
  addArc,
  addCircle,
  addConstraintRecord,
  addLine,
  addPoint,
  cloneDocument,
  getEntityPointIds,
} from './document';
import { WorldBounds } from './groups';
import { solveDocument } from './solver';
import {
  ArcEntity,
  ArrayGroupMeta,
  CadDocument,
  CadEntity,
  ConstraintId,
  EntityGroup,
  EntityId,
  GroupId,
  PointId,
} from './types';

export const MAX_ARRAY_DIM = 8;
export const MAX_ARRAY_TOTAL_ENTITIES = 120;

export interface RectangularArrayOptions {
  entityIds: EntityId[];
  rows: number;
  cols: number;
  /** Vertical pitch between rows in mm (world +Y is up, negative goes downward) */
  rowSpacing: number;
  /** Horizontal pitch between columns in mm (world +X is right, negative goes leftward) */
  colSpacing: number;
  /** Whether to attach parametric OFFSET + EQUAL constraints (defaults to true) */
  createConstraints?: boolean;
  /** Optional custom combination name in the feature tree */
  groupName?: string;
}

export interface RectangularArrayValidation {
  ok: boolean;
  validEntityIds: EntityId[];
  totalEntityCount: number;
  clonedInstanceCount: number;
  error?: string;
}

export interface RectangularArrayResult {
  ok: boolean;
  doc: CadDocument;
  group?: EntityGroup;
  sourceEntityIds: EntityId[];
  clonedEntityIds: EntityId[];
  offsetConstraintIds: ConstraintId[];
  equalConstraintIds: ConstraintId[];
  totalInstanceCount: number;
  error?: string;
}

export interface ArraySpacingUpdateResult {
  ok: boolean;
  doc: CadDocument;
  group?: EntityGroup;
  updatedConstraintCount: number;
  error?: string;
}

function nextGroupSeq(groups: Record<GroupId, EntityGroup>): number {
  let maxNum = 0;
  for (const key of Object.keys(groups)) {
    if (key.startsWith('G')) {
      const n = parseInt(key.slice(1), 10);
      if (!Number.isNaN(n) && n > maxNum) maxNum = n;
    }
  }
  return maxNum + 1;
}

function nextArrayDisplayIndex(groups: Record<GroupId, EntityGroup>): number {
  let count = 0;
  for (const g of Object.values(groups)) {
    if (g.arrayMeta) count++;
  }
  return count + 1;
}

/** Compute tight world-space bounding box across a list of entity IDs. */
export function computeEntitiesBounds(
  doc: CadDocument,
  entityIds: EntityId[]
): WorldBounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const include = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  for (const eid of entityIds) {
    const ent = doc.entities[eid];
    if (!ent) continue;
    if (ent.type === 'LINE') {
      const a = doc.points[ent.p1];
      const b = doc.points[ent.p2];
      if (a) include(a.x, a.y);
      if (b) include(b.x, b.y);
    } else if (ent.type === 'CIRCLE') {
      const c = doc.points[ent.center];
      if (c) {
        include(c.x - ent.radius, c.y - ent.radius);
        include(c.x + ent.radius, c.y + ent.radius);
      }
    } else if (ent.type === 'ARC') {
      const c = doc.points[ent.center];
      const p1 = doc.points[ent.p1];
      const p2 = doc.points[ent.p2];
      if (p1) include(p1.x, p1.y);
      if (p2) include(p2.x, p2.y);
      if (c && p1 && p2) {
        const norm = (ang: number) => ((ang % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        const a1 = norm(Math.atan2(p1.y - c.y, p1.x - c.x));
        const a2 = norm(Math.atan2(p2.y - c.y, p2.x - c.x));
        const s = ent.ccw ? a1 : a2;
        const e = ent.ccw ? a2 : a1;
        for (const card of [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
          const inSpan = s <= e ? card >= s && card <= e : card >= s || card <= e;
          if (inSpan) {
            include(c.x + Math.cos(card) * ent.radius, c.y + Math.sin(card) * ent.radius);
          }
        }
      }
    }
  }

  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

/** Suggest clean default X/Y pitches (rounded to 5mm steps) based on selected entities' bounding box. */
export function suggestArraySpacing(
  doc: CadDocument,
  entityIds: EntityId[]
): { colSpacing: number; rowSpacing: number } {
  const bounds = computeEntitiesBounds(doc, entityIds);
  if (!bounds) return { colSpacing: 30, rowSpacing: 30 };
  const width = Math.max(0, bounds.maxX - bounds.minX);
  const height = Math.max(0, bounds.maxY - bounds.minY);
  const roundTo5 = (v: number) => Math.max(15, Math.ceil(v / 5) * 5);
  const colSpacing = roundTo5(width + Math.max(10, width * 0.35));
  const rowSpacing = roundTo5(height + Math.max(10, height * 0.35));
  return { colSpacing, rowSpacing };
}

/** Validate rectangular matrix array parameters and guard solver complexity limits. */
export function validateRectangularArrayParams(
  doc: CadDocument,
  opts: Pick<RectangularArrayOptions, 'entityIds' | 'rows' | 'cols' | 'rowSpacing' | 'colSpacing'>
): RectangularArrayValidation {
  const validEntityIds = Array.from(
    new Set(opts.entityIds.filter((eid) => Boolean(doc.entities[eid])))
  );
  if (validEntityIds.length === 0) {
    return {
      ok: false,
      validEntityIds: [],
      totalEntityCount: 0,
      clonedInstanceCount: 0,
      error: '请至少选择 1 个图元作为阵列源对象。',
    };
  }

  const { rows, cols, rowSpacing, colSpacing } = opts;
  if (!Number.isInteger(rows) || !Number.isInteger(cols)) {
    return {
      ok: false,
      validEntityIds,
      totalEntityCount: 0,
      clonedInstanceCount: 0,
      error: '阵列行数与列数必须为正整数。',
    };
  }
  if (rows < 1 || rows > MAX_ARRAY_DIM || cols < 1 || cols > MAX_ARRAY_DIM) {
    return {
      ok: false,
      validEntityIds,
      totalEntityCount: 0,
      clonedInstanceCount: 0,
      error: `阵列行数与列数须在 1～${MAX_ARRAY_DIM} 之间。`,
    };
  }
  if (rows * cols < 2) {
    return {
      ok: false,
      validEntityIds,
      totalEntityCount: 0,
      clonedInstanceCount: 0,
      error: '阵列总数须至少为 2 个实例（行数或列数至少一项 ≥ 2）。',
    };
  }
  if (!Number.isFinite(colSpacing) || !Number.isFinite(rowSpacing)) {
    return {
      ok: false,
      validEntityIds,
      totalEntityCount: 0,
      clonedInstanceCount: 0,
      error: '列间距与行间距必须为有效数值。',
    };
  }
  if (cols > 1 && Math.abs(colSpacing) < 0.5) {
    return {
      ok: false,
      validEntityIds,
      totalEntityCount: 0,
      clonedInstanceCount: 0,
      error: '当列数 > 1 时，X 列间距绝对值不能小于 0.5 mm。',
    };
  }
  if (rows > 1 && Math.abs(rowSpacing) < 0.5) {
    return {
      ok: false,
      validEntityIds,
      totalEntityCount: 0,
      clonedInstanceCount: 0,
      error: '当行数 > 1 时，Y 行间距绝对值不能小于 0.5 mm。',
    };
  }

  const totalEntityCount = validEntityIds.length * rows * cols;
  const clonedInstanceCount = rows * cols - 1;
  if (totalEntityCount > MAX_ARRAY_TOTAL_ENTITIES) {
    return {
      ok: false,
      validEntityIds,
      totalEntityCount,
      clonedInstanceCount,
      error: `阵列总图元数（${totalEntityCount}）超出上限 ${MAX_ARRAY_TOTAL_ENTITIES}，请减小行列数或源图元数量以保证参数求解流畅。`,
    };
  }

  return {
    ok: true,
    validEntityIds,
    totalEntityCount,
    clonedInstanceCount,
  };
}

/**
 * Create a parametric Rectangular Matrix Array:
 * 1. Clones selected source entities into each (row, col) != (0, 0) cell while preserving shared vertex topology.
 * 2. Adds mathematically independent position constraints (`OFFSET` on vertices + `EQUAL` on circles)
 *    with single-axis transverse `OFFSET` on arc `p2` endpoints so 0 redundant rows are introduced.
 * 3. Binds source + cloned entities into a named array combination (`EntityGroup` with `arrayMeta`).
 */
export function createRectangularArray(
  doc: CadDocument,
  opts: RectangularArrayOptions
): RectangularArrayResult {
  const validation = validateRectangularArrayParams(doc, opts);
  if (!validation.ok) {
    return {
      ok: false,
      doc,
      sourceEntityIds: [],
      clonedEntityIds: [],
      offsetConstraintIds: [],
      equalConstraintIds: [],
      totalInstanceCount: 0,
      error: validation.error,
    };
  }

  const sourceEntityIds = validation.validEntityIds;
  const { rows, cols, rowSpacing, colSpacing } = opts;
  const createConstraints = opts.createConstraints ?? true;

  const next = cloneDocument(doc);
  const sourceEntities: CadEntity[] = sourceEntityIds
    .map((eid) => next.entities[eid])
    .filter((e): e is CadEntity => Boolean(e));

  // Collect unique source points in deterministic order
  const uniqueSourcePoints: PointId[] = [];
  const seenPts = new Set<PointId>();
  for (const ent of sourceEntities) {
    for (const pid of getEntityPointIds(ent)) {
      if (next.points[pid] && !seenPts.has(pid)) {
        seenPts.add(pid);
        uniqueSourcePoints.push(pid);
      }
    }
  }

  // Analyze arc p2 ownership for Jacobian rank safety:
  // Each cloned ARC already contributes 2 implicit equations (|p1-c|=r determines r, |p2-c|=r constrains p2 to the circle).
  // Therefore, if a point is p2 of exactly 1 cloned arc (and not its center/p1), constraining only the axis
  // more transverse to (p2 - center) keeps exact Jacobian rank (0 redundant rows, dofAfter === dofBefore).
  const arcP2Owners = new Map<PointId, ArcEntity[]>();
  for (const ent of sourceEntities) {
    if (ent.type === 'ARC' && ent.p2 !== ent.center && ent.p2 !== ent.p1) {
      const list = arcP2Owners.get(ent.p2) ?? [];
      list.push(ent);
      arcP2Owners.set(ent.p2, list);
    }
  }

  const clonedEntityIds: EntityId[] = [];
  const offsetConstraintIds: ConstraintId[] = [];
  const equalConstraintIds: ConstraintId[] = [];

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (row === 0 && col === 0) continue;

      const dx = col * colSpacing;
      const dy = row * rowSpacing;

      // 1. Clone all unique points for this cell, preserving shared vertex topology within the cell
      const cellPointMap = new Map<PointId, PointId>();
      for (const srcPid of uniqueSourcePoints) {
        const srcPt = next.points[srcPid];
        const clonedPid = addPoint(next, srcPt.x + dx, srcPt.y + dy, false);
        cellPointMap.set(srcPid, clonedPid);
      }

      // 2. Clone entities referencing cellPointMap
      const cellEntityMap = new Map<EntityId, EntityId>();
      for (const srcEnt of sourceEntities) {
        if (srcEnt.type === 'LINE') {
          const cloned = addLine(
            next,
            cellPointMap.get(srcEnt.p1)!,
            cellPointMap.get(srcEnt.p2)!,
            srcEnt.layer,
            srcEnt.construction
          );
          cellEntityMap.set(srcEnt.id, cloned.id);
          clonedEntityIds.push(cloned.id);
        } else if (srcEnt.type === 'CIRCLE') {
          const cloned = addCircle(
            next,
            cellPointMap.get(srcEnt.center)!,
            srcEnt.radius,
            srcEnt.layer,
            srcEnt.construction
          );
          cellEntityMap.set(srcEnt.id, cloned.id);
          clonedEntityIds.push(cloned.id);
        } else {
          const cloned = addArc(
            next,
            cellPointMap.get(srcEnt.center)!,
            cellPointMap.get(srcEnt.p1)!,
            cellPointMap.get(srcEnt.p2)!,
            srcEnt.radius,
            srcEnt.ccw,
            srcEnt.layer,
            srcEnt.construction
          );
          cellEntityMap.set(srcEnt.id, cloned.id);
          clonedEntityIds.push(cloned.id);
        }
      }

      // 3. Attach rank-safe parametric constraints linking cloned cell to (0, 0) source
      if (createConstraints) {
        for (const srcPid of uniqueSourcePoints) {
          const clonedPid = cellPointMap.get(srcPid)!;
          const owningArcs = arcP2Owners.get(srcPid);

          if (owningArcs && owningArcs.length >= 2) {
            // Two or more cloned arcs already fix this point via 2 implicit radius equations
            continue;
          }

          let offsetAxis: 'XY' | 'X' | 'Y' = 'XY';
          if (owningArcs && owningArcs.length === 1) {
            const arc = owningArcs[0];
            const ctr = next.points[arc.center];
            const p2 = next.points[arc.p2];
            if (ctr && p2) {
              const rx = Math.abs(p2.x - ctr.x);
              const ry = Math.abs(p2.y - ctr.y);
              // Radial gradient is (p2.x - ctr.x, p2.y - ctr.y); pick orthogonal axis so rows stay well-conditioned
              offsetAxis = ry >= rx ? 'X' : 'Y';
            }
          }

          const c = addConstraintRecord(next, 'OFFSET', [], {
            points: [srcPid, clonedPid],
            offsetVec: { dx, dy },
            offsetAxis,
            arrayCell: { row, col },
          });
          offsetConstraintIds.push(c.id);
        }

        // Link circle radii so editing source circle diameter updates every array cell
        for (const srcEnt of sourceEntities) {
          if (srcEnt.type === 'CIRCLE') {
            const clonedEid = cellEntityMap.get(srcEnt.id);
            if (clonedEid) {
              const eq = addConstraintRecord(next, 'EQUAL', [srcEnt.id, clonedEid], {
                arrayCell: { row, col },
              });
              equalConstraintIds.push(eq.id);
            }
          }
        }
      }
    }
  }

  // 4. Bind source + cloned entities into a named Array Combination (EntityGroup with arrayMeta)
  const allMemberIds = [...sourceEntityIds, ...clonedEntityIds];
  const memberSet = new Set(allMemberIds);
  const nextGroups: Record<GroupId, EntityGroup> = next.groups ? { ...next.groups } : {};

  // Cleanly migrate source entities out of any previous group
  for (const [gid, group] of Object.entries(nextGroups)) {
    const remaining = group.entityIds.filter(
      (id) => !memberSet.has(id) && Boolean(next.entities[id])
    );
    if (remaining.length < 2) {
      delete nextGroups[gid];
    } else if (remaining.length !== group.entityIds.length) {
      nextGroups[gid] = {
        ...group,
        entityIds: remaining,
        arrayMeta: group.arrayMeta
          ? {
              ...group.arrayMeta,
              sourceEntityIds: group.arrayMeta.sourceEntityIds.filter((id) => !memberSet.has(id)),
            }
          : undefined,
      };
    }
  }

  const groupSeq = nextGroupSeq(nextGroups);
  const arrayIdx = nextArrayDisplayIndex(nextGroups);
  const groupId: GroupId = `G${groupSeq}`;
  const trimmedName = opts.groupName?.trim();
  const arrayMeta: ArrayGroupMeta = {
    kind: 'RECTANGULAR',
    rows,
    cols,
    rowSpacing,
    colSpacing,
    sourceEntityIds: [...sourceEntityIds],
    constraintIds: [...offsetConstraintIds, ...equalConstraintIds],
  };

  const group: EntityGroup = {
    id: groupId,
    name:
      trimmedName && trimmedName.length > 0
        ? trimmedName
        : `矩阵阵列 ${arrayIdx} (${rows}×${cols})`,
    entityIds: allMemberIds,
    arrayMeta,
  };
  nextGroups[groupId] = group;
  next.groups = nextGroups;
  next.nextSeq++;

  // 5. Solve to ensure exact convergence
  const solved = solveDocument(next, { maxIterations: 35, tolerance: 1e-5 });
  next.points = solved.points;
  next.entities = solved.entities;

  return {
    ok: true,
    doc: next,
    group,
    sourceEntityIds,
    clonedEntityIds,
    offsetConstraintIds,
    equalConstraintIds,
    totalInstanceCount: rows * cols,
  };
}

/**
 * Parametrically update the X column spacing and Y row spacing of an existing Rectangular Matrix Array group.
 * Updates all array OFFSET constraints and re-solves the document in one atomic undoable step.
 */
export function updateRectangularArraySpacing(
  doc: CadDocument,
  groupId: GroupId,
  nextColSpacing: number,
  nextRowSpacing: number
): ArraySpacingUpdateResult {
  const existingGroup = doc.groups?.[groupId];
  if (!existingGroup || !existingGroup.arrayMeta) {
    return {
      ok: false,
      doc,
      updatedConstraintCount: 0,
      error: '未找到目标阵列组合。',
    };
  }

  const { rows, cols } = existingGroup.arrayMeta;
  if (!Number.isFinite(nextColSpacing) || !Number.isFinite(nextRowSpacing)) {
    return {
      ok: false,
      doc,
      updatedConstraintCount: 0,
      error: '间距必须为有效数字。',
    };
  }
  if (cols > 1 && Math.abs(nextColSpacing) < 0.5) {
    return {
      ok: false,
      doc,
      updatedConstraintCount: 0,
      error: '当列数 > 1 时，X 列间距绝对值不能小于 0.5 mm。',
    };
  }
  if (rows > 1 && Math.abs(nextRowSpacing) < 0.5) {
    return {
      ok: false,
      doc,
      updatedConstraintCount: 0,
      error: '当行数 > 1 时，Y 行间距绝对值不能小于 0.5 mm。',
    };
  }

  const next = cloneDocument(doc);
  const group = next.groups![groupId];
  const meta = group.arrayMeta!;

  let updatedConstraintCount = 0;
  for (const cid of meta.constraintIds) {
    const c = next.constraints[cid];
    if (!c || c.type !== 'OFFSET' || !c.arrayCell || !c.points || c.points.length < 2) continue;
    const dx = c.arrayCell.col * nextColSpacing;
    const dy = c.arrayCell.row * nextRowSpacing;
    c.offsetVec = { dx, dy };
    updatedConstraintCount++;

    // Pre-shift cloned point near the new target so arc single-axis constraints stay on the exact matching branch
    const srcPt = next.points[c.points[0]];
    const clonePt = next.points[c.points[1]];
    if (srcPt && clonePt) {
      clonePt.x = srcPt.x + dx;
      clonePt.y = srcPt.y + dy;
    }
  }

  if (updatedConstraintCount === 0) {
    return {
      ok: false,
      doc,
      updatedConstraintCount: 0,
      error: '该阵列组合未包含可驱动的位置偏移约束（可能已被删除或创建时未开启位置约束）。',
    };
  }

  meta.colSpacing = nextColSpacing;
  meta.rowSpacing = nextRowSpacing;

  const solved = solveDocument(next, { maxIterations: 50, tolerance: 1e-4 });
  if (!solved.converged || solved.maxResidual > 0.1) {
    return {
      ok: false,
      doc,
      updatedConstraintCount: 0,
      error: `新间距 (${nextColSpacing} / ${nextRowSpacing} mm) 与草图中的其他约束冲突（残差 ${solved.maxResidual.toFixed(2)} mm）。`,
    };
  }

  next.points = solved.points;
  next.entities = solved.entities;

  return {
    ok: true,
    doc: next,
    group: next.groups![groupId],
    updatedConstraintCount,
  };
}
