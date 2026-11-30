/**
 * Pure CAD Layer Management Kernel
 *
 * Provides engineering-standard default layers (0 轮廓线, CENTER 中心线, AUX 辅助线),
 * custom layer CRUD, entity-to-layer assignment, visibility/lock queries, and
 * backward-compatible layer hydration for imported DXF/SVG or legacy sketches.
 */

import { cloneDocument, getEntityPointIds } from './document';
import {
  CadConstraint,
  CadDocument,
  CadEntity,
  CadLayer,
  EntityId,
  LayerId,
  LayerLineStyle,
  PointId,
} from './types';

export const DEFAULT_LAYER_ID: LayerId = '0';
export const CENTER_LAYER_ID: LayerId = 'CENTER';
export const AUX_LAYER_ID: LayerId = 'AUX';

export const LAYER_LINE_STYLE_META: Record<
  LayerLineStyle,
  { label: string; dash: number[]; svgDash: string }
> = {
  SOLID: { label: '实线', dash: [], svgDash: '' },
  DASHED: { label: '虚线', dash: [7, 4], svgDash: '7 4' },
  CENTER: { label: '点划线', dash: [14, 4, 3, 4], svgDash: '14 4 3 4' },
  DOTTED: { label: '点线', dash: [2, 3.5], svgDash: '2 3.5' },
};

export const LAYER_COLOR_PRESETS: { hex: string; label: string }[] = [
  { hex: '#0F172A', label: '深岩灰' },
  { hex: '#DC2626', label: '工程红' },
  { hex: '#4F46E5', label: '靛蓝' },
  { hex: '#059669', label: '翠绿' },
  { hex: '#D97706', label: '琥珀橙' },
  { hex: '#0284C7', label: '天青蓝' },
  { hex: '#7C3AED', label: '紫罗兰' },
  { hex: '#0D9488', label: '松石青' },
];

export const SYSTEM_LAYER_ORDER: LayerId[] = [DEFAULT_LAYER_ID, CENTER_LAYER_ID, AUX_LAYER_ID];

export function createDefaultLayers(): Record<LayerId, CadLayer> {
  return {
    [DEFAULT_LAYER_ID]: {
      id: DEFAULT_LAYER_ID,
      name: '轮廓线',
      color: '#0F172A',
      lineStyle: 'SOLID',
      lineWidth: 2.0,
      visible: true,
      locked: false,
      system: true,
    },
    [CENTER_LAYER_ID]: {
      id: CENTER_LAYER_ID,
      name: '中心线',
      color: '#DC2626',
      lineStyle: 'CENTER',
      lineWidth: 1.35,
      visible: true,
      locked: false,
      system: true,
    },
    [AUX_LAYER_ID]: {
      id: AUX_LAYER_ID,
      name: '辅助线',
      color: '#4F46E5',
      lineStyle: 'DASHED',
      lineWidth: 1.35,
      visible: true,
      locked: false,
      system: true,
    },
  };
}

function synthesizeExternalLayer(layerId: LayerId, indexHint: number): CadLayer {
  const lower = layerId.toLowerCase();
  if (lower.includes('center') || lower.includes('axis') || lower.includes('中心')) {
    return {
      id: layerId,
      name: layerId,
      color: '#DC2626',
      lineStyle: 'CENTER',
      lineWidth: 1.35,
      visible: true,
      locked: false,
    };
  }
  if (lower.includes('construct') || lower.includes('aux') || lower.includes('辅助')) {
    return {
      id: layerId,
      name: layerId === 'construction' ? '构造线' : layerId,
      color: '#4F46E5',
      lineStyle: 'DASHED',
      lineWidth: 1.35,
      visible: true,
      locked: false,
    };
  }
  const palette = LAYER_COLOR_PRESETS.slice(1);
  const preset = palette[indexHint % palette.length];
  return {
    id: layerId,
    name: layerId,
    color: preset.hex,
    lineStyle: 'SOLID',
    lineWidth: 1.8,
    visible: true,
    locked: false,
  };
}

/**
 * Returns a complete, normalized map of all layers in `doc`, always guaranteeing:
 * - Default engineering layers (`0`, `CENTER`, `AUX`) exist if not explicitly deleted (note: `0` always exists).
 * - Any `entity.layer` referenced by entities (e.g. imported from DXF/SVG) has a valid layer record.
 */
export function getDocumentLayersMap(doc: CadDocument): Record<LayerId, CadLayer> {
  const defaults = createDefaultLayers();
  const map: Record<LayerId, CadLayer> = {};

  if (!doc.layers) {
    for (const [id, layer] of Object.entries(defaults)) {
      map[id] = { ...layer };
    }
  } else {
    for (const [id, layer] of Object.entries(doc.layers)) {
      map[id] = { ...layer };
    }
    if (!map[DEFAULT_LAYER_ID]) {
      map[DEFAULT_LAYER_ID] = { ...defaults[DEFAULT_LAYER_ID] };
    }
  }

  let extraIdx = 0;
  for (const ent of Object.values(doc.entities)) {
    const lid = ent.layer || DEFAULT_LAYER_ID;
    if (!map[lid]) {
      map[lid] = defaults[lid] ? { ...defaults[lid] } : synthesizeExternalLayer(lid, extraIdx++);
    }
  }

  return map;
}

/**
 * Returns layers in a clean, deterministic order:
 * System defaults (`0`, `CENTER`, `AUX`) first, followed by custom/imported layers.
 */
export function getDocumentLayers(doc: CadDocument): CadLayer[] {
  const map = getDocumentLayersMap(doc);
  const ordered: CadLayer[] = [];
  const seen = new Set<LayerId>();

  for (const sysId of SYSTEM_LAYER_ORDER) {
    if (map[sysId]) {
      ordered.push(map[sysId]);
      seen.add(sysId);
    }
  }
  for (const [id, layer] of Object.entries(map)) {
    if (!seen.has(id)) {
      ordered.push(layer);
    }
  }
  return ordered;
}

export function getActiveLayerId(doc: CadDocument): LayerId {
  const map = getDocumentLayersMap(doc);
  if (doc.activeLayerId && map[doc.activeLayerId]) {
    return doc.activeLayerId;
  }
  return DEFAULT_LAYER_ID;
}

export function getActiveLayer(doc: CadDocument): CadLayer {
  const map = getDocumentLayersMap(doc);
  const id = getActiveLayerId(doc);
  return map[id] ?? map[DEFAULT_LAYER_ID];
}

export function getEntityLayer(doc: CadDocument, entityOrId: CadEntity | EntityId): CadLayer {
  const ent = typeof entityOrId === 'string' ? doc.entities[entityOrId] : entityOrId;
  const map = getDocumentLayersMap(doc);
  if (!ent) return map[DEFAULT_LAYER_ID];
  return map[ent.layer] ?? map[DEFAULT_LAYER_ID];
}

export function isEntityVisible(doc: CadDocument, entityOrId: CadEntity | EntityId): boolean {
  const ent = typeof entityOrId === 'string' ? doc.entities[entityOrId] : entityOrId;
  if (!ent) return false;
  return getEntityLayer(doc, ent).visible;
}

export function isEntityLocked(doc: CadDocument, entityOrId: CadEntity | EntityId): boolean {
  const ent = typeof entityOrId === 'string' ? doc.entities[entityOrId] : entityOrId;
  if (!ent) return false;
  return getEntityLayer(doc, ent).locked;
}

/**
 * A point is visible if at least one referencing entity is on a visible layer
 * (or if no entities reference it yet).
 */
export function isPointVisible(doc: CadDocument, pointId: PointId): boolean {
  let hasOwner = false;
  for (const ent of Object.values(doc.entities)) {
    const pids = getEntityPointIds(ent);
    if (pids.includes(pointId)) {
      hasOwner = true;
      if (isEntityVisible(doc, ent)) return true;
    }
  }
  return !hasOwner;
}

/**
 * A point is locked if ANY referencing entity resides on a locked layer,
 * preventing inadvertent deformation of locked reference geometry via shared vertices.
 */
export function isPointLocked(doc: CadDocument, pointId: PointId): boolean {
  for (const ent of Object.values(doc.entities)) {
    const pids = getEntityPointIds(ent);
    if (pids.includes(pointId) && isEntityLocked(doc, ent)) {
      return true;
    }
  }
  return false;
}

/**
 * Determine whether a constraint's on-canvas annotation should be shown given layer visibility.
 * All referenced entities and all referenced points must reside on visible layers so no
 * dangling dimension arrows point at invisible geometry (e.g., hidden hole centers).
 */
export function isConstraintVisibleByLayers(doc: CadDocument, c: CadConstraint): boolean {
  if (c.entities.length > 0) {
    const allEntitiesVisible = c.entities.every(
      (eid) => Boolean(doc.entities[eid]) && isEntityVisible(doc, eid)
    );
    if (!allEntitiesVisible) return false;
  }
  if (c.points && c.points.length > 0) {
    const allPointsVisible = c.points.every(
      (pid) => Boolean(doc.points[pid]) && isPointVisible(doc, pid)
    );
    if (!allPointsVisible) return false;
  }
  return true;
}

export function getLayerEntityCounts(doc: CadDocument): Record<LayerId, number> {
  const map = getDocumentLayersMap(doc);
  const counts: Record<LayerId, number> = {};
  for (const id of Object.keys(map)) {
    counts[id] = 0;
  }
  for (const ent of Object.values(doc.entities)) {
    const lid = ent.layer && counts[ent.layer] !== undefined ? ent.layer : DEFAULT_LAYER_ID;
    counts[lid] = (counts[lid] ?? 0) + 1;
  }
  return counts;
}

export function getHiddenAndLockedEntityCounts(doc: CadDocument): {
  hiddenCount: number;
  lockedCount: number;
} {
  let hiddenCount = 0;
  let lockedCount = 0;
  for (const ent of Object.values(doc.entities)) {
    const layer = getEntityLayer(doc, ent);
    if (!layer.visible) hiddenCount++;
    if (layer.locked) lockedCount++;
  }
  return { hiddenCount, lockedCount };
}

export function getEntityIdsOnLayer(doc: CadDocument, layerId: LayerId): EntityId[] {
  const result: EntityId[] = [];
  for (const ent of Object.values(doc.entities)) {
    if ((ent.layer || DEFAULT_LAYER_ID) === layerId) {
      result.push(ent.id);
    }
  }
  return result;
}

function hydrateMutableLayers(doc: CadDocument): void {
  doc.layers = getDocumentLayersMap(doc);
  if (!doc.activeLayerId || !doc.layers[doc.activeLayerId]) {
    doc.activeLayerId = DEFAULT_LAYER_ID;
  }
}

function allocateCustomLayerId(existing: Record<LayerId, CadLayer>): LayerId {
  let idx = 1;
  while (existing[`LAYER_${idx}`]) {
    idx++;
  }
  return `LAYER_${idx}`;
}

export interface LayerMutationResult {
  ok: boolean;
  doc: CadDocument;
  layer?: CadLayer;
  error?: string;
}

export function setActiveLayer(doc: CadDocument, layerId: LayerId): LayerMutationResult {
  const next = cloneDocument(doc);
  hydrateMutableLayers(next);
  const target = next.layers![layerId];
  if (!target) {
    return { ok: false, doc, error: `图层 ${layerId} 不存在。` };
  }
  next.activeLayerId = layerId;
  return { ok: true, doc: next, layer: target };
}

export function createLayer(
  doc: CadDocument,
  opts: {
    name: string;
    color?: string;
    lineStyle?: LayerLineStyle;
    lineWidth?: number;
  }
): LayerMutationResult {
  const trimmedName = opts.name.trim();
  if (!trimmedName) {
    return { ok: false, doc, error: '图层名称不能为空。' };
  }
  const next = cloneDocument(doc);
  hydrateMutableLayers(next);

  const existingNames = new Set(
    Object.values(next.layers!).map((l) => l.name.trim().toLowerCase())
  );
  if (existingNames.has(trimmedName.toLowerCase())) {
    return { ok: false, doc, error: `已存在同名图层「${trimmedName}」。` };
  }

  const id = allocateCustomLayerId(next.layers!);
  const customCount = Object.keys(next.layers!).length;
  const fallbackColor = LAYER_COLOR_PRESETS[customCount % LAYER_COLOR_PRESETS.length].hex;
  const lineStyle: LayerLineStyle = opts.lineStyle ?? 'SOLID';
  const lineWidth = opts.lineWidth ?? (lineStyle === 'SOLID' ? 1.85 : 1.35);

  const created: CadLayer = {
    id,
    name: trimmedName,
    color: opts.color ?? fallbackColor,
    lineStyle,
    lineWidth,
    visible: true,
    locked: false,
    system: false,
  };
  next.layers![id] = created;
  return { ok: true, doc: next, layer: created };
}

export function updateLayer(
  doc: CadDocument,
  layerId: LayerId,
  patch: Partial<Pick<CadLayer, 'name' | 'color' | 'lineStyle' | 'lineWidth' | 'visible' | 'locked'>>
): LayerMutationResult {
  const next = cloneDocument(doc);
  hydrateMutableLayers(next);
  const existing = next.layers![layerId];
  if (!existing) {
    return { ok: false, doc, error: `图层 ${layerId} 不存在。` };
  }

  let nextName = existing.name;
  if (patch.name !== undefined) {
    const trimmed = patch.name.trim();
    if (!trimmed) {
      return { ok: false, doc, error: '图层名称不能为空。' };
    }
    const duplicate = Object.values(next.layers!).some(
      (l) => l.id !== layerId && l.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) {
      return { ok: false, doc, error: `图层名称「${trimmed}」已被占用。` };
    }
    nextName = trimmed;
  }

  const nextLineStyle = patch.lineStyle ?? existing.lineStyle;
  const nextLineWidth =
    patch.lineWidth ??
    (patch.lineStyle && patch.lineStyle !== existing.lineStyle
      ? nextLineStyle === 'SOLID'
        ? 2.0
        : 1.35
      : existing.lineWidth);

  const updated: CadLayer = {
    ...existing,
    name: nextName,
    color: patch.color ?? existing.color,
    lineStyle: nextLineStyle,
    lineWidth: nextLineWidth,
    visible: patch.visible ?? existing.visible,
    locked: patch.locked ?? existing.locked,
  };
  next.layers![layerId] = updated;
  return { ok: true, doc: next, layer: updated };
}

export function toggleLayerVisibility(doc: CadDocument, layerId: LayerId): LayerMutationResult {
  const map = getDocumentLayersMap(doc);
  const existing = map[layerId];
  if (!existing) {
    return { ok: false, doc, error: `图层 ${layerId} 不存在。` };
  }
  return updateLayer(doc, layerId, { visible: !existing.visible });
}

export function toggleLayerLock(doc: CadDocument, layerId: LayerId): LayerMutationResult {
  const map = getDocumentLayersMap(doc);
  const existing = map[layerId];
  if (!existing) {
    return { ok: false, doc, error: `图层 ${layerId} 不存在。` };
  }
  return updateLayer(doc, layerId, { locked: !existing.locked });
}

export interface DeleteLayerResult {
  ok: boolean;
  doc: CadDocument;
  deletedLayer?: CadLayer;
  reassignedCount: number;
  error?: string;
}

export function deleteLayer(doc: CadDocument, layerId: LayerId): DeleteLayerResult {
  if (layerId === DEFAULT_LAYER_ID) {
    return {
      ok: false,
      doc,
      reassignedCount: 0,
      error: '默认轮廓图层「0 · 轮廓线」受系统保护，不可删除。',
    };
  }
  const next = cloneDocument(doc);
  hydrateMutableLayers(next);
  const target = next.layers![layerId];
  if (!target) {
    return { ok: false, doc, reassignedCount: 0, error: `图层 ${layerId} 不存在。` };
  }
  if (target.locked) {
    return {
      ok: false,
      doc,
      reassignedCount: 0,
      error: `图层「${target.name}」当前处于锁定状态，请先解锁后再删除。`,
    };
  }

  let reassignedCount = 0;
  for (const ent of Object.values(next.entities)) {
    if (ent.layer === layerId) {
      ent.layer = DEFAULT_LAYER_ID;
      reassignedCount++;
    }
  }

  delete next.layers![layerId];
  if (next.activeLayerId === layerId) {
    next.activeLayerId = DEFAULT_LAYER_ID;
  }

  return {
    ok: true,
    doc: next,
    deletedLayer: target,
    reassignedCount,
  };
}

export interface AssignLayerResult {
  ok: boolean;
  doc: CadDocument;
  movedIds: EntityId[];
  skippedLockedIds: EntityId[];
  targetLayer?: CadLayer;
  error?: string;
}

/**
 * Assign selected entities to `targetLayerId`.
 * Entities currently residing on a locked layer are protected and skipped;
 * moving into a locked target layer is also blocked to prevent accidental lock-out.
 */
export function assignEntitiesToLayer(
  doc: CadDocument,
  entityIds: EntityId[],
  targetLayerId: LayerId
): AssignLayerResult {
  const uniqueIds = Array.from(new Set(entityIds)).filter((id) => Boolean(doc.entities[id]));
  if (uniqueIds.length === 0) {
    return {
      ok: false,
      doc,
      movedIds: [],
      skippedLockedIds: [],
      error: '请先选择至少一个图元后再指定图层。',
    };
  }

  const next = cloneDocument(doc);
  hydrateMutableLayers(next);
  const targetLayer = next.layers![targetLayerId];
  if (!targetLayer) {
    return {
      ok: false,
      doc,
      movedIds: [],
      skippedLockedIds: [],
      error: `目标图层 ${targetLayerId} 不存在。`,
    };
  }

  if (targetLayer.locked) {
    return {
      ok: false,
      doc,
      movedIds: [],
      skippedLockedIds: [],
      targetLayer,
      error: `目标图层「${targetLayer.name}」已锁定，请先解锁后再移入图元。`,
    };
  }

  const movedIds: EntityId[] = [];
  const skippedLockedIds: EntityId[] = [];

  for (const eid of uniqueIds) {
    const ent = next.entities[eid];
    if (!ent) continue;
    const currentLayer = next.layers![ent.layer] ?? next.layers![DEFAULT_LAYER_ID];
    if (currentLayer.locked) {
      skippedLockedIds.push(eid);
      continue;
    }
    ent.layer = targetLayerId;
    movedIds.push(eid);
  }

  if (movedIds.length === 0) {
    return {
      ok: false,
      doc,
      movedIds: [],
      skippedLockedIds,
      targetLayer,
      error: '所选图元均位于已锁定图层，请先解锁对应图层后再更改层级。',
    };
  }

  return {
    ok: true,
    doc: next,
    movedIds,
    skippedLockedIds,
    targetLayer,
  };
}
