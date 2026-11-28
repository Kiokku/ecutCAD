import React, { useEffect } from 'react';
import { BookOpen, Keyboard, MousePointerClick, Sparkles, X } from 'lucide-react';
import { ANGLE_FLIP_SHORTCUT, CONSTRAINT_SHORTCUTS, TOOL_SHORTCUTS } from '../cad/shortcuts';

interface GuideModalProps {
  onClose: () => void;
}

const TOOL_SHORTCUT_LIST = [
  { key: TOOL_SHORTCUTS.SELECT, name: '选择 / 拖拽', desc: '选中图元、端点或拖拽欠约束图形' },
  { key: TOOL_SHORTCUTS.PAN, name: '平移视图', desc: '拖动画布视野（也支持鼠标中键）' },
  { key: TOOL_SHORTCUTS.LINE, name: '直线', desc: '连续绘制直线，右键或 Esc 结束' },
  { key: TOOL_SHORTCUTS.RECTANGLE, name: '矩形', desc: '两点绘制带水平/竖直约束的矩形' },
  { key: TOOL_SHORTCUTS.CIRCLE, name: '圆', desc: '先定圆心、再定半径绘制圆' },
  { key: TOOL_SHORTCUTS.ARC, name: '圆弧', desc: '依次点击圆心、起点与终点' },
  { key: TOOL_SHORTCUTS.ROTATE, name: '旋转图元', desc: '绕基准点拖拽或输入角度旋转整个零件或所选图元' },
  { key: TOOL_SHORTCUTS.CHAMFER, name: '倒角', desc: '依次点击两条相交直线生成斜倒角' },
  { key: TOOL_SHORTCUTS.FILLET, name: '倒圆角', desc: '依次点击两条相交直线生成相切圆弧' },
  { key: TOOL_SHORTCUTS.BOOLEAN, name: '布尔运算', desc: '选择两个封闭轮廓执行并集、交集或差集组合' },
  { key: TOOL_SHORTCUTS.DIMENSION, name: '智能尺寸', desc: '点击直线或圆/弧直接标注驱动尺寸' },
];

const CONSTRAINT_SHORTCUT_LIST = [
  { key: CONSTRAINT_SHORTCUTS.HORIZONTAL!, name: '水平 H', target: '选中 1 条直线' },
  { key: CONSTRAINT_SHORTCUTS.VERTICAL!, name: '竖直 V', target: '选中 1 条直线' },
  { key: CONSTRAINT_SHORTCUTS.PARALLEL!, name: '平行 //', target: 'Shift 选中 2 条直线' },
  { key: CONSTRAINT_SHORTCUTS.PERPENDICULAR!, name: '垂直 ⊥', target: 'Shift 选中 2 条直线' },
  { key: CONSTRAINT_SHORTCUTS.COLLINEAR!, name: '共线 ≡', target: 'Shift 选中 2 条直线' },
  { key: CONSTRAINT_SHORTCUTS.CONCENTRIC!, name: '同心 ◎', target: 'Shift 选中 2 个圆/弧' },
  { key: CONSTRAINT_SHORTCUTS.TANGENT!, name: '相切 T', target: 'Shift 选中直线+圆/弧，或 2 个圆/弧' },
  { key: CONSTRAINT_SHORTCUTS.EQUAL!, name: '相等 =', target: 'Shift 选中 2 条直线或 2 个圆/弧' },
  { key: CONSTRAINT_SHORTCUTS.COINCIDENT!, name: '重合 •', target: 'Shift 选中 2 个端点' },
  { key: CONSTRAINT_SHORTCUTS.FIXED!, name: '固定 ⚓', target: '选中 1 个端点或图元锁定坐标' },
];

const Kbd: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <kbd className="inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 text-[11px] font-mono font-semibold text-slate-800 bg-slate-100 border border-slate-300 rounded shadow-[0_1px_0_rgba(15,23,42,0.08)]">
    {children}
  </kbd>
);

export const GuideModal: React.FC<GuideModalProps> = ({ onClose }) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-6"
      role="dialog"
      aria-modal="true"
      aria-label="新手操作指南"
      data-testid="guide-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-3xl max-h-[85vh] flex flex-col shadow-xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-4 h-4 text-blue-600 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                eCutCAD 操作指南与快捷键速查
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                快速掌握多选约束、参数化改尺寸、快捷键与一键自动约束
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
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 text-xs text-slate-700">
          {/* Section 1: Core Novice Workflows */}
          <section>
            <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-900 mb-2.5">
              <MousePointerClick className="w-4 h-4 text-blue-600" />
              一、核心操作入门（新手必看）
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <div className="p-3 rounded-md bg-slate-50 border border-slate-200/80">
                <div className="font-semibold text-slate-900 mb-1">
                  1. Shift 多选与施加关系约束
                </div>
                <p className="leading-relaxed text-slate-600">
                  先切换至「选择」模式（按 <Kbd>{TOOL_SHORTCUTS.SELECT}</Kbd>），点击第一个图元后，
                  <strong className="text-slate-900">按住 <Kbd>Shift</Kbd> 点击</strong>
                  第二个图元即可同时多选（如两条直线），再点击顶部约束栏或按{' '}
                  <Kbd>{CONSTRAINT_SHORTCUTS.PARALLEL}</Kbd>（平行）、
                  <Kbd>{CONSTRAINT_SHORTCUTS.PERPENDICULAR}</Kbd>（垂直）立即生效。也可在右侧「特征树」中按住 Shift 多选。
                </p>
              </div>

              <div className="p-3 rounded-md bg-slate-50 border border-slate-200/80">
                <div className="font-semibold text-slate-900 mb-1">
                  2. 连续画线与结束绘制
                </div>
                <p className="leading-relaxed text-slate-600">
                  按 <Kbd>{TOOL_SHORTCUTS.LINE}</Kbd> 画直线时默认自动首尾相连；闭合到已有端点会自动结束，如需手动断开连续画线，请点击
                  <strong className="text-slate-900">鼠标右键</strong>或按 <Kbd>Esc</Kbd>。再次按 <Kbd>Esc</Kbd> 可快速切回「选择」模式。
                </p>
              </div>

              <div className="p-3 rounded-md bg-slate-50 border border-slate-200/80">
                <div className="font-semibold text-slate-900 mb-1">
                  3. 尺寸驱动修改与实时拖拽
                </div>
                <p className="leading-relaxed text-slate-600">
                  直接点击画布上的尺寸框（或右侧「约束与尺寸」中的蓝色数值）即可输入新尺寸，关联图元按几何约束自动联动更新。角度标注支持按 <Kbd>{ANGLE_FLIP_SHORTCUT}</Kbd> 反转方向切换补角（180°-θ）、按 <Kbd>Shift</Kbd>+<Kbd>{ANGLE_FLIP_SHORTCUT}</Kbd> 切换反向角（360°-θ）。
                </p>
              </div>

              <div className="p-3 rounded-md bg-slate-50 border border-slate-200/80">
                <div className="font-semibold text-slate-900 mb-1">
                  4. 画布缩放、平移与编辑保存
                </div>
                <p className="leading-relaxed text-slate-600">
                  滚轮以光标为中心缩放；按住<strong className="text-slate-900">鼠标中键</strong>或按{' '}
                  <Kbd>{TOOL_SHORTCUTS.PAN}</Kbd> 拖动画布。支持 <Kbd>Ctrl</Kbd>+<Kbd>S</Kbd> 保存、<Kbd>Ctrl</Kbd>+<Kbd>Z</Kbd> 撤销、<Kbd>Ctrl</Kbd>+<Kbd>Y</Kbd> 重做与 <Kbd>Delete</Kbd> 删除所选图元。
                </p>
              </div>
            </div>
          </section>

          {/* Section 2: Left ToolRail Shortcuts */}
          <section>
            <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-900 mb-2.5">
              <Keyboard className="w-4 h-4 text-blue-600" />
              二、左侧绘图与修改工具快捷键
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {TOOL_SHORTCUT_LIST.map((item) => (
                <div
                  key={item.key}
                  className="flex items-start gap-2.5 p-2 rounded-md border border-slate-200 bg-white"
                >
                  <Kbd>{item.key}</Kbd>
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900">{item.name}</div>
                    <div className="text-[11px] text-slate-500 leading-snug mt-0.5">
                      {item.desc}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Section 3: Geometric Constraint Shortcuts */}
          <section>
            <div className="flex items-baseline justify-between gap-2 mb-2.5">
              <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-900">
                <Keyboard className="w-4 h-4 text-emerald-600" />
                三、顶部几何约束快捷键（独立键位，无冲突）
              </h3>
              <span className="text-[11px] text-slate-500">
                全部 10 项约束快捷键与左侧工具栏完全独立，选中匹配图元后按键即刻生效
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
    </div>
  );
};
