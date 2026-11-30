export type ToastKind = 'conflict' | 'success' | 'info';

export interface ToastDurationInput {
  kind: ToastKind;
  hasInteractiveActions?: boolean;
  detailLength?: number;
}

/** Duration (ms) of the CSS opacity/translate fade-out before unmounting. */
export const TOAST_FADE_DURATION_MS = 350;

/** Minimum grace duration (ms) after the user stops hovering/focusing a toast. */
export const TOAST_RESUME_MIN_MS = 1200;

/** Maximum duration (ms) after hovering/reading once the pointer leaves the toast. */
export const TOAST_RESUME_MAX_MS = 1800;

/**
 * Pure policy computing how long a top status toast stays fully visible
 * before beginning its fade-out animation.
 */
export function getToastAutoDismissMs(input: ToastDurationInput): number {
  let baseMs: number;
  switch (input.kind) {
    case 'conflict':
      baseMs = 5200;
      break;
    case 'success':
      baseMs = 3400;
      break;
    case 'info':
    default:
      baseMs = 3200;
      break;
  }

  if (input.hasInteractiveActions) {
    baseMs = Math.max(baseMs, 6500);
  }

  const detailLen = input.detailLength ?? 0;
  if (detailLen > 70) {
    baseMs += 800;
  }

  return Math.min(baseMs, 8000);
}

/**
 * Computes remaining visible duration when pausing/resuming a toast timer,
 * guaranteeing at least TOAST_RESUME_MIN_MS of grace time and at most
 * TOAST_RESUME_MAX_MS so a toast fades out crisply once the user finishes
 * reading and moves the pointer away.
 */
export function computeRemainingToastMs(
  previousRemainingMs: number,
  elapsedMs: number,
  minGraceMs: number = TOAST_RESUME_MIN_MS,
  maxResumeMs: number = TOAST_RESUME_MAX_MS
): number {
  const safeElapsed = Math.max(0, elapsedMs);
  const left = Math.max(0, previousRemainingMs - safeElapsed);
  return Math.min(Math.max(left, minGraceMs), maxResumeMs);
}
