import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  BookOpen,
  Code2,
  Download,
  FolderOpen,
  Globe,
  Loader2,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import {
  tauriApi,
  type ExtensionsOverview,
  type PluginItem,
  type PluginParameter,
  type RegistrySkillResult,
  type SkillItem,
} from "../lib/tauri";
import { useI18n } from "../lib/i18n";

interface ExtensionsViewProps {
  extensions: ExtensionsOverview | null;
  onUpdated: (overview: ExtensionsOverview) => void;
  onError: (msg: string) => void;
}

type SubTab = "skills" | "plugins";

function emptyPlugin(kind: "http" | "script" | "mcp_http"): PluginItem {
  return {
    id: "",
    name: "",
    description: "",
    kind,
    enabled: true,
    builtin: false,
    requiresApproval: kind === "script",
    toolName: kind === "mcp_http" ? null : "",
    parameters:
      kind === "mcp_http"
        ? []
        : [{ name: "entrada", paramType: "string", description: "", required: true }],
    httpMethod: kind === "http" ? "GET" : null,
    urlTemplate: kind === "http" ? "https://api.exemplo.com/{{entrada}}" : null,
    headers: {},
    bodyTemplate: null,
    command: kind === "script" ? "python" : null,
    argsTemplate: kind === "script" ? ["meu_script.py", "{{entrada}}"] : [],
    mcpEndpoint: kind === "mcp_http" ? "http://127.0.0.1:3001/mcp" : null,
    mcpTools: [],
  };
}

export function ExtensionsView({
  extensions,
  onUpdated,
  onError,
}: ExtensionsViewProps) {
  const { t, locale } = useI18n();
  const [subTab, setSubTab] = useState<SubTab>("skills");

  // Estado do formulário de Skill
  const [editingSkill, setEditingSkill] = useState<{
    id: string | null;
    name: string;
    trigger: string;
    description: string;
    instructions: string;
    enabled: boolean;
    alwaysActive: boolean;
  } | null>(null);
  const [savingSkill, setSavingSkill] = useState(false);

  // Estado do formulário de Plugin
  const [editingPlugin, setEditingPlugin] = useState<PluginItem | null>(null);
  const [argsText, setArgsText] = useState("");
  const [authHeader, setAuthHeader] = useState("");
  const [savingPlugin, setSavingPlugin] = useState(false);
  const [syncingMcpId, setSyncingMcpId] = useState<string | null>(null);

  // Explorador visual do skills.sh (vercel-labs/skills)
  const [registryQuery, setRegistryQuery] = useState("");
  const [searchingRegistry, setSearchingRegistry] = useState(false);
  const [registryResults, setRegistryResults] = useState<RegistrySkillResult[]>(
    []
  );
  const [installingRegistryId, setInstallingRegistryId] = useState<
    string | null
  >(null);

  if (!extensions) {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-zinc-400 gap-2">
        <Loader2 className="w-4 h-4 animate-spin" />
        {t("extensions.loading")}
      </div>
    );
  }

  // --- Handlers de Skills ---

  function openNewSkill() {
    setEditingSkill({
      id: null,
      name: "",
      trigger: "",
      description: "",
      instructions: "",
      enabled: true,
      alwaysActive: false,
    });
  }

  function openEditSkill(sk: SkillItem) {
    setEditingSkill({
      id: sk.id,
      name: sk.name,
      trigger: sk.trigger,
      description: sk.description,
      instructions: sk.instructions,
      enabled: sk.enabled,
      alwaysActive: sk.alwaysActive,
    });
  }

  async function handleSaveSkill() {
    if (!editingSkill) return;
    setSavingSkill(true);
    try {
      const updated = await tauriApi.saveSkill({
        id: editingSkill.id,
        name: editingSkill.name,
        trigger: editingSkill.trigger || editingSkill.name,
        description: editingSkill.description,
        instructions: editingSkill.instructions,
        enabled: editingSkill.enabled,
        alwaysActive: editingSkill.alwaysActive,
      });
      onUpdated(updated);
      setEditingSkill(null);
    } catch (err) {
      onError(String(err));
    } finally {
      setSavingSkill(false);
    }
  }

  async function handleToggleSkill(
    skillId: string,
    enabled: boolean,
    alwaysActive?: boolean
  ) {
    try {
      const updated = await tauriApi.toggleSkill(
        skillId,
        enabled,
        alwaysActive ?? null
      );
      onUpdated(updated);
    } catch (err) {
      onError(String(err));
    }
  }

  async function handleDeleteSkill(skillId: string) {
    try {
      const updated = await tauriApi.deleteSkill(skillId);
      onUpdated(updated);
    } catch (err) {
      onError(String(err));
    }
  }

  async function handleImportSkill() {
    try {
      const picked = await open({
        multiple: false,
        title: t("extensions.importSkillTitle"),
        filters: [{ name: t("extensions.importSkillFilter"), extensions: ["md"] }],
      });
      if (!picked || Array.isArray(picked)) return;
      const updated = await tauriApi.importSkillFile(picked);
      onUpdated(updated);
    } catch (err) {
      onError(String(err));
    }
  }

  async function handleSearchRegistry() {
    if (!registryQuery.trim()) return;
    setSearchingRegistry(true);
    try {
      const results = await tauriApi.searchSkillsRegistry(registryQuery);
      setRegistryResults(results);
    } catch (err) {
      onError(String(err));
    } finally {
      setSearchingRegistry(false);
    }
  }

  async function handleInstallFromRegistry(item: RegistrySkillResult) {
    setInstallingRegistryId(item.id);
    try {
      const updated = await tauriApi.installSkillFromRegistry(
        item.source,
        item.skillId
      );
      onUpdated(updated);
    } catch (err) {
      onError(String(err));
    } finally {
      setInstallingRegistryId(null);
    }
  }

  // --- Handlers de Plugins ---

  function openNewPlugin(kind: "http" | "script" | "mcp_http" = "http") {
    const fresh = emptyPlugin(kind);
    setEditingPlugin(fresh);
    setArgsText(fresh.argsTemplate.join(" "));
    setAuthHeader("");
  }

  function openEditPlugin(pl: PluginItem) {
    setEditingPlugin({ ...pl, parameters: pl.parameters.map((p) => ({ ...p })) });
    setArgsText(pl.argsTemplate.join(" "));
    setAuthHeader(pl.headers?.Authorization ?? "");
  }

  async function handleSavePlugin() {
    if (!editingPlugin) return;
    setSavingPlugin(true);
    try {
      const headers = { ...(editingPlugin.headers || {}) };
      if (authHeader.trim()) {
        headers.Authorization = authHeader.trim();
      } else {
        delete headers.Authorization;
      }

      const payload: PluginItem = {
        ...editingPlugin,
        headers,
        argsTemplate:
          editingPlugin.kind === "script"
            ? argsText
                .split(/\s+/)
                .map((s) => s.trim())
                .filter(Boolean)
            : [],
      };
      const updated = await tauriApi.savePlugin(payload);
      onUpdated(updated);
      setEditingPlugin(null);
    } catch (err) {
      onError(String(err));
    } finally {
      setSavingPlugin(false);
    }
  }

  async function handleTogglePlugin(pluginId: string, enabled: boolean) {
    try {
      const updated = await tauriApi.togglePlugin(pluginId, enabled);
      onUpdated(updated);
    } catch (err) {
      onError(String(err));
    }
  }

  async function handleDeletePlugin(pluginId: string) {
    try {
      const updated = await tauriApi.deletePlugin(pluginId);
      onUpdated(updated);
    } catch (err) {
      onError(String(err));
    }
  }

  async function handleImportPlugin() {
    try {
      const picked = await open({
        multiple: false,
        title: t("extensions.importPluginTitle"),
        filters: [{ name: t("extensions.importPluginFilter"), extensions: ["json"] }],
      });
      if (!picked || Array.isArray(picked)) return;
      const updated = await tauriApi.importPluginFile(picked);
      onUpdated(updated);
    } catch (err) {
      onError(String(err));
    }
  }

  async function handleSyncMcp(pluginId: string) {
    setSyncingMcpId(pluginId);
    try {
      const updated = await tauriApi.syncMcpPluginTools(pluginId);
      onUpdated(updated);
    } catch (err) {
      onError(String(err));
    } finally {
      setSyncingMcpId(null);
    }
  }

  function updatePluginParam(
    index: number,
    patch: Partial<PluginParameter>
  ) {
    if (!editingPlugin) return;
    const next = editingPlugin.parameters.map((p, i) =>
      i === index ? { ...p, ...patch } : p
    );
    setEditingPlugin({ ...editingPlugin, parameters: next });
  }

  const pluginKindBadge = (kind: string) => {
    if (kind === "mcp_http") {
      return {
        label: t("extensions.kindMcp"),
        cls: "bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30",
        icon: <Plug className="w-3 h-3" />,
      };
    }
    if (kind === "script") {
      return {
        label: t("extensions.kindScript"),
        cls: "bg-amber-500/15 text-amber-300 border-amber-500/30",
        icon: <Terminal className="w-3 h-3" />,
      };
    }
    return {
      label: t("extensions.kindHttp"),
      cls: "bg-sky-500/15 text-sky-300 border-sky-500/30",
      icon: <Globe className="w-3 h-3" />,
    };
  };

  return (
    <div className="space-y-6">
      {/* Cabeçalho e Sub-abas */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-white">
            {t("extensions.headerTitle")}
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            {t("extensions.headerDesc")}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-zinc-950 border border-zinc-800">
          <button
            type="button"
            onClick={() => setSubTab("skills")}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
              subTab === "skills"
                ? "bg-indigo-600 text-white"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            {t("extensions.tabSkills", { count: extensions.skills.length })}
          </button>
          <button
            type="button"
            onClick={() => setSubTab("plugins")}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
              subTab === "plugins"
                ? "bg-indigo-600 text-white"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Plug className="w-3.5 h-3.5" />
            {t("extensions.tabPlugins", { count: extensions.plugins.length })}
          </button>
        </div>
      </section>

      {/* ABA SKILLS */}
      {subTab === "skills" ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-zinc-400">{t("extensions.skillsHint")}</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleImportSkill}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-100 transition cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                {t("extensions.importSkill")}
              </button>
              <button
                type="button"
                onClick={openNewSkill}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {t("extensions.newSkill")}
              </button>
            </div>
          </div>

          {/* Formulário Criar/Editar Skill */}
          {editingSkill && (
            <section className="rounded-2xl border border-indigo-500/35 bg-zinc-900/90 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">
                  {editingSkill.id
                    ? t("extensions.editSkillTitle")
                    : t("extensions.newSkillTitle")}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingSkill(null)}
                  className="text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs text-zinc-400">
                    {t("extensions.skillName")}
                  </label>
                  <input
                    type="text"
                    value={editingSkill.name}
                    onChange={(e) =>
                      setEditingSkill({ ...editingSkill, name: e.target.value })
                    }
                    placeholder={t("extensions.skillNamePlaceholder")}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-zinc-400">
                    {t("extensions.skillTrigger")}
                  </label>
                  <input
                    type="text"
                    value={editingSkill.trigger}
                    onChange={(e) =>
                      setEditingSkill({
                        ...editingSkill,
                        trigger: e.target.value,
                      })
                    }
                    placeholder={t("extensions.skillTriggerPlaceholder")}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs text-zinc-400">
                  {t("extensions.skillDesc")}
                </label>
                <input
                  type="text"
                  value={editingSkill.description}
                  onChange={(e) =>
                    setEditingSkill({
                      ...editingSkill,
                      description: e.target.value,
                    })
                  }
                  placeholder={t("extensions.skillDescPlaceholder")}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs text-zinc-400">
                  {t("extensions.skillInstructions")}
                </label>
                <textarea
                  rows={5}
                  value={editingSkill.instructions}
                  onChange={(e) =>
                    setEditingSkill({
                      ...editingSkill,
                      instructions: e.target.value,
                    })
                  }
                  placeholder={t("extensions.skillInstructionsPlaceholder")}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-indigo-500 resize-y"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editingSkill.alwaysActive}
                    onChange={(e) =>
                      setEditingSkill({
                        ...editingSkill,
                        alwaysActive: e.target.checked,
                      })
                    }
                    className="rounded border-zinc-700 bg-zinc-950"
                  />
                  {t("extensions.skillAlwaysActiveCheck")}
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingSkill(null)}
                    className="px-3.5 py-2 rounded-xl text-xs font-medium border border-zinc-700 bg-zinc-800 text-zinc-200 cursor-pointer"
                  >
                    {t("extensions.cancel")}
                  </button>
                  <button
                    type="button"
                    disabled={savingSkill}
                    onClick={handleSaveSkill}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white cursor-pointer"
                  >
                    {savingSkill && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    )}
                    {t("extensions.saveSkill")}
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* Explorador do ecossistema skills.sh */}
          <section className="rounded-2xl border border-indigo-500/25 bg-indigo-500/5 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-indigo-200 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
                  {t("extensions.registryTitle")}
                </h3>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  {t("extensions.registryDesc")}
                </p>
              </div>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={registryQuery}
                onChange={(e) => setRegistryQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSearchRegistry();
                }}
                placeholder={t("extensions.registryPlaceholder")}
                className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                disabled={searchingRegistry}
                onClick={handleSearchRegistry}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white transition cursor-pointer"
              >
                {searchingRegistry ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                {t("extensions.search")}
              </button>
            </div>

            {registryResults.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                {registryResults.map((item) => {
                  const alreadyInstalled = extensions.skills.some(
                    (s) =>
                      s.id.toLowerCase() === item.skillId.toLowerCase() ||
                      s.trigger.toLowerCase() === item.skillId.toLowerCase()
                  );
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-zinc-800 bg-zinc-950/80 px-3.5 py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-zinc-100 truncate">
                          {item.name}
                        </div>
                        <div className="text-[11px] text-zinc-400 truncate">
                          {t("extensions.registryInstalls", {
                            source: item.source,
                            count: item.installs.toLocaleString(locale),
                          })}
                        </div>
                      </div>
                      {alreadyInstalled ? (
                        <span className="text-[11px] font-medium text-emerald-300 shrink-0">
                          {t("extensions.installed")}
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={installingRegistryId === item.id}
                          onClick={() => handleInstallFromRegistry(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white shrink-0 cursor-pointer"
                        >
                          {installingRegistryId === item.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Download className="w-3 h-3" />
                          )}
                          {t("extensions.install")}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Lista de Skills */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {extensions.skills.map((sk) => (
              <div
                key={sk.id}
                className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition ${
                  sk.enabled
                    ? "border-zinc-800 bg-zinc-900/60"
                    : "border-zinc-800/60 bg-zinc-950/50 opacity-65"
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-semibold text-white">
                          {sk.name}
                        </h3>
                        <code className="text-[11px] px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-300 border border-indigo-500/25">
                          /{sk.trigger}
                        </code>
                        {sk.alwaysActive && sk.enabled && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                            <Sparkles className="w-2.5 h-2.5" />
                            {t("extensions.alwaysActiveBadge")}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                        {sk.description}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-800/70">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleToggleSkill(sk.id, !sk.enabled)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition cursor-pointer ${
                        sk.enabled
                          ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                          : "border-zinc-700 bg-zinc-800 text-zinc-400"
                      }`}
                    >
                      {sk.enabled ? t("extensions.active") : t("extensions.disabled")}
                    </button>

                    <button
                      type="button"
                      disabled={!sk.enabled}
                      onClick={() =>
                        handleToggleSkill(sk.id, sk.enabled, !sk.alwaysActive)
                      }
                      title={t("extensions.pinTitle")}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition cursor-pointer disabled:opacity-40 ${
                        sk.alwaysActive
                          ? "border-indigo-500/40 bg-indigo-500/15 text-indigo-200"
                          : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {sk.alwaysActive ? t("extensions.pinned") : t("extensions.pin")}
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditSkill(sk)}
                      title={t("extensions.editSkill")}
                      className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSkill(sk.id)}
                      title={t("extensions.deleteSkill")}
                      className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-zinc-800 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        /* ABA PLUGINS */
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-zinc-400">{t("extensions.pluginsHint")}</p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleImportPlugin}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-100 transition cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                {t("extensions.importJson")}
              </button>
              <button
                type="button"
                onClick={() => openNewPlugin("http")}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {t("extensions.newPlugin")}
              </button>
            </div>
          </div>

          {/* Formulário Criar/Editar Plugin */}
          {editingPlugin && (
            <section className="rounded-2xl border border-indigo-500/35 bg-zinc-900/90 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">
                  {editingPlugin.id
                    ? t("extensions.editPluginTitle")
                    : t("extensions.newPluginTitle")}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingPlugin(null)}
                  className="text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Seletor de tipo de plugin */}
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { id: "http", label: t("extensions.kindOptHttp") },
                    { id: "mcp_http", label: t("extensions.kindOptMcp") },
                    { id: "script", label: t("extensions.kindOptScript") },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      const base = emptyPlugin(opt.id);
                      setEditingPlugin({
                        ...base,
                        id: editingPlugin.id,
                        name: editingPlugin.name,
                        description: editingPlugin.description,
                      });
                      setArgsText(base.argsTemplate.join(" "));
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition cursor-pointer ${
                      editingPlugin.kind === opt.id
                        ? "border-indigo-500 bg-indigo-500/20 text-white"
                        : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs text-zinc-400">
                    {t("extensions.pluginName")}
                  </label>
                  <input
                    type="text"
                    value={editingPlugin.name}
                    onChange={(e) =>
                      setEditingPlugin({
                        ...editingPlugin,
                        name: e.target.value,
                      })
                    }
                    placeholder={t("extensions.pluginNamePlaceholder")}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>
                {editingPlugin.kind !== "mcp_http" && (
                  <div className="space-y-1">
                    <label className="text-xs text-zinc-400">
                      {t("extensions.toolName")}
                    </label>
                    <input
                      type="text"
                      value={editingPlugin.toolName ?? ""}
                      onChange={(e) =>
                        setEditingPlugin({
                          ...editingPlugin,
                          toolName: e.target.value,
                        })
                      }
                      placeholder={t("extensions.toolNamePlaceholder")}
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 font-mono focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <label className="text-xs text-zinc-400">
                  {t("extensions.pluginDesc")}
                </label>
                <input
                  type="text"
                  value={editingPlugin.description}
                  onChange={(e) =>
                    setEditingPlugin({
                      ...editingPlugin,
                      description: e.target.value,
                    })
                  }
                  placeholder={t("extensions.pluginDescPlaceholder")}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                />
              </div>

              {/* Campos específicos por tipo */}
              {editingPlugin.kind === "http" && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs text-zinc-400">
                        {t("extensions.httpMethod")}
                      </label>
                      <select
                        value={editingPlugin.httpMethod ?? "GET"}
                        onChange={(e) =>
                          setEditingPlugin({
                            ...editingPlugin,
                            httpMethod: e.target.value,
                          })
                        }
                        className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100"
                      >
                        <option value="GET">GET</option>
                        <option value="POST">POST</option>
                        <option value="PUT">PUT</option>
                      </select>
                    </div>
                    <div className="sm:col-span-3 space-y-1">
                      <label className="text-xs text-zinc-400">
                        {t("extensions.httpUrl")}
                      </label>
                      <input
                        type="text"
                        value={editingPlugin.urlTemplate ?? ""}
                        onChange={(e) =>
                          setEditingPlugin({
                            ...editingPlugin,
                            urlTemplate: e.target.value,
                          })
                        }
                        placeholder="https://viacep.com.br/ws/{{cep}}/json/"
                        className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 font-mono focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>

                  {editingPlugin.httpMethod === "POST" && (
                    <div className="space-y-1">
                      <label className="text-xs text-zinc-400">
                        {t("extensions.httpBody")}
                      </label>
                      <textarea
                        rows={2}
                        value={editingPlugin.bodyTemplate ?? ""}
                        onChange={(e) =>
                          setEditingPlugin({
                            ...editingPlugin,
                            bodyTemplate: e.target.value || null,
                          })
                        }
                        placeholder='{"texto": "{{entrada}}"}'
                        className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 font-mono focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                  )}

                  <div className="space-y-1">
                    <label className="text-xs text-zinc-400">
                      {t("extensions.authHeader")}
                    </label>
                    <input
                      type="password"
                      value={authHeader}
                      onChange={(e) => setAuthHeader(e.target.value)}
                      placeholder={t("extensions.optionalPlaceholder")}
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>
              )}

              {editingPlugin.kind === "mcp_http" && (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <label className="text-xs text-zinc-400">
                      {t("extensions.mcpEndpoint")}
                    </label>
                    <input
                      type="text"
                      value={editingPlugin.mcpEndpoint ?? ""}
                      onChange={(e) =>
                        setEditingPlugin({
                          ...editingPlugin,
                          mcpEndpoint: e.target.value,
                        })
                      }
                      placeholder="http://127.0.0.1:3001/mcp"
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 font-mono focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs text-zinc-400">
                      {t("extensions.mcpAuthHeader")}
                    </label>
                    <input
                      type="password"
                      value={authHeader}
                      onChange={(e) => setAuthHeader(e.target.value)}
                      placeholder={t("extensions.optionalPlaceholder")}
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <p className="text-[11px] text-zinc-400">
                    {t("extensions.mcpSyncHint")}
                  </p>
                </div>
              )}

              {editingPlugin.kind === "script" && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs text-zinc-400">
                        {t("extensions.scriptCommand")}
                      </label>
                      <input
                        type="text"
                        value={editingPlugin.command ?? ""}
                        onChange={(e) =>
                          setEditingPlugin({
                            ...editingPlugin,
                            command: e.target.value,
                          })
                        }
                        placeholder="python, node, powershell..."
                        className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 font-mono"
                      />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <label className="text-xs text-zinc-400">
                        {t("extensions.scriptArgs")}
                      </label>
                      <input
                        type="text"
                        value={argsText}
                        onChange={(e) => setArgsText(e.target.value)}
                        placeholder="C:\scripts\meu_script.py {{entrada}}"
                        className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 font-mono"
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-amber-300/90">
                    {t("extensions.scriptSecurity")}
                  </p>
                </div>
              )}

              {/* Parâmetros para HTTP e Script */}
              {editingPlugin.kind !== "mcp_http" && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-zinc-300">
                      {t("extensions.paramsTitle")}
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setEditingPlugin({
                          ...editingPlugin,
                          parameters: [
                            ...editingPlugin.parameters,
                            {
                              name: "",
                              paramType: "string",
                              description: "",
                              required: true,
                            },
                          ],
                        })
                      }
                      className="text-xs text-indigo-400 hover:text-indigo-300 cursor-pointer"
                    >
                      {t("extensions.addParam")}
                    </button>
                  </div>

                  {editingPlugin.parameters.map((p, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
                    >
                      <input
                        type="text"
                        value={p.name}
                        onChange={(e) =>
                          updatePluginParam(idx, { name: e.target.value })
                        }
                        placeholder={t("extensions.paramNamePlaceholder")}
                        className="sm:col-span-3 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 font-mono"
                      />
                      <select
                        value={p.paramType}
                        onChange={(e) =>
                          updatePluginParam(idx, { paramType: e.target.value })
                        }
                        className="sm:col-span-2 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
                      >
                        <option value="string">{t("extensions.paramTypeString")}</option>
                        <option value="number">{t("extensions.paramTypeNumber")}</option>
                        <option value="boolean">{t("extensions.paramTypeBoolean")}</option>
                      </select>
                      <input
                        type="text"
                        value={p.description}
                        onChange={(e) =>
                          updatePluginParam(idx, {
                            description: e.target.value,
                          })
                        }
                        placeholder={t("extensions.paramDescPlaceholder")}
                        className="sm:col-span-6 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setEditingPlugin({
                            ...editingPlugin,
                            parameters: editingPlugin.parameters.filter(
                              (_, i) => i !== idx
                            ),
                          })
                        }
                        className="sm:col-span-1 p-1.5 text-zinc-500 hover:text-rose-400 cursor-pointer justify-self-end"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={
                      editingPlugin.kind === "script" ||
                      editingPlugin.requiresApproval
                    }
                    disabled={editingPlugin.kind === "script"}
                    onChange={(e) =>
                      setEditingPlugin({
                        ...editingPlugin,
                        requiresApproval: e.target.checked,
                      })
                    }
                  />
                  {t("extensions.requireApproval")}
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingPlugin(null)}
                    className="px-3.5 py-2 rounded-xl text-xs font-medium border border-zinc-700 bg-zinc-800 text-zinc-200 cursor-pointer"
                  >
                    {t("extensions.cancel")}
                  </button>
                  <button
                    type="button"
                    disabled={savingPlugin}
                    onClick={handleSavePlugin}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white cursor-pointer"
                  >
                    {savingPlugin && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    )}
                    {t("extensions.savePlugin")}
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* Lista de Plugins */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {extensions.plugins.map((pl) => {
              const badge = pluginKindBadge(pl.kind);
              return (
                <div
                  key={pl.id}
                  className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition ${
                    pl.enabled
                      ? "border-zinc-800 bg-zinc-900/60"
                      : "border-zinc-800/60 bg-zinc-950/50 opacity-75"
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm font-semibold text-white">
                            {pl.name}
                          </h3>
                          <span
                            className={`inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full border ${badge.cls}`}
                          >
                            {badge.icon}
                            {badge.label}
                          </span>
                          {(pl.requiresApproval || pl.kind === "script") && (
                            <span className="inline-flex items-center gap-1 text-[10px] text-amber-300">
                              <ShieldCheck className="w-3 h-3" />
                              {t("extensions.asksApproval")}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                          {pl.description}
                        </p>
                      </div>
                    </div>

                    {pl.kind === "mcp_http" ? (
                      <div className="text-[11px] text-zinc-400 flex items-center justify-between gap-2 bg-zinc-950/70 border border-zinc-800/80 rounded-xl px-3 py-2">
                        <span className="truncate font-mono">
                          {t("extensions.mcpToolsCount", { count: pl.mcpTools.length })}
                        </span>
                        <button
                          type="button"
                          disabled={syncingMcpId === pl.id}
                          onClick={() => handleSyncMcp(pl.id)}
                          className="inline-flex items-center gap-1 text-indigo-300 hover:text-indigo-200 font-medium shrink-0 cursor-pointer"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${
                              syncingMcpId === pl.id ? "animate-spin" : ""
                            }`}
                          />
                          {t("extensions.syncMcp")}
                        </button>
                      </div>
                    ) : (
                      <div className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400 font-mono">
                        <Code2 className="w-3 h-3 text-zinc-500" />
                        <span>{pl.toolName || pl.id}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-800/70">
                    <button
                      type="button"
                      onClick={() => handleTogglePlugin(pl.id, !pl.enabled)}
                      className={`px-3 py-1 rounded-lg text-[11px] font-medium border transition cursor-pointer ${
                        pl.enabled
                          ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                          : "border-zinc-700 bg-zinc-800 text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {pl.enabled
                        ? t("extensions.pluginActive")
                        : t("extensions.enablePlugin")}
                    </button>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditPlugin(pl)}
                        title={t("extensions.editPlugin")}
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletePlugin(pl.id)}
                        title={t("extensions.deletePlugin")}
                        className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-zinc-800 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
