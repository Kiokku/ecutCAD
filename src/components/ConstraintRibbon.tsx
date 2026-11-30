import React from 'react';
import { FlipHorizontal2, FolderOpen, Group, Ungroup } from 'lucide-react';
import {
  canCreateGroupFromSelection,
  findGroupsForSelection,
  getSingleSelectedGroup,
} from '../cad/groups';
import {
  canApplyConstraint,
  CONSTRAINT_SHORTCUTS,
  CONSTRUCTION_TOGGLE_SHORTCUT,
  TOOL_SHORTCUTS,
} from '../cad/shortcuts';
import {
  CadDocument,
  CONSTRAINT_META,
  ConstraintType,
  EntityId,
  GroupId,
  PointId,
  ToolMode,
} from '../cad/types';

interface ConstraintRibbonProps {
  doc: CadDocument;
  tool: ToolMode;
  selectedEntities: EntityId[];
  selectedPoints: PointId[];
  editingGroupId: GroupId | null;
  chamferSize: number;
  filletRadius: number;
  onChangeChamferSize: (val: number) => void;
  onChangeFilletRadius: (val: number) => void;
  onApplyConstraint: (type: ConstraintType) => void;
  onEnterMirrorMode: () => void;
  onToggleConstruction: () => void;
  onCreateGroup: () => void;
  onUngroup: () => void;
  onToggleEditGroup: (groupId: GroupId) => void;
  onClearSelection: () => void;
}

const GEOMETRIC_ACTIONS: ConstraintType[] = [
  'HORIZONTAL',
  'VERTICAL',
  'PARALLEL',
  'PERPENDICULAR',
  'COLLINEAR',
  'CONCENTRIC',
  'TANGENT',
  'EQUAL',
  'SYMMETRIC',
  'COINCIDENT',
  'FIXED',
];

const DIMENSIONAL_ACTIONS: ConstraintType[] = ['DISTANCE', 'RADIUS', 'DIAMETER', 'ANGLE'];

export const ConstraintRibbon: React.FC<ConstraintRibbonProps> = ({
  doc,
  tool,
  selectedEntities,
  selectedPoints,
  editingGroupId,
  chamferSize,
  filletRadius,
  onChangeChamferSize,
  onChangeFilletRadius,
  onApplyConstraint,
  onEnterMirrorMode,
  onToggleConstruction,
  onCreateGroup,
  onUngroup,
  onToggleEditGroup,
  onClearSelection,
}) => {
  const hasSelection = selectedEntities.length > 0 || selectedPoints.length > 0;
  const hasEntitySelection = selectedEntities.length > 0;
  const allSelectedAreConstruction =
    hasEntitySelection && selectedEntities.every((id) => Boolean(doc.entities[id]?.construction));

  const canGroup = canCreateGroupFromSelection(doc, selectedEntities);
  const selectedGroups = findGroupsForSelection(doc, selectedEntities);
  const singleSelectedGroup = getSingleSelectedGroup(doc, selectedEntities);
  const editingGroup = editingGroupId ? doc.groups?.[editingGroupId] ?? null : null;
  const canUngroup = selectedGroups.length > 0 || Boolean(editingGroup);
  const editToggleTargetGroup = editingGroup ?? singleSelectedGroup;

  return (
    <div
      className="h-10 bg-slate-50 border-b border-slate-200 px-2.5 flex items-center justify-between gap-2 shrink-0 overflow-x-auto no-scrollbar select-none"
      role="toolbar"
      aria-label="几何约束、尺寸驱动与快捷操作工具栏"
    >
      <div className="flex items-center gap-0.5">
        {/* Contextual Chamfer / Fillet / Rotate / Mirror indicator when those tools are active */}
        {tool === 'CHAMFER' && (
          <div className="flex items-center gap-2 pr-2 mr-1 border-r border-slate-200">
            <span className="text-xs font-semibold text-blue-700 whitespace-nowrap">
              倒角模式
            </span>
            <label htmlFor="chamfer-size-input" className="text-xs text-slate-600 whitespace-nowrap">
              倒角距离 C
            </label>
            <input
              id="chamfer-size-input"
              type="number"
              min={1}
              max={200}
              step={1}
              value={chamferSize}
              onChange={(e) => onChangeChamferSize(Math.max(0.5, parseFloat(e.target.value) || 5))}
              className="w-16 px-1.5 py-0.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-blue-600"
            />
            <span className="text-[11px] font-mono text-slate-500">mm · 依次点击两条相交直线</span>
          </div>
        )}

        {tool === 'FILLET' && (
          <div className="flex items-center gap-2 pr-2 mr-1 border-r border-slate-200">
            <span className="text-xs font-semibold text-blue-700 whitespace-nowrap">
              倒圆角模式
            </span>
            <label htmlFor="fillet-radius-input" className="text-xs text-slate-600 whitespace-nowrap">
              圆角半径 R
            </label>
            <input
              id="fillet-radius-input"
              type="number"
              min={1}
              max={200}
              step={1}
              value={filletRadius}
              onChange={(e) => onChangeFilletRadius(Math.max(0.5, parseFloat(e.target.value) || 8))}
              className="w-16 px-1.5 py-0.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-blue-600"
            />
            <span className="text-[11px] font-mono text-slate-500">mm · 依次点击两条相交直线</span>
          </div>
        )}

        {tool === 'ROTATE' && (
          <div className="flex items-center gap-1.5 pr-2 mr-1 border-r border-slate-200">
            <span className="text-xs font-semibold text-blue-700 whitespace-nowrap">
              旋转模式
            </span>
            <span className="text-[11px] text-slate-500 whitespace-nowrap">
              拖拽画布或底部输入角度
            </span>
          </div>
        )}

        {tool === 'MIRROR' && (
          <div className="flex items-center gap-1.5 pr-2 mr-1 border-r border-slate-200">
            <span className="text-xs font-semibold text-violet-700 whitespace-nowrap">
              镜像模式
            </span>
          </div>
        )}

        {tool === 'ARRAY' && (
          <div className="flex items-center gap-1.5 pr-2 mr-1 border-r border-slate-200">
            <span className="text-xs font-semibold text-sky-700 whitespace-nowrap">
              阵列模式
            </span>
          </div>
        )}

        {/* Geometric constraints */}
        <span className="text-[11px] font-medium text-slate-400 mr-0.5 whitespace-nowrap">
          约束
        </span>
        {GEOMETRIC_ACTIONS.map((type) => {
          const meta = CONSTRAINT_META[type];
          const shortcut = CONSTRAINT_SHORTCUTS[type];
          const enabled = canApplyConstraint(type, doc, selectedEntities, selectedPoints);
          return (
            <button
              key={type}
              type="button"
              disabled={!enabled}
              onClick={() => onApplyConstraint(type)}
              title={`${meta.label} (${meta.symbol})${shortcut ? ` [${shortcut}]` : ''}：${meta.description}`}
              aria-label={`添加${meta.label}约束`}
              data-testid={`constraint-btn-${type.toLowerCase()}`}
              className={`inline-flex items-center gap-0.5 px-1 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                enabled
                  ? 'bg-white text-slate-800 border border-slate-200 hover:border-blue-500 hover:text-blue-700 cursor-pointer'
                  : 'text-slate-400 border border-transparent cursor-not-allowed'
              }`}
            >
              <span className="font-mono text-[11px] font-semibold opacity-80">{meta.symbol}</span>
              <span>{meta.label}</span>
              {shortcut && (
                <kbd className="font-mono text-[10px] opacity-55">{shortcut}</kbd>
              )}
            </button>
          );
        })}

        <div className="w-px h-4 bg-slate-200 mx-1 shrink-0" />

        {/* Dimensional constraints */}
        <span className="text-[11px] font-medium text-slate-400 mr-0.5 whitespace-nowrap">
          尺寸
        </span>
        {DIMENSIONAL_ACTIONS.map((type) => {
          const meta = CONSTRAINT_META[type];
          const enabled = canApplyConstraint(type, doc, selectedEntities, selectedPoints);
          const shortLabel = type === 'DISTANCE' ? '距离' : meta.label;
          return (
            <button
              key={type}
              type="button"
              disabled={!enabled}
              onClick={() => onApplyConstraint(type)}
              title={`${meta.label} (${meta.symbol})：${meta.description}`}
              aria-label={`标注${meta.label}`}
              className={`inline-flex items-center gap-0.5 px-1 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                enabled
                  ? 'bg-white text-slate-800 border border-slate-200 hover:border-amber-500 hover:text-amber-700 cursor-pointer'
                  : 'text-slate-400 border border-transparent cursor-not-allowed'
              }`}
            >
              <span className="font-mono text-[11px] font-semibold opacity-80">{meta.symbol}</span>
              <span>{shortLabel}</span>
            </button>
          );
        })}

        <div className="w-px h-4 bg-slate-200 mx-1 shrink-0" />

        {/* Quick Actions: Mirror, Construction Line, Group / Ungroup / Edit Group */}
        <span className="text-[11px] font-medium text-slate-400 mr-0.5 whitespace-nowrap">
          快捷
        </span>
        <button
          type="button"
          onClick={onEnterMirrorMode}
          aria-pressed={tool === 'MIRROR'}
          aria-label={`参数化镜像 (${TOOL_SHORTCUTS.MIRROR})`}
          title={`镜像 (Mirror) [${TOOL_SHORTCUTS.MIRROR}]：选择一个或多个图元并指定构造线对称轴，自动生成对称约束`}
          data-testid="quick-action-mirror"
          className={`inline-flex items-center gap-0.5 px-1.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            tool === 'MIRROR'
              ? 'bg-violet-600 text-white border-violet-600'
              : 'bg-white text-slate-800 border-slate-200 hover:border-violet-500 hover:text-violet-700'
          }`}
        >
          <FlipHorizontal2 className="w-3.5 h-3.5 shrink-0" />
          <span>镜像</span>
          <kbd
            className={`font-mono text-[10px] ${
              tool === 'MIRROR' ? 'text-violet-200' : 'opacity-55'
            }`}
          >
            {TOOL_SHORTCUTS.MIRROR}
          </kbd>
        </button>

        <button
          type="button"
          disabled={!hasEntitySelection}
          onClick={onToggleConstruction}
          aria-pressed={allSelectedAreConstruction}
          aria-label={`切换构造线属性 (${CONSTRUCTION_TOGGLE_SHORTCUT})`}
          title={
            hasEntitySelection
              ? `切换构造线/实线 [${CONSTRUCTION_TOGGLE_SHORTCUT}]：将所选图元设为点划线构造轴（可用于镜像对称轴）`
              : `请先选中图元，再按 [${CONSTRUCTION_TOGGLE_SHORTCUT}] 将其切换为构造线`
          }
          data-testid="quick-action-construction"
          className={`inline-flex items-center gap-0.5 px-1.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
            !hasEntitySelection
              ? 'text-slate-400 border-transparent cursor-not-allowed'
              : allSelectedAreConstruction
                ? 'bg-indigo-50 text-indigo-700 border-indigo-300 hover:bg-indigo-100 cursor-pointer'
                : 'bg-white text-slate-800 border-slate-200 hover:border-indigo-500 hover:text-indigo-700 cursor-pointer'
          }`}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 16 12"
            className="w-3.5 h-3 shrink-0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          >
            <line x1="1" y1="6" x2="6" y2="6" />
            <line x1="8.2" y1="6" x2="8.8" y2="6" />
            <line x1="11" y1="6" x2="15" y2="6" />
          </svg>
          <span>构造线</span>
          <kbd className="font-mono text-[10px] opacity-55">{CONSTRUCTION_TOGGLE_SHORTCUT}</kbd>
        </button>

        <button
          type="button"
          disabled={!canGroup}
          onClick={onCreateGroup}
          aria-label="将所选图元成组 (Ctrl+G)"
          title={
            canGroup
              ? '成组 [Ctrl+G]：将选中的多个图元绑定为一个逻辑整体，选择和移动时作为单个单元处理'
              : '请先框选或 Shift 多选至少 2 个图元后再成组 [Ctrl+G]'
          }
          data-testid="quick-action-group"
          className={`inline-flex items-center gap-0.5 px-1.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
            canGroup
              ? 'bg-white text-slate-800 border-slate-200 hover:border-teal-500 hover:text-teal-700 cursor-pointer'
              : 'text-slate-400 border-transparent cursor-not-allowed'
          }`}
        >
          <Group className="w-3.5 h-3.5 shrink-0" />
          <span>成组</span>
        </button>

        <button
          type="button"
          disabled={!canUngroup}
          onClick={onUngroup}
          aria-label="解散所选编组 (Ctrl+Shift+G)"
          title={
            canUngroup
              ? '解组 [Ctrl+Shift+G]：解散所选编组并保留所有图元与约束'
              : '选中编组后可解散编组 [Ctrl+Shift+G]'
          }
          data-testid="quick-action-ungroup"
          className={`inline-flex items-center gap-0.5 px-1.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
            canUngroup
              ? 'bg-white text-slate-800 border-slate-200 hover:border-amber-500 hover:text-amber-700 cursor-pointer'
              : 'text-slate-400 border-transparent cursor-not-allowed'
          }`}
        >
          <Ungroup className="w-3.5 h-3.5 shrink-0" />
          <span>解组</span>
        </button>

        {editToggleTargetGroup && (
          <button
            type="button"
            onClick={() => onToggleEditGroup(editToggleTargetGroup.id)}
            aria-pressed={Boolean(editingGroup)}
            aria-label={editingGroup ? '完成组编辑' : `展开编辑编组 ${editToggleTargetGroup.name}`}
            title={
              editingGroup
                ? '退出组编辑模式 [Esc]，恢复将编组作为整体选择与移动'
                : `展开编辑「${editToggleTargetGroup.name}」（也可在画布双击编组），单独修改组内图元`
            }
            data-testid="quick-action-edit-group"
            className={`inline-flex items-center gap-0.5 px-1.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              editingGroup
                ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700'
                : 'bg-teal-50 text-teal-800 border-teal-300 hover:bg-teal-100'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5 shrink-0" />
            <span>{editingGroup ? '退出组' : '编辑组'}</span>
          </button>
        )}
      </div>

      {/* Right selection readout */}
      <div className="flex items-center gap-1.5 shrink-0 text-xs text-slate-500">
        {editingGroup ? (
          <span
            className="font-mono tabular-nums text-indigo-700 font-medium whitespace-nowrap"
            data-testid="selection-summary"
          >
            编辑:{editingGroup.name}
            {hasSelection ? `·${[...selectedEntities, ...selectedPoints].join(',')}` : ''}
          </span>
        ) : hasSelection ? (
          <>
            <span
              className="font-mono tabular-nums text-slate-700 whitespace-nowrap"
              data-testid="selection-summary"
            >
              {singleSelectedGroup
                ? `${singleSelectedGroup.name}(${singleSelectedGroup.entityIds.length})`
                : `已选:${[...selectedEntities, ...selectedPoints].join(',')}`}
            </span>
            <button
              type="button"
              onClick={onClearSelection}
              className="text-slate-400 hover:text-slate-700 underline underline-offset-2 whitespace-nowrap cursor-pointer"
            >
              清除
            </button>
          </>
        ) : (
          <span className="text-[11px] text-slate-400 whitespace-nowrap">
            框选 / Shift多选
          </span>
        )}
      </div>
    </div>
  );
};
