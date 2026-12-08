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
}: {
  id: string;
  text: string;
  copied: string | null;
  onCopy: (id: string, text: string) => void;
}) {
  const isCopied = copied === id;
  return (
    <button
      type="button"
      onClick={() => onCopy(id, text)}
      title="Copiar"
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
    const ok = window.confirm(
      "Gerar uma nova chave? Ferramentas que usam a chave atual deixarão de funcionar até serem atualizadas."
    );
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
            label: "Rede local",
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
          title={showKey ? "Ocultar chave" : "Mostrar chave"}
          className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer shrink-0"
        >
          {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
        </button>
      ),
    },
    {
      id: "model",
      label: "Modelo",
      value: running ? modelId : "",
      display: running ? modelId : "Nenhum modelo carregado",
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
              {running ? "Servidor de API ativo" : "Servidor de API parado"}
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5 truncate">
              {running
                ? `${engine?.loadedModelName ?? "Modelo"} disponível em ${baseUrl}`
                : "Carregue um modelo na aba Modelos para liberar a API. Você não precisa usar o chat."}
            </p>
          </div>
        </div>
        {!running && (
          <button
            type="button"
            onClick={onGoToModels}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl font-medium text-xs bg-indigo-600 hover:bg-indigo-500 text-white transition cursor-pointer"
          >
            Ir para Modelos
          </button>
        )}
      </section>

      {engine?.portFallback && running && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span>
            A porta {settings?.port} estava ocupada por outro programa, então esta sessão está usando a
            porta {engine.serverPort}. Feche o outro programa ou escolha outra porta abaixo e reinicie o
            servidor.
          </span>
        </div>
      )}

      {pendingChanges && (
        <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-indigo-100">
          <span>As novas configurações serão aplicadas quando o servidor for reiniciado.</span>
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
            Reiniciar agora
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
                      Uso de contexto em tempo real
                    </h3>
                    {active && (
                      <span className="inline-flex items-center gap-1.5 text-[10px] font-medium px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                        <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-pulse" />
                        Processando
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-xs font-mono text-zinc-200">
                    <span>
                      {used.toLocaleString("pt-BR")} /{" "}
                      {ctxLimit > 0 ? ctxLimit.toLocaleString("pt-BR") : "—"}{" "}
                      tokens ({pct}%)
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
                        Zerar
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
                      ? "Aguardando requisições na API (ex.: Claude Code, VS Code, scripts)..."
                      : `Prompt: ${(usage?.promptTokens ?? 0).toLocaleString("pt-BR")} · Resposta: ${(usage?.completionTokens ?? 0).toLocaleString("pt-BR")}${
                          usage?.tokensPerSec
                            ? ` · ${usage.tokensPerSec} tok/s`
                            : ""
                        }`}
                  </span>
                  <span>
                    Requisições: {reqCount}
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
          <h3 className="text-sm font-semibold text-white">Dados de conexão</h3>
          <p className="text-xs text-zinc-400 mt-0.5">
            API compatível com OpenAI. Use estes dados em qualquer ferramenta que aceite um
            “endpoint OpenAI personalizado”.
          </p>
        </div>
        <div className="space-y-2">
          {fields.map((f) => (
            <div
              key={f.id}
              className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3.5 py-2"
            >
              <span className="w-20 shrink-0 text-[11px] text-zinc-400">{f.label}</span>
              <code className="flex-1 min-w-0 truncate font-mono text-xs text-zinc-100">
                {f.display ?? f.value}
              </code>
              {f.extra}
              {f.value && (
                <CopyButton id={f.id} text={f.value} copied={copied} onCopy={copy} />
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Configurações */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
        <h3 className="text-sm font-semibold text-white">Configurações</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs text-zinc-300" htmlFor="api-port">
              Porta fixa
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
                Salvar
              </button>
            </div>
            <p className="text-[11px] text-zinc-500">
              {portValid
                ? "Padrão: 8080. Se estiver ocupada, o Lokal usa outra porta livre temporariamente."
                : "Informe uma porta entre 1024 e 65535."}
            </p>
          </div>

          <div className="space-y-1.5">
            <span className="text-xs text-zinc-300">Chave de acesso</span>
            <div>
              <button
                type="button"
                onClick={handleRegenerateKey}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 text-zinc-200 transition cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Gerar nova chave
              </button>
            </div>
            <p className="text-[11px] text-zinc-500">
              A chave é mantida entre reinícios. Gere uma nova se ela tiver vazado.
            </p>
          </div>
        </div>
        <Toggle
          checked={!!settings?.allowLan}
          disabled={!settings || savingToggle}
          onChange={handleToggleLan}
          label="Permitir acesso pela rede local"
          description={
            <>
              Libera a API para outros dispositivos do mesmo Wi-Fi/rede (celular, notebook). O
              acesso continua protegido pela API key. Na primeira vez, o Windows pode pedir
              permissão no Firewall para o <code className="font-mono">llama-server</code>.
            </>
          }
        />
        {settings?.allowLan && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 flex items-start gap-2 text-[11px] text-amber-200">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
            <span>
              Qualquer pessoa na sua rede com a API key poderá usar o modelo. Não ative em redes
              públicas (cafés, aeroportos, hotéis).
            </span>
          </div>
        )}
      </section>

      {/* Modo só servidor */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-white">Modo só servidor</h3>
          <p className="text-xs text-zinc-400 mt-0.5">
            Para quem usa o Lokal apenas como motor de IA para outros programas.
          </p>
        </div>
        <Toggle
          checked={!openChatOnLoad}
          onChange={(v) => onOpenChatOnLoadChange(!v)}
          label="Não abrir o Chat ao carregar um modelo"
          description="Ao iniciar um modelo na aba Modelos, você continua na tela atual em vez de ir para o Chat."
        />
        <Toggle
          checked={!!settings?.keepRunningInTray}
          disabled={!settings || savingToggle}
          onChange={handleToggleTray}
          label="Continuar rodando na bandeja ao fechar a janela"
          description="O botão Fechar apenas esconde a janela; o modelo e a API continuam ativos. Use o ícone do Lokal na bandeja do sistema (perto do relógio) para reabrir, parar o modelo ou sair."
        />
        <Toggle
          checked={!!settings?.autoLoadLastModel}
          disabled={!settings || savingToggle}
          onChange={handleToggleAutoLoad}
          label="Carregar automaticamente o último modelo ao abrir o Lokal"
          description={
            lastModelFileName ? (
              <>
                Inicia o servidor automaticamente ao abrir o app usando{" "}
                <code className="font-mono text-zinc-200">{lastModelFileName}</code>.
              </>
            ) : (
              "Inicia o servidor automaticamente ao abrir o app com o último modelo carregado."
            )
          }
        />
      </section>

      {/* Exemplos */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 overflow-hidden">
        <div className="px-5 pt-4 pb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-white">Exemplos de uso</h3>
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
            <CopyButton id={`ex-${lang}`} text={examples[lang]} copied={copied} onCopy={copy} />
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
          Onde usar
        </div>
        <ul className="text-xs text-zinc-400 space-y-1 list-disc pl-5">
          <li>
            <span className="text-zinc-200">VS Code</span>: Continue, Cline, Roo Code (provedor
            “OpenAI Compatible”).
          </li>
          <li>
            <span className="text-zinc-200">Interfaces</span>: Open WebUI, AnythingLLM, Chatbox.
          </li>
          <li>
            <span className="text-zinc-200">Automação</span>: n8n, LangChain, LlamaIndex, scripts com
            a biblioteca <code className="font-mono">openai</code>.
          </li>
        </ul>
        <p className="text-[11px] text-zinc-500">
          Mantenha o Lokal aberto com um modelo carregado enquanto usa a API.
        </p>
      </section>
    </div>
  );
}
