import { ToolMode } from './types';

export type ToolRailMode = 'PALETTE' | 'FLYOUT';

export const TOOL_RAIL_MODE_STORAGE_KEY = 'ecutcad_toolrail_mode_v1';

export interface ToolPaletteSection {
  id: 'draw' | 'modify' | 'advanced';
  label: string;
  tools: ToolMode[];
}

export interface ToolFlyoutSlot {
  id: string;
  group: 'nav' | 'draw' | 'modify';
  label: string;
  tools: ToolMode[];
}

/**
 * Plan B (Default): CADcraft-style 2-column toolset palette sections.
 * All 16 tools are immediately reachable in 8 compact rows with zero scrolling.
 */
export const TOOL_PALETTE_SECTIONS: ToolPaletteSection[] = [
  {
    id: 'draw',
    label: '绘图',
    tools: ['SELECT', 'PAN', 'LINE', 'RECTANGLE', 'CIRCLE', 'ARC'],
  },
  {
    id: 'modify',
    label: '修改',
    tools: ['TRIM', 'EXTEND', 'OFFSET', 'FILLET', 'CHAMFER', 'ROTATE', 'MIRROR', 'ARRAY'],
  },
  {
    id: 'advanced',
    label: '高级',
    tools: ['BOOLEAN', 'DIMENSION'],
  },
];

/**
 * Plan A (Collapsed): Single-column 10-slot rail with flyout groups for related tools.
 */
export const TOOL_FLYOUT_SLOTS: ToolFlyoutSlot[] = [
  { id: 'select', group: 'nav', label: '选择', tools: ['SELECT'] },
  { id: 'pan', group: 'nav', label: '平移', tools: ['PAN'] },
  { id: 'line', group: 'draw', label: '直线', tools: ['LINE'] },
  { id: 'rectangle', group: 'draw', label: '矩形', tools: ['RECTANGLE'] },
  { id: 'circle-arc', group: 'draw', label: '圆 / 圆弧', tools: ['CIRCLE', 'ARC'] },
  { id: 'trim-group', group: 'modify', label: '修剪 / 延伸 / 偏移', tools: ['TRIM', 'EXTEND', 'OFFSET'] },
  { id: 'transform-group', group: 'modify', label: '旋转 / 镜像 / 阵列', tools: ['ROTATE', 'MIRROR', 'ARRAY'] },
  { id: 'corner-group', group: 'modify', label: '圆角 / 倒角', tools: ['FILLET', 'CHAMFER'] },
  { id: 'boolean', group: 'modify', label: '布尔运算', tools: ['BOOLEAN'] },
  { id: 'dimension', group: 'modify', label: '智能尺寸', tools: ['DIMENSION'] },
];

export function findFlyoutSlotForTool(tool: ToolMode): ToolFlyoutSlot | null {
  return TOOL_FLYOUT_SLOTS.find((slot) => slot.tools.includes(tool)) ?? null;
}

export function resolveSlotDisplayTool(
  slot: ToolFlyoutSlot,
  activeTool: ToolMode,
  lastUsedBySlot: Partial<Record<string, ToolMode>>
): ToolMode {
  if (slot.tools.includes(activeTool)) return activeTool;
  const remembered = lastUsedBySlot[slot.id];
  if (remembered && slot.tools.includes(remembered)) return remembered;
  return slot.tools[0];
}

export function updateLastUsedSlotMap(
  prev: Partial<Record<string, ToolMode>>,
  activeTool: ToolMode
): Partial<Record<string, ToolMode>> {
  const slot = findFlyoutSlotForTool(activeTool);
  if (!slot || slot.tools.length <= 1) return prev;
  if (prev[slot.id] === activeTool) return prev;
  return { ...prev, [slot.id]: activeTool };
}

export function toggleToolRailMode(mode: ToolRailMode): ToolRailMode {
  return mode === 'PALETTE' ? 'FLYOUT' : 'PALETTE';
}

export function loadStoredToolRailMode(): ToolRailMode {
  if (typeof window === 'undefined') return 'PALETTE';
  try {
    const raw = window.localStorage.getItem(TOOL_RAIL_MODE_STORAGE_KEY);
    if (raw === 'FLYOUT' || raw === 'PALETTE') return raw;
  } catch {
    // Ignore storage access failures in private/restricted contexts
  }
  return 'PALETTE';
}

export function saveStoredToolRailMode(mode: ToolRailMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TOOL_RAIL_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota / security errors
  }
}
