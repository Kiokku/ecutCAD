import React from 'react';
import {
  MousePointer2,
  Hand,
  Minus,
  Square,
  Circle,
  Spline,
  Scissors,
  CornerUpRight,
  Combine,
  RotateCw,
  FlipHorizontal2,
  LayoutGrid,
  Ruler,
  Undo2,
  Redo2,
  Trash2,
} from 'lucide-react';
import { TOOL_SHORTCUTS } from '../cad/shortcuts';
import { ToolMode } from '../cad/types';

interface ToolRailProps {
  tool: ToolMode;
  onSelectTool: (tool: ToolMode) => void;
  booleanLivePreview: boolean;
  onToggleBooleanLivePreview: () => void;
  canUndo: boolean;
  canRedo: boolean;
  hasSelection: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onDeleteSelected: () => void;
}

interface ToolItem {
  id: ToolMode;
  label: string;
  shortLabel: string;
  shortcut: string;
  icon: React.ComponentType<{ className?: string }>;
  group: 'nav' | 'draw' | 'modify';
}

const TOOLS: ToolItem[] = [
  { id: 'SELECT', label: '选择 / 拖拽', shortLabel: '选择', shortcut: TOOL_SHORTCUTS.SELECT, icon: MousePointer2, group: 'nav' },
  { id: 'PAN', label: '平移视图', shortLabel: '平移', shortcut: TOOL_SHORTCUTS.PAN, icon: Hand, group: 'nav' },
  { id: 'LINE', label: '直线', shortLabel: '直线', shortcut: TOOL_SHORTCUTS.LINE, icon: Minus, group: 'draw' },
  { id: 'RECTANGLE', label: '矩形', shortLabel: '矩形', shortcut: TOOL_SHORTCUTS.RECTANGLE, icon: Square, group: 'draw' },
  { id: 'CIRCLE', label: '圆', shortLabel: '圆', shortcut: TOOL_SHORTCUTS.CIRCLE, icon: Circle, group: 'draw' },
  { id: 'ARC', label: '圆弧', shortLabel: '圆弧', shortcut: TOOL_SHORTCUTS.ARC, icon: Spline, group: 'draw' },
  { id: 'ROTATE', label: '旋转图元', shortLabel: '旋转', shortcut: TOOL_SHORTCUTS.ROTATE, icon: RotateCw, group: 'modify' },
  { id: 'MIRROR', label: '镜像图元', shortLabel: '镜像', shortcut: TOOL_SHORTCUTS.MIRROR, icon: FlipHorizontal2, group: 'modify' },
  { id: 'ARRAY', label: '矩阵阵列', shortLabel: '阵列', shortcut: TOOL_SHORTCUTS.ARRAY, icon: LayoutGrid, group: 'modify' },
  { id: 'CHAMFER', label: '倒角', shortLabel: '倒角', shortcut: TOOL_SHORTCUTS.CHAMFER, icon: Scissors, group: 'modify' },
  { id: 'FILLET', label: '倒圆角', shortLabel: '倒圆角', shortcut: TOOL_SHORTCUTS.FILLET, icon: CornerUpRight, group: 'modify' },
  { id: 'BOOLEAN', label: '布尔运算 (并/交/差)', shortLabel: '布尔', shortcut: TOOL_SHORTCUTS.BOOLEAN, icon: Combine, group: 'modify' },
  { id: 'DIMENSION', label: '智能尺寸', shortLabel: '尺寸', shortcut: TOOL_SHORTCUTS.DIMENSION, icon: Ruler, group: 'modify' },
];

export const ToolRail: React.FC<ToolRailProps> = ({
  tool,
  onSelectTool,
  booleanLivePreview,
  onToggleBooleanLivePreview,
  canUndo,
  canRedo,
  hasSelection,
  onUndo,
  onRedo,
  onDeleteSelected,
}) => {
  const renderToolButton = (item: ToolItem, compact = false) => {
    const Icon = item.icon;
    const active = tool === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onSelectTool(item.id)}
        aria-label={`${item.label} (${item.shortcut})`}
        aria-pressed={active}
        title={`${item.label} [快捷键 ${item.shortcut}]`}
        data-testid={`tool-${item.id.toLowerCase()}`}
        className={`relative ${
          compact ? 'w-[50px] h-[36px]' : 'w-[54px] h-[38px]'
        } rounded-md flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
          active
            ? 'bg-blue-600 text-white'
            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
        }`}
      >
        <span
          aria-hidden="true"
          className={`absolute top-1 right-1.5 text-[9px] font-mono font-semibold leading-none ${
            active ? 'text-blue-200' : 'text-slate-400'
          }`}
        >
          {item.shortcut}
        </span>
        <Icon className="w-4 h-4 mt-0.5" />
        <span className="text-[10px] leading-none font-medium whitespace-nowrap">
          {item.shortLabel}
        </span>
      </button>
    );
  };

  const renderGroup = (group: ToolItem['group']) =>
    TOOLS.filter((t) => t.group === group).map((item) => {
      if (item.id === 'BOOLEAN') {
        const booleanActive = tool === 'BOOLEAN';
        return (
          <div
            key="BOOLEAN-GROUP"
            className={`w-[56px] rounded-lg p-[2px] border flex flex-col items-center gap-[2px] transition-colors ${
              booleanActive
                ? 'bg-blue-50/60 border-blue-200'
                : 'bg-slate-50/70 border-slate-200/80'
            }`}
          >
            {renderToolButton(item, true)}
            <button
              type="button"
              role="switch"
              aria-checked={booleanLivePreview}
              aria-label="交互式实时预览模式"
              data-testid="boolean-live-preview-toggle"
              onClick={onToggleBooleanLivePreview}
              title={
                booleanLivePreview
                  ? '交互式实时预览：已开启（在布尔提交前以半透明虚线框实时预览合并结果）'
                  : '交互式实时预览：已关闭（点击开启半透明虚线框实时预览）'
              }
              className={`w-[50px] h-[22px] rounded flex items-center justify-center gap-1 px-0.5 border text-[9px] font-medium leading-none transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                booleanLivePreview
                  ? 'bg-emerald-50 border-emerald-300/90 text-emerald-700 hover:bg-emerald-100/80'
                  : 'bg-white border-slate-200 text-slate-400 hover:bg-slate-100 hover:text-slate-600'
              }`}
            >
              <span
                aria-hidden="true"
                className={`w-1.5 h-1.5 rounded-full shrink-0 transition-colors ${
                  booleanLivePreview ? 'bg-emerald-500' : 'bg-slate-300'
                }`}
              />
              <span>实时预览</span>
            </button>
          </div>
        );
      }
      return renderToolButton(item);
    });

  return (
    <aside
      className="w-[66px] bg-white border-r border-slate-200 py-2 flex flex-col items-center justify-between shrink-0 select-none z-10"
      aria-label="绘图与修改工具箱"
    >
      <div className="flex flex-col items-center gap-1 overflow-y-auto no-scrollbar">
        {renderGroup('nav')}
        <div className="w-8 h-px bg-slate-200 my-1 shrink-0" />
        {renderGroup('draw')}
        <div className="w-8 h-px bg-slate-200 my-1 shrink-0" />
        {renderGroup('modify')}
      </div>

      <div className="flex flex-col items-center gap-1 pt-2 border-t border-slate-200">
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="撤销 (Ctrl+Z)"
          title="撤销 [Ctrl+Z]"
          className={`w-10 h-8 rounded flex items-center justify-center transition-colors ${
            canUndo
              ? 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer'
              : 'text-slate-300 cursor-not-allowed'
          }`}
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          aria-label="重做 (Ctrl+Y)"
          title="重做 [Ctrl+Y]"
          className={`w-10 h-8 rounded flex items-center justify-center transition-colors ${
            canRedo
              ? 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer'
              : 'text-slate-300 cursor-not-allowed'
          }`}
        >
          <Redo2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onDeleteSelected}
          disabled={!hasSelection}
          aria-label="删除所选图元 (Delete)"
          title="删除所选 [Delete]"
          className={`w-10 h-8 rounded flex items-center justify-center transition-colors ${
            hasSelection
              ? 'text-slate-600 hover:bg-red-50 hover:text-red-600 cursor-pointer'
              : 'text-slate-300 cursor-not-allowed'
          }`}
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </aside>
  );
};
