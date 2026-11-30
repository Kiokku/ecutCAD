/**
 * Pure constraint-filtering engine for CAD canvas inspection.
 * Allows engineers to isolate a single constraint type (e.g. TANGENT, PARALLEL, EQUAL, DIAMETER)
 * on the canvas, computing the exact matching constraints, owning entities, and vertices.
 */

import {
  CadConstraint,
  CadDocument,
  CONSTRAINT_META,
  ConstraintId,
  ConstraintType,
  EntityId,
  PointId,
} from './types';

export type ConstraintFilterValue = 'ALL' | ConstraintType;

export const GEOMETRIC_FILTER_TYPES: ConstraintType[] = [
  'TANGENT',
  'PARALLEL',
  'PERPENDICULAR',
  'CONCENTRIC',
  'COINCIDENT',
  'HORIZONTAL',
  'VERTICAL',
  'EQUAL',
  'SYMMETRIC',
  'OFFSET',
  'COLLINEAR',
  'FIXED',
];

export const DIMENSIONAL_FILTER_TYPES: ConstraintType[] = [
  'DISTANCE',
  'DIAMETER',
  'RADIUS',
  'ANGLE',
];

export const ALL_CONSTRAINT_FILTER_TYPES: ConstraintType[] = [
  ...GEOMETRIC_FILTER_TYPES,
  ...DIMENSIONAL_FILTER_TYPES,
];

export interface ConstraintFilterState {
  filter: ConstraintFilterValue;
  isActive: boolean;
  matchingConstraintIds: Set<ConstraintId>;
  matchingEntityIds: Set<EntityId>;
  matchingPointIds: Set<PointId>;
  countsByType: Record<ConstraintType, number>;
  totalConstraints: number;
  matchCount: number;
}

export function isConstraintVisibleUnderFilter(
  constraint: CadConstraint,
  filter: ConstraintFilterValue
): boolean {
  return filter === 'ALL' || constraint.type === filter;
}

export function computeConstraintFilterState(
  doc: CadDocument,
  filter: ConstraintFilterValue
): ConstraintFilterState {
  const countsByType = {} as Record<ConstraintType, number>;
  for (const t of ALL_CONSTRAINT_FILTER_TYPES) {
    countsByType[t] = 0;
  }

  const allConstraints = Object.values(doc.constraints);
  for (const c of allConstraints) {
    countsByType[c.type] = (countsByType[c.type] ?? 0) + 1;
  }

  const isActive = filter !== 'ALL';
  const matchingConstraintIds = new Set<ConstraintId>();
  const matchingEntityIds = new Set<EntityId>();
  const matchingPointIds = new Set<PointId>();

  const entities = Object.values(doc.entities);

  for (const c of allConstraints) {
    if (!isConstraintVisibleUnderFilter(c, filter)) continue;
    matchingConstraintIds.add(c.id);

    for (const eid of c.entities) {
      if (doc.entities[eid]) {
        matchingEntityIds.add(eid);
      }
    }

    if (c.points && c.points.length > 0) {
      const ptSet = new Set<PointId>(c.points);
      for (const pid of c.points) {
        if (doc.points[pid]) {
          matchingPointIds.add(pid);
        }
      }
      // Include entities anchored to those constrained vertices so FIXED / COINCIDENT / point-DISTANCE clearly highlight their connected geometry
      for (const e of entities) {
        if (e.type === 'LINE' && (ptSet.has(e.p1) || ptSet.has(e.p2))) {
          matchingEntityIds.add(e.id);
        } else if (e.type === 'CIRCLE' && ptSet.has(e.center)) {
          matchingEntityIds.add(e.id);
        } else if (
          e.type === 'ARC' &&
          (ptSet.has(e.center) || ptSet.has(e.p1) || ptSet.has(e.p2))
        ) {
          matchingEntityIds.add(e.id);
        }
      }
    }
  }

  return {
    filter,
    isActive,
    matchingConstraintIds,
    matchingEntityIds,
    matchingPointIds,
    countsByType,
    totalConstraints: allConstraints.length,
    matchCount: matchingConstraintIds.size,
  };
}

export function formatConstraintFilterOptionLabel(
  type: ConstraintType,
  count: number
): string {
  const meta = CONSTRAINT_META[type];
  return `${meta.symbol} ${meta.label} (${count})`;
}
