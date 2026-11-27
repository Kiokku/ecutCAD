import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  FolderOpen,
  Layers,
  Pencil,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { SavedSketchRecord } from '../cad/storage';

interface SketchLibraryModalProps {
  sketches: SavedSketchRecord[];
  activeSketchId: string | null;
  currentDocName: string;
  isDirty: boolean;
  onClose: () => void;
  onOpenSketch: (record: SavedSketchRecord) => void;
  onSaveCurrent: () => void;
  onSaveAsCopy: (name: string) => void;
  onRenameSketch: (sketchId: string, newName: string) => void;
  onDuplicateSketch: (record: SavedSketchRecord) => void;
  onDeleteSketch: (sketchId: string) => void;
  onDownloadProjectFile: (record?: SavedSketchRecord) => void;
}

function formatSavedTime(timestamp: number): string {
  try {
    const d = new Date(timestamp);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
  } catch {
    return '';
  }
}

export const SketchLibraryModal: React.FC<SketchLibraryModalProps> = ({
  sketches,
  activeSketchId,
  currentDocName,
  isDirty,
  onClose,
  onOpenSketch,
  onSaveCurrent,
  onSaveAsCopy,
  onRenameSketch,
  onDuplicateSketch,
  onDeleteSketch,
  onDownloadProjectFile,
}) => {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showSaveAsBar, setShowSaveAsBar] = useState(false);
  const [saveAsName, setSaveAsName] = useState(`${currentDocName} 副本`);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (renamingId) {
          setRenamingId(null);
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose, renamingId]);

  const commitRename = (sketchId: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) {
      onRenameSketch(sketchId, trimmed);
    }
    setRenamingId(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-5"
      role="dialog"
      aria-modal="true"
      aria-label="我的本地草图库"
      data-testid="sketch-library-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-3xl max-h-[84vh] flex flex-col shadow-xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Layers className="w-4 h-4 text-blue-600 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900">
                我的本地草图库（{sketches.length}）
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                保存在当前浏览器本地，支持多草图切换与无损 .ecut.json 参数化工程文件备份
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭草图库"
            data-testid="close-sketch-library-modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Current Canvas Quick Action Bar */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 space-y-2.5 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-600 min-w-0">
              当前画布：
              <span className="font-semibold text-slate-900">{currentDocName}</span>
              {isDirty ? (
                <span className="ml-2 text-amber-600 font-medium">· 有未保存更改</span>
              ) : activeSketchId ? (
                <span className="ml-2 text-emerald-700 font-medium">· 已同步至草图库</span>
              ) : null}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onSaveCurrent}
                data-testid="library-save-current-btn"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {activeSketchId ? '保存当前草图' : '存入草图库'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSaveAsName(`${currentDocName} 副本`);
                  setShowSaveAsBar((v) => !v);
                }}
                data-testid="library-save-as-toggle"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                另存为新草图
              </button>
              <button
                type="button"
                onClick={() => onDownloadProjectFile()}
                data-testid="library-download-project-btn"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
              >
                <FileCode2 className="w-3.5 h-3.5 text-blue-600" />
                下载 .ecut.json
              </button>
            </div>
          </div>

          {showSaveAsBar && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!saveAsName.trim()) return;
                onSaveAsCopy(saveAsName.trim());
                setShowSaveAsBar(false);
              }}
              className="flex items-center gap-2 pt-1"
            >
              <input
                type="text"
                value={saveAsName}
                onChange={(e) => setSaveAsName(e.target.value)}
                placeholder="输入新草图名称..."
                data-testid="library-save-as-input"
                autoFocus
                className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="submit"
                data-testid="library-save-as-confirm"
                className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer"
              >
                确认另存
              </button>
              <button
                type="button"
                onClick={() => setShowSaveAsBar(false)}
                className="px-2.5 py-1.5 text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                取消
              </button>
            </form>
          )}
        </div>

        {/* Saved Sketch List */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {sketches.length === 0 ? (
            <div
              data-testid="sketch-library-empty"
              className="py-12 text-center border border-dashed border-slate-200 rounded-lg bg-slate-50/50 space-y-2"
            >
              <p className="text-sm font-medium text-slate-700">草图库中还没有已保存的草图</p>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                点击上方「存入草图库」或按 <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono text-[11px]">Ctrl+S</kbd> 即可将当前草图保存至此，之后新建草图或切换示例图纸都不会覆盖您的作品。
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden" data-testid="sketch-library-list">
              {sketches.map((item) => {
                const isActive = item.id === activeSketchId;
                const isRenaming = renamingId === item.id;
                const isDeleting = confirmDeleteId === item.id;

                return (
                  <li
                    key={item.id}
                    data-testid={`saved-sketch-row-${item.id}`}
                    className={`px-4 py-3 flex items-center justify-between gap-3 transition-colors ${
                      isActive ? 'bg-blue-50/50' : 'bg-white hover:bg-slate-50/80'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      {isRenaming ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            commitRename(item.id);
                          }}
                          className="flex items-center gap-1.5"
                        >
                          <input
                            type="text"
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            data-testid="library-rename-input"
                            autoFocus
                            className="flex-1 max-w-[260px] px-2 py-1 text-xs font-medium bg-white border border-blue-400 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                          />
                          <button
                            type="submit"
                            data-testid="library-rename-confirm"
                            className="p-1 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
                            title="确认重命名"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingId(null)}
                            className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                            title="取消"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </form>
                      ) : (
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-xs font-semibold text-slate-900 truncate">
                            {item.name}
                          </span>
                          {isActive && (
                            <span className="text-[10px] font-semibold text-blue-700 shrink-0">
                              当前打开
                            </span>
                          )}
                        </div>
                      )}
                      <div className="mt-1 flex items-center gap-2.5 text-[11px] font-mono tabular-nums text-slate-500">
                        <span>{item.entityCount} 图元</span>
                        <span className="text-slate-300">·</span>
                        <span>{item.constraintCount} 约束</span>
                        <span className="text-slate-300">·</span>
                        <span>更新于 {formatSavedTime(item.updatedAt)}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isDeleting ? (
                        <>
                          <span className="text-[11px] text-red-600 font-medium mr-1">确认删除？</span>
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteSketch(item.id);
                              setConfirmDeleteId(null);
                            }}
                            data-testid={`confirm-delete-sketch-${item.id}`}
                            className="px-2 py-1 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded cursor-pointer"
                          >
                            删除
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1 text-xs text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
                          >
                            取消
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              onOpenSketch(item);
                              onClose();
                            }}
                            data-testid={`open-sketch-btn-${item.id}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded transition-colors cursor-pointer"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                            打开
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingId(item.id);
                              setRenameDraft(item.name);
                              setConfirmDeleteId(null);
                            }}
                            data-testid={`rename-sketch-btn-${item.id}`}
                            title="重命名草图"
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDuplicateSketch(item)}
                            title="复制为新草图"
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDownloadProjectFile(item)}
                            title="下载无损工程文件 (.ecut.json)"
                            className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded transition-colors cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(item.id)}
                            data-testid={`delete-sketch-btn-${item.id}`}
                            title="从草图库删除"
                            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer Tip */}
        <div className="px-5 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500 shrink-0">
          <span>提示：下载的 .ecut.json 工程文件保留全部几何与参数化约束，可通过顶部「导入」随时无损恢复。</span>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded cursor-pointer"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
};
