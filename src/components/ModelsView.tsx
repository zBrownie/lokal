import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  FolderOpen,
  HardDrive,
  Loader2,
  Pause,
  Play,
  Search,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import {
  tauriApi,
  type CatalogModelItem,
  type EngineStatus,
  type HfGgufFile,
  type HfRepoSummary,
  type InstalledModelItem,
  type ModelDownloadProgress,
  type ModelsOverview,
} from "../lib/tauri";
import {
  fitBadgeStyle,
  formatBytes,
  formatEta,
  formatSpeed,
} from "../lib/format";
import { useI18n } from "../lib/i18n";

interface ModelsViewProps {
  engine: EngineStatus | null;
  modelsOverview: ModelsOverview | null;
  progressMap: Record<string, ModelDownloadProgress>;
  ctxSize: number;
  onCtxSizeChange: (ctx: number) => void;
  startingModelPath: string | null;
  onStartModel: (modelPath: string, suggestedGpuLayers: number) => Promise<void>;
  onStopServer: () => Promise<void>;
  onModelsUpdated: (overview: ModelsOverview) => void;
  onRefreshModels: () => Promise<void>;
  onError: (msg: string) => void;
}

const CATEGORY_FILTERS = [
  { id: "recommended", labelKey: "models.catRecommended" as const },
  { id: "all", labelKey: "models.catAll" as const },
  { id: "visao", labelKey: "models.catVision" as const },
  { id: "diario", labelKey: "models.catDaily" as const },
  { id: "equilibrado", labelKey: "models.catBalanced" as const },
  { id: "avancado", labelKey: "models.catAdvanced" as const },
  { id: "codigo", labelKey: "models.catCode" as const },
];

const CONTEXT_OPTIONS = [
  { labelKey: "models.ctx4k" as const, value: 4096 },
  { labelKey: "models.ctx8k" as const, value: 8192 },
  { labelKey: "models.ctx16k" as const, value: 16384 },
  { labelKey: "models.ctx32k" as const, value: 32768 },
  { labelKey: "models.ctx64k" as const, value: 65536 },
];

export function ModelsView({
  engine,
  modelsOverview,
  progressMap,
  ctxSize,
  onCtxSizeChange,
  startingModelPath,
  onStartModel,
  onStopServer,
  onModelsUpdated,
  onRefreshModels,
  onError,
}: ModelsViewProps) {
  const { t, locale } = useI18n();
  const [filter, setFilter] = useState<string>("recommended");
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(
    null
  );
  const [deletingPath, setDeletingPath] = useState<string | null>(null);

  // Busca avançada no Hugging Face (recolhida por padrão)
  const [showAdvancedHf, setShowAdvancedHf] = useState(false);
  const [hfQuery, setHfQuery] = useState("");
  const [hfSearching, setHfSearching] = useState(false);
  const [hfRepos, setHfRepos] = useState<HfRepoSummary[]>([]);
  const [selectedRepoId, setSelectedRepoId] = useState<string | null>(null);
  const [hfFiles, setHfFiles] = useState<HfGgufFile[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);

  async function handleStartCatalogDownload(item: CatalogModelItem) {
    try {
      const mainSize = item.mmprojSizeBytes
        ? Math.max(0, item.sizeBytes - item.mmprojSizeBytes)
        : item.sizeBytes;
      await tauriApi.downloadModel({
        modelId: item.id,
        displayName: item.name,
        fileName: item.fileName,
        downloadUrl: item.downloadUrl,
        expectedSizeBytes: mainSize,
        mmprojFileName: item.mmprojFileName,
        mmprojDownloadUrl: item.mmprojDownloadUrl,
        mmprojExpectedSizeBytes: item.mmprojSizeBytes,
        source: "catalog",
      });
      await onRefreshModels();
    } catch (err) {
      onError(String(err));
    }
  }

  async function handlePauseDownload(modelId: string) {
    try {
      await tauriApi.pauseModelDownload(modelId);
    } catch (err) {
      onError(String(err));
    }
  }

  async function handleCancelDownload(modelId: string, fileName: string) {
    try {
      await tauriApi.cancelModelDownload(modelId, fileName);
      await onRefreshModels();
    } catch (err) {
      onError(String(err));
    }
  }

  async function handleImportLocal() {
    try {
      const picked = await open({
        multiple: false,
        title: t("models.importTitle"),
        filters: [{ name: t("models.importFilterName"), extensions: ["gguf"] }],
      });
      if (!picked || Array.isArray(picked)) return;
      const updated = await tauriApi.importLocalModel(picked);
      onModelsUpdated(updated);
    } catch (err) {
      onError(String(err));
    }
  }

  async function handleConfirmDelete(model: InstalledModelItem) {
    setDeletingPath(model.path);
    try {
      const updated = await tauriApi.deleteInstalledModel(model.path);
      onModelsUpdated(updated);
      setConfirmDeletePath(null);
    } catch (err) {
      onError(String(err));
    } finally {
      setDeletingPath(null);
    }
  }

  async function handleSearchHf() {
    if (!hfQuery.trim()) return;
    setHfSearching(true);
    setSelectedRepoId(null);
    setHfFiles([]);
    try {
      const results = await tauriApi.searchHuggingfaceModels(hfQuery);
      setHfRepos(results);
    } catch (err) {
      onError(String(err));
    } finally {
      setHfSearching(false);
    }
  }

  async function handleInspectRepo(repoId: string) {
    setSelectedRepoId(repoId);
    setLoadingFiles(true);
    setHfFiles([]);
    try {
      const files = await tauriApi.listHfRepoFiles(repoId);
      setHfFiles(files);
    } catch (err) {
      onError(String(err));
    } finally {
      setLoadingFiles(false);
    }
  }

  async function handleDownloadHfFile(file: HfGgufFile) {
    const modelId = `hf-${file.repoId}-${file.fileName}`.toLowerCase();
    const cleanName = file.fileName
      .replace(/\.gguf$/i, "")
      .replace(/[-_]/g, " ");
    try {
      await tauriApi.downloadModel({
        modelId,
        displayName: cleanName,
        fileName: file.fileName,
        downloadUrl: file.downloadUrl,
        expectedSizeBytes: file.sizeBytes > 0 ? file.sizeBytes : undefined,
        source: "huggingface",
      });
      await onRefreshModels();
    } catch (err) {
      onError(String(err));
    }
  }

  if (!modelsOverview) {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-zinc-400 gap-2">
        <Loader2 className="w-4 h-4 animate-spin" />
        {t("models.loadingLibrary")}
      </div>
    );
  }

  const filteredCatalog = modelsOverview.catalog.filter((item) => {
    if (filter === "all") return true;
    if (filter === "recommended") return item.recommended;
    if (filter === "visao") return item.supportsVision;
    return item.category === filter;
  });

  const isEngineReady = Boolean(engine?.installed);

  return (
    <div className="space-y-6">
      {/* Barra de Armazenamento e Ação de Importar */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center text-sky-400">
            <HardDrive className="w-5 h-5" />
          </div>
          <div>
            <p className="text-sm font-medium text-white">
              {t("models.freeOnDisk", {
                gb: modelsOverview.storage.availableGb.toFixed(1),
              })}
            </p>
            <p className="text-xs text-zinc-400">
              {t(
                modelsOverview.installed.length === 1
                  ? "models.installedCountOne"
                  : "models.installedCountMany",
                {
                  count: modelsOverview.installed.length,
                  used: modelsOverview.storage.usedByModelsGb.toFixed(2),
                }
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <span>{t("models.contextLabel")}</span>
            <select
              value={ctxSize}
              onChange={(e) => onCtxSizeChange(Number(e.target.value))}
              className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
            >
              {CONTEXT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {t(opt.labelKey)}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={handleImportLocal}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-100 transition cursor-pointer"
          >
            <FolderOpen className="w-4 h-4" />
            {t("models.importFromPc")}
          </button>
        </div>
      </section>

      {/* Meus Assistentes (Instalados) */}
      {modelsOverview.installed.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">
              {t("models.myAssistants")}
            </h2>
            {!isEngineReady && (
              <span className="text-xs text-amber-300">
                {t("models.installEngineHint")}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {modelsOverview.installed.map((model) => {
              const isLoaded =
                engine?.serverRunning &&
                engine.loadedModelPath?.toLowerCase() ===
                  model.path.toLowerCase();
              const isStarting = startingModelPath === model.path;

              return (
                <div
                  key={model.path}
                  className={`rounded-2xl border p-4 space-y-3 transition ${
                    isLoaded
                      ? "border-emerald-500/40 bg-emerald-500/5"
                      : "border-zinc-800 bg-zinc-900/60"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-semibold text-white truncate">
                          {model.name}
                        </h3>
                        {model.supportsVision && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-fuchsia-500/15 text-fuchsia-300 border border-fuchsia-500/30">
                            <Eye className="w-3 h-3" />
                            {t("models.visionBadge")}
                          </span>
                        )}
                        {isLoaded && (
                          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                            {t("models.activeBadge")}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-400 mt-0.5 truncate">
                        {model.sizeGb.toFixed(2)} GB ·{" "}
                        {model.managed
                          ? t("models.downloadedInApp")
                          : t("models.importedFromPc")}
                      </p>
                    </div>

                    <span
                      className={`text-[11px] font-medium px-2.5 py-1 rounded-full border shrink-0 ${fitBadgeStyle(model.fit.status)}`}
                    >
                      {model.fit.label}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    {isLoaded ? (
                      <button
                        onClick={onStopServer}
                        className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium bg-rose-600 hover:bg-rose-500 text-white transition cursor-pointer"
                      >
                        <Square className="w-3.5 h-3.5" />
                        {t("models.stop")}
                      </button>
                    ) : (
                      <button
                        onClick={() =>
                          onStartModel(
                            model.path,
                            model.fit.suggestedGpuLayers
                          )
                        }
                        disabled={!isEngineReady || Boolean(startingModelPath)}
                        className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition cursor-pointer"
                      >
                        {isStarting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Play className="w-3.5 h-3.5" />
                        )}
                        {isStarting ? t("models.loadingModel") : t("models.startAssistant")}
                      </button>
                    )}

                    {confirmDeletePath === model.path ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => handleConfirmDelete(model)}
                          disabled={deletingPath === model.path}
                          className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
                        >
                          {deletingPath === model.path
                            ? t("models.removing")
                            : model.managed
                              ? t("models.deleteFile")
                              : t("models.removeFromList")}
                        </button>
                        <button
                          onClick={() => setConfirmDeletePath(null)}
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => setConfirmDeletePath(model.path)}
                        title={
                          model.managed
                            ? t("models.deleteTitle")
                            : t("models.removeTitle")
                        }
                        className="p-2 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-zinc-800 transition cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Catálogo Curado */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-400" />
              {t("models.catalogTitle")}
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              {t("models.catalogSubtitle")}
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {CATEGORY_FILTERS.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setFilter(cat.id)}
                className={`px-3 py-1.5 rounded-full text-xs font-medium border transition cursor-pointer ${
                  filter === cat.id
                    ? "bg-indigo-600 text-white border-indigo-500"
                    : "bg-zinc-900 text-zinc-300 border-zinc-800 hover:border-zinc-700"
                }`}
              >
                {t(cat.labelKey)}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredCatalog.map((item) => {
            const live = progressMap[item.id];
            const isDownloading =
              live?.stage === "starting" ||
              live?.stage === "downloading" ||
              (item.downloading && !live);
            const isPaused =
              !item.installed &&
              !isDownloading &&
              (live?.stage === "paused" || item.partialBytes > 0);
            const downloadedBytes =
              live && live.downloadedBytes > 0
                ? live.downloadedBytes
                : item.partialBytes;
            const totalBytes =
              live && live.totalBytes > 0 ? live.totalBytes : item.sizeBytes;
            const percent =
              live && live.stage !== "cancelled" && live.stage !== "error"
                ? live.percent
                : totalBytes > 0
                  ? (downloadedBytes / totalBytes) * 100
                  : 0;

            const isLoaded =
              engine?.serverRunning &&
              item.localPath &&
              engine.loadedModelPath?.toLowerCase() ===
                item.localPath.toLowerCase();

            return (
              <div
                key={item.id}
                className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-semibold text-white">
                          {item.name}
                        </h3>
                        {item.supportsVision && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full bg-fuchsia-500/15 text-fuchsia-300 border border-fuchsia-500/30">
                            <Eye className="w-3 h-3" />
                            {t("models.visionBadge")}
                          </span>
                        )}
                        {item.recommended && (
                          <span className="text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                            {t("models.recommendedBadge")}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        {item.subtitle} · {item.sizeGb.toFixed(1)} GB
                      </p>
                    </div>

                    <span
                      className={`text-[11px] font-medium px-2.5 py-1 rounded-full border shrink-0 ${fitBadgeStyle(item.fit.status)}`}
                    >
                      {item.fit.label}
                    </span>
                  </div>

                  <p className="text-xs text-zinc-300 leading-relaxed">
                    {item.description}
                  </p>
                </div>

                {/* Progresso de download ativo ou pausado */}
                {(isDownloading || isPaused) && (
                  <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 space-y-2">
                    <div className="flex items-center justify-between text-[11px] gap-2">
                      <span className="text-zinc-200 font-medium">
                        {isPaused ? t("models.paused") : t("models.downloading")} ·{" "}
                        {Math.round(percent)}%
                      </span>
                      <span className="text-zinc-400">
                        {formatBytes(downloadedBytes)} /{" "}
                        {formatBytes(totalBytes)}
                      </span>
                    </div>

                    <div className="w-full h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-200 ${
                          isPaused ? "bg-amber-400" : "bg-indigo-500"
                        }`}
                        style={{
                          width: `${Math.max(2, Math.min(100, Math.round(percent)))}%`,
                        }}
                      />
                    </div>

                    {isDownloading && live && (
                      <div className="flex items-center justify-between text-[11px] text-zinc-400">
                        <span>{formatSpeed(live.speedBytesPerSec)}</span>
                        <span>{formatEta(live.etaSeconds)}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* Botões de ação */}
                <div className="flex items-center justify-between gap-2 pt-1">
                  {item.installed && item.localPath ? (
                    <div className="flex items-center gap-2 w-full justify-between">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300">
                        <CheckCircle2 className="w-4 h-4" />
                        {t("models.installedBadge")}
                      </span>

                      {isLoaded ? (
                        <button
                          onClick={onStopServer}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-rose-600 hover:bg-rose-500 text-white transition cursor-pointer"
                        >
                          <Square className="w-3.5 h-3.5" />
                          {t("models.stop")}
                        </button>
                      ) : (
                        <button
                          onClick={() =>
                            onStartModel(
                              item.localPath!,
                              item.fit.suggestedGpuLayers
                            )
                          }
                          disabled={
                            !isEngineReady || Boolean(startingModelPath)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition cursor-pointer"
                        >
                          {startingModelPath === item.localPath ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Play className="w-3.5 h-3.5" />
                          )}
                          {startingModelPath === item.localPath
                            ? t("models.loadingModel")
                            : t("models.startAssistant")}
                        </button>
                      )}
                    </div>
                  ) : isDownloading ? (
                    <div className="flex items-center gap-2 w-full">
                      <button
                        onClick={() => handlePauseDownload(item.id)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-100 transition cursor-pointer"
                      >
                        <Pause className="w-3.5 h-3.5" />
                        {t("models.pause")}
                      </button>
                      <button
                        onClick={() =>
                          handleCancelDownload(item.id, item.fileName)
                        }
                        className="px-3 py-2 rounded-xl text-xs font-medium border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 transition cursor-pointer"
                      >
                        {t("models.cancel")}
                      </button>
                    </div>
                  ) : isPaused ? (
                    <div className="flex items-center gap-2 w-full">
                      <button
                        onClick={() => handleStartCatalogDownload(item)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                        {item.localPath && item.supportsVision && !item.mmprojInstalled
                          ? t("models.downloadVisionModule")
                          : t("models.resumeDownload")}
                      </button>
                      {!item.localPath && (
                        <button
                          onClick={() =>
                            handleCancelDownload(item.id, item.fileName)
                          }
                          className="px-3 py-2 rounded-xl text-xs font-medium border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition cursor-pointer"
                        >
                          {t("models.discard")}
                        </button>
                      )}
                    </div>
                  ) : (
                    <button
                      onClick={() => handleStartCatalogDownload(item)}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      {t("models.downloadSize", { gb: item.sizeGb.toFixed(1) })}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Busca Avançada no Hugging Face (recolhida por padrão) */}
      <section className="rounded-2xl border border-zinc-800/80 bg-zinc-900/40 overflow-hidden">
        <button
          type="button"
          onClick={() => setShowAdvancedHf((v) => !v)}
          className="w-full px-5 py-3.5 flex items-center justify-between text-xs font-medium text-zinc-400 hover:text-zinc-200 transition cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <Search className="w-4 h-4" />
            {t("models.hfTitle")}
          </span>
          {showAdvancedHf ? (
            <ChevronUp className="w-4 h-4" />
          ) : (
            <ChevronDown className="w-4 h-4" />
          )}
        </button>

        {showAdvancedHf && (
          <div className="border-t border-zinc-800 p-5 space-y-4">
            <div className="flex gap-2">
              <input
                type="text"
                value={hfQuery}
                onChange={(e) => setHfQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSearchHf();
                }}
                placeholder={t("models.hfPlaceholder")}
                className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500"
              />
              <button
                onClick={handleSearchHf}
                disabled={hfSearching}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white transition cursor-pointer"
              >
                {hfSearching ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Search className="w-4 h-4" />
                )}
                {t("models.hfSearch")}
              </button>
            </div>

            {hfRepos.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {hfRepos.map((repo) => (
                    <button
                      key={repo.repoId}
                      onClick={() => handleInspectRepo(repo.repoId)}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl border text-xs transition cursor-pointer ${
                        selectedRepoId === repo.repoId
                          ? "border-indigo-500 bg-indigo-500/15 text-white"
                          : "border-zinc-800 bg-zinc-950/70 hover:border-zinc-700 text-zinc-200"
                      }`}
                    >
                      <div className="font-medium truncate">{repo.repoId}</div>
                      <div className="text-[11px] text-zinc-400 mt-0.5">
                        {t("models.hfStats", {
                          downloads: repo.downloads.toLocaleString(locale),
                          likes: repo.likes,
                        })}
                      </div>
                    </button>
                  ))}
                </div>

                <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 max-h-72 overflow-y-auto space-y-2">
                  {!selectedRepoId ? (
                    <p className="text-xs text-zinc-500 p-2">
                      {t("models.hfSelectRepo")}
                    </p>
                  ) : loadingFiles ? (
                    <div className="flex items-center gap-2 text-xs text-zinc-400 p-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {t("models.hfLoadingFiles")}
                    </div>
                  ) : hfFiles.length === 0 ? (
                    <p className="text-xs text-zinc-500 p-2">
                      {t("models.hfNoFiles")}
                    </p>
                  ) : (
                    hfFiles.map((file) => {
                      const dlId =
                        `hf-${file.repoId}-${file.fileName}`.toLowerCase();
                      const live = progressMap[dlId];
                      const active =
                        live?.stage === "downloading" ||
                        live?.stage === "starting";

                      return (
                        <div
                          key={file.fileName}
                          className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-2.5 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-zinc-100 truncate">
                              {file.fileName}
                            </span>
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded-full border shrink-0 ${fitBadgeStyle(file.fit.status)}`}
                            >
                              {file.sizeGb.toFixed(1)} GB
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] text-zinc-400">
                              {file.fit.label}
                            </span>
                            {active ? (
                              <span className="text-[11px] text-indigo-300 font-medium">
                                {Math.round(live.percent)}%
                              </span>
                            ) : (
                              <button
                                onClick={() => handleDownloadHfFile(file)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                                {t("models.hfDownload")}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
