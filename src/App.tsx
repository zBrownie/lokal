import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  ArrowUpCircle,
  Boxes,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Cpu,
  Download,
  Eye,
  HardDrive,
  Languages,
  Loader2,
  MessageSquare,
  Moon,
  Network,
  Play,
  Plug,
  RefreshCw,
  Sparkles,
  Square,
  Sun,
  Terminal,
  Zap,
} from "lucide-react";
import {
  tauriApi,
  type AppUpdateInfo,
  type AppUpdateProgress,
  type EngineDownloadProgress,
  type EngineStatus,
  type ExtensionsOverview,
  type ModelDownloadProgress,
  type ModelsOverview,
  type SystemOverview,
} from "./lib/tauri";
import { formatBytes } from "./lib/format";
import { useI18n } from "./lib/i18n";
import { ModelsView } from "./components/ModelsView";
import { ChatView } from "./components/ChatView";
import { ExtensionsView } from "./components/ExtensionsView";
import { ApiView } from "./components/ApiView";
import { IntegratedTerminal } from "./components/IntegratedTerminal";
import { WindowControls } from "./components/WindowControls";

type ActiveTab = "chat" | "models" | "api" | "extensions";
type ThemeMode = "dark" | "light";

const THEME_STORAGE_KEY = "lokal.theme";
const OPEN_CHAT_ON_LOAD_KEY = "lokal.openChatOnLoad";
const CONTEXT_STEPS = [4096, 8192, 16384, 32768, 65536];

function readInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // ignore storage errors
  }
  return "dark";
}

function readOpenChatOnLoad(): boolean {
  try {
    return localStorage.getItem(OPEN_CHAT_ON_LOAD_KEY) !== "false";
  } catch {
    return true;
  }
}

export default function App() {
  const { t, lang, setLang } = useI18n();
  const [activeTab, setActiveTab] = useState<ActiveTab>("models");
  const [tabInitialized, setTabInitialized] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);
  const [openChatOnLoad, setOpenChatOnLoad] =
    useState<boolean>(readOpenChatOnLoad);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [showSystemDetails, setShowSystemDetails] = useState(false);
  const [selectedSidebarModelPath, setSelectedSidebarModelPath] =
    useState<string>("");

  const [overview, setOverview] = useState<SystemOverview | null>(null);
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [modelsOverview, setModelsOverview] = useState<ModelsOverview | null>(
    null
  );
  const [extensionsOverview, setExtensionsOverview] =
    useState<ExtensionsOverview | null>(null);
  const [devices, setDevices] = useState<string[]>([]);
  const [loadingInit, setLoadingInit] = useState(true);

  const [installingEngine, setInstallingEngine] = useState(false);
  const [engineProgress, setEngineProgress] =
    useState<EngineDownloadProgress | null>(null);

  const [modelProgressMap, setModelProgressMap] = useState<
    Record<string, ModelDownloadProgress>
  >({});

  const [ctxSize, setCtxSize] = useState<number>(8192);
  const [startingModelPath, setStartingModelPath] = useState<string | null>(
    null
  );
  const [reloadingContext, setReloadingContext] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [logs, setLogs] = useState<string[]>([]);
  const [showLogs, setShowLogs] = useState(false);

  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] =
    useState<AppUpdateProgress | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updateNotice, setUpdateNotice] = useState<string | null>(null);

  // Sincroniza tema Atelier (Claro / Escuro) no DOM e no localStorage
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(OPEN_CHAT_ON_LOAD_KEY, String(openChatOnLoad));
    } catch {
      // ignore
    }
  }, [openChatOnLoad]);

  async function refreshModels() {
    try {
      const m = await tauriApi.getModelsOverview();
      setModelsOverview(m);
    } catch (err) {
      setErrorMsg(String(err));
    }
  }

  async function refreshExtensions() {
    try {
      const exts = await tauriApi.getExtensionsOverview();
      setExtensionsOverview(exts);
    } catch (err) {
      setErrorMsg(String(err));
    }
  }

  async function refreshAll() {
    setErrorMsg(null);
    try {
      const [sys, eng, mods, exts] = await Promise.all([
        tauriApi.getSystemOverview(),
        tauriApi.getEngineStatus(),
        tauriApi.getModelsOverview(),
        tauriApi.getExtensionsOverview(),
      ]);
      setOverview(sys);
      setEngine(eng);
      setModelsOverview(mods);
      setExtensionsOverview(exts);
      setLogs(eng.recentLogs);
      setCtxSize(sys.recommendation.defaultCtxSize);

      if (!tabInitialized) {
        if (eng.installed && mods.installed.length > 0) {
          setActiveTab("chat");
        } else {
          setActiveTab("models");
        }
        setTabInitialized(true);
      }

      if (eng.installed) {
        try {
          const devs = await tauriApi.listComputeDevices();
          setDevices(devs);
        } catch {
          setDevices([]);
        }
      }
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setLoadingInit(false);
    }
  }

  useEffect(() => {
    refreshAll();

    let unlistenEngine: (() => void) | undefined;
    let unlistenModel: (() => void) | undefined;
    let unlistenLog: (() => void) | undefined;
    let unlistenStatus: (() => void) | undefined;
    let unlistenAppUpdate: (() => void) | undefined;

    tauriApi
      .onAppUpdateProgress((p) => setUpdateProgress(p))
      .then((fn) => {
        unlistenAppUpdate = fn;
      })
      .catch(() => {});

    // Verificação silenciosa de nova versão no GitHub ao iniciar
    tauriApi
      .checkAppUpdate()
      .then((info) => {
        if (info.hasUpdate) {
          setUpdateInfo(info);
        }
      })
      .catch(() => {});

    // Mudanças feitas fora da UI (ex.: "Parar modelo" pelo ícone da bandeja)
    tauriApi
      .onEngineStatusChanged(() => {
        tauriApi
          .getEngineStatus()
          .then((eng) => setEngine(eng))
          .catch(() => {});
      })
      .then((fn) => {
        unlistenStatus = fn;
      });

    tauriApi
      .onDownloadProgress((p) => setEngineProgress(p))
      .then((fn) => {
        unlistenEngine = fn;
      });

    tauriApi
      .onModelDownloadProgress((p) => {
        setModelProgressMap((prev) => ({ ...prev, [p.modelId]: p }));
        if (
          p.stage === "done" ||
          p.stage === "cancelled" ||
          p.stage === "paused"
        ) {
          tauriApi
            .getModelsOverview()
            .then((m) => setModelsOverview(m))
            .catch(() => {});
        }
      })
      .then((fn) => {
        unlistenModel = fn;
      });

    tauriApi
      .onEngineLog((line) => {
        setLogs((prev) => [...prev.slice(-99), line]);
      })
      .then((fn) => {
        unlistenLog = fn;
      });

    return () => {
      unlistenEngine?.();
      unlistenModel?.();
      unlistenLog?.();
      unlistenStatus?.();
      unlistenAppUpdate?.();
    };
  }, []);

  async function handleInstallEngine() {
    setErrorMsg(null);
    setInstallingEngine(true);
    setEngineProgress({
      stage: "checking",
      downloadedBytes: 0,
      totalBytes: 0,
      percent: 0,
      message: "Preparando instalação...",
    });

    try {
      const updated = await tauriApi.installEngine();
      setEngine(updated);
      const devs = await tauriApi.listComputeDevices().catch(() => []);
      setDevices(devs);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setInstallingEngine(false);
    }
  }

  async function handleStartModel(
    modelPath: string,
    suggestedGpuLayers: number,
    overrideCtx?: number
  ): Promise<EngineStatus | null> {
    setErrorMsg(null);
    setStartingModelPath(modelPath);

    try {
      const updated = await tauriApi.startLlamaServer({
        modelPath,
        ctxSize: overrideCtx ?? ctxSize,
        gpuLayers: suggestedGpuLayers,
      });
      setEngine(updated);
      if (updated.activeCtxSize) {
        setCtxSize(updated.activeCtxSize);
      }
      if (openChatOnLoad) {
        setActiveTab("chat");
      }
      return updated;
    } catch (err) {
      setErrorMsg(String(err));
      return null;
    } finally {
      setStartingModelPath(null);
    }
  }

  async function handleChangeContext(
    newCtx: number
  ): Promise<EngineStatus | null> {
    setCtxSize(newCtx);
    if (!engine?.serverRunning || !engine.loadedModelPath) {
      return engine;
    }

    setErrorMsg(null);
    setReloadingContext(true);
    try {
      const matchedModel = modelsOverview?.installed.find(
        (m) =>
          m.path.toLowerCase() === engine.loadedModelPath?.toLowerCase()
      );
      const gpuLayers =
        matchedModel?.fit.suggestedGpuLayers ??
        engine.activeGpuLayers ??
        overview?.recommendation.defaultGpuLayers ??
        99;

      const updated = await tauriApi.startLlamaServer({
        modelPath: engine.loadedModelPath,
        ctxSize: newCtx,
        gpuLayers,
      });
      setEngine(updated);
      if (updated.activeCtxSize) {
        setCtxSize(updated.activeCtxSize);
      }
      return updated;
    } catch (err) {
      setErrorMsg(String(err));
      return null;
    } finally {
      setReloadingContext(false);
    }
  }

  async function handleStopServer() {
    setErrorMsg(null);
    try {
      const updated = await tauriApi.stopLlamaServer();
      setEngine(updated);
    } catch (err) {
      setErrorMsg(String(err));
    }
  }

  async function handleCheckAppUpdate() {
    if (updateInfo?.hasUpdate) {
      setUpdateModalOpen(true);
      return;
    }
    setCheckingUpdate(true);
    setUpdateNotice(null);
    try {
      const info = await tauriApi.checkAppUpdate();
      setUpdateInfo(info);
      if (info.hasUpdate) {
        setUpdateModalOpen(true);
      } else {
        setUpdateNotice(t("updater.upToDate"));
        setTimeout(() => setUpdateNotice(null), 3500);
      }
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setCheckingUpdate(false);
    }
  }

  async function handleInstallAppUpdate() {
    setErrorMsg(null);
    setInstallingUpdate(true);
    setUpdateProgress({
      stage: "checking",
      downloadedBytes: 0,
      totalBytes: 0,
      percent: 0,
      message: t("updater.preparing"),
    });
    try {
      await tauriApi.installAppUpdate();
    } catch (err) {
      setErrorMsg(String(err));
      setInstallingUpdate(false);
    }
  }

  // Atalho global Ctrl+J para abrir/fechar o terminal integrado
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "j") {
        e.preventDefault();
        setTerminalOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const installedModels = modelsOverview?.installed ?? [];

  useEffect(() => {
    if (
      installedModels.length > 0 &&
      (!selectedSidebarModelPath ||
        !installedModels.some((m) => m.path === selectedSidebarModelPath))
    ) {
      setSelectedSidebarModelPath(installedModels[0].path);
    }
  }, [installedModels, selectedSidebarModelPath]);

  const selectedSidebarModel = installedModels.find(
    (m) => m.path === selectedSidebarModelPath
  );
  const effectiveCtxSize = engine?.activeCtxSize ?? ctxSize;

  const navItems: {
    id: ActiveTab;
    label: string;
    icon: typeof MessageSquare;
  }[] = [
    { id: "chat", label: t("nav.chat"), icon: MessageSquare },
    { id: "models", label: t("nav.models"), icon: Boxes },
    { id: "api", label: t("nav.api"), icon: Network },
    { id: "extensions", label: t("nav.extensions"), icon: Plug },
  ];

  return (
    <div className="h-screen overflow-hidden bg-zinc-950 text-zinc-100 flex relative">
      {/* Controles nativos inline da janela (Minimizar, Maximizar, Fechar) */}
      <WindowControls />

      {/* Menu Lateral Principal */}
      <aside
        className={`shrink-0 border-r border-zinc-800/80 atelier-rail flex flex-col justify-between transition-all duration-200 ${
          navCollapsed ? "w-[68px]" : "w-60"
        }`}
      >
        {/* Topo: Marca + Recolher (arrastável para mover a janela) */}
        <div className="p-3 space-y-4">
          <div
            data-tauri-drag-region
            className={`flex items-center ${
              navCollapsed ? "justify-center" : "justify-between"
            } gap-2 px-1 pt-0.5 select-none`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src="/lokal-logo.png"
                alt="Lokal"
                title={`Lokal v${__APP_VERSION__}`}
                className="w-9 h-9 rounded-xl shadow-lg shadow-indigo-500/20 shrink-0 object-cover"
              />
              {!navCollapsed && (
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <h1 className="text-sm font-semibold tracking-tight text-white truncate">
                      Lokal
                    </h1>
                    <span
                      title={`Versão da aplicação: v${__APP_VERSION__}`}
                      className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-zinc-400 shrink-0"
                    >
                      v{__APP_VERSION__}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400 truncate">
                    {t("nav.tagline")}
                  </p>
                </div>
              )}
            </div>

            {!navCollapsed && (
              <button
                type="button"
                onClick={() => setNavCollapsed(true)}
                title="Recolher menu lateral"
                className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-zinc-900 transition cursor-pointer shrink-0"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            )}
          </div>

          {navCollapsed && (
            <button
              type="button"
              onClick={() => setNavCollapsed(false)}
              title="Expandir menu lateral"
              className="w-full flex items-center justify-center p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-zinc-900 transition cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          )}

          {/* Navegação Vertical */}
          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  title={navCollapsed ? item.label : undefined}
                  className={`w-full flex items-center ${
                    navCollapsed ? "justify-center px-2" : "px-3"
                  } py-2.5 rounded-xl text-xs font-medium transition cursor-pointer gap-2.5 ${
                    isActive
                      ? "bg-indigo-600 text-white shadow-sm shadow-indigo-500/20"
                      : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900"
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {!navCollapsed && (
                    <span className="truncate">{item.label}</span>
                  )}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setTerminalOpen((v) => !v)}
              title={t("nav.terminalTitle")}
              className={`w-full flex items-center ${
                navCollapsed ? "justify-center px-2" : "justify-between px-3"
              } py-2.5 rounded-xl text-xs font-medium transition cursor-pointer gap-2.5 ${
                terminalOpen
                  ? "bg-zinc-800 text-emerald-300 border border-emerald-500/30"
                  : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900"
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Terminal className="w-4 h-4 shrink-0" />
                {!navCollapsed && <span className="truncate">{t("nav.terminal")}</span>}
              </span>
              {!navCollapsed && (
                <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-500 font-mono">
                  Ctrl+J
                </kbd>
              )}
            </button>

            <button
              type="button"
              onClick={() => setTheme((th) => (th === "dark" ? "light" : "dark"))}
              title={
                theme === "dark"
                  ? t("nav.switchToLight")
                  : t("nav.switchToDark")
              }
              className={`w-full flex items-center ${
                navCollapsed ? "justify-center px-2" : "justify-between px-3"
              } py-2.5 rounded-xl text-xs font-medium text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 transition cursor-pointer gap-2.5`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                {theme === "dark" ? (
                  <Sun className="w-4 h-4 shrink-0" />
                ) : (
                  <Moon className="w-4 h-4 shrink-0" />
                )}
                {!navCollapsed && (
                  <span className="truncate">
                    {theme === "dark" ? t("nav.themeLight") : t("nav.themeDark")}
                  </span>
                )}
              </span>
              {!navCollapsed && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-500">
                  Atelier
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setLang(lang === "pt-BR" ? "en" : "pt-BR")}
              title={t("nav.language")}
              className={`w-full flex items-center ${
                navCollapsed ? "justify-center px-2" : "justify-between px-3"
              } py-2.5 rounded-xl text-xs font-medium text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 transition cursor-pointer gap-2.5`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Languages className="w-4 h-4 shrink-0" />
                {!navCollapsed && (
                  <span className="truncate">{t("nav.language")}</span>
                )}
              </span>
              {!navCollapsed && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400">
                  {lang === "pt-BR" ? "PT-BR" : "EN"}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={handleCheckAppUpdate}
              disabled={checkingUpdate}
              title={
                updateInfo?.hasUpdate
                  ? t("updater.availableTitle", { version: updateInfo.latestVersion })
                  : t("updater.checkTitle")
              }
              className={`w-full flex items-center ${
                navCollapsed ? "justify-center px-2" : "justify-between px-3"
              } py-2.5 rounded-xl text-xs font-medium transition cursor-pointer gap-2.5 ${
                updateInfo?.hasUpdate
                  ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/35 hover:bg-emerald-500/25"
                  : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900"
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                {checkingUpdate ? (
                  <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                ) : (
                  <ArrowUpCircle className="w-4 h-4 shrink-0" />
                )}
                {!navCollapsed && (
                  <span className="truncate">
                    {updateInfo?.hasUpdate
                      ? t("updater.availableShort", { version: updateInfo.latestVersion })
                      : updateNotice ?? t("updater.check")}
                  </span>
                )}
              </span>
              {!navCollapsed && updateInfo?.hasUpdate && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200 font-medium">
                  {t("updater.newBadge")}
                </span>
              )}
            </button>
          </nav>
        </div>

        {/* Rodapé: Controle do Modelo (Ligar/Desligar + Contexto) + Status + Atualizar */}
        <div className="p-3 border-t border-zinc-800/80 space-y-2.5">
          {navCollapsed ? (
            <>
              {engine && (
                <div
                  title={
                    engine.serverRunning
                      ? `${t("sidebar.modelActive")}: ${engine.loadedModelName ?? t("sidebar.modelActive")} (${effectiveCtxSize / 1024}K)`
                      : engine.installed
                        ? t("sidebar.engineReady")
                        : t("sidebar.initialSetup")
                  }
                  className="flex items-center justify-center py-1.5"
                >
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      engine.serverRunning
                        ? "bg-emerald-400 animate-pulse"
                        : engine.installed
                          ? "bg-indigo-400"
                          : "bg-zinc-500"
                    }`}
                  />
                </div>
              )}
              <button
                type="button"
                onClick={refreshAll}
                disabled={loadingInit}
                title={t("sidebar.refreshStatus")}
                className="w-full flex items-center justify-center p-2 rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 transition cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loadingInit ? "animate-spin" : ""}`}
                />
              </button>
            </>
          ) : (
            <>
              {/* Linha de status + botão compacto de atualizar */}
              <div className="flex items-center gap-1.5">
                {engine && (
                  <div
                    className={`flex-1 min-w-0 rounded-xl border px-2.5 py-1.5 text-[11px] flex items-center gap-2 ${
                      engine.serverRunning
                        ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                        : engine.installed
                          ? "bg-indigo-500/10 text-indigo-300 border-indigo-500/25"
                          : "bg-zinc-900 text-zinc-300 border-zinc-800"
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        engine.serverRunning
                          ? "bg-emerald-400 animate-pulse"
                          : engine.installed
                            ? "bg-indigo-400"
                            : "bg-zinc-500"
                      }`}
                    />
                    <span className="font-medium truncate">
                      {engine.serverRunning
                        ? engine.loadedModelName ?? t("sidebar.modelActive")
                        : engine.installed
                          ? t("sidebar.engineReady")
                          : t("sidebar.initialSetup")}
                    </span>
                    {engine.serverRunning && engine.visionSupported && (
                      <span
                        title="Visão multimodal ativa"
                        className="shrink-0 ml-auto text-fuchsia-300"
                      >
                        <Eye className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={refreshAll}
                  disabled={loadingInit}
                  title={t("sidebar.refreshStatus")}
                  className="p-2 rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 transition cursor-pointer shrink-0"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      loadingInit ? "animate-spin" : ""
                    }`}
                  />
                </button>
              </div>

              {/* Seletor de modelo + Ligar/Desligar + Contexto */}
              {installedModels.length > 0 ? (
                <div className="space-y-2">
                  {!engine?.serverRunning && (
                    <select
                      value={selectedSidebarModelPath}
                      onChange={(e) =>
                        setSelectedSidebarModelPath(e.target.value)
                      }
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                    >
                      {installedModels.map((m) => (
                        <option key={m.path} value={m.path}>
                          {m.name} ({m.sizeGb.toFixed(1)} GB)
                        </option>
                      ))}
                    </select>
                  )}

                  <div className="flex items-center gap-1.5">
                    {engine?.serverRunning ? (
                      <button
                        type="button"
                        onClick={handleStopServer}
                        disabled={reloadingContext}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium border border-rose-500/35 bg-rose-500/15 hover:bg-rose-500/25 disabled:opacity-50 text-rose-200 transition cursor-pointer"
                      >
                        <Square className="w-3 h-3" />
                        {t("sidebar.stop")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={
                          !engine?.installed ||
                          Boolean(startingModelPath) ||
                          !selectedSidebarModel
                        }
                        onClick={() => {
                          if (selectedSidebarModel) {
                            handleStartModel(
                              selectedSidebarModel.path,
                              selectedSidebarModel.fit.suggestedGpuLayers
                            );
                          }
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition cursor-pointer"
                      >
                        {startingModelPath ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Play className="w-3.5 h-3.5" />
                        )}
                        {startingModelPath ? t("sidebar.starting") : t("sidebar.start")}
                      </button>
                    )}

                    <div
                      title="Memória da conversa (aumente para PDFs e textos longos)"
                      className="flex items-center gap-1 bg-zinc-900 px-2 py-1.5 rounded-xl border border-zinc-800 text-[11px] shrink-0"
                    >
                      <span className="text-zinc-400">Ctx:</span>
                      {reloadingContext ? (
                        <Loader2 className="w-3 h-3 animate-spin text-indigo-300" />
                      ) : (
                        <select
                          value={effectiveCtxSize}
                          disabled={Boolean(startingModelPath)}
                          onChange={(e) =>
                            handleChangeContext(Number(e.target.value))
                          }
                          className="bg-transparent text-zinc-100 font-medium focus:outline-none cursor-pointer disabled:opacity-50"
                        >
                          {CONTEXT_STEPS.map((step) => (
                            <option
                              key={step}
                              value={step}
                              className="bg-zinc-900 text-zinc-100"
                            >
                              {step / 1024}K
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setActiveTab("models")}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 text-xs font-medium text-indigo-300 transition cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Baixar 1º modelo
                </button>
              )}
            </>
          )}
        </div>
      </aside>

      {/* Área Principal */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        {/* Alerta global */}
        {errorMsg && (
          <div className="shrink-0 bg-rose-500/10 border-b border-rose-500/30 px-6 py-2.5">
            <div className="max-w-5xl mx-auto flex items-center justify-between gap-3 text-xs text-rose-200">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{errorMsg}</span>
              </div>
              <button
                onClick={() => setErrorMsg(null)}
                className="text-rose-300 hover:text-white font-medium cursor-pointer"
              >
                Fechar
              </button>
            </div>
          </div>
        )}

        {/* Chat mantido montado para preservar rascunho, anexos, editor e streaming ao trocar de aba */}
        <div
          className={
            activeTab === "chat"
              ? "flex-1 flex min-h-0 overflow-hidden"
              : "hidden"
          }
        >
          <ChatView
            engine={engine}
            installedModels={installedModels}
            skills={extensionsOverview?.skills ?? []}
            plugins={extensionsOverview?.plugins ?? []}
            ctxSize={ctxSize}
            reloadingContext={reloadingContext}
            onChangeContext={handleChangeContext}
            onGoToExtensions={() => setActiveTab("extensions")}
            onRefreshExtensions={refreshExtensions}
            onError={(msg) => setErrorMsg(msg)}
          />
        </div>

        {activeTab !== "chat" && (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {/* Cabeçalho superior alinhado à linha dos controles de janela */}
          <div
            data-tauri-drag-region
            className="h-12 shrink-0 border-b border-zinc-800/80 px-6 pr-[144px] flex items-center justify-between bg-zinc-950 select-none"
          >
            <span
              data-tauri-drag-region
              className="text-xs font-semibold text-zinc-200"
            >
              {activeTab === "models"
                ? t("headers.models")
                : activeTab === "api"
                  ? t("headers.api")
                  : t("headers.extensions")}
            </span>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto">
          <main className="max-w-5xl w-full mx-auto px-6 py-7 space-y-6">
          {activeTab === "models" ? (
            <div className="space-y-6">
              {/* Faixa compacta de Motor & Sistema (ou completa se motor ainda não instalado) */}
              <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 overflow-hidden">
                <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                        engine?.installed
                          ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-400"
                          : "bg-indigo-500/10 border-indigo-500/25 text-indigo-400"
                      }`}
                    >
                      <Zap className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-sm font-semibold text-white">
                          {engine?.installed
                            ? t("modelsShell.engineReadyTitle", {
                                version: engine.version ?? "",
                                backend: (engine.backend ?? "auto").toUpperCase(),
                              })
                            : t("modelsShell.engineSetupTitle")}
                        </h2>
                        {overview && (
                          <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-500/25">
                            {overview.recommendation.recommendedTier}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-400 mt-0.5 truncate">
                        {overview
                          ? `${overview.hardware.primaryGpu?.name ?? "CPU"}${
                              overview.hardware.primaryGpu &&
                              overview.hardware.primaryGpu.vramGb > 0
                                ? ` (${overview.hardware.primaryGpu.vramGb.toFixed(1)} GB VRAM)`
                                : ""
                            } · ${overview.hardware.cpuName} · ${overview.hardware.totalRamGb.toFixed(0)} GB RAM`
                          : t("modelsShell.analyzing")}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowSystemDetails((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 text-zinc-300 transition cursor-pointer"
                    >
                      <span>{t("modelsShell.systemDetails")}</span>
                      {showSystemDetails || !engine?.installed ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleInstallEngine}
                      disabled={installingEngine}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl font-medium text-xs bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white transition cursor-pointer"
                    >
                      {installingEngine ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : engine?.installed ? (
                        <RefreshCw className="w-3.5 h-3.5" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      {installingEngine
                        ? t("modelsShell.installing")
                        : engine?.installed
                          ? t("modelsShell.updateEngine")
                          : t("modelsShell.installEngine")}
                    </button>
                  </div>
                </div>

                {engineProgress &&
                  (installingEngine || engineProgress.stage === "done") && (
                    <div className="px-5 pb-4">
                      <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5 space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-zinc-200 font-medium">
                            {engineProgress.message}
                          </span>
                          {engineProgress.totalBytes > 0 && (
                            <span className="text-zinc-400">
                              {formatBytes(engineProgress.downloadedBytes)} /{" "}
                              {formatBytes(engineProgress.totalBytes)} (
                              {Math.round(engineProgress.percent)}%)
                            </span>
                          )}
                        </div>
                        <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
                          <div
                            className={`h-full transition-all duration-200 ${
                              engineProgress.stage === "done"
                                ? "bg-emerald-500"
                                : "bg-indigo-500"
                            }`}
                            style={{
                              width: `${Math.max(4, Math.round(engineProgress.percent))}%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  )}

                {/* Detalhes expansíveis de Hardware & Aceleração */}
                {(showSystemDetails || !engine?.installed) && overview && (
                  <div className="border-t border-zinc-800/80 bg-zinc-950/40 px-5 py-4 space-y-4">
                    <p className="text-xs text-zinc-300 leading-relaxed">
                      {overview.recommendation.summary}
                    </p>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5">
                        <div className="flex items-center gap-2 text-xs text-zinc-400 mb-1">
                          <Zap className="w-3.5 h-3.5 text-emerald-400" />
                          Placa de Vídeo (GPU)
                        </div>
                        <p className="text-xs font-medium text-white truncate">
                          {overview.hardware.primaryGpu?.name ??
                            "Integrada / CPU"}
                        </p>
                        <p className="text-[11px] text-zinc-400 mt-0.5">
                          {overview.hardware.primaryGpu &&
                          overview.hardware.primaryGpu.vramGb > 0
                            ? `${overview.hardware.primaryGpu.vramGb.toFixed(1)} GB de VRAM dedicada`
                            : "Sem memória de vídeo dedicada"}
                        </p>
                      </div>

                      <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5">
                        <div className="flex items-center gap-2 text-xs text-zinc-400 mb-1">
                          <Cpu className="w-3.5 h-3.5 text-indigo-400" />
                          Processador
                        </div>
                        <p className="text-xs font-medium text-white truncate">
                          {overview.hardware.cpuName}
                        </p>
                        <p className="text-[11px] text-zinc-400 mt-0.5">
                          {overview.hardware.physicalCores} núcleos físicos ·{" "}
                          {overview.hardware.logicalCores} threads
                        </p>
                      </div>

                      <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5">
                        <div className="flex items-center gap-2 text-xs text-zinc-400 mb-1">
                          <HardDrive className="w-3.5 h-3.5 text-sky-400" />
                          Memória RAM
                        </div>
                        <p className="text-xs font-medium text-white">
                          {overview.hardware.totalRamGb.toFixed(1)} GB no total
                        </p>
                        <p className="text-[11px] text-zinc-400 mt-0.5">
                          {overview.hardware.availableRamGb.toFixed(1)} GB
                          livres agora
                        </p>
                      </div>
                    </div>

                    {engine?.installed && devices.length > 0 && (
                      <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3.5 py-2.5">
                        <div className="flex items-center gap-2 text-xs font-medium text-emerald-300 mb-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Aceleração reconhecida pelo motor:
                        </div>
                        <ul className="space-y-0.5 text-[11px] text-zinc-300 font-mono">
                          {devices.map((dev, idx) => (
                            <li key={idx}>{dev}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </section>

              <ModelsView
                engine={engine}
                modelsOverview={modelsOverview}
                progressMap={modelProgressMap}
                ctxSize={ctxSize}
                onCtxSizeChange={setCtxSize}
                startingModelPath={startingModelPath}
                onStartModel={async (path, layers) => {
                  await handleStartModel(path, layers);
                }}
                onStopServer={handleStopServer}
                onModelsUpdated={setModelsOverview}
                onRefreshModels={refreshModels}
                onError={(msg) => setErrorMsg(msg)}
              />

              {/* Logs recolhíveis (modo avançado) */}
              <section className="rounded-2xl border border-zinc-800/80 bg-zinc-900/40 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowLogs((v) => !v)}
                  className="w-full px-5 py-3.5 flex items-center justify-between text-xs font-medium text-zinc-400 hover:text-zinc-200 transition cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Terminal className="w-4 h-4" />
                    Detalhes técnicos e logs do motor ({logs.length})
                  </span>
                  {showLogs ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>

                {showLogs && (
                  <div className="border-t border-zinc-800 bg-zinc-950 px-5 py-3 max-h-60 overflow-y-auto font-mono text-[11px] text-zinc-400 space-y-1">
                    {logs.length === 0 ? (
                      <p className="text-zinc-500">
                        Nenhum evento registrado ainda.
                      </p>
                    ) : (
                      logs.map((line, i) => (
                        <div key={i} className="break-all">
                          {line}
                        </div>
                      ))
                    )}
                  </div>
                )}
              </section>
            </div>
          ) : activeTab === "api" ? (
            <ApiView
              engine={engine}
              restarting={reloadingContext}
              openChatOnLoad={openChatOnLoad}
              onOpenChatOnLoadChange={setOpenChatOnLoad}
              onRestartServer={async () => {
                await handleChangeContext(effectiveCtxSize);
              }}
              onGoToModels={() => setActiveTab("models")}
              onError={(msg) => setErrorMsg(msg)}
            />
          ) : (
            <ExtensionsView
              extensions={extensionsOverview}
              onUpdated={setExtensionsOverview}
              onError={(msg) => setErrorMsg(msg)}
            />
          )}
          </main>
          </div>
        </div>
      )}

        {/* Terminal Integrado inferior (Ctrl+J) */}
        <IntegratedTerminal
          visible={terminalOpen}
          onClose={() => setTerminalOpen(false)}
        />
      </div>

      {updateModalOpen && updateInfo && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-zinc-900 p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
                  <ArrowUpCircle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    {t("updater.modalTitle", { version: updateInfo.latestVersion })}
                  </h3>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    {t("updater.currentVersion", { version: updateInfo.currentVersion })}
                    {updateInfo.installerSize
                      ? ` · ${t("updater.installerSize", { size: formatBytes(updateInfo.installerSize) })}`
                      : ""}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={installingUpdate}
                onClick={() => setUpdateModalOpen(false)}
                className="text-xs text-zinc-400 hover:text-white disabled:opacity-40 cursor-pointer"
              >
                {t("updater.close")}
              </button>
            </div>

            {updateInfo.releaseNotes && (
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 max-h-48 overflow-y-auto text-xs text-zinc-300 whitespace-pre-wrap leading-relaxed">
                {updateInfo.releaseNotes}
              </div>
            )}

            {installingUpdate && updateProgress && (
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-zinc-200 font-medium">
                    {updateProgress.message}
                  </span>
                  {updateProgress.totalBytes > 0 && (
                    <span className="text-zinc-400">
                      {formatBytes(updateProgress.downloadedBytes)} /{" "}
                      {formatBytes(updateProgress.totalBytes)} (
                      {Math.round(updateProgress.percent)}%)
                    </span>
                  )}
                </div>
                <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 transition-all duration-200"
                    style={{
                      width: `${Math.max(4, Math.round(updateProgress.percent))}%`,
                    }}
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  void openUrl(updateInfo.releaseUrl).catch(() => {
                    window.open(updateInfo.releaseUrl, "_blank");
                  });
                }}
                className="text-xs text-zinc-400 hover:text-zinc-200 underline underline-offset-2 cursor-pointer"
              >
                {t("updater.viewOnGithub")}
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={installingUpdate}
                  onClick={() => setUpdateModalOpen(false)}
                  className="px-3.5 py-2 rounded-xl text-xs font-medium border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-zinc-200 transition cursor-pointer"
                >
                  {t("updater.later")}
                </button>
                <button
                  type="button"
                  disabled={installingUpdate || !updateInfo.installerUrl}
                  onClick={handleInstallAppUpdate}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition cursor-pointer"
                >
                  {installingUpdate ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  {installingUpdate ? t("updater.downloading") : t("updater.downloadAndInstall")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
