/**
 * Pure geometric anchor calculator for lightweight on-canvas CAD constraint micro-icons.
 * Places every constraint badge at its geometrically meaningful location:
 * - COINCIDENT / FIXED -> directly at the constrained vertex
 * - CONCENTRIC -> directly at the shared center
 * - TANGENT -> directly at the exact tangency contact point
 * - PERPENDICULAR -> at the corner intersection (or on both lines when separated)
 * - PARALLEL / COLLINEAR / EQUAL -> paired markers on both involved entities
 */

import { isConstraintVisibleByLayers } from './layers';
import { dist, intersectInfiniteLines, normalize, Vec2 } from './math';
import {
  CadConstraint,
  CadDocument,
  CadEntity,
  CONSTRAINT_META,
  ConstraintId,
  ConstraintType,
  EntityId,
  LineEntity,
  PointId,
} from './types';

export type MarkerCategory = 'ORIENTATION' | 'POSITION' | 'RELATION';

export interface ConstraintMarker {
  constraintId: ConstraintId;
  type: ConstraintType;
  category: MarkerCategory;
  /** World-space anchor point where the micro-icon should be placed */
  x: number;
  y: number;
  /** Grouping key used to stack multiple icons cleanly when they share the same anchor */
  anchorKey: string;
  /** Optional world-space partner point for drawing a subtle relationship link on hover */
  partnerPos?: Vec2;
  /** Involved entities & points for selection & tooltip */
  entities: EntityId[];
  points: PointId[];
  /** Human-readable tooltip label */
  tooltip: string;
}

function getCategory(type: ConstraintType): MarkerCategory {
  if (type === 'FIXED' || type === 'COINCIDENT' || type === 'CONCENTRIC' || type === 'OFFSET') {
    return 'POSITION';
  }
  if (type === 'TANGENT' || type === 'EQUAL' || type === 'SYMMETRIC') return 'RELATION';
  return 'ORIENTATION';
}

function getEntityAnchor(doc: CadDocument, ent: CadEntity): Vec2 | null {
  if (ent.type === 'LINE') {
    const a = doc.points[ent.p1];
    const b = doc.points[ent.p2];
    if (!a || !b) return null;
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
  const ctr = doc.points[ent.center];
  if (!ctr) return null;
  if (ent.type === 'CIRCLE') {
    const ang = Math.PI / 4; // 45 deg top-right on circumference
    return { x: ctr.x + Math.cos(ang) * ent.radius, y: ctr.y + Math.sin(ang) * ent.radius };
  }
  // ARC: midpoint along arc sweep
  const p1 = doc.points[ent.p1];
  const p2 = doc.points[ent.p2];
  if (!p1 || !p2) return ctr;
  const a1 = Math.atan2(p1.y - ctr.y, p1.x - ctr.x);
  const a2 = Math.atan2(p2.y - ctr.y, p2.x - ctr.x);
  let diff = ent.ccw ? a2 - a1 : a1 - a2;
  while (diff < 0) diff += Math.PI * 2;
  const midAng = ent.ccw ? a1 + diff / 2 : a1 - diff / 2;
  return { x: ctr.x + Math.cos(midAng) * ent.radius, y: ctr.y + Math.sin(midAng) * ent.radius };
}

function buildTooltip(c: CadConstraint): string {
  const meta = CONSTRAINT_META[c.type];
  const targets = c.entities.length > 0 ? c.entities.join(', ') : c.points?.join(', ') ?? '';
  return targets ? `${meta.label} (${targets})` : meta.label;
}

export function computeConstraintMarkers(doc: CadDocument): ConstraintMarker[] {
  const markers: ConstraintMarker[] = [];

  for (const c of Object.values(doc.constraints)) {
    const meta = CONSTRAINT_META[c.type];
    if (meta.isDimensional) continue;
    if (!isConstraintVisibleByLayers(doc, c)) continue;

    const category = getCategory(c.type);
    const tooltip = buildTooltip(c);
    const entities = c.entities;
    const points = c.points ?? [];

    // 1. FIXED -> at fixed vertex
    if (c.type === 'FIXED' && points[0]) {
      const pt = doc.points[points[0]];
      if (pt) {
        markers.push({
          constraintId: c.id,
          type: c.type,
          category,
          x: pt.x,
          y: pt.y,
          anchorKey: `pt:${pt.id}`,
          entities,
          points,
          tooltip,
        });
      }
      continue;
    }

    // 2. COINCIDENT -> directly at the coincident point pair
    if (c.type === 'COINCIDENT' && points.length >= 2) {
      const p1 = doc.points[points[0]];
      const p2 = doc.points[points[1]];
      if (p1 && p2) {
        markers.push({
          constraintId: c.id,
          type: c.type,
          category,
          x: (p1.x + p2.x) / 2,
          y: (p1.y + p2.y) / 2,
          anchorKey: `pt:${points[0]}`,
          entities,
          points,
          tooltip,
        });
      }
      continue;
    }

    // 2b. SYMMETRIC -> paired markers on both mirrored vertices with cross-axis partner link
    if (c.type === 'SYMMETRIC' && points.length >= 2) {
      const p1 = doc.points[points[0]];
      const p2 = doc.points[points[1]];
      if (p1 && p2) {
        const axisLabel = entities[0] ? ` 轴 ${entities[0]}` : '';
        const symTip = `${meta.label} (${points[0]} ⇹ ${points[1]}${axisLabel})`;
        markers.push({
          constraintId: c.id,
          type: c.type,
          category,
          x: p1.x,
          y: p1.y,
          anchorKey: `pt:${points[0]}`,
          partnerPos: { x: p2.x, y: p2.y },
          entities,
          points,
          tooltip: symTip,
        });
        if (dist(p1, p2) > 2) {
          markers.push({
            constraintId: c.id,
            type: c.type,
            category,
            x: p2.x,
            y: p2.y,
            anchorKey: `pt:${points[1]}`,
            partnerPos: { x: p1.x, y: p1.y },
            entities,
            points,
            tooltip: symTip,
          });
        }
      }
      continue;
    }

    // 2c. OFFSET -> place compact position-offset badge on cloned vertex, linking back to source vertex on hover
    if (c.type === 'OFFSET' && points.length >= 2) {
      const pSrc = doc.points[points[0]];
      const pClone = doc.points[points[1]];
      if (pSrc && pClone) {
        const dx = c.offsetVec?.dx ?? 0;
        const dy = c.offsetVec?.dy ?? 0;
        const dxStr = `${dx >= 0 ? '+' : ''}${dx.toFixed(1)}`;
        const dyStr = `${dy >= 0 ? '+' : ''}${dy.toFixed(1)}`;
        const axisSuffix = c.offsetAxis && c.offsetAxis !== 'XY' ? ` [${c.offsetAxis}]` : '';
        markers.push({
          constraintId: c.id,
          type: c.type,
          category,
          x: pClone.x,
          y: pClone.y,
          anchorKey: `pt:${points[1]}`,
          partnerPos: { x: pSrc.x, y: pSrc.y },
          entities,
          points,
          tooltip: `${meta.label} (${points[0]}→${points[1]}: ΔX ${dxStr}, ΔY ${dyStr} mm${axisSuffix})`,
        });
      }
      continue;
    }

    // 3. CONCENTRIC -> directly at the shared circle/arc center
    if (c.type === 'CONCENTRIC' && entities.length >= 2) {
      const e1 = doc.entities[entities[0]];
      const e2 = doc.entities[entities[1]];
      if (
        e1 &&
        e2 &&
        (e1.type === 'CIRCLE' || e1.type === 'ARC') &&
        (e2.type === 'CIRCLE' || e2.type === 'ARC')
      ) {
        const c1 = doc.points[e1.center];
        const c2 = doc.points[e2.center];
        if (c1 && c2) {
          markers.push({
            constraintId: c.id,
            type: c.type,
            category,
            x: (c1.x + c2.x) / 2,
            y: (c1.y + c2.y) / 2,
            anchorKey: `pt:${e1.center}`,
            entities,
            points,
            tooltip,
          });
        }
      }
      continue;
    }

    // 4. TANGENT -> exact tangency contact point!
    if (c.type === 'TANGENT' && entities.length >= 2) {
      const e1 = doc.entities[entities[0]];
      const e2 = doc.entities[entities[1]];
      if (!e1 || !e2) continue;

      if (
        (e1.type === 'LINE' && (e2.type === 'CIRCLE' || e2.type === 'ARC')) ||
        (e2.type === 'LINE' && (e1.type === 'CIRCLE' || e1.type === 'ARC'))
      ) {
        const line = (e1.type === 'LINE' ? e1 : e2) as LineEntity;
        const round = e1.type === 'LINE' ? e2 : e1;
        if (round.type === 'LINE') continue;

        let contact: Vec2 | null = null;
        // If arc shares endpoint with line, tangency point IS that shared endpoint
        if (round.type === 'ARC') {
          if (line.p1 === round.p1 || line.p2 === round.p1) contact = doc.points[round.p1];
          else if (line.p1 === round.p2 || line.p2 === round.p2) contact = doc.points[round.p2];
        }
        if (!contact) {
          const a = doc.points[line.p1];
          const b = doc.points[line.p2];
          const ctr = doc.points[round.center];
          if (a && b && ctr) {
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const lenSq = dx * dx + dy * dy;
            if (lenSq > 1e-9) {
              const t = ((ctr.x - a.x) * dx + (ctr.y - a.y) * dy) / lenSq;
              contact = { x: a.x + t * dx, y: a.y + t * dy };
            }
          }
        }
        if (contact) {
          markers.push({
            constraintId: c.id,
            type: c.type,
            category,
            x: contact.x,
            y: contact.y,
            anchorKey: `tan:${Math.round(contact.x)},${Math.round(contact.y)}`,
            entities,
            points,
            tooltip,
          });
        }
        continue;
      }

      if (
        (e1.type === 'CIRCLE' || e1.type === 'ARC') &&
        (e2.type === 'CIRCLE' || e2.type === 'ARC')
      ) {
        const c1 = doc.points[e1.center];
        const c2 = doc.points[e2.center];
        if (c1 && c2) {
          const dir = normalize({ x: c2.x - c1.x, y: c2.y - c1.y });
          const contact = { x: c1.x + dir.x * e1.radius, y: c1.y + dir.y * e1.radius };
          markers.push({
            constraintId: c.id,
            type: c.type,
            category,
            x: contact.x,
            y: contact.y,
            anchorKey: `tan:${Math.round(contact.x)},${Math.round(contact.y)}`,
            entities,
            points,
            tooltip,
          });
        }
        continue;
      }
    }

    // 5. PERPENDICULAR -> if lines intersect near their segments, place at intersection; else place paired markers on both lines
    if (c.type === 'PERPENDICULAR' && entities.length >= 2) {
      const e1 = doc.entities[entities[0]];
      const e2 = doc.entities[entities[1]];
      if (e1?.type === 'LINE' && e2?.type === 'LINE') {
        const a1 = doc.points[e1.p1];
        const a2 = doc.points[e1.p2];
        const b1 = doc.points[e2.p1];
        const b2 = doc.points[e2.p2];
        if (a1 && a2 && b1 && b2) {
          const inter = intersectInfiniteLines(a1, a2, b1, b2);
          const nearBoth =
            inter !== null &&
            inter.tA >= -0.15 &&
            inter.tA <= 1.15 &&
            inter.tB >= -0.15 &&
            inter.tB <= 1.15;

          if (nearBoth && inter) {
            markers.push({
              constraintId: c.id,
              type: c.type,
              category,
              x: inter.x,
              y: inter.y,
              anchorKey: `perp:${Math.round(inter.x)},${Math.round(inter.y)}`,
              entities,
              points,
              tooltip,
            });
            continue;
          }
        }
      }
    }

    // 6. Paired binary constraints (PARALLEL, COLLINEAR, EQUAL, separated PERPENDICULAR) -> marker on BOTH entities
    if (entities.length >= 2) {
      const e1 = doc.entities[entities[0]];
      const e2 = doc.entities[entities[1]];
      if (e1 && e2) {
        const p1 = getEntityAnchor(doc, e1);
        const p2 = getEntityAnchor(doc, e2);
        if (p1 && p2) {
          markers.push({
            constraintId: c.id,
            type: c.type,
            category,
            x: p1.x,
            y: p1.y,
            anchorKey: `ent:${e1.id}`,
            partnerPos: p2,
            entities,
            points,
            tooltip,
          });
          // Only add second marker if it isn't practically on top of the first
          if (dist(p1, p2) > 2) {
            markers.push({
              constraintId: c.id,
              type: c.type,
              category,
              x: p2.x,
              y: p2.y,
              anchorKey: `ent:${e2.id}`,
              partnerPos: p1,
              entities,
              points,
              tooltip,
            });
          }
        }
      }
      continue;
    }

    // 7. Unary entity constraints (HORIZONTAL, VERTICAL) -> midpoint of line
    if (entities.length === 1) {
      const e = doc.entities[entities[0]];
      if (!e) continue;
      const anchor = getEntityAnchor(doc, e);
      if (anchor) {
        markers.push({
          constraintId: c.id,
          type: c.type,
          category,
          x: anchor.x,
          y: anchor.y,
          anchorKey: `ent:${e.id}`,
          entities,
          points,
          tooltip,
        });
      }
    }
  }

  return markers;
}
