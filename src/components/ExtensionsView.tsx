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
        Carregando skills e plugins...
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
        title: "Importar arquivo SKILL.md ou .md",
        filters: [{ name: "Skills Markdown", extensions: ["md"] }],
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
        title: "Importar manifesto de plugin (.json)",
        filters: [{ name: "Plugin JSON", extensions: ["json"] }],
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
        label: "MCP HTTP",
        cls: "bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30",
        icon: <Plug className="w-3 h-3" />,
      };
    }
    if (kind === "script") {
      return {
        label: "Script Local",
        cls: "bg-amber-500/15 text-amber-300 border-amber-500/30",
        icon: <Terminal className="w-3 h-3" />,
      };
    }
    return {
      label: "API HTTP",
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
            Skills &amp; Plugins
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Personalize o comportamento da IA com habilidades (`/atalhos`) e
            conecte novas ferramentas externas ou locais.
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
            Skills ({extensions.skills.length})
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
            Plugins ({extensions.plugins.length})
          </button>
        </div>
      </section>

      {/* ABA SKILLS */}
      {subTab === "skills" ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-zinc-400">
              Digite <code className="text-indigo-300">/</code> no Chat para
              usar qualquer skill ativa (ex.:{" "}
              <code className="text-zinc-200">/resumir</code>,{" "}
              <code className="text-zinc-200">/revisar</code>), ou marque{" "}
              <strong className="text-zinc-200">Sempre ativa</strong>.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleImportSkill}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-100 transition cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Importar SKILL.md
              </button>
              <button
                type="button"
                onClick={openNewSkill}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Nova Skill
              </button>
            </div>
          </div>

          {/* Formulário Criar/Editar Skill */}
          {editingSkill && (
            <section className="rounded-2xl border border-indigo-500/35 bg-zinc-900/90 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">
                  {editingSkill.id ? "Editar Skill" : "Criar nova Skill"}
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
                  <label className="text-xs text-zinc-400">Nome</label>
                  <input
                    type="text"
                    value={editingSkill.name}
                    onChange={(e) =>
                      setEditingSkill({ ...editingSkill, name: e.target.value })
                    }
                    placeholder="Ex.: Especialista em Excel"
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-zinc-400">
                    Atalho no Chat (sem /)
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
                    placeholder="Ex.: excel"
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs text-zinc-400">Descrição curta</label>
                <input
                  type="text"
                  value={editingSkill.description}
                  onChange={(e) =>
                    setEditingSkill({
                      ...editingSkill,
                      description: e.target.value,
                    })
                  }
                  placeholder="O que esta habilidade faz..."
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs text-zinc-400">
                  Instruções da Skill (formato SKILL.md)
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
                  placeholder="Descreva passo a passo como a IA deve agir quando esta skill for usada..."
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
                  Sempre ativa em todas as conversas (sem precisar digitar /)
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingSkill(null)}
                    className="px-3.5 py-2 rounded-xl text-xs font-medium border border-zinc-700 bg-zinc-800 text-zinc-200 cursor-pointer"
                  >
                    Cancelar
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
                    Salvar Skill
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
                  Explorar e instalar skills do skills.sh (vercel-labs/skills)
                </h3>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  Pesquise skills prontas da comunidade (ex.: react, tailwind,
                  testing, design, sql) ou deixe a IA encontrar sozinha com o
                  modo Thinking ON.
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
                placeholder="Ex.: react performance, tailwind, testing, sql, design..."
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
                Buscar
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
                          {item.source} ·{" "}
                          {item.installs.toLocaleString("pt-BR")} instalações
                        </div>
                      </div>
                      {alreadyInstalled ? (
                        <span className="text-[11px] font-medium text-emerald-300 shrink-0">
                          Instalada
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
                          Instalar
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
                            Sempre ativa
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
                      {sk.enabled ? "Ativa" : "Desativada"}
                    </button>

                    <button
                      type="button"
                      disabled={!sk.enabled}
                      onClick={() =>
                        handleToggleSkill(sk.id, sk.enabled, !sk.alwaysActive)
                      }
                      title="Injeta esta skill automaticamente no comportamento base de todas as conversas"
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition cursor-pointer disabled:opacity-40 ${
                        sk.alwaysActive
                          ? "border-indigo-500/40 bg-indigo-500/15 text-indigo-200"
                          : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {sk.alwaysActive ? "Fixada" : "Fixar"}
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditSkill(sk)}
                      title="Editar skill"
                      className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSkill(sk.id)}
                      title="Excluir skill"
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
            <p className="text-xs text-zinc-400">
              Plugins ativos viram ferramentas reais que modelos com{" "}
              <em>tool calling</em> (Qwen 3, Llama 3, etc.) podem chamar no Chat.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleImportPlugin}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-100 transition cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Importar .json
              </button>
              <button
                type="button"
                onClick={() => openNewPlugin("http")}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Novo Plugin
              </button>
            </div>
          </div>

          {/* Formulário Criar/Editar Plugin */}
          {editingPlugin && (
            <section className="rounded-2xl border border-indigo-500/35 bg-zinc-900/90 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">
                  {editingPlugin.id ? "Editar Plugin" : "Criar novo Plugin"}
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
                    { id: "http", label: "API HTTP / Webhook" },
                    { id: "mcp_http", label: "Servidor MCP (HTTP)" },
                    { id: "script", label: "Script Local (CLI)" },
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
                  <label className="text-xs text-zinc-400">Nome do Plugin</label>
                  <input
                    type="text"
                    value={editingPlugin.name}
                    onChange={(e) =>
                      setEditingPlugin({
                        ...editingPlugin,
                        name: e.target.value,
                      })
                    }
                    placeholder="Ex.: Previsão do Tempo"
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>
                {editingPlugin.kind !== "mcp_http" && (
                  <div className="space-y-1">
                    <label className="text-xs text-zinc-400">
                      Nome da ferramenta (sem espaços)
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
                      placeholder="Ex.: buscar_clima"
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 font-mono focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <label className="text-xs text-zinc-400">
                  Descrição (a IA lê isso para saber quando usar o plugin)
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
                  placeholder="Ex.: Consulta a previsão do tempo atual para qualquer cidade"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                />
              </div>

              {/* Campos específicos por tipo */}
              {editingPlugin.kind === "http" && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs text-zinc-400">Método</label>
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
                        URL (use {"{{parametro}}"} para valores preenchidos pela
                        IA)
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
                        Corpo JSON opcional (deixe vazio para enviar todos os
                        parâmetros)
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
                      Header Authorization opcional (ex.: Bearer seu_token)
                    </label>
                    <input
                      type="password"
                      value={authHeader}
                      onChange={(e) => setAuthHeader(e.target.value)}
                      placeholder="Opcional"
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>
              )}

              {editingPlugin.kind === "mcp_http" && (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <label className="text-xs text-zinc-400">
                      Endpoint MCP (HTTP JSON-RPC 2.0)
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
                      Header Authorization opcional
                    </label>
                    <input
                      type="password"
                      value={authHeader}
                      onChange={(e) => setAuthHeader(e.target.value)}
                      placeholder="Opcional"
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <p className="text-[11px] text-zinc-400">
                    Após salvar, clique em <strong>Sincronizar MCP</strong> no
                    card para descobrir automaticamente todas as ferramentas do
                    servidor.
                  </p>
                </div>
              )}

              {editingPlugin.kind === "script" && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs text-zinc-400">
                        Executável / Comando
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
                        Argumentos (separados por espaço; suporta {"{{param}}"})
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
                    Por segurança, scripts locais sempre pedem sua aprovação no
                    Chat antes de rodar (limite de 15s por execução).
                  </p>
                </div>
              )}

              {/* Parâmetros para HTTP e Script */}
              {editingPlugin.kind !== "mcp_http" && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-zinc-300">
                      Parâmetros que a IA preenche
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
                      + Adicionar parâmetro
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
                        placeholder="nome (ex: cep)"
                        className="sm:col-span-3 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 font-mono"
                      />
                      <select
                        value={p.paramType}
                        onChange={(e) =>
                          updatePluginParam(idx, { paramType: e.target.value })
                        }
                        className="sm:col-span-2 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100"
                      >
                        <option value="string">texto</option>
                        <option value="number">número</option>
                        <option value="boolean">sim/não</option>
                      </select>
                      <input
                        type="text"
                        value={p.description}
                        onChange={(e) =>
                          updatePluginParam(idx, {
                            description: e.target.value,
                          })
                        }
                        placeholder="Explicação para a IA"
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
                  Pedir minha aprovação no Chat antes de executar
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingPlugin(null)}
                    className="px-3.5 py-2 rounded-xl text-xs font-medium border border-zinc-700 bg-zinc-800 text-zinc-200 cursor-pointer"
                  >
                    Cancelar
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
                    Salvar Plugin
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
                              Pede aprovação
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
                          {pl.mcpTools.length} ferramenta(s) sincronizada(s)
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
                          Sincronizar MCP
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
                      {pl.enabled ? "Ativo" : "Ativar plugin"}
                    </button>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditPlugin(pl)}
                        title="Editar plugin"
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletePlugin(pl.id)}
                        title="Excluir plugin"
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
