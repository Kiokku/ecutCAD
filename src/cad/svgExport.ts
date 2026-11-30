import { computeConstraintMarkers, ConstraintMarker, MarkerCategory } from './constraintMarkers';
import { computeDocumentBounds } from './document';
import {
  DEFAULT_LAYER_ID,
  getEntityLayer,
  isConstraintVisibleByLayers,
  isEntityVisible,
  isPointVisible,
  LAYER_LINE_STYLE_META,
} from './layers';
import { computeSegmentAngleGeometry, dist, dot, Vec2 } from './math';
import {
  ArcEntity,
  CadConstraint,
  CadDocument,
  CONSTRAINT_META,
  LineEntity,
  SolveResult,
} from './types';

export interface SvgExportOptions {
  includeGrid?: boolean;
  includeDimensions?: boolean;
  includeConstraints?: boolean;
  includeTitleBlock?: boolean;
}

export interface SvgLayerSummary {
  id: string;
  label: string;
  count: number;
  visible: boolean;
}

export interface SvgExportResult {
  svg: string;
  widthPx: number;
  heightPx: number;
  scalePxPerMm: number;
  layers: SvgLayerSummary[];
}

function escapeXml(value: string | number): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function fmt(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return '0';
  const rounded = Number(n.toFixed(digits));
  const cleaned = Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
  return String(cleaned);
}

function normAngle(a: number): number {
  const twoPi = Math.PI * 2;
  return ((a % twoPi) + twoPi) % twoPi;
}

function buildArrowPolygon(x: number, y: number, angleRad: number, color: string): string {
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const p1x = x;
  const p1y = y;
  const p2x = x + (-7.5 * cos - -2.6 * sin);
  const p2y = y + (-7.5 * sin + -2.6 * cos);
  const p3x = x + (-7.5 * cos - 2.6 * sin);
  const p3y = y + (-7.5 * sin + 2.6 * cos);
  return `<polygon points="${fmt(p1x)},${fmt(p1y)} ${fmt(p2x)},${fmt(p2y)} ${fmt(p3x)},${fmt(p3y)}" fill="${color}" />`;
}

function buildConstraintGlyphElements(
  type: CadConstraint['type'],
  cx: number,
  cy: number,
  color: string
): string {
  const strokeAttrs = `fill="none" stroke="${color}" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"`;
  switch (type) {
    case 'HORIZONTAL':
      return `<line x1="${fmt(cx - 4.5)}" y1="${fmt(cy)}" x2="${fmt(cx + 4.5)}" y2="${fmt(cy)}" ${strokeAttrs} />`;
    case 'VERTICAL':
      return `<line x1="${fmt(cx)}" y1="${fmt(cy - 4.5)}" x2="${fmt(cx)}" y2="${fmt(cy + 4.5)}" ${strokeAttrs} />`;
    case 'PARALLEL':
      return [
        `<line x1="${fmt(cx - 3.5)}" y1="${fmt(cy + 4)}" x2="${fmt(cx + 0.5)}" y2="${fmt(cy - 4)}" ${strokeAttrs} />`,
        `<line x1="${fmt(cx - 0.5)}" y1="${fmt(cy + 4)}" x2="${fmt(cx + 3.5)}" y2="${fmt(cy - 4)}" ${strokeAttrs} />`,
      ].join('');
    case 'PERPENDICULAR':
      return [
        `<path d="M ${fmt(cx - 4.5)} ${fmt(cy + 3.5)} L ${fmt(cx + 4.5)} ${fmt(cy + 3.5)} M ${fmt(cx)} ${fmt(cy + 3.5)} L ${fmt(cx)} ${fmt(cy - 4)}" ${strokeAttrs} />`,
        `<path d="M ${fmt(cx)} ${fmt(cy + 0.5)} L ${fmt(cx + 3)} ${fmt(cy + 0.5)} L ${fmt(cx + 3)} ${fmt(cy + 3.5)}" fill="none" stroke="${color}" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" />`,
      ].join('');
    case 'COLLINEAR':
      return `<path d="M ${fmt(cx - 4.5)} ${fmt(cy + 2)} L ${fmt(cx - 1)} ${fmt(cy + 2)} M ${fmt(cx + 1)} ${fmt(cy + 2)} L ${fmt(cx + 4.5)} ${fmt(cy + 2)} M ${fmt(cx - 3)} ${fmt(cy - 2)} L ${fmt(cx + 3)} ${fmt(cy - 2)}" ${strokeAttrs} />`;
    case 'CONCENTRIC':
      return [
        `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="4.3" ${strokeAttrs} />`,
        `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="1.7" ${strokeAttrs} />`,
      ].join('');
    case 'TANGENT':
      return [
        `<circle cx="${fmt(cx - 1)}" cy="${fmt(cy + 1)}" r="3.2" ${strokeAttrs} />`,
        `<line x1="${fmt(cx - 4.5)}" y1="${fmt(cy - 3.5)}" x2="${fmt(cx + 4.5)}" y2="${fmt(cy - 1)}" ${strokeAttrs} />`,
      ].join('');
    case 'EQUAL':
      return [
        `<line x1="${fmt(cx - 4)}" y1="${fmt(cy - 1.8)}" x2="${fmt(cx + 4)}" y2="${fmt(cy - 1.8)}" ${strokeAttrs} />`,
        `<line x1="${fmt(cx - 4)}" y1="${fmt(cy + 1.8)}" x2="${fmt(cx + 4)}" y2="${fmt(cy + 1.8)}" ${strokeAttrs} />`,
      ].join('');
    case 'COINCIDENT':
      return [
        `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="3.8" ${strokeAttrs} />`,
        `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="1.6" fill="${color}" />`,
      ].join('');
    case 'FIXED':
      return [
        `<circle cx="${fmt(cx)}" cy="${fmt(cy - 2.6)}" r="1.5" ${strokeAttrs} />`,
        `<path d="M ${fmt(cx)} ${fmt(cy - 1)} L ${fmt(cx)} ${fmt(cy + 4)} M ${fmt(cx - 3.5)} ${fmt(cy + 1.8)} Q ${fmt(cx)} ${fmt(cy + 4.8)} ${fmt(cx + 3.5)} ${fmt(cy + 1.8)}" ${strokeAttrs} />`,
      ].join('');
    case 'SYMMETRIC':
      return [
        `<line x1="${fmt(cx)}" y1="${fmt(cy - 4.4)}" x2="${fmt(cx)}" y2="${fmt(cy + 4.4)}" fill="none" stroke="${color}" stroke-width="1.2" stroke-dasharray="2 1.5" />`,
        `<path d="M ${fmt(cx - 4.4)} ${fmt(cy)} L ${fmt(cx - 1.6)} ${fmt(cy - 2.6)} L ${fmt(cx - 1.6)} ${fmt(cy + 2.6)} Z" fill="${color}" />`,
        `<path d="M ${fmt(cx + 4.4)} ${fmt(cy)} L ${fmt(cx + 1.6)} ${fmt(cy - 2.6)} L ${fmt(cx + 1.6)} ${fmt(cy + 2.6)} Z" fill="${color}" />`,
      ].join('');
    case 'OFFSET':
      return [
        `<rect x="${fmt(cx - 3.6)}" y="${fmt(cy - 3.6)}" width="2.8" height="2.8" rx="0.5" fill="${color}" />`,
        `<rect x="${fmt(cx + 0.8)}" y="${fmt(cy - 3.6)}" width="2.8" height="2.8" rx="0.5" ${strokeAttrs} />`,
        `<rect x="${fmt(cx - 3.6)}" y="${fmt(cy + 0.8)}" width="2.8" height="2.8" rx="0.5" ${strokeAttrs} />`,
        `<rect x="${fmt(cx + 0.8)}" y="${fmt(cy + 0.8)}" width="2.8" height="2.8" rx="0.5" ${strokeAttrs} />`,
      ].join('');
    default:
      return '';
  }
}

const CATEGORY_PALETTE: Record<
  MarkerCategory,
  { stroke: string; border: string; bg: string }
> = {
  ORIENTATION: {
    stroke: '#1D4ED8',
    border: '#93C5FD',
    bg: '#FFFFFF',
  },
  POSITION: {
    stroke: '#047857',
    border: '#6EE7B7',
    bg: '#FFFFFF',
  },
  RELATION: {
    stroke: '#0369A1',
    border: '#7DD3FC',
    bg: '#FFFFFF',
  },
};

const NICE_GRID_STEPS = [5, 10, 20, 25, 50, 100, 200];

function pickNiceGridStep(scalePxPerMm: number): { minor: number; major: number } {
  const raw = 28 / Math.max(scalePxPerMm, 0.05);
  const minor = NICE_GRID_STEPS.find((s) => s >= raw) ?? 200;
  return { minor, major: minor * 5 };
}

/**
 * Exports a parametric CAD document into a standards-compliant, multi-layer SVG vector graphic.
 * Organizes content into explicit SVG/Inkscape/Illustrator-compatible `<g>` layers:
 * - `layer-background` (drafting background, coordinate grid, origin triad)
 * - `layer-construction` (construction centerlines & helper geometry)
 * - `layer-geometry` (primary CAD LINE / CIRCLE / ARC contours)
 * - `layer-vertices` (feature endpoints & fixed datum anchors)
 * - `layer-dimensions` (engineering dimension lines, arrows & value boxes)
 * - `layer-constraints` (geometric constraint micro-icon badges & relationship links)
 * - `layer-titleblock` (engineering sheet metadata strip)
 */
export function exportDocumentToSVG(
  doc: CadDocument,
  solveResult: SolveResult,
  options: SvgExportOptions = {}
): SvgExportResult {
  const includeGrid = options.includeGrid ?? true;
  const includeDimensions = options.includeDimensions ?? true;
  const includeConstraints = options.includeConstraints ?? true;
  const includeTitleBlock = options.includeTitleBlock ?? true;

  const bounds = computeDocumentBounds(doc);
  const worldW = Math.max(40, bounds.maxX - bounds.minX);
  const worldH = Math.max(40, bounds.maxY - bounds.minY);
  const worldCenterX = (bounds.minX + bounds.maxX) / 2;
  const worldCenterY = (bounds.minY + bounds.maxY) / 2;

  // Adaptive scale so both small brackets (40mm) and large plates (400mm) render with crisp annotations
  const targetSpanPx = 560;
  const scale = Math.max(1.2, Math.min(6.0, targetSpanPx / Math.max(worldW, worldH)));

  const marginX = 96;
  const marginTop = 76;
  const marginBottom = includeTitleBlock ? 104 : 76;

  const drawW = worldW * scale;
  const drawH = worldH * scale;
  const widthPx = Math.max(520, Math.round(drawW + marginX * 2));
  const heightPx = Math.max(380, Math.round(drawH + marginTop + marginBottom));

  const contentCenterX = widthPx / 2;
  const contentCenterY = marginTop + (heightPx - marginTop - marginBottom) / 2;

  const toSvg = (wx: number, wy: number): Vec2 => ({
    x: contentCenterX + (wx - worldCenterX) * scale,
    y: contentCenterY - (wy - worldCenterY) * scale,
  });

  const toWorld = (sx: number, sy: number): Vec2 => ({
    x: worldCenterX + (sx - contentCenterX) / scale,
    y: worldCenterY - (sy - contentCenterY) / scale,
  });

  const sCenter = toSvg(worldCenterX, worldCenterY);

  // 1. Background & Grid Layer
  const bgLines: string[] = [];
  bgLines.push(
    `    <rect x="0" y="0" width="${widthPx}" height="${heightPx}" fill="#F8FAFC" />`
  );
  bgLines.push(
    `    <rect x="8" y="8" width="${widthPx - 16}" height="${heightPx - 16}" rx="4" fill="none" stroke="#CBD5E1" stroke-width="1" />`
  );

  let gridLineCount = 0;
  if (includeGrid) {
    const { minor, major } = pickNiceGridStep(scale);
    const topLeftW = toWorld(12, 12);
    const botRightW = toWorld(widthPx - 12, heightPx - (includeTitleBlock ? 44 : 12));
    const xStart = Math.floor(topLeftW.x / minor) * minor;
    const xEnd = Math.ceil(botRightW.x / minor) * minor;
    const yStart = Math.floor(botRightW.y / minor) * minor;
    const yEnd = Math.ceil(topLeftW.y / minor) * minor;
    const gridBottom = heightPx - (includeTitleBlock ? 42 : 12);

    bgLines.push('    <g id="grid-lines" opacity="0.9">');
    for (let x = xStart; x <= xEnd; x += minor) {
      const sx = toSvg(x, 0).x;
      if (sx < 12 || sx > widthPx - 12) continue;
      const isMajor = Math.abs(x % major) < 1e-6;
      bgLines.push(
        `      <line x1="${fmt(sx)}" y1="12" x2="${fmt(sx)}" y2="${gridBottom}" stroke="${isMajor ? '#DCE3ED' : '#EFF3F8'}" stroke-width="1" />`
      );
      gridLineCount++;
    }
    for (let y = yStart; y <= yEnd; y += minor) {
      const sy = toSvg(0, y).y;
      if (sy < 12 || sy > gridBottom) continue;
      const isMajor = Math.abs(y % major) < 1e-6;
      bgLines.push(
        `      <line x1="12" y1="${fmt(sy)}" x2="${widthPx - 12}" y2="${fmt(sy)}" stroke="${isMajor ? '#DCE3ED' : '#EFF3F8'}" stroke-width="1" />`
      );
      gridLineCount++;
    }

    // Origin axes & triad if inside viewport
    const origin = toSvg(0, 0);
    if (origin.y >= 12 && origin.y <= gridBottom) {
      bgLines.push(
        `      <line x1="12" y1="${fmt(origin.y)}" x2="${widthPx - 12}" y2="${fmt(origin.y)}" stroke="#DC2626" stroke-opacity="0.24" stroke-width="1" />`
      );
    }
    if (origin.x >= 12 && origin.x <= widthPx - 12) {
      bgLines.push(
        `      <line x1="${fmt(origin.x)}" y1="12" x2="${fmt(origin.x)}" y2="${gridBottom}" stroke="#16A34A" stroke-opacity="0.24" stroke-width="1" />`
      );
    }
    if (
      origin.x >= 16 &&
      origin.x <= widthPx - 36 &&
      origin.y >= 36 &&
      origin.y <= gridBottom - 16
    ) {
      bgLines.push(
        `      <path d="M ${fmt(origin.x)} ${fmt(origin.y)} L ${fmt(origin.x + 20)} ${fmt(origin.y)} M ${fmt(origin.x)} ${fmt(origin.y)} L ${fmt(origin.x)} ${fmt(origin.y - 20)}" stroke="#94A3B8" stroke-width="1.2" fill="none" />`
      );
      bgLines.push(
        `      <text x="${fmt(origin.x + 23)}" y="${fmt(origin.y + 3)}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="9.5" font-weight="600" fill="#64748B">X</text>`
      );
      bgLines.push(
        `      <text x="${fmt(origin.x - 3)}" y="${fmt(origin.y - 24)}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="9.5" font-weight="600" fill="#64748B">Y</text>`
      );
    }
    bgLines.push('    </g>');
  }

  // 2 & 3. Construction & Primary Geometry Layers
  const constructionLines: string[] = [];
  const geometryLines: string[] = [];
  let constructionCount = 0;
  let geometryCount = 0;

  for (const e of Object.values(doc.entities)) {
    if (!isEntityVisible(doc, e)) continue;
    const entLayer = getEntityLayer(doc, e);
    const isFully = solveResult.entityStatus[e.id] === 'FULLY';
    const isAuxOrCenter = e.construction || entLayer.lineStyle !== 'SOLID';
    const stroke =
      entLayer.id !== DEFAULT_LAYER_ID
        ? entLayer.color
        : e.construction
          ? '#64748B'
          : isFully
            ? '#0F172A'
            : '#2563EB';
    const strokeWidth = (e.construction ? 1.25 : entLayer.lineWidth).toFixed(2);
    const layerSvgDash = LAYER_LINE_STYLE_META[entLayer.lineStyle].svgDash;
    const effectiveDash = layerSvgDash || (e.construction ? '7 4 2 4' : '');
    const dashAttr = effectiveDash ? ` stroke-dasharray="${effectiveDash}"` : '';
    const statusAttr = isFully ? 'FULLY' : 'UNDER';
    const layerAttr = ` data-cad-layer="${escapeXml(entLayer.id)}"`;
    const targetArr = isAuxOrCenter ? constructionLines : geometryLines;

    if (e.type === 'LINE') {
      const a = doc.points[e.p1];
      const b = doc.points[e.p2];
      if (!a || !b) continue;
      const sa = toSvg(a.x, a.y);
      const sb = toSvg(b.x, b.y);
      targetArr.push(
        `    <line id="entity-${escapeXml(e.id)}" data-entity-id="${escapeXml(e.id)}" data-handle="${escapeXml(e.handle)}" data-entity-type="LINE" data-dof-status="${statusAttr}"${layerAttr} x1="${fmt(sa.x)}" y1="${fmt(sa.y)}" x2="${fmt(sb.x)}" y2="${fmt(sb.y)}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round"${dashAttr} />`
      );
      if (isAuxOrCenter) constructionCount++;
      else geometryCount++;
    } else if (e.type === 'CIRCLE') {
      const c = doc.points[e.center];
      if (!c) continue;
      const sc = toSvg(c.x, c.y);
      const sr = Math.max(1, e.radius * scale);
      targetArr.push(
        `    <g id="entity-${escapeXml(e.id)}" data-entity-id="${escapeXml(e.id)}" data-handle="${escapeXml(e.handle)}" data-entity-type="CIRCLE" data-dof-status="${statusAttr}"${layerAttr}>`
      );
      targetArr.push(
        `      <circle cx="${fmt(sc.x)}" cy="${fmt(sc.y)}" r="${fmt(sr)}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}"${dashAttr} />`
      );
      targetArr.push(
        `      <path d="M ${fmt(sc.x - 4.5)} ${fmt(sc.y)} L ${fmt(sc.x + 4.5)} ${fmt(sc.y)} M ${fmt(sc.x)} ${fmt(sc.y - 4.5)} L ${fmt(sc.x)} ${fmt(sc.y + 4.5)}" stroke="#94A3B8" stroke-width="1" fill="none" />`
      );
      targetArr.push('    </g>');
      if (isAuxOrCenter) constructionCount++;
      else geometryCount++;
    } else if (e.type === 'ARC') {
      const arc = e as ArcEntity;
      const c = doc.points[arc.center];
      const p1 = doc.points[arc.p1];
      const p2 = doc.points[arc.p2];
      if (!c || !p1 || !p2) continue;
      const sp1 = toSvg(p1.x, p1.y);
      const sp2 = toSvg(p2.x, p2.y);
      const sr = Math.max(1, arc.radius * scale);
      const a1 = Math.atan2(p1.y - c.y, p1.x - c.x);
      const a2 = Math.atan2(p2.y - c.y, p2.x - c.x);
      let delta = arc.ccw ? normAngle(a2 - a1) : normAngle(a1 - a2);
      if (delta <= 1e-6) delta = Math.PI * 2;
      const largeArcFlag = delta > Math.PI ? 1 : 0;
      // SVG Y-axis points downward: world CCW maps to SVG sweep=0, world CW maps to SVG sweep=1
      const sweepFlag = arc.ccw ? 0 : 1;
      targetArr.push(
        `    <path id="entity-${escapeXml(arc.id)}" data-entity-id="${escapeXml(arc.id)}" data-handle="${escapeXml(arc.handle)}" data-entity-type="ARC" data-dof-status="${statusAttr}"${layerAttr} d="M ${fmt(sp1.x)} ${fmt(sp1.y)} A ${fmt(sr)} ${fmt(sr)} 0 ${largeArcFlag} ${sweepFlag} ${fmt(sp2.x)} ${fmt(sp2.y)}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round"${dashAttr} />`
      );
      if (isAuxOrCenter) constructionCount++;
      else geometryCount++;
    }
  }

  // 4. Feature Vertices & Datum Anchors Layer
  const vertexLines: string[] = [];
  let vertexCount = 0;
  for (const p of Object.values(doc.points)) {
    if (!isPointVisible(doc, p.id)) continue;
    const sp = toSvg(p.x, p.y);
    const isFixed =
      p.fixed ||
      Object.values(doc.constraints).some((c) => c.type === 'FIXED' && c.points?.includes(p.id));
    if (isFixed) {
      vertexLines.push(
        `    <polygon id="point-${escapeXml(p.id)}" data-point-id="${escapeXml(p.id)}" data-fixed="true" points="${fmt(sp.x)},${fmt(sp.y - 4.8)} ${fmt(sp.x + 4.8)},${fmt(sp.y)} ${fmt(sp.x)},${fmt(sp.y + 4.8)} ${fmt(sp.x - 4.8)},${fmt(sp.y)}" fill="#059669" />`
      );
    } else {
      vertexLines.push(
        `    <circle id="point-${escapeXml(p.id)}" data-point-id="${escapeXml(p.id)}" cx="${fmt(sp.x)}" cy="${fmt(sp.y)}" r="2.8" fill="#FFFFFF" stroke="#334155" stroke-width="1.2" />`
      );
    }
    vertexCount++;
  }

  // 5. Dimensional Annotations Layer
  const dimLines: string[] = [];
  let dimCount = 0;
  if (includeDimensions) {
    const buildDimBox = (sx: number, sy: number, text: string): string => {
      const approxW = Math.max(36, text.length * 6.8 + 12);
      const h = 18;
      return [
        `      <rect x="${fmt(sx - approxW / 2)}" y="${fmt(sy - h / 2)}" width="${fmt(approxW)}" height="${h}" rx="3" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1" />`,
        `      <text x="${fmt(sx)}" y="${fmt(sy + 3.5)}" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="10.5" font-weight="600" fill="#0F172A">${escapeXml(text)}</text>`,
      ].join('\n');
    };

    for (const c of Object.values(doc.constraints)) {
      const meta = CONSTRAINT_META[c.type];
      if (!meta.isDimensional || c.value === undefined) continue;
      if (!isConstraintVisibleByLayers(doc, c)) continue;
      const dimColor = '#64748B';

      if (c.type === 'DISTANCE') {
        let pA: Vec2 | null = null;
        let pB: Vec2 | null = null;
        if (c.points && c.points.length === 2) {
          pA = doc.points[c.points[0]] ?? null;
          pB = doc.points[c.points[1]] ?? null;
        } else if (c.entities.length === 1) {
          const e = doc.entities[c.entities[0]];
          if (e?.type === 'LINE') {
            pA = doc.points[e.p1] ?? null;
            pB = doc.points[e.p2] ?? null;
          }
        } else if (c.entities.length === 2) {
          const e1 = doc.entities[c.entities[0]];
          const e2 = doc.entities[c.entities[1]];
          if (e1?.type === 'LINE' && e2?.type === 'LINE') {
            const a1 = doc.points[e1.p1];
            const a2 = doc.points[e1.p2];
            const b1 = doc.points[e2.p1];
            const b2 = doc.points[e2.p2];
            if (a1 && a2 && b1 && b2) {
              pA = { x: (a1.x + a2.x) / 2, y: (a1.y + a2.y) / 2 };
              pB = { x: (b1.x + b2.x) / 2, y: (b1.y + b2.y) / 2 };
            }
          } else if (
            (e1?.type === 'CIRCLE' || e1?.type === 'ARC') &&
            (e2?.type === 'CIRCLE' || e2?.type === 'ARC')
          ) {
            pA = doc.points[e1.center] ?? null;
            pB = doc.points[e2.center] ?? null;
          }
        }

        if (pA && pB) {
          const sA = toSvg(pA.x, pA.y);
          const sB = toSvg(pB.x, pB.y);
          const dx = sB.x - sA.x;
          const dy = sB.y - sA.y;
          const lenPx = Math.hypot(dx, dy);
          if (lenPx < 4) continue;

          let nx = -dy / lenPx;
          let ny = dx / lenPx;
          const sMid = { x: (sA.x + sB.x) / 2, y: (sA.y + sB.y) / 2 };
          if ((sMid.x - sCenter.x) * nx + (sMid.y - sCenter.y) * ny < 0) {
            nx = -nx;
            ny = -ny;
          }

          const offsetPx = c.points ? 18 : 26;
          const dA = { x: sA.x + nx * offsetPx, y: sA.y + ny * offsetPx };
          const dB = { x: sB.x + nx * offsetPx, y: sB.y + ny * offsetPx };
          const ang = Math.atan2(dB.y - dA.y, dB.x - dA.x);
          const label = `${c.value.toFixed(1)}`;

          dimLines.push(
            `    <g id="dim-${escapeXml(c.id)}" data-constraint-id="${escapeXml(c.id)}" data-constraint-type="DISTANCE" data-value="${escapeXml(label)}">`
          );
          dimLines.push(
            `      <title>${escapeXml(`${meta.label} ${label} mm`)}</title>`
          );
          dimLines.push(
            `      <line x1="${fmt(sA.x + nx * 4)}" y1="${fmt(sA.y + ny * 4)}" x2="${fmt(dA.x + nx * 4)}" y2="${fmt(dA.y + ny * 4)}" stroke="${dimColor}" stroke-width="1" />`
          );
          dimLines.push(
            `      <line x1="${fmt(sB.x + nx * 4)}" y1="${fmt(sB.y + ny * 4)}" x2="${fmt(dB.x + nx * 4)}" y2="${fmt(dB.y + ny * 4)}" stroke="${dimColor}" stroke-width="1" />`
          );
          dimLines.push(
            `      <line x1="${fmt(dA.x)}" y1="${fmt(dA.y)}" x2="${fmt(dB.x)}" y2="${fmt(dB.y)}" stroke="${dimColor}" stroke-width="1" />`
          );
          dimLines.push(`      ${buildArrowPolygon(dB.x, dB.y, ang, dimColor)}`);
          dimLines.push(`      ${buildArrowPolygon(dA.x, dA.y, ang + Math.PI, dimColor)}`);
          dimLines.push(buildDimBox((dA.x + dB.x) / 2, (dA.y + dB.y) / 2, label));
          dimLines.push('    </g>');
          dimCount++;
        }
      } else if (c.type === 'RADIUS' || c.type === 'DIAMETER') {
        const e = doc.entities[c.entities[0]];
        if (e && (e.type === 'CIRCLE' || e.type === 'ARC')) {
          const ctr = doc.points[e.center];
          if (!ctr) continue;
          const sc = toSvg(ctr.x, ctr.y);
          const sr = e.radius * scale;
          const ang = e.type === 'CIRCLE' ? -Math.PI / 4 : -Math.PI / 3;
          const edgeX = sc.x + Math.cos(ang) * sr;
          const edgeY = sc.y + Math.sin(ang) * sr;
          const labelX = sc.x + Math.cos(ang) * (sr + 26);
          const labelY = sc.y + Math.sin(ang) * (sr + 26);
          const prefix = c.type === 'DIAMETER' ? 'Ø' : 'R';
          const label = `${prefix}${c.value.toFixed(1)}`;

          dimLines.push(
            `    <g id="dim-${escapeXml(c.id)}" data-constraint-id="${escapeXml(c.id)}" data-constraint-type="${c.type}" data-value="${escapeXml(label)}">`
          );
          dimLines.push(
            `      <title>${escapeXml(`${meta.label} ${label} mm`)}</title>`
          );
          dimLines.push(
            `      <line x1="${fmt(sc.x)}" y1="${fmt(sc.y)}" x2="${fmt(labelX)}" y2="${fmt(labelY)}" stroke="${dimColor}" stroke-width="1" />`
          );
          dimLines.push(`      ${buildArrowPolygon(edgeX, edgeY, ang, dimColor)}`);
          dimLines.push(buildDimBox(labelX, labelY, label));
          dimLines.push('    </g>');
          dimCount++;
        }
      } else if (c.type === 'ANGLE' && c.entities.length === 2) {
        const e1 = doc.entities[c.entities[0]] as LineEntity | undefined;
        const e2 = doc.entities[c.entities[1]] as LineEntity | undefined;
        if (e1?.type === 'LINE' && e2?.type === 'LINE') {
          const a1 = doc.points[e1.p1];
          const a2 = doc.points[e1.p2];
          const b1 = doc.points[e2.p1];
          const b2 = doc.points[e2.p2];
          if (a1 && a2 && b1 && b2) {
            const geom = computeSegmentAngleGeometry(
              a1,
              a2,
              b1,
              b2,
              c.angleOrient,
              Boolean(c.angleReflex)
            );
            const len1 = dist(a1, a2);
            const len2 = dist(b1, b2);
            const maxSegLen = Math.max(len1, len2, 1);
            const v = geom.vertex;
            const p1ProjA = v ? dot({ x: a1.x - v.x, y: a1.y - v.y }, geom.u1) : 0;
            const p1ProjB = v ? dot({ x: a2.x - v.x, y: a2.y - v.y }, geom.u1) : 0;
            const p2ProjA = v ? dot({ x: b1.x - v.x, y: b1.y - v.y }, geom.u2) : 0;
            const p2ProjB = v ? dot({ x: b2.x - v.x, y: b2.y - v.y }, geom.u2) : 0;
            const minP1 = Math.min(p1ProjA, p1ProjB);
            const maxP1 = Math.max(p1ProjA, p1ProjB);
            const minP2 = Math.min(p2ProjA, p2ProjB);
            const maxP2 = Math.max(p2ProjA, p2ProjB);

            const label = `${c.value.toFixed(1)}°`;
            dimLines.push(
              `    <g id="dim-${escapeXml(c.id)}" data-constraint-id="${escapeXml(c.id)}" data-constraint-type="ANGLE" data-value="${escapeXml(label)}">`
            );
            dimLines.push(`      <title>${escapeXml(`${meta.label} ${label}`)}</title>`);

            const canDrawArc =
              v !== null &&
              Math.abs(geom.delta) > 0.02 &&
              Math.max(minP1, minP2) < maxSegLen * 4;

            if (canDrawArc && v) {
              const sv = toSvg(v.x, v.y);
              let arcRWorld: number;
              if (minP1 <= 1e-3 && minP2 <= 1e-3) {
                const targetPx = Math.max(24, Math.min(54, Math.min(len1, len2) * scale * 0.36));
                arcRWorld = targetPx / Math.max(scale, 1e-4);
                const maxArm = Math.min(Math.max(maxP1, 0), Math.max(maxP2, 0));
                if (maxArm > 1e-3) {
                  arcRWorld = Math.min(arcRWorld, maxArm * 0.85);
                }
              } else {
                const startDist = Math.max(0, Math.max(minP1, minP2));
                arcRWorld = startDist + Math.min(len1, len2) * 0.28;
              }
              const arcRPx = Math.max(14, arcRWorld * scale);
              const actualRWorld = arcRPx / Math.max(scale, 1e-4);

              const sAng1 = -geom.ang1;
              const sAng2 = -geom.ang2;
              const anticlockwise = geom.delta > 0;
              const sweepFlag = anticlockwise ? 0 : 1;
              const stepSign = anticlockwise ? -1 : 1;

              const arcPt1 = toSvg(
                v.x + actualRWorld * Math.cos(geom.ang1),
                v.y + actualRWorld * Math.sin(geom.ang1)
              );
              const arcPt2 = toSvg(
                v.x + actualRWorld * Math.cos(geom.ang2),
                v.y + actualRWorld * Math.sin(geom.ang2)
              );

              const emitExtIfNeeded = (
                pA: Vec2,
                pB: Vec2,
                projA: number,
                projB: number,
                arcPt: Vec2
              ) => {
                const lo = Math.min(projA, projB);
                const hi = Math.max(projA, projB);
                if (actualRWorld < lo - 1e-3 || actualRWorld > hi + 1e-3) {
                  const nearest =
                    Math.abs(projA - actualRWorld) <= Math.abs(projB - actualRWorld) ? pA : pB;
                  const sNear = toSvg(nearest.x, nearest.y);
                  dimLines.push(
                    `      <line x1="${fmt(sNear.x)}" y1="${fmt(sNear.y)}" x2="${fmt(arcPt.x)}" y2="${fmt(arcPt.y)}" stroke="${dimColor}" stroke-opacity="0.65" stroke-width="1" stroke-dasharray="3 3" />`
                  );
                }
              };
              emitExtIfNeeded(a1, a2, p1ProjA, p1ProjB, arcPt1);
              emitExtIfNeeded(b1, b2, p2ProjA, p2ProjB, arcPt2);

              const largeArcFlag = Math.abs(geom.delta) > Math.PI ? 1 : 0;
              dimLines.push(
                `      <path d="M ${fmt(arcPt1.x)} ${fmt(arcPt1.y)} A ${fmt(arcRPx)} ${fmt(arcRPx)} 0 ${largeArcFlag} ${sweepFlag} ${fmt(arcPt2.x)} ${fmt(arcPt2.y)}" fill="none" stroke="${dimColor}" stroke-width="1" />`
              );
              dimLines.push(
                `      ${buildArrowPolygon(arcPt1.x, arcPt1.y, sAng1 - stepSign * (Math.PI / 2), dimColor)}`
              );
              dimLines.push(
                `      ${buildArrowPolygon(arcPt2.x, arcPt2.y, sAng2 + stepSign * (Math.PI / 2), dimColor)}`
              );

              const chordPx = 2 * arcRPx * Math.sin(Math.abs(geom.delta) / 2);
              const labelRPx = chordPx >= 46 ? arcRPx : arcRPx + 18;
              const labelX = sv.x + labelRPx * Math.cos(-geom.midAng);
              const labelY = sv.y + labelRPx * Math.sin(-geom.midAng);
              dimLines.push(buildDimBox(labelX, labelY, label));
            } else {
              const m1 = toSvg((a1.x + a2.x) / 2, (a1.y + a2.y) / 2);
              const m2 = toSvg((b1.x + b2.x) / 2, (b1.y + b2.y) / 2);
              dimLines.push(buildDimBox((m1.x + m2.x) / 2, (m1.y + m2.y) / 2, label));
            }

            dimLines.push('    </g>');
            dimCount++;
          }
        }
      }
    }
  }

  // 6. Geometric Constraint Markers Layer
  const constraintLines: string[] = [];
  let constraintMarkerCount = 0;
  if (includeConstraints) {
    const markers = computeConstraintMarkers(doc);
    const glyphPlacedCount: Record<string, number> = {};

    // Paired connector lines for binary relation constraints
    const byConstraint = new Map<string, ConstraintMarker[]>();
    for (const m of markers) {
      const list = byConstraint.get(m.constraintId) ?? [];
      list.push(m);
      byConstraint.set(m.constraintId, list);
    }

    for (const [cid, list] of byConstraint) {
      if (list.length >= 2) {
        const s1 = toSvg(list[0].x, list[0].y);
        const s2 = toSvg(list[1].x, list[1].y);
        constraintLines.push(
          `    <line data-constraint-link="${escapeXml(cid)}" x1="${fmt(s1.x)}" y1="${fmt(s1.y)}" x2="${fmt(s2.x)}" y2="${fmt(s2.y)}" stroke="#2563EB" stroke-opacity="0.38" stroke-width="1.15" stroke-dasharray="4 3" />`
        );
      }
    }

    for (const m of markers) {
      const idx = glyphPlacedCount[m.anchorKey] ?? 0;
      glyphPlacedCount[m.anchorKey] = idx + 1;
      const s = toSvg(m.x, m.y);
      const pal = CATEGORY_PALETTE[m.category];
      const gx = s.x + 12 + idx * 20;
      const gy = s.y - 12;
      const half = 8;

      constraintLines.push(
        `    <g id="constraint-${escapeXml(m.constraintId)}-${idx}" data-constraint-id="${escapeXml(m.constraintId)}" data-constraint-type="${m.type}" data-category="${m.category}">`
      );
      constraintLines.push(`      <title>${escapeXml(m.tooltip)}</title>`);
      if (idx === 0) {
        constraintLines.push(
          `      <line x1="${fmt(s.x + 2)}" y1="${fmt(s.y - 2)}" x2="${fmt(gx - 6)}" y2="${fmt(gy + 6)}" stroke="#94A3B8" stroke-opacity="0.65" stroke-width="1" />`
        );
      }
      constraintLines.push(
        `      <rect x="${fmt(gx - half)}" y="${fmt(gy - half)}" width="${half * 2}" height="${half * 2}" rx="4" fill="${pal.bg}" fill-opacity="0.94" stroke="${pal.border}" stroke-width="1.1" />`
      );
      constraintLines.push(
        `      ${buildConstraintGlyphElements(m.type, gx, gy, pal.stroke)}`
      );
      constraintLines.push('    </g>');
      constraintMarkerCount++;
    }
  }

  // 7. Engineering Title Block Layer
  const titleBlockLines: string[] = [];
  if (includeTitleBlock) {
    const barY = heightPx - 36;
    const dofLabel =
      solveResult.status === 'FULLY_CONSTRAINED'
        ? '完全约束 (DOF=0)'
        : solveResult.status === 'UNDER_CONSTRAINED'
          ? `欠约束 (DOF=${solveResult.dof})`
          : '过约束异常';
    const metaText = `单位: ${doc.units} · ${dofLabel} · 图元 ${geometryCount + constructionCount} · 尺寸 ${dimCount} · 几何约束 ${constraintMarkerCount}`;
    titleBlockLines.push(
      `    <rect x="8" y="${barY}" width="${widthPx - 16}" height="28" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1" />`
    );
    titleBlockLines.push(
      `    <text x="18" y="${barY + 18}" font-family="-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="11" font-weight="600" fill="#0F172A">eCutCAD · ${escapeXml(doc.name)}</text>`
    );
    titleBlockLines.push(
      `    <text x="${widthPx - 18}" y="${barY + 18}" text-anchor="end" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="10" fill="#475569">${escapeXml(metaText)}</text>`
    );
  }

  const layers: SvgLayerSummary[] = [
    {
      id: 'layer-background',
      label: '背景与坐标网格',
      count: gridLineCount,
      visible: includeGrid,
    },
    ...(constructionCount > 0
      ? [
          {
            id: 'layer-construction',
            label: '构造辅助线',
            count: constructionCount,
            visible: true,
          },
        ]
      : []),
    {
      id: 'layer-geometry',
      label: '几何轮廓',
      count: geometryCount,
      visible: true,
    },
    {
      id: 'layer-vertices',
      label: '特征顶点与基准',
      count: vertexCount,
      visible: true,
    },
    {
      id: 'layer-dimensions',
      label: '几何尺寸标注',
      count: dimCount,
      visible: includeDimensions,
    },
    {
      id: 'layer-constraints',
      label: '几何约束标记',
      count: constraintMarkerCount,
      visible: includeConstraints,
    },
    {
      id: 'layer-titleblock',
      label: '工程图签',
      count: includeTitleBlock ? 1 : 0,
      visible: includeTitleBlock,
    },
  ];

  const svgParts: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${widthPx}" height="${heightPx}" viewBox="0 0 ${widthPx} ${heightPx}" data-generator="eCutCAD" data-units="${escapeXml(doc.units)}" data-px-per-mm="${fmt(scale, 4)}">`,
    `  <title>${escapeXml(doc.name)} — eCutCAD 参数化工程矢量图</title>`,
    `  <desc>由 eCutCAD 导出的分层标准矢量图形（包含几何轮廓、尺寸标注与约束标记图层）</desc>`,
    `  <g id="layer-background" data-layer="background" inkscape:groupmode="layer" inkscape:label="背景与坐标网格">`,
    ...bgLines,
    `  </g>`,
  ];

  if (constructionLines.length > 0) {
    svgParts.push(
      `  <g id="layer-construction" data-layer="construction" inkscape:groupmode="layer" inkscape:label="构造辅助线">`,
      ...constructionLines,
      `  </g>`
    );
  }

  svgParts.push(
    `  <g id="layer-geometry" data-layer="geometry" inkscape:groupmode="layer" inkscape:label="几何轮廓">`,
    ...geometryLines,
    `  </g>`,
    `  <g id="layer-vertices" data-layer="vertices" inkscape:groupmode="layer" inkscape:label="特征顶点与基准">`,
    ...vertexLines,
    `  </g>`
  );

  if (includeDimensions) {
    svgParts.push(
      `  <g id="layer-dimensions" data-layer="dimensions" inkscape:groupmode="layer" inkscape:label="几何尺寸标注">`,
      ...dimLines,
      `  </g>`
    );
  }

  if (includeConstraints) {
    svgParts.push(
      `  <g id="layer-constraints" data-layer="constraints" inkscape:groupmode="layer" inkscape:label="几何约束标记">`,
      ...constraintLines,
      `  </g>`
    );
  }

  if (includeTitleBlock) {
    svgParts.push(
      `  <g id="layer-titleblock" data-layer="titleblock" inkscape:groupmode="layer" inkscape:label="工程图签">`,
      ...titleBlockLines,
      `  </g>`
    );
  }

  svgParts.push(`</svg>`);

  return {
    svg: `${svgParts.join('\n')}\n`,
    widthPx,
    heightPx,
    scalePxPerMm: scale,
    layers,
  };
}
