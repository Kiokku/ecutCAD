import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createRectangularArray,
  updateRectangularArraySpacing,
} from './cad/arrayOps';
import {
  DEFAULT_AUTO_CONSTRAIN_OPTIONS,
  runAutoConstrain,
} from './cad/autoConstrain';
import {
  applyBooleanOperation,
  BooleanOpType,
  ClosedContour,
} from './cad/booleanOps';
import { parseCadCommand } from './cad/commandParser';
import { ConstraintFilterValue } from './cad/constraintFilter';
import { diagnoseUnderConstrainedDof } from './cad/dofDiagnosis';
import { evaluateDocumentFormulas } from './cad/expressions';
import {
  addArc,
  addCircle,
  addLine,
  addPoint,
  cloneDocument,
  createEmptyDocument,
  deleteConstraintFromDoc,
  deleteEntitiesFromDoc,
  scaleDocument,
} from './cad/document';
import { applyDragWithFeedback, DragActionKind } from './cad/dragMode';
import {
  createEntityGroup,
  renameEntityGroup,
  ungroupByEntityIds,
  ungroupEntities,
} from './cad/groups';
import {
  buildParametricBracket,
  importDrawingFile,
  PresetBlueprint,
} from './cad/importer';
import {
  assignEntitiesToLayer,
  createLayer,
  deleteLayer,
  getActiveLayer,
  getDocumentLayers,
  getEntityIdsOnLayer,
  getEntityLayer,
  isEntityLocked,
  isEntityVisible,
  isPointLocked,
  setActiveLayer,
  toggleLayerLock,
  toggleLayerVisibility,
  updateLayer,
} from './cad/layers';
import { computeSegmentAngleGeometry, dist, pointToLineSignedDist, Vec2 } from './cad/math';
import {
  addParametricRectangle,
  analyzeAngleConstraintVisual,
  AngleSwitchAction,
  applyChamfer,
  applyFillet,
  createQuickMirrorAxis,
  findVisualMismatchAngleConstraints,
  mirrorSketchEntities,
  rotateSketchEntities,
  switchAngleConstraintMode,
  toggleEntitiesConstruction,
  tryAddConstraint,
} from './cad/operations';
import {
  ANGLE_FLIP_SHORTCUT,
  CONSTRUCTION_TOGGLE_SHORTCUT,
  resolveKeyboardShortcut,
} from './cad/shortcuts';
import {
  applyExtendAtPoint,
  applyOffsetEntity,
  applyTrimAtPoint,
} from './cad/sketchEditOps';
import {
  solveDocument,
  validateDimensionExpressionChange,
  validateDimensionValueChange,
  validateParameterUpdate,
} from './cad/solver';
import {
  buildProjectFilename,
  deleteSketchFromLibrary,
  loadDocumentFromStorage,
  loadSketchLibrary,
  renameSketchInLibrary,
  SavedSketchRecord,
  saveDocumentToStorage,
  saveSketchAsCopyInLibrary,
  saveSketchToLibrary,
  serializeProjectFile,
} from './cad/storage';
import {
  AutoConstrainOptions,
  AutoConstrainReport,
  CadConstraint,
  CadDocument,
  CadLayer,
  CircleEntity,
  CONSTRAINT_META,
  ConstraintId,
  ConstraintType,
  EntityId,
  GroupId,
  LayerId,
  LayerLineStyle,
  LineEntity,
  PointId,
  ToolMode,
} from './cad/types';
import {
  PendingDocumentAction,
  shouldPromptUnsavedChanges,
} from './cad/unsavedGuard';
import { ArchiveExportModal } from './components/ArchiveExportModal';
import { CadCanvas } from './components/CadCanvas';
import { ConstraintRibbon } from './components/ConstraintRibbon';
import { GuideModal } from './components/GuideModal';
import { InspectorPanel, InspectorTab } from './components/InspectorPanel';
import { SchemaModal } from './components/SchemaModal';
import { SketchLibraryModal } from './components/SketchLibraryModal';
import { BannerMessage, StatusToast } from './components/StatusToast';
import { ToolRail } from './components/ToolRail';
import { TopBar } from './components/TopBar';
import { UnsavedChangesModal } from './components/UnsavedChangesModal';

export default function App() {
  const [initialRestored] = useState(() => loadDocumentFromStorage());
  const [savedSketches, setSavedSketches] = useState<SavedSketchRecord[]>(() => loadSketchLibrary());
  const [doc, setDoc] = useState<CadDocument>(() => initialRestored?.doc ?? buildParametricBracket());
  const [activePresetId, setActivePresetId] = useState<string | null>(() =>
    initialRestored ? initialRestored.activePresetId : 'bracket'
  );
  const [activeSketchId, setActiveSketchId] = useState<string | null>(() => {
    const candidate = initialRestored?.activeSketchId ?? null;
    if (!candidate) return null;
    return loadSketchLibrary().some((s) => s.id === candidate) ? candidate : null;
  });
  const [isDirty, setIsDirty] = useState<boolean>(() => {
    if (!initialRestored) return false;
    const restoredSketchId =
      initialRestored.activeSketchId &&
      loadSketchLibrary().some((s) => s.id === initialRestored.activeSketchId)
        ? initialRestored.activeSketchId
        : null;
    return (
      !restoredSketchId &&
      !initialRestored.activePresetId &&
      Object.keys(initialRestored.doc.entities).length > 0
    );
  });
  const [historyPast, setHistoryPast] = useState<CadDocument[]>([]);
  const [historyFuture, setHistoryFuture] = useState<CadDocument[]>([]);

  const [tool, setTool] = useState<ToolMode>('SELECT');
  const [selectedEntities, setSelectedEntities] = useState<EntityId[]>([]);
  const [selectedPoints, setSelectedPoints] = useState<PointId[]>([]);
  const [editingGroupId, setEditingGroupId] = useState<GroupId | null>(null);
  const [hoveredConstraintId, setHoveredConstraintId] = useState<ConstraintId | null>(null);
  const [activeAngleConstraintId, setActiveAngleConstraintId] = useState<ConstraintId | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('constraints');

  const [chamferSize, setChamferSize] = useState<number>(10);
  const [filletRadius, setFilletRadius] = useState<number>(10);
  const [offsetDistance, setOffsetDistance] = useState<number>(10);
  const [chamferFirstLine, setChamferFirstLine] = useState<EntityId | null>(null);
  const [dimFirstEntity, setDimFirstEntity] = useState<EntityId | null>(null);
  const lastCommandPointRef = useRef<Vec2>({ x: 0, y: 0 });

  const [autoOptions, setAutoOptions] = useState<AutoConstrainOptions>(
    DEFAULT_AUTO_CONSTRAIN_OPTIONS
  );
  const [autoReport, setAutoReport] = useState<AutoConstrainReport | null>(null);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const [fitTrigger, setFitTrigger] = useState<number>(0);
  const [showSchemaModal, setShowSchemaModal] = useState<boolean>(false);
  const [showGuideModal, setShowGuideModal] = useState<boolean>(false);
  const [showArchiveModal, setShowArchiveModal] = useState<boolean>(false);
  const [showLibraryModal, setShowLibraryModal] = useState<boolean>(false);
  const [pendingDocAction, setPendingDocAction] = useState<PendingDocumentAction | null>(null);
  const [dofViewEnabled, setDofViewEnabled] = useState<boolean>(false);
  const [constraintFilter, setConstraintFilter] = useState<ConstraintFilterValue>('ALL');
  const [booleanOp, setBooleanOp] = useState<BooleanOpType>('UNION');
  const [booleanLivePreview, setBooleanLivePreview] = useState<boolean>(true);
  const [diagnosisActive, setDiagnosisActive] = useState<boolean>(false);
  const [focusedDiagnosisIssueId, setFocusedDiagnosisIssueId] = useState<string | null>(null);

  // Snapshot before drag so Undo reverts whole drag cleanly
  const dragOriginDocRef = useRef<CadDocument | null>(null);
  // Deduplicate fixed-constraint block toast so it fires at most once per drag gesture
  const fixedDragNotifiedRef = useRef<boolean>(false);

  // Refs for periodic & lifecycle-safe localStorage autosave
  const latestDocRef = useRef<{
    doc: CadDocument;
    activePresetId: string | null;
    activeSketchId: string | null;
  }>({
    doc,
    activePresetId,
    activeSketchId,
  });
  const hasMountedRef = useRef(false);
  const dirtyForAutosaveRef = useRef(false);

  useEffect(() => {
    if (editingGroupId && !doc.groups?.[editingGroupId]) {
      setEditingGroupId(null);
    }
  }, [doc.groups, editingGroupId]);

  // Debounced save on document changes so edits persist quickly without thrashing during drags
  useEffect(() => {
    latestDocRef.current = { doc, activePresetId, activeSketchId };
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }
    dirtyForAutosaveRef.current = true;
    const timer = window.setTimeout(() => {
      const res = saveDocumentToStorage(
        latestDocRef.current.doc,
        latestDocRef.current.activePresetId,
        undefined,
        Date.now(),
        latestDocRef.current.activeSketchId
      );
      if (res.ok) {
        dirtyForAutosaveRef.current = false;
      }
    }, 800);
    return () => window.clearTimeout(timer);
  }, [doc, activePresetId, activeSketchId]);

  // Periodic localStorage autosave (every 15s) + immediate flush before refresh/tab hide
  useEffect(() => {
    const flushAutosave = () => {
      if (!dirtyForAutosaveRef.current) return;
      const res = saveDocumentToStorage(
        latestDocRef.current.doc,
        latestDocRef.current.activePresetId,
        undefined,
        Date.now(),
        latestDocRef.current.activeSketchId
      );
      if (res.ok) {
        dirtyForAutosaveRef.current = false;
      }
    };

    const intervalId = window.setInterval(flushAutosave, 15_000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushAutosave();
      }
    };

    window.addEventListener('beforeunload', flushAutosave);
    window.addEventListener('pagehide', flushAutosave);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('beforeunload', flushAutosave);
      window.removeEventListener('pagehide', flushAutosave);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  const solveResult = useMemo(() => solveDocument(doc), [doc]);

  const diagnosisReport = useMemo(
    () => (diagnosisActive ? diagnoseUnderConstrainedDof(doc, solveResult) : null),
    [diagnosisActive, doc, solveResult]
  );

  const diagnosticHighlight = useMemo(() => {
    if (!diagnosisReport || diagnosisReport.status !== 'UNDER_CONSTRAINED') {
      return { entityIds: [] as EntityId[], pointIds: [] as PointId[] };
    }
    if (focusedDiagnosisIssueId) {
      const issue = diagnosisReport.issues.find((i) => i.id === focusedDiagnosisIssueId);
      if (issue) {
        return { entityIds: issue.entityIds, pointIds: issue.pointIds };
      }
    }
    return {
      entityIds: diagnosisReport.highlightedEntityIds,
      pointIds: diagnosisReport.highlightedPointIds,
    };
  }, [diagnosisReport, focusedDiagnosisIssueId]);

  const commitDoc = useCallback((nextDoc: CadDocument) => {
    setDoc((prev) => {
      setHistoryPast((past) => [...past.slice(-39), prev]);
      setHistoryFuture([]);
      return nextDoc;
    });
    setIsDirty(true);
  }, []);

  const handleUndo = useCallback(() => {
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      setDoc((cur) => {
        setHistoryFuture((f) => [cur, ...f.slice(0, 39)]);
        return previous;
      });
      setIsDirty(true);
      return past.slice(0, -1);
    });
    setBanner(null);
  }, []);

  const handleRedo = useCallback(() => {
    setHistoryFuture((future) => {
      if (future.length === 0) return future;
      const next = future[0];
      setDoc((cur) => {
        setHistoryPast((p) => [...p.slice(-39), cur]);
        return next;
      });
      setIsDirty(true);
      return future.slice(1);
    });
    setBanner(null);
  }, []);

  const handleSelectTool = useCallback((nextTool: ToolMode) => {
    setTool(nextTool);
    setChamferFirstLine(null);
    setDimFirstEntity(null);
    if (nextTool === 'MIRROR') {
      setBanner({
        kind: 'info',
        title: '已进入参数化镜像模式 (W)',
        detail: '请选择一个或多个待镜像图元，并指定一条构造线（或任意直线）作为对称轴，按 Enter 执行镜像。',
      });
    } else if (nextTool === 'ARRAY') {
      setBanner({
        kind: 'info',
        title: '已进入矩阵阵列模式 (Z)',
        detail: '点击或框选需要阵列的源图元，在底部设定行列数与 X/Y 间距，按 Enter 生成参数化阵列组合。',
      });
    }
  }, []);

  const handleDeleteSelected = useCallback(() => {
    if (selectedEntities.length === 0) return;
    const deletable = selectedEntities.filter((id) => !isEntityLocked(doc, id));
    const skipped = selectedEntities.length - deletable.length;
    if (deletable.length === 0) {
      setBanner({
        kind: 'conflict',
        title: '无法删除：所选图元位于锁定图层',
        detail: '请先在右侧「图层」面板解锁对应图层后再执行删除。',
      });
      return;
    }
    const next = deleteEntitiesFromDoc(doc, deletable);
    commitDoc(next);
    setSelectedEntities([]);
    setSelectedPoints([]);
    setBanner(
      skipped > 0
        ? {
            kind: 'info',
            title: `已删除 ${deletable.length} 个图元（跳过 ${skipped} 个锁定图层图元）`,
            detail: '位于已锁定图层上的图元已受保护未被删除。',
          }
        : null
    );
  }, [commitDoc, doc, selectedEntities]);

  // Preset switching
  const handleSelectPreset = useCallback((preset: PresetBlueprint) => {
    const next = preset.build();
    setDoc(next);
    setActivePresetId(preset.id);
    setActiveSketchId(null);
    setIsDirty(false);
    setHistoryPast([]);
    setHistoryFuture([]);
    setSelectedEntities([]);
    setSelectedPoints([]);
    setEditingGroupId(null);
    setHoveredConstraintId(null);
    setChamferFirstLine(null);
    setDimFirstEntity(null);
    setAutoReport(null);
    setConstraintFilter('ALL');
    setDiagnosisActive(false);
    setFocusedDiagnosisIssueId(null);
    setFitTrigger((n) => n + 1);
    setBanner({
      kind: 'info',
      title: `已加载：${preset.name}`,
      detail: preset.recommendedAction,
    });
    if (preset.sourceFormat === 'DWG' || preset.sourceFormat === 'PDF') {
      setInspectorTab('auto');
    } else {
      setInspectorTab('constraints');
    }
  }, []);

  // Multi-Sketch Local Library & Lossless .ecut.json Project Handlers
  const handleOpenSavedSketch = useCallback((record: SavedSketchRecord) => {
    const loaded = cloneDocument(record.doc);
    setDoc(loaded);
    setActiveSketchId(record.id);
    setActivePresetId(null);
    setIsDirty(false);
    setHistoryPast([]);
    setHistoryFuture([]);
    setSelectedEntities([]);
    setSelectedPoints([]);
    setEditingGroupId(null);
    setHoveredConstraintId(null);
    setChamferFirstLine(null);
    setDimFirstEntity(null);
    setAutoReport(null);
    setConstraintFilter('ALL');
    setDiagnosisActive(false);
    setFocusedDiagnosisIssueId(null);
    setInspectorTab('constraints');
    setFitTrigger((n) => n + 1);
    setBanner({
      kind: 'info',
      title: `已打开草图：${record.name}`,
      detail: `共 ${record.entityCount} 个图元、${record.constraintCount} 项约束，修改后按 Ctrl+S 可直接更新保存。`,
    });
  }, []);

  const handleSaveSketch = useCallback(() => {
    const res = saveSketchToLibrary(doc, { sketchId: activeSketchId });
    if (!res.ok) {
      setBanner({
        kind: 'conflict',
        title: '本地保存失败',
        detail: '浏览器本地存储空间可能已满或被禁用，建议点击「保存工程文件 (.ecut.json)」备份到电脑。',
      });
      return;
    }
    setSavedSketches(res.library);
    setActiveSketchId(res.record.id);
    setActivePresetId(null);
    setDoc(cloneDocument(res.record.doc));
    setIsDirty(false);
    saveDocumentToStorage(res.record.doc, null, undefined, Date.now(), res.record.id);
    setBanner({
      kind: 'success',
      title: `草图已保存：${res.record.name}`,
      detail: `已存入「我的草图库」（${res.record.entityCount} 图元 · ${res.record.constraintCount} 约束），切换或新建草图时不会覆盖。`,
    });
  }, [activeSketchId, doc]);

  const handleSaveSketchAs = useCallback(
    (newName: string) => {
      const res = saveSketchAsCopyInLibrary(doc, newName);
      if (!res.ok) {
        setBanner({
          kind: 'conflict',
          title: '另存为失败',
          detail: '无法写入浏览器本地草图库，请尝试下载 .ecut.json 工程文件。',
        });
        return;
      }
      setSavedSketches(res.library);
      setActiveSketchId(res.record.id);
      setActivePresetId(null);
      setDoc(cloneDocument(res.record.doc));
      setIsDirty(false);
      saveDocumentToStorage(res.record.doc, null, undefined, Date.now(), res.record.id);
      setBanner({
        kind: 'success',
        title: `已另存为新草图：${res.record.name}`,
        detail: '原草图保持不变，当前画布已切换至新保存的副本。',
      });
    },
    [doc]
  );

  const handleRenameDocument = useCallback(
    (nextName: string) => {
      const trimmed = nextName.trim();
      if (!trimmed || trimmed === doc.name) return;
      const updatedDoc = { ...doc, name: trimmed };
      setDoc(updatedDoc);
      if (activeSketchId) {
        const res = renameSketchInLibrary(activeSketchId, trimmed);
        if (res.ok) {
          setSavedSketches(res.library);
          setBanner({
            kind: 'success',
            title: `已重命名为：${trimmed}`,
            detail: '草图库中的对应名称已同步更新。',
          });
          return;
        }
      }
      setIsDirty(true);
    },
    [activeSketchId, doc]
  );

  const handleRenameLibrarySketch = useCallback(
    (sketchId: string, newName: string) => {
      const res = renameSketchInLibrary(sketchId, newName);
      if (!res.ok || !res.record) return;
      setSavedSketches(res.library);
      if (sketchId === activeSketchId) {
        setDoc((prev) => ({ ...prev, name: res.record!.name }));
      }
    },
    [activeSketchId]
  );

  const handleDuplicateLibrarySketch = useCallback((record: SavedSketchRecord) => {
    const res = saveSketchAsCopyInLibrary(record.doc, `${record.name} 副本`);
    if (!res.ok) return;
    setSavedSketches(res.library);
    setBanner({
      kind: 'success',
      title: `已复制草图：${res.record.name}`,
      detail: '可在草图库中随时打开或重命名该副本。',
    });
  }, []);

  const handleDeleteLibrarySketch = useCallback(
    (sketchId: string) => {
      const res = deleteSketchFromLibrary(sketchId);
      if (!res.ok) return;
      setSavedSketches(res.library);
      if (sketchId === activeSketchId) {
        setActiveSketchId(null);
        setIsDirty(true);
      }
    },
    [activeSketchId]
  );

  const handleDownloadProjectFile = useCallback(
    (record?: SavedSketchRecord) => {
      const targetDoc = record ? record.doc : doc;
      const filename = buildProjectFilename(targetDoc.name);
      const payload = serializeProjectFile(targetDoc);
      const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      setBanner({
        kind: 'success',
        title: `已保存参数化工程文件：${filename}`,
        detail: `已无损保存 ${Object.keys(targetDoc.entities).length} 个图元与 ${Object.keys(targetDoc.constraints).length} 项约束，后续可通过顶部「导入」随时恢复编辑。`,
      });
    },
    [doc]
  );

  const handleNewSketch = useCallback(() => {
    const blank = createEmptyDocument('新建零件草图');
    setDoc(blank);
    setHistoryPast([]);
    setHistoryFuture([]);
    setActivePresetId(null);
    setActiveSketchId(null);
    setIsDirty(false);
    setSelectedEntities([]);
    setSelectedPoints([]);
    setEditingGroupId(null);
    setAutoReport(null);
    setConstraintFilter('ALL');
    setDiagnosisActive(false);
    setFocusedDiagnosisIssueId(null);
    setFitTrigger((n) => n + 1);
    setTool('LINE');
    setBanner({
      kind: 'info',
      title: '已新建空白草图',
      detail: '点击顶部草图名称可随时重命名；绘制完成后点击「保存」（Ctrl+S）即可存入我的草图库，或下载 .ecut.json 工程文件备份。',
    });
  }, []);

  const handleImportFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const res = importDrawingFile(file.name, text);
        if (!res.ok || !res.doc) {
          setBanner({
            kind: 'conflict',
            title: '图纸导入失败',
            detail: res.message,
          });
          return;
        }
        commitDoc(res.doc);
        setActivePresetId(null);
        setActiveSketchId(null);
        setSelectedEntities([]);
        setSelectedPoints([]);
        setEditingGroupId(null);
        setAutoReport(null);
        const hasConstraints = Object.keys(res.doc.constraints).length > 0;
        setInspectorTab(file.name.toLowerCase().endsWith('.json') && hasConstraints ? 'constraints' : 'auto');
        setFitTrigger((n) => n + 1);
        setBanner({
          kind: 'success',
          title: `文件已导入：${file.name}`,
          detail: res.message,
        });
      } catch {
        setBanner({
          kind: 'conflict',
          title: '读取文件出错',
          detail: '请检查文件是否损坏或受权限限制。',
        });
      }
    },
    [commitDoc]
  );

  // Execute a document-replacing navigation action (optionally reporting the just-saved draft)
  const executePendingDocAction = useCallback(
    (action: PendingDocumentAction, savedDraftName?: string) => {
      if (action.kind === 'PRESET') {
        handleSelectPreset(action.preset);
        if (savedDraftName) {
          setBanner({
            kind: 'success',
            title: `已保存「${savedDraftName}」，并切换至 ${action.preset.name}`,
            detail: '原草稿已安全存入「我的草图库」，可随时从顶部下拉框或草图库重新打开。',
          });
        }
      } else if (action.kind === 'SAVED_SKETCH') {
        handleOpenSavedSketch(action.record);
        if (savedDraftName) {
          setBanner({
            kind: 'success',
            title: `已保存「${savedDraftName}」，并打开 ${action.record.name}`,
            detail: '原草稿已安全存入「我的草图库」。',
          });
        }
      } else if (action.kind === 'NEW_SKETCH') {
        handleNewSketch();
        if (savedDraftName) {
          setBanner({
            kind: 'success',
            title: `已保存「${savedDraftName}」，并新建空白草图`,
            detail: '原草稿已安全存入「我的草图库」，可随时切换回原图纸继续编辑。',
          });
        }
      } else if (action.kind === 'IMPORT_FILE') {
        void handleImportFile(action.file);
      }
    },
    [handleImportFile, handleNewSketch, handleOpenSavedSketch, handleSelectPreset]
  );

  // Guard every document-replacing action so unsaved drafts are never lost silently
  const requestDocAction = useCallback(
    (action: PendingDocumentAction) => {
      const needsPrompt = shouldPromptUnsavedChanges(
        { doc, isDirty, activeSketchId, activePresetId },
        action
      );
      if (needsPrompt) {
        setPendingDocAction(action);
        return;
      }
      executePendingDocAction(action);
    },
    [activePresetId, activeSketchId, doc, executePendingDocAction, isDirty]
  );

  const handleConfirmSaveAndProceed = useCallback(
    (saveName?: string) => {
      const action = pendingDocAction;
      if (!action) return;
      const docToSave =
        !activeSketchId && saveName?.trim()
          ? { ...doc, name: saveName.trim() }
          : doc;
      const res = saveSketchToLibrary(docToSave, { sketchId: activeSketchId });
      if (!res.ok) {
        setPendingDocAction(null);
        setBanner({
          kind: 'conflict',
          title: '草图保存失败，已取消切换以防丢失',
          detail: '浏览器本地存储空间可能已满或受限，建议先通过顶部「保存 → 保存工程文件 (.ecut.json)」备份。',
        });
        return;
      }
      setSavedSketches(res.library);
      setIsDirty(false);
      setPendingDocAction(null);
      executePendingDocAction(action, res.record.name);
    },
    [activeSketchId, doc, executePendingDocAction, pendingDocAction]
  );

  const handleConfirmDiscardAndProceed = useCallback(() => {
    const action = pendingDocAction;
    if (!action) return;
    setPendingDocAction(null);
    executePendingDocAction(action);
  }, [executePendingDocAction, pendingDocAction]);

  // Helper to verify active layer is editable before drawing new geometry
  const ensureActiveLayerDrawable = useCallback((): LayerId | null => {
    const active = getActiveLayer(doc);
    if (active.locked) {
      setBanner({
        kind: 'conflict',
        title: `当前绘图图层「${active.name}」已锁定`,
        detail: '请先在右侧「图层」面板解锁该图层，或点击切换至其他未锁定图层后再绘图。',
      });
      return null;
    }
    if (!active.visible) {
      setBanner({
        kind: 'conflict',
        title: `当前绘图图层「${active.name}」已隐藏`,
        detail: '为防止绘出不可见图元，请先取消隐藏该图层或切换至其他可见图层后再绘图。',
      });
      return null;
    }
    return active.id;
  }, [doc]);

  // Drawing creation callbacks (automatically assign active layer)
  const handleCreateLine = useCallback(
    (
      p1: { x: number; y: number; existingId?: PointId },
      p2: { x: number; y: number; existingId?: PointId }
    ): PointId | null => {
      const targetLayerId = ensureActiveLayerDrawable();
      if (!targetLayerId) return null;
      const next = cloneDocument(doc);
      const id1 = p1.existingId && next.points[p1.existingId] ? p1.existingId : addPoint(next, p1.x, p1.y);
      const id2 = p2.existingId && next.points[p2.existingId] ? p2.existingId : addPoint(next, p2.x, p2.y);
      if (id1 === id2) return null;
      const line = addLine(next, id1, id2, targetLayerId);
      commitDoc(next);
      setSelectedEntities([line.id]);
      setSelectedPoints([]);
      setBanner(null);
      return id2;
    },
    [commitDoc, doc, ensureActiveLayerDrawable]
  );

  const handleCreateRect = useCallback(
    (x1: number, y1: number, x2: number, y2: number) => {
      const targetLayerId = ensureActiveLayerDrawable();
      if (!targetLayerId) return;
      const { doc: next, entityIds } = addParametricRectangle(doc, x1, y1, x2, y2, targetLayerId);
      commitDoc(next);
      setSelectedEntities(entityIds);
      setSelectedPoints([]);
      setBanner({
        kind: 'info',
        title: '已绘制参数化矩形',
        detail: '已自动附带四边水平/竖直约束；拖拽选中边或矩形内部可整体平移（锁定尺寸），单选单边拖拽可沿法向调整长宽。',
      });
    },
    [commitDoc, doc, ensureActiveLayerDrawable]
  );

  const handleCreateCircle = useCallback(
    (center: { x: number; y: number; existingId?: PointId }, radius: number) => {
      const targetLayerId = ensureActiveLayerDrawable();
      if (!targetLayerId) return;
      const next = cloneDocument(doc);
      const cid =
        center.existingId && next.points[center.existingId]
          ? center.existingId
          : addPoint(next, center.x, center.y);
      const circle = addCircle(next, cid, radius, targetLayerId);
      commitDoc(next);
      setSelectedEntities([circle.id]);
      setSelectedPoints([]);
      setBanner(null);
    },
    [commitDoc, doc, ensureActiveLayerDrawable]
  );

  const handleCreateArc = useCallback(
    (
      center: { x: number; y: number; existingId?: PointId },
      p1: Vec2,
      p2: Vec2,
      radius: number
    ) => {
      const targetLayerId = ensureActiveLayerDrawable();
      if (!targetLayerId) return;
      const next = cloneDocument(doc);
      const cid =
        center.existingId && next.points[center.existingId]
          ? center.existingId
          : addPoint(next, center.x, center.y);
      const pid1 = addPoint(next, p1.x, p1.y);
      const pid2 = addPoint(next, p2.x, p2.y);
      const arc = addArc(next, cid, pid1, pid2, radius, true, targetLayerId);
      commitDoc(next);
      setSelectedEntities([arc.id]);
      setSelectedPoints([]);
      setBanner(null);
    },
    [commitDoc, doc, ensureActiveLayerDrawable]
  );

  // Chamfer & Fillet 2-line pick handler
  const handleCornerToolPick = useCallback(
    (lineId: EntityId) => {
      if (isEntityLocked(doc, lineId)) {
        const layerName = getEntityLayer(doc, lineId).name;
        setBanner({
          kind: 'conflict',
          title: `图元 ${lineId} 所在图层「${layerName}」已锁定`,
          detail: '锁定图层上的直线不可执行倒角或倒圆角修剪，请先解锁对应图层。',
        });
        return;
      }
      if (!chamferFirstLine) {
        setChamferFirstLine(lineId);
        setSelectedEntities([lineId]);
        setBanner({
          kind: 'info',
          title: tool === 'CHAMFER' ? `倒角：已选第一条边 ${lineId}` : `倒圆角：已选第一条边 ${lineId}`,
          detail: '请点击与之相交的第二条直线完成转角加工。',
        });
        return;
      }

      if (chamferFirstLine === lineId) return;

      if (tool === 'CHAMFER') {
        const res = applyChamfer(doc, chamferFirstLine, lineId, chamferSize);
        if (!res.ok) {
          setBanner({
            kind: 'conflict',
            title: '倒角失败',
            detail: res.error ?? '无法在此两条直线间生成倒角。',
            conflictEntities: [chamferFirstLine, lineId],
          });
        } else {
          commitDoc(res.doc);
          setSelectedEntities(res.newEntityId ? [res.newEntityId] : []);
          setBanner({
            kind: 'success',
            title: `倒角完成（C${chamferSize}）`,
            detail: `已修剪 ${chamferFirstLine} 与 ${lineId} 并生成倒角斜边。`,
          });
        }
      } else if (tool === 'FILLET') {
        const res = applyFillet(doc, chamferFirstLine, lineId, filletRadius);
        if (!res.ok) {
          setBanner({
            kind: 'conflict',
            title: '倒圆角失败',
            detail: res.error ?? '无法在此两条直线间生成倒圆角。',
            conflictEntities: [chamferFirstLine, lineId],
          });
        } else {
          commitDoc(res.doc);
          setSelectedEntities(res.newEntityId ? [res.newEntityId] : []);
          setBanner({
            kind: 'success',
            title: `倒圆角完成（R${filletRadius}）`,
            detail: `已修剪 ${chamferFirstLine} 与 ${lineId}，并自动施加相切与半径约束。`,
          });
        }
      }
      setChamferFirstLine(null);
    },
    [chamferFirstLine, chamferSize, commitDoc, doc, filletRadius, tool]
  );

  // Apply constraint (with Over-Constraint Interception!)
  const handleApplyConstraint = useCallback(
    (type: ConstraintType, overrideEntities?: EntityId[], overridePoints?: PointId[]) => {
      const ents = overrideEntities ?? selectedEntities;
      const pts = overridePoints ?? selectedPoints;

      const candidate: Omit<CadConstraint, 'id'> = {
        type,
        entities: [],
      };

      if (type === 'COINCIDENT') {
        candidate.points = pts.slice(0, 2);
      } else if (type === 'FIXED') {
        let targetPid: PointId | undefined = pts[0];
        if (!targetPid && ents[0]) {
          const e = doc.entities[ents[0]];
          if (e?.type === 'LINE') targetPid = e.p1;
          else if (e) targetPid = e.center;
        }
        if (!targetPid || !doc.points[targetPid]) return;
        candidate.points = [targetPid];
        candidate.fixedPos = { x: doc.points[targetPid].x, y: doc.points[targetPid].y };
      } else if (type === 'DISTANCE') {
        if (pts.length === 2) {
          candidate.points = pts.slice(0, 2);
          candidate.value = Number(dist(doc.points[pts[0]], doc.points[pts[1]]).toFixed(1));
        } else if (ents.length === 1 && doc.entities[ents[0]]?.type === 'LINE') {
          const l = doc.entities[ents[0]] as LineEntity;
          candidate.entities = [l.id];
          candidate.value = Number(dist(doc.points[l.p1], doc.points[l.p2]).toFixed(1));
        } else if (ents.length === 2) {
          const e1 = doc.entities[ents[0]];
          const e2 = doc.entities[ents[1]];
          candidate.entities = [ents[0], ents[1]];
          if (e1?.type === 'LINE' && e2?.type === 'LINE') {
            const m2 = {
              x: (doc.points[e2.p1].x + doc.points[e2.p2].x) / 2,
              y: (doc.points[e2.p1].y + doc.points[e2.p2].y) / 2,
            };
            candidate.value = Number(
              Math.abs(pointToLineSignedDist(m2, doc.points[e1.p1], doc.points[e1.p2])).toFixed(1)
            );
          } else if (
            (e1?.type === 'CIRCLE' || e1?.type === 'ARC') &&
            (e2?.type === 'CIRCLE' || e2?.type === 'ARC')
          ) {
            candidate.value = Number(
              dist(doc.points[e1.center], doc.points[e2.center]).toFixed(1)
            );
          }
        }
      } else if (type === 'RADIUS' || type === 'DIAMETER') {
        const e = doc.entities[ents[0]];
        if (!e || (e.type !== 'CIRCLE' && e.type !== 'ARC')) return;
        candidate.entities = [e.id];
        candidate.value = Number(
          (type === 'DIAMETER' ? e.radius * 2 : e.radius).toFixed(1)
        );
      } else if (type === 'ANGLE') {
        const l1 = doc.entities[ents[0]] as LineEntity | undefined;
        const l2 = doc.entities[ents[1]] as LineEntity | undefined;
        if (!l1 || !l2 || l1.type !== 'LINE' || l2.type !== 'LINE') return;
        const a1 = doc.points[l1.p1];
        const a2 = doc.points[l1.p2];
        const b1 = doc.points[l2.p1];
        const b2 = doc.points[l2.p2];
        if (!a1 || !a2 || !b1 || !b2) return;
        const geom = computeSegmentAngleGeometry(a1, a2, b1, b2);
        candidate.entities = [l1.id, l2.id];
        candidate.value = Number(geom.angleDeg.toFixed(1));
        candidate.angleOrient = geom.orient;
      } else if (type === 'SYMMETRIC') {
        const axisLine = ents.find((eid) => doc.entities[eid]?.type === 'LINE');
        if (!axisLine || pts.length < 2) return;
        candidate.entities = [axisLine];
        candidate.points = pts.slice(0, 2);
      } else {
        candidate.entities = ents.slice(0, type === 'HORIZONTAL' || type === 'VERTICAL' ? 1 : 2);
      }

      const res = tryAddConstraint(doc, candidate);
      if (!res.check.allowed) {
        setBanner({
          kind: 'conflict',
          title:
            res.check.kind === 'REDUNDANT'
              ? '过约束拦截：检测到冗余约束'
              : res.check.kind === 'CONTRADICTORY'
                ? '过约束拦截：检测到矛盾约束'
                : '约束目标无效',
          detail: res.check.reason ?? '系统已拦截该约束以防止草图过约束。',
          conflictEntities: res.check.involvedEntityIds,
        });
        return;
      }

      commitDoc(res.doc);
      if (type === 'ANGLE' && res.addedConstraint) {
        setActiveAngleConstraintId(res.addedConstraint.id);
        const analysis = analyzeAngleConstraintVisual(res.doc, res.addedConstraint.id);
        setBanner({
          kind: 'success',
          title: `已添加角度约束：${(res.addedConstraint.value ?? 0).toFixed(1)}°`,
          detail: analysis
            ? `已按实体线段夹角标注（补角 ${analysis.supplementaryDeg.toFixed(1)}° / 反向角 ${analysis.reflexDeg.toFixed(1)}°）。按 ${ANGLE_FLIP_SHORTCUT} 反转补角，Shift+${ANGLE_FLIP_SHORTCUT} 切换反向角。`
            : `求解器已收敛，当前剩余自由度 DOF = ${solveDocument(res.doc).dof}。`,
          angleConstraintId: res.addedConstraint.id,
        });
      } else {
        setBanner({
          kind: 'success',
          title: `已添加约束：${CONSTRAINT_META[type].label}`,
          detail: `求解器已收敛，当前剩余自由度 DOF = ${solveDocument(res.doc).dof}。`,
        });
      }
    },
    [commitDoc, doc, selectedEntities, selectedPoints]
  );

  const handleSwitchAngleMode = useCallback(
    (constraintId: ConstraintId, action: AngleSwitchAction) => {
      const res = switchAngleConstraintMode(doc, constraintId, action);
      if (!res.ok) {
        setBanner({
          kind: 'conflict',
          title: '无法切换角度方向',
          detail: res.error ?? '请确认目标角度标注仍然存在。',
        });
        return;
      }
      commitDoc(res.doc);
      setActiveAngleConstraintId(constraintId);
      const modeName =
        res.nextMode === 'SUPPLEMENTARY'
          ? '补角 (180°-θ)'
          : res.nextMode === 'REFLEX'
            ? '反向角 (360°-θ)'
            : '实体内角';
      setBanner({
        kind: 'success',
        title: `已切换角度标注为${modeName}：${res.previousValue?.toFixed(1)}° → ${res.nextValue?.toFixed(1)}°`,
        detail: `图元几何位置保持不变。按 ${ANGLE_FLIP_SHORTCUT} 可反转补角，Shift+${ANGLE_FLIP_SHORTCUT} 可切换反向角。`,
        angleConstraintId: constraintId,
      });
    },
    [commitDoc, doc]
  );

  const resolveTargetAngleConstraintId = useCallback((): ConstraintId | null => {
    if (hoveredConstraintId && doc.constraints[hoveredConstraintId]?.type === 'ANGLE') {
      return hoveredConstraintId;
    }
    if (selectedEntities.length === 2) {
      const selSet = new Set(selectedEntities);
      const matched = Object.values(doc.constraints).find(
        (c) => c.type === 'ANGLE' && c.entities.length === 2 && c.entities.every((e) => selSet.has(e))
      );
      if (matched) return matched.id;
    }
    if (activeAngleConstraintId && doc.constraints[activeAngleConstraintId]?.type === 'ANGLE') {
      return activeAngleConstraintId;
    }
    const mismatched = findVisualMismatchAngleConstraints(doc);
    if (mismatched.length > 0) {
      return mismatched[0].constraintId;
    }
    const angleList = Object.values(doc.constraints).filter((c) => c.type === 'ANGLE');
    if (angleList.length > 0) {
      return angleList[angleList.length - 1].id;
    }
    return null;
  }, [activeAngleConstraintId, doc, hoveredConstraintId, selectedEntities]);

  const handleCreateGroup = useCallback(() => {
    const res = createEntityGroup(doc, selectedEntities);
    if (!res.ok || !res.group) {
      setBanner({
        kind: 'info',
        title: '无法创建编组',
        detail: res.error ?? '请至少选中 2 个图元后再执行成组。',
      });
      return;
    }
    commitDoc(res.doc);
    setEditingGroupId(null);
    setSelectedEntities(res.group.entityIds);
    setSelectedPoints([]);
    setBanner({
      kind: 'success',
      title: `已成组：${res.group.name}（共 ${res.group.entityIds.length} 个图元）`,
      detail: '成组后点击任意成员即可整体选择与移动；双击编组或在「特征树」点击「编辑」可展开单独编辑组内图元。',
    });
  }, [commitDoc, doc, selectedEntities]);

  const handleUngroupGroup = useCallback(
    (groupId: GroupId) => {
      const res = ungroupEntities(doc, [groupId]);
      if (!res.ok) return;
      commitDoc(res.doc);
      if (editingGroupId === groupId) {
        setEditingGroupId(null);
      }
      setSelectedEntities(res.memberEntityIds ?? []);
      setSelectedPoints([]);
      const removedName = res.removedGroups?.[0]?.name ?? groupId;
      setBanner({
        kind: 'success',
        title: `已解散编组：${removedName}`,
        detail: `已恢复 ${res.memberEntityIds?.length ?? 0} 个图元为独立状态，所有几何与尺寸约束均完整保留。`,
      });
    },
    [commitDoc, doc, editingGroupId]
  );

  const handleUngroupSelection = useCallback(() => {
    if (editingGroupId && doc.groups?.[editingGroupId]) {
      handleUngroupGroup(editingGroupId);
      return;
    }
    const res = ungroupByEntityIds(doc, selectedEntities);
    if (!res.ok) {
      setBanner({
        kind: 'info',
        title: '无法解散编组',
        detail: res.error ?? '请先选中一个编组后再执行解组。',
      });
      return;
    }
    commitDoc(res.doc);
    setEditingGroupId(null);
    setSelectedEntities(res.memberEntityIds ?? selectedEntities);
    setSelectedPoints([]);
    const names = (res.removedGroups ?? []).map((g) => g.name).join('、');
    setBanner({
      kind: 'success',
      title: `已解散编组：${names}`,
      detail: '所有图元已恢复为独立可选状态，几何与尺寸约束均保持不变。',
    });
  }, [commitDoc, doc, editingGroupId, handleUngroupGroup, selectedEntities]);

  const handleRenameGroup = useCallback(
    (groupId: GroupId, name: string) => {
      const res = renameEntityGroup(doc, groupId, name);
      if (!res.ok || !res.group) return;
      commitDoc(res.doc);
      setBanner({
        kind: 'success',
        title: `编组已重命名为：${res.group.name}`,
        detail: '特征树与画布标签已同步更新。',
      });
    },
    [commitDoc, doc]
  );

  const handleEnterGroupEdit = useCallback(
    (groupId: GroupId) => {
      const grp = doc.groups?.[groupId];
      if (!grp) return;
      setTool('SELECT');
      setEditingGroupId(groupId);
      setBanner(null);
    },
    [doc.groups]
  );

  const handleExitGroupEdit = useCallback(() => {
    setEditingGroupId((prevId) => {
      if (prevId && doc.groups?.[prevId]) {
        const members = doc.groups[prevId].entityIds.filter((id) => Boolean(doc.entities[id]));
        setSelectedEntities(members);
        setSelectedPoints([]);
      }
      return null;
    });
    setBanner(null);
  }, [doc.entities, doc.groups]);

  const handleToggleEditGroup = useCallback(
    (groupId: GroupId) => {
      if (editingGroupId === groupId) {
        handleExitGroupEdit();
      } else {
        handleEnterGroupEdit(groupId);
      }
    },
    [editingGroupId, handleEnterGroupEdit, handleExitGroupEdit]
  );

  const handleSelectGroupFromTree = useCallback(
    (groupId: GroupId, multi: boolean) => {
      const grp = doc.groups?.[groupId];
      if (!grp) return;
      if (editingGroupId && editingGroupId !== groupId) {
        setEditingGroupId(null);
      }
      const members = grp.entityIds.filter((id) => Boolean(doc.entities[id]));
      setSelectedEntities((prev) => {
        if (!multi) return members;
        const prevSet = new Set(prev);
        const allSelected = members.every((id) => prevSet.has(id));
        if (allSelected) {
          const memberSet = new Set(members);
          return prev.filter((id) => !memberSet.has(id));
        }
        return Array.from(new Set([...prev, ...members]));
      });
      setSelectedPoints([]);
    },
    [doc.entities, doc.groups, editingGroupId]
  );

  // Global keyboard shortcuts (editing, saving, drafting tools, and context-sensitive geometric constraints)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveSketch();
        return;
      }

      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        if (e.shiftKey) {
          handleUngroupSelection();
        } else {
          handleCreateGroup();
        }
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedEntities.length > 0) {
          e.preventDefault();
          handleDeleteSelected();
        }
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault();
        setShowGuideModal((v) => !v);
        return;
      }

      // Dedicated conflict-free angle direction flip shortcut: I (supplementary) / Shift+I (reflex)
      if (e.key.toLowerCase() === ANGLE_FLIP_SHORTCUT.toLowerCase()) {
        e.preventDefault();
        const targetId = resolveTargetAngleConstraintId();
        if (targetId) {
          handleSwitchAngleMode(targetId, e.shiftKey ? 'REFLEX' : 'SUPPLEMENTARY');
        } else {
          setBanner({
            kind: 'info',
            title: `快捷键 ${ANGLE_FLIP_SHORTCUT}：反转角度标注方向`,
            detail: `当前草图尚无角度标注。请先添加角度标注，再按 ${ANGLE_FLIP_SHORTCUT} 切换补角 (180°-θ)，或按 Shift+${ANGLE_FLIP_SHORTCUT} 切换反向角 (360°-θ)。`,
          });
        }
        return;
      }

      // Dedicated conflict-free construction line toggle shortcut: U
      if (e.key.toLowerCase() === CONSTRUCTION_TOGGLE_SHORTCUT.toLowerCase()) {
        e.preventDefault();
        if (selectedEntities.length === 0) {
          setBanner({
            kind: 'info',
            title: `快捷键 ${CONSTRUCTION_TOGGLE_SHORTCUT}：切换构造线属性`,
            detail: '请先选中一条或多条图元，再按 U 将其切换为点划线构造轴（可用于镜像对称轴）。',
          });
        } else {
          const res = toggleEntitiesConstruction(doc, selectedEntities);
          if (res.ok) {
            commitDoc(res.doc);
            setBanner({
              kind: 'success',
              title: res.construction
                ? `已将 ${res.updatedIds.length} 个图元设为构造线`
                : `已将 ${res.updatedIds.length} 个图元恢复为实体轮廓线`,
              detail: res.construction
                ? '构造线以点划线显示且不参与轮廓裁剪，可直接作为镜像对称轴使用。'
                : '已恢复为普通实体线。',
            });
          }
        }
        return;
      }

      const action = resolveKeyboardShortcut(
        e.key,
        doc,
        selectedEntities,
        selectedPoints,
        tool
      );
      if (action.kind === 'CONSTRAINT') {
        e.preventDefault();
        handleApplyConstraint(action.constraint);
      } else if (action.kind === 'TOOL') {
        e.preventDefault();
        handleSelectTool(action.tool);
      } else if (action.kind === 'HINT') {
        setBanner({
          kind: 'info',
          title: action.title,
          detail: action.detail,
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    commitDoc,
    doc,
    handleApplyConstraint,
    handleCreateGroup,
    handleDeleteSelected,
    handleRedo,
    handleSaveSketch,
    handleSelectTool,
    handleSwitchAngleMode,
    handleUndo,
    handleUngroupSelection,
    resolveTargetAngleConstraintId,
    selectedEntities,
    selectedPoints,
    tool,
  ]);

  // Smart Dimension tool click on canvas
  const handleDimensionToolPick = useCallback(
    (entityId: EntityId) => {
      const e = doc.entities[entityId];
      if (!e) return;

      if (e.type === 'CIRCLE') {
        handleApplyConstraint('DIAMETER', [e.id], []);
        setDimFirstEntity(null);
      } else if (e.type === 'ARC') {
        handleApplyConstraint('RADIUS', [e.id], []);
        setDimFirstEntity(null);
      } else if (e.type === 'LINE') {
        if (!dimFirstEntity) {
          // Clicking a line directly dimensions its length immediately!
          handleApplyConstraint('DISTANCE', [e.id], []);
        } else {
          handleApplyConstraint('DISTANCE', [dimFirstEntity, e.id], []);
          setDimFirstEntity(null);
        }
      }
    },
    [dimFirstEntity, doc.entities, handleApplyConstraint]
  );

  // Live constrained dragging: strictly separates RIGID_MOVE (zero size change) from RESIZE
  const handleDragPoints = useCallback(
    (
      targets: { pointId: PointId; x: number; y: number }[],
      isEnd: boolean,
      mode: DragActionKind = 'VERTEX_RESIZE'
    ) => {
      if (isEnd) {
        fixedDragNotifiedRef.current = false;
        if (dragOriginDocRef.current) {
          const origin = dragOriginDocRef.current;
          dragOriginDocRef.current = null;
          setHistoryPast((past) => [...past.slice(-39), origin]);
          setHistoryFuture([]);
          setIsDirty(true);
        }
        return;
      }
      const currentDoc = latestDocRef.current.doc;
      const unlockedTargets = targets.filter((t) => !isPointLocked(currentDoc, t.pointId));
      if (unlockedTargets.length === 0) return;

      const result = applyDragWithFeedback(currentDoc, unlockedTargets, mode);
      if (result.blockedByFixed) {
        if (!fixedDragNotifiedRef.current) {
          fixedDragNotifiedRef.current = true;
          const fixedLabel = result.blockedByFixed.fixedPointIds.slice(0, 3).join('、');
          const title = fixedLabel
            ? `无法移动：存在固定约束（${fixedLabel}）`
            : '无法移动：所选图元受固定约束锁定';
          setBanner({
            kind: 'info',
            title,
            detail:
              '所选图元关联了固定约束（⚓），位置已锁定；如需移动，请先在右侧「约束」面板删除该约束。',
          });
        }
        return;
      }

      if (!result.moved) return;

      if (!dragOriginDocRef.current) {
        dragOriginDocRef.current = currentDoc;
      }
      latestDocRef.current = { ...latestDocRef.current, doc: result.doc };
      setDoc(result.doc);
    },
    []
  );

  // Dimension value edit handler
  const handleEditDimensionValue = useCallback(
    (constraintId: ConstraintId, newValue: number) => {
      const res = validateDimensionValueChange(doc, constraintId, newValue);
      if (!res.ok || !res.solvedDoc) {
        const c = doc.constraints[constraintId];
        setBanner({
          kind: 'conflict',
          title: '尺寸驱动求解失败',
          detail: res.error ?? '当前尺寸数值与其他几何约束冲突。',
          conflictEntities: c?.entities ?? [],
        });
        return;
      }
      commitDoc(res.solvedDoc);
      setBanner({
        kind: 'success',
        title: `尺寸已更新为 ${newValue.toFixed(1)}`,
        detail: '所有关联图元已按几何约束实时联动更新。',
      });
    },
    [commitDoc, doc]
  );

  // Formula-aware dimension expression editor (supports plain numbers & formulas like "W / 2")
  const handleEditDimensionExpression = useCallback(
    (constraintId: ConstraintId, rawExpr: string) => {
      const res = validateDimensionExpressionChange(doc, constraintId, rawExpr);
      if (!res.ok || !res.solvedDoc) {
        const c = doc.constraints[constraintId];
        setBanner({
          kind: 'conflict',
          title: '尺寸/公式求解失败',
          detail: res.error ?? '当前尺寸表达式与其他几何约束冲突。',
          conflictEntities: c?.entities ?? [],
        });
        return;
      }
      commitDoc(res.solvedDoc);
      const valText = (res.resolvedValue ?? 0).toFixed(1);
      setBanner({
        kind: 'success',
        title: res.formula
          ? `尺寸公式已绑定：=${res.formula}（${valText}）`
          : `尺寸已更新为 ${valText}`,
        detail: res.formula
          ? '后续修改关联参数变量时，该尺寸与草图几何将自动联动求解。'
          : '所有关联图元已按几何约束实时联动更新。',
      });
    },
    [commitDoc, doc]
  );

  // Named sketch parameter upsert (cascades to all dependent parameters & formula dimensions)
  const handleUpsertParameter = useCallback(
    (name: string, expression: string): boolean => {
      const res = validateParameterUpdate(doc, name, expression);
      if (!res.ok || !res.solvedDoc) {
        setBanner({
          kind: 'conflict',
          title: `参数 ${name.trim() || '(未命名)'} 更新失败`,
          detail: res.error ?? '参数表达式无效或引起约束冲突。',
        });
        return false;
      }
      commitDoc(res.solvedDoc);
      setBanner({
        kind: 'success',
        title: `参数 ${name.trim()} = ${expression.trim()}（=${(res.evaluatedValue ?? 0).toFixed(2)}）`,
        detail:
          (res.updatedConstraintCount ?? 0) > 0
            ? `已自动联动重算 ${res.updatedConstraintCount} 项公式驱动尺寸并完成草图求解。`
            : '变量已保存，可在任意驱动尺寸中输入该变量名或公式（如 W/2）。',
      });
      return true;
    },
    [commitDoc, doc]
  );

  const handleDeleteParameter = useCallback(
    (name: string) => {
      if (!doc.parameters?.[name]) return;
      const next = cloneDocument(doc);
      if (next.parameters) {
        delete next.parameters[name];
        if (Object.keys(next.parameters).length === 0) {
          delete next.parameters;
        }
      }
      // Detach any formula referencing the deleted variable while preserving its current numeric value
      for (const c of Object.values(next.constraints)) {
        if (c.formula && new RegExp(`\\b${name}\\b`).test(c.formula)) {
          delete c.formula;
        }
      }
      commitDoc(next);
      setBanner({
        kind: 'info',
        title: `已删除参数变量 ${name}`,
        detail: '引用该变量的尺寸已保持当前数值并解除公式绑定。',
      });
    },
    [commitDoc, doc]
  );

  // High-frequency sketch editing tools: TRIM / EXTEND / OFFSET
  const handleTrimAtPoint = useCallback(
    (pt: Vec2, tolerance: number) => {
      const res = applyTrimAtPoint(doc, pt, tolerance);
      if (!res.ok) {
        setBanner({ kind: 'info', title: '无法修剪', detail: res.message });
        return;
      }
      commitDoc(res.doc);
      setSelectedEntities(res.createdEntityIds);
      setSelectedPoints([]);
      setBanner({ kind: 'success', title: '修剪完成', detail: res.message });
    },
    [commitDoc, doc]
  );

  const handleExtendAtPoint = useCallback(
    (pt: Vec2, tolerance: number) => {
      const res = applyExtendAtPoint(doc, pt, tolerance);
      if (!res.ok) {
        setBanner({ kind: 'info', title: '无法延伸', detail: res.message });
        return;
      }
      commitDoc(res.doc);
      setSelectedEntities(res.createdEntityIds);
      setSelectedPoints([]);
      setBanner({ kind: 'success', title: '延伸完成', detail: res.message });
    },
    [commitDoc, doc]
  );

  const handleOffsetEntity = useCallback(
    (
      entityId: EntityId,
      cursorPt: Vec2,
      distance: number,
      opts: { parametric: boolean; offsetContour: boolean }
    ) => {
      const activeLayer = getActiveLayer(doc);
      const layerId = !activeLayer.locked && activeLayer.visible ? activeLayer.id : undefined;
      const res = applyOffsetEntity(doc, entityId, cursorPt, distance, {
        parametric: opts.parametric,
        offsetContour: opts.offsetContour,
        layerId,
      });
      if (!res.ok) {
        setBanner({ kind: 'conflict', title: '等距偏移失败', detail: res.message });
        return;
      }
      commitDoc(res.doc);
      setSelectedEntities(res.createdEntityIds);
      setSelectedPoints([]);
      setBanner({ kind: 'success', title: '等距偏移完成', detail: res.message });
    },
    [commitDoc, doc]
  );

  // Lightweight CAD command bar executor
  const handleExecuteCommand = useCallback(
    (raw: string): { ok: boolean; message: string } => {
      const env = evaluateDocumentFormulas(doc).env;
      const parsed = parseCadCommand(raw, env, lastCommandPointRef.current);

      switch (parsed.kind) {
        case 'ERROR':
          return { ok: false, message: parsed.error };
        case 'SET_TOOL':
          handleSelectTool(parsed.tool);
          return { ok: true, message: `已切换至「${parsed.label}」工具` };
        case 'SET_OFFSET_DISTANCE':
          setOffsetDistance(parsed.distance);
          handleSelectTool('OFFSET');
          return { ok: true, message: `已切换至等距偏移（间距 ${parsed.distance.toFixed(1)}mm）` };
        case 'SET_FILLET_RADIUS':
          setFilletRadius(parsed.radius);
          handleSelectTool('FILLET');
          return { ok: true, message: `已切换至倒圆角（R=${parsed.radius.toFixed(1)}mm）` };
        case 'SET_CHAMFER_DIST':
          setChamferSize(parsed.distance);
          handleSelectTool('CHAMFER');
          return { ok: true, message: `已切换至倒角（C=${parsed.distance.toFixed(1)}mm）` };
        case 'DRAW_LINE':
          handleCreateLine(parsed.p1, parsed.p2);
          lastCommandPointRef.current = parsed.p2;
          return {
            ok: true,
            message: `已绘制直线 (${parsed.p1.x.toFixed(1)},${parsed.p1.y.toFixed(1)}) → (${parsed.p2.x.toFixed(1)},${parsed.p2.y.toFixed(1)})`,
          };
        case 'DRAW_RECT':
          handleCreateRect(parsed.p1.x, parsed.p1.y, parsed.p2.x, parsed.p2.y);
          lastCommandPointRef.current = parsed.p2;
          return {
            ok: true,
            message: `已绘制参数化矩形 ${Math.abs(parsed.p2.x - parsed.p1.x).toFixed(1)} × ${Math.abs(parsed.p2.y - parsed.p1.y).toFixed(1)} mm`,
          };
        case 'DRAW_CIRCLE':
          handleCreateCircle(parsed.center, parsed.radius);
          lastCommandPointRef.current = parsed.center;
          return {
            ok: true,
            message: `已绘制圆 心(${parsed.center.x.toFixed(1)},${parsed.center.y.toFixed(1)}) Ø${(parsed.radius * 2).toFixed(1)}mm`,
          };
        case 'DRAW_ARC': {
          const sRad = (parsed.startDeg * Math.PI) / 180;
          const eRad = (parsed.endDeg * Math.PI) / 180;
          const p1 = {
            x: parsed.center.x + parsed.radius * Math.cos(sRad),
            y: parsed.center.y + parsed.radius * Math.sin(sRad),
          };
          const p2 = {
            x: parsed.center.x + parsed.radius * Math.cos(eRad),
            y: parsed.center.y + parsed.radius * Math.sin(eRad),
          };
          handleCreateArc(parsed.center, p1, p2, parsed.radius);
          lastCommandPointRef.current = p2;
          return {
            ok: true,
            message: `已绘制圆弧 R${parsed.radius.toFixed(1)}mm (${parsed.startDeg}°→${parsed.endDeg}°)`,
          };
        }
        case 'SET_PARAM': {
          const ok = handleUpsertParameter(parsed.name, parsed.expression);
          return ok
            ? { ok: true, message: `已更新参数 ${parsed.name} = ${parsed.expression}` }
            : { ok: false, message: `参数 ${parsed.name} 更新失败，请检查表达式或约束冲突` };
        }
        case 'SET_DIMENSION': {
          // Find dimensional constraint matching selected entity, or fallback to first dimensional constraint
          const dims = Object.values(doc.constraints).filter(
            (c) => CONSTRAINT_META[c.type].isDimensional
          );
          const matched =
            dims.find((c) => c.entities.some((eid) => selectedEntities.includes(eid))) ?? dims[0];
          if (!matched) {
            return { ok: false, message: '当前没有可修改的驱动尺寸，请先用 D 工具添加尺寸标注。' };
          }
          const res = validateDimensionExpressionChange(doc, matched.id, parsed.expression);
          if (!res.ok || !res.solvedDoc) {
            return { ok: false, message: res.error ?? '尺寸更新失败。' };
          }
          commitDoc(res.solvedDoc);
          return {
            ok: true,
            message: `已将 ${matched.id} 更新为 ${parsed.expression}（${(res.resolvedValue ?? 0).toFixed(1)}）`,
          };
        }
        case 'ACTION': {
          if (parsed.action === 'FIT') {
            setFitTrigger((n) => n + 1);
            return { ok: true, message: '已居中适应画布' };
          }
          if (parsed.action === 'UNDO') {
            handleUndo();
            return { ok: true, message: '已执行撤销' };
          }
          if (parsed.action === 'REDO') {
            handleRedo();
            return { ok: true, message: '已执行重做' };
          }
          if (parsed.action === 'AUTO_CONSTRAIN') {
            const { doc: nextDoc, report } = runAutoConstrain(doc, autoOptions);
            commitDoc(nextDoc);
            setAutoReport(report);
            return { ok: true, message: `自动约束完成：DOF ${report.dofBefore} → ${report.dofAfter}` };
          }
          if (parsed.action === 'EXPORT_DXF') {
            setShowArchiveModal(true);
            return { ok: true, message: '已打开标准 ASCII DXF 导出窗口' };
          }
          if (parsed.action === 'DELETE') {
            handleDeleteSelected();
            return { ok: true, message: '已删除所选图元' };
          }
          return { ok: false, message: '未支持的操作' };
        }
      }
    },
    [
      autoOptions,
      commitDoc,
      doc,
      handleCreateArc,
      handleCreateCircle,
      handleCreateLine,
      handleCreateRect,
      handleDeleteSelected,
      handleRedo,
      handleSelectTool,
      handleUndo,
      handleUpsertParameter,
      selectedEntities,
    ]
  );

  // Auto-Constrain execution
  const handleRunAutoConstrain = useCallback(() => {
    if (Object.keys(doc.entities).length === 0) {
      setBanner({
        kind: 'info',
        title: '画布暂无图元',
        detail: '请先绘制图形，或导入 DWG / PDF / DXF 图纸后再执行自动约束。',
      });
      return;
    }
    const { doc: nextDoc, report } = runAutoConstrain(doc, autoOptions);
    commitDoc(nextDoc);
    setAutoReport(report);
    setInspectorTab('auto');
    setBanner({
      kind: 'success',
      title: `自动约束完成：自由度 ${report.dofBefore} → ${report.dofAfter}`,
      detail: `自动添加 ${report.geometricConstraintsAdded} 项几何约束与 ${report.dimensionsAdded} 项关键尺寸，拦截 ${report.redundantSkipped} 项冗余约束，约减少 ${report.dimensionsSaved} 项手动尺寸标注。`,
    });
  }, [autoOptions, commitDoc, doc]);

  // Scale calibration
  const handleScaleDocument = useCallback(
    (factor: number) => {
      const next = scaleDocument(doc, factor);
      commitDoc(next);
      setFitTrigger((n) => n + 1);
      setBanner({
        kind: 'success',
        title: `整体比例校准完成（×${factor.toFixed(3)}）`,
        detail: '已同步修正所有图元坐标、圆半径与尺寸标注。',
      });
    },
    [commitDoc, doc]
  );

  const handleDeleteConstraint = useCallback(
    (cid: ConstraintId) => {
      commitDoc(deleteConstraintFromDoc(doc, cid));
      setBanner(null);
    },
    [commitDoc, doc]
  );

  const handleDeleteEntity = useCallback(
    (eid: EntityId) => {
      if (isEntityLocked(doc, eid)) {
        const layerName = getEntityLayer(doc, eid).name;
        setBanner({
          kind: 'conflict',
          title: `图元 ${eid} 所在图层「${layerName}」已锁定`,
          detail: '请先在「图层」面板解锁该图层后再删除图元。',
        });
        return;
      }
      commitDoc(deleteEntitiesFromDoc(doc, [eid]));
      setSelectedEntities((prev) => prev.filter((id) => id !== eid));
      setBanner(null);
    },
    [commitDoc, doc]
  );

  const handleSelectEntityFromTree = useCallback(
    (id: EntityId, multi: boolean) => {
      if (!isEntityVisible(doc, id)) {
        const layerName = getEntityLayer(doc, id).name;
        setBanner({
          kind: 'info',
          title: `图元 ${id} 所在图层「${layerName}」当前已隐藏`,
          detail: '请在「图层」面板重新显示该图层后再在画布上选中编辑。',
        });
        return;
      }
      setSelectedEntities((prev) =>
        multi ? (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]) : [id]
      );
      setSelectedPoints([]);
    },
    [doc]
  );

  const handleRunDiagnosis = useCallback(() => {
    setDiagnosisActive(true);
    setFocusedDiagnosisIssueId(null);
    if (constraintFilter !== 'ALL') {
      setConstraintFilter('ALL');
    }
  }, [constraintFilter]);

  const handleQuickApplyConstraint = useCallback(
    (candidate: Omit<CadConstraint, 'id'>) => {
      const res = tryAddConstraint(doc, candidate);
      if (!res.check.allowed) {
        setBanner({
          kind: 'conflict',
          title: '约束未应用',
          detail: res.check.reason ?? '该约束已被过约束检测拦截。',
          conflictEntities: res.check.involvedEntityIds,
        });
        return;
      }
      commitDoc(res.doc);
      setFocusedDiagnosisIssueId(null);
      if (candidate.type === 'ANGLE' && res.addedConstraint) {
        setActiveAngleConstraintId(res.addedConstraint.id);
        const analysis = analyzeAngleConstraintVisual(res.doc, res.addedConstraint.id);
        setBanner({
          kind: 'success',
          title: `已补充角度约束：${(res.addedConstraint.value ?? 0).toFixed(1)}°`,
          detail: analysis
            ? `补角 ${analysis.supplementaryDeg.toFixed(1)}° / 反向角 ${analysis.reflexDeg.toFixed(1)}°。按 ${ANGLE_FLIP_SHORTCUT} 可反转补角，Shift+${ANGLE_FLIP_SHORTCUT} 切换反向角。`
            : `求解器已更新，当前剩余自由度 DOF = ${solveDocument(res.doc).dof}。`,
          angleConstraintId: res.addedConstraint.id,
        });
      } else {
        setBanner({
          kind: 'success',
          title: `已补充约束：${CONSTRAINT_META[candidate.type].label}`,
          detail: `求解器已更新，当前剩余自由度 DOF = ${solveDocument(res.doc).dof}。`,
        });
      }
    },
    [commitDoc, doc]
  );

  const handleApplyBoolean = useCallback(
    (contourA: ClosedContour, contourB: ClosedContour, op: BooleanOpType) => {
      const res = applyBooleanOperation(doc, contourA, contourB, op);
      if (!res.ok || !res.doc) {
        setBanner({
          kind: 'conflict',
          title: '布尔运算未执行',
          detail: res.error ?? '请确认所选的两个封闭轮廓存在有效重叠区域。',
        });
        return;
      }
      commitDoc(res.doc);
      setSelectedEntities(res.addedEntityIds);
      setSelectedPoints([]);
      setBanner({
        kind: 'success',
        title: res.summary,
        detail: '已保留完整撤销历史（Ctrl+Z 可回退），可点击顶部「一键自动约束」对新轮廓进行参数化约束。',
      });
    },
    [commitDoc, doc]
  );

  const handleRotateEntities = useCallback(
    (opts: { entityIds: EntityId[]; pivot: Vec2; angleDeg: number; pivotLabel?: string }) => {
      const editableIds = opts.entityIds.filter(
        (id) => isEntityVisible(doc, id) && !isEntityLocked(doc, id)
      );
      if (editableIds.length === 0) {
        setBanner({
          kind: 'conflict',
          title: '旋转未执行：目标图元所在图层已锁定或隐藏',
          detail: '请先在右侧「图层」面板解锁或显示对应图层后再执行旋转。',
        });
        return;
      }
      const res = rotateSketchEntities(doc, {
        entityIds: editableIds,
        pivot: opts.pivot,
        angleDeg: opts.angleDeg,
      });
      if (!res.ok) {
        setBanner({
          kind: 'conflict',
          title: '旋转未执行',
          detail: res.error ?? '无法旋转所选图元。',
        });
        return;
      }
      if (res.rotatedPointCount === 0) {
        setBanner({
          kind: 'info',
          title: '旋转角度为 0°',
          detail: '图元位置未发生变化。',
        });
        return;
      }
      commitDoc(res.doc);
      const sign = opts.angleDeg > 0 ? '+' : '';
      const angleStr = `${sign}${Number(opts.angleDeg.toFixed(1))}°`;
      const pivotDesc = opts.pivotLabel
        ? `${opts.pivotLabel} (${opts.pivot.x.toFixed(1)}, ${opts.pivot.y.toFixed(1)})`
        : `(${opts.pivot.x.toFixed(1)}, ${opts.pivot.y.toFixed(1)})`;

      let constraintNote = '所有几何尺寸与相对约束均已保持。';
      if (res.hvSwappedCount > 0) {
        constraintNote = `已自动将 ${res.hvSwappedCount} 项水平/竖直约束互换，继续保持完全约束。`;
      } else if (res.hvConvertedFrom > 0) {
        constraintNote =
          res.relativeAddedCount > 0
            ? `已自动将 ${res.hvConvertedFrom} 项绝对水平/竖直约束转为 ${res.relativeAddedCount} 项相对平行/垂直约束，零件刚性形状保持不变。`
            : `已释放 ${res.hvConvertedFrom} 项绝对水平/竖直约束以允许任意角度旋转。`;
      }

      setBanner({
        kind: 'success',
        title: `已绕 ${pivotDesc} 旋转 ${angleStr}（共 ${res.rotatedEntityCount} 个图元）`,
        detail: `${constraintNote} 按 Ctrl+Z 可撤销。`,
      });
    },
    [commitDoc, doc]
  );

  const handleToggleConstruction = useCallback(() => {
    const editable = selectedEntities.filter((id) => !isEntityLocked(doc, id));
    if (selectedEntities.length > 0 && editable.length === 0) {
      setBanner({
        kind: 'conflict',
        title: '所选图元均位于已锁定图层',
        detail: '请先在右侧「图层」面板解锁对应图层后再切换构造线属性。',
      });
      return;
    }
    const res = toggleEntitiesConstruction(doc, editable);
    if (!res.ok) {
      setBanner({
        kind: 'info',
        title: '请先选择图元',
        detail: res.error ?? '请先在画布上选中直线或图元，再切换构造线属性。',
      });
      return;
    }
    commitDoc(res.doc);
    setBanner({
      kind: 'success',
      title: res.construction
        ? `已将 ${res.updatedIds.length} 个图元设为构造线`
        : `已将 ${res.updatedIds.length} 个图元恢复为实体轮廓线`,
      detail: res.construction
        ? '构造线以点划线显示，可在镜像工具 (W) 中直接指定为对称轴。'
        : '已恢复为普通实体轮廓线。',
    });
  }, [commitDoc, doc, selectedEntities]);

  const handleCreateMirrorAxis = useCallback(
    (orientation: 'VERTICAL' | 'HORIZONTAL', targetEntityIds: EntityId[]): EntityId | null => {
      const res = createQuickMirrorAxis(doc, orientation, targetEntityIds);
      commitDoc(res.doc);
      setBanner({
        kind: 'info',
        title: `已生成${orientation === 'VERTICAL' ? '竖直' : '水平'}构造对称轴 ${res.axisLineId}`,
        detail: '构造轴端点已自动固定，现可直接查看镜像预览并按 Enter 执行镜像。',
      });
      return res.axisLineId;
    },
    [commitDoc, doc]
  );

  const handleMirrorEntities = useCallback(
    (opts: { entityIds: EntityId[]; axisLineId: EntityId; createSymmetryConstraints: boolean }) => {
      const res = mirrorSketchEntities(doc, opts);
      if (!res.ok) {
        setBanner({
          kind: 'conflict',
          title: '镜像未执行',
          detail: res.error ?? '请确认已选择有效图元与对称轴直线。',
        });
        return;
      }
      commitDoc(res.doc);
      setSelectedEntities(res.mirroredEntityIds);
      setSelectedPoints([]);
      const symCount = res.symmetryConstraintIds.length;
      const eqCount = res.equalConstraintIds.length;
      const constraintSummary = opts.createSymmetryConstraints
        ? `已自动添加 ${symCount} 项对称约束${eqCount > 0 ? `与 ${eqCount} 项等径约束` : ''}${res.fusedAxisPointCount > 0 ? `，并合并 ${res.fusedAxisPointCount} 个轴上公共顶点` : ''}，修改一侧尺寸时另一侧实时联动。`
        : '已生成独立镜像副本（未附加对称约束）。';
      setBanner({
        kind: 'success',
        title: `参数化镜像完成：沿构造轴 ${res.axisLineId} 生成 ${res.mirroredEntityIds.length} 个镜像图元`,
        detail: `${constraintSummary} 当前剩余自由度 DOF = ${solveDocument(res.doc).dof}。`,
      });
    },
    [commitDoc, doc]
  );

  const handleApplyRectangularArray = useCallback(
    (opts: {
      entityIds: EntityId[];
      rows: number;
      cols: number;
      rowSpacing: number;
      colSpacing: number;
      createConstraints: boolean;
    }) => {
      const res = createRectangularArray(doc, opts);
      if (!res.ok || !res.group) {
        setBanner({
          kind: 'conflict',
          title: '矩阵阵列未执行',
          detail: res.error ?? '请检查所选图元与阵列行列/间距参数。',
        });
        return;
      }
      commitDoc(res.doc);
      setEditingGroupId(null);
      setSelectedEntities(res.group.entityIds);
      setSelectedPoints([]);
      setTool('SELECT');
      setInspectorTab('entities');
      const offsetCount = res.offsetConstraintIds.length;
      const eqCount = res.equalConstraintIds.length;
      const constraintNote = opts.createConstraints
        ? `已自动添加 ${offsetCount} 项位置偏移约束${eqCount > 0 ? `与 ${eqCount} 项等径约束` : ''}，可在右侧「特征树」中直接调整 X/Y 间距或展开编辑。`
        : '已生成独立阵列组合（未附加位置偏移约束）。';
      setBanner({
        kind: 'success',
        title: `矩阵阵列完成：已生成「${res.group.name}」（共 ${res.group.entityIds.length} 个图元）`,
        detail: `${constraintNote} 当前剩余自由度 DOF = ${solveDocument(res.doc).dof}。`,
      });
    },
    [commitDoc, doc]
  );

  const handleUpdateArraySpacing = useCallback(
    (groupId: GroupId, colSpacing: number, rowSpacing: number) => {
      const res = updateRectangularArraySpacing(doc, groupId, colSpacing, rowSpacing);
      if (!res.ok || !res.group) {
        setBanner({
          kind: 'conflict',
          title: '阵列间距更新失败',
          detail: res.error ?? '无法更新该阵列组合的间距。',
        });
        return;
      }
      commitDoc(res.doc);
      setBanner({
        kind: 'success',
        title: `已更新「${res.group.name}」间距：X ${colSpacing} mm / Y ${rowSpacing} mm`,
        detail: `已同步驱动 ${res.updatedConstraintCount} 项位置偏移约束并完成求解。`,
      });
    },
    [commitDoc, doc]
  );

  // Layer System Handlers
  const handleSetActiveLayer = useCallback(
    (layerId: LayerId) => {
      const res = setActiveLayer(doc, layerId);
      if (!res.ok || !res.layer) return;
      commitDoc(res.doc);
      setBanner({
        kind: 'info',
        title: `已切换当前绘图图层：${res.layer.name}`,
        detail: '后续新建的直线、矩形、圆与圆弧将自动归类至此图层。',
      });
    },
    [commitDoc, doc]
  );

  const handleCreateLayer = useCallback(
    (opts: { name: string; color: string; lineStyle: LayerLineStyle }): boolean => {
      const res = createLayer(doc, opts);
      if (!res.ok || !res.layer) {
        setBanner({
          kind: 'conflict',
          title: '无法创建图层',
          detail: res.error ?? '请检查图层名称是否重复或为空。',
        });
        return false;
      }
      commitDoc(res.doc);
      setBanner({
        kind: 'success',
        title: `已新建图层：${res.layer.name}`,
        detail: '点击该图层即可设为当前绘图层，或选中图元后点击「移入」将其归类至此图层。',
      });
      return true;
    },
    [commitDoc, doc]
  );

  const handleUpdateLayer = useCallback(
    (
      layerId: LayerId,
      patch: Partial<Pick<CadLayer, 'name' | 'color' | 'lineStyle' | 'visible' | 'locked'>>
    ) => {
      const res = updateLayer(doc, layerId, patch);
      if (!res.ok || !res.layer) {
        setBanner({
          kind: 'conflict',
          title: '无法更新图层属性',
          detail: res.error ?? '请检查图层名称是否重复。',
        });
        return;
      }
      commitDoc(res.doc);
    },
    [commitDoc, doc]
  );

  const handleToggleLayerVisibility = useCallback(
    (layerId: LayerId) => {
      const res = toggleLayerVisibility(doc, layerId);
      if (!res.ok || !res.layer) return;
      commitDoc(res.doc);
      if (!res.layer.visible) {
        const hiddenIds = new Set(getEntityIdsOnLayer(res.doc, layerId));
        setSelectedEntities((prev) => prev.filter((id) => !hiddenIds.has(id)));
        setSelectedPoints([]);
      }
      setBanner({
        kind: 'info',
        title: res.layer.visible
          ? `已显示图层：${res.layer.name}`
          : `已隐藏图层：${res.layer.name}`,
        detail: res.layer.visible
          ? '该图层上的图元与标注已恢复显示。'
          : '已暂时隐藏该图层图元与标注（几何约束关系完整保留，可随时重新显示）。',
      });
    },
    [commitDoc, doc]
  );

  const handleToggleLayerLock = useCallback(
    (layerId: LayerId) => {
      const res = toggleLayerLock(doc, layerId);
      if (!res.ok || !res.layer) return;
      commitDoc(res.doc);
      if (res.layer.locked) {
        const lockedIds = new Set(getEntityIdsOnLayer(res.doc, layerId));
        setSelectedEntities((prev) => prev.filter((id) => !lockedIds.has(id)));
        setSelectedPoints([]);
      }
      setBanner({
        kind: 'info',
        title: res.layer.locked
          ? `已锁定图层：${res.layer.name}`
          : `已解锁图层：${res.layer.name}`,
        detail: res.layer.locked
          ? '该图层图元保留可见并支持端点捕捉参考，已禁止拖拽、旋转与删除。'
          : '该图层已恢复自由选择与编辑。',
      });
    },
    [commitDoc, doc]
  );

  const handleDeleteLayer = useCallback(
    (layerId: LayerId) => {
      const res = deleteLayer(doc, layerId);
      if (!res.ok || !res.deletedLayer) {
        setBanner({
          kind: 'conflict',
          title: '无法删除图层',
          detail: res.error ?? '该图层不可删除。',
        });
        return;
      }
      commitDoc(res.doc);
      setBanner({
        kind: 'success',
        title: `已删除图层：${res.deletedLayer.name}`,
        detail:
          res.reassignedCount > 0
            ? `原属该图层的 ${res.reassignedCount} 个图元已自动迁移至默认「轮廓线」图层，约束保持不变。`
            : '该空图层已移除。',
      });
    },
    [commitDoc, doc]
  );

  const handleAssignEntitiesToLayer = useCallback(
    (entityIds: EntityId[], targetLayerId: LayerId) => {
      const res = assignEntitiesToLayer(doc, entityIds, targetLayerId);
      if (!res.ok || !res.targetLayer) {
        setBanner({
          kind: 'conflict',
          title: '图层分配失败',
          detail: res.error ?? '无法将所选图元移入目标图层。',
        });
        return;
      }
      commitDoc(res.doc);
      if (!res.targetLayer.visible) {
        const movedSet = new Set(res.movedIds);
        setSelectedEntities((prev) => prev.filter((id) => !movedSet.has(id)));
      }
      setBanner({
        kind: 'success',
        title: `已将 ${res.movedIds.length} 个图元指定至图层「${res.targetLayer.name}」`,
        detail:
          res.skippedLockedIds.length > 0
            ? `已自动跳过 ${res.skippedLockedIds.length} 个位于已锁定图层的图元。`
            : !res.targetLayer.visible
              ? '目标图层当前处于隐藏状态，可在「图层」面板随时恢复显示。'
              : '画布线型与颜色已同步更新。',
      });
    },
    [commitDoc, doc]
  );

  const handleShowAllLayers = useCallback(() => {
    let next = doc;
    let changed = 0;
    for (const layer of getDocumentLayers(doc)) {
      if (!layer.visible) {
        const res = updateLayer(next, layer.id, { visible: true });
        if (res.ok) {
          next = res.doc;
          changed++;
        }
      }
    }
    if (changed > 0) {
      commitDoc(next);
      setBanner({
        kind: 'success',
        title: `已恢复显示全部 ${changed} 个隐藏图层`,
        detail: '所有图元与标注现均可见。',
      });
    }
  }, [commitDoc, doc]);

  const handleUnlockAllLayers = useCallback(() => {
    let next = doc;
    let changed = 0;
    for (const layer of getDocumentLayers(doc)) {
      if (layer.locked) {
        const res = updateLayer(next, layer.id, { locked: false });
        if (res.ok) {
          next = res.doc;
          changed++;
        }
      }
    }
    if (changed > 0) {
      commitDoc(next);
      setBanner({
        kind: 'success',
        title: `已解锁全部 ${changed} 个锁定图层`,
        detail: '所有图层现已恢复正常选择与编辑。',
      });
    }
  }, [commitDoc, doc]);

  const handleLockedEntityAttempt = useCallback((entityId: EntityId, layerName: string) => {
    setBanner({
      kind: 'info',
      title: `图元 ${entityId} 所在图层「${layerName}」已锁定`,
      detail: '锁定图层不可直接拖拽、删除或编辑；如需修改，请点击右侧「图层」面板解锁。',
    });
  }, []);

  return (
    <div className="h-screen w-screen flex flex-col bg-slate-50 text-slate-900 overflow-hidden">
      <TopBar
        documentName={doc.name}
        activePresetId={activePresetId}
        activeSketchId={activeSketchId}
        savedSketches={savedSketches}
        isDirty={isDirty}
        onSelectPreset={(preset) => requestDocAction({ kind: 'PRESET', preset })}
        onSelectSavedSketch={(record) => requestDocAction({ kind: 'SAVED_SKETCH', record })}
        onOpenSketchLibrary={() => setShowLibraryModal(true)}
        onRenameDocument={handleRenameDocument}
        onNewSketch={() => requestDocAction({ kind: 'NEW_SKETCH' })}
        onSaveSketch={handleSaveSketch}
        onSaveSketchAs={handleSaveSketchAs}
        onDownloadProjectFile={() => handleDownloadProjectFile()}
        onImportFile={(file) => requestDocAction({ kind: 'IMPORT_FILE', file })}
        onOpenExportModal={() => setShowArchiveModal(true)}
        onRunAutoConstrain={handleRunAutoConstrain}
        onOpenGuide={() => setShowGuideModal(true)}
      />

      <ConstraintRibbon
        doc={doc}
        tool={tool}
        selectedEntities={selectedEntities}
        selectedPoints={selectedPoints}
        editingGroupId={editingGroupId}
        chamferSize={chamferSize}
        filletRadius={filletRadius}
        onChangeChamferSize={setChamferSize}
        onChangeFilletRadius={setFilletRadius}
        onApplyConstraint={(t) => handleApplyConstraint(t)}
        onEnterMirrorMode={() => handleSelectTool('MIRROR')}
        onToggleConstruction={handleToggleConstruction}
        onCreateGroup={handleCreateGroup}
        onUngroup={handleUngroupSelection}
        onToggleEditGroup={handleToggleEditGroup}
        onClearSelection={() => {
          setSelectedEntities([]);
          setSelectedPoints([]);
          setChamferFirstLine(null);
        }}
      />

      <main className="flex-1 flex min-h-0 overflow-hidden relative">
        <ToolRail
          tool={tool}
          onSelectTool={handleSelectTool}
          canUndo={historyPast.length > 0}
          canRedo={historyFuture.length > 0}
          hasSelection={selectedEntities.length > 0}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onDeleteSelected={handleDeleteSelected}
        />

        <div className="flex-1 flex flex-col relative min-w-0 min-h-0">
          {/* Auto-Fading Top Feedback Toast */}
          {banner && (
            <StatusToast
              banner={banner}
              doc={doc}
              onSwitchAngleMode={handleSwitchAngleMode}
              onDismiss={() => setBanner(null)}
            />
          )}

          <CadCanvas
            doc={doc}
            solveResult={solveResult}
            tool={tool}
            dofViewEnabled={dofViewEnabled}
            onToggleDofView={() => setDofViewEnabled((v) => !v)}
            constraintFilter={constraintFilter}
            onChangeConstraintFilter={setConstraintFilter}
            selectedEntities={selectedEntities}
            selectedPoints={selectedPoints}
            conflictEntityIds={banner?.conflictEntities ?? []}
            diagnosticEntityIds={diagnosticHighlight.entityIds}
            diagnosticPointIds={diagnosticHighlight.pointIds}
            hoveredConstraintId={hoveredConstraintId}
            onHoverConstraint={setHoveredConstraintId}
            fitTrigger={fitTrigger}
            chamferFirstLine={chamferFirstLine}
            onSelectEntities={(ents, pts) => {
              setSelectedEntities(ents);
              setSelectedPoints(pts ?? []);
              if (banner?.kind === 'conflict') setBanner(null);
            }}
            onCreateLine={handleCreateLine}
            onCreateRect={handleCreateRect}
            onCreateCircle={handleCreateCircle}
            onCreateArc={handleCreateArc}
            onCornerToolPick={handleCornerToolPick}
            onDimensionToolPick={handleDimensionToolPick}
            onDragPoints={handleDragPoints}
            onEditDimensionValue={handleEditDimensionValue}
            onEditDimensionExpression={handleEditDimensionExpression}
            onSwitchAngleMode={handleSwitchAngleMode}
            onApplySmartConstraint={handleQuickApplyConstraint}
            offsetDistance={offsetDistance}
            onChangeOffsetDistance={setOffsetDistance}
            onTrimAtPoint={handleTrimAtPoint}
            onExtendAtPoint={handleExtendAtPoint}
            onOffsetEntity={handleOffsetEntity}
            onExecuteCommand={handleExecuteCommand}
            booleanOp={booleanOp}
            onChangeBooleanOp={setBooleanOp}
            booleanLivePreview={booleanLivePreview}
            onToggleBooleanLivePreview={() => setBooleanLivePreview((v) => !v)}
            onApplyBoolean={handleApplyBoolean}
            onRotateEntities={handleRotateEntities}
            onMirrorEntities={handleMirrorEntities}
            onCreateMirrorAxis={handleCreateMirrorAxis}
            onApplyRectangularArray={handleApplyRectangularArray}
            editingGroupId={editingGroupId}
            onEnterGroupEdit={handleEnterGroupEdit}
            onExitGroupEdit={handleExitGroupEdit}
            onUngroupGroup={handleUngroupGroup}
            onRenameGroup={handleRenameGroup}
            onOpenLayersTab={() => setInspectorTab('layers')}
            onLockedEntityAttempt={handleLockedEntityAttempt}
            onExitToSelect={() => handleSelectTool('SELECT')}
          />
        </div>

        <InspectorPanel
          doc={doc}
          solveResult={solveResult}
          activeTab={inspectorTab}
          onChangeTab={setInspectorTab}
          selectedEntities={selectedEntities}
          editingGroupId={editingGroupId}
          constraintFilter={constraintFilter}
          onChangeConstraintFilter={setConstraintFilter}
          hoveredConstraintId={hoveredConstraintId}
          onHoverConstraint={setHoveredConstraintId}
          onSelectEntity={handleSelectEntityFromTree}
          onCreateGroup={handleCreateGroup}
          onSelectGroup={handleSelectGroupFromTree}
          onEnterGroupEdit={handleEnterGroupEdit}
          onExitGroupEdit={handleExitGroupEdit}
          onUngroupGroup={handleUngroupGroup}
          onRenameGroup={handleRenameGroup}
          onUpdateArraySpacing={handleUpdateArraySpacing}
          onDeleteConstraint={handleDeleteConstraint}
          onDeleteEntity={handleDeleteEntity}
          onEditDimensionValue={handleEditDimensionValue}
          onEditDimensionExpression={handleEditDimensionExpression}
          onUpsertParameter={handleUpsertParameter}
          onDeleteParameter={handleDeleteParameter}
          onSwitchAngleMode={handleSwitchAngleMode}
          autoOptions={autoOptions}
          onChangeAutoOptions={setAutoOptions}
          autoReport={autoReport}
          onRunAutoConstrain={handleRunAutoConstrain}
          onScaleDocument={handleScaleDocument}
          onImportFile={(file) => requestDocAction({ kind: 'IMPORT_FILE', file })}
          onSelectPreset={(preset) => requestDocAction({ kind: 'PRESET', preset })}
          onOpenSchemaModal={() => setShowSchemaModal(true)}
          diagnosisReport={diagnosisReport}
          focusedDiagnosisIssueId={focusedDiagnosisIssueId}
          onRunDiagnosis={handleRunDiagnosis}
          onCloseDiagnosis={() => {
            setDiagnosisActive(false);
            setFocusedDiagnosisIssueId(null);
          }}
          onHoverDiagnosisIssue={setFocusedDiagnosisIssueId}
          onQuickApplyConstraint={handleQuickApplyConstraint}
          onSetActiveLayer={handleSetActiveLayer}
          onCreateLayer={handleCreateLayer}
          onUpdateLayer={handleUpdateLayer}
          onToggleLayerVisibility={handleToggleLayerVisibility}
          onToggleLayerLock={handleToggleLayerLock}
          onDeleteLayer={handleDeleteLayer}
          onAssignEntitiesToLayer={handleAssignEntitiesToLayer}
          onShowAllLayers={handleShowAllLayers}
          onUnlockAllLayers={handleUnlockAllLayers}
        />
      </main>

      {showSchemaModal && (
        <SchemaModal doc={doc} onClose={() => setShowSchemaModal(false)} />
      )}
      {showGuideModal && (
        <GuideModal
          onClose={() => setShowGuideModal(false)}
          onSelectTool={(nextTool) => {
            handleSelectTool(nextTool);
            setShowGuideModal(false);
          }}
        />
      )}
      {showLibraryModal && (
        <SketchLibraryModal
          sketches={savedSketches}
          activeSketchId={activeSketchId}
          currentDocName={doc.name}
          isDirty={isDirty}
          onClose={() => setShowLibraryModal(false)}
          onOpenSketch={(record) => requestDocAction({ kind: 'SAVED_SKETCH', record })}
          onSaveCurrent={handleSaveSketch}
          onSaveAsCopy={handleSaveSketchAs}
          onRenameSketch={handleRenameLibrarySketch}
          onDuplicateSketch={handleDuplicateLibrarySketch}
          onDeleteSketch={handleDeleteLibrarySketch}
          onDownloadProjectFile={handleDownloadProjectFile}
        />
      )}
      {showArchiveModal && (
        <ArchiveExportModal
          doc={doc}
          solveResult={solveResult}
          onClose={() => setShowArchiveModal(false)}
          onExportComplete={(formatLabel, filename, summaryDetail) => {
            setBanner({
              kind: 'success',
              title: `已导出 ${formatLabel}：${filename}`,
              detail:
                summaryDetail ??
                `已生成文件 ${filename}，包含 ${Object.keys(doc.entities).length} 项图元与 ${Object.keys(doc.constraints).length} 项参数化约束。`,
            });
          }}
        />
      )}
      {pendingDocAction && (
        <UnsavedChangesModal
          currentDocName={doc.name}
          entityCount={Object.keys(doc.entities).length}
          constraintCount={Object.keys(doc.constraints).length}
          isExistingSavedSketch={activeSketchId !== null}
          pendingAction={pendingDocAction}
          onSaveAndProceed={handleConfirmSaveAndProceed}
          onDiscardAndProceed={handleConfirmDiscardAndProceed}
          onCancel={() => setPendingDocAction(null)}
        />
      )}
    </div>
  );
}
