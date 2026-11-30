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

export interface GeometricConstraintFilterSet {
  kind: 'GEOMETRIC_SET';
  types: ConstraintType[];
}

export type ConstraintFilterValue =
  | 'ALL'
  | ConstraintType
  | GeometricConstraintFilterSet;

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

export type GeometricFilterPresetId =
  | 'HORIZONTAL_VERTICAL'
  | 'TANGENT'
  | 'PARALLEL_PERPENDICULAR'
  | 'FIXED';

export interface GeometricFilterPreset {
  id: GeometricFilterPresetId;
  label: string;
  shortLabel: string;
  symbol: string;
  types: ConstraintType[];
}

export const GEOMETRIC_FILTER_PRESETS: GeometricFilterPreset[] = [
  {
    id: 'HORIZONTAL_VERTICAL',
    label: '水平/竖直约束',
    shortLabel: '水平/竖直',
    symbol: 'H/V',
    types: ['HORIZONTAL', 'VERTICAL'],
  },
  {
    id: 'TANGENT',
    label: '相切约束',
    shortLabel: '相切',
    symbol: 'T',
    types: ['TANGENT'],
  },
  {
    id: 'PARALLEL_PERPENDICULAR',
    label: '平行/垂直约束',
    shortLabel: '平行/垂直',
    symbol: '//⊥',
    types: ['PARALLEL', 'PERPENDICULAR'],
  },
  {
    id: 'FIXED',
    label: '固定约束',
    shortLabel: '固定',
    symbol: '⚓',
    types: ['FIXED'],
  },
];

const GEOMETRIC_FILTER_SET_LOOKUP = new Set<ConstraintType>(GEOMETRIC_FILTER_TYPES);
const ALL_FILTER_SET_LOOKUP = new Set<ConstraintType>(ALL_CONSTRAINT_FILTER_TYPES);

/**
 * Normalize an array of geometric constraint types into a canonical ConstraintFilterValue:
 * - [] -> 'ALL'
 * - [single] -> single ConstraintType (e.g. 'TANGENT')
 * - [a, b, ...] -> { kind: 'GEOMETRIC_SET', types: canonicalOrdered }
 */
export function normalizeGeometricFilterTypes(
  types: ConstraintType[]
): ConstraintFilterValue {
  const unique = new Set<ConstraintType>();
  for (const t of types) {
    if (GEOMETRIC_FILTER_SET_LOOKUP.has(t)) {
      unique.add(t);
    }
  }
  const ordered = GEOMETRIC_FILTER_TYPES.filter((t) => unique.has(t));
  if (ordered.length === 0) return 'ALL';
  if (ordered.length === 1) return ordered[0];
  return { kind: 'GEOMETRIC_SET', types: ordered };
}

export function isGeometricConstraintFilter(filter: ConstraintFilterValue): boolean {
  if (filter === 'ALL') return false;
  if (typeof filter === 'string') return !CONSTRAINT_META[filter].isDimensional;
  return filter.kind === 'GEOMETRIC_SET' && filter.types.length > 0;
}

export function isDimensionalConstraintFilter(filter: ConstraintFilterValue): boolean {
  return (
    typeof filter === 'string' &&
    filter !== 'ALL' &&
    CONSTRAINT_META[filter].isDimensional
  );
}

export function getActiveGeometricFilterTypes(
  filter: ConstraintFilterValue
): ConstraintType[] {
  if (filter === 'ALL') return [];
  if (typeof filter === 'string') {
    return CONSTRAINT_META[filter].isDimensional ? [] : [filter];
  }
  if (filter.kind === 'GEOMETRIC_SET') {
    return filter.types.filter((t) => GEOMETRIC_FILTER_SET_LOOKUP.has(t));
  }
  return [];
}

export function isConstraintTypeVisibleUnderFilter(
  type: ConstraintType,
  filter: ConstraintFilterValue
): boolean {
  if (filter === 'ALL') return true;
  if (typeof filter === 'string') return type === filter;
  if (filter.kind === 'GEOMETRIC_SET') return filter.types.includes(type);
  return true;
}

export function toggleGeometricFilterType(
  current: ConstraintFilterValue,
  type: ConstraintType
): ConstraintFilterValue {
  if (!GEOMETRIC_FILTER_SET_LOOKUP.has(type)) return current;
  const active = getActiveGeometricFilterTypes(current);
  const next = active.includes(type)
    ? active.filter((t) => t !== type)
    : [...active, type];
  return normalizeGeometricFilterTypes(next);
}

export function matchesGeometricFilterPreset(
  filter: ConstraintFilterValue,
  presetId: GeometricFilterPresetId
): boolean {
  const preset = GEOMETRIC_FILTER_PRESETS.find((p) => p.id === presetId);
  if (!preset) return false;
  const active = getActiveGeometricFilterTypes(filter);
  if (active.length !== preset.types.length) return false;
  const activeSet = new Set(active);
  return preset.types.every((t) => activeSet.has(t));
}

export function getDefaultGeometricFilterTypesForDoc(
  doc: CadDocument
): ConstraintType[] {
  const present = new Set<ConstraintType>();
  for (const c of Object.values(doc.constraints)) {
    if (GEOMETRIC_FILTER_SET_LOOKUP.has(c.type)) {
      present.add(c.type);
    }
  }
  if (present.has('HORIZONTAL') || present.has('VERTICAL')) {
    return ['HORIZONTAL', 'VERTICAL'];
  }
  if (present.has('TANGENT')) {
    return ['TANGENT'];
  }
  for (const t of GEOMETRIC_FILTER_TYPES) {
    if (present.has(t)) return [t];
  }
  return ['HORIZONTAL', 'VERTICAL'];
}

export function serializeConstraintFilterValue(
  filter: ConstraintFilterValue
): string {
  if (filter === 'ALL') return 'ALL';
  if (typeof filter === 'string') return filter;
  if (filter.kind === 'GEOMETRIC_SET') {
    const ordered = GEOMETRIC_FILTER_TYPES.filter((t) => filter.types.includes(t));
    if (ordered.length === 0) return 'ALL';
    if (ordered.length === 1) return ordered[0];
    return `GEO:${ordered.join(',')}`;
  }
  return 'ALL';
}

export function parseConstraintFilterSelectValue(
  raw: string
): ConstraintFilterValue {
  if (!raw || raw === 'ALL') return 'ALL';
  if (raw.startsWith('GEO:')) {
    const parts = raw
      .slice(4)
      .split(',')
      .filter((p): p is ConstraintType =>
        GEOMETRIC_FILTER_SET_LOOKUP.has(p as ConstraintType)
      );
    return normalizeGeometricFilterTypes(parts);
  }
  if (ALL_FILTER_SET_LOOKUP.has(raw as ConstraintType)) {
    return raw as ConstraintType;
  }
  return 'ALL';
}

export function describeConstraintFilter(filter: ConstraintFilterValue): string {
  if (filter === 'ALL') return '全部约束';
  if (typeof filter === 'string') return CONSTRAINT_META[filter].label;
  for (const preset of GEOMETRIC_FILTER_PRESETS) {
    if (matchesGeometricFilterPreset(filter, preset.id)) {
      return preset.shortLabel;
    }
  }
  const active = getActiveGeometricFilterTypes(filter);
  if (active.length === 0) return '全部约束';
  return active.map((t) => CONSTRAINT_META[t].label).join(' / ');
}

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
  return isConstraintTypeVisibleUnderFilter(constraint.type, filter);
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

  const isActive =
    filter !== 'ALL' &&
    (typeof filter === 'string' || filter.types.length > 0);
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
