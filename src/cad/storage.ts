/**
 * Browser localStorage autosave & restore utilities for CadDocument.
 * Pure serialization/validation helpers allow deterministic unit testing without DOM dependencies.
 */

import { CadDocument, CadEntity, CadPoint, CadConstraint, CONSTRAINT_META } from './types';

export const AUTOSAVE_STORAGE_KEY = 'ecutcad_autosave_v1';
const LEGACY_AUTOSAVE_STORAGE_KEY = 'cangou_cad_autosave_v1';
export const AUTOSAVE_SCHEMA_VERSION = 1;
export const SKETCH_LIBRARY_STORAGE_KEY = 'ecutcad_sketch_library_v1';
export const SKETCH_LIBRARY_SCHEMA_VERSION = 1;
export const PROJECT_FILE_FORMAT = 'ecutcad-project';
export const PROJECT_FILE_VERSION = 1;

export interface AutosavePayload {
  version: number;
  savedAt: number;
  activePresetId: string | null;
  activeSketchId?: string | null;
  doc: CadDocument;
}

export interface SavedSketchRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  entityCount: number;
  constraintCount: number;
  doc: CadDocument;
}

export interface SketchLibraryPayload {
  version: number;
  sketches: SavedSketchRecord[];
}

export interface EcutProjectFile {
  format: typeof PROJECT_FILE_FORMAT;
  version: number;
  app: 'eCutCAD';
  exportedAt: string;
  doc: CadDocument;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneDocDeep(doc: CadDocument): CadDocument {
  return JSON.parse(JSON.stringify(doc)) as CadDocument;
}

function isValidPoint(p: unknown): p is CadPoint {
  if (!isRecord(p)) return false;
  return (
    typeof p.id === 'string' &&
    p.id.length > 0 &&
    typeof p.x === 'number' &&
    Number.isFinite(p.x) &&
    typeof p.y === 'number' &&
    Number.isFinite(p.y) &&
    (p.fixed === undefined || typeof p.fixed === 'boolean')
  );
}

function isValidEntity(e: unknown, points: Record<string, CadPoint>): e is CadEntity {
  if (!isRecord(e)) return false;
  if (
    typeof e.id !== 'string' ||
    e.id.length === 0 ||
    typeof e.handle !== 'string' ||
    typeof e.layer !== 'string'
  ) {
    return false;
  }

  if (e.type === 'LINE') {
    return (
      typeof e.p1 === 'string' &&
      typeof e.p2 === 'string' &&
      Boolean(points[e.p1]) &&
      Boolean(points[e.p2])
    );
  }
  if (e.type === 'CIRCLE') {
    return (
      typeof e.center === 'string' &&
      Boolean(points[e.center]) &&
      typeof e.radius === 'number' &&
      Number.isFinite(e.radius) &&
      e.radius > 0
    );
  }
  if (e.type === 'ARC') {
    return (
      typeof e.center === 'string' &&
      typeof e.p1 === 'string' &&
      typeof e.p2 === 'string' &&
      Boolean(points[e.center]) &&
      Boolean(points[e.p1]) &&
      Boolean(points[e.p2]) &&
      typeof e.radius === 'number' &&
      Number.isFinite(e.radius) &&
      e.radius > 0 &&
      typeof e.ccw === 'boolean'
    );
  }
  return false;
}

function isValidConstraint(c: unknown): c is CadConstraint {
  if (!isRecord(c)) return false;
  if (typeof c.id !== 'string' || c.id.length === 0) return false;
  if (typeof c.type !== 'string' || !(c.type in CONSTRAINT_META)) return false;
  if (!Array.isArray(c.entities) || !c.entities.every((id) => typeof id === 'string')) {
    return false;
  }
  if (
    c.points !== undefined &&
    (!Array.isArray(c.points) || !c.points.every((id) => typeof id === 'string'))
  ) {
    return false;
  }
  if (c.value !== undefined && (typeof c.value !== 'number' || !Number.isFinite(c.value))) {
    return false;
  }
  if (c.formula !== undefined && typeof c.formula !== 'string') {
    return false;
  }
  if (c.offsetVec !== undefined) {
    if (
      !isRecord(c.offsetVec) ||
      typeof c.offsetVec.dx !== 'number' ||
      !Number.isFinite(c.offsetVec.dx) ||
      typeof c.offsetVec.dy !== 'number' ||
      !Number.isFinite(c.offsetVec.dy)
    ) {
      return false;
    }
  }
  if (
    c.offsetAxis !== undefined &&
    c.offsetAxis !== 'XY' &&
    c.offsetAxis !== 'X' &&
    c.offsetAxis !== 'Y'
  ) {
    return false;
  }
  if (c.arrayCell !== undefined) {
    if (
      !isRecord(c.arrayCell) ||
      typeof c.arrayCell.row !== 'number' ||
      !Number.isInteger(c.arrayCell.row) ||
      typeof c.arrayCell.col !== 'number' ||
      !Number.isInteger(c.arrayCell.col)
    ) {
      return false;
    }
  }
  return true;
}

export function isValidCadDocument(doc: unknown): doc is CadDocument {
  if (!isRecord(doc)) return false;
  if (
    typeof doc.id !== 'string' ||
    typeof doc.name !== 'string' ||
    doc.units !== 'mm' ||
    typeof doc.nextSeq !== 'number' ||
    !Number.isFinite(doc.nextSeq)
  ) {
    return false;
  }

  if (!isRecord(doc.points) || !isRecord(doc.entities) || !isRecord(doc.constraints)) {
    return false;
  }

  const validPoints: Record<string, CadPoint> = {};
  for (const [pid, pt] of Object.entries(doc.points)) {
    if (!isValidPoint(pt) || pt.id !== pid) return false;
    validPoints[pid] = pt;
  }

  for (const [eid, ent] of Object.entries(doc.entities)) {
    if (!isValidEntity(ent, validPoints) || ent.id !== eid) return false;
  }

  for (const [cid, con] of Object.entries(doc.constraints)) {
    if (!isValidConstraint(con) || con.id !== cid) return false;
  }

  if (doc.groups !== undefined) {
    if (!isRecord(doc.groups)) return false;
    for (const [gid, grp] of Object.entries(doc.groups)) {
      if (!isRecord(grp)) return false;
      if (grp.id !== gid || typeof grp.name !== 'string' || grp.name.trim().length === 0) {
        return false;
      }
      if (!Array.isArray(grp.entityIds)) return false;
      for (const eid of grp.entityIds) {
        if (typeof eid !== 'string' || !doc.entities[eid]) return false;
      }
      if (grp.arrayMeta !== undefined) {
        if (!isRecord(grp.arrayMeta)) return false;
        if (
          grp.arrayMeta.kind !== 'RECTANGULAR' ||
          typeof grp.arrayMeta.rows !== 'number' ||
          !Number.isInteger(grp.arrayMeta.rows) ||
          grp.arrayMeta.rows < 1 ||
          typeof grp.arrayMeta.cols !== 'number' ||
          !Number.isInteger(grp.arrayMeta.cols) ||
          grp.arrayMeta.cols < 1 ||
          typeof grp.arrayMeta.rowSpacing !== 'number' ||
          !Number.isFinite(grp.arrayMeta.rowSpacing) ||
          typeof grp.arrayMeta.colSpacing !== 'number' ||
          !Number.isFinite(grp.arrayMeta.colSpacing) ||
          !Array.isArray(grp.arrayMeta.sourceEntityIds) ||
          !grp.arrayMeta.sourceEntityIds.every((id) => typeof id === 'string') ||
          !Array.isArray(grp.arrayMeta.constraintIds) ||
          !grp.arrayMeta.constraintIds.every((id) => typeof id === 'string')
        ) {
          return false;
        }
      }
    }
  }

  if (doc.layers !== undefined) {
    if (!isRecord(doc.layers)) return false;
    for (const [lid, layer] of Object.entries(doc.layers)) {
      if (!isRecord(layer)) return false;
      if (
        layer.id !== lid ||
        typeof layer.name !== 'string' ||
        layer.name.trim().length === 0 ||
        typeof layer.color !== 'string' ||
        (layer.lineStyle !== 'SOLID' &&
          layer.lineStyle !== 'DASHED' &&
          layer.lineStyle !== 'CENTER' &&
          layer.lineStyle !== 'DOTTED') ||
        typeof layer.lineWidth !== 'number' ||
        !Number.isFinite(layer.lineWidth) ||
        layer.lineWidth <= 0 ||
        typeof layer.visible !== 'boolean' ||
        typeof layer.locked !== 'boolean'
      ) {
        return false;
      }
    }
  }

  if (doc.activeLayerId !== undefined && typeof doc.activeLayerId !== 'string') {
    return false;
  }

  if (doc.parameters !== undefined) {
    if (!isRecord(doc.parameters)) return false;
    for (const [pname, param] of Object.entries(doc.parameters)) {
      if (!isRecord(param)) return false;
      if (
        param.name !== pname ||
        typeof param.expression !== 'string' ||
        typeof param.value !== 'number' ||
        !Number.isFinite(param.value)
      ) {
        return false;
      }
    }
  }

  return true;
}

export function serializeAutosavePayload(
  doc: CadDocument,
  activePresetId: string | null,
  savedAt: number = Date.now(),
  activeSketchId: string | null = null
): string {
  const payload: AutosavePayload = {
    version: AUTOSAVE_SCHEMA_VERSION,
    savedAt,
    activePresetId,
    activeSketchId,
    doc,
  };
  return JSON.stringify(payload);
}

export function parseAutosavePayload(raw: string | null): AutosavePayload | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    if (parsed.version !== AUTOSAVE_SCHEMA_VERSION) return null;
    if (typeof parsed.savedAt !== 'number' || !Number.isFinite(parsed.savedAt)) return null;
    if (parsed.activePresetId !== null && typeof parsed.activePresetId !== 'string') return null;
    if (
      parsed.activeSketchId !== undefined &&
      parsed.activeSketchId !== null &&
      typeof parsed.activeSketchId !== 'string'
    ) {
      return null;
    }
    if (!isValidCadDocument(parsed.doc)) return null;

    return {
      version: parsed.version,
      savedAt: parsed.savedAt,
      activePresetId: parsed.activePresetId,
      activeSketchId: parsed.activeSketchId ?? null,
      doc: parsed.doc,
    };
  } catch {
    return null;
  }
}

function getBrowserStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Storage access may be restricted in privacy-hardened iframes
  }
  return null;
}

export function saveDocumentToStorage(
  doc: CadDocument,
  activePresetId: string | null,
  storage: StorageLike | null = getBrowserStorage(),
  now: number = Date.now(),
  activeSketchId: string | null = null
): { ok: boolean; savedAt: number } {
  if (!storage) return { ok: false, savedAt: now };
  try {
    const serialized = serializeAutosavePayload(doc, activePresetId, now, activeSketchId);
    storage.setItem(AUTOSAVE_STORAGE_KEY, serialized);
    return { ok: true, savedAt: now };
  } catch {
    return { ok: false, savedAt: now };
  }
}

export function loadDocumentFromStorage(
  storage: StorageLike | null = getBrowserStorage()
): AutosavePayload | null {
  if (!storage) return null;
  try {
    return (
      parseAutosavePayload(storage.getItem(AUTOSAVE_STORAGE_KEY)) ??
      parseAutosavePayload(storage.getItem(LEGACY_AUTOSAVE_STORAGE_KEY))
    );
  } catch {
    return null;
  }
}

export function clearAutosaveStorage(storage: StorageLike | null = getBrowserStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(AUTOSAVE_STORAGE_KEY);
    storage.removeItem(LEGACY_AUTOSAVE_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

// ============================================================================
// Multi-Sketch Local Library ("我的草图库")
// ============================================================================

function isValidSavedSketchRecord(item: unknown): item is SavedSketchRecord {
  if (!isRecord(item)) return false;
  if (typeof item.id !== 'string' || item.id.trim().length === 0) return false;
  if (typeof item.name !== 'string' || item.name.trim().length === 0) return false;
  if (typeof item.createdAt !== 'number' || !Number.isFinite(item.createdAt)) return false;
  if (typeof item.updatedAt !== 'number' || !Number.isFinite(item.updatedAt)) return false;
  if (!isValidCadDocument(item.doc)) return false;
  return true;
}

function normalizeSketchRecord(item: SavedSketchRecord): SavedSketchRecord {
  return {
    id: item.id,
    name: item.name.trim() || item.doc.name || '未命名草图',
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    entityCount: Object.keys(item.doc.entities).length,
    constraintCount: Object.keys(item.doc.constraints).length,
    doc: item.doc,
  };
}

export function parseSketchLibrary(raw: string | null): SavedSketchRecord[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return [];
    if (parsed.version !== SKETCH_LIBRARY_SCHEMA_VERSION) return [];
    if (!Array.isArray(parsed.sketches)) return [];

    const valid: SavedSketchRecord[] = [];
    const seenIds = new Set<string>();
    for (const item of parsed.sketches) {
      if (isValidSavedSketchRecord(item) && !seenIds.has(item.id)) {
        seenIds.add(item.id);
        valid.push(normalizeSketchRecord(item));
      }
    }
    return valid.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

function persistSketchLibrary(
  sketches: SavedSketchRecord[],
  storage: StorageLike | null
): boolean {
  if (!storage) return false;
  try {
    const payload: SketchLibraryPayload = {
      version: SKETCH_LIBRARY_SCHEMA_VERSION,
      sketches,
    };
    storage.setItem(SKETCH_LIBRARY_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function loadSketchLibrary(
  storage: StorageLike | null = getBrowserStorage()
): SavedSketchRecord[] {
  if (!storage) return [];
  try {
    return parseSketchLibrary(storage.getItem(SKETCH_LIBRARY_STORAGE_KEY));
  } catch {
    return [];
  }
}

function generateSketchId(now: number): string {
  return `sketch_${now}_${Math.random().toString(36).slice(2, 7)}`;
}

export function saveSketchToLibrary(
  doc: CadDocument,
  options: {
    sketchId?: string | null;
    name?: string;
    storage?: StorageLike | null;
    now?: number;
  } = {}
): { ok: boolean; record: SavedSketchRecord; library: SavedSketchRecord[] } {
  const storage = options.storage === undefined ? getBrowserStorage() : options.storage;
  const now = options.now ?? Date.now();
  const current = loadSketchLibrary(storage);
  const existing = options.sketchId
    ? current.find((s) => s.id === options.sketchId) ?? null
    : null;

  const trimmedName = (options.name ?? doc.name).trim() || '未命名草图';
  const cloned = cloneDocDeep(doc);
  cloned.name = trimmedName;

  const record: SavedSketchRecord = {
    id: existing ? existing.id : generateSketchId(now),
    name: trimmedName,
    createdAt: existing ? existing.createdAt : now,
    updatedAt: now,
    entityCount: Object.keys(cloned.entities).length,
    constraintCount: Object.keys(cloned.constraints).length,
    doc: cloned,
  };

  const nextLibrary = [record, ...current.filter((s) => s.id !== record.id)].sort(
    (a, b) => b.updatedAt - a.updatedAt
  );
  const ok = persistSketchLibrary(nextLibrary, storage);
  return { ok, record, library: ok ? nextLibrary : current };
}

export function saveSketchAsCopyInLibrary(
  doc: CadDocument,
  newName: string,
  storage: StorageLike | null = getBrowserStorage(),
  now: number = Date.now()
): { ok: boolean; record: SavedSketchRecord; library: SavedSketchRecord[] } {
  const cloned = cloneDocDeep(doc);
  cloned.id = `doc_${now}_${Math.random().toString(36).slice(2, 6)}`;
  const trimmedName = newName.trim() || `${doc.name || '草图'} 副本`;
  return saveSketchToLibrary(cloned, {
    sketchId: null,
    name: trimmedName,
    storage,
    now,
  });
}

export function renameSketchInLibrary(
  sketchId: string,
  newName: string,
  storage: StorageLike | null = getBrowserStorage(),
  now: number = Date.now()
): { ok: boolean; record: SavedSketchRecord | null; library: SavedSketchRecord[] } {
  const trimmedName = newName.trim();
  const current = loadSketchLibrary(storage);
  if (!trimmedName) return { ok: false, record: null, library: current };

  const target = current.find((s) => s.id === sketchId);
  if (!target) return { ok: false, record: null, library: current };

  const updatedDoc = cloneDocDeep(target.doc);
  updatedDoc.name = trimmedName;
  const updated: SavedSketchRecord = {
    ...target,
    name: trimmedName,
    updatedAt: now,
    doc: updatedDoc,
  };

  const nextLibrary = [updated, ...current.filter((s) => s.id !== sketchId)].sort(
    (a, b) => b.updatedAt - a.updatedAt
  );
  const ok = persistSketchLibrary(nextLibrary, storage);
  return { ok, record: ok ? updated : null, library: ok ? nextLibrary : current };
}

export function deleteSketchFromLibrary(
  sketchId: string,
  storage: StorageLike | null = getBrowserStorage()
): { ok: boolean; library: SavedSketchRecord[] } {
  const current = loadSketchLibrary(storage);
  const nextLibrary = current.filter((s) => s.id !== sketchId);
  if (nextLibrary.length === current.length) {
    return { ok: false, library: current };
  }
  const ok = persistSketchLibrary(nextLibrary, storage);
  return { ok, library: ok ? nextLibrary : current };
}

// ============================================================================
// Lossless Parametric Project File (.ecut.json)
// ============================================================================

export function buildProjectFilename(docName: string): string {
  const cleaned = docName
    .trim()
    .replace(/\.ecut\.json$/i, '')
    .replace(/\.json$/i, '')
    .replace(/[^\w\u4e00-\u9fa5.-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return `${cleaned || 'eCutCAD_草图'}.ecut.json`;
}

export function serializeProjectFile(
  doc: CadDocument,
  exportedAt: string = new Date().toISOString()
): string {
  const payload: EcutProjectFile = {
    format: PROJECT_FILE_FORMAT,
    version: PROJECT_FILE_VERSION,
    app: 'eCutCAD',
    exportedAt,
    doc: cloneDocDeep(doc),
  };
  return JSON.stringify(payload, null, 2);
}

export function parseProjectFile(
  raw: string
): { ok: true; doc: CadDocument; isEcutProject: boolean } | { ok: false; error: string } {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed) && parsed.format === PROJECT_FILE_FORMAT) {
      if (isValidCadDocument(parsed.doc)) {
        return { ok: true, doc: cloneDocDeep(parsed.doc), isEcutProject: true };
      }
      return {
        ok: false,
        error: 'eCutCAD 工程文件结构不完整或已损坏，无法恢复参数化模型。',
      };
    }

    if (isValidCadDocument(parsed)) {
      return { ok: true, doc: cloneDocDeep(parsed), isEcutProject: false };
    }

    return {
      ok: false,
      error: '该 JSON 文件不是有效的 eCutCAD 工程文件（.ecut.json）或统一 CAD 文档结构。',
    };
  } catch {
    return {
      ok: false,
      error: 'JSON 语法无效，无法解析为 eCutCAD 参数化工程文件。',
    };
  }
}
