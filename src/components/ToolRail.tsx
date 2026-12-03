import React, { useEffect, useRef, useState } from 'react';
import {
  MousePointer2,
  Hand,
  Minus,
  Square,
  Circle,
  Spline,
  Scissors,
  ArrowUpRight,
  Copy,
  Slash,
  CornerUpRight,
  Combine,
  RotateCw,
  FlipHorizontal2,
  LayoutGrid,
  Ruler,
  Undo2,
  Redo2,
  Trash2,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronsLeft,
} from 'lucide-react';
import { TOOL_SHORTCUTS } from '../cad/shortcuts';
import {
  loadStoredToolRailMode,
  resolveSlotDisplayTool,
  saveStoredToolRailMode,
  toggleToolRailMode,
  TOOL_FLYOUT_SLOTS,
  TOOL_PALETTE_SECTIONS,
  ToolFlyoutSlot,
  ToolRailMode,
  updateLastUsedSlotMap,
} from '../cad/toolRailLayout';
import { ToolMode } from '../cad/types';

interface ToolRailProps {
  tool: ToolMode;
  onSelectTool: (tool: ToolMode) => void;
  canUndo: boolean;
  canRedo: boolean;
  hasSelection: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onDeleteSelected: () => void;
}

interface ToolItemMeta {
  id: ToolMode;
  label: string;
  shortLabel: string;
  compactLabel: string;
  shortcut: string;
  icon: React.ComponentType<{ className?: string }>;
}

const TOOL_META: Record<ToolMode, ToolItemMeta> = {
  SELECT: { id: 'SELECT', label: '选择 / 拖拽', shortLabel: '选择', compactLabel: '选择', shortcut: TOOL_SHORTCUTS.SELECT, icon: MousePointer2 },
  PAN: { id: 'PAN', label: '平移视图', shortLabel: '平移', compactLabel: '平移', shortcut: TOOL_SHORTCUTS.PAN, icon: Hand },
  LINE: { id: 'LINE', label: '直线', shortLabel: '直线', compactLabel: '直线', shortcut: TOOL_SHORTCUTS.LINE, icon: Minus },
  RECTANGLE: { id: 'RECTANGLE', label: '矩形', shortLabel: '矩形', compactLabel: '矩形', shortcut: TOOL_SHORTCUTS.RECTANGLE, icon: Square },
  CIRCLE: { id: 'CIRCLE', label: '圆', shortLabel: '圆', compactLabel: '圆', shortcut: TOOL_SHORTCUTS.CIRCLE, icon: Circle },
  ARC: { id: 'ARC', label: '圆弧', shortLabel: '圆弧', compactLabel: '圆弧', shortcut: TOOL_SHORTCUTS.ARC, icon: Spline },
  TRIM: { id: 'TRIM', label: '修剪', shortLabel: '修剪', compactLabel: '修剪', shortcut: TOOL_SHORTCUTS.TRIM, icon: Scissors },
  EXTEND: { id: 'EXTEND', label: '延伸', shortLabel: '延伸', compactLabel: '延伸', shortcut: TOOL_SHORTCUTS.EXTEND, icon: ArrowUpRight },
  OFFSET: { id: 'OFFSET', label: '等距偏移', shortLabel: '偏移', compactLabel: '偏移', shortcut: TOOL_SHORTCUTS.OFFSET, icon: Copy },
  ROTATE: { id: 'ROTATE', label: '旋转图元', shortLabel: '旋转', compactLabel: '旋转', shortcut: TOOL_SHORTCUTS.ROTATE, icon: RotateCw },
  MIRROR: { id: 'MIRROR', label: '镜像图元', shortLabel: '镜像', compactLabel: '镜像', shortcut: TOOL_SHORTCUTS.MIRROR, icon: FlipHorizontal2 },
  ARRAY: { id: 'ARRAY', label: '矩阵阵列', shortLabel: '阵列', compactLabel: '阵列', shortcut: TOOL_SHORTCUTS.ARRAY, icon: LayoutGrid },
  CHAMFER: { id: 'CHAMFER', label: '倒角', shortLabel: '倒角', compactLabel: '倒角', shortcut: TOOL_SHORTCUTS.CHAMFER, icon: Slash },
  FILLET: { id: 'FILLET', label: '倒圆角', shortLabel: '倒圆角', compactLabel: '圆角', shortcut: TOOL_SHORTCUTS.FILLET, icon: CornerUpRight },
  BOOLEAN: { id: 'BOOLEAN', label: '布尔运算 (并/交/差)', shortLabel: '布尔', compactLabel: '布尔', shortcut: TOOL_SHORTCUTS.BOOLEAN, icon: Combine },
  DIMENSION: { id: 'DIMENSION', label: '智能尺寸', shortLabel: '尺寸', compactLabel: '尺寸', shortcut: TOOL_SHORTCUTS.DIMENSION, icon: Ruler },
};

export const ToolRail: React.FC<ToolRailProps> = ({
  tool,
  onSelectTool,
  canUndo,
  canRedo,
  hasSelection,
  onUndo,
  onRedo,
  onDeleteSelected,
}) => {
  const [mode, setMode] = useState<ToolRailMode>(() => loadStoredToolRailMode());
  const [lastUsedBySlot, setLastUsedBySlot] = useState<Partial<Record<string, ToolMode>>>({});
  const [openFlyoutSlotId, setOpenFlyoutSlotId] = useState<string | null>(null);
  const [hasInteracted, setHasInteracted] = useState(false);

  const railRef = useRef<HTMLElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const isExpanded = mode === 'PALETTE';

  // Sync last-used tool whenever active tool changes (via shortcut, command bar, or click)
  useEffect(() => {
    setLastUsedBySlot((prev) => updateLastUsedSlotMap(prev, tool));
  }, [tool]);

  // Close flyout on Escape or outside pointer click
  useEffect(() => {
    if (!openFlyoutSlotId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenFlyoutSlotId(null);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (railRef.current && !railRef.current.contains(e.target as Node)) {
        setOpenFlyoutSlotId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [openFlyoutSlotId]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleFlyoutClose = () => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setOpenFlyoutSlotId(null);
    }, 150);
  };

  const handleToggleMode = () => {
    const next = toggleToolRailMode(mode);
    setHasInteracted(true);
    setMode(next);
    setOpenFlyoutSlotId(null);
    saveStoredToolRailMode(next);
  };

  const handlePickFlyoutTool = (picked: ToolMode) => {
    clearCloseTimer();
    onSelectTool(picked);
    setOpenFlyoutSlotId(null);
  };

  const renderFlyoutGroup = (group: ToolFlyoutSlot['group']) =>
    TOOL_FLYOUT_SLOTS.filter((slot) => slot.group === group).map((slot) => {
      const displayToolId = resolveSlotDisplayTool(slot, tool, lastUsedBySlot);
      const item = TOOL_META[displayToolId];
      const Icon = item.icon;
      const isFlyout = slot.tools.length > 1;
      const active = slot.tools.includes(tool);
      const isOpen = openFlyoutSlotId === slot.id;

      return (
        <div
          key={slot.id}
          className="relative"
          onMouseEnter={() => {
            if (isFlyout) {
              clearCloseTimer();
              setOpenFlyoutSlotId(slot.id);
            }
          }}
          onMouseLeave={() => {
            if (isFlyout) {
              scheduleFlyoutClose();
            }
          }}
        >
          <button
            type="button"
            onClick={() => {
              if (isFlyout && active) {
                clearCloseTimer();
                setOpenFlyoutSlotId((prev) => (prev === slot.id ? null : slot.id));
              } else {
                onSelectTool(displayToolId);
              }
            }}
            aria-label={`${item.label} (${item.shortcut})`}
            aria-pressed={active}
            aria-haspopup={isFlyout ? 'menu' : undefined}
            aria-expanded={isFlyout ? isOpen : undefined}
            title={
              isFlyout
                ? `${item.label} [快捷键 ${item.shortcut}] · 悬停或再次点击展开「${slot.label}」`
                : `${item.label} [快捷键 ${item.shortcut}]`
            }
            data-testid={`tool-${displayToolId.toLowerCase()}`}
            data-slot-id={slot.id}
            className={`relative w-[54px] h-[36px] rounded-md flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
              active
                ? 'bg-blue-600 text-white shadow-2xs'
                : isOpen
                  ? 'bg-slate-100 text-slate-900'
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
            <Icon className="w-3.5 h-3.5 mt-0.5" />
            <span className="text-[10px] leading-none font-medium whitespace-nowrap">
              {item.compactLabel}
            </span>
            {/* Subtle corner flyout chevron indicator */}
            {isFlyout && (
              <span
                aria-hidden="true"
                className={`absolute bottom-1 right-1 w-0 h-0 border-l-[5px] border-l-transparent border-b-[5px] ${
                  active ? 'border-b-blue-200' : 'border-b-slate-400'
                }`}
              />
            )}
          </button>

          {/* Floating Horizontal Flyout Popover */}
          {isFlyout && isOpen && (
            <div
              role="menu"
              aria-label={slot.label}
              data-testid={`tool-flyout-${slot.id}`}
              onMouseEnter={clearCloseTimer}
              onMouseLeave={scheduleFlyoutClose}
              className="toolrail-flyout-enter absolute left-full top-0 ml-1.5 z-30 bg-white border border-slate-200 rounded-lg shadow-lg p-1 flex items-center gap-1 whitespace-nowrap"
            >
              {slot.tools.map((memberId) => {
                const member = TOOL_META[memberId];
                const MemberIcon = member.icon;
                const memberActive = tool === memberId;
                return (
                  <button
                    key={memberId}
                    type="button"
                    role="menuitem"
                    onClick={() => handlePickFlyoutTool(memberId)}
                    data-testid={`tool-flyout-item-${memberId.toLowerCase()}`}
                    title={`${member.label} [快捷键 ${member.shortcut}]`}
                    className={`min-w-[54px] h-[44px] px-2 rounded-md flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                      memberActive
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <MemberIcon className="w-4 h-4" />
                    <span className="inline-flex items-center gap-1 text-[10.5px] font-medium leading-none">
                      <span>{member.compactLabel}</span>
                      <span
                        className={`font-mono text-[9px] font-semibold ${
                          memberActive ? 'text-blue-200' : 'text-slate-400'
                        }`}
                      >
                        {member.shortcut}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      );
    });

  return (
    <aside
      ref={railRef}
      data-testid="tool-rail"
      data-rail-mode={mode}
      aria-label="绘图与修改工具箱"
      className={`relative bg-white border-r border-slate-200 flex flex-col justify-between shrink-0 select-none z-20 transition-[width] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
        isExpanded ? 'w-[144px] overflow-hidden' : 'w-[66px] overflow-visible'
      }`}
    >
      {/* Top Header Row + Main Tools Region */}
      <div className="flex flex-col min-h-0 flex-1 w-full">
        <div
          className={`h-8 border-b border-slate-100 flex items-center shrink-0 transition-[padding] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
            isExpanded ? 'px-2.5 justify-between' : 'px-0 justify-center'
          }`}
        >
          {isExpanded && (
            <span className="text-[11px] font-semibold text-slate-600 tracking-wide whitespace-nowrap">
              工具箱
            </span>
          )}
          <button
            type="button"
            onClick={handleToggleMode}
            data-testid="toolrail-mode-toggle"
            aria-expanded={isExpanded}
            aria-controls="toolrail-tools-region"
            aria-label={isExpanded ? '收缩为单列弹出模式' : '展开为双列工具箱'}
            title={isExpanded ? '收缩为单列弹出模式（方案 A）' : '展开为双列工具箱（方案 B）'}
            className="p-1.5 rounded text-slate-400 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            {isExpanded ? (
              <PanelLeftClose className="w-3.5 h-3.5" />
            ) : (
              <PanelLeftOpen className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {/* Tools Region: switches cleanly between Plan B (2-col palette) and Plan A (1-col flyout rail) */}
        <div
          id="toolrail-tools-region"
          key={mode}
          className={`flex-1 min-h-0 w-full ${hasInteracted ? 'toolrail-panel-enter' : ''} ${
            isExpanded ? 'overflow-y-auto overflow-x-hidden no-scrollbar' : 'overflow-visible'
          }`}
        >
          {isExpanded ? (
            <div className="min-w-[144px] px-2 py-2 space-y-2.5">
              {TOOL_PALETTE_SECTIONS.map((section, sectionIdx) => (
                <div
                  key={section.id}
                  className={sectionIdx > 0 ? 'pt-2 border-t border-slate-100' : ''}
                >
                  <div className="px-0.5 mb-1.5 flex items-center justify-between">
                    <span className="text-[10px] font-medium text-slate-400 tracking-wide whitespace-nowrap">
                      {section.label}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {section.tools.map((toolId) => {
                      const item = TOOL_META[toolId];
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
                          className={`h-[34px] px-1.5 rounded-md border flex items-center justify-between gap-1 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                            active
                              ? 'bg-blue-600 border-blue-600 text-white shadow-2xs'
                              : 'bg-white border-slate-200/80 text-slate-700 hover:bg-slate-50 hover:border-slate-300 hover:text-slate-900'
                          }`}
                        >
                          <span className="flex items-center gap-1 min-w-0">
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span className="text-[11px] font-medium leading-none whitespace-nowrap">
                              {item.compactLabel}
                            </span>
                          </span>
                          <span
                            aria-hidden="true"
                            className={`text-[9px] font-mono font-semibold leading-none shrink-0 ${
                              active ? 'text-blue-200' : 'text-slate-400'
                            }`}
                          >
                            {item.shortcut}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1 py-1.5">
              {renderFlyoutGroup('nav')}
              <div className="w-8 h-px bg-slate-200 my-0.5 shrink-0" />
              {renderFlyoutGroup('draw')}
              <div className="w-8 h-px bg-slate-200 my-0.5 shrink-0" />
              {renderFlyoutGroup('modify')}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Footer: Edit Controls + Dedicated Expand/Collapse Switch */}
      <div className="w-full border-t border-slate-200 bg-slate-50/40 shrink-0">
        {isExpanded ? (
          <div className="px-2 py-2 grid grid-cols-3 gap-1">
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              aria-label="撤销 (Ctrl+Z)"
              title="撤销 [Ctrl+Z]"
              className={`h-8 rounded-md border flex items-center justify-center transition-colors ${
                canUndo
                  ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer'
                  : 'bg-slate-50/60 border-transparent text-slate-300 cursor-not-allowed'
              }`}
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onRedo}
              disabled={!canRedo}
              aria-label="重做 (Ctrl+Y)"
              title="重做 [Ctrl+Y]"
              className={`h-8 rounded-md border flex items-center justify-center transition-colors ${
                canRedo
                  ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer'
                  : 'bg-slate-50/60 border-transparent text-slate-300 cursor-not-allowed'
              }`}
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onDeleteSelected}
              disabled={!hasSelection}
              aria-label="删除所选图元 (Delete)"
              title="删除所选 [Delete]"
              className={`h-8 rounded-md border flex items-center justify-center transition-colors ${
                hasSelection
                  ? 'bg-white border-slate-200 text-slate-600 hover:bg-red-50 hover:border-red-200 hover:text-red-600 cursor-pointer'
                  : 'bg-slate-50/60 border-transparent text-slate-300 cursor-not-allowed'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <div className="px-1.5 py-1.5 flex flex-col gap-1">
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={onUndo}
                disabled={!canUndo}
                aria-label="撤销 (Ctrl+Z)"
                title="撤销 [Ctrl+Z]"
                className={`h-7 rounded border flex items-center justify-center transition-colors ${
                  canUndo
                    ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer'
                    : 'bg-transparent border-transparent text-slate-300 cursor-not-allowed'
                }`}
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onRedo}
                disabled={!canRedo}
                aria-label="重做 (Ctrl+Y)"
                title="重做 [Ctrl+Y]"
                className={`h-7 rounded border flex items-center justify-center transition-colors ${
                  canRedo
                    ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer'
                    : 'bg-transparent border-transparent text-slate-300 cursor-not-allowed'
                }`}
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>
            <button
              type="button"
              onClick={onDeleteSelected}
              disabled={!hasSelection}
              aria-label="删除所选图元 (Delete)"
              title="删除所选 [Delete]"
              className={`w-full h-7 rounded border flex items-center justify-center transition-colors ${
                hasSelection
                  ? 'bg-white border-slate-200 text-slate-600 hover:bg-red-50 hover:border-red-200 hover:text-red-600 cursor-pointer'
                  : 'bg-transparent border-transparent text-slate-300 cursor-not-allowed'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Bottom Expand / Collapse Toggle Bar */}
        <div className="border-t border-slate-200/80">
          <button
            type="button"
            onClick={handleToggleMode}
            data-testid="toolrail-bottom-toggle"
            aria-expanded={isExpanded}
            aria-controls="toolrail-tools-region"
            aria-label={isExpanded ? '收缩工具栏为单列模式' : '展开工具栏为双列模式'}
            title={
              isExpanded
                ? '收缩工具栏为单列模式，节省绘图空间'
                : '展开工具栏为双列模式，显示全部工具'
            }
            className="w-full h-8 px-2 flex items-center justify-center gap-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100/90 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600"
          >
            <ChevronsLeft
              className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
                isExpanded ? 'rotate-0' : 'rotate-180'
              }`}
            />
            <span className="text-[11px] font-medium leading-none whitespace-nowrap">
              {isExpanded ? '收缩栏' : '展开'}
            </span>
          </button>
        </div>
      </div>
    </aside>
  );
};
