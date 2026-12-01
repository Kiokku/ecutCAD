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
  ChevronDown,
  ChevronRight,
  CircleDot,
  Eye,
  EyeOff,
  Filter,
  FolderOpen,
  Group,
  Layers,
  LayoutGrid,
  Lock,
  Pencil,
  RotateCcw,
  SlidersHorizontal,
  Ungroup,
  Unlock,
  X,
} from 'lucide-react';
import {
  computeConstraintFilterState,
  ConstraintFilterValue,
  describeConstraintFilter,
  GEOMETRIC_FILTER_PRESETS,
  GEOMETRIC_FILTER_TYPES,
  getActiveGeometricFilterTypes,
  getDefaultGeometricFilterTypesForDoc,
  isConstraintVisibleUnderFilter,
  isGeometricConstraintFilter,
  matchesGeometricFilterPreset,
  normalizeGeometricFilterTypes,
  toggleGeometricFilterType,
} from '../cad/constraintFilter';
import { DofDiagnosisReport } from '../cad/dofDiagnosis';
import {
  canCreateGroupFromSelection,
  findGroupForEntity,
  getDocumentGroups,
} from '../cad/groups';
import {
  DEFAULT_LAYER_ID,
  getActiveLayerId,
  getDocumentLayers,
  getEntityLayer,
  getLayerEntityCounts,
  LAYER_COLOR_PRESETS,
  LAYER_LINE_STYLE_META,
} from '../cad/layers';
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
  CadLayer,
  CONSTRAINT_META,
  ConstraintId,
  ConstraintType,
  EntityId,
  GroupId,
  LayerId,
  LayerLineStyle,
  SolveResult,
} from '../cad/types';

export type InspectorTab = 'constraints' | 'entities' | 'layers' | 'auto';

interface InspectorPanelProps {
  doc: CadDocument;
  solveResult: SolveResult;
  activeTab: InspectorTab;
  onChangeTab: (tab: InspectorTab) => void;
  selectedEntities: EntityId[];
  editingGroupId: GroupId | null;
  constraintFilter: ConstraintFilterValue;
  onChangeConstraintFilter: (next: ConstraintFilterValue) => void;
  hoveredConstraintId: ConstraintId | null;
  onHoverConstraint: (id: ConstraintId | null) => void;
  onSelectEntity: (id: EntityId, multi: boolean) => void;
  onCreateGroup: () => void;
  onSelectGroup: (groupId: GroupId, multi: boolean) => void;
  onEnterGroupEdit: (groupId: GroupId) => void;
  onExitGroupEdit: () => void;
  onUngroupGroup: (groupId: GroupId) => void;
  onRenameGroup: (groupId: GroupId, name: string) => void;
  onUpdateArraySpacing?: (groupId: GroupId, colSpacing: number, rowSpacing: number) => void;
  onDeleteConstraint: (id: ConstraintId) => void;
  onDeleteEntity: (id: EntityId) => void;
  onEditDimensionValue: (id: ConstraintId, newValue: number) => void;
  onEditDimensionExpression?: (id: ConstraintId, rawExpr: string) => void;
  onUpsertParameter?: (name: string, expression: string) => boolean;
  onDeleteParameter?: (name: string) => void;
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
  onSetActiveLayer: (layerId: LayerId) => void;
  onCreateLayer: (opts: { name: string; color: string; lineStyle: LayerLineStyle }) => boolean;
  onUpdateLayer: (
    layerId: LayerId,
    patch: Partial<Pick<CadLayer, 'name' | 'color' | 'lineStyle' | 'visible' | 'locked'>>
  ) => void;
  onToggleLayerVisibility: (layerId: LayerId) => void;
  onToggleLayerLock: (layerId: LayerId) => void;
  onDeleteLayer: (layerId: LayerId) => void;
  onAssignEntitiesToLayer: (entityIds: EntityId[], targetLayerId: LayerId) => void;
  onShowAllLayers: () => void;
  onUnlockAllLayers: () => void;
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
  editingGroupId,
  constraintFilter,
  onChangeConstraintFilter,
  hoveredConstraintId,
  onHoverConstraint,
  onSelectEntity,
  onCreateGroup,
  onSelectGroup,
  onEnterGroupEdit,
  onExitGroupEdit,
  onUngroupGroup,
  onRenameGroup,
  onUpdateArraySpacing,
  onDeleteConstraint,
  onDeleteEntity,
  onEditDimensionValue,
  onEditDimensionExpression,
  onUpsertParameter,
  onDeleteParameter,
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
  onSetActiveLayer,
  onCreateLayer,
  onUpdateLayer,
  onToggleLayerVisibility,
  onToggleLayerLock,
  onDeleteLayer,
  onAssignEntitiesToLayer,
  onShowAllLayers,
  onUnlockAllLayers,
}) => {
  const [editingDimId, setEditingDimId] = useState<ConstraintId | null>(null);
  const [editingValue, setEditingValue] = useState<string>('');
  const [scaleInput, setScaleInput] = useState<string>('1.00');
  const [targetLenInput, setTargetLenInput] = useState<string>('');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<GroupId, boolean>>({});
  const [renamingGroupId, setRenamingGroupId] = useState<GroupId | null>(null);
  const [renamingGroupName, setRenamingGroupName] = useState<string>('');
  const [arraySpacingDrafts, setArraySpacingDrafts] = useState<
    Record<GroupId, { col: string; row: string }>
  >({});

  // Layer Manager local UI state
  const [showCreateLayerForm, setShowCreateLayerForm] = useState<boolean>(false);
  const [newLayerName, setNewLayerName] = useState<string>('');
  const [newLayerColor, setNewLayerColor] = useState<string>('#059669');
  const [newLayerStyle, setNewLayerStyle] = useState<LayerLineStyle>('DASHED');
  const [editingLayerId, setEditingLayerId] = useState<LayerId | null>(null);
  const [editingLayerNameDraft, setEditingLayerNameDraft] = useState<string>('');
  const [rememberedGeoTypes, setRememberedGeoTypes] = useState<ConstraintType[]>([]);
  const [geoTypeGridExpanded, setGeoTypeGridExpanded] = useState<boolean>(false);

  // Sketch parameter variable editor state
  const [showAddParamForm, setShowAddParamForm] = useState<boolean>(false);
  const [newParamName, setNewParamName] = useState<string>('');
  const [newParamExpr, setNewParamExpr] = useState<string>('');
  const [editingParamName, setEditingParamName] = useState<string | null>(null);
  const [editingParamExpr, setEditingParamExpr] = useState<string>('');

  const paramList = Object.values(doc.parameters ?? {});
  const allConstraints = Object.values(doc.constraints);
  const dimConstraints = allConstraints.filter((c) => CONSTRAINT_META[c.type].isDimensional);
  const geoConstraints = allConstraints.filter((c) => !CONSTRAINT_META[c.type].isDimensional);
  const filterState = computeConstraintFilterState(doc, constraintFilter);
  const geoFilterActive = isGeometricConstraintFilter(constraintFilter);
  const activeGeoTypes = getActiveGeometricFilterTypes(constraintFilter);
  const activeGeoTypeSet = new Set<ConstraintType>(activeGeoTypes);
  const visibleGeoConstraints = geoFilterActive
    ? geoConstraints.filter((c) => isConstraintVisibleUnderFilter(c, constraintFilter))
    : geoConstraints;

  const handleToggleGeoFilterSwitch = () => {
    if (geoFilterActive) {
      if (activeGeoTypes.length > 0) {
        setRememberedGeoTypes(activeGeoTypes);
      }
      onChangeConstraintFilter('ALL');
      return;
    }
    const nextTypes =
      rememberedGeoTypes.length > 0
        ? rememberedGeoTypes
        : getDefaultGeometricFilterTypesForDoc(doc);
    setRememberedGeoTypes(nextTypes);
    onChangeConstraintFilter(normalizeGeometricFilterTypes(nextTypes));
  };

  const handleApplyGeoPreset = (types: ConstraintType[]) => {
    setRememberedGeoTypes(types);
    onChangeConstraintFilter(normalizeGeometricFilterTypes(types));
  };

  const handleToggleSingleGeoType = (type: ConstraintType) => {
    const nextFilter = toggleGeometricFilterType(constraintFilter, type);
    const nextTypes = getActiveGeometricFilterTypes(nextFilter);
    if (nextTypes.length > 0) {
      setRememberedGeoTypes(nextTypes);
    }
    onChangeConstraintFilter(nextFilter);
  };

  const allEntities = Object.values(doc.entities);
  const docLayers = getDocumentLayers(doc);
  const activeLayerId = getActiveLayerId(doc);
  const layerEntityCounts = getLayerEntityCounts(doc);

  const selectedLine =
    selectedEntities.length === 1 && doc.entities[selectedEntities[0]]?.type === 'LINE'
      ? doc.entities[selectedEntities[0]]
      : null;
  const selectedLineLen =
    selectedLine && selectedLine.type === 'LINE'
      ? dist(doc.points[selectedLine.p1], doc.points[selectedLine.p2])
      : null;

  const commitDimensionEdit = (c: CadConstraint) => {
    const trimmed = editingValue.trim();
    if (trimmed) {
      if (onEditDimensionExpression) {
        onEditDimensionExpression(c.id, trimmed);
      } else {
        const parsed = parseFloat(trimmed);
        if (Number.isFinite(parsed) && parsed > 0) {
          onEditDimensionValue(c.id, parsed);
        }
      }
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
        <div className="grid grid-cols-4 gap-1 p-0.5 bg-slate-200/70 rounded-md" role="tablist">
          {(
            [
              ['constraints', '约束'],
              ['entities', '特征树'],
              ['layers', '图层'],
              ['auto', '自动约束'],
            ] as [InspectorTab, string][]
          ).map(([tabKey, label]) => (
            <button
              key={tabKey}
              type="button"
              role="tab"
              data-testid={`inspector-tab-${tabKey}`}
              aria-selected={activeTab === tabKey}
              onClick={() => onChangeTab(tabKey)}
              className={`py-1.5 text-[11.5px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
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

            {/* Geometric Constraint Type Filter Switch & Multi-Type Selector */}
            <section
              className="px-4 py-3 bg-white"
              data-testid="geo-constraint-filter-section"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Filter
                    className={`w-3.5 h-3.5 shrink-0 transition-colors ${
                      geoFilterActive ? 'text-violet-600' : 'text-slate-400'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="text-xs font-semibold text-slate-800 whitespace-nowrap">
                    几何约束过滤
                  </span>
                  <span
                    className={`text-[11px] font-mono tabular-nums truncate ${
                      geoFilterActive ? 'text-violet-700 font-medium' : 'text-slate-400'
                    }`}
                    data-testid="geo-filter-summary"
                  >
                    {geoFilterActive
                      ? `${visibleGeoConstraints.length}/${geoConstraints.length}`
                      : `全部 ${geoConstraints.length}`}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {!geoFilterActive && (
                    <button
                      type="button"
                      onClick={() => setGeoTypeGridExpanded((v) => !v)}
                      data-testid="geo-filter-expand-btn"
                      className="text-[11px] text-slate-500 hover:text-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {geoTypeGridExpanded ? '收起类型' : '按类型'}
                    </button>
                  )}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={geoFilterActive}
                    aria-label="启用几何约束类型过滤"
                    data-testid="geo-filter-switch"
                    onClick={handleToggleGeoFilterSwitch}
                    className={`relative inline-flex h-[18px] w-8 items-center rounded-full transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600 focus-visible:ring-offset-1 ${
                      geoFilterActive ? 'bg-violet-600' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-2xs transition-transform ${
                        geoFilterActive ? 'translate-x-4' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* 1-Click Quick Preset Segmented Bar */}
              <div
                className="mt-2 grid grid-cols-4 gap-1 p-0.5 bg-slate-100 rounded-md"
                role="group"
                aria-label="几何约束快捷过滤"
              >
                <button
                  type="button"
                  data-testid="geo-filter-preset-ALL"
                  aria-pressed={!geoFilterActive}
                  onClick={() => {
                    if (geoFilterActive && activeGeoTypes.length > 0) {
                      setRememberedGeoTypes(activeGeoTypes);
                    }
                    onChangeConstraintFilter('ALL');
                  }}
                  className={`py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    !geoFilterActive
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  全部
                </button>
                {GEOMETRIC_FILTER_PRESETS.filter((p) => p.id !== 'PARALLEL_PERPENDICULAR').map(
                  (preset) => {
                    const isPresetActive = matchesGeometricFilterPreset(
                      constraintFilter,
                      preset.id
                    );
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-testid={`geo-filter-preset-${preset.id}`}
                        aria-pressed={isPresetActive}
                        title={`只显示${preset.label}`}
                        onClick={() => handleApplyGeoPreset(preset.types)}
                        className={`py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                          isPresetActive
                            ? 'bg-white text-violet-700 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {preset.shortLabel}
                      </button>
                    );
                  }
                )}
              </div>

              {/* Multi-Select Geometric Type Toggle Matrix */}
              {(geoFilterActive || geoTypeGridExpanded) && (
                <div
                  className="mt-2.5 pt-2.5 border-t border-slate-100"
                  data-testid="geo-filter-type-grid"
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] text-slate-500">
                      {geoFilterActive
                        ? `仅显示：${describeConstraintFilter(constraintFilter)}`
                        : '点选任意几何约束类型过滤画布'}
                    </span>
                    {geoFilterActive && (
                      <button
                        type="button"
                        onClick={() => onChangeConstraintFilter('ALL')}
                        data-testid="geo-filter-reset-btn"
                        className="text-[11px] font-medium text-violet-700 hover:text-violet-900 cursor-pointer whitespace-nowrap"
                      >
                        重置
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {GEOMETRIC_FILTER_TYPES.map((type) => {
                      const meta = CONSTRAINT_META[type];
                      const count = filterState.countsByType[type] ?? 0;
                      const isSelected = activeGeoTypeSet.has(type);
                      return (
                        <button
                          key={type}
                          type="button"
                          data-testid={`geo-filter-type-${type}`}
                          aria-pressed={isSelected}
                          onClick={() => handleToggleSingleGeoType(type)}
                          className={`flex items-center justify-between gap-1 px-1.5 py-1 rounded border text-[11px] transition-colors cursor-pointer whitespace-nowrap ${
                            isSelected
                              ? 'bg-violet-50 border-violet-300 text-violet-800 font-medium'
                              : count > 0
                                ? 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                                : 'bg-slate-50/60 border-slate-200/70 text-slate-400 hover:border-slate-300 hover:text-slate-600'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1 min-w-0">
                            <span className="font-mono text-[10px] shrink-0">{meta.symbol}</span>
                            <span className="truncate">{meta.label}</span>
                          </span>
                          <span
                            className={`font-mono tabular-nums text-[10px] shrink-0 ${
                              isSelected
                                ? 'text-violet-600'
                                : count > 0
                                  ? 'text-slate-500'
                                  : 'text-slate-300'
                            }`}
                          >
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* Named Sketch Parameters & Formula Variables */}
            <section className="px-4 py-3 bg-white" data-testid="sketch-parameters-section">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <h2 className="text-xs font-semibold text-slate-800 whitespace-nowrap">
                  参数变量（<span className="font-mono tabular-nums">{paramList.length}</span>）
                </h2>
                {onUpsertParameter && (
                  <button
                    type="button"
                    data-testid="add-param-toggle-btn"
                    onClick={() => setShowAddParamForm((v) => !v)}
                    className="inline-flex items-center gap-0.5 text-[11px] font-medium text-blue-600 hover:text-blue-800 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3 h-3" />
                    {showAddParamForm ? '收起' : '新增变量'}
                  </button>
                )}
              </div>

              {showAddParamForm && onUpsertParameter && (
                <form
                  data-testid="add-param-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (onUpsertParameter(newParamName, newParamExpr)) {
                      setNewParamName('');
                      setNewParamExpr('');
                      setShowAddParamForm(false);
                    }
                  }}
                  className="mb-2 flex items-center gap-1"
                >
                  <input
                    type="text"
                    value={newParamName}
                    onChange={(e) => setNewParamName(e.target.value)}
                    placeholder="名(如 W)"
                    data-testid="new-param-name-input"
                    aria-label="新参数名称"
                    className="w-16 px-1.5 py-1 text-xs font-mono border border-slate-300 rounded focus:outline-none focus:border-blue-500"
                  />
                  <span className="text-xs font-mono text-slate-400">=</span>
                  <input
                    type="text"
                    value={newParamExpr}
                    onChange={(e) => setNewParamExpr(e.target.value)}
                    placeholder="120 或 W*0.5"
                    data-testid="new-param-expr-input"
                    aria-label="新参数表达式"
                    className="flex-1 min-w-0 px-1.5 py-1 text-xs font-mono border border-slate-300 rounded focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="submit"
                    data-testid="new-param-submit-btn"
                    className="px-2 py-1 text-[11px] font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded cursor-pointer shrink-0"
                  >
                    确定
                  </button>
                </form>
              )}

              {paramList.length === 0 ? (
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  暂无命名变量。可新增变量（如 <span className="font-mono text-slate-600">W=120</span>）并在尺寸中输入公式 <span className="font-mono text-slate-600">W/2</span> 实现联动。
                </p>
              ) : (
                <ul className="divide-y divide-slate-100" data-testid="sketch-parameters-list">
                  {paramList.map((p) => {
                    const isEditingParam = editingParamName === p.name;
                    return (
                      <li
                        key={p.name}
                        data-testid={`param-row-${p.name}`}
                        className="py-1.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 flex items-center gap-1.5">
                          <span className="font-mono font-semibold text-indigo-700 shrink-0">
                            {p.name}
                          </span>
                          <span className="text-slate-300">=</span>
                          {isEditingParam ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (onUpsertParameter && onUpsertParameter(p.name, editingParamExpr)) {
                                  setEditingParamName(null);
                                }
                              }}
                              className="flex items-center gap-1 min-w-0"
                            >
                              <input
                                type="text"
                                autoFocus
                                value={editingParamExpr}
                                data-testid={`edit-param-input-${p.name}`}
                                aria-label={`编辑变量 ${p.name} 表达式`}
                                onChange={(e) => setEditingParamExpr(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') setEditingParamName(null);
                                }}
                                onBlur={() => {
                                  if (onUpsertParameter && editingParamExpr.trim()) {
                                    onUpsertParameter(p.name, editingParamExpr);
                                  }
                                  setEditingParamName(null);
                                }}
                                className="w-24 px-1.5 py-0.5 text-xs font-mono border border-blue-500 rounded bg-white text-slate-900 focus:outline-none"
                              />
                            </form>
                          ) : (
                            <button
                              type="button"
                              data-testid={`param-expr-btn-${p.name}`}
                              onClick={() => {
                                setEditingParamName(p.name);
                                setEditingParamExpr(p.expression);
                              }}
                              title="点击编辑变量表达式"
                              className="font-mono text-slate-700 hover:text-blue-700 truncate cursor-pointer"
                            >
                              {p.expression}
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            data-testid={`param-val-${p.name}`}
                            className="font-mono tabular-nums text-[11px] text-slate-500"
                          >
                            {p.value.toFixed(1)}
                          </span>
                          {onDeleteParameter && (
                            <button
                              type="button"
                              onClick={() => onDeleteParameter(p.name)}
                              aria-label={`删除变量 ${p.name}`}
                              className="p-0.5 text-slate-400 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* Dimensional Constraints Section */}
            <section className="p-4">
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-xs font-semibold text-slate-800">
                  驱动尺寸标注（{dimConstraints.length}）
                </h2>
                <span className="text-[11px] text-slate-400">支持数值或公式</span>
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
                                  type="text"
                                  autoFocus
                                  aria-label={`编辑尺寸 ${c.id}`}
                                  data-testid={`dim-edit-input-${c.id}`}
                                  placeholder="数值或公式如 W/2"
                                  value={editingValue}
                                  onChange={(e) => setEditingValue(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') setEditingDimId(null);
                                  }}
                                  onBlur={() => commitDimensionEdit(c)}
                                  className="w-24 px-1.5 py-0.5 text-xs font-mono tabular-nums border border-blue-500 rounded bg-white text-slate-900 focus:outline-none"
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
                                data-testid={`dim-value-btn-${c.id}`}
                                onClick={() => {
                                  setEditingDimId(c.id);
                                  setEditingValue(c.formula ? `=${c.formula}` : (c.value ?? 0).toFixed(1));
                                }}
                                aria-label={`修改 ${meta.label} ${targetLabel} 尺寸`}
                                title={c.formula ? `公式: =${c.formula}（点击修改）` : '点击修改数值或输入公式（如 W/2）'}
                                className="px-1.5 py-0.5 font-mono tabular-nums font-medium text-slate-900 hover:bg-amber-50 hover:text-amber-800 rounded transition-colors cursor-pointer text-right"
                              >
                                {c.formula && (
                                  <span className="text-[10px] text-indigo-600 mr-1 font-normal">
                                    ={c.formula}
                                  </span>
                                )}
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
            <section className="p-4" data-testid="geo-constraints-list-section">
              <div className="flex items-center justify-between mb-2 gap-2">
                <h2 className="text-xs font-semibold text-slate-800 whitespace-nowrap">
                  几何关系约束（
                  <span className="font-mono tabular-nums">
                    {geoFilterActive
                      ? `${visibleGeoConstraints.length}/${geoConstraints.length}`
                      : geoConstraints.length}
                  </span>
                  ）
                </h2>
                {geoFilterActive ? (
                  <button
                    type="button"
                    onClick={() => onChangeConstraintFilter('ALL')}
                    className="text-[11px] font-medium text-violet-700 hover:text-violet-900 cursor-pointer whitespace-nowrap"
                  >
                    显示全部
                  </button>
                ) : (
                  <span className="text-[11px] text-slate-400 whitespace-nowrap">悬停高亮图元</span>
                )}
              </div>

              {geoConstraints.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">
                  暂无几何约束。选择直线或圆后可施加水平、垂直、平行、同心等关系。
                </p>
              ) : visibleGeoConstraints.length === 0 ? (
                <div
                  className="py-3 text-center rounded-md border border-dashed border-slate-200 bg-slate-50/70 px-3"
                  data-testid="geo-constraints-filtered-empty"
                >
                  <p className="text-xs text-slate-500">
                    当前图纸暂无「{describeConstraintFilter(constraintFilter)}」几何约束
                  </p>
                  <button
                    type="button"
                    data-testid="geo-filter-empty-reset"
                    onClick={() => onChangeConstraintFilter('ALL')}
                    className="mt-2 px-2.5 py-1 text-[11px] font-medium text-violet-700 bg-white border border-violet-200 hover:bg-violet-50 rounded transition-colors cursor-pointer"
                  >
                    显示全部几何约束
                  </button>
                </div>
              ) : (
                <ul className="divide-y divide-slate-100" data-testid="geo-constraints-list">
                  {visibleGeoConstraints.map((c) => {
                    const meta = CONSTRAINT_META[c.type];
                    const targetLabel =
                      c.type === 'OFFSET' && c.points && c.points.length >= 2 && c.offsetVec
                        ? `${c.points[0]}→${c.points[1]} · Δ${c.offsetVec.dx >= 0 ? '+' : ''}${c.offsetVec.dx.toFixed(0)}/${c.offsetVec.dy >= 0 ? '+' : ''}${c.offsetVec.dy.toFixed(0)}`
                        : c.entities.length > 0
                          ? c.entities.join(', ')
                          : c.points?.join(', ') ?? '';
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
                          <span
                            className={`w-5 text-center font-mono font-semibold shrink-0 ${
                              c.type === 'OFFSET' ? 'text-sky-600' : 'text-blue-700'
                            }`}
                          >
                            {meta.symbol}
                          </span>
                          <span className="text-slate-800 font-medium whitespace-nowrap">
                            {meta.label}
                          </span>
                          <span className="font-mono tabular-nums text-slate-400 truncate">
                            {targetLabel}
                          </span>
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

        {activeTab === 'entities' && (() => {
          const groups = getDocumentGroups(doc);
          const ungroupedEntities = allEntities.filter((e) => !findGroupForEntity(doc, e.id));
          const canGroupSelection = canCreateGroupFromSelection(doc, selectedEntities);

          const renderEntityRow = (
            e: CadEntity,
            insideGroupId?: GroupId,
            isArraySource?: boolean
          ) => {
            const isSel = selectedEntities.includes(e.id);
            const isFully = solveResult.entityStatus[e.id] === 'FULLY';
            const entLayer = getEntityLayer(doc, e);
            const isLocked = entLayer.locked;
            const isHidden = !entLayer.visible;
            return (
              <div
                key={e.id}
                data-entity-layer={entLayer.id}
                className={`py-1.5 flex items-center justify-between gap-2 text-xs ${
                  isSel ? 'bg-orange-50/80 -mx-1.5 px-1.5 rounded' : ''
                } ${isHidden ? 'opacity-55' : ''}`}
              >
                <button
                  type="button"
                  data-testid={`tree-entity-${e.id}`}
                  onClick={(ev) => {
                    if (insideGroupId && editingGroupId !== insideGroupId) {
                      onEnterGroupEdit(insideGroupId);
                    }
                    onSelectEntity(e.id, ev.shiftKey);
                  }}
                  className="flex items-center gap-1.5 text-left min-w-0 flex-1 cursor-pointer"
                >
                  <span
                    className="w-2 h-2 rounded-[2px] shrink-0 border border-black/15"
                    style={{ backgroundColor: entLayer.color }}
                    title={`所属图层：${entLayer.name}`}
                    aria-hidden="true"
                  />
                  <span className="font-mono font-semibold text-slate-900 w-7 shrink-0">
                    {e.id}
                  </span>
                  <span className="text-slate-600 truncate">
                    {e.type === 'LINE' ? '直线' : e.type === 'CIRCLE' ? '圆' : '圆弧'}
                    {e.construction ? ' (构造)' : ''}
                  </span>
                  {isArraySource && (
                    <span
                      title="阵列源图元（编辑此源对象将同步联动整个阵列）"
                      className="text-[10px] font-semibold text-sky-600 shrink-0"
                    >
                      · 源
                    </span>
                  )}
                  {isHidden && (
                    <EyeOff
                      className="w-3 h-3 text-slate-400 shrink-0"
                      aria-label={`图层 ${entLayer.name} 已隐藏`}
                    />
                  )}
                  {isLocked && (
                    <Lock
                      className="w-3 h-3 text-amber-600 shrink-0"
                      aria-label={`图层 ${entLayer.name} 已锁定`}
                    />
                  )}
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="font-mono tabular-nums text-[10.5px] text-slate-500">
                    {summarizeEntity(doc, e)}
                  </span>
                  <span
                    className={`text-[10.5px] font-medium ${
                      isFully ? 'text-emerald-700' : 'text-blue-600'
                    }`}
                  >
                    {isFully ? '完全' : '欠约束'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onDeleteEntity(e.id)}
                    aria-label={`删除图元 ${e.id}`}
                    title={isLocked ? `图层「${entLayer.name}」已锁定，无法删除` : `删除图元 ${e.id}`}
                    className={`p-1 transition-colors ${
                      isLocked
                        ? 'text-slate-300 cursor-not-allowed'
                        : 'text-slate-400 hover:text-red-600 cursor-pointer'
                    }`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          };

          const selectedLayerIds = Array.from(
            new Set(
              selectedEntities
                .map((id) => doc.entities[id]?.layer ?? DEFAULT_LAYER_ID)
                .filter(Boolean)
            )
          );
          const commonSelectedLayerId = selectedLayerIds.length === 1 ? selectedLayerIds[0] : '';

          return (
            <div className="p-4 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-slate-800">
                  图元与编组（{allEntities.length}
                  {groups.length > 0 ? ` · ${groups.length} 组` : ''}）
                </h2>
                <div className="flex items-center gap-2">
                  {canGroupSelection && (
                    <button
                      type="button"
                      data-testid="tree-create-group-btn"
                      onClick={onCreateGroup}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border border-teal-300 bg-teal-50 text-teal-800 hover:bg-teal-100 cursor-pointer"
                    >
                      <Group className="w-3 h-3" />
                      成组
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onOpenSchemaModal}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-800 cursor-pointer"
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    数据结构
                  </button>
                </div>
              </div>

              {/* Quick Layer Assignment Bar for Selected Entities inside Feature Tree */}
              {selectedEntities.length > 0 && (
                <div
                  data-testid="tree-layer-assign-bar"
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-slate-200 bg-slate-50/90 text-xs"
                >
                  <span className="inline-flex items-center gap-1.5 text-slate-600 whitespace-nowrap shrink-0">
                    <Layers className="w-3.5 h-3.5 text-slate-500" />
                    已选 <span className="font-mono tabular-nums font-semibold text-slate-900">{selectedEntities.length}</span> 项图层
                  </span>
                  <select
                    aria-label="为已选图元指定图层"
                    data-testid="tree-assign-layer-select"
                    value={commonSelectedLayerId}
                    onChange={(ev) => {
                      if (ev.target.value) {
                        onAssignEntitiesToLayer(selectedEntities, ev.target.value);
                      }
                    }}
                    className="min-w-0 max-w-[132px] px-2 py-0.5 text-xs font-medium rounded border border-slate-200 bg-white text-slate-800 focus:outline-none focus:border-blue-500 cursor-pointer"
                  >
                    {commonSelectedLayerId === '' && (
                      <option value="" disabled>
                        多图层混合...
                      </option>
                    )}
                    {docLayers.map((layer) => (
                      <option key={layer.id} value={layer.id} disabled={layer.locked}>
                        {layer.name}
                        {layer.locked ? ' (已锁)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {allEntities.length === 0 ? (
                <p className="text-xs text-slate-400 py-4">
                  画布为空。使用左侧绘图工具绘制直线、圆或矩形，或从顶部加载示例图纸。
                </p>
              ) : (
                <div className="space-y-3">
                  {/* Entity Groups Hierarchy */}
                  {groups.length > 0 && (
                    <div className="space-y-2" data-testid="tree-groups-section">
                      {groups.map((g) => {
                        const isExpanded = !collapsedGroups[g.id];
                        const isEditing = editingGroupId === g.id;
                        const isArrayGroup = Boolean(g.arrayMeta);
                        const arrayMeta = g.arrayMeta;
                        const allMembersSelected =
                          g.entityIds.length > 0 &&
                          g.entityIds.every((id) => selectedEntities.includes(id));
                        const isRenaming = renamingGroupId === g.id;
                        const hasDrivenOffsets = Boolean(
                          arrayMeta &&
                            arrayMeta.constraintIds.some(
                              (cid) => doc.constraints[cid]?.type === 'OFFSET'
                            )
                        );
                        const spacingDraft = arraySpacingDrafts[g.id] ?? {
                          col: arrayMeta ? String(arrayMeta.colSpacing) : '30',
                          row: arrayMeta ? String(arrayMeta.rowSpacing) : '30',
                        };
                        const sourceSet = arrayMeta
                          ? new Set<EntityId>(arrayMeta.sourceEntityIds)
                          : null;

                        return (
                          <div
                            key={g.id}
                            data-testid={`tree-group-${g.id}`}
                            data-group-kind={isArrayGroup ? 'array' : 'group'}
                            className={`rounded-md border transition-colors ${
                              isEditing
                                ? 'border-indigo-400 bg-indigo-50/40'
                                : isArrayGroup
                                  ? allMembersSelected
                                    ? 'border-sky-400 bg-sky-50/50'
                                    : 'border-sky-200/90 bg-sky-50/25'
                                  : allMembersSelected
                                    ? 'border-teal-400 bg-teal-50/40'
                                    : 'border-slate-200 bg-slate-50/60'
                            }`}
                          >
                            <div className="px-2 py-1.5 flex items-center justify-between gap-1.5">
                              <div className="flex items-center gap-1 min-w-0 flex-1">
                                <button
                                  type="button"
                                  data-testid={`tree-group-toggle-${g.id}`}
                                  aria-expanded={isExpanded}
                                  aria-label={`${isExpanded ? '折叠' : '展开'}${isArrayGroup ? '阵列组合' : '编组'} ${g.name}`}
                                  onClick={() =>
                                    setCollapsedGroups((prev) => ({
                                      ...prev,
                                      [g.id]: !prev[g.id],
                                    }))
                                  }
                                  className="p-0.5 text-slate-500 hover:text-slate-800 cursor-pointer shrink-0"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  )}
                                </button>

                                {isRenaming ? (
                                  <form
                                    className="flex items-center gap-1 flex-1 min-w-0"
                                    onSubmit={(ev) => {
                                      ev.preventDefault();
                                      if (renamingGroupName.trim()) {
                                        onRenameGroup(g.id, renamingGroupName.trim());
                                      }
                                      setRenamingGroupId(null);
                                    }}
                                  >
                                    <input
                                      type="text"
                                      autoFocus
                                      data-testid={`tree-group-rename-input-${g.id}`}
                                      value={renamingGroupName}
                                      onChange={(ev) => setRenamingGroupName(ev.target.value)}
                                      onBlur={() => {
                                        if (renamingGroupName.trim()) {
                                          onRenameGroup(g.id, renamingGroupName.trim());
                                        }
                                        setRenamingGroupId(null);
                                      }}
                                      onKeyDown={(ev) => {
                                        if (ev.key === 'Escape') setRenamingGroupId(null);
                                      }}
                                      className="w-full px-1.5 py-0.5 text-xs bg-white border border-indigo-400 rounded text-slate-900 focus:outline-none"
                                    />
                                  </form>
                                ) : (
                                  <button
                                    type="button"
                                    data-testid={`tree-group-select-${g.id}`}
                                    onClick={(ev) => onSelectGroup(g.id, ev.shiftKey)}
                                    onDoubleClick={() => {
                                      setCollapsedGroups((prev) => ({ ...prev, [g.id]: false }));
                                      onEnterGroupEdit(g.id);
                                    }}
                                    className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
                                    title="点击整体选中该组合，双击展开编辑内部图元"
                                  >
                                    {isArrayGroup ? (
                                      <LayoutGrid
                                        className={`w-3.5 h-3.5 shrink-0 ${
                                          isEditing ? 'text-indigo-600' : 'text-sky-600'
                                        }`}
                                      />
                                    ) : (
                                      <Group
                                        className={`w-3.5 h-3.5 shrink-0 ${
                                          isEditing ? 'text-indigo-600' : 'text-teal-600'
                                        }`}
                                      />
                                    )}
                                    <span className="text-xs font-semibold text-slate-900 truncate">
                                      {g.name}
                                    </span>
                                    <span className="font-mono tabular-nums text-[10.5px] text-slate-500 shrink-0">
                                      ({g.entityIds.length})
                                    </span>
                                    {isEditing && (
                                      <span className="text-[10px] font-medium text-indigo-700 shrink-0">
                                        · 编辑中
                                      </span>
                                    )}
                                  </button>
                                )}
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  data-testid={`tree-group-edit-${g.id}`}
                                  onClick={() => {
                                    if (isEditing) {
                                      onExitGroupEdit();
                                    } else {
                                      setCollapsedGroups((prev) => ({ ...prev, [g.id]: false }));
                                      onEnterGroupEdit(g.id);
                                    }
                                  }}
                                  title={isEditing ? '退出组编辑模式' : '展开编辑组内单个图元'}
                                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10.5px] font-medium rounded border transition-colors cursor-pointer ${
                                    isEditing
                                      ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700'
                                      : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-400 hover:text-indigo-700'
                                  }`}
                                >
                                  <FolderOpen className="w-3 h-3" />
                                  {isEditing ? '完成' : '编辑'}
                                </button>
                                <button
                                  type="button"
                                  aria-label={`重命名${isArrayGroup ? '阵列组合' : '编组'} ${g.name}`}
                                  title="重命名"
                                  onClick={() => {
                                    setRenamingGroupId(g.id);
                                    setRenamingGroupName(g.name);
                                  }}
                                  className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  data-testid={`tree-group-ungroup-${g.id}`}
                                  aria-label={`解散${isArrayGroup ? '阵列组合' : '编组'} ${g.name}`}
                                  title="解散组合（保留全部图元与位置约束）"
                                  onClick={() => onUngroupGroup(g.id)}
                                  className="p-1 text-slate-400 hover:text-amber-600 cursor-pointer"
                                >
                                  <Ungroup className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            {arrayMeta && (
                              <div
                                data-testid={`tree-array-meta-${g.id}`}
                                className="px-2.5 pb-1.5 text-[11px] font-mono tabular-nums text-sky-800/90 flex items-center gap-1.5 truncate"
                              >
                                <span className="font-sans font-medium text-sky-700">阵列组合</span>
                                <span className="text-sky-300">·</span>
                                <span>
                                  {arrayMeta.rows}行×{arrayMeta.cols}列
                                </span>
                                <span className="text-sky-300">·</span>
                                <span>
                                  间距 {arrayMeta.colSpacing}/{arrayMeta.rowSpacing} mm
                                </span>
                              </div>
                            )}

                            {isExpanded && (
                              <div className="px-2.5 pb-1.5 pt-1 border-t border-slate-200/70 bg-white/80 rounded-b-md">
                                {arrayMeta && hasDrivenOffsets && onUpdateArraySpacing && (
                                  <form
                                    className="pb-1.5 mb-1 border-b border-slate-100 flex items-center gap-1.5 text-[11px]"
                                    onSubmit={(ev) => {
                                      ev.preventDefault();
                                      const nextCol = parseFloat(spacingDraft.col);
                                      const nextRow = parseFloat(spacingDraft.row);
                                      if (Number.isFinite(nextCol) && Number.isFinite(nextRow)) {
                                        onUpdateArraySpacing(g.id, nextCol, nextRow);
                                        setArraySpacingDrafts((prev) => {
                                          const copy = { ...prev };
                                          delete copy[g.id];
                                          return copy;
                                        });
                                      }
                                    }}
                                  >
                                    <span className="text-slate-500 shrink-0">X</span>
                                    <input
                                      type="number"
                                      step="1"
                                      aria-label={`阵列 ${g.name} X 列间距`}
                                      data-testid={`tree-array-col-spacing-${g.id}`}
                                      value={spacingDraft.col}
                                      onChange={(ev) =>
                                        setArraySpacingDrafts((prev) => ({
                                          ...prev,
                                          [g.id]: { ...spacingDraft, col: ev.target.value },
                                        }))
                                      }
                                      className="w-14 px-1.5 py-0.5 text-[11px] font-mono tabular-nums bg-slate-50 border border-slate-200 rounded text-slate-900 focus:bg-white focus:outline-none focus:border-sky-500"
                                    />
                                    <span className="text-slate-500 shrink-0">Y</span>
                                    <input
                                      type="number"
                                      step="1"
                                      aria-label={`阵列 ${g.name} Y 行间距`}
                                      data-testid={`tree-array-row-spacing-${g.id}`}
                                      value={spacingDraft.row}
                                      onChange={(ev) =>
                                        setArraySpacingDrafts((prev) => ({
                                          ...prev,
                                          [g.id]: { ...spacingDraft, row: ev.target.value },
                                        }))
                                      }
                                      className="w-14 px-1.5 py-0.5 text-[11px] font-mono tabular-nums bg-slate-50 border border-slate-200 rounded text-slate-900 focus:bg-white focus:outline-none focus:border-sky-500"
                                    />
                                    <span className="text-slate-400 font-mono text-[10px]">mm</span>
                                    <button
                                      type="submit"
                                      data-testid={`tree-array-spacing-apply-${g.id}`}
                                      className="ml-auto px-2 py-0.5 text-[10.5px] font-medium rounded bg-sky-600 hover:bg-sky-700 text-white transition-colors cursor-pointer shrink-0"
                                    >
                                      更新
                                    </button>
                                  </form>
                                )}
                                <div className="divide-y divide-slate-100">
                                  {g.entityIds.map((eid) => {
                                    const ent = doc.entities[eid];
                                    return ent
                                      ? renderEntityRow(ent, g.id, Boolean(sourceSet?.has(eid)))
                                      : null;
                                  })}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Ungrouped standalone entities */}
                  {ungroupedEntities.length > 0 && (
                    <div>
                      {groups.length > 0 && (
                        <div className="text-[11px] font-medium text-slate-400 mb-1.5">
                          独立图元（{ungroupedEntities.length}）
                        </div>
                      )}
                      <div className="divide-y divide-slate-100 border-t border-slate-100">
                        {ungroupedEntities.map((e) => renderEntityRow(e))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}

        {activeTab === 'layers' && (() => {
          const activeLayerObj =
            docLayers.find((l) => l.id === activeLayerId) ?? docLayers[0];
          const anyHidden = docLayers.some((l) => !l.visible);
          const anyLocked = docLayers.some((l) => l.locked);

          const renderLineStyleSample = (color: string, lineStyle: LayerLineStyle) => {
            const svgDash = LAYER_LINE_STYLE_META[lineStyle].svgDash;
            return (
              <svg
                width="26"
                height="10"
                viewBox="0 0 26 10"
                className="shrink-0"
                aria-hidden="true"
              >
                <line
                  x1="1"
                  y1="5"
                  x2="25"
                  y2="5"
                  stroke={color}
                  strokeWidth={lineStyle === 'SOLID' ? 2.2 : 1.7}
                  strokeLinecap="round"
                  strokeDasharray={svgDash || undefined}
                />
              </svg>
            );
          };

          return (
            <div className="p-4 space-y-3.5" data-testid="layers-panel">
              {/* Header + Create Layer Trigger */}
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-xs font-semibold text-slate-800">
                    工程图层（{docLayers.length}）
                  </h2>
                  <div className="text-[11px] text-slate-500 truncate mt-0.5">
                    当前绘图层：<span className="font-medium text-slate-800">{activeLayerObj?.name}</span>
                  </div>
                </div>
                <button
                  type="button"
                  data-testid="layer-create-toggle"
                  onClick={() => setShowCreateLayerForm((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:border-blue-400 hover:text-blue-700 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  新建图层
                </button>
              </div>

              {/* Collapsible Create Layer Form */}
              {showCreateLayerForm && (
                <form
                  data-testid="layer-create-form"
                  onSubmit={(ev) => {
                    ev.preventDefault();
                    const ok = onCreateLayer({
                      name: newLayerName,
                      color: newLayerColor,
                      lineStyle: newLayerStyle,
                    });
                    if (ok) {
                      setNewLayerName('');
                      setShowCreateLayerForm(false);
                    }
                  }}
                  className="p-3 rounded-md border border-blue-200 bg-blue-50/35 space-y-2.5 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800">新建自定义图层</span>
                    <button
                      type="button"
                      onClick={() => setShowCreateLayerForm(false)}
                      aria-label="取消新建图层"
                      className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <input
                    type="text"
                    required
                    maxLength={24}
                    placeholder="图层名称（如：工艺孔 / 标注线）"
                    aria-label="新图层名称"
                    data-testid="layer-create-name"
                    value={newLayerName}
                    onChange={(ev) => setNewLayerName(ev.target.value)}
                    className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded text-slate-900 focus:outline-none focus:border-blue-500"
                  />

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-600 shrink-0">线型</span>
                    <select
                      aria-label="新图层线型"
                      data-testid="layer-create-style"
                      value={newLayerStyle}
                      onChange={(ev) => setNewLayerStyle(ev.target.value as LayerLineStyle)}
                      className="flex-1 px-2 py-1 text-xs bg-white border border-slate-200 rounded text-slate-800 focus:outline-none focus:border-blue-500 cursor-pointer"
                    >
                      {(Object.keys(LAYER_LINE_STYLE_META) as LayerLineStyle[]).map((styleKey) => (
                        <option key={styleKey} value={styleKey}>
                          {LAYER_LINE_STYLE_META[styleKey].label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-600 shrink-0">颜色</span>
                    <div className="flex items-center gap-1.5 flex-wrap justify-end">
                      {LAYER_COLOR_PRESETS.map((preset) => (
                        <button
                          key={preset.hex}
                          type="button"
                          title={preset.label}
                          aria-label={`选择图层颜色 ${preset.label}`}
                          onClick={() => setNewLayerColor(preset.hex)}
                          className={`w-4 h-4 rounded-[3px] border transition-transform cursor-pointer ${
                            newLayerColor === preset.hex
                              ? 'ring-2 ring-offset-1 ring-blue-600 scale-110 border-white'
                              : 'border-black/15 hover:scale-105'
                          }`}
                          style={{ backgroundColor: preset.hex }}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowCreateLayerForm(false)}
                      className="px-2.5 py-1 text-xs text-slate-600 hover:text-slate-900 rounded cursor-pointer"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      data-testid="layer-create-submit"
                      className="px-3 py-1 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded transition-colors cursor-pointer"
                    >
                      创建图层
                    </button>
                  </div>
                </form>
              )}

              {/* Contextual Batch Assign Banner when Entities are Selected */}
              {selectedEntities.length > 0 && (
                <div
                  data-testid="layer-assign-bar"
                  className="px-2.5 py-1.5 rounded-md border border-orange-200 bg-orange-50/70 text-xs flex items-center justify-between gap-2"
                >
                  <div className="text-orange-950 whitespace-nowrap truncate">
                    已选{' '}
                    <span className="font-mono tabular-nums font-semibold">
                      {selectedEntities.length}
                    </span>{' '}
                    项，点击「移入」即可归类图层
                  </div>
                </div>
              )}

              {/* Layer Rows (Single-elevation hairline table) */}
              <div className="divide-y divide-slate-100 border-y border-slate-200" data-testid="layer-list">
                {docLayers.map((layer) => {
                  const isActive = layer.id === activeLayerId;
                  const count = layerEntityCounts[layer.id] ?? 0;
                  const isEditingThis = editingLayerId === layer.id;
                  const styleMeta = LAYER_LINE_STYLE_META[layer.lineStyle];
                  const isDefault = layer.id === DEFAULT_LAYER_ID;

                  return (
                    <div
                      key={layer.id}
                      data-testid={`layer-row-${layer.id}`}
                      data-active={isActive ? 'true' : 'false'}
                      data-visible={layer.visible ? 'true' : 'false'}
                      data-locked={layer.locked ? 'true' : 'false'}
                      className={`py-2 transition-colors ${
                        isActive ? 'bg-blue-50/45 -mx-4 px-4' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        {/* Clickable Active-Layer Selector */}
                        <button
                          type="button"
                          data-testid={`layer-select-active-${layer.id}`}
                          onClick={() => onSetActiveLayer(layer.id)}
                          title={`点击将「${layer.name}」设为当前绘图图层`}
                          className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer group"
                        >
                          <span
                            className={`w-1 h-7 rounded-full shrink-0 transition-colors ${
                              isActive ? 'bg-blue-600' : 'bg-transparent group-hover:bg-slate-200'
                            }`}
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              {renderLineStyleSample(layer.color, layer.lineStyle)}
                              <span
                                className={`text-xs font-semibold truncate ${
                                  !layer.visible ? 'text-slate-400 line-through' : 'text-slate-900'
                                }`}
                              >
                                {layer.name}
                              </span>
                              <span
                                data-testid={`layer-count-${layer.id}`}
                                className="font-mono tabular-nums text-[10.5px] text-slate-400 shrink-0"
                              >
                                ({count})
                              </span>
                            </div>
                            <div className="mt-0.5 text-[10.5px] text-slate-500 flex items-center gap-1 truncate">
                              <span>{styleMeta.label}</span>
                              {isActive && (
                                <>
                                  <span className="text-slate-300">·</span>
                                  <span className="text-blue-700 font-medium">当前绘图</span>
                                </>
                              )}
                              {!layer.visible && (
                                <>
                                  <span className="text-slate-300">·</span>
                                  <span className="text-slate-500">已隐藏</span>
                                </>
                              )}
                              {layer.locked && (
                                <>
                                  <span className="text-slate-300">·</span>
                                  <span className="text-amber-700 font-medium">已锁定</span>
                                </>
                              )}
                            </div>
                          </div>
                        </button>

                        {/* Row Action Controls */}
                        <div className="flex items-center gap-0.5 shrink-0">
                          {selectedEntities.length > 0 &&
                            !layer.locked &&
                            selectedEntities.some(
                              (eid) => (doc.entities[eid]?.layer ?? DEFAULT_LAYER_ID) !== layer.id
                            ) && (
                              <button
                                type="button"
                                data-testid={`layer-move-here-${layer.id}`}
                                onClick={() => onAssignEntitiesToLayer(selectedEntities, layer.id)}
                                title={`将选中的 ${selectedEntities.length} 个图元移入「${layer.name}」`}
                                className="mr-0.5 px-1.5 py-0.5 text-[10.5px] font-medium rounded border border-orange-300 bg-white text-orange-700 hover:bg-orange-50 transition-colors cursor-pointer whitespace-nowrap"
                              >
                                移入
                              </button>
                            )}

                          <button
                            type="button"
                            data-testid={`layer-vis-${layer.id}`}
                            aria-label={`${layer.visible ? '隐藏' : '显示'}图层 ${layer.name}`}
                            aria-pressed={!layer.visible}
                            title={layer.visible ? '隐藏此图层' : '显示此图层'}
                            onClick={() => onToggleLayerVisibility(layer.id)}
                            className={`p-1 rounded transition-colors cursor-pointer ${
                              layer.visible
                                ? 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                                : 'text-slate-400 bg-slate-100 hover:text-slate-700'
                            }`}
                          >
                            {layer.visible ? (
                              <Eye className="w-3.5 h-3.5" />
                            ) : (
                              <EyeOff className="w-3.5 h-3.5" />
                            )}
                          </button>

                          <button
                            type="button"
                            data-testid={`layer-lock-${layer.id}`}
                            aria-label={`${layer.locked ? '解锁' : '锁定'}图层 ${layer.name}`}
                            aria-pressed={layer.locked}
                            title={layer.locked ? '解锁此图层' : '锁定此图层（防止误删或拖拽）'}
                            onClick={() => onToggleLayerLock(layer.id)}
                            className={`p-1 rounded transition-colors cursor-pointer ${
                              layer.locked
                                ? 'text-amber-700 bg-amber-100/80 hover:bg-amber-200/70'
                                : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
                            }`}
                          >
                            {layer.locked ? (
                              <Lock className="w-3.5 h-3.5" />
                            ) : (
                              <Unlock className="w-3.5 h-3.5" />
                            )}
                          </button>

                          <button
                            type="button"
                            data-testid={`layer-edit-${layer.id}`}
                            aria-label={`编辑图层 ${layer.name} 属性`}
                            title="修改名称、颜色与线型"
                            onClick={() => {
                              if (isEditingThis) {
                                setEditingLayerId(null);
                              } else {
                                setEditingLayerId(layer.id);
                                setEditingLayerNameDraft(layer.name);
                              }
                            }}
                            className={`p-1 rounded transition-colors cursor-pointer ${
                              isEditingThis
                                ? 'text-blue-700 bg-blue-100'
                                : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                          </button>

                          {!isDefault ? (
                            <button
                              type="button"
                              data-testid={`layer-delete-${layer.id}`}
                              aria-label={`删除图层 ${layer.name}`}
                              title={
                                layer.locked
                                  ? '请先解锁再删除图层'
                                  : `删除图层（其下 ${count} 个图元将自动迁回轮廓线）`
                              }
                              onClick={() => onDeleteLayer(layer.id)}
                              className={`p-1 rounded transition-colors ${
                                layer.locked
                                  ? 'text-slate-300 cursor-not-allowed'
                                  : 'text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer'
                              }`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <span
                              className="inline-block w-[22px] h-[22px] shrink-0"
                              aria-hidden="true"
                            />
                          )}
                        </div>
                      </div>

                      {/* Inline Style / Rename Editor */}
                      {isEditingThis && (
                        <div
                          data-testid={`layer-editor-${layer.id}`}
                          className="mt-2 ml-3 pl-2.5 border-l-2 border-blue-200 space-y-2 text-xs"
                        >
                          <form
                            className="flex items-center gap-1.5"
                            onSubmit={(ev) => {
                              ev.preventDefault();
                              if (editingLayerNameDraft.trim()) {
                                onUpdateLayer(layer.id, { name: editingLayerNameDraft.trim() });
                              }
                            }}
                          >
                            <input
                              type="text"
                              aria-label={`重命名图层 ${layer.name}`}
                              data-testid={`layer-rename-input-${layer.id}`}
                              value={editingLayerNameDraft}
                              onChange={(ev) => setEditingLayerNameDraft(ev.target.value)}
                              onBlur={() => {
                                if (
                                  editingLayerNameDraft.trim() &&
                                  editingLayerNameDraft.trim() !== layer.name
                                ) {
                                  onUpdateLayer(layer.id, { name: editingLayerNameDraft.trim() });
                                }
                              }}
                              className="flex-1 min-w-0 px-1.5 py-0.5 text-xs bg-white border border-slate-200 rounded text-slate-900 focus:outline-none focus:border-blue-500"
                            />
                            <select
                              aria-label={`修改图层 ${layer.name} 线型`}
                              data-testid={`layer-style-select-${layer.id}`}
                              value={layer.lineStyle}
                              onChange={(ev) =>
                                onUpdateLayer(layer.id, {
                                  lineStyle: ev.target.value as LayerLineStyle,
                                })
                              }
                              className="px-1.5 py-0.5 text-xs bg-white border border-slate-200 rounded text-slate-800 focus:outline-none focus:border-blue-500 cursor-pointer"
                            >
                              {(Object.keys(LAYER_LINE_STYLE_META) as LayerLineStyle[]).map(
                                (styleKey) => (
                                  <option key={styleKey} value={styleKey}>
                                    {LAYER_LINE_STYLE_META[styleKey].label}
                                  </option>
                                )
                              )}
                            </select>
                          </form>

                          <div className="flex items-center gap-1.5 flex-wrap">
                            {LAYER_COLOR_PRESETS.map((preset) => (
                              <button
                                key={preset.hex}
                                type="button"
                                title={preset.label}
                                aria-label={`将图层颜色设为 ${preset.label}`}
                                onClick={() => onUpdateLayer(layer.id, { color: preset.hex })}
                                className={`w-4 h-4 rounded-[3px] border transition-transform cursor-pointer ${
                                  layer.color === preset.hex
                                    ? 'ring-2 ring-offset-1 ring-blue-600 scale-110 border-white'
                                    : 'border-black/15 hover:scale-105'
                                }`}
                                style={{ backgroundColor: preset.hex }}
                              />
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Bulk Restore Strip + Drafting Hint */}
              {(anyHidden || anyLocked) && (
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  {anyHidden ? (
                    <button
                      type="button"
                      data-testid="layers-show-all-btn"
                      onClick={onShowAllLayers}
                      className="text-blue-700 hover:text-blue-900 font-medium cursor-pointer"
                    >
                      全部显示
                    </button>
                  ) : (
                    <span />
                  )}
                  {anyLocked && (
                    <button
                      type="button"
                      data-testid="layers-unlock-all-btn"
                      onClick={onUnlockAllLayers}
                      className="text-amber-700 hover:text-amber-900 font-medium cursor-pointer"
                    >
                      全部解锁
                    </button>
                  )}
                </div>
              )}

              <p className="text-[11px] text-slate-500 leading-relaxed">
                提示：隐藏图层不会删除约束求解关系；锁定图层保留可见与端点捕捉参考，但禁止拖拽、旋转与删除。
              </p>
            </div>
          );
        })()}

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
