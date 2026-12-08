import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Plug,
  RefreshCw,
  Server,
} from "lucide-react";
import {
  tauriApi,
  type ApiSettings,
  type ApiUsageStats,
  type EngineStatus,
} from "../lib/tauri";
import { useI18n } from "../lib/i18n";

interface ApiViewProps {
  engine: EngineStatus | null;
  restarting: boolean;
  openChatOnLoad: boolean;
  onOpenChatOnLoadChange: (value: boolean) => void;
  onRestartServer: () => Promise<void>;
  onGoToModels: () => void;
  onError: (msg: string) => void;
}

type ExampleLang = "curl" | "python" | "javascript";

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  async function copy(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      setTimeout(() => setCopied((c) => (c === id ? null : c)), 1500);
    } catch {
      // ignore clipboard errors
    }
  }
  return { copied, copy };
}

function CopyButton({
  id,
  text,
  copied,
  onCopy,
  title,
}: {
  id: string;
  text: string;
  copied: string | null;
  onCopy: (id: string, text: string) => void;
  title: string;
}) {
  const isCopied = copied === id;
  return (
    <button
      type="button"
      onClick={() => onCopy(id, text)}
      title={title}
      className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer shrink-0"
    >
      {isCopied ? (
        <Check className="w-3.5 h-3.5 text-emerald-400" />
      ) : (
        <Copy className="w-3.5 h-3.5" />
      )}
    </button>
  );
}

function Toggle({
  checked,
  disabled,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
  label: string;
  description: ReactNode;
}) {
  return (
    <div
      className={`flex items-start gap-3 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3.5 py-3 ${
        disabled ? "opacity-60" : "hover:border-zinc-700"
      }`}
    >
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 w-9 h-5 rounded-full shrink-0 transition cursor-pointer disabled:cursor-not-allowed ${
          checked ? "bg-indigo-600" : "bg-zinc-700"
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${
            checked ? "translate-x-4" : ""
          }`}
        />
      </button>
      <div className="min-w-0">
        <span className="block text-xs font-medium text-zinc-100">{label}</span>
        <span className="block text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
          {description}
        </span>
      </div>
    </div>
  );
}

export function ApiView({
  engine,
  restarting,
  openChatOnLoad,
  onOpenChatOnLoadChange,
  onRestartServer,
  onGoToModels,
  onError,
}: ApiViewProps) {
  const { t, locale } = useI18n();
  const [settings, setSettings] = useState<ApiSettings | null>(null);
  const [usage, setUsage] = useState<ApiUsageStats | null>(null);
  const [portInput, setPortInput] = useState("");
  const [savingPort, setSavingPort] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [lang, setLang] = useState<ExampleLang>("curl");
  const { copied, copy } = useCopy();

  useEffect(() => {
    tauriApi
      .getApiSettings()
      .then((s) => {
        setSettings(s);
        setPortInput(String(s.port));
      })
      .catch((err) => onError(String(err)));

    tauriApi
      .getApiUsage()
      .then((u) => setUsage(u))
      .catch(() => {});

    let unlisten: (() => void) | undefined;
    tauriApi
      .onApiUsageUpdated((u) => setUsage(u))
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      unlisten?.();
    };
  }, []);

  const running = !!engine?.serverRunning;
  const baseUrl = running && engine?.serverUrl
    ? `${engine.serverUrl}/v1`
    : `http://127.0.0.1:${settings?.port ?? 8080}/v1`;
  const apiKey = (running ? engine?.apiKey : settings?.apiKey) ?? "";
  const modelId = engine?.modelAlias ?? "nome-do-modelo";

  const pendingChanges =
    running &&
    !!settings &&
    (engine?.apiKey !== settings.apiKey ||
      engine?.lanEnabled !== settings.allowLan ||
      (!engine?.portFallback && engine?.serverPort !== settings.port));

  const [savingToggle, setSavingToggle] = useState(false);

  async function handleToggleLan(allow: boolean) {
    setSavingToggle(true);
    try {
      setSettings(await tauriApi.setApiAllowLan(allow));
    } catch (err) {
      onError(String(err));
    } finally {
      setSavingToggle(false);
    }
  }

  async function handleToggleTray(keep: boolean) {
    setSavingToggle(true);
    try {
      setSettings(await tauriApi.setKeepRunningInTray(keep));
    } catch (err) {
      onError(String(err));
    } finally {
      setSavingToggle(false);
    }
  }

  async function handleToggleAutoLoad(enabled: boolean) {
    setSavingToggle(true);
    try {
      setSettings(await tauriApi.setAutoLoadLastModel(enabled));
    } catch (err) {
      onError(String(err));
    } finally {
      setSavingToggle(false);
    }
  }

  const lastModelFileName = settings?.lastModelPath
    ? settings.lastModelPath.split(/[/\\]/).pop() ?? settings.lastModelPath
    : null;

  const parsedPort = Number(portInput);
  const portValid =
    Number.isInteger(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535;
  const portDirty = !!settings && portValid && parsedPort !== settings.port;

  async function handleSavePort() {
    if (!portValid) return;
    setSavingPort(true);
    try {
      const s = await tauriApi.updateApiPort(parsedPort);
      setSettings(s);
      setPortInput(String(s.port));
    } catch (err) {
      onError(String(err));
    } finally {
      setSavingPort(false);
    }
  }

  async function handleRegenerateKey() {
    const ok = window.confirm(t("api.regenerateConfirm"));
    if (!ok) return;
    try {
      const s = await tauriApi.regenerateApiKey();
      setSettings(s);
    } catch (err) {
      onError(String(err));
    }
  }

  const examples = useMemo<Record<ExampleLang, string>>(
    () => ({
      curl: `curl ${baseUrl}/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${apiKey}" \\
  -d '{
    "model": "${modelId}",
    "messages": [{ "role": "user", "content": "Olá! Quem é você?" }]
  }'`,
      python: `# pip install openai
from openai import OpenAI

client = OpenAI(
    base_url="${baseUrl}",
    api_key="${apiKey}",
)

resp = client.chat.completions.create(
    model="${modelId}",
    messages=[{"role": "user", "content": "Olá! Quem é você?"}],
)
print(resp.choices[0].message.content)`,
      javascript: `// npm install openai
import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${baseUrl}",
  apiKey: "${apiKey}",
});

const resp = await client.chat.completions.create({
  model: "${modelId}",
  messages: [{ role: "user", content: "Olá! Quem é você?" }],
});
console.log(resp.choices[0].message.content);`,
    }),
    [baseUrl, apiKey, modelId]
  );

  const maskedKey = apiKey
    ? showKey
      ? apiKey
      : `${apiKey.slice(0, 8)}${"•".repeat(Math.max(0, Math.min(24, apiKey.length - 8)))}`
    : "—";

  const fields: { id: string; label: string; value: string; display?: string; extra?: ReactNode }[] = [
    { id: "url", label: "Base URL", value: baseUrl },
    ...(running && engine?.lanUrl
      ? [
          {
            id: "lan",
            label: t("api.lanUrlLabel"),
            value: `${engine.lanUrl}/v1`,
          },
        ]
      : []),
    {
      id: "key",
      label: "API key",
      value: apiKey,
      display: maskedKey,
      extra: (
        <button
          type="button"
          onClick={() => setShowKey((v) => !v)}
          title={showKey ? t("api.hideKey") : t("api.showKey")}
          className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer shrink-0"
        >
          {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
        </button>
      ),
    },
    {
      id: "model",
      label: t("api.modelLabel"),
      value: running ? modelId : "",
      display: running ? modelId : t("api.noModelLoaded"),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Status do servidor */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
              running
                ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-400"
                : "bg-zinc-800/60 border-zinc-700 text-zinc-400"
            }`}
          >
            <Server className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white">
              {running ? t("api.statusActive") : t("api.statusStopped")}
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5 truncate">
              {running
                ? t("api.statusActiveDesc", {
                    model: engine?.loadedModelName ?? t("api.modelLabel"),
                    url: baseUrl,
                  })
                : t("api.statusStoppedDesc")}
            </p>
          </div>
        </div>
        {!running && (
          <button
            type="button"
            onClick={onGoToModels}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl font-medium text-xs bg-indigo-600 hover:bg-indigo-500 text-white transition cursor-pointer"
          >
            {t("api.goToModels")}
          </button>
        )}
      </section>

      {engine?.portFallback && running && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span>
            {t("api.portFallback", {
              configured: settings?.port ?? 8080,
              actual: engine.serverPort ?? 8080,
            })}
          </span>
        </div>
      )}

      {pendingChanges && (
        <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-indigo-100">
          <span>{t("api.pendingChanges")}</span>
          <button
            type="button"
            onClick={onRestartServer}
            disabled={restarting}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white transition cursor-pointer"
          >
            {restarting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            {t("api.restartNow")}
          </button>
        </div>
      )}

      {running && (
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-3">
          {(() => {
            const ctxLimit = engine?.activeCtxSize ?? 0;
            const used = usage?.totalTokens ?? 0;
            const pct =
              ctxLimit > 0
                ? Math.min(100, Math.round((used / ctxLimit) * 100))
                : 0;
            const barColor =
              pct >= 85
                ? "bg-rose-500"
                : pct >= 65
                  ? "bg-amber-500"
                  : "bg-emerald-500";
            const active = (usage?.activeRequests ?? 0) > 0;
            const reqCount = usage?.requestCount ?? 0;

            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-indigo-400" />
                    <h3 className="text-sm font-semibold text-white">
                      {t("api.contextTitle")}
                    </h3>
                    {active && (
                      <span className="inline-flex items-center gap-1.5 text-[10px] font-medium px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                        <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-pulse" />
                        {t("api.processing")}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-xs font-mono text-zinc-200">
                    <span>
                      {t("api.tokensCount", {
                        used: used.toLocaleString(locale),
                        limit: ctxLimit > 0 ? ctxLimit.toLocaleString(locale) : "—",
                        pct,
                      })}
                    </span>
                    {reqCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          tauriApi
                            .resetApiUsage()
                            .then((u) => setUsage(u))
                            .catch(() => {});
                        }}
                        className="text-[11px] font-sans text-zinc-400 hover:text-zinc-200 transition cursor-pointer"
                      >
                        {t("api.reset")}
                      </button>
                    )}
                  </div>
                </div>

                <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${barColor}`}
                    style={{ width: `${used > 0 ? Math.max(2, pct) : 0}%` }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                  <span>
                    {reqCount === 0
                      ? t("api.waitingRequests")
                      : `${t("api.usageDetail", {
                          prompt: (usage?.promptTokens ?? 0).toLocaleString(locale),
                          completion: (usage?.completionTokens ?? 0).toLocaleString(locale),
                        })}${
                          usage?.tokensPerSec
                            ? ` · ${usage.tokensPerSec} tok/s`
                            : ""
                        }`}
                  </span>
                  <span>
                    {t("api.requestsCount", { count: reqCount })}
                    {usage?.lastEndpoint ? ` (${usage.lastEndpoint})` : ""}
                  </span>
                </div>
              </>
            );
          })()}
        </section>
      )}

      {/* Dados de conexão */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-white">{t("api.connectionTitle")}</h3>
          <p className="text-xs text-zinc-400 mt-0.5">
            {t("api.connectionDesc")}
          </p>
        </div>
        <div className="space-y-2">
          {fields.map((f) => (
            <div
              key={f.id}
              className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3.5 py-2"
            >
              <span className="w-24 shrink-0 text-[11px] text-zinc-400">{f.label}</span>
              <code className="flex-1 min-w-0 truncate font-mono text-xs text-zinc-100">
                {f.display ?? f.value}
              </code>
              {f.extra}
              {f.value && (
                <CopyButton id={f.id} text={f.value} copied={copied} onCopy={copy} title={t("api.copy")} />
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Configurações */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
        <h3 className="text-sm font-semibold text-white">{t("api.settingsTitle")}</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs text-zinc-300" htmlFor="api-port">
              {t("api.fixedPort")}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="api-port"
                type="number"
                min={1024}
                max={65535}
                value={portInput}
                onChange={(e) => setPortInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSavePort();
                }}
                className="w-32 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs font-mono text-zinc-100 outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                onClick={handleSavePort}
                disabled={!portDirty || savingPort}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white transition cursor-pointer"
              >
                {savingPort && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {t("api.save")}
              </button>
            </div>
            <p className="text-[11px] text-zinc-500">
              {portValid ? t("api.portHint") : t("api.portInvalid")}
            </p>
          </div>

          <div className="space-y-1.5">
            <span className="text-xs text-zinc-300">{t("api.accessKey")}</span>
            <div>
              <button
                type="button"
                onClick={handleRegenerateKey}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 text-zinc-200 transition cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {t("api.regenerateKey")}
              </button>
            </div>
            <p className="text-[11px] text-zinc-500">{t("api.keyHint")}</p>
          </div>
        </div>
        <Toggle
          checked={!!settings?.allowLan}
          disabled={!settings || savingToggle}
          onChange={handleToggleLan}
          label={t("api.allowLanLabel")}
          description={t("api.allowLanDesc")}
        />
        {settings?.allowLan && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 flex items-start gap-2 text-[11px] text-amber-200">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
            <span>{t("api.lanWarning")}</span>
          </div>
        )}
      </section>

      {/* Modo só servidor */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-white">{t("api.serverModeTitle")}</h3>
          <p className="text-xs text-zinc-400 mt-0.5">{t("api.serverModeDesc")}</p>
        </div>
        <Toggle
          checked={!openChatOnLoad}
          onChange={(v) => onOpenChatOnLoadChange(!v)}
          label={t("api.noOpenChatLabel")}
          description={t("api.noOpenChatDesc")}
        />
        <Toggle
          checked={!!settings?.keepRunningInTray}
          disabled={!settings || savingToggle}
          onChange={handleToggleTray}
          label={t("api.keepTrayLabel")}
          description={t("api.keepTrayDesc")}
        />
        <Toggle
          checked={!!settings?.autoLoadLastModel}
          disabled={!settings || savingToggle}
          onChange={handleToggleAutoLoad}
          label={t("api.autoLoadLabel")}
          description={
            lastModelFileName
              ? t("api.autoLoadWithFile", { file: lastModelFileName })
              : t("api.autoLoadDefault")
          }
        />
      </section>

      {/* Exemplos */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 overflow-hidden">
        <div className="px-5 pt-4 pb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-white">{t("api.examplesTitle")}</h3>
          <div className="flex items-center gap-1 rounded-xl border border-zinc-800 bg-zinc-950 p-1">
            {(["curl", "python", "javascript"] as ExampleLang[]).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setLang(l)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                  lang === l
                    ? "bg-indigo-600 text-white"
                    : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                {l === "curl" ? "cURL" : l === "python" ? "Python" : "JavaScript"}
              </button>
            ))}
          </div>
        </div>
        <div className="relative border-t border-zinc-800 bg-zinc-950">
          <div className="absolute top-2 right-2">
            <CopyButton
              id={`ex-${lang}`}
              text={examples[lang]}
              copied={copied}
              onCopy={copy}
              title={t("api.copy")}
            />
          </div>
          <pre className="px-5 py-4 pr-12 overflow-x-auto font-mono text-[11px] leading-relaxed text-zinc-300">
            {examples[lang]}
          </pre>
        </div>
      </section>

      {/* Ferramentas compatíveis */}
      <section className="rounded-2xl border border-zinc-800/80 bg-zinc-900/40 p-5 space-y-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Plug className="w-4 h-4 text-indigo-400" />
          {t("api.whereToUseTitle")}
        </div>
        <ul className="text-xs text-zinc-400 space-y-1 list-disc pl-5">
          <li>{t("api.whereVsCode")}</li>
          <li>{t("api.whereUi")}</li>
          <li>{t("api.whereAuto")}</li>
        </ul>
        <p className="text-[11px] text-zinc-500">{t("api.keepOpenNote")}</p>
      </section>
    </div>
  );
}
