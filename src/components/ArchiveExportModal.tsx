import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Layers,
  Printer,
  Table2,
  X,
} from 'lucide-react';
import {
  buildEngineeringArchiveReport,
  exportArchiveToCSV,
  exportArchiveToHTML,
  exportArchiveToJSON,
  exportArchiveToMarkdown,
  sanitizeArchiveFilename,
} from '../cad/archiveExport';
import { DxfExportOptions, exportDocumentToStandardDXF } from '../cad/dxfExport';
import { buildProjectFilename, serializeProjectFile } from '../cad/storage';
import { exportDocumentToSVG, SvgExportOptions } from '../cad/svgExport';
import { CadDocument, SolveResult } from '../cad/types';

interface ArchiveExportModalProps {
  doc: CadDocument;
  solveResult: SolveResult;
  onClose: () => void;
  onExportComplete?: (formatLabel: string, filename: string, summaryDetail?: string) => void;
}

type PreviewMode = 'svg' | 'dxf' | 'tables' | 'csv' | 'markdown';

function triggerDownload(content: string, mimeType: string, filename: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const ArchiveExportModal: React.FC<ArchiveExportModalProps> = ({
  doc,
  solveResult,
  onClose,
  onExportComplete,
}) => {
  const [previewMode, setPreviewMode] = useState<PreviewMode>('svg');
  const [svgViewCode, setSvgViewCode] = useState<boolean>(false);
  const [svgOptions, setSvgOptions] = useState<Required<SvgExportOptions>>({
    includeGrid: true,
    includeDimensions: true,
    includeConstraints: true,
    includeTitleBlock: true,
  });
  const [dxfOptions, setDxfOptions] = useState<Required<Pick<DxfExportOptions, 'visibleLayersOnly' | 'includeDimensionText'>>>({
    visibleLayersOnly: false,
    includeDimensionText: true,
  });
  const [copied, setCopied] = useState(false);
  const [lastDownloaded, setLastDownloaded] = useState<string | null>(null);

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

  const report = useMemo(
    () => buildEngineeringArchiveReport(doc, solveResult),
    [doc, solveResult]
  );

  const csvPayload = useMemo(() => exportArchiveToCSV(report), [report]);
  const mdPayload = useMemo(() => exportArchiveToMarkdown(report), [report]);
  const dxfExport = useMemo(
    () => exportDocumentToStandardDXF(doc, dxfOptions),
    [doc, dxfOptions]
  );
  const dxfPayload = dxfExport.dxf;
  const dxfStats = useMemo(() => {
    const entities = Object.values(doc.entities);
    return {
      total: dxfExport.entityCount,
      lines: entities.filter((e) => e.type === 'LINE').length,
      circles: entities.filter((e) => e.type === 'CIRCLE').length,
      arcs: entities.filter((e) => e.type === 'ARC').length,
      layers: dxfExport.layerCount,
      ltypes: dxfExport.ltypeCount,
      annotations: dxfExport.annotationCount,
      byteSize: new Blob([dxfPayload]).size,
    };
  }, [doc.entities, dxfExport, dxfPayload]);
  const svgExport = useMemo(
    () => exportDocumentToSVG(doc, solveResult, svgOptions),
    [doc, solveResult, svgOptions]
  );

  const [svgPreviewUrl, setSvgPreviewUrl] = useState<string | null>(null);
  useEffect(() => {
    if (previewMode !== 'svg' || svgViewCode) {
      setSvgPreviewUrl(null);
      return;
    }
    const blob = new Blob([svgExport.svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    setSvgPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [previewMode, svgExport.svg, svgViewCode]);

  const handleDownload = (kind: 'project' | 'dxf' | 'svg' | 'csv' | 'md' | 'html' | 'json') => {
    let filename = '';
    let formatLabel = '';
    let summaryDetail = '';

    if (kind === 'project') {
      filename = buildProjectFilename(doc.name);
      formatLabel = '参数化工程文件 (.ecut.json)';
      summaryDetail = `已保存无损工程文件 ${filename}（含 ${Object.keys(doc.entities).length} 个图元与 ${Object.keys(doc.constraints).length} 项约束），可通过顶部「导入」随时恢复编辑。`;
      triggerDownload(serializeProjectFile(doc), 'application/json;charset=utf-8', filename);
    } else if (kind === 'dxf') {
      filename = `${doc.name.replace(/[^\w\u4e00-\u9fa5.-]/g, '_') || 'eCutCAD'}.dxf`;
      formatLabel = 'AutoCAD R12 DXF';
      summaryDetail = `已按标准 AutoCAD R12 DXF 实体格式导出 ${dxfStats.total} 个图元（${dxfStats.lines} 直线 / ${dxfStats.circles} 圆 / ${dxfStats.arcs} 圆弧）。`;
      triggerDownload(dxfPayload, 'application/dxf;charset=utf-8', filename);
    } else if (kind === 'svg') {
      filename = sanitizeArchiveFilename(doc.name, '矢量图纸', 'svg');
      formatLabel = '分层矢量图 (SVG)';
      const dimLayer = svgExport.layers.find((l) => l.id === 'layer-dimensions');
      const conLayer = svgExport.layers.find((l) => l.id === 'layer-constraints');
      summaryDetail = `已生成 ${filename}，含 ${svgExport.layers.length} 个标准矢量图层（几何轮廓、${dimLayer?.count ?? 0} 项尺寸标注与 ${conLayer?.count ?? 0} 项约束标记）。`;
      triggerDownload(svgExport.svg, 'image/svg+xml;charset=utf-8', filename);
    } else if (kind === 'csv') {
      filename = sanitizeArchiveFilename(doc.name, '工程归档清单', 'csv');
      formatLabel = 'CSV (Excel)';
      summaryDetail = `已生成 ${filename}，包含 ${Object.keys(doc.entities).length} 项图元尺寸变量与 ${Object.keys(doc.constraints).length} 项参数化约束。`;
      triggerDownload(csvPayload, 'text/csv;charset=utf-8', filename);
    } else if (kind === 'md') {
      filename = sanitizeArchiveFilename(doc.name, '工程归档清单', 'md');
      formatLabel = 'Markdown';
      summaryDetail = `已生成 ${filename}，包含完整图元尺寸变量表与参数化约束清单。`;
      triggerDownload(mdPayload, 'text/markdown;charset=utf-8', filename);
    } else if (kind === 'html') {
      filename = sanitizeArchiveFilename(doc.name, '工程归档报表', 'html');
      formatLabel = '可打印工程报表 (HTML)';
      summaryDetail = `已生成可打印工程报表 ${filename}，可直接在浏览器打印或另存为 PDF。`;
      triggerDownload(exportArchiveToHTML(report), 'text/html;charset=utf-8', filename);
    } else {
      filename = sanitizeArchiveFilename(doc.name, '工程归档数据', 'json');
      formatLabel = 'JSON';
      summaryDetail = `已生成结构化归档数据 ${filename}。`;
      triggerDownload(exportArchiveToJSON(report), 'application/json;charset=utf-8', filename);
    }

    setLastDownloaded(filename);
    onExportComplete?.(formatLabel, filename, summaryDetail);
  };

  const handleCopy = async () => {
    const textToCopy =
      previewMode === 'svg'
        ? svgExport.svg
        : previewMode === 'dxf'
          ? dxfPayload
          : previewMode === 'csv'
            ? csvPayload.replace(/^\uFEFF/, '')
            : mdPayload;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const { metadata, entityDimensions, constraints } = report;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-5"
      role="dialog"
      aria-modal="true"
      aria-label="导出中心 — 图纸与工程归档导出"
      data-testid="archive-export-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-5xl max-h-[88vh] flex flex-col shadow-xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Download className="w-4 h-4 text-blue-600 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 truncate">
                导出中心 — {metadata.documentName}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                统一导出 AutoCAD DXF 图纸、分层标准 SVG 矢量图及工程归档清单（CSV / HTML / Markdown / JSON）
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭导出窗口"
            data-testid="close-archive-modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Summary Strip & View Mode Bar */}
        <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 text-xs font-mono tabular-nums text-slate-600">
            <span
              className={`font-sans font-semibold ${
                metadata.dof === 0 ? 'text-emerald-700' : 'text-blue-700'
              }`}
            >
              {metadata.statusLabel} (DOF={metadata.dof})
            </span>
            <span className="text-slate-300" aria-hidden="true">
              |
            </span>
            <span>图元 {metadata.entityCount}</span>
            <span className="text-slate-300" aria-hidden="true">
              |
            </span>
            <span>尺寸 {metadata.dimensionalConstraintCount}</span>
            <span className="text-slate-300" aria-hidden="true">
              |
            </span>
            <span>几何约束 {metadata.geometricConstraintCount}</span>
          </div>

          <div className="flex items-center gap-2">
            <div
              className="flex items-center gap-0.5 p-0.5 bg-slate-200/75 rounded-md"
              role="tablist"
              aria-label="导出内容预览模式"
            >
              {(
                [
                  ['svg', 'SVG 矢量图', Layers],
                  ['dxf', 'DXF 图纸', FileCode2],
                  ['tables', '归档清单', Table2],
                  ['csv', 'CSV', FileSpreadsheet],
                  ['markdown', 'Markdown', FileText],
                ] as const
              ).map(([key, label, Icon]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={previewMode === key}
                  data-testid={`archive-tab-${key}`}
                  onClick={() => setPreviewMode(key)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    previewMode === key
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleCopy}
              data-testid="copy-archive-btn"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded transition-colors cursor-pointer whitespace-nowrap"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  已复制
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  {previewMode === 'svg'
                    ? '复制 SVG'
                    : previewMode === 'dxf'
                      ? '复制 DXF'
                      : '复制文本'}
                </>
              )}
            </button>
          </div>
        </div>

        {/* Main Scrollable Content */}
        {previewMode === 'tables' ? (
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6">
            {/* Table 1: Entity Dimension Variable Table */}
            <section>
              <div className="flex items-baseline justify-between mb-2">
                <h3 className="text-xs font-semibold text-slate-900 border-l-2 border-blue-600 pl-2">
                  表一：各图元尺寸变量表（{entityDimensions.length} 项）
                </h3>
                <span className="text-[11px] text-slate-500">
                  长度单位：{metadata.units} · 标注驱动变量可直接追溯至约束清单
                </span>
              </div>

              {entityDimensions.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-md">
                  当前草图尚无图元。绘制图形或加载图纸后，此处将自动生成图元尺寸变量表。
                </div>
              ) : (
                <div className="border border-slate-200 rounded-md overflow-x-auto">
                  <table
                    className="w-full text-xs text-left border-collapse"
                    data-testid="archive-entity-table"
                  >
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-2.5 font-semibold whitespace-nowrap">图元 / 句柄</th>
                        <th className="py-2 px-2.5 font-semibold whitespace-nowrap">类型</th>
                        <th className="py-2 px-2.5 font-semibold whitespace-nowrap">尺寸变量名</th>
                        <th className="py-2 px-2.5 font-semibold text-right whitespace-nowrap">
                          主尺寸数值
                        </th>
                        <th className="py-2 px-2.5 font-semibold whitespace-nowrap">驱动方式</th>
                        <th className="py-2 px-2.5 font-semibold whitespace-nowrap">DOF 状态</th>
                        <th className="py-2 px-2.5 font-semibold whitespace-nowrap">补充几何参数</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {entityDimensions.map((row) => (
                        <tr key={row.entityId} className="hover:bg-slate-50/80">
                          <td className="py-2 px-2.5 font-mono whitespace-nowrap">
                            <span className="font-semibold text-slate-900">{row.entityId}</span>
                            <span className="text-slate-400 ml-1.5 text-[11px]">{row.handle}</span>
                          </td>
                          <td className="py-2 px-2.5 text-slate-700 whitespace-nowrap">
                            {row.typeLabel}
                          </td>
                          <td className="py-2 px-2.5 font-mono font-semibold text-blue-700 whitespace-nowrap">
                            {row.varCode}
                          </td>
                          <td className="py-2 px-2.5 font-mono tabular-nums text-right whitespace-nowrap text-slate-900">
                            <span className="text-slate-500 mr-1">{row.primaryDimLabel}</span>
                            <span className="font-semibold">{row.value.toFixed(2)}</span>
                            <span className="text-slate-400 ml-0.5">{row.unit}</span>
                          </td>
                          <td className="py-2 px-2.5 whitespace-nowrap">
                            <span
                              className={`font-medium ${
                                row.driveMode === '驱动尺寸'
                                  ? 'text-amber-700'
                                  : row.driveMode === '几何推导'
                                    ? 'text-emerald-700'
                                    : 'text-slate-500'
                              }`}
                            >
                              {row.driveMode}
                            </span>
                            {row.drivingVarCode && (
                              <span className="ml-1 font-mono text-[11px] text-slate-500">
                                ({row.drivingVarCode})
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2.5 whitespace-nowrap font-mono tabular-nums text-[11px]">
                            <span
                              className={
                                row.dofLevel === 'FULLY'
                                  ? 'text-emerald-700 font-medium'
                                  : row.dofLevel === 'PARTIAL'
                                    ? 'text-amber-700 font-medium'
                                    : 'text-red-600 font-medium'
                              }
                            >
                              {row.dofStatusLabel}
                            </span>
                            <span className="text-slate-400 ml-1">
                              {row.dofRemaining}/{row.dofMax}
                            </span>
                          </td>
                          <td className="py-2 px-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                            {row.secondaryParams}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Table 2: Parametric Constraint Checklist */}
            <section>
              <div className="flex items-baseline justify-between mb-2">
                <h3 className="text-xs font-semibold text-slate-900 border-l-2 border-emerald-600 pl-2">
                  表二：参数化约束清单（{constraints.length} 项）
                </h3>
                <span className="text-[11px] text-slate-500">
                  含驱动尺寸变量与几何拓扑关系，附实时求解偏差校核
                </span>
              </div>

              {constraints.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-md">
                  当前草图暂无约束记录。施加几何/尺寸约束或执行「一键自动约束」后即可在此导出清单。
                </div>
              ) : (
                <div className="border border-slate-200 rounded-md overflow-x-auto">
                  <table
                    className="w-full text-xs text-left border-collapse"
                    data-testid="archive-constraint-table"
                  >
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-2.5 font-semibold whitespace-nowrap">编号</th>
                        <th className="py-2 px-2.5 font-semibold whitespace-nowrap">变量代号</th>
                        <th className="py-2 px-2.5 font-semibold whitespace-nowrap">类别</th>
                        <th className="py-2 px-2.5 font-semibold whitespace-nowrap">约束类型</th>
                        <th className="py-2 px-2.5 font-semibold whitespace-nowrap">作用对象</th>
                        <th className="py-2 px-2.5 font-semibold text-right whitespace-nowrap">
                          名义设定值
                        </th>
                        <th className="py-2 px-2.5 font-semibold text-right whitespace-nowrap">
                          当前实测
                        </th>
                        <th className="py-2 px-2.5 font-semibold text-right whitespace-nowrap">
                          偏差校核
                        </th>
                        <th className="py-2 px-2.5 font-semibold whitespace-nowrap">来源</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {constraints.map((row) => (
                        <tr key={row.constraintId} className="hover:bg-slate-50/80">
                          <td className="py-1.5 px-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                            {row.constraintId}
                          </td>
                          <td className="py-1.5 px-2.5 font-mono font-semibold text-amber-700 whitespace-nowrap">
                            {row.varCode}
                          </td>
                          <td className="py-1.5 px-2.5 whitespace-nowrap">
                            <span
                              className={
                                row.category === '尺寸驱动'
                                  ? 'text-amber-700 font-medium'
                                  : 'text-blue-700 font-medium'
                              }
                            >
                              {row.category}
                            </span>
                          </td>
                          <td className="py-1.5 px-2.5 whitespace-nowrap text-slate-800">
                            <span className="inline-block w-5 font-mono font-semibold text-slate-600">
                              {row.symbol}
                            </span>
                            {row.typeLabel}
                          </td>
                          <td className="py-1.5 px-2.5 font-mono text-slate-600 whitespace-nowrap">
                            {row.targets}
                          </td>
                          <td className="py-1.5 px-2.5 font-mono tabular-nums text-right text-slate-900 whitespace-nowrap">
                            {row.nominalValue}
                          </td>
                          <td className="py-1.5 px-2.5 font-mono tabular-nums text-right text-slate-600 whitespace-nowrap">
                            {row.actualValue}
                          </td>
                          <td className="py-1.5 px-2.5 font-mono tabular-nums text-right text-emerald-700 whitespace-nowrap">
                            {row.residual}
                          </td>
                          <td className="py-1.5 px-2.5 text-slate-500 whitespace-nowrap">
                            {row.source}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        ) : previewMode === 'svg' ? (
          <div className="flex-1 min-h-0 flex overflow-hidden" data-testid="archive-svg-panel">
            {/* Left: Rendered SVG Preview or XML Source */}
            <div className="flex-1 min-w-0 flex flex-col bg-slate-100/80 overflow-hidden">
              <div className="px-4 py-2 bg-white border-b border-slate-200 flex items-center justify-between gap-2 text-xs shrink-0">
                <span className="text-slate-600 font-mono tabular-nums">
                  {svgExport.widthPx} × {svgExport.heightPx} px · 比例 {svgExport.scalePxPerMm.toFixed(2)} px/mm · 分层 SVG 1.1
                </span>
                <button
                  type="button"
                  onClick={() => setSvgViewCode((v) => !v)}
                  data-testid="toggle-svg-code-btn"
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors cursor-pointer"
                >
                  {svgViewCode ? (
                    <>
                      <Eye className="w-3.5 h-3.5" />
                      矢量图形预览
                    </>
                  ) : (
                    <>
                      <Code2 className="w-3.5 h-3.5" />
                      查看 SVG 源码
                    </>
                  )}
                </button>
              </div>

              {svgViewCode ? (
                <pre
                  data-testid="archive-svg-source"
                  className="flex-1 overflow-auto p-4 bg-slate-950 text-slate-200 text-[11px] font-mono leading-relaxed whitespace-pre"
                >
                  {svgExport.svg}
                </pre>
              ) : (
                <div className="flex-1 min-h-0 overflow-auto p-5 flex items-center justify-center">
                  {svgPreviewUrl && (
                    <img
                      src={svgPreviewUrl}
                      alt={`${metadata.documentName} 分层 SVG 矢量图预览`}
                      data-testid="archive-svg-preview-img"
                      className="max-w-full max-h-[54vh] rounded border border-slate-200 bg-white shadow-sm object-contain"
                    />
                  )}
                </div>
              )}
            </div>

            {/* Right: Explicit SVG Layer Structure Inspector */}
            <aside
              className="w-[248px] shrink-0 bg-white border-l border-slate-200 p-4 overflow-y-auto space-y-4"
              aria-label="SVG 图层结构"
              data-testid="svg-layer-inspector"
            >
              <div>
                <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-emerald-600" />
                  SVG 分层结构（{svgExport.layers.length} 层）
                </h3>
                <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                  每个图层使用标准 <code className="font-mono text-slate-700">&lt;g&gt;</code> 与 Inkscape / Illustrator 兼容属性导出，可直接独立开关或二次编辑。
                </p>
              </div>

              <div className="space-y-1.5">
                {svgExport.layers.map((layer) => {
                  const toggleKey: keyof Required<SvgExportOptions> | null =
                    layer.id === 'layer-background'
                      ? 'includeGrid'
                      : layer.id === 'layer-dimensions'
                        ? 'includeDimensions'
                        : layer.id === 'layer-constraints'
                          ? 'includeConstraints'
                          : layer.id === 'layer-titleblock'
                            ? 'includeTitleBlock'
                            : null;

                  return (
                    <div
                      key={layer.id}
                      data-testid={`svg-layer-row-${layer.id}`}
                      className={`px-2.5 py-2 rounded-md border text-xs flex items-center justify-between gap-2 transition-colors ${
                        layer.visible
                          ? 'bg-slate-50/70 border-slate-200 text-slate-800'
                          : 'bg-slate-50/30 border-slate-100 text-slate-400'
                      }`}
                    >
                      <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                        {toggleKey ? (
                          <input
                            type="checkbox"
                            checked={svgOptions[toggleKey]}
                            data-testid={`svg-toggle-${toggleKey}`}
                            onChange={(e) =>
                              setSvgOptions((prev) => ({
                                ...prev,
                                [toggleKey]: e.target.checked,
                              }))
                            }
                            className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600 cursor-pointer"
                          />
                        ) : (
                          <span
                            aria-hidden="true"
                            className="w-3.5 h-3.5 inline-flex items-center justify-center rounded bg-blue-100 text-blue-700 text-[9px] font-bold shrink-0"
                          >
                            ✓
                          </span>
                        )}
                        <div className="min-w-0">
                          <div className="font-medium truncate">{layer.label}</div>
                          <div className="text-[10px] font-mono text-slate-400 truncate">
                            #{layer.id}
                          </div>
                        </div>
                      </label>
                      <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                        {layer.count}
                      </span>
                    </div>
                  );
                })}
              </div>
            </aside>
          </div>
        ) : previewMode === 'dxf' ? (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden" data-testid="archive-dxf-panel">
            <div className="px-5 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
              <div className="flex items-center gap-2.5 font-mono tabular-nums text-slate-600 flex-wrap">
                <span className="font-sans font-semibold text-slate-900">标准 ASCII DXF (AC1009)</span>
                <span className="text-slate-300" aria-hidden="true">|</span>
                <span>图层表 {dxfStats.layers}</span>
                <span className="text-slate-300" aria-hidden="true">|</span>
                <span>线型表 {dxfStats.ltypes}</span>
                <span className="text-slate-300" aria-hidden="true">|</span>
                <span>实体 {dxfStats.total}</span>
                <span className="text-slate-300" aria-hidden="true">|</span>
                <span>尺寸文本 {dxfStats.annotations}</span>
                <span className="text-slate-300" aria-hidden="true">|</span>
                <span>{(dxfStats.byteSize / 1024).toFixed(1)} KB</span>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-slate-600">
                <label className="inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={dxfOptions.visibleLayersOnly}
                    data-testid="dxf-toggle-visible-only"
                    onChange={(e) =>
                      setDxfOptions((prev) => ({ ...prev, visibleLayersOnly: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600 cursor-pointer"
                  />
                  仅导出可见图层
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={dxfOptions.includeDimensionText}
                    data-testid="dxf-toggle-dim-text"
                    onChange={(e) =>
                      setDxfOptions((prev) => ({ ...prev, includeDimensionText: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600 cursor-pointer"
                  />
                  附加尺寸文本层
                </label>
              </div>
            </div>
            <pre
              data-testid="archive-dxf-preview"
              className="flex-1 overflow-auto p-4 bg-slate-950 text-slate-200 text-xs font-mono leading-relaxed whitespace-pre"
            >
              {dxfPayload}
            </pre>
          </div>
        ) : (
          <pre
            data-testid="archive-raw-preview"
            className="flex-1 overflow-auto p-4 bg-slate-950 text-slate-200 text-xs font-mono leading-relaxed whitespace-pre"
          >
            {previewMode === 'csv' ? csvPayload.replace(/^\uFEFF/, '') : mdPayload}
          </pre>
        )}

        {/* Footer Export Actions */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="text-[11px] text-slate-500 min-w-0 truncate">
            {lastDownloaded ? (
              <span className="text-emerald-700 font-medium" data-testid="archive-export-feedback">
                已触发导出：{lastDownloaded}
              </span>
            ) : (
              <span>图纸与工程清单统一导出</span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => handleDownload('project')}
              data-testid="export-archive-project"
              title="无损保存完整参数化模型（含全部几何、约束与驱动尺寸）"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
            >
              <FileCode2 className="w-3.5 h-3.5 text-blue-600" />
              工程 (.ecut.json)
            </button>
            <button
              type="button"
              onClick={() => handleDownload('dxf')}
              data-testid="export-archive-dxf"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              DXF
            </button>
            <button
              type="button"
              onClick={() => handleDownload('svg')}
              data-testid="export-archive-svg"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md transition-colors cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" />
              SVG
            </button>
            <span className="h-5 w-px bg-slate-200 mx-0.5 hidden sm:inline-block" aria-hidden="true" />
            <button
              type="button"
              onClick={() => handleDownload('csv')}
              data-testid="export-archive-csv"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              CSV (Excel)
            </button>
            <button
              type="button"
              onClick={() => handleDownload('html')}
              data-testid="export-archive-html"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              报表 (.html)
            </button>
            <button
              type="button"
              onClick={() => handleDownload('md')}
              data-testid="export-archive-md"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              Markdown
            </button>
            <button
              type="button"
              onClick={() => handleDownload('json')}
              data-testid="export-archive-json"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              JSON
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
