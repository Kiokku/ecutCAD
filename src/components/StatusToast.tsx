import React, { useEffect, useRef, useState } from 'react';
import { AlertOctagon, CheckCircle2, Info, X } from 'lucide-react';
import { analyzeAngleConstraintVisual, AngleSwitchAction } from '../cad/operations';
import { ANGLE_FLIP_SHORTCUT } from '../cad/shortcuts';
import { CadDocument, ConstraintId, EntityId } from '../cad/types';
import {
  computeRemainingToastMs,
  getToastAutoDismissMs,
  TOAST_FADE_DURATION_MS,
  ToastKind,
} from '../cad/toastPolicy';

export interface BannerMessage {
  kind: ToastKind;
  title: string;
  detail: string;
  conflictEntities?: EntityId[];
  /** Optional quick angle-mode action links right inside the banner */
  angleConstraintId?: ConstraintId;
}

interface StatusToastProps {
  banner: BannerMessage;
  doc: CadDocument;
  onSwitchAngleMode: (constraintId: ConstraintId, action: AngleSwitchAction) => void;
  onDismiss: () => void;
}

export const StatusToast: React.FC<StatusToastProps> = ({
  banner,
  doc,
  onSwitchAngleMode,
  onDismiss,
}) => {
  const [isFadingOut, setIsFadingOut] = useState(false);
  const [isPaused, setIsPaused] = useState(false);

  const hasAngleActions = Boolean(
    banner.angleConstraintId && doc.constraints[banner.angleConstraintId]?.type === 'ANGLE'
  );

  const initialDurationMs = getToastAutoDismissMs({
    kind: banner.kind,
    hasInteractiveActions: hasAngleActions,
    detailLength: banner.detail.length,
  });

  // Track remaining time across hover/focus pauses for the current banner instance
  const remainingMsRef = useRef<number>(initialDurationMs);
  const timerStartRef = useRef<number>(Date.now());
  const activeBannerRef = useRef<BannerMessage>(banner);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  // Reset countdown and visible state whenever a new banner object arrives
  if (activeBannerRef.current !== banner) {
    activeBannerRef.current = banner;
    remainingMsRef.current = initialDurationMs;
    timerStartRef.current = Date.now();
  }

  useEffect(() => {
    setIsFadingOut(false);
    remainingMsRef.current = initialDurationMs;
    timerStartRef.current = Date.now();
  }, [banner, initialDurationMs]);

  useEffect(() => {
    if (isPaused) {
      // Cancel fade-out if pointer re-entered right as it started fading
      setIsFadingOut(false);
      return;
    }

    timerStartRef.current = Date.now();
    let unmountTimer: number | undefined;

    const fadeTimer = window.setTimeout(() => {
      setIsFadingOut(true);
      unmountTimer = window.setTimeout(() => {
        onDismissRef.current();
      }, TOAST_FADE_DURATION_MS);
    }, remainingMsRef.current);

    return () => {
      window.clearTimeout(fadeTimer);
      if (unmountTimer !== undefined) {
        window.clearTimeout(unmountTimer);
      }
    };
  }, [banner, isPaused]);

  const handlePause = () => {
    if (isPaused) return;
    const elapsed = Date.now() - timerStartRef.current;
    remainingMsRef.current = computeRemainingToastMs(remainingMsRef.current, elapsed);
    setIsFadingOut(false);
    setIsPaused(true);
  };

  const handleResume = () => {
    if (!isPaused) return;
    setIsPaused(false);
  };

  return (
    <div
      role={banner.kind === 'conflict' ? 'alert' : 'status'}
      aria-live={banner.kind === 'conflict' ? 'assertive' : 'polite'}
      data-testid={banner.kind === 'conflict' ? 'overconstraint-alert' : 'status-banner'}
      data-toast-state={isFadingOut ? 'exiting' : 'visible'}
      onMouseEnter={handlePause}
      onMouseLeave={handleResume}
      onFocus={handlePause}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          handleResume();
        }
      }}
      className={`absolute top-14 left-1/2 -translate-x-1/2 z-30 max-w-[660px] w-[calc(100%-32px)] px-3.5 py-2.5 rounded-md border shadow-md flex items-start gap-2.5 text-xs transition-all duration-300 ease-out ${
        isFadingOut
          ? 'opacity-0 -translate-y-1.5 pointer-events-none'
          : 'opacity-100 translate-y-0'
      } ${
        banner.kind === 'conflict'
          ? 'bg-red-50 border-red-300 text-red-950'
          : banner.kind === 'success'
            ? 'bg-white border-emerald-300 text-slate-900'
            : 'bg-white border-slate-200 text-slate-800'
      }`}
    >
      {banner.kind === 'conflict' && (
        <AlertOctagon className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
      )}
      {banner.kind === 'success' && (
        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
      )}
      {banner.kind === 'info' && (
        <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
      )}
      <div className="flex-1 min-w-0">
        <div className="font-semibold">{banner.title}</div>
        <p className="mt-0.5 text-[11px] leading-relaxed opacity-90">{banner.detail}</p>
        {hasAngleActions &&
          banner.angleConstraintId &&
          (() => {
            const info = analyzeAngleConstraintVisual(doc, banner.angleConstraintId);
            if (!info) return null;
            return (
              <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  data-testid="banner-angle-supplementary"
                  onClick={() => onSwitchAngleMode(banner.angleConstraintId!, 'SUPPLEMENTARY')}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded border transition-colors cursor-pointer ${
                    info.visualMismatch
                      ? 'bg-amber-600 text-white border-amber-600 hover:bg-amber-700'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-blue-400 hover:text-blue-700'
                  }`}
                >
                  {info.mode === 'SUPPLEMENTARY'
                    ? `反转回实体夹角 ${info.naturalInteriorDeg.toFixed(1)}° (${ANGLE_FLIP_SHORTCUT})`
                    : `切换补角 ${info.supplementaryDeg.toFixed(1)}° (${ANGLE_FLIP_SHORTCUT})`}
                </button>
                <button
                  type="button"
                  data-testid="banner-angle-reflex"
                  onClick={() => onSwitchAngleMode(banner.angleConstraintId!, 'REFLEX')}
                  className="px-2 py-0.5 text-[11px] font-medium rounded border bg-slate-50 text-slate-700 border-slate-200 hover:border-indigo-400 hover:text-indigo-700 transition-colors cursor-pointer"
                >
                  {info.mode === 'REFLEX'
                    ? `恢复内角 ${(360 - info.currentDeg).toFixed(1)}° (Shift+${ANGLE_FLIP_SHORTCUT})`
                    : `切换反向角 ${info.reflexDeg.toFixed(1)}° (Shift+${ANGLE_FLIP_SHORTCUT})`}
                </button>
              </div>
            );
          })()}
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="关闭提示"
        className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
