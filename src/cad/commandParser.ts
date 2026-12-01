/**
 * Lightweight AutoCAD-Style Command & Exact Numeric Coordinate Parser
 *
 * Supports:
 * - Tool aliases: L/LINE, R/RECT, C/CIRCLE, A/ARC, TR/TRIM, EX/EXTEND, O/OFFSET,
 *   F/FILLET, CHA/CHAMFER, MI/MIRROR, RO/ROTATE, AR/ARRAY, D/DIM, S/SELECT, M/PAN, B/BOOL
 * - Exact coordinate drawing:
 *   - `LINE 0,0 100,0` | `L 0,0 @100,0` (relative) | `L 0,0 @80<45` (polar length<deg)
 *   - `RECT 0,0 120,60` | `R 10,10 @100,50`
 *   - `CIRCLE 0,0 25` | `C 20,10 R25` | `C 20,10 D50`
 *   - `ARC 0,0 40 0 90` (center, radius, startDeg, endDeg)
 * - Direct parameter & dimension expressions:
 *   - `VAR W=120` | `SET H=W*0.5` | `W=150`
 *   - `DIM 60` | `DIM W/2`
 *   - `OFFSET 10` | `FILLET 6` | `CHAMFER 5`
 * - Quick actions: FIT / Z / ZE, UNDO / U, REDO, AUTO, DXF, DEL
 */

import { evaluateFormula, isValidParameterName } from './expressions';
import { Vec2 } from './math';
import { ToolMode } from './types';

export type ParsedCommand =
  | { kind: 'SET_TOOL'; tool: ToolMode; label: string }
  | { kind: 'DRAW_LINE'; p1: Vec2; p2: Vec2 }
  | { kind: 'DRAW_RECT'; p1: Vec2; p2: Vec2 }
  | { kind: 'DRAW_CIRCLE'; center: Vec2; radius: number }
  | { kind: 'DRAW_ARC'; center: Vec2; radius: number; startDeg: number; endDeg: number }
  | { kind: 'SET_PARAM'; name: string; expression: string }
  | { kind: 'SET_DIMENSION'; expression: string }
  | { kind: 'SET_OFFSET_DISTANCE'; distance: number }
  | { kind: 'SET_FILLET_RADIUS'; radius: number }
  | { kind: 'SET_CHAMFER_DIST'; distance: number }
  | { kind: 'ACTION'; action: 'FIT' | 'UNDO' | 'REDO' | 'AUTO_CONSTRAIN' | 'EXPORT_DXF' | 'DELETE' }
  | { kind: 'ERROR'; error: string };

export interface CommandSuggestion {
  command: string;
  aliases: string[];
  syntax: string;
  description: string;
}

export const COMMAND_CATALOG: CommandSuggestion[] = [
  { command: 'LINE', aliases: ['L'], syntax: 'L x1,y1 x2,y2 | @dx,dy | @len<deg', description: '绘制精确直线（支持相对/极坐标）' },
  { command: 'RECT', aliases: ['R', 'REC'], syntax: 'R x1,y1 x2,y2 | @w,h', description: '绘制精确参数化矩形' },
  { command: 'CIRCLE', aliases: ['C'], syntax: 'C cx,cy r | R25 | D50', description: '按圆心与半径/直径画圆' },
  { command: 'ARC', aliases: ['A'], syntax: 'A cx,cy r start° end°', description: '按圆心、半径与起止角画圆弧' },
  { command: 'TRIM', aliases: ['TR'], syntax: 'TR', description: '切换至修剪工具（快捷键 1）' },
  { command: 'EXTEND', aliases: ['EX'], syntax: 'EX', description: '切换至延伸工具（快捷键 2）' },
  { command: 'OFFSET', aliases: ['O'], syntax: 'O [距离mm]', description: '等距偏移并可设定默认间距（快捷键 3）' },
  { command: 'FILLET', aliases: ['F'], syntax: 'F [半径mm]', description: '倒圆角工具并可设定 R 值' },
  { command: 'CHAMFER', aliases: ['CHA', 'K'], syntax: 'CHA [倒角mm]', description: '倒角工具并可设定 C 值' },
  { command: 'MIRROR', aliases: ['MI'], syntax: 'MI', description: '切换至参数化镜像工具' },
  { command: 'ROTATE', aliases: ['RO'], syntax: 'RO', description: '切换至旋转工具' },
  { command: 'ARRAY', aliases: ['AR'], syntax: 'AR', description: '切换至矩阵阵列工具' },
  { command: 'VAR', aliases: ['SET'], syntax: 'VAR W=120 | H=W*0.5', description: '定义或更新尺寸变量（支持公式）' },
  { command: 'DIM', aliases: ['D'], syntax: 'DIM 60 | DIM W/2', description: '修改所选尺寸数值/公式或切至标注工具' },
  { command: 'AUTO', aliases: [], syntax: 'AUTO', description: '一键自动约束当前草图' },
  { command: 'FIT', aliases: ['Z', 'ZE'], syntax: 'FIT', description: '适应画布居中缩放' },
  { command: 'DXF', aliases: [], syntax: 'DXF', description: '打开标准 ASCII DXF 导出面板' },
  { command: 'UNDO', aliases: ['U'], syntax: 'UNDO', description: '撤销上一步操作' },
  { command: 'REDO', aliases: [], syntax: 'REDO', description: '重做下一步操作' },
];

const TOOL_ALIAS_MAP: Record<string, { tool: ToolMode; label: string }> = {
  S: { tool: 'SELECT', label: '选择 / 拖拽' },
  SELECT: { tool: 'SELECT', label: '选择 / 拖拽' },
  M: { tool: 'PAN', label: '平移视图' },
  PAN: { tool: 'PAN', label: '平移视图' },
  L: { tool: 'LINE', label: '直线' },
  LINE: { tool: 'LINE', label: '直线' },
  R: { tool: 'RECTANGLE', label: '矩形' },
  REC: { tool: 'RECTANGLE', label: '矩形' },
  RECT: { tool: 'RECTANGLE', label: '矩形' },
  RECTANGLE: { tool: 'RECTANGLE', label: '矩形' },
  C: { tool: 'CIRCLE', label: '圆' },
  CIRCLE: { tool: 'CIRCLE', label: '圆' },
  A: { tool: 'ARC', label: '圆弧' },
  ARC: { tool: 'ARC', label: '圆弧' },
  TR: { tool: 'TRIM', label: '修剪' },
  TRIM: { tool: 'TRIM', label: '修剪' },
  EX: { tool: 'EXTEND', label: '延伸' },
  EXTEND: { tool: 'EXTEND', label: '延伸' },
  O: { tool: 'OFFSET', label: '偏移' },
  OFFSET: { tool: 'OFFSET', label: '偏移' },
  F: { tool: 'FILLET', label: '倒圆角' },
  FILLET: { tool: 'FILLET', label: '倒圆角' },
  K: { tool: 'CHAMFER', label: '倒角' },
  CHA: { tool: 'CHAMFER', label: '倒角' },
  CHAMFER: { tool: 'CHAMFER', label: '倒角' },
  MI: { tool: 'MIRROR', label: '镜像' },
  MIRROR: { tool: 'MIRROR', label: '镜像' },
  RO: { tool: 'ROTATE', label: '旋转' },
  ROTATE: { tool: 'ROTATE', label: '旋转' },
  AR: { tool: 'ARRAY', label: '矩阵阵列' },
  ARRAY: { tool: 'ARRAY', label: '矩阵阵列' },
  B: { tool: 'BOOLEAN', label: '布尔运算' },
  BOOL: { tool: 'BOOLEAN', label: '布尔运算' },
  D: { tool: 'DIMENSION', label: '智能尺寸' },
  DIM: { tool: 'DIMENSION', label: '智能尺寸' },
};

function evalScalarToken(token: string, env: Record<string, number>): number | null {
  const trimmed = token.trim();
  if (!trimmed) return null;
  const direct = Number(trimmed);
  if (Number.isFinite(direct)) return direct;
  const res = evaluateFormula(trimmed, env);
  return res.ok ? res.value : null;
}

/**
 * Parse absolute `x,y`, relative `@dx,dy`, or polar `@dist<angleDeg` / `dist<angleDeg` coordinate token.
 */
export function parseCoordinateToken(
  token: string,
  refPt: Vec2 = { x: 0, y: 0 },
  env: Record<string, number> = {}
): Vec2 | null {
  let s = token.trim();
  if (!s) return null;
  const isRel = s.startsWith('@');
  if (isRel) s = s.slice(1).trim();

  // Polar notation: dist<angleDeg
  if (s.includes('<')) {
    const parts = s.split('<');
    if (parts.length !== 2) return null;
    const dist = evalScalarToken(parts[0], env);
    const deg = evalScalarToken(parts[1], env);
    if (dist === null || deg === null) return null;
    const rad = (deg * Math.PI) / 180;
    const base = isRel ? refPt : { x: 0, y: 0 };
    return {
      x: base.x + dist * Math.cos(rad),
      y: base.y + dist * Math.sin(rad),
    };
  }

  // Cartesian notation: x,y
  if (s.includes(',')) {
    const parts = s.split(',');
    if (parts.length !== 2) return null;
    const x = evalScalarToken(parts[0], env);
    const y = evalScalarToken(parts[1], env);
    if (x === null || y === null) return null;
    return isRel ? { x: refPt.x + x, y: refPt.y + y } : { x, y };
  }

  return null;
}

/**
 * Parse a user command string into a typed CAD action.
 */
export function parseCadCommand(
  rawInput: string,
  env: Record<string, number> = {},
  lastPoint: Vec2 = { x: 0, y: 0 }
): ParsedCommand {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { kind: 'ERROR', error: '请输入 CAD 命令或坐标。' };
  }

  // Direct variable assignment shorthand: e.g. "W = 120" or "H = W * 0.5"
  const directAssign = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/);
  if (directAssign) {
    const [, varName, expr] = directAssign;
    if (!isValidParameterName(varName)) {
      return { kind: 'ERROR', error: `变量名 "${varName}" 无效。` };
    }
    return { kind: 'SET_PARAM', name: varName, expression: expr.trim() };
  }

  const tokens = trimmed.split(/\s+/);
  const head = tokens[0].toUpperCase();
  const rest = tokens.slice(1);
  const restJoined = trimmed.slice(tokens[0].length).trim();

  // Quick actions
  if (head === 'FIT' || head === 'Z' || head === 'ZE') {
    return { kind: 'ACTION', action: 'FIT' };
  }
  if (head === 'UNDO' || head === 'U') {
    return { kind: 'ACTION', action: 'UNDO' };
  }
  if (head === 'REDO') {
    return { kind: 'ACTION', action: 'REDO' };
  }
  if (head === 'AUTO') {
    return { kind: 'ACTION', action: 'AUTO_CONSTRAIN' };
  }
  if (head === 'DXF') {
    return { kind: 'ACTION', action: 'EXPORT_DXF' };
  }
  if (head === 'DEL' || head === 'DELETE') {
    return { kind: 'ACTION', action: 'DELETE' };
  }

  // VAR / SET command
  if (head === 'VAR' || head === 'SET') {
    const m = restJoined.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/);
    if (!m) {
      return { kind: 'ERROR', error: '用法：VAR W=120 或 VAR H=W*0.5' };
    }
    const [, varName, expr] = m;
    if (!isValidParameterName(varName)) {
      return { kind: 'ERROR', error: `变量名 "${varName}" 无效。` };
    }
    return { kind: 'SET_PARAM', name: varName, expression: expr.trim() };
  }

  // DIM with expression/value
  if ((head === 'DIM' || head === 'D') && rest.length > 0) {
    return { kind: 'SET_DIMENSION', expression: restJoined };
  }

  // OFFSET / FILLET / CHAMFER with numeric parameter
  if ((head === 'O' || head === 'OFFSET') && rest.length === 1) {
    const val = evalScalarToken(rest[0], env);
    if (val === null || val <= 0.05) {
      return { kind: 'ERROR', error: '偏移距离必须为大于 0.05 的正数，例：O 10' };
    }
    return { kind: 'SET_OFFSET_DISTANCE', distance: val };
  }
  if ((head === 'F' || head === 'FILLET') && rest.length === 1) {
    const val = evalScalarToken(rest[0], env);
    if (val === null || val <= 0.2) {
      return { kind: 'ERROR', error: '倒圆角半径必须为正数，例：F 8' };
    }
    return { kind: 'SET_FILLET_RADIUS', radius: val };
  }
  if ((head === 'CHA' || head === 'CHAMFER' || head === 'K') && rest.length === 1) {
    const val = evalScalarToken(rest[0], env);
    if (val === null || val <= 0.2) {
      return { kind: 'ERROR', error: '倒角距离必须为正数，例：CHA 5' };
    }
    return { kind: 'SET_CHAMFER_DIST', distance: val };
  }

  // Exact LINE command: L x1,y1 x2,y2 (or @dx,dy / @len<deg)
  if ((head === 'L' || head === 'LINE') && rest.length >= 2) {
    const p1 = parseCoordinateToken(rest[0], lastPoint, env);
    if (!p1) return { kind: 'ERROR', error: `无法解析起点坐标 "${rest[0]}"，格式如 0,0` };
    const p2 = parseCoordinateToken(rest[1], p1, env);
    if (!p2) return { kind: 'ERROR', error: `无法解析终点坐标 "${rest[1]}"，格式如 100,0 或 @80<45` };
    if (Math.hypot(p2.x - p1.x, p2.y - p1.y) < 0.1) {
      return { kind: 'ERROR', error: '直线长度过短，起点与终点不能重合。' };
    }
    return { kind: 'DRAW_LINE', p1, p2 };
  }

  // Exact RECT command: R x1,y1 x2,y2 (or @w,h)
  if ((head === 'R' || head === 'REC' || head === 'RECT' || head === 'RECTANGLE') && rest.length >= 2) {
    const p1 = parseCoordinateToken(rest[0], lastPoint, env);
    if (!p1) return { kind: 'ERROR', error: `无法解析角点坐标 "${rest[0]}"，格式如 0,0` };
    const p2 = parseCoordinateToken(rest[1], p1, env);
    if (!p2) return { kind: 'ERROR', error: `无法解析对角坐标 "${rest[1]}"，格式如 120,60 或 @120,60` };
    if (Math.abs(p2.x - p1.x) < 0.5 || Math.abs(p2.y - p1.y) < 0.5) {
      return { kind: 'ERROR', error: '矩形宽度和高度必须大于 0.5 mm。' };
    }
    return { kind: 'DRAW_RECT', p1, p2 };
  }

  // Exact CIRCLE command: C cx,cy r | R25 | D50
  if ((head === 'C' || head === 'CIRCLE') && rest.length >= 2) {
    const center = parseCoordinateToken(rest[0], lastPoint, env);
    if (!center) return { kind: 'ERROR', error: `无法解析圆心坐标 "${rest[0]}"，格式如 0,0` };
    const sizeTok = rest[1].trim();
    let radius: number | null = null;
    if (/^[dD]/.test(sizeTok)) {
      const d = evalScalarToken(sizeTok.slice(1), env);
      if (d !== null) radius = d / 2;
    } else if (/^[rR]/.test(sizeTok)) {
      radius = evalScalarToken(sizeTok.slice(1), env);
    } else {
      radius = evalScalarToken(sizeTok, env);
    }
    if (radius === null || radius < 0.5) {
      return { kind: 'ERROR', error: `无法解析圆尺寸 "${rest[1]}"，格式如 25、R25 或 D50` };
    }
    return { kind: 'DRAW_CIRCLE', center, radius };
  }

  // Exact ARC command: A cx,cy r startDeg endDeg
  if ((head === 'A' || head === 'ARC') && rest.length >= 4) {
    const center = parseCoordinateToken(rest[0], lastPoint, env);
    const radius = evalScalarToken(rest[1], env);
    const startDeg = evalScalarToken(rest[2], env);
    const endDeg = evalScalarToken(rest[3], env);
    if (!center || radius === null || radius < 0.5 || startDeg === null || endDeg === null) {
      return { kind: 'ERROR', error: '圆弧用法：A 圆心x,y 半径 起始角 终止角（例：A 0,0 40 0 90）' };
    }
    return { kind: 'DRAW_ARC', center, radius, startDeg, endDeg };
  }

  // Tool mode switch (no args)
  if (rest.length === 0 && TOOL_ALIAS_MAP[head]) {
    const m = TOOL_ALIAS_MAP[head];
    return { kind: 'SET_TOOL', tool: m.tool, label: m.label };
  }

  return {
    kind: 'ERROR',
    error: `未识别命令 "${trimmed}"。可输入 L 0,0 100,0、R 0,0 120,60、C 0,0 D30、VAR W=120、TR、EX、O 10 或 FIT。`,
  };
}

/**
 * Filter matching command suggestions for autocomplete dropdown.
 */
export function getCommandSuggestions(input: string, limit = 6): CommandSuggestion[] {
  const q = input.trim().toUpperCase();
  if (!q) return COMMAND_CATALOG.slice(0, limit);
  const firstWord = q.split(/\s+/)[0];
  const scored: Array<{ item: CommandSuggestion; score: number }> = [];
  for (const item of COMMAND_CATALOG) {
    if (item.command === firstWord || item.aliases.includes(firstWord)) {
      scored.push({ item, score: 100 });
    } else if (
      item.command.startsWith(firstWord) ||
      item.aliases.some((a) => a.startsWith(firstWord))
    ) {
      scored.push({ item, score: 60 });
    } else if (item.description.includes(input.trim())) {
      scored.push({ item, score: 30 });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.item);
}
