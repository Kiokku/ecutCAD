/**
 * Unified Constraint Eligibility & Context-Sensitive Keyboard Shortcut Resolver
 *
 * Allows fast keyboard-driven geometric constraint workflows without clicking toolbar buttons:
 * - C: 重合 (COINCIDENT when 2 points selected) / 圆工具 (CIRCLE fallback)
 * - P: 平行 (PARALLEL when 2 lines selected)
 * - V: 垂直 (PERPENDICULAR when 2 lines selected) / 竖直 (VERTICAL when 1 line selected) / 选择工具 (SELECT fallback)
 * - T: 相切 (TANGENT when line+round or 2 rounds selected)
 * - H: 水平 (HORIZONTAL when 1 line selected) / 平移工具 (PAN fallback)
 * - E: 相等 (EQUAL when 2 lines or 2 rounds selected)
 * - G: 共线 (COLLINEAR when 2 lines selected)
 * - O: 同心 (CONCENTRIC when 2 rounds selected)
 * - X: 固定 (FIXED when 1 point or 1 entity selected)
 */

import { CadDocument, ConstraintType, EntityId, PointId, ToolMode } from './types';

export const CONSTRAINT_SHORTCUTS: Partial<Record<ConstraintType, string>> = {
  HORIZONTAL: 'H',
  VERTICAL: 'V',
  PARALLEL: 'P',
  PERPENDICULAR: 'V',
  COLLINEAR: 'G',
  CONCENTRIC: 'O',
  TANGENT: 'T',
  EQUAL: 'E',
  COINCIDENT: 'C',
  FIXED: 'X',
};

export function canApplyConstraint(
  type: ConstraintType,
  doc: CadDocument,
  selectedEntities: EntityId[],
  selectedPoints: PointId[]
): boolean {
  const ents = selectedEntities.map((id) => doc.entities[id]).filter(Boolean);
  const lineCount = ents.filter((e) => e.type === 'LINE').length;
  const roundCount = ents.filter((e) => e.type === 'CIRCLE' || e.type === 'ARC').length;

  switch (type) {
    case 'HORIZONTAL':
    case 'VERTICAL':
      return ents.length === 1 && lineCount === 1;
    case 'PARALLEL':
    case 'PERPENDICULAR':
    case 'COLLINEAR':
    case 'ANGLE':
      return ents.length === 2 && lineCount === 2;
    case 'CONCENTRIC':
      return ents.length === 2 && roundCount === 2;
    case 'TANGENT':
      return (
        ents.length === 2 &&
        ((lineCount === 1 && roundCount === 1) || roundCount === 2)
      );
    case 'EQUAL':
      return ents.length === 2 && (lineCount === 2 || roundCount === 2);
    case 'COINCIDENT':
      return selectedPoints.length === 2;
    case 'FIXED':
      return selectedPoints.length === 1 || ents.length === 1;
    case 'DISTANCE':
      return (
        selectedPoints.length === 2 ||
        (ents.length === 1 && lineCount === 1) ||
        (ents.length === 2 && (lineCount === 2 || roundCount === 2))
      );
    case 'RADIUS':
    case 'DIAMETER':
      return ents.length === 1 && roundCount === 1;
    default:
      return false;
  }
}

export type ShortcutAction =
  | { kind: 'CONSTRAINT'; constraint: ConstraintType }
  | { kind: 'TOOL'; tool: ToolMode }
  | { kind: 'HINT'; title: string; detail: string }
  | { kind: 'NONE' };

export const TOOL_SHORTCUTS: Record<ToolMode, string> = {
  SELECT: 'V',
  PAN: 'H',
  LINE: 'L',
  RECTANGLE: 'R',
  CIRCLE: 'C',
  ARC: 'A',
  CHAMFER: 'K',
  FILLET: 'F',
  BOOLEAN: 'B',
  DIMENSION: 'D',
};

const TOOL_KEY_MAP: Record<string, ToolMode> = {
  v: 'SELECT',
  h: 'PAN',
  l: 'LINE',
  r: 'RECTANGLE',
  c: 'CIRCLE',
  a: 'ARC',
  k: 'CHAMFER',
  f: 'FILLET',
  b: 'BOOLEAN',
  d: 'DIMENSION',
};

const DEDICATED_CONSTRAINT_HINTS: Record<string, { title: string; detail: string }> = {
  p: {
    title: '快捷键 P：平行约束',
    detail: '请先按住 Shift 选中 2 条直线，再按 P 施加平行约束。',
  },
  t: {
    title: '快捷键 T：相切约束',
    detail: '请先按住 Shift 选中 1 条直线与 1 个圆/圆弧（或 2 个圆/圆弧），再按 T 施加相切约束。',
  },
  e: {
    title: '快捷键 E：相等约束',
    detail: '请先按住 Shift 选中 2 条直线或 2 个圆/圆弧，再按 E 施加等长/等径约束。',
  },
  g: {
    title: '快捷键 G：共线约束',
    detail: '请先按住 Shift 选中 2 条直线，再按 G 施加共线约束。',
  },
  o: {
    title: '快捷键 O：同心约束',
    detail: '请先按住 Shift 选中 2 个圆或圆弧，再按 O 施加同心约束。',
  },
  x: {
    title: '快捷键 X：固定约束',
    detail: '请先选中 1 个端点或 1 个图元，再按 X 固定基准位置。',
  },
};

/**
 * Resolve a single-key shortcut into a constraint trigger, drafting tool switch, or helpful hint.
 * When actively in a non-SELECT tool (e.g. drawing lines or panning), left-rail tool keys (V/H/L/R/C/A/K/F/D)
 * always switch tools immediately so newly drawn auto-selected entities never hijack tool switching.
 */
export function resolveKeyboardShortcut(
  rawKey: string,
  doc: CadDocument,
  selectedEntities: EntityId[],
  selectedPoints: PointId[],
  currentTool: ToolMode = 'SELECT'
): ShortcutAction {
  const key = rawKey.toLowerCase();

  // In active drawing/modify/pan tools, tool keys always switch tools immediately
  if (currentTool !== 'SELECT' && TOOL_KEY_MAP[key]) {
    return { kind: 'TOOL', tool: TOOL_KEY_MAP[key] };
  }

  // Context-sensitive geometric constraint shortcuts (priority when matching entities/points are selected)
  if (key === 'c' && canApplyConstraint('COINCIDENT', doc, selectedEntities, selectedPoints)) {
    return { kind: 'CONSTRAINT', constraint: 'COINCIDENT' };
  }
  if (key === 'p') {
    if (canApplyConstraint('PARALLEL', doc, selectedEntities, selectedPoints)) {
      return { kind: 'CONSTRAINT', constraint: 'PARALLEL' };
    }
    return { kind: 'HINT', ...DEDICATED_CONSTRAINT_HINTS.p };
  }
  if (key === 'v') {
    if (canApplyConstraint('PERPENDICULAR', doc, selectedEntities, selectedPoints)) {
      return { kind: 'CONSTRAINT', constraint: 'PERPENDICULAR' };
    }
    if (canApplyConstraint('VERTICAL', doc, selectedEntities, selectedPoints)) {
      return { kind: 'CONSTRAINT', constraint: 'VERTICAL' };
    }
  }
  if (key === 't') {
    if (canApplyConstraint('TANGENT', doc, selectedEntities, selectedPoints)) {
      return { kind: 'CONSTRAINT', constraint: 'TANGENT' };
    }
    return { kind: 'HINT', ...DEDICATED_CONSTRAINT_HINTS.t };
  }
  if (key === 'h' && canApplyConstraint('HORIZONTAL', doc, selectedEntities, selectedPoints)) {
    return { kind: 'CONSTRAINT', constraint: 'HORIZONTAL' };
  }
  if (key === 'e') {
    if (canApplyConstraint('EQUAL', doc, selectedEntities, selectedPoints)) {
      return { kind: 'CONSTRAINT', constraint: 'EQUAL' };
    }
    return { kind: 'HINT', ...DEDICATED_CONSTRAINT_HINTS.e };
  }
  if (key === 'g') {
    if (canApplyConstraint('COLLINEAR', doc, selectedEntities, selectedPoints)) {
      return { kind: 'CONSTRAINT', constraint: 'COLLINEAR' };
    }
    return { kind: 'HINT', ...DEDICATED_CONSTRAINT_HINTS.g };
  }
  if (key === 'o') {
    if (canApplyConstraint('CONCENTRIC', doc, selectedEntities, selectedPoints)) {
      return { kind: 'CONSTRAINT', constraint: 'CONCENTRIC' };
    }
    return { kind: 'HINT', ...DEDICATED_CONSTRAINT_HINTS.o };
  }
  if (key === 'x') {
    if (canApplyConstraint('FIXED', doc, selectedEntities, selectedPoints)) {
      return { kind: 'CONSTRAINT', constraint: 'FIXED' };
    }
    return { kind: 'HINT', ...DEDICATED_CONSTRAINT_HINTS.x };
  }

  // Drafting / navigation tool fallback
  const tool = TOOL_KEY_MAP[key];
  if (tool) {
    return { kind: 'TOOL', tool };
  }

  return { kind: 'NONE' };
}
