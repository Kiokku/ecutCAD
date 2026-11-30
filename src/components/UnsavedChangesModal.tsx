import React, { useEffect, useState } from 'react';
import { AlertTriangle, Save, Trash2, X } from 'lucide-react';
import { describePendingAction, PendingDocumentAction } from '../cad/unsavedGuard';

interface UnsavedChangesModalProps {
  currentDocName: string;
  entityCount: number;
  constraintCount: number;
  isExistingSavedSketch: boolean;
  pendingAction: PendingDocumentAction;
  onSaveAndProceed: (saveName?: string) => void;
  onDiscardAndProceed: () => void;
  onCancel: () => void;
}

export const UnsavedChangesModal: React.FC<UnsavedChangesModalProps> = ({
  currentDocName,
  entityCount,
  constraintCount,
  isExistingSavedSketch,
  pendingAction,
  onSaveAndProceed,
  onDiscardAndProceed,
  onCancel,
}) => {
  const [nameDraft, setNameDraft] = useState<string>(currentDocName);
  const actionCopy = describePendingAction(pendingAction);

  useEffect(() => {
    setNameDraft(currentDocName);
  }, [currentDocName]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onCancel]);

  const handleSaveSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleaned = nameDraft.trim() || currentDocName || '未命名零件草图';
    onSaveAndProceed(isExistingSavedSketch ? undefined : cleaned);
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-900/45 flex items-center justify-center p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unsaved-changes-title"
      data-testid="unsaved-changes-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <form
        onSubmit={handleSaveSubmit}
        className="bg-white border border-slate-200 rounded-lg w-full max-w-md shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-md bg-amber-50 border border-amber-200/90 text-amber-600 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2
                id="unsaved-changes-title"
                className="text-sm font-semibold text-slate-900 leading-snug"
              >
                当前草图尚未保存
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                即将{actionCopy.targetSummary}，未保存的绘图草稿将会丢失。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="取消并留在当前草图"
            data-testid="unsaved-close-btn"
            className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-5 py-4 space-y-3.5 text-xs text-slate-700">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
            <span className="text-slate-500 shrink-0">当前草图</span>
            <div className="flex items-center gap-1.5 min-w-0 text-right">
              <span className="font-semibold text-slate-900 truncate">{currentDocName}</span>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className="font-mono tabular-nums text-slate-500 shrink-0">
                {entityCount} 图元 / {constraintCount} 约束
              </span>
            </div>
          </div>

          {!isExistingSavedSketch ? (
            <div className="space-y-1.5">
              <label
                htmlFor="unsaved-sketch-name-input"
                className="block text-xs font-medium text-slate-700"
              >
                保存到「我的草图库」的名称
              </label>
              <input
                id="unsaved-sketch-name-input"
                type="text"
                maxLength={40}
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                placeholder="输入草图名称（如：支架草稿）"
                data-testid="unsaved-sketch-name-input"
                autoFocus
                className="w-full px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/25 focus:border-blue-600"
              />
              <p className="text-[11px] text-slate-500">
                保存后可随时在顶部下拉列表或「我的草图」中重新打开继续编辑。
              </p>
            </div>
          ) : (
            <p className="text-xs text-slate-600 leading-relaxed">
              选择「{actionCopy.saveButtonLabel}」将把最新修改同步更新至「我的草图库」中的{' '}
              <span className="font-semibold text-slate-900">{currentDocName}</span>。
            </p>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onDiscardAndProceed}
            data-testid="unsaved-discard-btn"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 hover:border-red-300 rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {actionCopy.discardButtonLabel}
          </button>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onCancel}
              data-testid="unsaved-cancel-btn"
              className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="unsaved-save-and-proceed-btn"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1"
            >
              <Save className="w-3.5 h-3.5" />
              {actionCopy.saveButtonLabel}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
