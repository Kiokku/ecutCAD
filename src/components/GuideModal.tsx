import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Circle,
  Combine,
  Copy,
  CornerUpRight,
  FlipHorizontal2,
  Hand,
  Keyboard,
  LayoutGrid,
  Minus,
  MousePointer2,
  MousePointerClick,
  Redo2,
  RotateCw,
  Ruler,
  Scissors,
  Slash,
  Sparkles,
  Spline,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  ANGLE_FLIP_SHORTCUT,
  CONSTRAINT_SHORTCUTS,
  CONSTRUCTION_TOGGLE_SHORTCUT,
  TOOL_SHORTCUTS,
} from '../cad/shortcuts';
import {
  getAdjacentToolGuideId,
  getToolGuideById,
  LEFT_RAIL_TOOL_GUIDES,
  LeftRailGuideId,
  TOOL_GUIDE_GROUPS,
} from '../cad/toolGuideData';
import { ToolMode } from '../cad/types';

interface GuideModalProps {
  onClose: () => void;
  onSelectTool?: (tool: ToolMode) => void;
}

const TOOL_GUIDE_ICONS: Record<LeftRailGuideId, React.ComponentType<{ className?: string }>> = {
  SELECT: MousePointer2,
  PAN: Hand,
  LINE: Minus,
  RECTANGLE: Square,
  CIRCLE: Circle,
  ARC: Spline,
  TRIM: Scissors,
  EXTEND: ArrowUpRight,
  OFFSET: Copy,
  ROTATE: RotateCw,
  MIRROR: FlipHorizontal2,
  ARRAY: LayoutGrid,
  CHAMFER: Slash,
  FILLET: CornerUpRight,
  BOOLEAN: Combine,
  DIMENSION: Ruler,
  UNDO: Undo2,
  REDO: Redo2,
  DELETE: Trash2,
};

const CONSTRAINT_SHORTCUT_LIST = [
  { key: CONSTRAINT_SHORTCUTS.HORIZONTAL!, name: '水平 H', target: '选中 1 条直线' },
  { key: CONSTRAINT_SHORTCUTS.VERTICAL!, name: '竖直 V', target: '选中 1 条直线' },
  { key: CONSTRAINT_SHORTCUTS.PARALLEL!, name: '平行 //', target: 'Shift 选中 2 条直线' },
  { key: CONSTRAINT_SHORTCUTS.PERPENDICULAR!, name: '垂直 ⊥', target: 'Shift 选中 2 条直线' },
  { key: CONSTRAINT_SHORTCUTS.COLLINEAR!, name: '共线 ≡', target: 'Shift 选中 2 条直线' },
  { key: CONSTRAINT_SHORTCUTS.CONCENTRIC!, name: '同心 ◎', target: 'Shift 选中 2 个圆/弧' },
  { key: CONSTRAINT_SHORTCUTS.TANGENT!, name: '相切 T', target: 'Shift 选中直线+圆/弧，或 2 个圆/弧' },
  { key: CONSTRAINT_SHORTCUTS.EQUAL!, name: '相等 =', target: 'Shift 选中 2 条直线或 2 个圆/弧' },
  { key: CONSTRAINT_SHORTCUTS.SYMMETRIC!, name: '对称 ⇹', target: 'Shift 选中 2 个端点 + 1 条对称轴直线' },
  { key: CONSTRAINT_SHORTCUTS.COINCIDENT!, name: '重合 •', target: 'Shift 选中 2 个端点' },
  { key: CONSTRAINT_SHORTCUTS.FIXED!, name: '固定 ⚓', target: '选中 1 个端点或图元锁定坐标' },
  { key: CONSTRUCTION_TOGGLE_SHORTCUT, name: '构造线切换', target: '将所选直线切换为点划线对称轴' },
];

const Kbd: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <kbd className="inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 text-[11px] font-mono font-semibold text-slate-800 bg-slate-100 border border-slate-300 rounded shadow-[0_1px_0_rgba(15,23,42,0.08)] shrink-0">
    {children}
  </kbd>
);

export const GuideModal: React.FC<GuideModalProps> = ({ onClose, onSelectTool }) => {
  const [activeToolId, setActiveToolId] = useState<LeftRailGuideId | null>(null);

  const activeTool = activeToolId ? getToolGuideById(activeToolId) : undefined;
  const activeToolIndex = activeToolId
    ? LEFT_RAIL_TOOL_GUIDES.findIndex((item) => item.id === activeToolId)
    : -1;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (activeToolId) {
          setActiveToolId(null);
        } else {
          onClose();
        }
        return;
      }
      if (activeToolId && e.key === 'ArrowLeft') {
        e.preventDefault();
        setActiveToolId(getAdjacentToolGuideId(activeToolId, 'prev'));
      } else if (activeToolId && e.key === 'ArrowRight') {
        e.preventDefault();
        setActiveToolId(getAdjacentToolGuideId(activeToolId, 'next'));
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [activeToolId, onClose]);

  const ActiveIcon = activeTool ? TOOL_GUIDE_ICONS[activeTool.id] : null;
  const activeGroupMeta = activeTool
    ? TOOL_GUIDE_GROUPS.find((g) => g.key === activeTool.group)
    : null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-6"
      role="dialog"
      aria-modal="true"
      aria-label="新手操作指南"
      data-testid="guide-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !activeToolId) onClose();
      }}
    >
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-4xl max-h-[86vh] flex flex-col shadow-xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-4 h-4 text-blue-600 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                eCutCAD 操作指南与左侧工具详解
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                点击任意左侧工具卡片可弹出详细步骤、约束联动说明与实用技巧
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭操作指南"
            data-testid="close-guide-modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6 text-xs text-slate-700">
          {/* Section 1: Core Novice Workflows */}
          <section>
            <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-900 mb-2.5">
              <MousePointerClick className="w-4 h-4 text-blue-600" />
              一、核心操作入门（新手必看）
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <div className="p-3 rounded-md bg-slate-50 border border-slate-200/80">
                <div className="font-semibold text-slate-900 mb-1">
                  1. 框选多图元、Shift 加选与施加约束
                </div>
                <p className="leading-relaxed text-slate-600">
                  在「选择」（<Kbd>{TOOL_SHORTCUTS.SELECT}</Kbd>）或「镜像」（<Kbd>{TOOL_SHORTCUTS.MIRROR}</Kbd>）模式下，在画布空白处<strong className="text-slate-900">按住左键拖拽框选</strong>：
                  <span className="text-blue-700 font-medium">从左向右（蓝框）</span>为完全包含框选，
                  <span className="text-emerald-700 font-medium">从右向左（绿虚框）</span>为碰触交叉框选；按住 <Kbd>Shift</Kbd> 可逐个或框选加选，再按{' '}
                  <Kbd>{CONSTRAINT_SHORTCUTS.PARALLEL}</Kbd> / <Kbd>{CONSTRAINT_SHORTCUTS.PERPENDICULAR}</Kbd> 等施加约束。
                </p>
              </div>

              <div className="p-3 rounded-md bg-slate-50 border border-slate-200/80">
                <div className="font-semibold text-slate-900 mb-1">
                  2. 连续画线与工程图层归类
                </div>
                <p className="leading-relaxed text-slate-600">
                  按 <Kbd>{TOOL_SHORTCUTS.LINE}</Kbd> 画直线时默认自动首尾相连，右键或按 <Kbd>Esc</Kbd> 结束。新图元自动归入当前激活图层；可在右侧「图层」面板对轮廓线、中心线、辅助线进行自定义颜色、线型、隐藏与锁定管理。
                </p>
              </div>

              <div className="p-3 rounded-md bg-slate-50 border border-slate-200/80">
                <div className="font-semibold text-slate-900 mb-1">
                  3. 尺寸驱动修改与角度反向切换
                </div>
                <p className="leading-relaxed text-slate-600">
                  直接点击画布上的尺寸框（或右侧「约束」中的蓝色数值）即可输入新尺寸，关联图元按几何约束自动联动更新。角度标注支持按 <Kbd>{ANGLE_FLIP_SHORTCUT}</Kbd> 切换补角（180°-θ）、按 <Kbd>Shift</Kbd>+<Kbd>{ANGLE_FLIP_SHORTCUT}</Kbd> 切换反向角（360°-θ）。
                </p>
              </div>

              <div className="p-3 rounded-md bg-slate-50 border border-slate-200/80">
                <div className="font-semibold text-slate-900 mb-1">
                  4. 图元成组、画布视图与编辑保存
                </div>
                <p className="leading-relaxed text-slate-600">
                  选中多个图元后按 <Kbd>Ctrl</Kbd>+<Kbd>G</Kbd> 绑定为编组单元（<Kbd>Ctrl</Kbd>+<Kbd>Shift</Kbd>+<Kbd>G</Kbd> 解组），双击编组或在特征树点击「编辑」即可展开修改组内图元。滚轮缩放、中键平移，支持 <Kbd>Ctrl</Kbd>+<Kbd>S</Kbd> 保存与 <Kbd>Ctrl</Kbd>+<Kbd>Z</Kbd> 撤销。
                </p>
              </div>
            </div>
          </section>

          {/* Section 2: Interactive Left ToolRail Detailed Directory */}
          <section data-testid="guide-left-rail-section">
            <div className="flex items-baseline justify-between gap-2 mb-3">
              <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-900">
                <Keyboard className="w-4 h-4 text-blue-600" />
                二、左侧操作栏功能详解（共 {LEFT_RAIL_TOOL_GUIDES.length} 项）
              </h3>
              <span className="text-[11px] text-blue-700 font-medium">
                点击任意工具卡片弹出详细操作说明
              </span>
            </div>

            <div className="space-y-4">
              {TOOL_GUIDE_GROUPS.map((group) => {
                const items = LEFT_RAIL_TOOL_GUIDES.filter((item) => item.group === group.key);
                return (
                  <div key={group.key} className="space-y-2">
                    <div className="flex items-baseline gap-2 border-b border-slate-100 pb-1">
                      <span className="text-xs font-semibold text-slate-800">{group.title}</span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="text-[11px] text-slate-500">{group.subtitle}</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {items.map((item) => {
                        const Icon = TOOL_GUIDE_ICONS[item.id];
                        const isSelected = activeToolId === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            data-testid={`guide-tool-card-${item.id.toLowerCase()}`}
                            aria-haspopup="dialog"
                            aria-expanded={isSelected}
                            onClick={() => setActiveToolId(item.id)}
                            className={`group text-left flex flex-col justify-between gap-2 p-2.5 rounded-md border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                              isSelected
                                ? 'border-blue-500 bg-blue-50/50'
                                : 'border-slate-200 bg-white hover:border-blue-400 hover:bg-slate-50/70'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`w-7 h-7 rounded flex items-center justify-center shrink-0 transition-colors ${
                                    item.id === 'DELETE'
                                      ? 'bg-red-50 text-red-600 group-hover:bg-red-100'
                                      : 'bg-slate-100 text-slate-700 group-hover:bg-blue-100 group-hover:text-blue-700'
                                  }`}
                                >
                                  <Icon className="w-3.5 h-3.5" />
                                </span>
                                <span className="font-semibold text-slate-900 truncate">
                                  {item.name}
                                </span>
                              </div>
                              <Kbd>{item.shortcut}</Kbd>
                            </div>
                            <p className="text-[11px] text-slate-500 leading-snug line-clamp-2">
                              {item.summary}
                            </p>
                            <div className="flex items-center justify-end gap-0.5 text-[11px] font-medium text-blue-600 group-hover:text-blue-700">
                              <span>查看详情</span>
                              <ChevronRight className="w-3 h-3 transition-transform group-hover:translate-x-0.5" />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Section 3: Geometric Constraint Shortcuts */}
          <section>
            <div className="flex items-baseline justify-between gap-2 mb-2.5">
              <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-900">
                <Keyboard className="w-4 h-4 text-emerald-600" />
                三、顶部几何约束与快捷属性键位（无冲突）
              </h3>
              <span className="text-[11px] text-slate-500">
                全部约束快捷键与左侧工具栏完全独立，选中匹配图元后按键即刻生效
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {CONSTRAINT_SHORTCUT_LIST.map((item) => (
                <div
                  key={`${item.key}-${item.name}`}
                  className="flex items-start gap-2.5 p-2 rounded-md border border-slate-200 bg-white"
                >
                  <Kbd>{item.key}</Kbd>
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900">{item.name}</div>
                    <div className="text-[11px] text-slate-500 leading-snug mt-0.5">
                      {item.target}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Section 4: Smart Features */}
          <section className="p-3.5 rounded-md bg-blue-50/70 border border-blue-200/80">
            <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-blue-950 mb-1.5">
              <Sparkles className="w-4 h-4 text-blue-600" />
              四、智能约束诊断与高效工作流
            </h3>
            <ul className="space-y-1 text-[11.5px] text-blue-900/90 leading-relaxed list-disc pl-4">
              <li>
                <strong>过约束自动拦截</strong>：若已定义「线1⊥线2」且「线1∥线3」，再施加冗余的「线2⊥线3」或矛盾约束时，系统会通过雅可比秩分析实时拦截并标红冲突链。
              </li>
              <li>
                <strong>DOF 视图开关</strong>：开启画布左上角「DOF 视图」，以绿（0 自由度完全约束）/ 橙（部分约束）/ 红（自由度高）直观诊断模型欠约束位置。
              </li>
              <li>
                <strong>导入图纸一键自动约束</strong>：导入外部 DWG/PDF/DXF/SVG 图纸后，点击右上角「一键自动约束」可自动合并断口、识别平行/垂直/同心/等径并生成最少驱动尺寸。
              </li>
            </ul>
          </section>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between shrink-0">
          <span className="text-[11px] text-slate-500">
            提示：随时按 <Kbd>?</Kbd> 键可快速打开或关闭本指南
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer"
          >
            知道了，开始绘图
          </button>
        </div>
      </div>

      {/* Click-to-Open Tool Detail Popup Dialog */}
      {activeTool && ActiveIcon && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/45 flex items-center justify-center p-6"
          role="dialog"
          aria-modal="true"
          aria-label={`${activeTool.name} 详细说明`}
          data-testid="guide-tool-detail-dialog"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveToolId(null);
          }}
        >
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-xl max-h-[82vh] flex flex-col shadow-2xl overflow-hidden">
            {/* Popup Header */}
            <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`w-10 h-10 rounded-md flex items-center justify-center shrink-0 ${
                    activeTool.id === 'DELETE'
                      ? 'bg-red-50 text-red-600 border border-red-200/80'
                      : 'bg-blue-50 text-blue-700 border border-blue-200/80'
                  }`}
                >
                  <ActiveIcon className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3
                      data-testid="tool-detail-title"
                      className="text-[15px] font-semibold text-slate-900 leading-tight"
                    >
                      {activeTool.name}
                    </h3>
                    <Kbd>{activeTool.shortcut}</Kbd>
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                    <span>左侧操作栏</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeGroupMeta?.title}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      第 {activeToolIndex + 1} / {LEFT_RAIL_TOOL_GUIDES.length} 项
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                data-testid="close-tool-detail"
                aria-label="关闭工具详细说明"
                onClick={() => setActiveToolId(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Popup Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 text-xs text-slate-700">
              {/* 01. Overview */}
              <div>
                <h4 className="text-xs font-semibold text-slate-900 mb-1.5">
                  01. 功能定位与核心原理
                </h4>
                <p className="text-[12.5px] text-slate-600 leading-relaxed">
                  {activeTool.overview}
                </p>
              </div>

              {/* 02. Step-by-Step Instructions */}
              <div className="pt-4 border-t border-slate-100">
                <h4 className="text-xs font-semibold text-slate-900 mb-2">
                  02. 分步操作指南
                </h4>
                <ol className="space-y-2">
                  {activeTool.steps.map((step, index) => (
                    <li key={index} className="flex items-start gap-2.5 leading-relaxed text-slate-700">
                      <span className="w-5 h-5 rounded bg-slate-100 text-slate-700 font-mono tabular-nums text-[11px] font-semibold flex items-center justify-center shrink-0 mt-0.5">
                        {index + 1}
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
              </div>

              {/* 03. Parametric Constraint & Layer Behavior */}
              <div className="pt-4 border-t border-slate-100">
                <h4 className="text-xs font-semibold text-slate-900 mb-2">
                  03. 约束求解与图层联动
                </h4>
                <ul className="space-y-1.5 list-disc pl-4 text-slate-600 leading-relaxed">
                  {activeTool.constraintNotes.map((note, index) => (
                    <li key={index}>{note}</li>
                  ))}
                </ul>
              </div>

              {/* 04. Practical Tips & Shortcuts */}
              <div className="pt-4 border-t border-slate-100 space-y-3">
                <div>
                  <h4 className="text-xs font-semibold text-slate-900 mb-1.5">
                    04. 实用绘图技巧
                  </h4>
                  <ul className="space-y-1 list-disc pl-4 text-slate-600 leading-relaxed">
                    {activeTool.tips.map((tip, index) => (
                      <li key={index}>{tip}</li>
                    ))}
                  </ul>
                </div>

                <div className="pt-2">
                  <div className="text-[11px] font-semibold text-slate-500 mb-1.5">
                    关联快捷键
                  </div>
                  <div className="divide-y divide-slate-100 border-y border-slate-100">
                    {activeTool.relatedShortcuts.map((sc, idx) => (
                      <div
                        key={idx}
                        className="py-1.5 flex items-center justify-between gap-3 text-[11.5px]"
                      >
                        <span className="text-slate-600">{sc.action}</span>
                        <span className="flex items-center gap-1 shrink-0">
                          {sc.keys.map((k, kIdx) => (
                            <React.Fragment key={kIdx}>
                              {kIdx > 0 && <span className="text-slate-400">+</span>}
                              <Kbd>{k}</Kbd>
                            </React.Fragment>
                          ))}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Popup Footer */}
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="tool-detail-prev"
                  onClick={() =>
                    setActiveToolId(getAdjacentToolGuideId(activeTool.id, 'prev'))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  上一项
                </button>
                <button
                  type="button"
                  data-testid="tool-detail-next"
                  onClick={() =>
                    setActiveToolId(getAdjacentToolGuideId(activeTool.id, 'next'))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                >
                  下一项
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveToolId(null)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-md cursor-pointer whitespace-nowrap"
                >
                  返回指南
                </button>
                {activeTool.toolMode && onSelectTool && (
                  <button
                    type="button"
                    data-testid="tool-detail-activate"
                    onClick={() => onSelectTool(activeTool.toolMode!)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span>切换到该工具</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
