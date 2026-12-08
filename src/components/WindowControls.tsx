import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useI18n } from "../lib/i18n";

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function WindowControls() {
  const { t } = useI18n();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    const win = getCurrentWindow();
    let active = true;

    const syncState = async () => {
      try {
        const isMax = await win.isMaximized();
        if (active) setMaximized(isMax);
      } catch {
        // ignore outside Tauri
      }
    };

    syncState();
    const unlistenPromise = win.onResized(() => {
      syncState();
    });

    return () => {
      active = false;
      unlistenPromise.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);

  async function handleMinimize() {
    if (!isTauriRuntime()) return;
    try {
      await getCurrentWindow().minimize();
    } catch {
      // ignore
    }
  }

  async function handleToggleMaximize() {
    if (!isTauriRuntime()) return;
    try {
      const win = getCurrentWindow();
      await win.toggleMaximize();
      setMaximized(await win.isMaximized());
    } catch {
      // ignore
    }
  }

  async function handleClose() {
    if (!isTauriRuntime()) return;
    try {
      await getCurrentWindow().close();
    } catch {
      // ignore
    }
  }

  return (
    <div
      className="fixed top-0 right-0 h-12 z-40 flex items-stretch select-none"
      aria-label="Controles da janela"
    >
      <button
        type="button"
        onClick={handleMinimize}
        title={t("window.minimize")}
        className="w-[46px] h-full inline-flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 transition-colors cursor-pointer"
      >
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
          <path d="M1 5.5H9" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      </button>

      <button
        type="button"
        onClick={handleToggleMaximize}
        title={maximized ? t("window.restore") : t("window.maximize")}
        className="w-[46px] h-full inline-flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 transition-colors cursor-pointer"
      >
        {maximized ? (
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
            <path d="M3 3V1.5H8.5V7H7" stroke="currentColor" strokeWidth="1.15" />
            <rect x="1.5" y="3" width="5.5" height="5.5" stroke="currentColor" strokeWidth="1.15" />
          </svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
            <rect x="1.5" y="1.5" width="7" height="7" stroke="currentColor" strokeWidth="1.2" />
          </svg>
        )}
      </button>

      <button
        type="button"
        onClick={handleClose}
        title={t("window.close")}
        className="w-[46px] h-full inline-flex items-center justify-center text-zinc-400 hover:bg-[#c42b1c] hover:text-white transition-colors cursor-pointer"
      >
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
          <path d="M1.5 1.5L8.5 8.5M8.5 1.5L1.5 8.5" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      </button>
    </div>
  );
}
