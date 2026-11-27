import React, { useState } from 'react';
import { Copy, Check, X } from 'lucide-react';
import { exportDocumentToDXF } from '../cad/document';
import { CadDocument } from '../cad/types';

interface SchemaModalProps {
  doc: CadDocument;
  onClose: () => void;
}

export const SchemaModal: React.FC<SchemaModalProps> = ({ doc, onClose }) => {
  const [format, setFormat] = useState<'json' | 'dxf'>('json');
  const [copied, setCopied] = useState(false);

  const payload =
    format === 'json' ? JSON.stringify(doc, null, 2) : exportDocumentToDXF(doc);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted iframe contexts
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-6"
      role="dialog"
      aria-modal="true"
      aria-label="统一 CAD 数据结构检查器"
    >
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-3xl max-h-[82vh] flex flex-col shadow-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              统一 CAD 底层数据结构（AutoCAD / OpenCASCADE 实体句柄模型）
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              所有点表（Points）、图元实体表（Entities）与参数化约束表（Constraints）共享单一数据接口与求解计算引擎
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭窗口"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-md">
            <button
              type="button"
              onClick={() => setFormat('json')}
              className={`px-3 py-1 text-xs font-medium rounded cursor-pointer transition-colors ${
                format === 'json' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              统一 JSON 模型
            </button>
            <button
              type="button"
              onClick={() => setFormat('dxf')}
              className={`px-3 py-1 text-xs font-medium rounded cursor-pointer transition-colors ${
                format === 'dxf' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              标准 AutoCAD DXF 实体段
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                已复制
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                复制内容
              </>
            )}
          </button>
        </div>

        <pre className="flex-1 overflow-auto p-4 bg-slate-950 text-slate-200 text-xs font-mono leading-relaxed">
          {payload}
        </pre>
      </div>
    </div>
  );
};
