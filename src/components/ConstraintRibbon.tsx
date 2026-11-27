import React from 'react';
import { canApplyConstraint, CONSTRAINT_SHORTCUTS } from '../cad/shortcuts';
import {
  CadDocument,
  CONSTRAINT_META,
  ConstraintType,
  EntityId,
  PointId,
  ToolMode,
} from '../cad/types';

interface ConstraintRibbonProps {
  doc: CadDocument;
  tool: ToolMode;
  selectedEntities: EntityId[];
  selectedPoints: PointId[];
  chamferSize: number;
  filletRadius: number;
  onChangeChamferSize: (val: number) => void;
  onChangeFilletRadius: (val: number) => void;
  onApplyConstraint: (type: ConstraintType) => void;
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
  'COINCIDENT',
  'FIXED',
];

const DIMENSIONAL_ACTIONS: ConstraintType[] = ['DISTANCE', 'RADIUS', 'DIAMETER', 'ANGLE'];

export const ConstraintRibbon: React.FC<ConstraintRibbonProps> = ({
  doc,
  tool,
  selectedEntities,
  selectedPoints,
  chamferSize,
  filletRadius,
  onChangeChamferSize,
  onChangeFilletRadius,
  onApplyConstraint,
  onClearSelection,
}) => {
  const hasSelection = selectedEntities.length > 0 || selectedPoints.length > 0;

  return (
    <div
      className="h-10 bg-slate-50 border-b border-slate-200 px-3 flex items-center justify-between gap-3 shrink-0 overflow-x-auto select-none"
      role="toolbar"
      aria-label="几何与尺寸约束工具栏"
    >
      <div className="flex items-center gap-1">
        {/* Contextual Chamfer / Fillet parameter input when those tools are active */}
        {tool === 'CHAMFER' && (
          <div className="flex items-center gap-2 pr-3 mr-2 border-r border-slate-200">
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
          <div className="flex items-center gap-2 pr-3 mr-2 border-r border-slate-200">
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
          <div className="flex items-center gap-1.5 pr-2.5 mr-1.5 border-r border-slate-200">
            <span className="text-xs font-semibold text-blue-700 whitespace-nowrap">
              旋转模式
            </span>
            <span className="text-[11px] text-slate-500 whitespace-nowrap">
              拖拽画布或底部输入角度
            </span>
          </div>
        )}

        {/* Geometric constraints */}
        <span className="text-[11px] font-medium text-slate-400 mr-1 whitespace-nowrap">
          几何约束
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
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                enabled
                  ? 'bg-white text-slate-800 border border-slate-200 hover:border-blue-500 hover:text-blue-700 cursor-pointer'
                  : 'text-slate-400 border border-transparent cursor-not-allowed'
              }`}
            >
              <span className="font-mono text-[11px] font-semibold opacity-80">{meta.symbol}</span>
              <span>{meta.label}</span>
              {shortcut && (
                <kbd className="font-mono text-[10px] opacity-55 ml-0.5">{shortcut}</kbd>
              )}
            </button>
          );
        })}

        <div className="w-px h-4 bg-slate-200 mx-1.5 shrink-0" />

        {/* Dimensional constraints */}
        <span className="text-[11px] font-medium text-slate-400 mr-1 whitespace-nowrap">
          尺寸驱动
        </span>
        {DIMENSIONAL_ACTIONS.map((type) => {
          const meta = CONSTRAINT_META[type];
          const enabled = canApplyConstraint(type, doc, selectedEntities, selectedPoints);
          return (
            <button
              key={type}
              type="button"
              disabled={!enabled}
              onClick={() => onApplyConstraint(type)}
              title={`${meta.label} (${meta.symbol})：${meta.description}`}
              aria-label={`标注${meta.label}`}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                enabled
                  ? 'bg-white text-slate-800 border border-slate-200 hover:border-amber-500 hover:text-amber-700 cursor-pointer'
                  : 'text-slate-400 border border-transparent cursor-not-allowed'
              }`}
            >
              <span className="font-mono text-[11px] font-semibold opacity-80">{meta.symbol}</span>
              <span>{meta.label}</span>
            </button>
          );
        })}
      </div>

      {/* Right selection readout */}
      <div className="flex items-center gap-2 shrink-0 text-xs text-slate-500">
        {hasSelection ? (
          <>
            <span className="font-mono tabular-nums text-slate-700 whitespace-nowrap" data-testid="selection-summary">
              已选: {[...selectedEntities, ...selectedPoints].join(', ')}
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
            按住 Shift 多选图元施加约束
          </span>
        )}
      </div>
    </div>
  );
};
