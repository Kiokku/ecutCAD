import React, { useCallback, useEffect, useId, useRef, useState } from 'react';

interface StrokeSegment {
  id: string;
  d: string;
  strokeWidth: number;
  delayMs: number;
  tone: 'ink' | 'cobalt';
}

/**
 * Hand-crafted engineering-calligraphy Bézier trajectories for "eCutCAD".
 * Every glyph is a clean, open calligraphic path (pathLength=100) so the luminous
 * laser/gleam pulse traces smoothly along the exact stroke centerline.
 */
const WORDMARK_STROKES: StrokeSegment[] = [
  // Lowercase script 'e' with graceful lead-in & exit ligature
  {
    id: 'glyph-e',
    d: 'M 4.5 22.8 C 9.5 21.8, 16.5 19.2, 18.2 15.8 C 19.3 13.5, 16.4 11.8, 13.5 12.7 C 9.6 14.0, 7.6 19.4, 9.6 23.0 C 11.4 26.0, 16.8 25.4, 20.6 22.4',
    strokeWidth: 2.15,
    delayMs: 0,
    tone: 'ink',
  },
  // Flourished italic calligraphic 'C'
  {
    id: 'glyph-C1',
    d: 'M 38.8 10.2 C 37.8 6.8, 33.4 5.4, 28.8 6.8 C 23.2 8.5, 19.8 14.8, 21.0 20.6 C 22.0 25.2, 27.6 26.8, 33.6 24.8 C 36.2 23.9, 38.0 22.6, 39.4 21.0',
    strokeWidth: 2.35,
    delayMs: 115,
    tone: 'ink',
  },
  // Connected cursive 'u'
  {
    id: 'glyph-u',
    d: 'M 42.6 13.8 C 41.2 17.6, 39.6 21.8, 41.0 24.0 C 42.3 25.9, 45.8 24.6, 48.2 20.8 L 51.0 13.8 C 49.8 18.0, 48.8 21.8, 49.9 24.0 C 50.8 25.6, 53.4 24.8, 55.6 22.4',
    strokeWidth: 2.1,
    delayMs: 225,
    tone: 'ink',
  },
  // Slanted calligraphic 't' stem
  {
    id: 'glyph-t-stem',
    d: 'M 63.2 6.6 C 61.2 12.2, 58.6 18.8, 57.6 22.8 C 57.0 25.0, 59.8 25.8, 63.6 23.4',
    strokeWidth: 2.15,
    delayMs: 330,
    tone: 'ink',
  },
  // Sweeping precision drafting crossbar for 't' (echoes a laser cut kerf line)
  {
    id: 'glyph-t-bar',
    d: 'M 54.6 12.2 C 58.2 11.4, 61.8 11.0, 65.4 10.6',
    strokeWidth: 1.7,
    delayMs: 395,
    tone: 'cobalt',
  },
  // Calligraphic blueprint 'C' in CAD
  {
    id: 'glyph-C2',
    d: 'M 89.2 10.2 C 88.2 6.8, 83.8 5.4, 79.2 6.8 C 73.6 8.5, 70.2 14.8, 71.4 20.6 C 72.4 25.2, 78.0 26.8, 83.8 24.8 C 86.2 24.0, 88.0 22.8, 89.4 21.2',
    strokeWidth: 2.35,
    delayMs: 475,
    tone: 'cobalt',
  },
  // Sweeping calligraphic 'A' legs
  {
    id: 'glyph-A-legs',
    d: 'M 90.0 25.2 C 93.2 19.6, 97.2 12.4, 101.2 6.4 C 102.4 12.2, 104.0 18.8, 106.4 25.2',
    strokeWidth: 2.25,
    delayMs: 585,
    tone: 'cobalt',
  },
  // Flowing 'A' crossbar
  {
    id: 'glyph-A-bar',
    d: 'M 92.8 18.8 C 97.6 18.0, 102.6 17.4, 107.8 17.0',
    strokeWidth: 1.65,
    delayMs: 650,
    tone: 'cobalt',
  },
  // Architectural flourished 'D' stem
  {
    id: 'glyph-D-stem',
    d: 'M 115.8 7.0 C 114.0 13.0, 112.2 19.2, 110.8 24.8',
    strokeWidth: 2.25,
    delayMs: 730,
    tone: 'cobalt',
  },
  // Architectural flourished 'D' sweeping bowl + signature baseline flourish
  {
    id: 'glyph-D-bowl',
    d: 'M 112.0 8.2 C 118.4 5.6, 128.2 6.2, 129.8 13.4 C 131.2 19.8, 125.0 25.4, 115.8 25.2 C 113.4 25.2, 111.2 25.0, 109.2 24.8',
    strokeWidth: 2.2,
    delayMs: 790,
    tone: 'cobalt',
  },
];

// Subtle engineering drafting underline sweep that sparks right at the end
const DRAFTING_BASELINE_PATH = 'M 6 29.2 L 131 29.2';

interface ECutCadLogoProps {
  className?: string;
}

export const ECutCadLogo: React.FC<ECutCadLogoProps> = ({ className = '' }) => {
  const uid = useId().replace(/:/g, '');
  const [shineCycle, setShineCycle] = useState<number>(1);
  const [isAnimating, setIsAnimating] = useState<boolean>(true);
  const lastTriggerRef = useRef<number>(Date.now());
  const endTimerRef = useRef<number | null>(null);

  const scheduleAnimationEnd = useCallback(() => {
    if (endTimerRef.current !== null) {
      window.clearTimeout(endTimerRef.current);
    }
    setIsAnimating(true);
    endTimerRef.current = window.setTimeout(() => {
      setIsAnimating(false);
      endTimerRef.current = null;
    }, 1650);
  }, []);

  // Trigger gleaming trajectory sweep automatically on initial page load
  useEffect(() => {
    scheduleAnimationEnd();
    return () => {
      if (endTimerRef.current !== null) {
        window.clearTimeout(endTimerRef.current);
      }
    };
  }, [scheduleAnimationEnd]);

  const handleMouseEnter = useCallback(() => {
    const now = Date.now();
    // Prevent jarring mid-sweep restarts during accidental jitter while always allowing clean replays
    if (now - lastTriggerRef.current < 550) return;
    lastTriggerRef.current = now;
    setShineCycle((c) => c + 1);
    scheduleAnimationEnd();
  }, [scheduleAnimationEnd]);

  const inkGradId = `ecut-ink-${uid}`;
  const cobaltGradId = `ecut-cobalt-${uid}`;
  const gleamGradId = `ecut-gleam-${uid}`;
  const glowFilterId = `ecut-glow-${uid}`;

  return (
    <div
      onMouseEnter={handleMouseEnter}
      data-testid="ecutcad-logo"
      data-shine-cycle={shineCycle}
      data-animating={isAnimating ? 'true' : 'false'}
      title="eCutCAD — 二维参数化工程制图工作台"
      className={`group relative inline-flex items-center shrink-0 select-none cursor-pointer py-0.5 ${className}`}
    >
      <span className="sr-only">eCutCAD</span>
      <svg
        viewBox="0 0 137 34"
        width="126"
        height="31"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="overflow-visible block"
      >
        <defs>
          {/* Deep architectural ink gradient for "eCut" */}
          <linearGradient id={inkGradId} x1="4" y1="6" x2="66" y2="26" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0f172a" />
            <stop offset="65%" stopColor="#1e293b" />
            <stop offset="100%" stopColor="#1e3a8a" />
          </linearGradient>

          {/* Engineering blueprint cobalt gradient for "CAD" */}
          <linearGradient id={cobaltGradId} x1="68" y1="6" x2="132" y2="26" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#1d4ed8" />
            <stop offset="55%" stopColor="#2563eb" />
            <stop offset="100%" stopColor="#0284c7" />
          </linearGradient>

          {/* Luminous laser-blue to cyan spark gradient for the moving gleam */}
          <linearGradient id={gleamGradId} x1="0" y1="0" x2="137" y2="34" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#38bdf8" />
            <stop offset="50%" stopColor="#60a5fa" />
            <stop offset="100%" stopColor="#22d3ee" />
          </linearGradient>

          {/* Crisp optical glow for the spark halo */}
          <filter id={glowFilterId} x="-25%" y="-35%" width="150%" height="170%">
            <feGaussianBlur stdDeviation="1.65" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Layer 1: Subtle Engineering Blueprint Scaffolding (cap-line, baseline, dimension ticks & corner crosshairs) */}
        <g className="transition-opacity duration-300 opacity-75 group-hover:opacity-100">
          {/* Fine cap-height construction guideline */}
          <line
            x1="18"
            y1="6.4"
            x2="129"
            y2="6.4"
            stroke="#cbd5e1"
            strokeWidth="0.55"
            strokeDasharray="2 2.5"
          />
          {/* Dimension baseline with end extension ticks */}
          <path
            d={DRAFTING_BASELINE_PATH}
            stroke="#cbd5e1"
            strokeWidth="0.65"
          />
          <line x1="6" y1="27.2" x2="6" y2="31.2" stroke="#94a3b8" strokeWidth="0.7" />
          <line x1="131" y1="27.2" x2="131" y2="31.2" stroke="#94a3b8" strokeWidth="0.7" />
          {/* Precision divider tick between eCut and CAD */}
          <line x1="67.8" y1="27.8" x2="67.8" y2="30.6" stroke="#60a5fa" strokeWidth="0.8" />
          {/* Micro engineering origin crosshair at top-left */}
          <g stroke="#94a3b8" strokeWidth="0.65">
            <line x1="2.2" y1="6.4" x2="7.2" y2="6.4" />
            <line x1="4.7" y1="3.9" x2="4.7" y2="8.9" />
          </g>
        </g>

        {/* Layer 2: Base Calligraphic Engineering Strokes */}
        <g strokeLinecap="round" strokeLinejoin="round">
          {WORDMARK_STROKES.map((seg) => (
            <path
              key={seg.id}
              d={seg.d}
              stroke={seg.tone === 'ink' ? `url(#${inkGradId})` : `url(#${cobaltGradId})`}
              strokeWidth={seg.strokeWidth}
              className="transition-all duration-300"
            />
          ))}
        </g>

        {/* Layer 3: Trajectory-Following Luminous Spark Overlay (Replays on Mount & Hover) */}
        <g key={shineCycle} strokeLinecap="round" strokeLinejoin="round" pointerEvents="none">
          {/* Soft optical bloom trail tracing exact Bézier curves */}
          <g filter={`url(#${glowFilterId})`}>
            {WORDMARK_STROKES.map((seg) => (
              <path
                key={`halo-${seg.id}`}
                d={seg.d}
                pathLength={100}
                stroke={`url(#${gleamGradId})`}
                strokeWidth={seg.strokeWidth + 1.5}
                className="ecut-gleam-halo"
                style={{ animationDelay: `${seg.delayMs}ms` }}
              />
            ))}
            {/* Baseline dimension beam sweep */}
            <path
              d={DRAFTING_BASELINE_PATH}
              pathLength={100}
              stroke="#38bdf8"
              strokeWidth={1.35}
              className="ecut-gleam-halo"
              style={{ animationDelay: '180ms', animationDuration: '1.05s' }}
            />
          </g>

          {/* High-intensity razor-sharp white-cyan core racing along the letter spine */}
          {WORDMARK_STROKES.map((seg) => (
            <path
              key={`core-${seg.id}`}
              d={seg.d}
              pathLength={100}
              stroke="#f0f9ff"
              strokeWidth={Math.max(1.05, seg.strokeWidth - 0.85)}
              className="ecut-gleam-core"
              style={{ animationDelay: `${seg.delayMs}ms` }}
            />
          ))}

          {/* CAD Control-Point Datum Sparks flashing as the gleam passes */}
          <circle
            cx="4.5"
            cy="22.8"
            r="1.5"
            fill="#e0f2fe"
            stroke="#38bdf8"
            strokeWidth="0.95"
            className="ecut-datum-pulse"
            style={{ animationDelay: '0ms' }}
          />
          <circle
            cx="65.4"
            cy="10.6"
            r="1.5"
            fill="#e0f2fe"
            stroke="#38bdf8"
            strokeWidth="0.95"
            className="ecut-datum-pulse"
            style={{ animationDelay: '440ms' }}
          />
          <circle
            cx="101.2"
            cy="6.4"
            r="1.5"
            fill="#e0f2fe"
            stroke="#38bdf8"
            strokeWidth="0.95"
            className="ecut-datum-pulse"
            style={{ animationDelay: '620ms' }}
          />
          <circle
            cx="129.8"
            cy="13.4"
            r="1.5"
            fill="#e0f2fe"
            stroke="#38bdf8"
            strokeWidth="0.95"
            className="ecut-datum-pulse"
            style={{ animationDelay: '880ms' }}
          />
        </g>

        {/* Static precision CAD endpoint anchor nodes (clean drafting signature at rest) */}
        <g pointerEvents="none">
          <circle cx="4.5" cy="22.8" r="1.15" fill="#ffffff" stroke="#1e3a8a" strokeWidth="0.85" />
          <circle cx="65.4" cy="10.6" r="1.15" fill="#ffffff" stroke="#2563eb" strokeWidth="0.85" />
          <circle cx="131" cy="29.2" r="1.15" fill="#2563eb" />
        </g>
      </svg>
    </div>
  );
};
