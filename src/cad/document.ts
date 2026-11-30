/**
 * Unified CAD Document Helpers & AutoCAD DXF Exporter
 */

import {
  ArcEntity,
  CadConstraint,
  CadDocument,
  CadEntity,
  CadLayer,
  CadPoint,
  CircleEntity,
  ConstraintId,
  ConstraintType,
  EntityGroup,
  EntityId,
  GroupId,
  LayerId,
  LineEntity,
  PointId,
} from './types';

function createInitialDocumentLayers(): Record<LayerId, CadLayer> {
  return {
    '0': {
      id: '0',
      name: '轮廓线',
      color: '#0F172A',
      lineStyle: 'SOLID',
      lineWidth: 2.0,
      visible: true,
      locked: false,
      system: true,
    },
    CENTER: {
      id: 'CENTER',
      name: '中心线',
      color: '#DC2626',
      lineStyle: 'CENTER',
      lineWidth: 1.35,
      visible: true,
      locked: false,
      system: true,
    },
    AUX: {
      id: 'AUX',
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

export function createEmptyDocument(name = '新建零件草图'): CadDocument {
  return {
    id: `doc_${Date.now()}`,
    name,
    units: 'mm',
    sourceFormat: 'SKETCH',
    points: {},
    entities: {},
    constraints: {},
    layers: createInitialDocumentLayers(),
    activeLayerId: '0',
    nextSeq: 1,
  };
}

export function cloneDocument(doc: CadDocument): CadDocument {
  const points: Record<PointId, CadPoint> = {};
  for (const [k, p] of Object.entries(doc.points)) {
    points[k] = { ...p };
  }
  const entities: Record<EntityId, CadEntity> = {};
  for (const [k, e] of Object.entries(doc.entities)) {
    entities[k] = { ...e };
  }
  const constraints: Record<ConstraintId, CadConstraint> = {};
  for (const [k, c] of Object.entries(doc.constraints)) {
    constraints[k] = {
      ...c,
      entities: [...c.entities],
      points: c.points ? [...c.points] : undefined,
      angleOrient: c.angleOrient ? [c.angleOrient[0], c.angleOrient[1]] : undefined,
      fixedPos: c.fixedPos ? { ...c.fixedPos } : undefined,
      offsetVec: c.offsetVec ? { ...c.offsetVec } : undefined,
      arrayCell: c.arrayCell ? { ...c.arrayCell } : undefined,
      labelOffset: c.labelOffset ? { ...c.labelOffset } : undefined,
    };
  }
  let groups: Record<GroupId, EntityGroup> | undefined;
  if (doc.groups) {
    groups = {};
    for (const [gid, g] of Object.entries(doc.groups)) {
      groups[gid] = {
        ...g,
        entityIds: [...g.entityIds],
        arrayMeta: g.arrayMeta
          ? {
              ...g.arrayMeta,
              sourceEntityIds: [...g.arrayMeta.sourceEntityIds],
              constraintIds: [...g.arrayMeta.constraintIds],
            }
          : undefined,
      };
    }
  }
  let layers: Record<LayerId, CadLayer> | undefined;
  if (doc.layers) {
    layers = {};
    for (const [lid, layer] of Object.entries(doc.layers)) {
      layers[lid] = { ...layer };
    }
  }
  return {
    ...doc,
    points,
    entities,
    constraints,
    ...(groups ? { groups } : {}),
    ...(layers ? { layers } : {}),
    ...(doc.activeLayerId ? { activeLayerId: doc.activeLayerId } : {}),
  };
}

function allocHandle(seq: number): string {
  return `E${seq.toString(16).toUpperCase().padStart(3, '0')}`;
}

function nextTypedId(existingKeys: string[], prefix: string): string {
  let maxNum = 0;
  for (const key of existingKeys) {
    if (key.startsWith(prefix)) {
      const n = parseInt(key.slice(prefix.length), 10);
      if (!Number.isNaN(n) && n > maxNum) maxNum = n;
    }
  }
  return `${prefix}${maxNum + 1}`;
}

export function addPoint(doc: CadDocument, x: number, y: number, fixed = false): PointId {
  doc.nextSeq++;
  const id = nextTypedId(Object.keys(doc.points), 'P');
  doc.points[id] = { id, x, y, fixed };
  return id;
}

export function addLine(
  doc: CadDocument,
  p1: PointId,
  p2: PointId,
  layer = '0',
  construction = false
): LineEntity {
  const seq = doc.nextSeq++;
  const id = nextTypedId(Object.keys(doc.entities), 'L');
  const ent: LineEntity = {
    id,
    handle: allocHandle(seq),
    type: 'LINE',
    layer,
    p1,
    p2,
    construction,
  };
  doc.entities[id] = ent;
  return ent;
}

export function addCircle(
  doc: CadDocument,
  center: PointId,
  radius: number,
  layer = '0',
  construction = false
): CircleEntity {
  const seq = doc.nextSeq++;
  const id = nextTypedId(Object.keys(doc.entities), 'C');
  const ent: CircleEntity = {
    id,
    handle: allocHandle(seq),
    type: 'CIRCLE',
    layer,
    center,
    radius: Math.max(0.5, radius),
    construction,
  };
  doc.entities[id] = ent;
  return ent;
}

export function addArc(
  doc: CadDocument,
  center: PointId,
  p1: PointId,
  p2: PointId,
  radius: number,
  ccw = true,
  layer = '0',
  construction = false
): ArcEntity {
  const seq = doc.nextSeq++;
  const id = nextTypedId(Object.keys(doc.entities), 'A');
  const ent: ArcEntity = {
    id,
    handle: allocHandle(seq),
    type: 'ARC',
    layer,
    center,
    p1,
    p2,
    radius: Math.max(0.5, radius),
    ccw,
    construction,
  };
  doc.entities[id] = ent;
  return ent;
}

export function addConstraintRecord(
  doc: CadDocument,
  type: ConstraintType,
  entities: EntityId[],
  extra?: Partial<Omit<CadConstraint, 'id' | 'type' | 'entities'>>
): CadConstraint {
  doc.nextSeq++;
  const id = nextTypedId(Object.keys(doc.constraints), 'K');
  const constraint: CadConstraint = {
    id,
    type,
    entities: [...entities],
    ...extra,
  };
  doc.constraints[id] = constraint;
  return constraint;
}

export function getEntityPointIds(ent: CadEntity): PointId[] {
  if (ent.type === 'LINE') return [ent.p1, ent.p2];
  if (ent.type === 'CIRCLE') return [ent.center];
  return [ent.center, ent.p1, ent.p2];
}

export function deleteEntitiesFromDoc(doc: CadDocument, entityIds: EntityId[]): CadDocument {
  const next = cloneDocument(doc);
  const delSet = new Set(entityIds);
  for (const eid of entityIds) {
    delete next.entities[eid];
  }
  // Remove constraints referencing deleted entities
  for (const [cid, c] of Object.entries(next.constraints)) {
    if (c.entities.some((eid) => delSet.has(eid))) {
      delete next.constraints[cid];
    }
  }
  // Prune unreferenced points
  const usedPoints = new Set<PointId>();
  for (const e of Object.values(next.entities)) {
    for (const pid of getEntityPointIds(e)) usedPoints.add(pid);
  }
  for (const pid of Object.keys(next.points)) {
    if (!usedPoints.has(pid)) {
      delete next.points[pid];
      for (const [cid, c] of Object.entries(next.constraints)) {
        if (c.points?.includes(pid)) {
          delete next.constraints[cid];
        }
      }
    }
  }
  // Prune deleted entities from groups; auto-dissolve groups with < 2 valid members
  if (next.groups) {
    for (const [gid, g] of Object.entries(next.groups)) {
      const remaining = g.entityIds.filter((eid) => !delSet.has(eid) && Boolean(next.entities[eid]));
      if (remaining.length < 2) {
        delete next.groups[gid];
      } else {
        const nextArrayMeta = g.arrayMeta
          ? {
              ...g.arrayMeta,
              sourceEntityIds: g.arrayMeta.sourceEntityIds.filter(
                (eid) => !delSet.has(eid) && Boolean(next.entities[eid])
              ),
              constraintIds: g.arrayMeta.constraintIds.filter((cid) => Boolean(next.constraints[cid])),
            }
          : undefined;
        next.groups[gid] = {
          ...g,
          entityIds: remaining,
          ...(nextArrayMeta ? { arrayMeta: nextArrayMeta } : {}),
        };
      }
    }
    if (Object.keys(next.groups).length === 0) {
      delete next.groups;
    }
  }
  return next;
}

export function deleteConstraintFromDoc(doc: CadDocument, constraintId: ConstraintId): CadDocument {
  const next = cloneDocument(doc);
  const c = next.constraints[constraintId];
  if (c?.type === 'FIXED' && c.points) {
    for (const pid of c.points) {
      if (next.points[pid]) next.points[pid].fixed = false;
    }
  }
  delete next.constraints[constraintId];
  if (next.groups) {
    for (const g of Object.values(next.groups)) {
      if (g.arrayMeta && g.arrayMeta.constraintIds.includes(constraintId)) {
        g.arrayMeta = {
          ...g.arrayMeta,
          constraintIds: g.arrayMeta.constraintIds.filter((id) => id !== constraintId),
        };
      }
    }
  }
  return next;
}

/**
 * Scale entire document around its bounding box center (or origin).
 * Fixes imported DWG/PDF scale inaccuracies cleanly.
 */
export function scaleDocument(doc: CadDocument, factor: number): CadDocument {
  if (!Number.isFinite(factor) || factor <= 0.01 || factor > 1000) return doc;
  const next = cloneDocument(doc);
  const pts = Object.values(next.points);
  if (pts.length === 0) return next;

  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  for (const p of Object.values(next.points)) {
    p.x = cx + (p.x - cx) * factor;
    p.y = cy + (p.y - cy) * factor;
  }
  for (const e of Object.values(next.entities)) {
    if (e.type === 'CIRCLE' || e.type === 'ARC') {
      e.radius *= factor;
    }
  }
  for (const c of Object.values(next.constraints)) {
    if (c.type === 'DISTANCE' || c.type === 'RADIUS' || c.type === 'DIAMETER') {
      if (c.value !== undefined) c.value = Number((c.value * factor).toFixed(3));
    }
    if (c.type === 'FIXED' && c.fixedPos) {
      c.fixedPos = {
        x: cx + (c.fixedPos.x - cx) * factor,
        y: cy + (c.fixedPos.y - cy) * factor,
      };
    }
  }
  return next;
}

/**
 * Compute world-space bounding box of all entities in the document.
 */
export function computeDocumentBounds(doc: CadDocument): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;

  for (const e of Object.values(doc.entities)) {
    if (e.type === 'LINE') {
      const a = doc.points[e.p1];
      const b = doc.points[e.p2];
      if (!a || !b) continue;
      minX = Math.min(minX, a.x, b.x);
      maxX = Math.max(maxX, a.x, b.x);
      minY = Math.min(minY, a.y, b.y);
      maxY = Math.max(maxY, a.y, b.y);
    } else if (e.type === 'CIRCLE') {
      const c = doc.points[e.center];
      if (!c) continue;
      minX = Math.min(minX, c.x - e.radius);
      maxX = Math.max(maxX, c.x + e.radius);
      minY = Math.min(minY, c.y - e.radius);
      maxY = Math.max(maxY, c.y + e.radius);
    } else if (e.type === 'ARC') {
      const c = doc.points[e.center];
      const p1 = doc.points[e.p1];
      const p2 = doc.points[e.p2];
      if (!c || !p1 || !p2) continue;
      minX = Math.min(minX, c.x - e.radius, p1.x, p2.x);
      maxX = Math.max(maxX, c.x + e.radius, p1.x, p2.x);
      minY = Math.min(minY, c.y - e.radius, p1.y, p2.y);
      maxY = Math.max(maxY, c.y + e.radius, p1.y, p2.y);
    }
  }

  if (!Number.isFinite(minX)) {
    return { minX: -100, minY: -80, maxX: 100, maxY: 80 };
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Export unified CAD document to standard ASCII AutoCAD DXF (R12 compatible).
 */
export function exportDocumentToDXF(doc: CadDocument): string {
  const lines: string[] = [
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$INSUNITS',
    '70',
    '4', // Millimeters
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'ENTITIES',
  ];

  for (const e of Object.values(doc.entities)) {
    if (e.type === 'LINE') {
      const p1 = doc.points[e.p1];
      const p2 = doc.points[e.p2];
      if (!p1 || !p2) continue;
      lines.push(
        '0',
        'LINE',
        '5',
        e.handle,
        '8',
        e.layer,
        '10',
        p1.x.toFixed(4),
        '20',
        p1.y.toFixed(4),
        '11',
        p2.x.toFixed(4),
        '21',
        p2.y.toFixed(4)
      );
    } else if (e.type === 'CIRCLE') {
      const c = doc.points[e.center];
      if (!c) continue;
      lines.push(
        '0',
        'CIRCLE',
        '5',
        e.handle,
        '8',
        e.layer,
        '10',
        c.x.toFixed(4),
        '20',
        c.y.toFixed(4),
        '40',
        e.radius.toFixed(4)
      );
    } else if (e.type === 'ARC') {
      const c = doc.points[e.center];
      const p1 = doc.points[e.p1];
      const p2 = doc.points[e.p2];
      if (!c || !p1 || !p2) continue;
      const a1 = ((Math.atan2(p1.y - c.y, p1.x - c.x) * 180) / Math.PI + 360) % 360;
      const a2 = ((Math.atan2(p2.y - c.y, p2.x - c.x) * 180) / Math.PI + 360) % 360;
      const startAng = e.ccw ? a1 : a2;
      const endAng = e.ccw ? a2 : a1;
      lines.push(
        '0',
        'ARC',
        '5',
        e.handle,
        '8',
        e.layer,
        '10',
        c.x.toFixed(4),
        '20',
        c.y.toFixed(4),
        '40',
        e.radius.toFixed(4),
        '50',
        startAng.toFixed(4),
        '51',
        endAng.toFixed(4)
      );
    }
  }

  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\n');
}
