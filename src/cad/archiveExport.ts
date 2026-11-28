import { computeSegmentAngleGeometry, dist, pointToLineSignedDist } from './math';
import {
  ArcEntity,
  CadConstraint,
  CadDocument,
  CadEntity,
  CONSTRAINT_META,
  ConstraintId,
  ConstraintType,
  DofLevel,
  EntityId,
  LineEntity,
  SolveResult,
} from './types';

export interface ArchiveMetadata {
  documentName: string;
  units: 'mm';
  sourceFormat: string;
  exportedAt: string;
  statusLabel: string;
  dof: number;
  jacobianRank: number;
  totalParams: number;
  entityCount: number;
  pointCount: number;
  geometricConstraintCount: number;
  dimensionalConstraintCount: number;
}

export type DimensionDriveMode = '驱动尺寸' | '几何推导' | '自由欠约束';

export interface EntityDimensionRow {
  index: number;
  entityId: EntityId;
  handle: string;
  entityType: CadEntity['type'];
  typeLabel: string;
  layer: string;
  /** Engineering variable identifier, e.g. L_L1, Ø_C1, R_A1 */
  varCode: string;
  /** Primary dimensional attribute label: 长度 L / 直径 Ø / 半径 R */
  primaryDimLabel: string;
  /** Computed primary dimensional value in mm */
  value: number;
  unit: 'mm';
  /** Secondary geometry parameters (coordinates, angle, radius, sweep) */
  secondaryParams: string;
  driveMode: DimensionDriveMode;
  drivingConstraintId: ConstraintId | null;
  drivingVarCode: string | null;
  dofRemaining: number;
  dofMax: number;
  dofLevel: DofLevel;
  dofStatusLabel: string;
  relatedConstraints: string[];
}

export interface ConstraintChecklistRow {
  index: number;
  constraintId: ConstraintId;
  /** Variable tag for dimensional constraints (e.g. D1, Ø1, R1, A1) or "—" for geometric */
  varCode: string;
  category: '尺寸驱动' | '几何关系';
  type: ConstraintType;
  typeLabel: string;
  symbol: string;
  targets: string;
  nominalValue: string;
  actualValue: string;
  residual: string;
  source: '自动约束' | '手动定义';
}

export interface EngineeringArchiveReport {
  metadata: ArchiveMetadata;
  entityDimensions: EntityDimensionRow[];
  constraints: ConstraintChecklistRow[];
}

function formatNum(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return (0).toFixed(digits);
  const rounded = Number(v.toFixed(digits));
  const cleaned = Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
  return cleaned.toFixed(digits);
}

function getDofStatusLabel(level: DofLevel): string {
  if (level === 'FULLY') return '完全约束';
  if (level === 'PARTIAL') return '部分约束';
  return '高自由度';
}

function getDocStatusLabel(status: SolveResult['status']): string {
  if (status === 'FULLY_CONSTRAINED') return '完全约束';
  if (status === 'UNDER_CONSTRAINED') return '欠约束';
  return '过约束/求解异常';
}

function getSourceFormatLabel(format?: CadDocument['sourceFormat']): string {
  switch (format) {
    case 'DWG':
      return 'DWG 导入';
    case 'DXF':
      return 'DXF 导入';
    case 'PDF':
      return 'PDF 导入';
    case 'SVG':
      return 'SVG 导入';
    default:
      return '参数化草图';
  }
}

function computeArcSweepDeg(doc: CadDocument, arc: ArcEntity): number {
  const c = doc.points[arc.center];
  const a = doc.points[arc.p1];
  const b = doc.points[arc.p2];
  if (!c || !a || !b) return 0;
  const a1 = Math.atan2(a.y - c.y, a.x - c.x);
  const a2 = Math.atan2(b.y - c.y, b.x - c.x);
  let sweep = arc.ccw ? a2 - a1 : a1 - a2;
  while (sweep <= 0) sweep += Math.PI * 2;
  while (sweep > Math.PI * 2) sweep -= Math.PI * 2;
  return (sweep * 180) / Math.PI;
}

function computeConstraintActualValue(
  doc: CadDocument,
  c: CadConstraint
): { actualNum: number | null; unit: string; display: string } {
  const meta = CONSTRAINT_META[c.type];
  if (!meta.isDimensional) {
    return { actualNum: null, unit: '', display: '几何满足' };
  }

  if (c.type === 'RADIUS') {
    const e = doc.entities[c.entities[0]];
    if (e && (e.type === 'CIRCLE' || e.type === 'ARC')) {
      return { actualNum: e.radius, unit: 'mm', display: `R${formatNum(e.radius)} mm` };
    }
  }

  if (c.type === 'DIAMETER') {
    const e = doc.entities[c.entities[0]];
    if (e && (e.type === 'CIRCLE' || e.type === 'ARC')) {
      const d = e.radius * 2;
      return { actualNum: d, unit: 'mm', display: `Ø${formatNum(d)} mm` };
    }
  }

  if (c.type === 'DISTANCE') {
    if (c.points && c.points.length >= 2) {
      const p1 = doc.points[c.points[0]];
      const p2 = doc.points[c.points[1]];
      if (p1 && p2) {
        const d = dist(p1, p2);
        return { actualNum: d, unit: 'mm', display: `${formatNum(d)} mm` };
      }
    }
    if (c.entities.length === 1) {
      const e = doc.entities[c.entities[0]];
      if (e?.type === 'LINE') {
        const p1 = doc.points[e.p1];
        const p2 = doc.points[e.p2];
        if (p1 && p2) {
          const d = dist(p1, p2);
          return { actualNum: d, unit: 'mm', display: `${formatNum(d)} mm` };
        }
      }
    }
    if (c.entities.length >= 2) {
      const e1 = doc.entities[c.entities[0]];
      const e2 = doc.entities[c.entities[1]];
      if (e1?.type === 'LINE' && e2?.type === 'LINE') {
        const a1 = doc.points[e1.p1];
        const a2 = doc.points[e1.p2];
        const b1 = doc.points[e2.p1];
        const b2 = doc.points[e2.p2];
        if (a1 && a2 && b1 && b2) {
          const mid = { x: (b1.x + b2.x) / 2, y: (b1.y + b2.y) / 2 };
          const d = Math.abs(pointToLineSignedDist(mid, a1, a2));
          return { actualNum: d, unit: 'mm', display: `${formatNum(d)} mm` };
        }
      }
      if (
        (e1?.type === 'CIRCLE' || e1?.type === 'ARC') &&
        (e2?.type === 'CIRCLE' || e2?.type === 'ARC')
      ) {
        const p1 = doc.points[e1.center];
        const p2 = doc.points[e2.center];
        if (p1 && p2) {
          const d = dist(p1, p2);
          return { actualNum: d, unit: 'mm', display: `${formatNum(d)} mm` };
        }
      }
    }
  }

  if (c.type === 'ANGLE' && c.entities.length >= 2) {
    const l1 = doc.entities[c.entities[0]] as LineEntity | undefined;
    const l2 = doc.entities[c.entities[1]] as LineEntity | undefined;
    if (l1?.type === 'LINE' && l2?.type === 'LINE') {
      const a1 = doc.points[l1.p1];
      const a2 = doc.points[l1.p2];
      const b1 = doc.points[l2.p1];
      const b2 = doc.points[l2.p2];
      if (a1 && a2 && b1 && b2) {
        const deg = computeSegmentAngleGeometry(
          a1,
          a2,
          b1,
          b2,
          c.angleOrient,
          Boolean(c.angleReflex)
        ).angleDeg;
        return { actualNum: deg, unit: '°', display: `${formatNum(deg, 1)}°` };
      }
    }
  }

  return { actualNum: null, unit: '', display: '—' };
}

function formatNominalValue(c: CadConstraint): string {
  if (!CONSTRAINT_META[c.type].isDimensional || c.value === undefined) {
    if (c.type === 'FIXED' && c.fixedPos) {
      return `(${formatNum(c.fixedPos.x)}, ${formatNum(c.fixedPos.y)})`;
    }
    return '—';
  }
  if (c.type === 'RADIUS') return `R${formatNum(c.value)} mm`;
  if (c.type === 'DIAMETER') return `Ø${formatNum(c.value)} mm`;
  if (c.type === 'ANGLE') return `${formatNum(c.value, 1)}°`;
  return `${formatNum(c.value)} mm`;
}

function assignConstraintVarCodes(constraints: CadConstraint[]): Map<ConstraintId, string> {
  const map = new Map<ConstraintId, string>();
  const counters = { D: 0, R: 0, DIA: 0, A: 0 };

  for (const c of constraints) {
    if (!CONSTRAINT_META[c.type].isDimensional) continue;
    if (c.type === 'DISTANCE') {
      counters.D += 1;
      map.set(c.id, `D${counters.D}`);
    } else if (c.type === 'RADIUS') {
      counters.R += 1;
      map.set(c.id, `R${counters.R}`);
    } else if (c.type === 'DIAMETER') {
      counters.DIA += 1;
      map.set(c.id, `Ø${counters.DIA}`);
    } else if (c.type === 'ANGLE') {
      counters.A += 1;
      map.set(c.id, `A${counters.A}`);
    }
  }

  return map;
}

/**
 * Generates a structured mechanical engineering archive report containing:
 * 1. Sketch & solver metadata (DOF, Jacobian rank, counts)
 * 2. Entity dimension variable table (every entity's variable name, size, parameters, drive mode, DOF)
 * 3. Parametric constraint checklist (dimensional driving variables + geometric relations)
 */
export function buildEngineeringArchiveReport(
  doc: CadDocument,
  solveResult: SolveResult,
  exportedAtIso?: string
): EngineeringArchiveReport {
  const allConstraints = Object.values(doc.constraints);
  const dimConstraints = allConstraints.filter((c) => CONSTRAINT_META[c.type].isDimensional);
  const geoConstraints = allConstraints.filter((c) => !CONSTRAINT_META[c.type].isDimensional);
  const orderedConstraints = [...dimConstraints, ...geoConstraints];
  const varCodeMap = assignConstraintVarCodes(orderedConstraints);

  // Map entity -> direct driving dimensional constraint (single-entity length/radius/diameter)
  const directDrivingDim = new Map<EntityId, CadConstraint>();
  const entityRelatedConstraints = new Map<EntityId, string[]>();

  for (const c of orderedConstraints) {
    const meta = CONSTRAINT_META[c.type];
    const tag = varCodeMap.has(c.id)
      ? `${varCodeMap.get(c.id)}(${meta.label})`
      : `${c.id}:${meta.label}`;

    const referencedEntityIds = new Set<EntityId>(c.entities);
    // Also link point-based constraints (COINCIDENT / FIXED / point-to-point DISTANCE) to owning entities
    if (c.points && c.points.length > 0) {
      const pointSet = new Set(c.points);
      for (const e of Object.values(doc.entities)) {
        if (e.type === 'LINE' && (pointSet.has(e.p1) || pointSet.has(e.p2))) {
          referencedEntityIds.add(e.id);
        } else if (e.type === 'CIRCLE' && pointSet.has(e.center)) {
          referencedEntityIds.add(e.id);
        } else if (
          e.type === 'ARC' &&
          (pointSet.has(e.center) || pointSet.has(e.p1) || pointSet.has(e.p2))
        ) {
          referencedEntityIds.add(e.id);
        }
      }
    }

    for (const eid of referencedEntityIds) {
      const list = entityRelatedConstraints.get(eid) ?? [];
      list.push(tag);
      entityRelatedConstraints.set(eid, list);
    }

    if (meta.isDimensional && c.entities.length === 1) {
      const eid = c.entities[0];
      if (!directDrivingDim.has(eid)) {
        directDrivingDim.set(eid, c);
      }
    }
  }

  const allEntities = Object.values(doc.entities);
  const entityDimensions: EntityDimensionRow[] = allEntities.map((e, idx) => {
    const dofInfo = solveResult.entityDof[e.id] ?? {
      remaining: 0,
      max: e.type === 'LINE' ? 4 : e.type === 'CIRCLE' ? 3 : 5,
      ratio: 0,
      level: 'FULLY' as DofLevel,
    };
    const driving = directDrivingDim.get(e.id) ?? null;
    const drivingVar = driving ? (varCodeMap.get(driving.id) ?? null) : null;

    let driveMode: DimensionDriveMode;
    if (driving) {
      driveMode = '驱动尺寸';
    } else if (dofInfo.remaining === 0) {
      driveMode = '几何推导';
    } else {
      driveMode = '自由欠约束';
    }

    if (e.type === 'LINE') {
      const a = doc.points[e.p1];
      const b = doc.points[e.p2];
      const length = a && b ? dist(a, b) : 0;
      const rawAngleDeg =
        a && b ? ((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI + 360) % 180 : 0;
      const angleDeg = rawAngleDeg >= 179.95 || rawAngleDeg < 0.05 ? 0 : rawAngleDeg;
      const coords =
        a && b
          ? `(${formatNum(a.x, 1)}, ${formatNum(a.y, 1)}) → (${formatNum(b.x, 1)}, ${formatNum(b.y, 1)}) · 倾角 ${formatNum(angleDeg, 1)}°`
          : '—';
      return {
        index: idx + 1,
        entityId: e.id,
        handle: e.handle,
        entityType: e.type,
        typeLabel: e.construction ? '直线 (构造)' : '直线',
        layer: e.layer,
        varCode: `L_${e.id}`,
        primaryDimLabel: '长度 L',
        value: Number(formatNum(length)),
        unit: 'mm',
        secondaryParams: coords,
        driveMode,
        drivingConstraintId: driving?.id ?? null,
        drivingVarCode: drivingVar,
        dofRemaining: dofInfo.remaining,
        dofMax: dofInfo.max,
        dofLevel: dofInfo.level,
        dofStatusLabel: getDofStatusLabel(dofInfo.level),
        relatedConstraints: entityRelatedConstraints.get(e.id) ?? [],
      };
    }

    if (e.type === 'CIRCLE') {
      const c = doc.points[e.center];
      const diameter = e.radius * 2;
      const centerText = c
        ? `圆心 (${formatNum(c.x, 1)}, ${formatNum(c.y, 1)}) · R=${formatNum(e.radius)}`
        : `R=${formatNum(e.radius)}`;
      return {
        index: idx + 1,
        entityId: e.id,
        handle: e.handle,
        entityType: e.type,
        typeLabel: e.construction ? '圆 (构造)' : '圆',
        layer: e.layer,
        varCode: `Ø_${e.id}`,
        primaryDimLabel: '直径 Ø',
        value: Number(formatNum(diameter)),
        unit: 'mm',
        secondaryParams: centerText,
        driveMode,
        drivingConstraintId: driving?.id ?? null,
        drivingVarCode: drivingVar,
        dofRemaining: dofInfo.remaining,
        dofMax: dofInfo.max,
        dofLevel: dofInfo.level,
        dofStatusLabel: getDofStatusLabel(dofInfo.level),
        relatedConstraints: entityRelatedConstraints.get(e.id) ?? [],
      };
    }

    // ARC
    const c = doc.points[e.center];
    const sweepDeg = computeArcSweepDeg(doc, e);
    const arcLen = (sweepDeg * Math.PI * e.radius) / 180;
    const arcParams = c
      ? `圆心 (${formatNum(c.x, 1)}, ${formatNum(c.y, 1)}) · 包角 ${formatNum(sweepDeg, 1)}° · 弧长 ${formatNum(arcLen)}`
      : `包角 ${formatNum(sweepDeg, 1)}°`;
    return {
      index: idx + 1,
      entityId: e.id,
      handle: e.handle,
      entityType: e.type,
      typeLabel: e.construction ? '圆弧 (构造)' : '圆弧',
      layer: e.layer,
      varCode: `R_${e.id}`,
      primaryDimLabel: '半径 R',
      value: Number(formatNum(e.radius)),
      unit: 'mm',
      secondaryParams: arcParams,
      driveMode,
      drivingConstraintId: driving?.id ?? null,
      drivingVarCode: drivingVar,
      dofRemaining: dofInfo.remaining,
      dofMax: dofInfo.max,
      dofLevel: dofInfo.level,
      dofStatusLabel: getDofStatusLabel(dofInfo.level),
      relatedConstraints: entityRelatedConstraints.get(e.id) ?? [],
    };
  });

  const constraints: ConstraintChecklistRow[] = orderedConstraints.map((c, idx) => {
    const meta = CONSTRAINT_META[c.type];
    const targetParts: string[] = [];
    if (c.entities.length > 0) targetParts.push(c.entities.join(', '));
    if (c.points && c.points.length > 0) targetParts.push(`点 ${c.points.join(', ')}`);
    const targets = targetParts.join(' / ') || '—';

    const nominalValue = formatNominalValue(c);
    const actual = computeConstraintActualValue(doc, c);
    let residual = '合格';
    if (meta.isDimensional && c.value !== undefined && actual.actualNum !== null) {
      const diff = Math.abs(actual.actualNum - c.value);
      residual = diff < 0.005 ? `0.000 ${actual.unit}` : `${diff.toFixed(3)} ${actual.unit}`;
    }

    return {
      index: idx + 1,
      constraintId: c.id,
      varCode: varCodeMap.get(c.id) ?? '—',
      category: meta.isDimensional ? '尺寸驱动' : '几何关系',
      type: c.type,
      typeLabel: meta.label,
      symbol: meta.symbol,
      targets,
      nominalValue,
      actualValue: actual.display,
      residual,
      source: c.autoGenerated ? '自动约束' : '手动定义',
    };
  });

  const timestamp = exportedAtIso ?? new Date().toISOString().replace('T', ' ').slice(0, 19);

  return {
    metadata: {
      documentName: doc.name,
      units: doc.units,
      sourceFormat: getSourceFormatLabel(doc.sourceFormat),
      exportedAt: timestamp,
      statusLabel: getDocStatusLabel(solveResult.status),
      dof: solveResult.dof,
      jacobianRank: solveResult.jacobianRank,
      totalParams: solveResult.totalParams,
      entityCount: allEntities.length,
      pointCount: Object.keys(doc.points).length,
      geometricConstraintCount: geoConstraints.length,
      dimensionalConstraintCount: dimConstraints.length,
    },
    entityDimensions,
    constraints,
  };
}

function escapeCsvCell(value: string | number): string {
  const s = String(value);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function csvRow(cells: Array<string | number>): string {
  return cells.map(escapeCsvCell).join(',');
}

/**
 * Exports archive report to UTF-8 BOM CSV for direct opening in Excel / WPS without encoding issues.
 */
export function exportArchiveToCSV(report: EngineeringArchiveReport): string {
  const { metadata, entityDimensions, constraints } = report;
  const lines: string[] = [];

  lines.push(csvRow(['【机械工程参数化草图归档单】']));
  lines.push(
    csvRow([
      '图纸名称',
      metadata.documentName,
      '单位',
      metadata.units,
      '来源',
      metadata.sourceFormat,
      '导出时间',
      metadata.exportedAt,
    ])
  );
  lines.push(
    csvRow([
      '求解状态',
      metadata.statusLabel,
      '剩余自由度(DOF)',
      metadata.dof,
      '雅可比秩',
      `${metadata.jacobianRank}/${metadata.totalParams}`,
      '图元/几何约束/尺寸约束',
      `${metadata.entityCount} / ${metadata.geometricConstraintCount} / ${metadata.dimensionalConstraintCount}`,
    ])
  );
  lines.push('');

  lines.push(csvRow(['【表一：各图元尺寸变量表】']));
  lines.push(
    csvRow([
      '序号',
      '图元ID',
      '实体句柄',
      '图元类型',
      '尺寸变量名',
      '主尺寸项',
      '数值',
      '单位',
      '驱动方式',
      '关联驱动变量',
      'DOF状态',
      '剩余DOF',
      '补充几何参数',
      '关联约束清单',
    ])
  );
  for (const row of entityDimensions) {
    lines.push(
      csvRow([
        row.index,
        row.entityId,
        row.handle,
        row.typeLabel,
        row.varCode,
        row.primaryDimLabel,
        formatNum(row.value),
        row.unit,
        row.driveMode,
        row.drivingVarCode ? `${row.drivingVarCode} (${row.drivingConstraintId})` : '—',
        row.dofStatusLabel,
        `${row.dofRemaining}/${row.dofMax}`,
        row.secondaryParams,
        row.relatedConstraints.join('; ') || '—',
      ])
    );
  }
  lines.push('');

  lines.push(csvRow(['【表二：参数化约束清单】']));
  lines.push(
    csvRow([
      '序号',
      '约束编号',
      '变量代号',
      '约束类别',
      '符号',
      '约束类型',
      '作用对象',
      '名义设定值',
      '当前实测值',
      '求解偏差',
      '约束来源',
    ])
  );
  for (const row of constraints) {
    lines.push(
      csvRow([
        row.index,
        row.constraintId,
        row.varCode,
        row.category,
        row.symbol,
        row.typeLabel,
        row.targets,
        row.nominalValue,
        row.actualValue,
        row.residual,
        row.source,
      ])
    );
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

function escapeMdCell(value: string | number): string {
  return String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

/**
 * Exports archive report to clean Markdown engineering specification tables (ideal for PLM/Git/Wiki).
 */
export function exportArchiveToMarkdown(report: EngineeringArchiveReport): string {
  const { metadata, entityDimensions, constraints } = report;
  const lines: string[] = [];

  lines.push(`# 机械工程参数化草图归档单：${metadata.documentName}`);
  lines.push('');
  lines.push('| 项目 | 参数 | 项目 | 参数 |');
  lines.push('| :--- | :--- | :--- | :--- |');
  lines.push(
    `| 图纸名称 | ${escapeMdCell(metadata.documentName)} | 长度单位 | ${metadata.units} |`
  );
  lines.push(
    `| 模型来源 | ${escapeMdCell(metadata.sourceFormat)} | 导出时间 | ${escapeMdCell(metadata.exportedAt)} |`
  );
  lines.push(
    `| 约束状态 | ${escapeMdCell(metadata.statusLabel)} (DOF = ${metadata.dof}) | 雅可比矩阵秩 | ${metadata.jacobianRank} / ${metadata.totalParams} |`
  );
  lines.push(
    `| 图元总数 | ${metadata.entityCount} 个 | 约束统计 | 尺寸 ${metadata.dimensionalConstraintCount} 项 / 几何 ${metadata.geometricConstraintCount} 项 |`
  );
  lines.push('');

  lines.push(`## 表一：图元尺寸变量表（共 ${entityDimensions.length} 项）`);
  lines.push('');
  if (entityDimensions.length === 0) {
    lines.push('_当前草图暂无图元。_');
  } else {
    lines.push(
      '| 序号 | 图元ID | 句柄 | 类型 | 变量名 | 主尺寸 | 驱动方式 | 关联变量 | DOF 状态 | 补充几何参数 |'
    );
    lines.push('| :---: | :---: | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :--- |');
    for (const r of entityDimensions) {
      const dimText = `${r.primaryDimLabel} = ${formatNum(r.value)} ${r.unit}`;
      const drvText = r.drivingVarCode ? `${r.drivingVarCode} (${r.drivingConstraintId})` : '—';
      lines.push(
        `| ${r.index} | ${r.entityId} | ${r.handle} | ${escapeMdCell(r.typeLabel)} | \`${r.varCode}\` | ${escapeMdCell(dimText)} | ${r.driveMode} | ${escapeMdCell(drvText)} | ${r.dofStatusLabel} (${r.dofRemaining}/${r.dofMax}) | ${escapeMdCell(r.secondaryParams)} |`
      );
    }
  }
  lines.push('');

  lines.push(`## 表二：参数化约束清单（共 ${constraints.length} 项）`);
  lines.push('');
  if (constraints.length === 0) {
    lines.push('_当前草图暂无约束。_');
  } else {
    lines.push(
      '| 序号 | 编号 | 变量 | 类别 | 约束类型 | 作用对象 | 名义值 | 当前实测 | 偏差 | 来源 |'
    );
    lines.push('| :---: | :---: | :---: | :---: | :--- | :--- | :---: | :---: | :---: | :---: |');
    for (const c of constraints) {
      const varCol = c.varCode === '—' ? '—' : `\`${c.varCode}\``;
      lines.push(
        `| ${c.index} | ${c.constraintId} | ${varCol} | ${c.category} | ${escapeMdCell(`${c.symbol} ${c.typeLabel}`)} | ${escapeMdCell(c.targets)} | ${escapeMdCell(c.nominalValue)} | ${escapeMdCell(c.actualValue)} | ${escapeMdCell(c.residual)} | ${c.source} |`
      );
    }
  }
  lines.push('');

  return lines.join('\n');
}

function escapeHtml(value: string | number): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Exports a self-contained, print-ready mechanical engineering datasheet HTML file.
 */
export function exportArchiveToHTML(report: EngineeringArchiveReport): string {
  const { metadata, entityDimensions, constraints } = report;

  const entityRowsHtml =
    entityDimensions.length === 0
      ? `<tr><td colspan="9" class="empty">当前草图暂无图元</td></tr>`
      : entityDimensions
          .map(
            (r) => `<tr>
          <td class="num">${r.index}</td>
          <td class="mono bold">${escapeHtml(r.entityId)}</td>
          <td class="mono muted">${escapeHtml(r.handle)}</td>
          <td>${escapeHtml(r.typeLabel)}</td>
          <td class="mono bold">${escapeHtml(r.varCode)}</td>
          <td class="mono num">${escapeHtml(r.primaryDimLabel)} = ${formatNum(r.value)} ${r.unit}</td>
          <td>${escapeHtml(r.driveMode)}${r.drivingVarCode ? ` (${escapeHtml(r.drivingVarCode)})` : ''}</td>
          <td>${escapeHtml(r.dofStatusLabel)} (${r.dofRemaining}/${r.dofMax})</td>
          <td class="mono small">${escapeHtml(r.secondaryParams)}</td>
        </tr>`
          )
          .join('\n');

  const constraintRowsHtml =
    constraints.length === 0
      ? `<tr><td colspan="9" class="empty">当前草图暂无约束</td></tr>`
      : constraints
          .map(
            (c) => `<tr>
          <td class="num">${c.index}</td>
          <td class="mono bold">${escapeHtml(c.constraintId)}</td>
          <td class="mono">${escapeHtml(c.varCode)}</td>
          <td>${escapeHtml(c.category)}</td>
          <td><span class="mono bold">${escapeHtml(c.symbol)}</span> ${escapeHtml(c.typeLabel)}</td>
          <td class="mono">${escapeHtml(c.targets)}</td>
          <td class="mono num">${escapeHtml(c.nominalValue)}</td>
          <td class="mono num">${escapeHtml(c.actualValue)}</td>
          <td>${escapeHtml(c.source)}</td>
        </tr>`
          )
          .join('\n');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>工程归档单 - ${escapeHtml(metadata.documentName)}</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; color: #0f172a; margin: 0; padding: 28px; background: #fff; font-size: 12px; line-height: 1.5; }
  .sheet { max-width: 1080px; margin: 0 auto; }
  .title-block { border: 1.5px solid #1e293b; margin-bottom: 20px; }
  .title-header { display: flex; justify-content: space-between; align-items: baseline; padding: 12px 16px; background: #f8fafc; border-bottom: 1px solid #cbd5e1; }
  .title-header h1 { margin: 0; font-size: 16px; letter-spacing: 0.02em; }
  .title-header .subtitle { font-size: 11px; color: #475569; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .meta-grid { display: grid; grid-template-columns: repeat(4, 1fr); }
  .meta-cell { padding: 8px 12px; border-right: 1px solid #e2e8f0; border-bottom: 1px solid #e2e8f0; }
  .meta-cell:nth-child(4n) { border-right: none; }
  .meta-label { font-size: 10px; color: #64748b; text-transform: uppercase; }
  .meta-val { font-size: 12px; font-weight: 600; margin-top: 2px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  h2 { font-size: 13px; margin: 18px 0 8px; padding-left: 8px; border-left: 3px solid #2563eb; color: #0f172a; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 11.5px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; vertical-align: middle; }
  th { background: #f1f5f9; font-weight: 600; color: #334155; white-space: nowrap; }
  tbody tr:nth-child(even) { background: #f8fafc; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .bold { font-weight: 600; }
  .muted { color: #64748b; }
  .small { font-size: 10.5px; }
  .empty { text-align: center; color: #64748b; padding: 16px; }
  @media print { body { padding: 12px; } .sheet { max-width: none; } }
</style>
</head>
<body>
  <div class="sheet">
    <div class="title-block">
      <div class="title-header">
        <h1>机械工程参数化草图归档单 — ${escapeHtml(metadata.documentName)}</h1>
        <div class="subtitle">导出时间：${escapeHtml(metadata.exportedAt)}</div>
      </div>
      <div class="meta-grid">
        <div class="meta-cell"><div class="meta-label">约束状态</div><div class="meta-val">${escapeHtml(metadata.statusLabel)} (DOF=${metadata.dof})</div></div>
        <div class="meta-cell"><div class="meta-label">雅可比矩阵秩</div><div class="meta-val">${metadata.jacobianRank} / ${metadata.totalParams}</div></div>
        <div class="meta-cell"><div class="meta-label">图元 / 单位</div><div class="meta-val">${metadata.entityCount} 项 (${metadata.units})</div></div>
        <div class="meta-cell"><div class="meta-label">约束统计</div><div class="meta-val">尺寸 ${metadata.dimensionalConstraintCount} / 几何 ${metadata.geometricConstraintCount}</div></div>
      </div>
    </div>

    <h2>表一：各图元尺寸变量表（共 ${entityDimensions.length} 项）</h2>
    <table>
      <thead>
        <tr>
          <th>序号</th><th>图元ID</th><th>句柄</th><th>类型</th><th>尺寸变量</th><th>主尺寸值</th><th>驱动方式</th><th>DOF状态</th><th>补充几何参数</th>
        </tr>
      </thead>
      <tbody>
        ${entityRowsHtml}
      </tbody>
    </table>

    <h2>表二：参数化约束清单（共 ${constraints.length} 项）</h2>
    <table>
      <thead>
        <tr>
          <th>序号</th><th>约束编号</th><th>变量</th><th>类别</th><th>约束类型</th><th>作用对象</th><th>名义设定值</th><th>当前实测值</th><th>来源</th>
        </tr>
      </thead>
      <tbody>
        ${constraintRowsHtml}
      </tbody>
    </table>
  </div>
</body>
</html>`;
}

export function exportArchiveToJSON(report: EngineeringArchiveReport): string {
  return JSON.stringify(report, null, 2);
}

export function sanitizeArchiveFilename(docName: string, suffix: string, ext: string): string {
  const safeBase =
    (docName || 'sketch')
      .trim()
      .replace(/[^\w\u4e00-\u9fa5.-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'sketch';
  return `${safeBase}_${suffix}.${ext}`;
}
