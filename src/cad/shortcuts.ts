/**
 * Unified Constraint Eligibility & Conflict-Free Keyboard Shortcut Resolver
 *
 * All 21 single-key shortcuts (11 left-rail drafting/modify tools + 10 top-ribbon
 * geometric constraints) are strictly disjoint — zero key collisions between tools
 * and constraints, and zero duplicate keys within constraints.
 *
 * Left ToolRail (11 unique keys):
 * - S: 选择 / 拖拽 (SELECT)
 * - M: 平移视图 (PAN / Move view)
 * - L: 直线 (LINE)
 * - R: 矩形 (RECTANGLE)
 * - C: 圆 (CIRCLE)
 * - A: 圆弧 (ARC)
 * - Q: 旋转图元 (ROTATE)
 * - K: 倒角 (CHAMFER)
 * - F: 倒圆角 (FILLET)
 * - B: 布尔运算 (BOOLEAN)
 * - D: 智能尺寸 (DIMENSION)
 *
 * Top ConstraintRibbon (10 unique keys):
 * - H: 水平 (HORIZONTAL — 1 line)
 * - V: 竖直 (VERTICAL — 1 line)
 * - P: 平行 (PARALLEL — 2 lines)
 * - N: 垂直 / 正交 (PERPENDICULAR / Normal — 2 lines)
 * - G: 共线 (COLLINEAR — 2 lines)
 * - O: 同心 (CONCENTRIC — 2 circles/arcs)
 * - T: 相切 (TANGENT — line+round or 2 rounds)
 * - E: 相等 (EQUAL — 2 lines or 2 rounds)
 * - J: 重合 / 连接 (COINCIDENT / Join — 2 points)
 * - X: 固定 (FIXED — 1 point or 1 entity)
 *
 * Angle Annotation Direction Shortcut (disjoint from all 21 keys above):
 * - I: 反转角度标注方向 / 切换补角 (180° - θ)
 * - Shift+I: 切换反向角 / 外优角 (360° - θ)
 */

import { CadDocument, ConstraintType, EntityId, PointId, ToolMode } from './types';

export const ANGLE_FLIP_SHORTCUT = 'I';
export const CONSTRUCTION_TOGGLE_SHORTCUT = 'U';

export const TOOL_SHORTCUTS: Record<ToolMode, string> = {
  SELECT: 'S',
  PAN: 'M',
  LINE: 'L',
  RECTANGLE: 'R',
  CIRCLE: 'C',
  ARC: 'A',
  TRIM: '1',
  EXTEND: '2',
  OFFSET: '3',
  ROTATE: 'Q',
  MIRROR: 'W',
  ARRAY: 'Z',
  CHAMFER: 'K',
  FILLET: 'F',
  BOOLEAN: 'B',
  DIMENSION: 'D',
};

export const CONSTRAINT_SHORTCUTS: Partial<Record<ConstraintType, string>> = {
  HORIZONTAL: 'H',
  VERTICAL: 'V',
  PARALLEL: 'P',
  PERPENDICULAR: 'N',
  COLLINEAR: 'G',
  CONCENTRIC: 'O',
  TANGENT: 'T',
  EQUAL: 'E',
  SYMMETRIC: 'Y',
  COINCIDENT: 'J',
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
    case 'SYMMETRIC':
      return selectedPoints.length === 2 && ents.length === 1 && lineCount === 1;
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

const TOOL_KEY_MAP: Record<string, ToolMode> = Object.fromEntries(
  (Object.entries(TOOL_SHORTCUTS) as Array<[ToolMode, string]>).map(([tool, key]) => [
    key.toLowerCase(),
    tool,
  ])
);

const CONSTRAINT_KEY_MAP: Record<string, ConstraintType> = Object.fromEntries(
  (Object.entries(CONSTRAINT_SHORTCUTS) as Array<[ConstraintType, string]>).map(
    ([constraint, key]) => [key.toLowerCase(), constraint]
  )
);

const CONSTRAINT_HINTS: Record<string, { title: string; detail: string }> = {
  h: {
    title: '快捷键 H：水平约束',
    detail: '请先选中 1 条直线，再按 H 施加水平约束。',
  },
  v: {
    title: '快捷键 V：竖直约束',
    detail: '请先选中 1 条直线，再按 V 施加竖直约束。',
  },
  p: {
    title: '快捷键 P：平行约束',
    detail: '请先按住 Shift 选中 2 条直线，再按 P 施加平行约束。',
  },
  n: {
    title: '快捷键 N：垂直约束',
    detail: '请先按住 Shift 选中 2 条直线，再按 N 施加垂直（正交）约束。',
  },
  g: {
    title: '快捷键 G：共线约束',
    detail: '请先按住 Shift 选中 2 条直线，再按 G 施加共线约束。',
  },
  o: {
    title: '快捷键 O：同心约束',
    detail: '请先按住 Shift 选中 2 个圆或圆弧，再按 O 施加同心约束。',
  },
  t: {
    title: '快捷键 T：相切约束',
    detail: '请先按住 Shift 选中 1 条直线与 1 个圆/圆弧（或 2 个圆/圆弧），再按 T 施加相切约束。',
  },
  e: {
    title: '快捷键 E：相等约束',
    detail: '请先按住 Shift 选中 2 条直线或 2 个圆/圆弧，再按 E 施加等长/等径约束。',
  },
  y: {
    title: '快捷键 Y：对称约束',
    detail: '请按住 Shift 选中 2 个顶点与 1 条对称轴直线，再按 Y 施加对称约束；或按 W 使用镜像工具。',
  },
  j: {
    title: '快捷键 J：重合约束',
    detail: '请先按住 Shift 选中 2 个端点，再按 J 施加重合约束。',
  },
  x: {
    title: '快捷键 X：固定约束',
    detail: '请先选中 1 个端点或 1 个图元，再按 X 固定基准位置。',
  },
};

/**
 * Resolve a single-key shortcut into a drafting tool switch, geometric constraint trigger,
 * or contextual hint. Tool shortcuts and constraint shortcuts are 100% disjoint, so tool
 * switching and constraint application never conflict in any mode.
 */
export function resolveKeyboardShortcut(
  rawKey: string,
  doc: CadDocument,
  selectedEntities: EntityId[],
  selectedPoints: PointId[],
  _currentTool: ToolMode = 'SELECT'
): ShortcutAction {
  const key = rawKey.toLowerCase();

  // 1. Left ToolRail shortcut (always switches tool deterministically)
  const tool = TOOL_KEY_MAP[key];
  if (tool) {
    return { kind: 'TOOL', tool };
  }

  // 2. Top ConstraintRibbon shortcut (applies constraint if selection matches, else shows hint)
  const constraint = CONSTRAINT_KEY_MAP[key];
  if (constraint) {
    if (canApplyConstraint(constraint, doc, selectedEntities, selectedPoints)) {
      return { kind: 'CONSTRAINT', constraint };
    }
    const hint = CONSTRAINT_HINTS[key];
    if (hint) {
      return { kind: 'HINT', ...hint };
    }
  }

  return { kind: 'NONE' };
}
