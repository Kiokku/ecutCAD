/**
 * Pure Entity Grouping Kernel for eCutCAD.
 *
 * Allows binding multiple CAD entities into a named logical unit (`EntityGroup`) so they
 * select and move together as a single rigid unit, while supporting double-click or tree-driven
 * "expand to edit" (`editingGroupId`) for modifying individual members inside the group.
 */

import { cloneDocument, getEntityPointIds } from './document';
import { CadDocument, EntityGroup, EntityId, GroupId, PointId } from './types';

export interface GroupActionResult {
  ok: boolean;
  doc: CadDocument;
  group?: EntityGroup;
  removedGroups?: EntityGroup[];
  memberEntityIds?: EntityId[];
  error?: string;
}

export interface WorldBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function nextGroupNumber(groups: Record<GroupId, EntityGroup>): number {
  let maxNum = 0;
  for (const key of Object.keys(groups)) {
    if (key.startsWith('G')) {
      const n = parseInt(key.slice(1), 10);
      if (!Number.isNaN(n) && n > maxNum) maxNum = n;
    }
  }
  return maxNum + 1;
}

/** Return all valid entity groups in stable creation order. */
export function getDocumentGroups(doc: CadDocument): EntityGroup[] {
  if (!doc.groups) return [];
  return Object.values(doc.groups)
    .map((g) => ({
      ...g,
      entityIds: g.entityIds.filter((eid) => Boolean(doc.entities[eid])),
    }))
    .filter((g) => g.entityIds.length > 0);
}

/** Look up the group that owns `entityId`, or null if ungrouped. */
export function findGroupForEntity(doc: CadDocument, entityId: EntityId): EntityGroup | null {
  if (!doc.groups || !doc.entities[entityId]) return null;
  for (const g of Object.values(doc.groups)) {
    if (g.entityIds.includes(entityId)) {
      return g;
    }
  }
  return null;
}

/** Find all groups that own at least one entity referencing `pointId`. */
export function findGroupsForPoint(doc: CadDocument, pointId: PointId): EntityGroup[] {
  if (!doc.groups || !doc.points[pointId]) return [];
  const result: EntityGroup[] = [];
  const seen = new Set<GroupId>();
  for (const ent of Object.values(doc.entities)) {
    if (!getEntityPointIds(ent).includes(pointId)) continue;
    const g = findGroupForEntity(doc, ent.id);
    if (g && !seen.has(g.id)) {
      seen.add(g.id);
      result.push(g);
    }
  }
  return result;
}

/** Find all unique groups intersected by the given entity IDs. */
export function findGroupsForSelection(doc: CadDocument, entityIds: EntityId[]): EntityGroup[] {
  if (!doc.groups || entityIds.length === 0) return [];
  const seen = new Set<GroupId>();
  const result: EntityGroup[] = [];
  for (const eid of entityIds) {
    const g = findGroupForEntity(doc, eid);
    if (g && !seen.has(g.id)) {
      seen.add(g.id);
      result.push(g);
    }
  }
  return result;
}

/**
 * If `entityIds` corresponds to the complete set of valid members of exactly one group,
 * returns that group; otherwise returns null.
 */
export function getSingleSelectedGroup(
  doc: CadDocument,
  entityIds: EntityId[]
): EntityGroup | null {
  if (!doc.groups || entityIds.length === 0) return null;
  const validSel = Array.from(new Set(entityIds.filter((id) => Boolean(doc.entities[id]))));
  if (validSel.length === 0) return null;

  const firstGroup = findGroupForEntity(doc, validSel[0]);
  if (!firstGroup) return null;

  const validMembers = firstGroup.entityIds.filter((id) => Boolean(doc.entities[id]));
  if (validMembers.length !== validSel.length) return null;
  const selSet = new Set(validSel);
  return validMembers.every((id) => selSet.has(id)) ? firstGroup : null;
}

/**
 * True when the current selection has >= 2 unique valid entities and is not already
 * identical to a single existing group.
 */
export function canCreateGroupFromSelection(doc: CadDocument, entityIds: EntityId[]): boolean {
  const uniqueValid = Array.from(new Set(entityIds.filter((id) => Boolean(doc.entities[id]))));
  if (uniqueValid.length < 2) return false;
  const single = getSingleSelectedGroup(doc, uniqueValid);
  return single === null;
}

/**
 * Bind >= 2 valid entities into a new logical group.
 * Any entities previously belonging to another group are cleanly migrated into the new group,
 * and previous groups that drop below 2 remaining members are auto-dissolved.
 */
export function createEntityGroup(
  doc: CadDocument,
  entityIds: EntityId[],
  customName?: string
): GroupActionResult {
  const uniqueValid = Array.from(new Set(entityIds.filter((id) => Boolean(doc.entities[id]))));
  if (uniqueValid.length < 2) {
    return {
      ok: false,
      doc,
      error: '请至少选中 2 个图元后再执行成组。',
    };
  }

  const existingSame = getSingleSelectedGroup(doc, uniqueValid);
  if (existingSame) {
    return {
      ok: false,
      doc,
      error: `所选图元已属于同一编组「${existingSame.name}」。`,
    };
  }

  const next = cloneDocument(doc);
  const nextGroups: Record<GroupId, EntityGroup> = next.groups ? { ...next.groups } : {};
  const memberSet = new Set(uniqueValid);

  // Remove selected entities from any prior groups; dissolve prior groups left with < 2 members
  for (const [gid, group] of Object.entries(nextGroups)) {
    const remaining = group.entityIds.filter((id) => !memberSet.has(id) && Boolean(next.entities[id]));
    if (remaining.length < 2) {
      delete nextGroups[gid];
    } else if (remaining.length !== group.entityIds.length) {
      nextGroups[gid] = { ...group, entityIds: remaining };
    }
  }

  const seq = nextGroupNumber(nextGroups);
  const id: GroupId = `G${seq}`;
  const trimmedName = customName?.trim();
  const group: EntityGroup = {
    id,
    name: trimmedName && trimmedName.length > 0 ? trimmedName : `编组 ${seq}`,
    entityIds: uniqueValid,
  };
  nextGroups[id] = group;
  next.groups = nextGroups;
  next.nextSeq++;

  return {
    ok: true,
    doc: next,
    group,
    memberEntityIds: [...uniqueValid],
  };
}

/** Dissolve the specified group IDs while keeping all member entities and constraints intact. */
export function ungroupEntities(doc: CadDocument, groupIds: GroupId[]): GroupActionResult {
  if (!doc.groups || groupIds.length === 0) {
    return {
      ok: false,
      doc,
      error: '未找到可解散的编组。',
    };
  }

  const validGroupIds = Array.from(new Set(groupIds)).filter((gid) => Boolean(doc.groups?.[gid]));
  if (validGroupIds.length === 0) {
    return {
      ok: false,
      doc,
      error: '未找到可解散的编组。',
    };
  }

  const next = cloneDocument(doc);
  const removedGroups: EntityGroup[] = [];
  const memberSet = new Set<EntityId>();

  if (next.groups) {
    for (const gid of validGroupIds) {
      const g = next.groups[gid];
      if (g) {
        removedGroups.push(g);
        for (const eid of g.entityIds) {
          if (next.entities[eid]) memberSet.add(eid);
        }
        delete next.groups[gid];
      }
    }
    if (Object.keys(next.groups).length === 0) {
      delete next.groups;
    }
  }

  return {
    ok: true,
    doc: next,
    removedGroups,
    memberEntityIds: Array.from(memberSet),
  };
}

/** Dissolve all groups touched by any entity in `entityIds`. */
export function ungroupByEntityIds(doc: CadDocument, entityIds: EntityId[]): GroupActionResult {
  const groups = findGroupsForSelection(doc, entityIds);
  if (groups.length === 0) {
    return {
      ok: false,
      doc,
      error: '当前所选图元不属于任何编组。',
    };
  }
  return ungroupEntities(
    doc,
    groups.map((g) => g.id)
  );
}

/** Rename an existing entity group cleanly. */
export function renameEntityGroup(
  doc: CadDocument,
  groupId: GroupId,
  newName: string
): GroupActionResult {
  const trimmed = newName.trim();
  if (!trimmed) {
    return { ok: false, doc, error: '编组名称不能为空。' };
  }
  if (!doc.groups?.[groupId]) {
    return { ok: false, doc, error: '目标编组不存在。' };
  }
  const next = cloneDocument(doc);
  const updated: EntityGroup = {
    ...next.groups![groupId],
    name: trimmed,
  };
  next.groups![groupId] = updated;
  return { ok: true, doc: next, group: updated };
}

/**
 * Expand a set of entity IDs so that any member of a group (other than `editingGroupId`)
 * pulls in all valid members of its group.
 */
export function expandSelectionByGroups(
  doc: CadDocument,
  entityIds: EntityId[],
  editingGroupId: GroupId | null = null
): EntityId[] {
  const out: EntityId[] = [];
  const seen = new Set<EntityId>();

  for (const eid of entityIds) {
    if (!doc.entities[eid]) continue;
    const group = findGroupForEntity(doc, eid);
    if (group && group.id !== editingGroupId) {
      for (const memberId of group.entityIds) {
        if (doc.entities[memberId] && !seen.has(memberId)) {
          seen.add(memberId);
          out.push(memberId);
        }
      }
    } else if (!seen.has(eid)) {
      seen.add(eid);
      out.push(eid);
    }
  }
  return out;
}

/**
 * Handle single-click (or Shift+click) entity selection with group awareness.
 * - Outside edit mode: clicking any member selects/toggles the entire group as one unit.
 * - Inside `editingGroupId`: members of that group select/toggle individually.
 */
export function toggleEntityWithGroupAwareness(
  doc: CadDocument,
  currentSelection: EntityId[],
  clickedEntityId: EntityId,
  additive: boolean,
  editingGroupId: GroupId | null = null
): EntityId[] {
  if (!doc.entities[clickedEntityId]) return currentSelection;

  const group = findGroupForEntity(doc, clickedEntityId);
  const unitIds =
    group && group.id !== editingGroupId
      ? group.entityIds.filter((id) => Boolean(doc.entities[id]))
      : [clickedEntityId];

  if (!additive) {
    return unitIds;
  }

  const curSet = new Set(currentSelection);
  const allUnitSelected = unitIds.every((id) => curSet.has(id));
  if (allUnitSelected) {
    const unitSet = new Set(unitIds);
    return currentSelection.filter((id) => !unitSet.has(id));
  }

  const next = [...currentSelection];
  for (const id of unitIds) {
    if (!curSet.has(id)) {
      curSet.add(id);
      next.push(id);
    }
  }
  return next;
}

/** Collect all unique valid PointIds belonging to the given list of entities. */
export function collectDragPointIdsForEntities(
  doc: CadDocument,
  entityIds: EntityId[]
): PointId[] {
  const seen = new Set<PointId>();
  const out: PointId[] = [];
  for (const eid of entityIds) {
    const ent = doc.entities[eid];
    if (!ent) continue;
    for (const pid of getEntityPointIds(ent)) {
      if (doc.points[pid] && !seen.has(pid)) {
        seen.add(pid);
        out.push(pid);
      }
    }
  }
  return out;
}

/** Compute the world-space bounding box of all valid members in a group. */
export function computeGroupBounds(doc: CadDocument, groupId: GroupId): WorldBounds | null {
  const group = doc.groups?.[groupId];
  if (!group) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const include = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  for (const eid of group.entityIds) {
    const ent = doc.entities[eid];
    if (!ent) continue;
    if (ent.type === 'LINE') {
      const a = doc.points[ent.p1];
      const b = doc.points[ent.p2];
      if (a) include(a.x, a.y);
      if (b) include(b.x, b.y);
    } else if (ent.type === 'CIRCLE') {
      const c = doc.points[ent.center];
      if (c) {
        include(c.x - ent.radius, c.y - ent.radius);
        include(c.x + ent.radius, c.y + ent.radius);
      }
    } else if (ent.type === 'ARC') {
      const c = doc.points[ent.center];
      const p1 = doc.points[ent.p1];
      const p2 = doc.points[ent.p2];
      if (p1) include(p1.x, p1.y);
      if (p2) include(p2.x, p2.y);
      if (c && p1 && p2) {
        // Sample cardinal angles that lie within the arc span so bounds tightly wrap the curve
        const norm = (ang: number) => ((ang % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        const a1 = norm(Math.atan2(p1.y - c.y, p1.x - c.x));
        const a2 = norm(Math.atan2(p2.y - c.y, p2.x - c.x));
        const s = ent.ccw ? a1 : a2;
        const e = ent.ccw ? a2 : a1;
        for (const card of [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
          const inSpan = s <= e ? card >= s && card <= e : card >= s || card <= e;
          if (inSpan) {
            include(c.x + Math.cos(card) * ent.radius, c.y + Math.sin(card) * ent.radius);
          }
        }
      }
    }
  }

  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}
