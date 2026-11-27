import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  FileCode2,
  FilePlus2,
  FolderKanban,
  FolderOpen,
  HelpCircle,
  Pencil,
  Save,
  Sparkles,
} from 'lucide-react';
import { PRESET_BLUEPRINTS, PresetBlueprint } from '../cad/importer';
import { SavedSketchRecord } from '../cad/storage';
import { ECutCadLogo } from './ECutCadLogo';

interface TopBarProps {
  documentName: string;
  activePresetId: string | null;
  activeSketchId: string | null;
  savedSketches: SavedSketchRecord[];
  isDirty: boolean;
  onSelectPreset: (preset: PresetBlueprint) => void;
  onSelectSavedSketch: (record: SavedSketchRecord) => void;
  onOpenSketchLibrary: () => void;
  onRenameDocument: (nextName: string) => void;
  onNewSketch: () => void;
  onSaveSketch: () => void;
  onSaveSketchAs: (name: string) => void;
  onDownloadProjectFile: () => void;
  onImportFile: (file: File) => void;
  onOpenExportModal: () => void;
  onRunAutoConstrain: () => void;
  onOpenGuide: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  documentName,
  activePresetId,
  activeSketchId,
  savedSketches,
  isDirty,
  onSelectPreset,
  onSelectSavedSketch,
  onOpenSketchLibrary,
  onRenameDocument,
  onNewSketch,
  onSaveSketch,
  onSaveSketchAs,
  onDownloadProjectFile,
  onImportFile,
  onOpenExportModal,
  onRunAutoConstrain,
  onOpenGuide,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const saveMenuRef = useRef<HTMLDivElement>(null);

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(documentName);
  const [saveMenuOpen, setSaveMenuOpen] = useState(false);
  const [saveAsMode, setSaveAsMode] = useState(false);
  const [saveAsDraft, setSaveAsDraft] = useState('');

  useEffect(() => {
    setNameDraft(documentName);
  }, [documentName]);

  useEffect(() => {
    if (!saveMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (saveMenuRef.current && !saveMenuRef.current.contains(e.target as Node)) {
        setSaveMenuOpen(false);
        setSaveAsMode(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSaveMenuOpen(false);
        setSaveAsMode(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [saveMenuOpen]);

  const commitInlineRename = () => {
    const trimmed = nameDraft.trim();
    if (trimmed && trimmed !== documentName) {
      onRenameDocument(trimmed);
    } else {
      setNameDraft(documentName);
    }
    setEditingName(false);
  };

  const switcherValue = activeSketchId
    ? `sketch:${activeSketchId}`
    : activePresetId
      ? `preset:${activePresetId}`
      : '';

  return (
    <header className="h-12 bg-white border-b border-slate-200 px-4 flex items-center justify-between gap-4 shrink-0 select-none z-30">
      {/* Zone 1: Bespoke Engineering-Calligraphy Brand Logo + Inline Editable Sketch Name + Save Status */}
      <div className="flex items-center gap-2.5 min-w-0 shrink">
        <ECutCadLogo />
        <span className="text-slate-300 shrink-0" aria-hidden="true">
          /
        </span>

        {editingName ? (
          <input
            type="text"
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={commitInlineRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitInlineRename();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setNameDraft(documentName);
                setEditingName(false);
              }
            }}
            autoFocus
            aria-label="编辑草图名称"
            data-testid="doc-name-input"
            className="w-[170px] px-2 py-0.5 text-xs font-medium text-slate-900 bg-white border border-blue-500 rounded focus:outline-none focus:ring-2 focus:ring-blue-600/25"
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              setNameDraft(documentName);
              setEditingName(true);
            }}
            title="点击重命名当前草图"
            data-testid="doc-name-btn"
            className="group inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-950 hover:bg-slate-100/80 px-1.5 py-1 -mx-1 rounded transition-colors min-w-0 cursor-pointer"
          >
            <span className="truncate max-w-[168px]" data-testid="doc-name">
              {documentName}
            </span>
            <Pencil className="w-3 h-3 text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
          </button>
        )}

        <span
          data-testid="save-status-indicator"
          className={`inline-flex items-center gap-1 text-[11px] font-medium whitespace-nowrap shrink-0 ${
            isDirty
              ? 'text-amber-600'
              : activeSketchId
                ? 'text-emerald-700'
                : 'text-slate-400'
          }`}
        >
          {isDirty ? (
            <>
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" aria-hidden="true" />
              未保存
            </>
          ) : activeSketchId ? (
            <>
              <Check className="w-3 h-3" />
              已保存
            </>
          ) : null}
        </span>
      </div>

      {/* Zone 2: Single-line Workspace Navigation & File I/O */}
      <nav aria-label="图纸操作" className="flex items-center gap-4 text-[13px] font-medium text-slate-600 shrink-0">
        <div className="relative flex items-center">
          <label htmlFor="preset-select" className="sr-only">
            切换我的草图或示例图纸
          </label>
          <select
            id="preset-select"
            aria-label="切换我的草图或示例图纸"
            value={switcherValue}
            onChange={(e) => {
              const val = e.target.value;
              if (val.startsWith('sketch:')) {
                const id = val.slice('sketch:'.length);
                const found = savedSketches.find((s) => s.id === id);
                if (found) onSelectSavedSketch(found);
              } else if (val.startsWith('preset:')) {
                const id = val.slice('preset:'.length);
                const found = PRESET_BLUEPRINTS.find((p) => p.id === id);
                if (found) onSelectPreset(found);
              }
            }}
            className="appearance-none bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-800 text-xs font-medium rounded-md pl-2.5 pr-7 py-1.5 max-w-[192px] truncate cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <option value="" disabled>
              切换图纸...
            </option>
            {savedSketches.length > 0 && (
              <optgroup label={`我的草图（${savedSketches.length}）`}>
                {savedSketches.map((s) => (
                  <option key={s.id} value={`sketch:${s.id}`}>
                    {s.name}（{s.entityCount}图元）
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="示例图纸库">
              {PRESET_BLUEPRINTS.map((p) => (
                <option key={p.id} value={`preset:${p.id}`}>
                  {p.name}（{p.tag}）
                </option>
              ))}
            </optgroup>
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2" />
        </div>

        <button
          type="button"
          onClick={onOpenSketchLibrary}
          data-testid="my-sketches-btn"
          title="管理本地保存的多份草图"
          className="inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer py-1"
        >
          <FolderKanban className="w-3.5 h-3.5" />
          我的草图
          {savedSketches.length > 0 && (
            <span className="font-mono text-[11px] text-slate-400">({savedSketches.length})</span>
          )}
        </button>

        <button
          type="button"
          onClick={onNewSketch}
          data-testid="new-sketch-btn"
          title="新建空白草图（不会覆盖草图库中已保存的作品）"
          className="inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer py-1"
        >
          <FilePlus2 className="w-3.5 h-3.5" />
          新建
        </button>

        {/* Save Split Action (Direct Save Ctrl+S + Save As / .ecut.json Menu) */}
        <div className="relative flex items-center" ref={saveMenuRef}>
          <div
            className={`inline-flex items-center rounded-md border transition-colors ${
              isDirty
                ? 'border-blue-300 bg-blue-50/70 text-blue-700'
                : 'border-slate-200 bg-white text-slate-700'
            }`}
          >
            <button
              type="button"
              onClick={onSaveSketch}
              data-testid="save-sketch-btn"
              title="保存当前草图到本地草图库 (Ctrl+S)"
              className="inline-flex items-center gap-1.5 pl-2.5 pr-2 py-1 text-xs font-medium hover:bg-blue-50 rounded-l-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              保存
            </button>
            <button
              type="button"
              onClick={() => {
                setSaveMenuOpen((v) => !v);
                setSaveAsMode(false);
                setSaveAsDraft(`${documentName} 副本`);
              }}
              aria-label="更多保存选项"
              aria-expanded={saveMenuOpen}
              data-testid="save-menu-toggle"
              className={`px-1.5 py-1 border-l hover:bg-blue-50 rounded-r-md transition-colors cursor-pointer ${
                isDirty ? 'border-blue-200' : 'border-slate-200'
              }`}
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          </div>

          {saveMenuOpen && (
            <div
              data-testid="save-menu-popover"
              className="absolute right-0 top-full mt-1.5 w-64 bg-white border border-slate-200 rounded-lg shadow-lg py-1.5 z-50 text-xs"
            >
              <button
                type="button"
                onClick={() => {
                  onSaveSketch();
                  setSaveMenuOpen(false);
                }}
                data-testid="save-menu-save"
                className="w-full px-3 py-2 text-left text-slate-700 hover:bg-slate-50 flex items-center justify-between cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 font-medium">
                  <Save className="w-3.5 h-3.5 text-blue-600" />
                  {activeSketchId ? '保存当前草图' : '保存到我的草图库'}
                </span>
                <kbd className="text-[10px] font-mono text-slate-400">Ctrl+S</kbd>
              </button>

              {saveAsMode ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!saveAsDraft.trim()) return;
                    onSaveSketchAs(saveAsDraft.trim());
                    setSaveMenuOpen(false);
                    setSaveAsMode(false);
                  }}
                  className="px-3 py-2 bg-slate-50 border-y border-slate-100 space-y-1.5"
                >
                  <label className="block text-[11px] font-medium text-slate-600">
                    另存为新草图名称
                  </label>
                  <input
                    type="text"
                    value={saveAsDraft}
                    onChange={(e) => setSaveAsDraft(e.target.value)}
                    data-testid="save-as-input"
                    autoFocus
                    className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSaveAsMode(false)}
                      className="px-2 py-1 text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      data-testid="save-as-submit"
                      className="px-2.5 py-1 text-[11px] font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded cursor-pointer"
                    >
                      保存副本
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSaveAsDraft(`${documentName} 副本`);
                    setSaveAsMode(true);
                  }}
                  data-testid="save-menu-save-as"
                  className="w-full px-3 py-2 text-left text-slate-700 hover:bg-slate-50 flex items-center gap-2 font-medium cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-slate-500" />
                  另存为新草图...
                </button>
              )}

              <div className="my-1 border-t border-slate-100" />

              <button
                type="button"
                onClick={() => {
                  onDownloadProjectFile();
                  setSaveMenuOpen(false);
                }}
                data-testid="save-menu-download-project"
                className="w-full px-3 py-2 text-left text-slate-700 hover:bg-slate-50 flex flex-col gap-0.5 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 font-medium text-slate-900">
                  <FileCode2 className="w-3.5 h-3.5 text-emerald-600" />
                  保存工程文件 (.ecut.json)
                </span>
                <span className="text-[11px] text-slate-400 pl-5">
                  无损保留全部几何、约束与驱动尺寸
                </span>
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          data-testid="topbar-import-btn"
          title="导入工程文件 (.ecut.json) / DXF / DWG / PDF / SVG"
          className="inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer py-1"
        >
          <FolderOpen className="w-3.5 h-3.5" />
          导入
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".ecut.json,.json,.dxf,.dwg,.pdf,.svg"
          data-testid="topbar-import-input"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImportFile(f);
            e.target.value = '';
          }}
        />

        <button
          type="button"
          onClick={onOpenExportModal}
          data-testid="topbar-export-btn"
          title="统一导出中心：工程文件 / DXF / 分层 SVG / 工程归档清单"
          className="inline-flex items-center gap-1.5 text-slate-600 hover:text-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer py-1"
        >
          <Download className="w-3.5 h-3.5" />
          导出
        </button>

        <button
          type="button"
          onClick={onOpenGuide}
          data-testid="open-guide-btn"
          title="查看操作指南与快捷键 [?]"
          className="inline-flex items-center gap-1.5 text-slate-600 hover:text-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer py-1"
        >
          <HelpCircle className="w-3.5 h-3.5" />
          指南
        </button>
      </nav>

      {/* Zone 3: Single Primary Action CTA */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onRunAutoConstrain}
          data-testid="auto-constrain-btn"
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 active:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1"
        >
          <Sparkles className="w-3.5 h-3.5" />
          一键自动约束
        </button>
      </div>
    </header>
  );
};
