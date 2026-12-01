/**
 * Standard AutoCAD-Compatible ASCII DXF Exporter (AC1009 / R12)
 *
 * Produces clean, production-ready ASCII DXF files compatible with AutoCAD, LibreCAD,
 * QCAD, Fusion 360, SolidWorks, and laser/CNC CAM software:
 * - HEADER: $ACADVER (AC1009), $INSUNITS (4 = mm), $MEASUREMENT (1 = metric),
 *   $LTSCALE, $EXTMIN / $EXTMAX bounding extents.
 * - TABLES:
 *   - LTYPE table with standard engineering linetypes (CONTINUOUS, DASHED, CENTER, DOTTED).
 *   - LAYER table exporting every document layer with ACI color mapping, visibility
 *     (off layers encoded as negative ACI color per DXF spec), lock flag (70 = 4),
 *     and assigned linetype name.
 * - ENTITIES: LINE, CIRCLE, ARC with handles (5), layer names (8), explicit linetype (6)
 *   for construction/override geometry, and optional TEXT dimension annotations on layer DIMENSIONS.
 */

import { computeDocumentBounds } from './document';
import { getDocumentLayers, getEntityLayer } from './layers';
import { CadDocument, CadLayer, LayerLineStyle } from './types';

export interface DxfExportOptions {
  /** Skip entities residing on hidden layers (default: false -> export all, hidden layers marked off in LAYER table) */
  visibleLayersOnly?: boolean;
  /** Include dimensional constraint values as CAD TEXT entities on DIMENSIONS layer (default: true) */
  includeDimensionText?: boolean;
  /** Line-type global scale factor $LTSCALE (default: 1.0) */
  ltScale?: number;
}

export interface DxfExportResult {
  dxf: string;
  entityCount: number;
  layerCount: number;
  ltypeCount: number;
  annotationCount: number;
  skippedHiddenCount: number;
}

/**
 * Map UI hex colors to standard AutoCAD Color Index (ACI 1–7 / 8–9).
 * 1=Red, 2=Yellow, 3=Green, 4=Cyan, 5=Blue, 6=Magenta, 7=White/Black
 */
export function hexToAciColor(hex: string): number {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length !== 6) return 7;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return 7;

  // Dark / neutral contour ink -> ACI 7 (White/Black adaptive in AutoCAD)
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  if (maxC - minC < 30) {
    return maxC < 90 ? 7 : 8;
  }

  const palette: Array<{ aci: number; r: number; g: number; b: number }> = [
    { aci: 1, r: 220, g: 38, b: 38 }, // Red
    { aci: 2, r: 217, g: 119, b: 6 }, // Yellow/Amber
    { aci: 3, r: 5, g: 150, b: 105 }, // Green
    { aci: 4, r: 2, g: 132, b: 199 }, // Cyan
    { aci: 5, r: 79, g: 70, b: 229 }, // Blue/Indigo
    { aci: 6, r: 124, g: 58, b: 237 }, // Magenta/Violet
  ];

  let bestAci = 7;
  let bestDist = Infinity;
  for (const p of palette) {
    const d = (r - p.r) ** 2 + (g - p.g) ** 2 + (b - p.b) ** 2;
    if (d < bestDist) {
      bestDist = d;
      bestAci = p.aci;
    }
  }
  return bestAci;
}

export function lineStyleToDxfLtype(style: LayerLineStyle): string {
  switch (style) {
    case 'DASHED':
      return 'DASHED';
    case 'CENTER':
      return 'CENTER';
    case 'DOTTED':
      return 'DOTTED';
    case 'SOLID':
    default:
      return 'CONTINUOUS';
  }
}

function sanitizeDxfLayerName(name: string): string {
  const cleaned = name.trim().replace(/[<>/\\":;?*|=`,\r\n]/g, '_');
  return cleaned || '0';
}

function emitLtypeTable(out: string[]): number {
  const ltypes: Array<{
    name: string;
    desc: string;
    pattern: number[];
  }> = [
    { name: 'CONTINUOUS', desc: 'Solid line', pattern: [] },
    { name: 'DASHED', desc: 'Dashed __ __ __', pattern: [6.0, -3.0] },
    { name: 'CENTER', desc: 'Center ____ _ ____', pattern: [12.0, -3.0, 2.0, -3.0] },
    { name: 'DOTTED', desc: 'Dotted . . . .', pattern: [0.5, -2.5] },
  ];

  out.push('0', 'TABLE', '2', 'LTYPE', '70', String(ltypes.length));
  for (const lt of ltypes) {
    const totalLen = lt.pattern.reduce((acc, v) => acc + Math.abs(v), 0);
    out.push(
      '0',
      'LTYPE',
      '2',
      lt.name,
      '70',
      '0',
      '3',
      lt.desc,
      '72',
      '65',
      '73',
      String(lt.pattern.length),
      '40',
      totalLen.toFixed(4)
    );
    for (const seg of lt.pattern) {
      out.push('49', seg.toFixed(4));
    }
  }
  out.push('0', 'ENDTAB');
  return ltypes.length;
}

function emitLayerTable(out: string[], layers: CadLayer[], includeDimLayer: boolean): number {
  const entries = [...layers];
  const hasDimLayer = entries.some((l) => sanitizeDxfLayerName(l.id).toUpperCase() === 'DIMENSIONS');
  const totalLayers = entries.length + (includeDimLayer && !hasDimLayer ? 1 : 0);

  out.push('0', 'TABLE', '2', 'LAYER', '70', String(totalLayers));
  for (const layer of entries) {
    const dxfName = sanitizeDxfLayerName(layer.id);
    const aci = hexToAciColor(layer.color);
    // Per AutoCAD DXF spec: negative color number turns layer OFF; flag 70 bit 4 marks layer LOCKED
    const colorCode = layer.visible ? aci : -aci;
    const flags = layer.locked ? 4 : 0;
    const ltype = lineStyleToDxfLtype(layer.lineStyle);

    out.push(
      '0',
      'LAYER',
      '2',
      dxfName,
      '70',
      String(flags),
      '62',
      String(colorCode),
      '6',
      ltype
    );
  }

  if (includeDimLayer && !hasDimLayer) {
    out.push('0', 'LAYER', '2', 'DIMENSIONS', '70', '0', '62', '5', '6', 'CONTINUOUS');
  }

  out.push('0', 'ENDTAB');
  return totalLayers;
}

/**
 * Export a unified CadDocument into a complete standard ASCII DXF document with metadata summary.
 */
export function exportDocumentToStandardDXF(
  doc: CadDocument,
  options: DxfExportOptions = {}
): DxfExportResult {
  const visibleLayersOnly = options.visibleLayersOnly ?? false;
  const includeDimensionText = options.includeDimensionText ?? true;
  const ltScale = options.ltScale ?? 1.0;

  const bounds = computeDocumentBounds(doc);
  const layers = getDocumentLayers(doc);
  const dimConstraints = includeDimensionText
    ? Object.values(doc.constraints).filter(
        (c) =>
          (c.type === 'DISTANCE' ||
            c.type === 'RADIUS' ||
            c.type === 'DIAMETER' ||
            c.type === 'ANGLE') &&
          c.value !== undefined
      )
    : [];

  const out: string[] = [];

  // 1. HEADER SECTION
  out.push(
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$ACADVER',
    '1',
    'AC1009',
    '9',
    '$INSUNITS',
    '70',
    '4', // Millimeters
    '9',
    '$MEASUREMENT',
    '70',
    '1', // Metric
    '9',
    '$LTSCALE',
    '40',
    ltScale.toFixed(4),
    '9',
    '$EXTMIN',
    '10',
    bounds.minX.toFixed(4),
    '20',
    bounds.minY.toFixed(4),
    '30',
    '0.0000',
    '9',
    '$EXTMAX',
    '10',
    bounds.maxX.toFixed(4),
    '20',
    bounds.maxY.toFixed(4),
    '30',
    '0.0000',
    '0',
    'ENDSEC'
  );

  // 2. TABLES SECTION (LTYPE + LAYER)
  out.push('0', 'SECTION', '2', 'TABLES');
  const ltypeCount = emitLtypeTable(out);
  const layerCount = emitLayerTable(out, layers, dimConstraints.length > 0);
  out.push('0', 'ENDSEC');

  // 3. ENTITIES SECTION
  out.push('0', 'SECTION', '2', 'ENTITIES');

  let entityCount = 0;
  let skippedHiddenCount = 0;

  for (const e of Object.values(doc.entities)) {
    const layerMeta = getEntityLayer(doc, e);
    if (visibleLayersOnly && !layerMeta.visible) {
      skippedHiddenCount++;
      continue;
    }

    const layerName = sanitizeDxfLayerName(e.layer || '0');
    const explicitLtype = e.construction ? 'DASHED' : null;

    if (e.type === 'LINE') {
      const p1 = doc.points[e.p1];
      const p2 = doc.points[e.p2];
      if (!p1 || !p2) continue;
      out.push('0', 'LINE', '5', e.handle, '8', layerName);
      if (explicitLtype) out.push('6', explicitLtype);
      out.push(
        '10',
        p1.x.toFixed(4),
        '20',
        p1.y.toFixed(4),
        '30',
        '0.0000',
        '11',
        p2.x.toFixed(4),
        '21',
        p2.y.toFixed(4),
        '31',
        '0.0000'
      );
      entityCount++;
    } else if (e.type === 'CIRCLE') {
      const c = doc.points[e.center];
      if (!c) continue;
      out.push('0', 'CIRCLE', '5', e.handle, '8', layerName);
      if (explicitLtype) out.push('6', explicitLtype);
      out.push(
        '10',
        c.x.toFixed(4),
        '20',
        c.y.toFixed(4),
        '30',
        '0.0000',
        '40',
        e.radius.toFixed(4)
      );
      entityCount++;
    } else if (e.type === 'ARC') {
      const c = doc.points[e.center];
      const p1 = doc.points[e.p1];
      const p2 = doc.points[e.p2];
      if (!c || !p1 || !p2) continue;
      const a1 = ((Math.atan2(p1.y - c.y, p1.x - c.x) * 180) / Math.PI + 360) % 360;
      const a2 = ((Math.atan2(p2.y - c.y, p2.x - c.x) * 180) / Math.PI + 360) % 360;
      const startAng = e.ccw ? a1 : a2;
      const endAng = e.ccw ? a2 : a1;
      out.push('0', 'ARC', '5', e.handle, '8', layerName);
      if (explicitLtype) out.push('6', explicitLtype);
      out.push(
        '10',
        c.x.toFixed(4),
        '20',
        c.y.toFixed(4),
        '30',
        '0.0000',
        '40',
        e.radius.toFixed(4),
        '50',
        startAng.toFixed(4),
        '51',
        endAng.toFixed(4)
      );
      entityCount++;
    }
  }

  // Optional dimension TEXT annotations on DIMENSIONS layer
  let annotationCount = 0;
  let textHandleSeq = 0xd000;
  const span = Math.max(20, bounds.maxX - bounds.minX, bounds.maxY - bounds.minY);
  const textHeight = Math.max(2.5, Math.min(8, span * 0.03));

  for (const c of dimConstraints) {
    if (visibleLayersOnly && c.entities.some((eid) => !getEntityLayer(doc, eid).visible)) {
      continue;
    }
    let anchor: { x: number; y: number } | null = null;
    let label = '';

    if (c.type === 'DISTANCE' && c.entities.length === 1) {
      const l = doc.entities[c.entities[0]];
      if (l?.type === 'LINE') {
        const a = doc.points[l.p1];
        const b = doc.points[l.p2];
        if (a && b) {
          anchor = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + textHeight * 0.6 };
          label = `${c.value!.toFixed(1)}`;
        }
      }
    } else if ((c.type === 'RADIUS' || c.type === 'DIAMETER') && c.entities.length === 1) {
      const r = doc.entities[c.entities[0]];
      if (r && (r.type === 'CIRCLE' || r.type === 'ARC')) {
        const ctr = doc.points[r.center];
        if (ctr) {
          anchor = {
            x: ctr.x + r.radius * 0.7,
            y: ctr.y + r.radius * 0.7,
          };
          label = c.type === 'DIAMETER' ? `%%c${c.value!.toFixed(1)}` : `R${c.value!.toFixed(1)}`;
        }
      }
    } else if (c.type === 'ANGLE' && c.entities.length === 2) {
      const l1 = doc.entities[c.entities[0]];
      if (l1?.type === 'LINE') {
        const a = doc.points[l1.p1];
        if (a) {
          anchor = { x: a.x + textHeight, y: a.y + textHeight };
          label = `${c.value!.toFixed(1)}%%d`;
        }
      }
    }

    if (anchor && label) {
      const handle = (textHandleSeq++).toString(16).toUpperCase();
      out.push(
        '0',
        'TEXT',
        '5',
        handle,
        '8',
        'DIMENSIONS',
        '10',
        anchor.x.toFixed(4),
        '20',
        anchor.y.toFixed(4),
        '30',
        '0.0000',
        '40',
        textHeight.toFixed(4),
        '1',
        label
      );
      annotationCount++;
    }
  }

  out.push('0', 'ENDSEC', '0', 'EOF');

  return {
    dxf: out.join('\n'),
    entityCount,
    layerCount,
    ltypeCount,
    annotationCount,
    skippedHiddenCount,
  };
}
