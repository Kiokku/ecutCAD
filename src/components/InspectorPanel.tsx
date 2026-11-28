import React, { useState } from 'react';
import {
  Check,
  Code2,
  Plus,
  Scale,
  ScanSearch,
  Sparkles,
  Trash2,
  Upload,
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  CircleDot,
  RotateCcw,
  X,
} from 'lucide-react';
import { DofDiagnosisReport } from '../cad/dofDiagnosis';
import { dist } from '../cad/math';
import { analyzeAngleConstraintVisual, AngleSwitchAction } from '../cad/operations';
import { ANGLE_FLIP_SHORTCUT } from '../cad/shortcuts';
import { PRESET_BLUEPRINTS, PresetBlueprint } from '../cad/importer';
import {
  AutoConstrainOptions,
  AutoConstrainReport,
  CadConstraint,
  CadDocument,
  CadEntity,
  CONSTRAINT_META,
  ConstraintId,
  EntityId,
  SolveResult,
} from '../cad/types';

export type InspectorTab = 'constraints' | 'entities' | 'auto';

interface InspectorPanelProps {
  doc: CadDocument;
  solveResult: SolveResult;
  activeTab: InspectorTab;
  onChangeTab: (tab: InspectorTab) => void;
  selectedEntities: EntityId[];
  hoveredConstraintId: ConstraintId | null;
  onHoverConstraint: (id: ConstraintId | null) => void;
  onSelectEntity: (id: EntityId, multi: boolean) => void;
  onDeleteConstraint: (id: ConstraintId) => void;
  onDeleteEntity: (id: EntityId) => void;
  onEditDimensionValue: (id: ConstraintId, newValue: number) => void;
  onSwitchAngleMode: (id: ConstraintId, action: AngleSwitchAction) => void;
  autoOptions: AutoConstrainOptions;
  onChangeAutoOptions: (next: AutoConstrainOptions) => void;
  autoReport: AutoConstrainReport | null;
  onRunAutoConstrain: () => void;
  onScaleDocument: (factor: number) => void;
  onImportFile: (file: File) => void;
  onSelectPreset: (preset: PresetBlueprint) => void;
  onOpenSchemaModal: () => void;
  diagnosisReport: DofDiagnosisReport | null;
  focusedDiagnosisIssueId: string | null;
  onRunDiagnosis: () => void;
  onCloseDiagnosis: () => void;
  onHoverDiagnosisIssue: (issueId: string | null) => void;
  onQuickApplyConstraint: (candidate: Omit<CadConstraint, 'id'>) => void;
}

function summarizeEntity(doc: CadDocument, e: CadEntity): string {
  if (e.type === 'LINE') {
    const a = doc.points[e.p1];
    const b = doc.points[e.p2];
    if (!a || !b) return '直线';
    return `L=${dist(a, b).toFixed(1)} mm`;
  }
  if (e.type === 'CIRCLE') {
    return `Ø${(e.radius * 2).toFixed(1)} mm`;
  }
  return `R${e.radius.toFixed(1)} mm`;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  doc,
  solveResult,
  activeTab,
  onChangeTab,
  selectedEntities,
  hoveredConstraintId,
  onHoverConstraint,
  onSelectEntity,
  onDeleteConstraint,
  onDeleteEntity,
  onEditDimensionValue,
  onSwitchAngleMode,
  autoOptions,
  onChangeAutoOptions,
  autoReport,
  onRunAutoConstrain,
  onScaleDocument,
  onImportFile,
  onSelectPreset,
  onOpenSchemaModal,
  diagnosisReport,
  focusedDiagnosisIssueId,
  onRunDiagnosis,
  onCloseDiagnosis,
  onHoverDiagnosisIssue,
  onQuickApplyConstraint,
}) => {
  const [editingDimId, setEditingDimId] = useState<ConstraintId | null>(null);
  const [editingValue, setEditingValue] = useState<string>('');
  const [scaleInput, setScaleInput] = useState<string>('1.00');
  const [targetLenInput, setTargetLenInput] = useState<string>('');

  const allConstraints = Object.values(doc.constraints);
  const dimConstraints = allConstraints.filter((c) => CONSTRAINT_META[c.type].isDimensional);
  const geoConstraints = allConstraints.filter((c) => !CONSTRAINT_META[c.type].isDimensional);
  const allEntities = Object.values(doc.entities);

  const selectedLine =
    selectedEntities.length === 1 && doc.entities[selectedEntities[0]]?.type === 'LINE'
      ? doc.entities[selectedEntities[0]]
      : null;
  const selectedLineLen =
    selectedLine && selectedLine.type === 'LINE'
      ? dist(doc.points[selectedLine.p1], doc.points[selectedLine.p2])
      : null;

  const commitDimensionEdit = (c: CadConstraint) => {
    const parsed = parseFloat(editingValue);
    if (Number.isFinite(parsed) && parsed > 0) {
      onEditDimensionValue(c.id, parsed);
    }
    setEditingDimId(null);
  };

  return (
    <aside
      className="w-[320px] bg-white border-l border-slate-200 flex flex-col shrink-0 h-full overflow-hidden"
      aria-label="属性与约束检查器"
    >
      {/* Top Status & DOF Summary Strip (unboxed, clean typographic hierarchy) */}
      <div className="px-4 py-3 border-b border-slate-200">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold" data-testid="dof-status">
            {solveResult.status === 'FULLY_CONSTRAINED' && (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="text-emerald-700">完全约束（DOF = 0）</span>
              </>
            )}
            {solveResult.status === 'UNDER_CONSTRAINED' && (
              <>
                <CircleDot className="w-4 h-4 text-blue-600 shrink-0" />
                <span className="text-blue-700 tabular-nums">
                  欠约束 · 剩余 {solveResult.dof} 自由度
                </span>
              </>
            )}
            {solveResult.status === 'OVER_CONSTRAINED' && (
              <>
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                <span className="text-red-700">检测到过约束或求解异常</span>
              </>
            )}
          </div>
          <span className="text-[11px] font-mono tabular-nums text-slate-400">
            秩 {solveResult.jacobianRank}/{solveResult.totalParams}
          </span>
        </div>

        <div className="mt-2 flex items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
          <span>图元 {allEntities.length}</span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          <span data-testid="geo-constraint-count">几何约束 {geoConstraints.length}</span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          <span data-testid="dim-constraint-count">尺寸 {dimConstraints.length}</span>
        </div>
      </div>

      {/* Segmented Tab Switcher */}
      <div className="px-3 py-2 border-b border-slate-200 bg-slate-50/70">
        <div className="grid grid-cols-3 gap-1 p-0.5 bg-slate-200/70 rounded-md" role="tablist">
          {(
            [
              ['constraints', '约束与尺寸'],
              ['entities', '特征树'],
              ['auto', '自动约束'],
            ] as [InspectorTab, string][]
          ).map(([tabKey, label]) => (
            <button
              key={tabKey}
              type="button"
              role="tab"
              aria-selected={activeTab === tabKey}
              onClick={() => onChangeTab(tabKey)}
              className={`py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === tabKey
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto">
        {activeTab === 'constraints' && (
          <div className="divide-y divide-slate-100">
            {/* DOF Diagnosis Trigger Bar & Inline Diagnostic Report */}
            <section className="px-4 py-3 bg-slate-50/70">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800">
                    自由度诊断
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono tabular-nums truncate">
                    {solveResult.dof > 0
                      ? `存在 ${solveResult.dof} 个未定义 DOF`
                      : '当前模型 DOF = 0'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onRunDiagnosis}
                  data-testid="dof-diagnose-btn"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer shrink-0 ${
                    diagnosisReport
                      ? 'bg-amber-100 text-amber-900 border border-amber-300 hover:bg-amber-200/70'
                      : solveResult.dof > 0
                        ? 'bg-amber-600 hover:bg-amber-700 text-white shadow-2xs'
                        : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <ScanSearch className="w-3.5 h-3.5" />
                  {diagnosisReport ? '刷新诊断' : '诊断'}
                </button>
              </div>

              {diagnosisReport && (
                <div
                  data-testid="dof-diagnosis-panel"
                  className={`mt-2.5 rounded-md border p-2.5 text-xs ${
                    diagnosisReport.status === 'FULLY_CONSTRAINED'
                      ? 'bg-emerald-50/80 border-emerald-200 text-emerald-950'
                      : diagnosisReport.status === 'UNDER_CONSTRAINED'
                        ? 'bg-amber-50/85 border-amber-200 text-amber-950'
                        : 'bg-slate-100 border-slate-200 text-slate-800'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold">
                      {diagnosisReport.status === 'FULLY_CONSTRAINED' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      )}
                      <span>
                        {diagnosisReport.status === 'FULLY_CONSTRAINED'
                          ? '诊断通过：无欠约束'
                          : diagnosisReport.status === 'UNDER_CONSTRAINED'
                            ? `欠约束根因（${diagnosisReport.issues.length} 项）`
                            : '诊断结果'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={onCloseDiagnosis}
                      aria-label="关闭 DOF 诊断面板"
                      data-testid="close-diagnosis-btn"
                      className="p-0.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <p className="mt-1 text-[11px] leading-relaxed opacity-90">
                    {diagnosisReport.summary}
                  </p>

                  {diagnosisReport.issues.length > 0 && (
                    <ul
                      className="mt-2 space-y-2 max-h-[300px] overflow-y-auto pr-1 pb-1"
                      data-testid="dof-diagnosis-issues"
                    >
                      {diagnosisReport.issues.map((issue) => {
                        const isFocused = focusedDiagnosisIssueId === issue.id;
                        return (
                          <li
                            key={issue.id}
                            onMouseEnter={() => onHoverDiagnosisIssue(issue.id)}
                            onMouseLeave={() => onHoverDiagnosisIssue(null)}
                            className={`rounded border p-2 transition-colors ${
                              isFocused
                                ? 'bg-white border-amber-400 shadow-2xs'
                                : 'bg-white/90 border-amber-200/80 hover:border-amber-300'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              {issue.entityId ? (
                                <button
                                  type="button"
                                  onClick={() => onSelectEntity(issue.entityId!, false)}
                                  className="font-semibold text-slate-900 hover:text-amber-700 cursor-pointer text-left truncate"
                                >
                                  {issue.title}
                                </button>
                              ) : (
                                <span className="font-semibold text-slate-900 truncate">
                                  {issue.title}
                                </span>
                              )}
                              <span
                                className={`font-mono tabular-nums text-[10.5px] font-semibold shrink-0 ${
                                  issue.severity === 'HIGH' ? 'text-red-600' : 'text-amber-700'
                                }`}
                              >
                                +{issue.remainingDof} DOF
                              </span>
                            </div>

                            <ul className="mt-1 space-y-0.5 text-[11px] text-slate-600 leading-snug">
                              {issue.reasons.map((r, idx) => (
                                <li key={idx}>· {r}</li>
                              ))}
                            </ul>

                            {issue.missingHints.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {issue.missingHints.map((hint) =>
                                  hint.quickApply ? (
                                    <button
                                      key={hint.id}
                                      type="button"
                                      data-testid="diagnosis-quick-apply"
                                      onClick={() => onQuickApplyConstraint(hint.quickApply!)}
                                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-900 bg-amber-100/90 hover:bg-amber-200 border border-amber-300/80 rounded transition-colors cursor-pointer"
                                    >
                                      <Plus className="w-3 h-3 shrink-0" />
                                      {hint.label}
                                    </button>
                                  ) : (
                                    <span
                                      key={hint.id}
                                      className="inline-flex items-center px-1.5 py-0.5 text-[10.5px] text-slate-600 bg-slate-100 rounded"
                                    >
                                      {hint.label}
                                    </span>
                                  )
                                )}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {diagnosisReport.status === 'UNDER_CONSTRAINED' && (
                    <div className="mt-2 pt-2 border-t border-amber-200/70 flex items-center justify-between gap-2">
                      <span className="text-[10.5px] text-amber-900/80">
                        悬停条目可在画布单独定位
                      </span>
                      <button
                        type="button"
                        onClick={onRunAutoConstrain}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-800 cursor-pointer whitespace-nowrap"
                      >
                        <Sparkles className="w-3 h-3" />
                        一键自动补全
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Dimensional Constraints Section */}
            <section className="p-4">
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-xs font-semibold text-slate-800">
                  驱动尺寸标注（{dimConstraints.length}）
                </h2>
                <span className="text-[11px] text-slate-400">点击数值即时修改</span>
              </div>

              {dimConstraints.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">
                  暂无尺寸标注。选中图元后点击顶部尺寸工具，或点击「一键自动约束」。
                </p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {dimConstraints.map((c) => {
                    const meta = CONSTRAINT_META[c.type];
                    const isEditing = editingDimId === c.id;
                    const unit = c.type === 'ANGLE' ? '°' : 'mm';
                    const targetLabel =
                      c.entities.length > 0 ? c.entities.join('–') : c.points?.join('–') ?? '';
                    const angleInfo =
                      c.type === 'ANGLE' ? analyzeAngleConstraintVisual(doc, c.id) : null;

                    return (
                      <li
                        key={c.id}
                        onMouseEnter={() => onHoverConstraint(c.id)}
                        onMouseLeave={() => onHoverConstraint(null)}
                        className={`py-2 flex flex-col gap-1.5 text-xs transition-colors ${
                          hoveredConstraintId === c.id ? 'bg-blue-50/60 -mx-2 px-2 rounded' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-5 text-center font-mono font-semibold shrink-0 ${
                                angleInfo?.visualMismatch
                                  ? 'text-amber-600'
                                  : angleInfo?.mode === 'REFLEX'
                                    ? 'text-indigo-600'
                                    : 'text-amber-700'
                              }`}
                            >
                              {meta.symbol}
                            </span>
                            <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                              <span className="text-slate-800 font-medium truncate">
                                {meta.label}{' '}
                                <span className="font-mono text-slate-400 font-normal">
                                  {targetLabel}
                                </span>
                              </span>
                              {angleInfo && angleInfo.mode === 'SUPPLEMENTARY' && (
                                <span className="px-1 py-0.5 text-[10px] font-medium bg-amber-100 text-amber-800 rounded">
                                  补角
                                </span>
                              )}
                              {angleInfo && angleInfo.mode === 'REFLEX' && (
                                <span className="px-1 py-0.5 text-[10px] font-medium bg-indigo-100 text-indigo-800 rounded">
                                  反向角
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {isEditing ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  commitDimensionEdit(c);
                                }}
                                className="flex items-center gap-1"
                              >
                                <input
                                  type="number"
                                  step="0.5"
                                  autoFocus
                                  aria-label={`编辑尺寸 ${c.id}`}
                                  value={editingValue}
                                  onChange={(e) => setEditingValue(e.target.value)}
                                  onBlur={() => commitDimensionEdit(c)}
                                  className="w-16 px-1.5 py-0.5 text-xs font-mono tabular-nums border border-blue-500 rounded bg-white text-slate-900 focus:outline-none"
                                />
                                <button
                                  type="submit"
                                  aria-label="确认修改尺寸"
                                  className="p-0.5 text-emerald-600 hover:text-emerald-700 cursor-pointer"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                              </form>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDimId(c.id);
                                  setEditingValue((c.value ?? 0).toFixed(1));
                                }}
                                aria-label={`修改 ${meta.label} ${targetLabel} 尺寸`}
                                className="px-1.5 py-0.5 font-mono tabular-nums font-medium text-slate-900 hover:bg-amber-50 hover:text-amber-800 rounded transition-colors cursor-pointer"
                              >
                                {(c.value ?? 0).toFixed(1)} {unit}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => onDeleteConstraint(c.id)}
                              aria-label={`删除尺寸约束 ${c.id}`}
                              className="p-1 text-slate-400 hover:text-red-600 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {angleInfo && (
                          <div className="pl-7 flex flex-col gap-1.5">
                            {angleInfo.visualMismatch && (
                              <div
                                data-testid={`inspector-angle-mismatch-${c.id}`}
                                className="flex items-center justify-between gap-1.5 px-2 py-1 rounded bg-amber-50 border border-amber-200/90 text-[11px] text-amber-900"
                              >
                                <span className="truncate">
                                  实体夹角约 {angleInfo.naturalInteriorDeg.toFixed(1)}°
                                </span>
                                <button
                                  type="button"
                                  data-testid={`inspector-angle-fix-${c.id}`}
                                  onClick={() => onSwitchAngleMode(c.id, 'INTERIOR')}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white font-semibold shrink-0 transition-colors cursor-pointer"
                                >
                                  <ArrowLeftRight className="w-3 h-3" />
                                  一键反转 ({ANGLE_FLIP_SHORTCUT})
                                </button>
                              </div>
                            )}

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                data-testid={`inspector-angle-supp-${c.id}`}
                                onClick={() => onSwitchAngleMode(c.id, 'SUPPLEMENTARY')}
                                title={`切换补角/内角（快捷键 ${ANGLE_FLIP_SHORTCUT}）`}
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] rounded border transition-colors cursor-pointer ${
                                  angleInfo.mode === 'SUPPLEMENTARY'
                                    ? 'bg-amber-50 border-amber-300 text-amber-800 font-medium'
                                    : 'bg-white border-slate-200 text-slate-600 hover:border-blue-300 hover:text-blue-700'
                                }`}
                              >
                                <ArrowLeftRight className="w-3 h-3" />
                                {angleInfo.mode === 'SUPPLEMENTARY'
                                  ? `切回内角 ${angleInfo.naturalInteriorDeg.toFixed(1)}°`
                                  : `补角 ${angleInfo.supplementaryDeg.toFixed(1)}°`}
                              </button>

                              <button
                                type="button"
                                data-testid={`inspector-angle-reflex-${c.id}`}
                                onClick={() => onSwitchAngleMode(c.id, 'REFLEX')}
                                title={`切换反向角/外优角（快捷键 Shift+${ANGLE_FLIP_SHORTCUT}）`}
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] rounded border transition-colors cursor-pointer ${
                                  angleInfo.mode === 'REFLEX'
                                    ? 'bg-indigo-50 border-indigo-300 text-indigo-800 font-medium'
                                    : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300 hover:text-indigo-700'
                                }`}
                              >
                                <RotateCcw className="w-3 h-3" />
                                {angleInfo.mode === 'REFLEX'
                                  ? `切回内角 ${angleInfo.naturalInteriorDeg.toFixed(1)}°`
                                  : `反向角 ${angleInfo.reflexDeg.toFixed(1)}°`}
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* Geometric Constraints Section */}
            <section className="p-4">
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-xs font-semibold text-slate-800">
                  几何关系约束（{geoConstraints.length}）
                </h2>
                <span className="text-[11px] text-slate-400">悬停高亮图元</span>
              </div>

              {geoConstraints.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">
                  暂无几何约束。选择直线或圆后可施加水平、垂直、平行、同心等关系。
                </p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {geoConstraints.map((c) => {
                    const meta = CONSTRAINT_META[c.type];
                    const targetLabel =
                      c.entities.length > 0 ? c.entities.join(', ') : c.points?.join(', ') ?? '';
                    return (
                      <li
                        key={c.id}
                        onMouseEnter={() => onHoverConstraint(c.id)}
                        onMouseLeave={() => onHoverConstraint(null)}
                        className={`py-1.5 flex items-center justify-between gap-2 text-xs transition-colors ${
                          hoveredConstraintId === c.id ? 'bg-blue-50/60 -mx-2 px-2 rounded' : ''
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-5 text-center font-mono font-semibold text-blue-700 shrink-0">
                            {meta.symbol}
                          </span>
                          <span className="text-slate-800 font-medium whitespace-nowrap">
                            {meta.label}
                          </span>
                          <span className="font-mono text-slate-400 truncate">{targetLabel}</span>
                          {c.autoGenerated && (
                            <span className="text-[10px] text-slate-400 shrink-0">· 自动</span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => onDeleteConstraint(c.id)}
                          aria-label={`删除几何约束 ${meta.label} ${targetLabel}`}
                          className="p-1 text-slate-400 hover:text-red-600 transition-colors cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        )}

        {activeTab === 'entities' && (
          <div className="p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-800">
                统一 CAD 图元表（{allEntities.length}）
              </h2>
              <button
                type="button"
                onClick={onOpenSchemaModal}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-800 cursor-pointer"
              >
                <Code2 className="w-3.5 h-3.5" />
                查看统一数据结构
              </button>
            </div>

            {allEntities.length === 0 ? (
              <p className="text-xs text-slate-400 py-4">
                画布为空。使用左侧绘图工具绘制直线、圆或矩形，或从顶部加载示例图纸。
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border-t border-slate-100">
                {allEntities.map((e) => {
                  const isSel = selectedEntities.includes(e.id);
                  const isFully = solveResult.entityStatus[e.id] === 'FULLY';
                  return (
                    <div
                      key={e.id}
                      className={`py-2 flex items-center justify-between gap-2 text-xs ${
                        isSel ? 'bg-orange-50/70 -mx-2 px-2 rounded' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={(ev) => onSelectEntity(e.id, ev.shiftKey)}
                        className="flex items-center gap-2 text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <span className="font-mono text-[11px] text-slate-400 w-10 shrink-0">
                          {e.handle}
                        </span>
                        <span className="font-mono font-semibold text-slate-900 w-7 shrink-0">
                          {e.id}
                        </span>
                        <span className="text-slate-600 truncate">
                          {e.type === 'LINE' ? '直线' : e.type === 'CIRCLE' ? '圆' : '圆弧'}
                          {e.construction ? ' (构造)' : ''}
                        </span>
                      </button>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono tabular-nums text-[11px] text-slate-500">
                          {summarizeEntity(doc, e)}
                        </span>
                        <span
                          className={`text-[11px] font-medium ${
                            isFully ? 'text-emerald-700' : 'text-blue-600'
                          }`}
                        >
                          {isFully ? '完全' : '欠约束'}
                        </span>
                        <button
                          type="button"
                          onClick={() => onDeleteEntity(e.id)}
                          aria-label={`删除图元 ${e.id}`}
                          className="p-1 text-slate-400 hover:text-red-600 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === 'auto' && (
          <div className="p-4 space-y-5">
            {/* Latest Auto-Constrain Report */}
            {autoReport && (
              <section className="pb-4 border-b border-slate-200" data-testid="auto-constrain-report">
                <h2 className="text-xs font-semibold text-slate-900 mb-2">
                  最近一次自动约束结果
                </h2>
                <div className="grid grid-cols-2 gap-y-2 gap-x-3 text-xs font-mono tabular-nums py-2 border-y border-slate-100">
                  <div>
                    <div className="text-[11px] font-sans text-slate-500">自由度收敛</div>
                    <div className="text-sm font-semibold text-slate-900">
                      {autoReport.dofBefore} →{' '}
                      <span className={autoReport.dofAfter === 0 ? 'text-emerald-600' : 'text-blue-600'}>
                        {autoReport.dofAfter}
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-sans text-slate-500">减少手动尺寸标注</div>
                    <div className="text-sm font-semibold text-emerald-700">
                      -{autoReport.dimensionsSaved} 项
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-sans text-slate-500">自动几何约束</div>
                    <div className="text-slate-800">{autoReport.geometricConstraintsAdded} 项</div>
                  </div>
                  <div>
                    <div className="text-[11px] font-sans text-slate-500">自动拦截冗余</div>
                    <div className="text-slate-800">{autoReport.redundantSkipped} 项</div>
                  </div>
                </div>
                <ul className="mt-2.5 space-y-1 text-xs text-slate-600">
                  {autoReport.summary.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </section>
            )}

            {/* Auto-Constrain Parameter Controls */}
            <section className="space-y-3 pb-4 border-b border-slate-200">
              <h2 className="text-xs font-semibold text-slate-900">自动约束参数设置</h2>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <label className="block">
                  <span className="text-slate-600 block mb-1">断口合并容差 (mm)</span>
                  <input
                    type="number"
                    step="0.2"
                    min="0.1"
                    max="10"
                    value={autoOptions.mergeToleranceMm}
                    onChange={(e) =>
                      onChangeAutoOptions({
                        ...autoOptions,
                        mergeToleranceMm: parseFloat(e.target.value) || 1.5,
                      })
                    }
                    className="w-full px-2 py-1 font-mono tabular-nums border border-slate-200 rounded bg-slate-50 text-slate-900"
                  />
                </label>

                <label className="block">
                  <span className="text-slate-600 block mb-1">角度识别容差 (°)</span>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    max="15"
                    value={autoOptions.angleToleranceDeg}
                    onChange={(e) =>
                      onChangeAutoOptions({
                        ...autoOptions,
                        angleToleranceDeg: parseFloat(e.target.value) || 3.5,
                      })
                    }
                    className="w-full px-2 py-1 font-mono tabular-nums border border-slate-200 rounded bg-slate-50 text-slate-900"
                  />
                </label>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoOptions.autoDimensions}
                  onChange={(e) =>
                    onChangeAutoOptions({ ...autoOptions, autoDimensions: e.target.checked })
                  }
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                自动标注独立关键驱动尺寸
              </label>

              <button
                type="button"
                onClick={onRunAutoConstrain}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                对当前图纸执行自动约束
              </button>
            </section>

            {/* Scale Calibration Tool (Addresses DWG/PDF import scale distortion) */}
            <section className="space-y-2.5 pb-4 border-b border-slate-200">
              <div className="flex items-center gap-1.5">
                <Scale className="w-3.5 h-3.5 text-slate-500" />
                <h2 className="text-xs font-semibold text-slate-900">导入图纸比例校准</h2>
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                修正外部 DWG / PDF 导入产生的整体缩放误差。可直接输入倍率，或选中一条基准边输入其真实长度。
              </p>

              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="0.05"
                  min="0.05"
                  max="100"
                  aria-label="整体缩放倍率"
                  value={scaleInput}
                  onChange={(e) => setScaleInput(e.target.value)}
                  className="w-20 px-2 py-1 text-xs font-mono tabular-nums border border-slate-200 rounded bg-white"
                />
                <span className="text-xs text-slate-500">倍</span>
                <button
                  type="button"
                  onClick={() => {
                    const f = parseFloat(scaleInput);
                    if (Number.isFinite(f) && f > 0.01) onScaleDocument(f);
                  }}
                  className="ml-auto px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors cursor-pointer"
                >
                  应用倍率
                </button>
              </div>

              {selectedLine && selectedLineLen !== null && (
                <div className="pt-1 flex items-center gap-2">
                  <span className="text-[11px] font-mono text-slate-500 whitespace-nowrap">
                    {selectedLine.id} 实长
                  </span>
                  <input
                    type="number"
                    step="1"
                    placeholder={selectedLineLen.toFixed(1)}
                    aria-label="基准边目标长度"
                    value={targetLenInput}
                    onChange={(e) => setTargetLenInput(e.target.value)}
                    className="w-20 px-2 py-1 text-xs font-mono tabular-nums border border-blue-300 rounded bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const target = parseFloat(targetLenInput);
                      if (Number.isFinite(target) && target > 0.5 && selectedLineLen > 0.1) {
                        onScaleDocument(target / selectedLineLen);
                        setTargetLenInput('');
                      }
                    }}
                    className="ml-auto px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded transition-colors cursor-pointer whitespace-nowrap"
                  >
                    按边校准
                  </button>
                </div>
              )}
            </section>

            {/* File Import & Built-in Test Blueprints */}
            <section className="space-y-2.5">
              <h2 className="text-xs font-semibold text-slate-900">导入外部图纸 / 典型样例</h2>
              <label className="flex items-center justify-center gap-2 py-2.5 px-3 border border-dashed border-slate-300 hover:border-blue-500 rounded-md text-xs text-slate-600 hover:text-blue-700 cursor-pointer transition-colors bg-slate-50/50">
                <Upload className="w-3.5 h-3.5" />
                上传 DXF / DWG / PDF / SVG / JSON
                <input
                  type="file"
                  accept=".dxf,.dwg,.pdf,.svg,.json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onImportFile(f);
                    e.target.value = '';
                  }}
                />
              </label>

              <div className="divide-y divide-slate-100 pt-1">
                {PRESET_BLUEPRINTS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onSelectPreset(p)}
                    className="w-full py-2 text-left hover:bg-slate-50 -mx-2 px-2 rounded transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800">{p.name}</span>
                      <span className="text-[11px] text-slate-400">{p.tag}</span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                      {p.recommendedAction}
                    </p>
                  </button>
                ))}
              </div>
            </section>
          </div>
        )}
      </div>
    </aside>
  );
};
