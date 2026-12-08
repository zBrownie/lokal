import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  CornerDownLeft,
  Maximize2,
  Minimize2,
  RotateCcw,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { tauriApi } from "../lib/tauri";
import { useI18n } from "../lib/i18n";

interface IntegratedTerminalProps {
  visible: boolean;
  onClose: () => void;
}

interface TermChunk {
  id: number;
  stream: "stdout" | "stderr" | "system" | "command";
  text: string;
}

const MAX_CHUNKS = 1200;

export function IntegratedTerminal({
  visible,
  onClose,
}: IntegratedTerminalProps) {
  const { t } = useI18n();
  const [chunks, setChunks] = useState<TermChunk[]>([]);
  const [command, setCommand] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [started, setStarted] = useState(false);
  const [restarting, setRestarting] = useState(false);

  const [height, setHeight] = useState<number>(250);
  const [maximized, setMaximized] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ y: number; initialHeight: number }>({
    y: 0,
    initialHeight: 250,
  });

  const nextIdRef = useRef(1);
  const outputEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  function appendChunk(
    stream: TermChunk["stream"],
    text: string
  ) {
    setChunks((prev) => {
      const next = [
        ...prev,
        { id: nextIdRef.current++, stream, text },
      ];
      return next.length > MAX_CHUNKS ? next.slice(-MAX_CHUNKS) : next;
    });
  }

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    tauriApi
      .onTerminalOutput((ev) => {
        appendChunk(ev.stream, ev.text);
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
  }, []);

  // Inicia PowerShell na primeira abertura e foca o input sempre que abrir
  useEffect(() => {
    if (!visible) return;

    if (!started) {
      setStarted(true);
      tauriApi.startTerminal().catch((err) => {
        appendChunk("stderr", `${t("terminal.startError", { error: String(err) })}\n`);
      });
    }

    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, [visible, started]);

  useEffect(() => {
    if (visible) {
      outputEndRef.current?.scrollIntoView({ behavior: "auto" });
    }
  }, [chunks, visible]);

  // Redimensionamento vertical arrastando a borda superior
  useEffect(() => {
    if (!dragging) return;
    const prevSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "row-resize";

    const onMove = (e: MouseEvent) => {
      const { y, initialHeight } = dragStartRef.current;
      const delta = y - e.clientY;
      const maxH = Math.max(240, Math.floor(window.innerHeight * 0.72));
      const next = Math.min(maxH, Math.max(150, initialHeight + delta));
      setHeight(next);
      setMaximized(next > window.innerHeight * 0.55);
    };

    const onUp = () => setDragging(false);

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      document.body.style.userSelect = prevSelect;
      document.body.style.cursor = prevCursor;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [dragging]);

  async function handleRunCommand() {
    const trimmed = command.trim();
    if (!trimmed) return;

    setCommand("");
    setHistory((prev) => [trimmed, ...prev.filter((c) => c !== trimmed)].slice(0, 100));
    setHistoryIdx(-1);

    if (
      trimmed.toLowerCase() === "cls" ||
      trimmed.toLowerCase() === "clear"
    ) {
      setChunks([]);
      return;
    }

    appendChunk("command", `PS> ${trimmed}\n`);
    try {
      await tauriApi.sendTerminalCommand(trimmed);
    } catch (err) {
      appendChunk("stderr", `${String(err)}\n`);
    }
  }

  async function handleRestart() {
    if (restarting) return;
    setRestarting(true);
    try {
      await tauriApi.restartTerminal();
    } catch (err) {
      appendChunk("stderr", `${t("terminal.restartError", { error: String(err) })}\n`);
    } finally {
      setRestarting(false);
      inputRef.current?.focus();
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "l") {
      e.preventDefault();
      setChunks([]);
      return;
    }

    if (e.key === "Enter") {
      e.preventDefault();
      handleRunCommand();
      return;
    }

    if (e.key === "ArrowUp") {
      if (history.length === 0) return;
      e.preventDefault();
      const nextIdx = Math.min(history.length - 1, historyIdx + 1);
      setHistoryIdx(nextIdx);
      setCommand(history[nextIdx]);
      return;
    }

    if (e.key === "ArrowDown") {
      if (historyIdx < 0) return;
      e.preventDefault();
      const nextIdx = historyIdx - 1;
      setHistoryIdx(nextIdx);
      setCommand(nextIdx >= 0 ? history[nextIdx] : "");
    }
  }

  if (!visible) return null;

  return (
    <div
      style={{ height: `${height}px` }}
      className={`atelier-terminal shrink-0 flex flex-col border-t border-zinc-800/90 min-h-0 overflow-hidden ${
        dragging ? "" : "transition-[height] duration-150"
      }`}
    >
      {/* Alça superior arrastável para ajustar altura */}
      <div
        role="separator"
        aria-orientation="horizontal"
        title={t("terminal.dragHeight")}
        onMouseDown={(e) => {
          e.preventDefault();
          dragStartRef.current = { y: e.clientY, initialHeight: height };
          setDragging(true);
        }}
        className={`h-1.5 w-full shrink-0 cursor-row-resize transition-colors ${
          dragging ? "bg-indigo-500/70" : "hover:bg-indigo-500/45 bg-transparent"
        }`}
      />

      {/* Barra de título do Terminal */}
      <div className="shrink-0 px-3.5 py-1.5 border-b border-zinc-800/80 bg-zinc-950 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <Terminal className="w-3.5 h-3.5 text-emerald-400" />
          <span className="font-semibold text-zinc-200">
            {t("terminal.title")}
          </span>
          <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400 font-mono">
            Ctrl+J
          </kbd>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setChunks([])}
            title={t("terminal.clearOutput")}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            disabled={restarting}
            onClick={handleRestart}
            title={t("terminal.restartSession")}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-amber-300 hover:bg-zinc-800 disabled:opacity-40 transition cursor-pointer"
          >
            <RotateCcw
              className={`w-3.5 h-3.5 ${restarting ? "animate-spin" : ""}`}
            />
          </button>

          <button
            type="button"
            onClick={() => {
              if (maximized) {
                setMaximized(false);
                setHeight(250);
              } else {
                setMaximized(true);
                setHeight(Math.floor(window.innerHeight * 0.6));
              }
            }}
            title={maximized ? t("terminal.restoreHeight") : t("terminal.expand")}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer"
          >
            {maximized ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            title={t("terminal.close")}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Área de saída */}
      <div
        onClick={() => {
          const sel = window.getSelection()?.toString();
          if (!sel) inputRef.current?.focus();
        }}
        className="flex-1 min-h-0 overflow-y-auto px-4 py-2.5 font-mono text-xs leading-relaxed select-text"
      >
        {chunks.length === 0 ? (
          <div className="text-zinc-600">{t("terminal.emptyHint")}</div>
        ) : (
          <pre className="whitespace-pre-wrap break-words font-mono m-0">
            {chunks.map((c) => (
              <span
                key={c.id}
                className={
                  c.stream === "command"
                    ? "text-indigo-300 font-semibold"
                    : c.stream === "stderr"
                      ? "text-rose-400"
                      : c.stream === "system"
                        ? "text-emerald-400/80"
                        : "text-zinc-200"
                }
              >
                {c.text}
              </span>
            ))}
          </pre>
        )}
        <div ref={outputEndRef} />
      </div>

      {/* Prompt interativo */}
      <div className="shrink-0 border-t border-zinc-800/80 bg-zinc-950 px-3.5 py-2 flex items-center gap-2 font-mono text-xs">
        <span className="text-emerald-400 font-semibold select-none">PS&gt;</span>
        <input
          ref={inputRef}
          type="text"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={t("terminal.placeholder")}
          spellCheck={false}
          className="flex-1 bg-transparent text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
        />
        <button
          type="button"
          onClick={handleRunCommand}
          disabled={!command.trim()}
          title={t("terminal.runTitle")}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-[11px] text-zinc-200 font-sans transition cursor-pointer"
        >
          <CornerDownLeft className="w-3 h-3" />
          {t("terminal.run")}
        </button>
      </div>
    </div>
  );
}
