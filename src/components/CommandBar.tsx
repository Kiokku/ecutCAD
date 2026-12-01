import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Terminal } from 'lucide-react';
import { CommandSuggestion, getCommandSuggestions } from '../cad/commandParser';

interface CommandBarProps {
  onExecuteCommand: (raw: string) => { ok: boolean; message: string };
  activeToolLabel?: string;
}

export const CommandBar: React.FC<CommandBarProps> = ({
  onExecuteCommand,
  activeToolLabel,
}) => {
  const [value, setValue] = useState('');
  const [focused, setFocused] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [selectedSuggestion, setSelectedSuggestion] = useState<number>(0);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  const suggestions: CommandSuggestion[] = useMemo(() => {
    if (!focused) return [];
    return getCommandSuggestions(value, 6);
  }, [focused, value]);

  // Global "/" shortcut focuses the CAD command bar cleanly when not editing an input
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const showFeedback = (ok: boolean, text: string) => {
    setFeedback({ ok, text });
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setFeedback(null);
      feedbackTimerRef.current = null;
    }, 3200);
  };

  const submitCommand = (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) return;
    const res = onExecuteCommand(trimmed);
    showFeedback(res.ok, res.message);
    if (res.ok) {
      setHistory((prev) => [trimmed, ...prev.filter((h) => h !== trimmed)].slice(0, 24));
      setHistoryIdx(-1);
      setValue('');
      setSelectedSuggestion(0);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();

    if (e.key === 'Escape') {
      setValue('');
      setHistoryIdx(-1);
      setFocused(false);
      inputRef.current?.blur();
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      submitCommand(value);
      return;
    }

    if (e.key === 'Tab' && suggestions.length > 0) {
      e.preventDefault();
      const picked = suggestions[selectedSuggestion] ?? suggestions[0];
      setValue(`${picked.command} `);
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length > 0 && (value === '' || historyIdx >= 0)) {
        const nextIdx = Math.min(history.length - 1, historyIdx + 1);
        setHistoryIdx(nextIdx);
        setValue(history[nextIdx]);
      } else if (suggestions.length > 0) {
        setSelectedSuggestion((prev) => (prev - 1 + suggestions.length) % suggestions.length);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIdx >= 0) {
        const nextIdx = historyIdx - 1;
        setHistoryIdx(nextIdx);
        setValue(nextIdx < 0 ? '' : history[nextIdx]);
      } else if (suggestions.length > 0) {
        setSelectedSuggestion((prev) => (prev + 1) % suggestions.length);
      }
    }
  };

  return (
    <div
      className="relative flex-1 max-w-[440px] min-w-[220px] pointer-events-auto"
      data-testid="cad-command-bar"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Upward-floating Feedback & Autocomplete Stack */}
      <div className="absolute bottom-full inset-x-0 mb-1.5 flex flex-col gap-1 pointer-events-none">
        {/* Feedback Banner */}
        {feedback && (
          <div
            data-testid="cad-command-feedback"
            className={`pointer-events-auto px-2.5 py-1 rounded border text-[11px] font-medium truncate shadow-xs ${
              feedback.ok
                ? 'bg-emerald-50/95 border-emerald-200 text-emerald-800'
                : 'bg-red-50/95 border-red-200 text-red-700'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* Autocomplete Suggestions Popover (opens upward only while typing) */}
        {focused && value.trim().length > 0 && suggestions.length > 0 && (
          <div
            data-testid="cad-command-suggestions"
            className="pointer-events-auto bg-white/98 backdrop-blur-xs border border-slate-200 rounded-md shadow-md overflow-hidden"
          >
            <ul className="divide-y divide-slate-100">
              {suggestions.map((item, idx) => (
                <li key={item.command}>
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setValue(`${item.command} `);
                      inputRef.current?.focus();
                    }}
                    className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between gap-2 text-[11px] cursor-pointer transition-colors ${
                      idx === selectedSuggestion
                        ? 'bg-blue-50/90 text-slate-900'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="font-mono font-semibold text-blue-700 shrink-0">
                        {item.command}
                      </span>
                      <span className="font-mono text-[10.5px] text-slate-500 truncate">
                        {item.syntax}
                      </span>
                    </span>
                    <span className="text-[10.5px] text-slate-400 shrink-0 whitespace-nowrap">
                      {item.description}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Main Command Input Row */}
      <div
        className={`flex items-center gap-1.5 bg-white/95 backdrop-blur-xs border rounded-md px-2.5 h-8 shadow-xs transition-colors ${
          focused ? 'border-blue-500 ring-2 ring-blue-500/15' : 'border-slate-200/90 hover:border-slate-300'
        }`}
      >
        <Terminal className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          value={value}
          data-testid="cad-command-input"
          aria-label="CAD 命令与精确坐标输入"
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => {
            setValue(e.target.value);
            setHistoryIdx(-1);
            setSelectedSuggestion(0);
          }}
          onKeyDown={handleKeyDown}
          placeholder={
            activeToolLabel
              ? `命令 (${activeToolLabel}) · 如 L 0,0 @100,0 · R 0,0 120,60 · W=120`
              : '命令/坐标: L 0,0 100,0 · R 0,0 120,60 · W=120 · TR/EX/O'
          }
          className="flex-1 min-w-0 bg-transparent text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none"
        />
        {value.trim() ? (
          <button
            type="button"
            data-testid="cad-command-submit"
            onMouseDown={(e) => {
              e.preventDefault();
              submitCommand(value);
            }}
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10.5px] font-medium text-white bg-blue-600 hover:bg-blue-700 rounded cursor-pointer shrink-0 whitespace-nowrap"
          >
            <CornerDownLeft className="w-3 h-3" />
            执行
          </button>
        ) : (
          <kbd className="text-[10px] font-mono text-slate-400 border border-slate-200 rounded px-1 py-0.5 leading-none shrink-0">
            /
          </kbd>
        )}
      </div>
    </div>
  );
};
