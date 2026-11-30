/**
 * Pure unsaved-draft guard logic for switching drawings, creating new sketches,
 * or importing external CAD files.
 */

import { PresetBlueprint } from './importer';
import { SavedSketchRecord } from './storage';
import { CadDocument } from './types';

export type PendingDocumentAction =
  | { kind: 'PRESET'; preset: PresetBlueprint }
  | { kind: 'SAVED_SKETCH'; record: SavedSketchRecord }
  | { kind: 'NEW_SKETCH' }
  | { kind: 'IMPORT_FILE'; file: File };

export interface UnsavedGuardInput {
  doc: CadDocument;
  isDirty: boolean;
  activeSketchId: string | null;
  activePresetId: string | null;
}

/**
 * Determines whether switching away from the current document could lose user work
 * and therefore requires a Save / Discard / Cancel confirmation dialog.
 *
 * Rules:
 * - An unsaved brand-new draft (`!activeSketchId && !activePresetId`) with at least one entity
 *   ALWAYS prompts (even if restored from autosave across a browser refresh).
 * - An unsaved brand-new draft with 0 entities and 0 constraints has nothing to lose, so skip prompting.
 * - A saved sketch (`activeSketchId`) or preset (`activePresetId`) prompts whenever `isDirty` is true.
 */
export function shouldPromptUnsavedChanges(
  state: UnsavedGuardInput,
  pendingAction?: PendingDocumentAction
): boolean {
  const entityCount = Object.keys(state.doc.entities).length;
  const constraintCount = Object.keys(state.doc.constraints).length;
  const isUntitledDraft = !state.activeSketchId && !state.activePresetId;

  // Selecting the exact same clean saved sketch or clean preset is a no-op
  if (!state.isDirty && pendingAction) {
    if (
      pendingAction.kind === 'SAVED_SKETCH' &&
      state.activeSketchId &&
      pendingAction.record.id === state.activeSketchId
    ) {
      return false;
    }
    if (
      pendingAction.kind === 'PRESET' &&
      state.activePresetId &&
      pendingAction.preset.id === state.activePresetId
    ) {
      return false;
    }
  }

  if (isUntitledDraft) {
    return entityCount > 0 || constraintCount > 0;
  }

  return state.isDirty;
}

export interface PendingActionCopy {
  /** Short verb phrase describing the destination action */
  targetSummary: string;
  /** Primary button text */
  saveButtonLabel: string;
  /** Destructive secondary button text */
  discardButtonLabel: string;
}

export function describePendingAction(action: PendingDocumentAction): PendingActionCopy {
  switch (action.kind) {
    case 'PRESET':
      return {
        targetSummary: `切换至示例图纸「${action.preset.name}」`,
        saveButtonLabel: '保存并切换',
        discardButtonLabel: '不保存，直接切换',
      };
    case 'SAVED_SKETCH':
      return {
        targetSummary: `切换至草图「${action.record.name}」`,
        saveButtonLabel: '保存并切换',
        discardButtonLabel: '不保存，直接切换',
      };
    case 'NEW_SKETCH':
      return {
        targetSummary: '新建空白零件草图',
        saveButtonLabel: '保存并新建',
        discardButtonLabel: '不保存，直接新建',
      };
    case 'IMPORT_FILE':
      return {
        targetSummary: `导入外部图纸「${action.file.name}」`,
        saveButtonLabel: '保存并导入',
        discardButtonLabel: '不保存，直接导入',
      };
  }
}
