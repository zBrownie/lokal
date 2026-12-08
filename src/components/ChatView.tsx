import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  Brain,
  Calculator,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Clock,
  Copy,
  Eraser,
  Eye,
  FileEdit,
  FilePlus2,
  FileSearch,
  FileText,
  Flame,
  FolderOpen,
  Globe,
  ImagePlus,
  Info,
  Loader2,
  MessageSquare,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  Pencil,
  Plug,
  Plus,
  Search,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Undo2,
  Wrench,
  X,
} from "lucide-react";
import {
  tauriApi,
  type AttachmentPayload,
  type ChatMessage,
  type Conversation,
  type EngineStatus,
  type ImageAttachmentPayload,
  type InstalledModelItem,
  type PermissionMode,
  type PluginItem,
  type SkillItem,
  type SnapshotFile,
} from "../lib/tauri";
import { getLocalizedProfiles, getProfileById } from "../lib/profiles";
import { useI18n } from "../lib/i18n";
import {
  ContextSizeExceededError,
  streamChatCompletion,
  type StreamChatMessage,
  type StreamUpdate,
  type UserContentPart,
} from "../lib/llamaClient";
import {
  formatToolRunningLabel,
  getToolsForSession,
  isPotentiallyDangerousCommand,
  type ToolEventRecord,
} from "../lib/tools";
import { MarkdownMessage } from "./MarkdownMessage";
import { WorkspaceExplorer } from "./WorkspaceExplorer";

const CONTEXT_STEPS = [4096, 8192, 16384, 32768, 65536];

function pickNextContextSize(
  neededTokens: number | null,
  currentCtx: number
): number {
  const target = neededTokens
    ? neededTokens + 2048 // margem para a resposta do modelo
    : currentCtx * 2;
  return (
    CONTEXT_STEPS.find((step) => step >= target) ??
    CONTEXT_STEPS[CONTEXT_STEPS.length - 1]
  );
}

interface ChatViewProps {
  engine: EngineStatus | null;
  installedModels: InstalledModelItem[];
  skills: SkillItem[];
  plugins: PluginItem[];
  ctxSize: number;
  reloadingContext: boolean;
  onChangeContext: (newCtx: number) => Promise<EngineStatus | null>;
  onGoToExtensions: () => void;
  onRefreshExtensions: () => Promise<void>;
  onError: (msg: string) => void;
}

const STARTER_PROMPTS = [
  {
    title: "Resumir um texto",
    prompt: "Me ajude a resumir o seguinte texto em tópicos claros e objetivos:\n\n",
  },
  {
    title: "Escrever um e-mail",
    prompt: "Escreva um e-mail educado e profissional para ",
  },
  {
    title: "Explicar de forma simples",
    prompt: "Me explique de forma bem simples e com exemplos do dia a dia o que é ",
  },
  {
    title: "Revisar e melhorar texto",
    prompt: "Revise o texto abaixo corrigindo erros e deixando a leitura mais natural:\n\n",
  },
];

function ReasoningBox({
  reasoning,
  isThinking,
}: {
  reasoning: string;
  isThinking: boolean;
}) {
  const [open, setOpen] = useState(isThinking);

  useEffect(() => {
    if (!isThinking && open) {
      // Recolhe automaticamente quando o modelo termina de pensar e começa a responder
      setOpen(false);
    }
  }, [isThinking]);

  if (!reasoning.trim() && !isThinking) return null;

  return (
    <div className="mb-3 rounded-xl border border-zinc-800/90 bg-zinc-950/70 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3 py-2 flex items-center justify-between text-xs text-zinc-400 hover:text-zinc-200 transition cursor-pointer"
      >
        <span className="inline-flex items-center gap-2 font-medium">
          <Brain
            className={`w-3.5 h-3.5 ${
              isThinking ? "text-indigo-400 animate-pulse" : "text-zinc-500"
            }`}
          />
          {isThinking ? "Pensando..." : "Ver raciocínio do assistente"}
        </span>
        {open ? (
          <ChevronDown className="w-3.5 h-3.5" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5" />
        )}
      </button>

      {open && (
        <div className="border-t border-zinc-800/80 px-3.5 py-2.5 text-xs text-zinc-400 leading-relaxed whitespace-pre-wrap max-h-56 overflow-y-auto">
          {reasoning || "Organizando ideias..."}
        </div>
      )}
    </div>
  );
}

function parseUserAttachments(content: string): {
  files: string[];
  body: string;
} {
  const marker = "\n<<<END_ATTACHMENTS>>>\n";
  const prefix = "<<<ATTACHMENTS:";
  if (!content.startsWith(prefix)) {
    return { files: [], body: content };
  }
  const endHeader = content.indexOf(">>>\n");
  const endMarker = content.indexOf(marker);
  if (endHeader === -1 || endMarker === -1) {
    return { files: [], body: content };
  }
  const fileListRaw = content.slice(prefix.length, endHeader);
  const files = fileListRaw
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean);
  const body = content.slice(endMarker + marker.length);
  return { files, body };
}

function buildMessageWithAttachments(
  prompt: string,
  attachments: AttachmentPayload[]
): string {
  if (attachments.length === 0) return prompt;
  const header = `<<<ATTACHMENTS:${attachments.map((a) => a.fileName).join("|")}>>>\n`;
  const docs = attachments
    .map(
      (a) =>
        `--- Arquivo anexado: ${a.fileName} ---\n${a.content}\n--- Fim de ${a.fileName} ---`
    )
    .join("\n\n");
  return `${header}${docs}\n<<<END_ATTACHMENTS>>>\n${prompt}`;
}

function ToolIcon({ name }: { name: string }) {
  if (name === "get_current_datetime") {
    return <Clock className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
  }
  if (name === "calculate") {
    return <Calculator className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
  }
  if (name === "web_search" || name === "fetch_webpage") {
    return <Globe className="w-3.5 h-3.5 text-indigo-400 shrink-0" />;
  }
  if (name === "list_workspace_files") {
    return <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
  }
  if (name === "search_in_workspace") {
    return <FileSearch className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
  }
  if (name === "read_workspace_file") {
    return <FileText className="w-3.5 h-3.5 text-amber-300 shrink-0" />;
  }
  if (name === "save_workspace_file") {
    return <FilePlus2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
  }
  if (name === "edit_workspace_file") {
    return <FileEdit className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
  }
  if (name === "find_skills" || name === "install_skill_from_registry") {
    return <Sparkles className="w-3.5 h-3.5 text-indigo-400 shrink-0" />;
  }
  if (name === "run_terminal_command") {
    return <Terminal className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
  }
  if (name.startsWith("plugin_")) {
    return <Plug className="w-3.5 h-3.5 text-fuchsia-400 shrink-0" />;
  }
  return <Wrench className="w-3.5 h-3.5 text-zinc-400 shrink-0" />;
}

function folderBaseName(dirPath: string): string {
  const parts = dirPath.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || dirPath;
}

interface DiffLine {
  type: "remove" | "add" | "context";
  text: string;
}

interface PendingToolApproval {
  title: string;
  subtitle: string;
  preview: string;
  diffLines?: DiffLine[];
  confirmLabel: string;
  dangerWarning?: string;
  resolve: (approved: boolean) => void;
}

interface TurnCheckpoint {
  workspaceDir: string;
  files: SnapshotFile[];
}

function buildSimpleDiffLines(oldText: string, newText: string): DiffLine[] {
  const oldLines = oldText.split(/\r?\n/);
  const newLines = newText.split(/\r?\n/);
  const result: DiffLine[] = [];
  let start = 0;
  while (
    start < oldLines.length &&
    start < newLines.length &&
    oldLines[start] === newLines[start]
  ) {
    start++;
  }
  let oldEnd = oldLines.length - 1;
  let newEnd = newLines.length - 1;
  while (
    oldEnd >= start &&
    newEnd >= start &&
    oldLines[oldEnd] === newLines[newEnd]
  ) {
    oldEnd--;
    newEnd--;
  }
  if (start > 0) {
    const ctxStart = Math.max(0, start - 2);
    for (let i = ctxStart; i < start; i++) {
      result.push({ type: "context", text: oldLines[i] });
    }
  }
  for (let i = start; i <= oldEnd; i++) {
    result.push({ type: "remove", text: oldLines[i] });
  }
  for (let i = start; i <= newEnd; i++) {
    result.push({ type: "add", text: newLines[i] });
  }
  if (oldEnd + 1 < oldLines.length) {
    const ctxEnd = Math.min(oldLines.length, oldEnd + 3);
    for (let i = oldEnd + 1; i < ctxEnd; i++) {
      result.push({ type: "context", text: oldLines[i] });
    }
  }
  return result.slice(0, 120);
}

function ToolEventCard({ ev }: { ev: ToolEventRecord }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div
      className={`rounded-xl border overflow-hidden text-xs ${
        ev.running
          ? "border-indigo-500/35 bg-indigo-500/10 text-indigo-200"
          : ev.ok
            ? "border-zinc-800 bg-zinc-950/70 text-zinc-300"
            : "border-amber-500/30 bg-amber-500/10 text-amber-200"
      }`}
    >
      <div className="px-3 py-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {ev.running ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400 shrink-0" />
          ) : (
            <ToolIcon name={ev.toolName} />
          )}
          <span className="font-medium truncate">{ev.label}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!ev.running && ev.summary && (
            <span className="text-[11px] text-zinc-400 truncate max-w-[200px]">
              {ev.summary}
            </span>
          )}
          {!ev.running && ev.outputPreview && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="text-[11px] text-indigo-400 hover:text-indigo-300 font-medium cursor-pointer"
            >
              {expanded ? "Ocultar saída" : "Ver saída"}
            </button>
          )}
        </div>
      </div>

      {expanded && ev.outputPreview && (
        <pre className="border-t border-zinc-800/80 bg-zinc-950 px-3 py-2.5 text-[11px] font-mono text-zinc-300 max-h-48 overflow-auto whitespace-pre-wrap break-words">
          {ev.outputPreview}
        </pre>
      )}
    </div>
  );
}

function ToolEventsList({ events }: { events: ToolEventRecord[] }) {
  if (!events || events.length === 0) return null;

  return (
    <div className="mb-3 space-y-1.5">
      {events.map((ev) => (
        <ToolEventCard key={ev.id} ev={ev} />
      ))}
    </div>
  );
}

function parseStoredToolEvents(raw: string | null): ToolEventRecord[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

interface StoredImageAttachment {
  fileName: string;
  dataUrl: string;
}

function parseStoredImages(raw: string | null): StoredImageAttachment[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function compressImageBlobToDataUrl(
  blob: Blob,
  maxDimension = 1600
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Falha ao ler imagem."));
    reader.onload = () => {
      const originalDataUrl = String(reader.result || "");
      const img = new Image();
      img.onerror = () => resolve(originalDataUrl);
      img.onload = () => {
        if (img.width <= maxDimension && img.height <= maxDimension) {
          resolve(originalDataUrl);
          return;
        }
        const scale = Math.min(
          maxDimension / img.width,
          maxDimension / img.height
        );
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(originalDataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.9));
      };
      img.src = originalDataUrl;
    };
    reader.readAsDataURL(blob);
  });
}

function getActiveContextSlice(allMessages: ChatMessage[]): {
  activeMessages: ChatMessage[];
  summaryFromReset: string;
} {
  let lastResetIdx = -1;
  for (let i = allMessages.length - 1; i >= 0; i--) {
    if (allMessages[i].role === "context_reset") {
      lastResetIdx = i;
      break;
    }
  }
  if (lastResetIdx === -1) {
    return { activeMessages: allMessages, summaryFromReset: "" };
  }
  return {
    activeMessages: allMessages
      .slice(lastResetIdx + 1)
      .filter((m) => m.role !== "context_reset"),
    summaryFromReset: allMessages[lastResetIdx].content.trim(),
  };
}

function ContextResetDivider({ summary }: { summary: string }) {
  const [showSummary, setShowSummary] = useState(false);

  return (
    <div className="py-2 space-y-2">
      <div className="flex items-center gap-3">
        <div className="h-px flex-1 bg-zinc-800" />
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-zinc-800 bg-zinc-900/90 text-[11px] text-zinc-400">
          <Eraser className="w-3 h-3 text-indigo-400" />
          <span>
            {summary
              ? "Contexto resumido e limpo · conversa continua abaixo"
              : "Contexto limpo · o assistente começa do zero abaixo"}
          </span>
          {summary && (
            <button
              type="button"
              onClick={() => setShowSummary((v) => !v)}
              className="text-indigo-400 hover:text-indigo-300 font-medium cursor-pointer ml-1"
            >
              {showSummary ? "Ocultar resumo" : "Ver resumo"}
            </button>
          )}
        </div>
        <div className="h-px flex-1 bg-zinc-800" />
      </div>

      {summary && showSummary && (
        <div className="max-w-xl mx-auto rounded-xl border border-zinc-800 bg-zinc-900/60 px-4 py-3 text-xs text-zinc-300 leading-relaxed whitespace-pre-wrap">
          {summary}
        </div>
      )}
    </div>
  );
}

const DRAFT_STORAGE_PREFIX = "lokal.chatDraft.";
const CHAT_PREFS_STORAGE_KEY = "lokal.chatPrefs";

function readStoredDraft(convId: string | null): string {
  try {
    return localStorage.getItem(`${DRAFT_STORAGE_PREFIX}${convId ?? "__new__"}`) ?? "";
  } catch {
    return "";
  }
}

function writeStoredDraft(convId: string | null, value: string) {
  try {
    const key = `${DRAFT_STORAGE_PREFIX}${convId ?? "__new__"}`;
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // ignore storage quota errors
  }
}

function readStoredChatPrefs(): {
  thinkingEnabled: boolean;
  toolsEnabled: boolean;
  webEnabled: boolean;
  terminalEnabled: boolean;
} {
  try {
    const raw = localStorage.getItem(CHAT_PREFS_STORAGE_KEY);
    if (!raw) {
      return {
        thinkingEnabled: true,
        toolsEnabled: true,
        webEnabled: false,
        terminalEnabled: false,
      };
    }
    const parsed = JSON.parse(raw);
    return {
      thinkingEnabled:
        typeof parsed.thinkingEnabled === "boolean"
          ? parsed.thinkingEnabled
          : true,
      toolsEnabled:
        typeof parsed.toolsEnabled === "boolean" ? parsed.toolsEnabled : true,
      webEnabled:
        typeof parsed.webEnabled === "boolean" ? parsed.webEnabled : false,
      terminalEnabled:
        typeof parsed.terminalEnabled === "boolean"
          ? parsed.terminalEnabled
          : false,
    };
  } catch {
    return {
      thinkingEnabled: true,
      toolsEnabled: true,
      webEnabled: false,
      terminalEnabled: false,
    };
  }
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      title="Copiar resposta"
      className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-200 transition cursor-pointer"
    >
      {copied ? (
        <>
          <Check className="w-3 h-3 text-emerald-400" />
          <span className="text-emerald-400">Copiado</span>
        </>
      ) : (
        <>
          <Copy className="w-3 h-3" />
          <span>Copiar</span>
        </>
      )}
    </button>
  );
}

export function ChatView({
  engine,
  installedModels: _installedModels,
  skills,
  plugins,
  ctxSize,
  reloadingContext,
  onChangeContext,
  onGoToExtensions,
  onRefreshExtensions,
  onError,
}: ChatViewProps) {
  const { t, lang, locale } = useI18n();
  const localizedProfiles = getLocalizedProfiles(lang);
  const starterPrompts =
    lang === "en"
      ? [
          {
            title: "Summarize text",
            prompt: "Help me summarize the following text into clear bullet points:\n\n",
          },
          {
            title: "Write an email",
            prompt: "Write a polite, professional email to ",
          },
          {
            title: "Explain simply",
            prompt: "Explain simply with everyday examples what ",
          },
          {
            title: "Review & improve",
            prompt: "Proofread the text below, fixing errors and improving flow:\n\n",
          },
        ]
      : STARTER_PROMPTS;
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [loadingHistory, setLoadingHistory] = useState(true);

  const [editingConvId, setEditingConvId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");

  const [profileId, setProfileId] = useState<string>("balanced");
  const [customSystemPrompt, setCustomSystemPrompt] = useState<string>("");
  const [workspaceDir, setWorkspaceDir] = useState<string | null>(null);
  const [explorerOpen, setExplorerOpen] = useState<boolean>(false);
  const [workspaceRefreshSignal, setWorkspaceRefreshSignal] =
    useState<number>(0);
  const [permissionMode, setPermissionMode] = useState<PermissionMode>("edit");
  const [showChatConfigModal, setShowChatConfigModal] = useState(false);
  const initialPrefs = useRef(readStoredChatPrefs()).current;
  const [thinkingEnabled, setThinkingEnabled] = useState<boolean>(
    initialPrefs.thinkingEnabled
  );
  const [toolsEnabled, setToolsEnabled] = useState<boolean>(
    initialPrefs.toolsEnabled
  );
  const [webEnabled, setWebEnabled] = useState<boolean>(
    initialPrefs.webEnabled
  );
  const [terminalEnabled, setTerminalEnabled] = useState<boolean>(
    initialPrefs.terminalEnabled
  );

  const [input, setInput] = useState<string>(() => readStoredDraft(null));
  const [attachments, setAttachments] = useState<AttachmentPayload[]>([]);
  const [imageAttachments, setImageAttachments] = useState<
    StoredImageAttachment[]
  >([]);
  const [readingAttachment, setReadingAttachment] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [compactingContext, setCompactingContext] = useState(false);
  const [dismissedWarningAt, setDismissedWarningAt] = useState<number | null>(
    null
  );
  const [liveDraft, setLiveDraft] = useState<StreamUpdate | null>(null);
  const [liveToolEvents, setLiveToolEvents] = useState<ToolEventRecord[]>([]);
  const [pendingApproval, setPendingApproval] =
    useState<PendingToolApproval | null>(null);
  const [hitRoundLimit, setHitRoundLimit] = useState(false);
  const [toolsFallbackWarning, setToolsFallbackWarning] = useState(false);
  const [lastCheckpoint, setLastCheckpoint] = useState<TurnCheckpoint | null>(
    null
  );
  const [restoringCheckpoint, setRestoringCheckpoint] = useState(false);
  const [contextOverflow, setContextOverflow] = useState<{
    neededTokens: number | null;
    availableTokens: number | null;
    suggestedCtx: number;
    conversationId: string;
    historyMessages: ChatMessage[];
  } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const shouldAutoScrollRef = useRef<boolean>(true);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  async function loadConversations(selectId?: string | null) {
    try {
      const list = await tauriApi.listConversations();
      setConversations(list);

      const targetId =
        selectId !== undefined
          ? selectId
          : activeConvId && list.some((c) => c.id === activeConvId)
            ? activeConvId
            : list[0]?.id ?? null;

      setActiveConvId(targetId);
      setInput(readStoredDraft(targetId));
      if (targetId) {
        const conv = list.find((c) => c.id === targetId);
        if (conv) {
          setProfileId(conv.profileId || "balanced");
          setCustomSystemPrompt(conv.systemPrompt || "");
          setWorkspaceDir(conv.workspaceDir ?? null);
          setExplorerOpen(Boolean(conv.workspaceDir));
          setPermissionMode(
            conv.permissionMode === "plan" || conv.permissionMode === "yolo"
              ? conv.permissionMode
              : "edit"
          );
        }
        const msgs = await tauriApi.getConversationMessages(targetId);
        setMessages(msgs);
      } else {
        setMessages([]);
      }
    } catch (err) {
      onError(String(err));
    } finally {
      setLoadingHistory(false);
    }
  }

  useEffect(() => {
    loadConversations();
  }, []);

  function handleMessagesScroll() {
    const el = messagesContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom <= 80;
  }

  useEffect(() => {
    if (!shouldAutoScrollRef.current) return;
    const el = messagesContainerRef.current;
    if (el && liveDraft) {
      // Durante streaming, ajuste direto evita brigar com o scroll do usuário
      el.scrollTop = el.scrollHeight;
    } else {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, liveDraft?.content, liveDraft?.reasoning]);

  useEffect(() => {
    if (!showChatConfigModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowChatConfigModal(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showChatConfigModal]);

  // Persiste preferências de configuração do Chat
  useEffect(() => {
    try {
      localStorage.setItem(
        CHAT_PREFS_STORAGE_KEY,
        JSON.stringify({
          thinkingEnabled,
          toolsEnabled,
          webEnabled,
          terminalEnabled,
        })
      );
    } catch {
      // ignore
    }
  }, [thinkingEnabled, toolsEnabled, webEnabled, terminalEnabled]);

  // Persiste o rascunho digitado para a conversa ativa
  useEffect(() => {
    writeStoredDraft(activeConvId, input);
  }, [activeConvId, input]);

  // Auto-resize da textarea (garante altura mínima sem cortar placeholder)
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const nextHeight = Math.max(46, Math.min(el.scrollHeight, 180));
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > 180 ? "auto" : "hidden";
  }, [input]);

  async function handleSelectConversation(conv: Conversation) {
    if (streaming || compactingContext) return;
    writeStoredDraft(activeConvId, input);
    setActiveConvId(conv.id);
    setInput(readStoredDraft(conv.id));
    setDismissedWarningAt(null);
    setContextOverflow(null);
    setProfileId(conv.profileId || "balanced");
    setCustomSystemPrompt(conv.systemPrompt || "");
    setWorkspaceDir(conv.workspaceDir ?? null);
    setExplorerOpen(Boolean(conv.workspaceDir));
    setPermissionMode(
      conv.permissionMode === "plan" || conv.permissionMode === "yolo"
        ? conv.permissionMode
        : "edit"
    );
    try {
      const msgs = await tauriApi.getConversationMessages(conv.id);
      setMessages(msgs);
    } catch (err) {
      onError(String(err));
    }
  }

  async function handleNewConversation() {
    if (streaming) return;
    try {
      const created = await tauriApi.createConversation({
        title: "Nova conversa",
        modelName: engine?.loadedModelName ?? null,
        profileId,
        systemPrompt: customSystemPrompt,
        workspaceDir,
        permissionMode,
      });
      await loadConversations(created.id);
      textareaRef.current?.focus();
    } catch (err) {
      onError(String(err));
    }
  }

  async function handleDeleteConversation(id: string) {
    if (streaming) return;
    try {
      await tauriApi.deleteConversation(id);
      const nextId = activeConvId === id ? undefined : activeConvId;
      await loadConversations(nextId);
    } catch (err) {
      onError(String(err));
    }
  }

  async function handleCommitRename(id: string) {
    const trimmed = editingTitle.trim();
    setEditingConvId(null);
    if (!trimmed) return;
    try {
      await tauriApi.renameConversation(id, trimmed);
      setConversations((prev) =>
        prev.map((c) => (c.id === id ? { ...c, title: trimmed } : c))
      );
    } catch (err) {
      onError(String(err));
    }
  }

  async function handleChangeProfile(newProfileId: string) {
    setProfileId(newProfileId);
    if (activeConvId) {
      await tauriApi
        .updateConversationSettings(
          activeConvId,
          newProfileId,
          customSystemPrompt
        )
        .catch(() => {});
    }
  }

  async function handleSaveInstructions(newPrompt: string) {
    setCustomSystemPrompt(newPrompt);
    if (activeConvId) {
      await tauriApi
        .updateConversationSettings(activeConvId, profileId, newPrompt)
        .catch(() => {});
    }
  }

  async function handleChangePermissionMode(mode: PermissionMode) {
    if (streaming) return;
    setPermissionMode(mode);
    if (activeConvId) {
      await tauriApi
        .setConversationPermissionMode(activeConvId, mode)
        .catch(() => {});
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConvId ? { ...c, permissionMode: mode } : c
        )
      );
    }
  }

  async function handlePickWorkspaceFolder() {
    if (streaming) return;
    try {
      const picked = await open({
        directory: true,
        multiple: false,
        title: "Escolha a pasta local que o assistente pode consultar",
      });
      if (!picked || Array.isArray(picked)) return;
      setWorkspaceDir(picked);
      setExplorerOpen(true);
      if (activeConvId) {
        await tauriApi
          .setConversationWorkspace(activeConvId, picked)
          .catch(() => {});
        setConversations((prev) =>
          prev.map((c) =>
            c.id === activeConvId ? { ...c, workspaceDir: picked } : c
          )
        );
      }
    } catch (err) {
      onError(String(err));
    }
  }

  async function handleClearWorkspaceFolder() {
    if (streaming) return;
    setWorkspaceDir(null);
    setExplorerOpen(false);
    if (activeConvId) {
      await tauriApi
        .setConversationWorkspace(activeConvId, null)
        .catch(() => {});
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConvId ? { ...c, workspaceDir: null } : c
        )
      );
    }
  }

  async function handleClearContext() {
    if (!activeConvId || streaming || compactingContext) return;
    const { activeMessages, summaryFromReset } = getActiveContextSlice(messages);
    if (activeMessages.length === 0 && !summaryFromReset) return;

    setContextOverflow(null);
    setDismissedWarningAt(null);

    try {
      const marker = await tauriApi.addChatMessage({
        conversationId: activeConvId,
        role: "context_reset",
        content: "",
        modelName: engine?.loadedModelName ?? null,
      });
      setMessages((prev) => [...prev, marker]);
    } catch (err) {
      onError(String(err));
    }
  }

  async function handleSummarizeAndClearContext() {
    if (
      !activeConvId ||
      !engine?.serverRunning ||
      !engine.serverUrl ||
      streaming ||
      compactingContext
    ) {
      return;
    }

    const { activeMessages, summaryFromReset } = getActiveContextSlice(messages);
    if (activeMessages.length === 0) return;

    setCompactingContext(true);
    setContextOverflow(null);

    const controller = new AbortController();
    try {
      const transcript = activeMessages
        .map((m) => {
          const who = m.role === "user" ? "Usuário" : "Assistente";
          const clean =
            m.role === "user" ? parseUserAttachments(m.content).body : m.content;
          return `${who}: ${clean.slice(0, 1800)}`;
        })
        .join("\n\n");

      const promptParts = [
        summaryFromReset
          ? `Resumo anterior da conversa:\n${summaryFromReset}\n\n`
          : "",
        `Conversa recente:\n${transcript}\n\n`,
        "Crie um resumo curto e objetivo em português (máximo 150 palavras, em tópicos) com os pontos principais, decisões e contexto importante para continuar esta conversa do zero sem perder o assunto.",
      ].join("");

      const res = await streamChatCompletion({
        serverUrl: engine.serverUrl,
        apiKey: engine.apiKey,
        messages: [
          {
            role: "system",
            content:
              "Você resume conversas de forma extremamente concisa e fiel em português do Brasil.",
          },
          { role: "user", content: promptParts },
        ],
        temperature: 0.2,
        topP: 0.9,
        signal: controller.signal,
        onUpdate: () => {},
      });

      const summaryText = res.content.trim();
      const marker = await tauriApi.addChatMessage({
        conversationId: activeConvId,
        role: "context_reset",
        content: summaryText,
        modelName: engine.loadedModelName ?? null,
      });
      setMessages((prev) => [...prev, marker]);
      setDismissedWarningAt(null);
    } catch (err) {
      onError(
        `Não foi possível resumir automaticamente (${String(err)}). Você pode clicar em "Limpar contexto" para zerar diretamente.`
      );
    } finally {
      setCompactingContext(false);
    }
  }

  function handleStopGeneration() {
    if (pendingApproval) {
      pendingApproval.resolve(false);
      setPendingApproval(null);
    }
    abortRef.current?.abort();
  }

  async function handleAttachFiles() {
    if (streaming || readingAttachment) return;
    try {
      const picked = await open({
        multiple: true,
        title: "Anexar documentos ou arquivos de código",
        filters: [
          {
            name: "Documentos e Código",
            extensions: [
              "pdf",
              "txt",
              "md",
              "csv",
              "json",
              "xml",
              "html",
              "log",
              "yaml",
              "yml",
              "toml",
              "js",
              "jsx",
              "ts",
              "tsx",
              "py",
              "rs",
              "java",
              "c",
              "cpp",
              "cs",
              "go",
              "sql",
              "css",
            ],
          },
        ],
      });
      if (!picked) return;
      const paths = Array.isArray(picked) ? picked : [picked];
      if (paths.length === 0) return;

      setReadingAttachment(true);
      const effectiveCtx = engine?.activeCtxSize ?? ctxSize;
      // Permite anexos proporcionais à memória escolhida (até 160K caracteres em 64K)
      const dynamicMaxChars = Math.min(
        160000,
        Math.max(24000, Math.round(effectiveCtx * 3.0))
      );
      const loaded: AttachmentPayload[] = [];
      for (const p of paths) {
        try {
          const item = await tauriApi.readAttachmentFile(p, dynamicMaxChars);
          loaded.push(item);
        } catch (err) {
          onError(String(err));
        }
      }
      if (loaded.length > 0) {
        setAttachments((prev) => {
          const existing = new Set(prev.map((a) => a.path));
          return [...prev, ...loaded.filter((l) => !existing.has(l.path))];
        });
      }
    } catch (err) {
      onError(String(err));
    } finally {
      setReadingAttachment(false);
    }
  }

  async function handleAttachImages() {
    if (streaming || readingAttachment) return;
    if (!engine?.visionSupported) {
      onError(
        "O modelo ativo no momento é apenas texto. Para enviar imagens, ligue um modelo com selo Visão (como Gemma 3 Visão ou Qwen 2.5 Visão) na aba Modelos."
      );
      return;
    }

    try {
      const picked = await open({
        multiple: true,
        title: "Selecionar imagens",
        filters: [
          {
            name: "Imagens",
            extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp"],
          },
        ],
      });
      if (!picked) return;
      const paths = Array.isArray(picked) ? picked : [picked];
      if (paths.length === 0) return;

      setReadingAttachment(true);
      const loaded: StoredImageAttachment[] = [];
      for (const p of paths) {
        try {
          const item: ImageAttachmentPayload = await tauriApi.readImageFile(p);
          loaded.push({ fileName: item.fileName, dataUrl: item.dataUrl });
        } catch (err) {
          onError(String(err));
        }
      }
      if (loaded.length > 0) {
        setImageAttachments((prev) => [...prev, ...loaded].slice(0, 6));
      }
    } catch (err) {
      onError(String(err));
    } finally {
      setReadingAttachment(false);
    }
  }

  async function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const items = Array.from(e.clipboardData?.items ?? []);
    const imageItems = items.filter((it) => it.type.startsWith("image/"));
    if (imageItems.length === 0) return;

    e.preventDefault();
    if (!engine?.visionSupported) {
      onError(
        "O modelo ativo é apenas texto. Ligue um modelo com selo Visão na aba Modelos para colar prints e imagens."
      );
      return;
    }

    setReadingAttachment(true);
    try {
      const added: StoredImageAttachment[] = [];
      for (let i = 0; i < imageItems.length; i++) {
        const file = imageItems[i].getAsFile();
        if (!file) continue;
        const dataUrl = await compressImageBlobToDataUrl(file);
        added.push({
          fileName: file.name || `print-${Date.now()}-${i + 1}.png`,
          dataUrl,
        });
      }
      if (added.length > 0) {
        setImageAttachments((prev) => [...prev, ...added].slice(0, 6));
      }
    } catch (err) {
      onError(String(err));
    } finally {
      setReadingAttachment(false);
    }
  }

  async function handleDropImage(e: DragEvent<HTMLDivElement>) {
    const files = Array.from(e.dataTransfer?.files ?? []).filter((f) =>
      f.type.startsWith("image/")
    );
    if (files.length === 0) return;
    e.preventDefault();

    if (!engine?.visionSupported) {
      onError(
        "O modelo ativo é apenas texto. Ligue um modelo com selo Visão na aba Modelos para enviar imagens."
      );
      return;
    }

    setReadingAttachment(true);
    try {
      const added: StoredImageAttachment[] = [];
      for (const file of files) {
        const dataUrl = await compressImageBlobToDataUrl(file);
        added.push({ fileName: file.name, dataUrl });
      }
      if (added.length > 0) {
        setImageAttachments((prev) => [...prev, ...added].slice(0, 6));
      }
    } catch (err) {
      onError(String(err));
    } finally {
      setReadingAttachment(false);
    }
  }

  async function runAssistantCompletion(
    targetEngine: EngineStatus,
    convId: string,
    historyMessages: ChatMessage[]
  ) {
    if (!targetEngine.serverRunning || !targetEngine.serverUrl) {
      onError("O assistente não está ativo no momento.");
      return;
    }

    setContextOverflow(null);
    setHitRoundLimit(false);
    setToolsFallbackWarning(false);
    setLastCheckpoint(null);
    const { activeMessages, summaryFromReset } =
      getActiveContextSlice(historyMessages);

    const profile = getProfileById(profileId, lang);
    const baseSystemPrompt =
      customSystemPrompt.trim() || profile.defaultSystemPrompt;
    const workspaceHint = workspaceDir
      ? permissionMode === "plan"
        ? `\n\nVocê tem acesso SOMENTE LEITURA à pasta local "${folderBaseName(workspaceDir)}". Use list_workspace_files, search_in_workspace e read_workspace_file para investigar o projeto e montar o plano.`
        : `\n\nVocê tem acesso autorizado à pasta local "${folderBaseName(workspaceDir)}". Use list_workspace_files, search_in_workspace e read_workspace_file para ler arquivos, e edit_workspace_file ou save_workspace_file para editar e criar arquivos dentro desta pasta.`
      : "";
    const permissionHint =
      permissionMode === "plan"
        ? "\n\n[MODO PLANO — SOMENTE LEITURA] NÃO edite nem crie arquivos e NÃO tente rodar comandos no terminal. Analise o pedido (e os arquivos da pasta se houver) e entregue um plano claro e estruturado passo a passo (objetivo, arquivos envolvidos, etapas e riscos). Aguarde o usuário mudar para o Modo Editar ou YOLO para executar."
        : permissionMode === "yolo"
          ? "\n\n[MODO YOLO — AUTONOMIA TOTAL] Você tem permissão total para executar o plano ou pedido diretamente: editar/criar arquivos na pasta vinculada, rodar comandos no PowerShell (run_terminal_command), instalar skills e usar plugins sem precisar pedir confirmação."
          : "\n\n[MODO EDITAR] Leia qualquer plano já definido nesta conversa (ou o pedido atual do usuário) e execute diretamente editando e criando arquivos na pasta vinculada usando as ferramentas `edit_workspace_file` e `save_workspace_file` (que já cria subpastas automaticamente, ex.: `docs/plano.md`). NÃO responda com instruções manuais ou comandos de terminal como `mkdir`, `touch`, `cat` ou `code` para o usuário executar; chame `save_workspace_file` ou `edit_workspace_file` diretamente.";

    const summaryHint = summaryFromReset
      ? `\n\nResumo do contexto anterior desta conversa:\n${summaryFromReset}`
      : "";

    // Skills fixas (alwaysActive) + skill invocada via /atalho na última mensagem do usuário
    const enabledSkills = skills.filter((s) => s.enabled);
    const activeSkillsForTurn: SkillItem[] = enabledSkills.filter(
      (s) => s.alwaysActive
    );

    const lastUserMsg = [...activeMessages]
      .reverse()
      .find((m) => m.role === "user");
    if (lastUserMsg) {
      const cleanBody = parseUserAttachments(lastUserMsg.content).body.trim();
      const slashMatch = cleanBody.match(/^\/([a-zA-Z0-9_-]+)/);
      if (slashMatch) {
        const trig = slashMatch[1].toLowerCase();
        const matchedSkill = enabledSkills.find(
          (s) => s.trigger.toLowerCase() === trig
        );
        if (
          matchedSkill &&
          !activeSkillsForTurn.some((s) => s.id === matchedSkill.id)
        ) {
          activeSkillsForTurn.push(matchedSkill);
        }
      }
    }

    const skillsHint =
      activeSkillsForTurn.length > 0
        ? "\n\n" +
          activeSkillsForTurn
            .map(
              (sk) =>
                `[Skill ativa: ${sk.name} (/${sk.trigger})]\n${sk.instructions}`
            )
            .join("\n\n")
        : "";

    const hasThinkingSkillExplicit = activeSkillsForTurn.some(
      (s) => s.id === "thinking" || s.trigger === "pensar" || s.id === "find-skills"
    );

    const thinkingFindSkillsHint =
      thinkingEnabled && !hasThinkingSkillExplicit
        ? "\n\n[Modo Thinking ativo] Se durante o raciocínio você identificar que uma skill especializada do ecossistema skills.sh ajudaria muito nesta tarefa (ou se o usuário pedir para encontrar/instalar uma skill), você pode usar `find_skills` e `install_skill_from_registry` para buscar e instalar a skill agora e aplicá-la imediatamente."
        : "";

    const effectiveTerminalEnabled =
      permissionMode !== "plan" &&
      (terminalEnabled || permissionMode === "yolo");

    const terminalHint = effectiveTerminalEnabled
      ? "\n\n[Terminal Windows ativo] Você pode usar `run_terminal_command` com comandos PowerShell 5.1 (use `;` em vez de `&&`, prefira cmdlets como `Get-ChildItem`, `Select-String`, `git`, `npm`, `cargo`, `python`)."
      : "";

    let projectInstructionsHint = "";
    if (workspaceDir) {
      for (const candidate of ["AGENTS.md", "LOKAL.md"]) {
        try {
          const doc = await tauriApi.readWorkspaceTextFile(
            workspaceDir,
            candidate
          );
          if (doc?.content?.trim()) {
            const clipped = doc.content.trim().slice(0, 4000);
            projectInstructionsHint = `\n\n[Instruções do projeto (${candidate})]\n${clipped}`;
            break;
          }
        } catch {
          // Arquivo opcional não encontrado
        }
      }
    }

    const effectiveSystemPrompt = `${baseSystemPrompt}${permissionHint}${workspaceHint}${projectInstructionsHint}${summaryHint}${skillsHint}${thinkingFindSkillsHint}${terminalHint}`;

    const includeSkillRegistry = thinkingEnabled || hasThinkingSkillExplicit;
    const { definitions: activeTools, pluginBindings } = getToolsForSession(
      toolsEnabled,
      webEnabled,
      Boolean(workspaceDir),
      plugins,
      includeSkillRegistry,
      effectiveTerminalEnabled,
      permissionMode
    );

    const workingMessages: StreamChatMessage[] = [
      { role: "system", content: effectiveSystemPrompt },
      ...activeMessages.map((m): StreamChatMessage => {
        if (m.role === "user") {
          const imgs = parseStoredImages(m.imagesJson);
          if (imgs.length > 0 && targetEngine.visionSupported) {
            const parts: UserContentPart[] = imgs.map((img) => ({
              type: "image_url",
              image_url: { url: img.dataUrl },
            }));
            parts.push({ type: "text", text: m.content });
            return { role: "user", content: parts };
          }
          return { role: "user", content: m.content };
        }
        return { role: "assistant", content: m.content };
      }),
    ];

    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);

    const executedToolEvents: ToolEventRecord[] = [];
    setLiveToolEvents([]);

    let latestUpdate: StreamUpdate = {
      content: "",
      reasoning: "",
      isThinking: false,
      toolCalls: [],
      tokensPerSec: null,
      completionTokens: null,
      promptTokens: null,
    };
    let accumulatedReasoning = "";
    const turnSnapshots = new Map<string, SnapshotFile>();
    setLiveDraft(latestUpdate);

    try {
      const MAX_TOOL_ROUNDS = 25;
      let completedNormally = false;
      const effectiveCtxLimit = targetEngine.activeCtxSize ?? ctxSize;

      const compactOlderToolOutputs = (keepRecent = 4): number => {
        const toolIndices: number[] = [];
        for (let i = 0; i < workingMessages.length; i++) {
          if (workingMessages[i].role === "tool") {
            toolIndices.push(i);
          }
        }
        const cutoff = Math.max(0, toolIndices.length - keepRecent);
        let count = 0;
        for (let k = 0; k < cutoff; k++) {
          const msg = workingMessages[toolIndices[k]];
          if (
            msg.role === "tool" &&
            msg.content.length > 600 &&
            !msg.content.startsWith("[Saída compactada")
          ) {
            msg.content = `[Saída compactada de ${msg.name ?? "ferramenta"} para economizar contexto (${msg.content.length} chars originais)]`;
            count++;
          }
        }
        return count;
      };

      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        if (controller.signal.aborted) {
          completedNormally = true;
          break;
        }

        if (
          round >= 2 &&
          latestUpdate.promptTokens &&
          effectiveCtxLimit > 0 &&
          latestUpdate.promptTokens >= effectiveCtxLimit * 0.72
        ) {
          compactOlderToolOutputs(4);
        }

        const runStreamRound = () =>
          streamChatCompletion({
            serverUrl: targetEngine.serverUrl!,
            apiKey: targetEngine.apiKey,
            messages: workingMessages,
            tools: activeTools.length > 0 ? activeTools : undefined,
            enableThinking: thinkingEnabled || hasThinkingSkillExplicit,
            temperature: profile.temperature,
            topP: profile.topP,
            signal: controller.signal,
            onUpdate: (upd) => {
              latestUpdate = upd;
              setLiveDraft(upd);
            },
            onToolsFallback: () => {
              setToolsFallbackWarning(true);
            },
          });

        try {
          latestUpdate = await runStreamRound();
        } catch (roundErr) {
          if (
            roundErr instanceof ContextSizeExceededError &&
            round > 0 &&
            compactOlderToolOutputs(2) > 0
          ) {
            latestUpdate = await runStreamRound();
          } else {
            throw roundErr;
          }
        }

        if (latestUpdate.reasoning.trim()) {
          accumulatedReasoning = [
            accumulatedReasoning,
            latestUpdate.reasoning.trim(),
          ]
            .filter(Boolean)
            .join("\n\n");
        }

        // Se o modelo não pediu nenhuma ferramenta, terminamos!
        if (
          latestUpdate.toolCalls.length === 0 ||
          controller.signal.aborted
        ) {
          completedNormally = true;
          break;
        }

        // Registra a solicitação do assistente no contexto da rodada
        workingMessages.push({
          role: "assistant",
          content: latestUpdate.content.trim() ? latestUpdate.content : null,
          tool_calls: latestUpdate.toolCalls,
        });

        // Executa cada ferramenta solicitada no backend Rust (nativa ou plugin)
        for (const tc of latestUpdate.toolCalls) {
          if (controller.signal.aborted) break;

          const pluginBinding = pluginBindings[tc.function.name];
          const runningLabel = pluginBinding
            ? `Executando plugin ${pluginBinding.pluginName}...`
            : formatToolRunningLabel(tc.function.name, tc.function.arguments);

          const runningRec: ToolEventRecord = {
            id: tc.id,
            toolName: tc.function.name,
            label: runningLabel,
            summary: "",
            ok: true,
            running: true,
          };
          executedToolEvents.push(runningRec);
          setLiveToolEvents([...executedToolEvents]);

          let approved = false;
          const isWriteFileTool =
            tc.function.name === "save_workspace_file" ||
            tc.function.name === "edit_workspace_file";

          if (permissionMode === "yolo") {
            // Modo YOLO: aprova tudo automaticamente sem interromper o usuário
            approved = true;
          } else if (tc.function.name === "install_skill_from_registry") {
            // Permitido inclusive no Modo Plano (com confirmação do usuário)
            let source = "";
            let skillId = "";
            try {
              const parsedArgs = JSON.parse(tc.function.arguments || "{}");
              source = String(parsedArgs.source ?? "");
              skillId = String(parsedArgs.skill_id ?? "");
            } catch {
              // fallback
            }

            approved = await new Promise<boolean>((resolve) => {
              setPendingApproval({
                title: `O assistente encontrou e quer instalar a skill "${skillId}"`,
                subtitle: `Origem: ${source} · https://skills.sh/${source}/${skillId}`,
                preview: `Ao aprovar, o arquivo SKILL.md oficial será baixado do GitHub (${source}) para sua biblioteca de Skills e aplicado imediatamente nesta resposta.`,
                confirmLabel: "Instalar e usar agora",
                resolve,
              });
            });
            setPendingApproval(null);
          } else if (permissionMode === "plan") {
            // Modo Plano: bloqueia estritamente edição/criação de arquivos, terminal e plugins de escrita
            approved = false;
          } else if (isWriteFileTool) {
            // Modo Editar: exibe diff visual antes de aplicar alteração na pasta
            let parsedArgs: Record<string, unknown> | null = null;
            try {
              parsedArgs = JSON.parse(tc.function.arguments || "{}");
            } catch {
              parsedArgs = null;
            }

            if (!parsedArgs || typeof parsedArgs !== "object") {
              // JSON inválido: deixa execute_tool devolver erro estruturado ao modelo
              approved = true;
            } else {
              const relPath = String(parsedArgs.relative_path ?? "").trim();
              let diffLines: DiffLine[] | undefined;
              let previewText = tc.function.arguments || "{}";

              if (tc.function.name === "edit_workspace_file") {
                const targetTxt = String(parsedArgs.target_text ?? "");
                const replaceTxt = String(parsedArgs.replacement_text ?? "");
                if (targetTxt || replaceTxt) {
                  diffLines = [
                    ...targetTxt
                      .split(/\r?\n/)
                      .map((text): DiffLine => ({ type: "remove", text })),
                    ...replaceTxt
                      .split(/\r?\n/)
                      .map((text): DiffLine => ({ type: "add", text })),
                  ].slice(0, 120);
                }
                previewText = replaceTxt || targetTxt || previewText;
              } else if (tc.function.name === "save_workspace_file") {
                const newContent = String(parsedArgs.content ?? "");
                let oldContent = "";
                if (workspaceDir && relPath) {
                  try {
                    const existing = await tauriApi.readWorkspaceTextFile(
                      workspaceDir,
                      relPath
                    );
                    oldContent = existing.content;
                  } catch {
                    // Arquivo novo
                  }
                }
                diffLines = oldContent
                  ? buildSimpleDiffLines(oldContent, newContent)
                  : newContent
                      .split(/\r?\n/)
                      .slice(0, 80)
                      .map((text): DiffLine => ({ type: "add", text }));
                previewText = newContent;
              }

              approved = await new Promise<boolean>((resolve) => {
                setPendingApproval({
                  title:
                    tc.function.name === "edit_workspace_file"
                      ? "O assistente quer editar um arquivo"
                      : "O assistente quer salvar um arquivo",
                  subtitle: relPath || "(caminho não informado)",
                  preview: previewText,
                  diffLines,
                  confirmLabel: "Aplicar alteração",
                  resolve,
                });
              });
              setPendingApproval(null);
            }
          } else if (tc.function.name === "run_terminal_command") {
            let cmdStr = "";
            let cwdStr = workspaceDir || "Pasta do usuário";
            try {
              const parsedArgs = JSON.parse(tc.function.arguments || "{}");
              cmdStr = String(parsedArgs.command ?? "");
              if (
                typeof parsedArgs.working_directory === "string" &&
                parsedArgs.working_directory.trim()
              ) {
                cwdStr = parsedArgs.working_directory.trim();
              }
            } catch {
              // fallback
            }

            const risky = isPotentiallyDangerousCommand(cmdStr);
            approved = await new Promise<boolean>((resolve) => {
              setPendingApproval({
                title:
                  "O assistente quer executar um comando no Terminal (PowerShell)",
                subtitle: `Pasta: ${cwdStr}`,
                preview: cmdStr || "(comando vazio)",
                confirmLabel: risky
                  ? "Executar mesmo assim"
                  : "Executar comando",
                dangerWarning: risky
                  ? "Atenção: este comando pode apagar ou modificar arquivos/configurações do Windows. Revise com cuidado antes de aprovar."
                  : undefined,
                resolve,
              });
            });
            setPendingApproval(null);
          } else if (pluginBinding?.requiresApproval) {
            approved = await new Promise<boolean>((resolve) => {
              setPendingApproval({
                title: `O assistente quer executar o plugin "${pluginBinding.pluginName}"`,
                subtitle: `Ação: ${pluginBinding.actualToolName} (${pluginBinding.pluginKind})`,
                preview: tc.function.arguments || "{}",
                confirmLabel: "Permitir execução",
                resolve,
              });
            });
            setPendingApproval(null);
          }

          if (controller.signal.aborted) break;

          if (isWriteFileTool && approved && workspaceDir) {
            try {
              const parsedForSnap = JSON.parse(tc.function.arguments || "{}");
              const relForSnap = String(
                parsedForSnap?.relative_path ?? ""
              ).trim();
              if (relForSnap && !turnSnapshots.has(relForSnap)) {
                try {
                  const existing = await tauriApi.readWorkspaceTextFile(
                    workspaceDir,
                    relForSnap
                  );
                  turnSnapshots.set(relForSnap, {
                    relativePath: relForSnap,
                    existed: true,
                    previousContent: existing.content,
                  });
                } catch {
                  turnSnapshots.set(relForSnap, {
                    relativePath: relForSnap,
                    existed: false,
                    previousContent: "",
                  });
                }
              }
            } catch {
              // Ignora se JSON for inválido; execute_tool devolverá erro estruturado
            }
          }

          const isRegistryTool =
            tc.function.name === "find_skills" ||
            tc.function.name === "install_skill_from_registry";

          let res;
          try {
            res = isRegistryTool
              ? await tauriApi.executeRegistryTool(
                  tc.function.name,
                  tc.function.arguments,
                  approved || tc.function.name === "find_skills"
                )
              : pluginBinding
                ? await tauriApi.executePluginTool(
                    pluginBinding.pluginId,
                    pluginBinding.actualToolName,
                    tc.function.arguments,
                    approved || !pluginBinding.requiresApproval
                  )
                : await tauriApi.executeTool(
                    tc.function.name,
                    tc.function.arguments,
                    webEnabled,
                    effectiveTerminalEnabled,
                    workspaceDir,
                    approved
                  );
          } catch (toolErr) {
            res = {
              ok: false,
              toolName: tc.function.name,
              displayLabel: `Falha em ${tc.function.name}`,
              summary: "Erro ao executar ferramenta.",
              output: `Erro ao executar '${tc.function.name}': ${String(toolErr)}. Verifique os parâmetros e tente novamente.`,
            };
          }

          if (
            tc.function.name === "install_skill_from_registry" &&
            res.ok
          ) {
            await onRefreshExtensions().catch(() => {});
          }

          if (
            tc.function.name === "save_workspace_file" ||
            tc.function.name === "edit_workspace_file" ||
            tc.function.name === "run_terminal_command"
          ) {
            setWorkspaceRefreshSignal((n) => n + 1);
          }

          let outputPreview: string | undefined;
          if (tc.function.name === "run_terminal_command") {
            try {
              const parsedOut = JSON.parse(res.output);
              const pieces = [
                parsedOut.stdout ? String(parsedOut.stdout) : "",
                parsedOut.stderr ? `[stderr]\n${String(parsedOut.stderr)}` : "",
              ].filter(Boolean);
              if (pieces.length > 0) {
                outputPreview = pieces.join("\n\n").slice(0, 4000);
              }
            } catch {
              outputPreview = res.output.slice(0, 2000);
            }
          }

          const idx = executedToolEvents.findIndex((e) => e.id === tc.id);
          if (idx !== -1) {
            executedToolEvents[idx] = {
              id: tc.id,
              toolName: res.toolName,
              label: res.displayLabel,
              summary: res.summary,
              ok: res.ok,
              running: false,
              outputPreview,
            };
            setLiveToolEvents([...executedToolEvents]);
          }

          workingMessages.push({
            role: "tool",
            tool_call_id: tc.id,
            name: tc.function.name,
            content: res.output,
          });
        }

        // Reseta rascunho de texto para a resposta final pós-ferramentas
        setLiveDraft({
          content: "",
          reasoning: "",
          isThinking: false,
          toolCalls: [],
          tokensPerSec: latestUpdate.tokensPerSec,
          completionTokens: latestUpdate.completionTokens,
          promptTokens: latestUpdate.promptTokens,
        });
      }

      if (!completedNormally && !controller.signal.aborted) {
        setHitRoundLimit(true);
      }
    } catch (err) {
      const isAbort =
        err instanceof DOMException && err.name === "AbortError";
      if (err instanceof ContextSizeExceededError) {
        const curCtx =
          err.availableTokens ?? targetEngine.activeCtxSize ?? ctxSize;
        const suggested = pickNextContextSize(err.neededTokens, curCtx);
        setContextOverflow({
          neededTokens: err.neededTokens,
          availableTokens: curCtx,
          suggestedCtx: suggested,
          conversationId: convId,
          historyMessages,
        });
      } else if (!isAbort) {
        onError(String(err));
      }
    } finally {
      abortRef.current = null;
      setStreaming(false);
      setLiveDraft(null);
      setLiveToolEvents([]);

      if (turnSnapshots.size > 0 && workspaceDir) {
        setLastCheckpoint({
          workspaceDir,
          files: Array.from(turnSnapshots.values()),
        });
      }

      const finalReasoning =
        accumulatedReasoning.trim() || latestUpdate.reasoning.trim() || null;
      const finalToolEventsJson =
        executedToolEvents.length > 0
          ? JSON.stringify(
              executedToolEvents.map(({ running: _, ...rest }) => rest)
            )
          : null;

      // Salva resposta (mesmo parcial se o usuário clicou em Parar)
      if (
        latestUpdate.content.trim() ||
        finalReasoning ||
        executedToolEvents.length > 0
      ) {
        try {
          const savedAssistant = await tauriApi.addChatMessage({
            conversationId: convId,
            role: "assistant",
            content:
              latestUpdate.content.trim() ||
              "*(Geração interrompida antes da resposta final.)*",
            reasoning: finalReasoning,
            toolEvents: finalToolEventsJson,
            tokensPerSec: latestUpdate.tokensPerSec,
            completionTokens: latestUpdate.completionTokens,
            promptTokens: latestUpdate.promptTokens,
            modelName: targetEngine.loadedModelName ?? null,
          });
          setMessages((prev) => [...prev, savedAssistant]);
          const list = await tauriApi.listConversations();
          setConversations(list);
        } catch (err) {
          onError(String(err));
        }
      }
    }
  }

  async function handleExpandContextAndRetry() {
    if (!contextOverflow || reloadingContext || streaming) return;
    const { suggestedCtx, conversationId, historyMessages } = contextOverflow;
    const updatedEngine = await onChangeContext(suggestedCtx);
    if (updatedEngine?.serverRunning) {
      await runAssistantCompletion(
        updatedEngine,
        conversationId,
        historyMessages
      );
    }
  }

  async function handleSend(overridePrompt?: string) {
    const isOverride = typeof overridePrompt === "string";
    const trimmed = (isOverride ? overridePrompt : input).trim();
    if (
      (!trimmed && (isOverride || (attachments.length === 0 && imageAttachments.length === 0))) ||
      streaming
    ) {
      return;
    }

    if (!engine?.serverRunning || !engine.serverUrl) {
      onError("Ligue um assistente antes de enviar sua mensagem.");
      return;
    }

    shouldAutoScrollRef.current = true;

    if (imageAttachments.length > 0 && !engine.visionSupported) {
      onError(
        "O modelo ativo é apenas texto. Ligue um modelo com selo Visão na aba Modelos para enviar imagens."
      );
      return;
    }

    const userPrompt =
      trimmed ||
      (imageAttachments.length > 0
        ? "Descreva e analise esta imagem em detalhes."
        : "Analise os arquivos anexados e faça um resumo claro.");
    const fullUserContent = isOverride
      ? userPrompt
      : buildMessageWithAttachments(userPrompt, attachments);
    const imagesPayloadJson =
      !isOverride && imageAttachments.length > 0
        ? JSON.stringify(imageAttachments)
        : null;

    if (!isOverride) {
      setInput("");
      writeStoredDraft(activeConvId, "");
      setAttachments([]);
      setImageAttachments([]);
    }
    setContextOverflow(null);

    let convId = activeConvId;
    if (!convId) {
      try {
        const created = await tauriApi.createConversation({
          title: "Nova conversa",
          modelName: engine.loadedModelName ?? null,
          profileId,
          systemPrompt: customSystemPrompt,
          workspaceDir,
          permissionMode,
        });
        convId = created.id;
        setActiveConvId(convId);
      } catch (err) {
        onError(String(err));
        return;
      }
    }

    // Salva mensagem do usuário no SQLite
    let savedUserMsg: ChatMessage;
    try {
      savedUserMsg = await tauriApi.addChatMessage({
        conversationId: convId,
        role: "user",
        content: fullUserContent,
        imagesJson: imagesPayloadJson,
        modelName: engine.loadedModelName ?? null,
      });
    } catch (err) {
      onError(String(err));
      return;
    }

    const updatedMessages = [...messages, savedUserMsg];
    setMessages(updatedMessages);

    // Atualiza título automático na sidebar
    tauriApi
      .listConversations()
      .then((list) => setConversations(list))
      .catch(() => {});

    await runAssistantCompletion(engine, convId, updatedMessages);
  }

  // Calcula telemetria discreta apenas sobre o contexto ATIVO (após último divisor de limpeza)
  const { activeMessages, summaryFromReset } = getActiveContextSlice(messages);
  const lastAssistantMsg = [...activeMessages]
    .reverse()
    .find((m) => m.role === "assistant");

  const currentTps =
    liveDraft?.tokensPerSec ?? lastAssistantMsg?.tokensPerSec ?? null;

  const estimatedSummaryTokens = summaryFromReset
    ? Math.round(summaryFromReset.length / 3.8)
    : 0;

  const lastKnownTotalTokens =
    liveDraft &&
    liveDraft.promptTokens !== null &&
    liveDraft.completionTokens !== null
      ? liveDraft.promptTokens + liveDraft.completionTokens
      : activeMessages.length === 0
        ? estimatedSummaryTokens
        : lastAssistantMsg?.promptTokens != null &&
            lastAssistantMsg?.completionTokens != null
          ? lastAssistantMsg.promptTokens + lastAssistantMsg.completionTokens
          : estimatedSummaryTokens +
            Math.round(
              activeMessages.reduce(
                (acc, m) =>
                  acc +
                  (m.content.length + (m.reasoning?.length ?? 0)) / 3.8,
                0
              )
            );

  const effectiveCtxSize = engine?.activeCtxSize ?? ctxSize;
  const contextPercent = Math.min(
    100,
    Math.round((lastKnownTotalTokens / Math.max(effectiveCtxSize, 1)) * 100)
  );
  const hasActiveContext =
    activeMessages.length > 0 || summaryFromReset.length > 0;
  const isContextCritical = contextPercent >= 90;
  const showContext80Warning =
    !contextOverflow &&
    hasActiveContext &&
    contextPercent >= 80 &&
    (dismissedWarningAt === null ||
      (isContextCritical && dismissedWarningAt < 90));

  const filteredConversations = conversations.filter((c) =>
    c.title.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  const activeConversation = conversations.find((c) => c.id === activeConvId);

  // Autocomplete de /skills ao digitar "/" no início da mensagem
  const slashPrefixMatch = input.match(/^\/([a-zA-Z0-9_-]*)$/);
  const matchingSlashSkills =
    slashPrefixMatch !== null
      ? skills.filter(
          (s) =>
            s.enabled &&
            (s.trigger
              .toLowerCase()
              .includes(slashPrefixMatch[1].toLowerCase()) ||
              s.name.toLowerCase().includes(slashPrefixMatch[1].toLowerCase()))
        )
      : [];

  const activePluginCount = plugins.filter((p) => p.enabled).length;
  const activeSkillCount = skills.filter((s) => s.enabled).length;
  const enabledFeatureCount =
    (thinkingEnabled ? 1 : 0) +
    (toolsEnabled ? 1 : 0) +
    (webEnabled ? 1 : 0) +
    (terminalEnabled ? 1 : 0) +
    (customSystemPrompt.trim() ? 1 : 0);

  return (
    <div className="flex flex-1 min-h-0 overflow-hidden">
      {/* Sidebar de Histórico */}
      {sidebarOpen && (
        <aside className="w-72 shrink-0 border-r border-zinc-800/80 bg-zinc-950 flex flex-col min-h-0 overflow-hidden">
          <div className="p-3.5 space-y-2.5 border-b border-zinc-800/70">
            <button
              onClick={handleNewConversation}
              disabled={streaming}
              className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {t("chat.newChat")}
            </button>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar conversas..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-zinc-800 bg-zinc-900/70 text-xs text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1">
            {loadingHistory ? (
              <div className="flex items-center gap-2 text-xs text-zinc-500 p-3">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Carregando histórico...
              </div>
            ) : filteredConversations.length === 0 ? (
              <p className="text-xs text-zinc-500 p-3 text-center">
                {searchQuery
                  ? "Nenhuma conversa encontrada."
                  : "Suas conversas ficam salvas aqui, 100% no seu PC."}
              </p>
            ) : (
              filteredConversations.map((conv) => {
                const isActive = conv.id === activeConvId;
                const isEditing = conv.id === editingConvId;

                return (
                  <div
                    key={conv.id}
                    className={`group rounded-xl px-3 py-2 flex items-center gap-2 transition ${
                      isActive
                        ? "bg-zinc-800/90 text-white"
                        : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
                    }`}
                  >
                    <MessageSquare className="w-3.5 h-3.5 shrink-0 text-zinc-500" />

                    {isEditing ? (
                      <input
                        autoFocus
                        type="text"
                        value={editingTitle}
                        onChange={(e) => setEditingTitle(e.target.value)}
                        onBlur={() => handleCommitRename(conv.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleCommitRename(conv.id);
                          if (e.key === "Escape") setEditingConvId(null);
                        }}
                        className="flex-1 min-w-0 bg-zinc-950 border border-indigo-500 rounded px-1.5 py-0.5 text-xs text-white focus:outline-none"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleSelectConversation(conv)}
                        className="flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <div className="text-xs font-medium truncate">
                          {conv.title}
                        </div>
                        <div className="text-[10px] text-zinc-500 truncate mt-0.5">
                          {conv.messageCount}{" "}
                          {conv.messageCount === 1 ? "mensagem" : "mensagens"}
                        </div>
                      </button>
                    )}

                    {!isEditing && (
                      <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingConvId(conv.id);
                            setEditingTitle(conv.title);
                          }}
                          title="Renomear"
                          className="p-1 rounded hover:bg-zinc-700 text-zinc-400 hover:text-white cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteConversation(conv.id)}
                          title="Excluir conversa"
                          className="p-1 rounded hover:bg-zinc-700 text-zinc-400 hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </aside>
      )}

      {/* Área Principal do Chat */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-zinc-950">
        {/* Barra superior minimalista do Chat (arrastável para mover a janela) */}
        <div
          data-tauri-drag-region
          className={`h-12 shrink-0 border-b border-zinc-800/80 pl-4 flex items-center justify-between gap-3 bg-zinc-950 select-none transition-[padding] duration-150 ${
            workspaceDir && explorerOpen ? "pr-4" : "pr-[148px]"
          }`}
        >
          <div data-tauri-drag-region className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              title={sidebarOpen ? "Recolher histórico" : "Mostrar histórico"}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer shrink-0"
            >
              {sidebarOpen ? (
                <PanelLeftClose className="w-4 h-4" />
              ) : (
                <PanelLeftOpen className="w-4 h-4" />
              )}
            </button>
            <span
              data-tauri-drag-region
              className="text-xs font-medium text-zinc-300 truncate"
            >
              {activeConversation?.title ?? "Nova conversa"}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {permissionMode === "plan" && (
              <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30">
                <ClipboardList className="w-3 h-3" />
                Modo Plano (somente leitura)
              </span>
            )}
            {permissionMode === "yolo" && (
              <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/35">
                <Flame className="w-3 h-3" />
                Modo YOLO (sem confirmação)
              </span>
            )}
            {engine?.serverRunning && engine.visionSupported && (
              <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-fuchsia-500/15 text-fuchsia-300 border border-fuchsia-500/30">
                <Eye className="w-3 h-3" />
                Visão ativa
              </span>
            )}
            {workspaceDir && (
              <button
                type="button"
                onClick={() => setExplorerOpen((v) => !v)}
                title={explorerOpen ? "Ocultar Explorer" : "Abrir Explorer de arquivos"}
                className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-lg border transition cursor-pointer ${
                  explorerOpen
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                    : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:text-white"
                }`}
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Explorer
              </button>
            )}
          </div>
        </div>

        {/* Aviso amigável quando houve auto-recuperação de VRAM/RAM */}
        {engine?.serverRunning && engine.recoveryNote && (
          <div className="border-b border-amber-500/25 bg-amber-500/10 px-5 py-2 flex items-center gap-2 text-xs text-amber-200">
            <Info className="w-4 h-4 text-amber-400 shrink-0" />
            <span>{engine.recoveryNote}</span>
          </div>
        )}

        {/* Lista de Mensagens */}
        <div
          ref={messagesContainerRef}
          onScroll={handleMessagesScroll}
          className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-8 py-6"
        >
          <div className="max-w-3xl mx-auto space-y-5">
            {messages.length === 0 && !liveDraft ? (
              <div className="py-12 text-center space-y-6">
                <img
                  src="/lokal-logo.png"
                  alt="Lokal"
                  className="w-14 h-14 mx-auto rounded-2xl shadow-lg shadow-indigo-500/20 object-cover"
                />
                <div className="space-y-1.5">
                  <h2 className="text-xl font-semibold text-white">
                    {t("chat.emptyTitle")}
                  </h2>
                  <p className="text-sm text-zinc-400 max-w-md mx-auto">
                    {t("chat.emptySubtitle")}
                  </p>
                </div>

                {!engine?.serverRunning && (
                  <div className="max-w-md mx-auto rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
                    {t("chat.startEngineFirst")}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-w-xl mx-auto pt-2">
                  {starterPrompts.map((item) => (
                    <button
                      key={item.title}
                      type="button"
                      onClick={() => {
                        setInput(item.prompt);
                        textareaRef.current?.focus();
                      }}
                      className="text-left rounded-xl border border-zinc-800 bg-zinc-900/60 hover:bg-zinc-800/80 hover:border-zinc-700 px-4 py-3 transition cursor-pointer"
                    >
                      <div className="text-xs font-medium text-zinc-100">
                        {item.title}
                      </div>
                      <div className="text-[11px] text-zinc-500 truncate mt-0.5">
                        {item.prompt.trim()}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {messages.map((msg) =>
                  msg.role === "context_reset" ? (
                    <ContextResetDivider key={msg.id} summary={msg.content} />
                  ) : (
                    <div
                      key={msg.id}
                      className={`flex ${
                        msg.role === "user" ? "justify-end" : "justify-start"
                      }`}
                    >
                      {msg.role === "user" ? (
                        (() => {
                          const parsed = parseUserAttachments(msg.content);
                          const msgImages = parseStoredImages(msg.imagesJson);
                          return (
                            <div className="max-w-[82%] rounded-2xl rounded-tr-sm bg-indigo-600/90 text-white px-4 py-2.5 text-sm leading-relaxed shadow-sm space-y-2">
                              {msgImages.length > 0 && (
                                <div className="flex flex-wrap gap-2">
                                  {msgImages.map((img, idx) => (
                                    <img
                                      key={idx}
                                      src={img.dataUrl}
                                      alt={img.fileName}
                                      title={img.fileName}
                                      className="max-h-44 max-w-[240px] rounded-xl border border-white/20 object-cover"
                                    />
                                  ))}
                                </div>
                              )}
                              {parsed.files.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                  {parsed.files.map((fname, idx) => (
                                    <span
                                      key={idx}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/15 text-[11px] font-medium text-indigo-50"
                                    >
                                      <FileText className="w-3 h-3" />
                                      {fname}
                                    </span>
                                  ))}
                                </div>
                              )}
                              <div className="whitespace-pre-wrap">
                                {parsed.body}
                              </div>
                            </div>
                          );
                        })()
                      ) : (
                        <div className="w-full max-w-[92%] rounded-2xl border border-zinc-800/90 bg-zinc-900/70 px-4 py-3.5">
                          {msg.reasoning && (
                            <ReasoningBox
                              reasoning={msg.reasoning}
                              isThinking={false}
                            />
                          )}
                          <ToolEventsList
                            events={parseStoredToolEvents(msg.toolEvents)}
                          />
                          <MarkdownMessage content={msg.content} />
                          <div className="mt-2.5 pt-2 border-t border-zinc-800/60 flex items-center justify-between text-[11px] text-zinc-500">
                            <CopyButton text={msg.content} />
                            {msg.tokensPerSec ? (
                              <span>{msg.tokensPerSec.toFixed(1)} tok/s</span>
                            ) : null}
                          </div>
                        </div>
                      )}
                    </div>
                  )
                )}

                {/* Bolha em streaming ao vivo */}
                {liveDraft && (
                  <div className="flex justify-start">
                    <div className="w-full max-w-[92%] rounded-2xl border border-indigo-500/30 bg-zinc-900/80 px-4 py-3.5">
                      <ReasoningBox
                        reasoning={liveDraft.reasoning}
                        isThinking={liveDraft.isThinking}
                      />
                      <ToolEventsList events={liveToolEvents} />
                      {liveDraft.content ? (
                        <MarkdownMessage content={liveDraft.content} />
                      ) : !liveDraft.isThinking &&
                        liveToolEvents.length === 0 ? (
                        <div className="flex items-center gap-2 text-xs text-zinc-400">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
                          Gerando resposta...
                        </div>
                      ) : null}
                    </div>
                  </div>
                )}
              </>
            )}

            <div ref={messagesEndRef} />
          </div>
        </div>

        {/* Composer + Barra discreta de velocidade e memória */}
        <div className="shrink-0 border-t border-zinc-800/80 bg-zinc-950 px-4 sm:px-8 py-3.5">
          <div className="max-w-3xl mx-auto space-y-2">
            {pendingApproval && (
              <div
                className={`rounded-2xl border bg-zinc-900 px-4 py-3.5 space-y-3 shadow-lg ${
                  pendingApproval.dangerWarning
                    ? "border-rose-500/50 shadow-rose-500/10"
                    : "border-emerald-500/40 shadow-emerald-500/5"
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <ShieldAlert
                    className={`w-5 h-5 shrink-0 mt-0.5 ${
                      pendingApproval.dangerWarning
                        ? "text-rose-400"
                        : "text-emerald-400"
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-white">
                      {pendingApproval.title}
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-0.5 font-mono truncate">
                      {pendingApproval.subtitle}
                    </div>
                  </div>
                </div>

                {pendingApproval.dangerWarning && (
                  <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                    <span>{pendingApproval.dangerWarning}</span>
                  </div>
                )}

                {pendingApproval.diffLines && pendingApproval.diffLines.length > 0 ? (
                  <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-2 text-[11px] font-mono max-h-52 overflow-y-auto space-y-0.5">
                    {pendingApproval.diffLines.map((line, i) => (
                      <div
                        key={i}
                        className={`px-2 py-0.5 rounded whitespace-pre-wrap break-words ${
                          line.type === "remove"
                            ? "bg-rose-500/15 text-rose-300"
                            : line.type === "add"
                              ? "bg-emerald-500/15 text-emerald-300"
                              : "text-zinc-500"
                        }`}
                      >
                        <span className="select-none mr-2 opacity-70">
                          {line.type === "remove"
                            ? "-"
                            : line.type === "add"
                              ? "+"
                              : " "}
                        </span>
                        {line.text || " "}
                      </div>
                    ))}
                  </div>
                ) : (
                  <pre className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 text-[11px] text-zinc-300 font-mono max-h-36 overflow-y-auto whitespace-pre-wrap break-words">
                    {pendingApproval.preview.slice(0, 1200)}
                    {pendingApproval.preview.length > 1200
                      ? "\n... (prévia resumida)"
                      : ""}
                  </pre>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const fn = pendingApproval.resolve;
                      setPendingApproval(null);
                      fn(false);
                    }}
                    className="px-3.5 py-1.5 rounded-xl text-xs font-medium border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition cursor-pointer"
                  >
                    Recusar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const fn = pendingApproval.resolve;
                      setPendingApproval(null);
                      fn(true);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium text-white transition cursor-pointer ${
                      pendingApproval.dangerWarning
                        ? "bg-rose-600 hover:bg-rose-500"
                        : "bg-emerald-600 hover:bg-emerald-500"
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" />
                    {pendingApproval.confirmLabel}
                  </button>
                </div>
              </div>
            )}

            {matchingSlashSkills.length > 0 && (
              <div className="rounded-xl border border-indigo-500/30 bg-zinc-900/95 p-2 space-y-1 shadow-lg">
                <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-indigo-300">
                  Skills disponíveis (clique ou aperte Tab)
                </div>
                {matchingSlashSkills.slice(0, 6).map((sk) => (
                  <button
                    key={sk.id}
                    type="button"
                    onClick={() => {
                      setInput(`/${sk.trigger} `);
                      textareaRef.current?.focus();
                    }}
                    className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-zinc-800 flex items-center justify-between gap-3 transition cursor-pointer"
                  >
                    <div className="min-w-0">
                      <span className="text-xs font-mono font-semibold text-indigo-300">
                        /{sk.trigger}
                      </span>
                      <span className="text-xs text-zinc-200 ml-2">
                        {sk.name}
                      </span>
                      <p className="text-[11px] text-zinc-400 truncate">
                        {sk.description}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {showContext80Warning && (
              <div
                className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
                  isContextCritical
                    ? "border-rose-500/40 bg-rose-500/10 text-rose-100"
                    : "border-amber-500/35 bg-amber-500/10 text-amber-100"
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <AlertTriangle
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      isContextCritical ? "text-rose-400" : "text-amber-400"
                    }`}
                  />
                  <div className="space-y-0.5">
                    <div
                      className={`font-semibold ${
                        isContextCritical ? "text-rose-200" : "text-amber-200"
                      }`}
                    >
                      {isContextCritical
                        ? `Memória da conversa quase cheia (${contextPercent}%)`
                        : `Memória da conversa atingiu ${contextPercent}%`}
                    </div>
                    <div className="text-[11px] opacity-85">
                      Limpe o contexto para manter a qualidade e evitar erros
                      (seu histórico anterior continua visível na tela).
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {engine?.serverRunning && activeMessages.length > 0 && (
                    <button
                      type="button"
                      disabled={streaming || compactingContext}
                      onClick={handleSummarizeAndClearContext}
                      title="Gera um resumo curto para continuar o assunto com a memória limpa"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white transition cursor-pointer"
                    >
                      {compactingContext ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Minimize2 className="w-3.5 h-3.5" />
                      )}
                      {compactingContext
                        ? "Resumindo..."
                        : "Resumir e limpar"}
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={streaming || compactingContext}
                    onClick={handleClearContext}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-medium border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-zinc-100 transition cursor-pointer"
                  >
                    <Eraser className="w-3.5 h-3.5" />
                    Limpar contexto
                  </button>

                  <button
                    type="button"
                    onClick={() => setDismissedWarningAt(contextPercent)}
                    title="Dispensar aviso por enquanto"
                    className="p-1 rounded-lg opacity-70 hover:opacity-100 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {lastCheckpoint && !streaming && (
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/90 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-zinc-200">
                <span>
                  {t("chat.checkpointBanner", { count: lastCheckpoint.files.length })}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={restoringCheckpoint}
                    onClick={async () => {
                      const cp = lastCheckpoint;
                      setRestoringCheckpoint(true);
                      try {
                        await tauriApi.restoreWorkspaceSnapshot(
                          cp.workspaceDir,
                          cp.files
                        );
                        setLastCheckpoint(null);
                        setWorkspaceRefreshSignal((n) => n + 1);
                      } catch (err) {
                        onError(String(err));
                      } finally {
                        setRestoringCheckpoint(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-zinc-100 transition cursor-pointer"
                  >
                    {restoringCheckpoint ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Undo2 className="w-3.5 h-3.5" />
                    )}
                    {t("chat.undoChanges")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setLastCheckpoint(null)}
                    className="p-1 rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {toolsFallbackWarning && (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-100">
                <div className="space-y-0.5">
                  <div className="font-semibold text-amber-200">
                    {t("chat.toolsFallbackBanner")}
                  </div>
                  <div className="text-amber-200/80">
                    {t("chat.toolsFallbackHint")}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setToolsFallbackWarning(false)}
                  className="p-1 rounded-lg text-amber-300 hover:text-white cursor-pointer shrink-0"
                  aria-label={t("chat.dismiss")}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {hitRoundLimit && !streaming && (
              <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-indigo-100">
                <span>{t("chat.roundLimitBanner")}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setHitRoundLimit(false);
                      void handleSend(t("chat.continuePrompt"));
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition cursor-pointer"
                  >
                    {t("chat.continueTask")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setHitRoundLimit(false)}
                    className="p-1 rounded-lg text-indigo-300 hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {contextOverflow && (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-100">
                <div className="space-y-0.5">
                  <div className="font-semibold text-amber-200">
                    Este PDF/conversa passou da memória atual (
                    {Math.round((contextOverflow.availableTokens ?? ctxSize) / 1024)}
                    K)
                  </div>
                  <div className="text-amber-200/80">
                    {contextOverflow.neededTokens
                      ? `Foram necessários ${contextOverflow.neededTokens.toLocaleString("pt-BR")} tokens.`
                      : "A conversa excedeu o limite atual."}{" "}
                    Você pode aumentar a memória do modelo agora e responder
                    automaticamente.
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={reloadingContext || streaming}
                    onClick={handleExpandContextAndRetry}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white transition cursor-pointer"
                  >
                    {reloadingContext ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    {reloadingContext
                      ? `Ajustando para ${contextOverflow.suggestedCtx / 1024}K...`
                      : `Aumentar para ${contextOverflow.suggestedCtx / 1024}K e responder agora`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setContextOverflow(null)}
                    className="p-1.5 rounded-lg text-amber-300 hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {attachments.map((att) => (
                  <span
                    key={att.path}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-xs text-indigo-200"
                  >
                    <FileText className="w-3.5 h-3.5 text-indigo-400" />
                    <span className="max-w-[180px] truncate font-medium">
                      {att.fileName}
                    </span>
                    <span className="text-[10px] text-indigo-300/80">
                      ~{att.estimatedTokens} tok
                      {att.truncated ? " · resumido" : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setAttachments((prev) =>
                          prev.filter((a) => a.path !== att.path)
                        )
                      }
                      className="text-indigo-300 hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {imageAttachments.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {imageAttachments.map((img, idx) => (
                  <div
                    key={`${img.fileName}-${idx}`}
                    className="relative group rounded-xl overflow-hidden border border-fuchsia-500/35 bg-zinc-900"
                  >
                    <img
                      src={img.dataUrl}
                      alt={img.fileName}
                      className="h-16 w-16 object-cover"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setImageAttachments((prev) =>
                          prev.filter((_, i) => i !== idx)
                        )
                      }
                      title="Remover imagem"
                      className="absolute top-1 right-1 p-0.5 rounded-full bg-zinc-950/80 text-zinc-200 hover:text-white cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Dock unificado do Composer (Atelier) */}
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDropImage}
              className="rounded-2xl border border-zinc-800 bg-zinc-900/85 shadow-[0_8px_28px_-16px_rgba(0,0,0,0.45)] focus-within:border-indigo-500/70 focus-within:ring-1 focus-within:ring-indigo-500/20 transition overflow-hidden"
            >
              <div className="px-3.5 pt-3 pb-2">
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onPaste={handlePaste}
                  onKeyDown={(e) => {
                    if (e.key === "Tab" && matchingSlashSkills.length > 0) {
                      e.preventDefault();
                      setInput(`/${matchingSlashSkills[0].trigger} `);
                      return;
                    }
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  disabled={!engine?.serverRunning || streaming}
                  placeholder={
                    engine?.serverRunning
                      ? engine.visionSupported
                        ? t("chat.placeholderVision")
                        : t("chat.placeholderText")
                      : t("chat.placeholderOffline")
                  }
                  className="w-full bg-transparent text-sm leading-relaxed text-zinc-100 placeholder:text-zinc-500 focus:outline-none resize-none min-h-[46px] max-h-[180px] disabled:opacity-50"
                />
              </div>

              <div className="px-2.5 py-2 border-t border-zinc-800/70 bg-zinc-950/35 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={handleAttachFiles}
                    disabled={!engine?.serverRunning || streaming || readingAttachment}
                    title="Anexar PDF, texto ou código"
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 disabled:opacity-40 transition cursor-pointer"
                  >
                    {readingAttachment ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Paperclip className="w-4 h-4" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleAttachImages}
                    disabled={!engine?.serverRunning || streaming || readingAttachment}
                    title={
                      engine?.visionSupported
                        ? "Anexar imagem (ou cole um print com Ctrl+V)"
                        : "Requer um modelo com selo Visão ativo"
                    }
                    className={`p-1.5 rounded-lg transition cursor-pointer disabled:opacity-40 ${
                      engine?.visionSupported
                        ? "text-fuchsia-300 hover:text-fuchsia-200 hover:bg-fuchsia-500/10"
                        : "text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800/80"
                    }`}
                  >
                    <ImagePlus className="w-4 h-4" />
                  </button>

                  <span className="h-4 w-px bg-zinc-800 mx-1" aria-hidden="true" />

                  {workspaceDir ? (
                    <span
                      title={`Pasta autorizada: ${workspaceDir}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-200 text-xs font-medium max-w-[190px]"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span className="truncate">
                        {folderBaseName(workspaceDir)}
                      </span>
                      <button
                        type="button"
                        disabled={streaming}
                        onClick={handleClearWorkspaceFolder}
                        title="Desvincular pasta"
                        className="text-amber-300/80 hover:text-white cursor-pointer disabled:opacity-40"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={streaming}
                      onClick={handlePickWorkspaceFolder}
                      title="Autoriza o assistente a ler e buscar arquivos apenas na pasta que você escolher"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-zinc-300 hover:text-zinc-100 hover:bg-zinc-800/80 transition cursor-pointer disabled:opacity-50"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
                      <span>{t("chat.linkFolder")}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={streaming}
                    onClick={() => setShowChatConfigModal(true)}
                    title={t("chat.configChatTitle")}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-zinc-300 hover:text-zinc-100 hover:bg-zinc-800/80 transition cursor-pointer disabled:opacity-50"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-400" />
                    <span>{t("chat.configChat")}</span>
                    <span className="px-1.5 py-0.5 rounded-md bg-indigo-500/15 text-indigo-300 text-[10px] font-semibold tabular-nums">
                      {enabledFeatureCount}
                    </span>
                  </button>
                </div>

                <div className="flex items-center gap-2.5 ml-auto">
                  {currentTps !== null && (
                    <span className="text-[11px] font-mono tabular-nums text-zinc-400">
                      {currentTps.toFixed(1)} tok/s
                    </span>
                  )}

                  {streaming ? (
                    <button
                      type="button"
                      onClick={handleStopGeneration}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium bg-rose-600 hover:bg-rose-500 text-white transition shrink-0 cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5" />
                      {t("chat.stop")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleSend()}
                      disabled={
                        !engine?.serverRunning ||
                        (!input.trim() &&
                          attachments.length === 0 &&
                          imageAttachments.length === 0)
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white transition shrink-0 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {t("chat.send")}
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Faixa única de controles do agente e telemetria */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-zinc-400">
              <div className="flex flex-wrap items-center gap-2">
                {/* Seletor de Permissão: Plano / Editar / YOLO */}
                <div className="flex items-center gap-0.5 bg-zinc-900/90 p-0.5 rounded-xl border border-zinc-800/90">
                  <button
                    type="button"
                    disabled={streaming}
                    onClick={() => handleChangePermissionMode("plan")}
                    title={t("chat.modePlanTitle")}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer disabled:opacity-50 ${
                      permissionMode === "plan"
                        ? "bg-sky-600/90 text-white shadow-sm"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <ClipboardList className="w-3 h-3" />
                    {t("chat.modePlan")}
                  </button>
                  <button
                    type="button"
                    disabled={streaming}
                    onClick={() => handleChangePermissionMode("edit")}
                    title={t("chat.modeEditTitle")}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer disabled:opacity-50 ${
                      permissionMode === "edit"
                        ? "bg-emerald-600/90 text-white shadow-sm"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <FileEdit className="w-3 h-3" />
                    {t("chat.modeEdit")}
                  </button>
                  <button
                    type="button"
                    disabled={streaming}
                    onClick={() => handleChangePermissionMode("yolo")}
                    title={t("chat.modeYoloTitle")}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer disabled:opacity-50 ${
                      permissionMode === "yolo"
                        ? "bg-rose-600 text-white shadow-sm"
                        : "text-zinc-400 hover:text-rose-300"
                    }`}
                  >
                    <Flame className="w-3 h-3" />
                    {t("chat.modeYolo")}
                  </button>
                </div>

                {/* Perfis de resposta */}
                <div className="flex items-center gap-0.5 bg-zinc-900/90 p-0.5 rounded-xl border border-zinc-800/90">
                  {localizedProfiles.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      title={p.shortDesc}
                      onClick={() => handleChangeProfile(p.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                        profileId === p.id
                          ? "bg-zinc-700 text-white"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2.5 ml-auto">
                <div
                  title={`Uso da memória enviada ao modelo: ${lastKnownTotalTokens.toLocaleString("pt-BR")} de ${effectiveCtxSize.toLocaleString("pt-BR")} tokens (${contextPercent}%)`}
                  className="flex items-center gap-2"
                >
                  <span
                    className={`font-mono tabular-nums text-[11px] ${
                      contextPercent >= 90
                        ? "text-rose-400 font-medium"
                        : contextPercent >= 80
                          ? "text-amber-300 font-medium"
                          : "text-zinc-400"
                    }`}
                  >
                    {contextPercent}% · {lastKnownTotalTokens.toLocaleString(locale)}/
                    {Math.round(effectiveCtxSize / 1024)}K
                  </span>
                  <div className="w-14 h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        contextPercent >= 90
                          ? "bg-rose-500"
                          : contextPercent >= 80
                            ? "bg-amber-400"
                            : "bg-indigo-500"
                      }`}
                      style={{ width: `${lastKnownTotalTokens > 0 ? Math.max(4, contextPercent) : 0}%` }}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={!hasActiveContext || streaming || compactingContext}
                  onClick={handleClearContext}
                  title={t("chat.clearContextTitle")}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 disabled:opacity-35 transition cursor-pointer"
                >
                  <Eraser className="w-3 h-3" />
                  <span>{t("chat.clearContext")}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Explorer + Editor de Código lateral direito quando há pasta vinculada */}
      {workspaceDir && explorerOpen && (
        <WorkspaceExplorer
          workspaceDir={workspaceDir}
          refreshSignal={workspaceRefreshSignal}
          onClose={() => setExplorerOpen(false)}
          onError={onError}
        />
      )}

      {/* Modal de Configurações do Chat */}
      {showChatConfigModal && (
        <div
          onClick={() => setShowChatConfigModal(false)}
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl overflow-hidden"
          >
            {/* Cabeçalho da Modal */}
            <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
                  <SlidersHorizontal className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    Configurar chat
                  </h3>
                  <p className="text-[11px] text-zinc-400">
                    Escolha quais recursos o assistente pode usar nesta conversa
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowChatConfigModal(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Lista de Opções */}
            <div className="p-4 space-y-2.5 max-h-[70vh] overflow-y-auto">
              {/* Thinking */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 px-4 py-3 flex items-center justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  <Brain className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-semibold text-zinc-100">
                      Thinking (Raciocínio + Find Skills)
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      Pensa passo a passo e pode encontrar/instalar skills do
                      skills.sh durante o raciocínio.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setThinkingEnabled((v) => !v)}
                  className={`w-11 h-6 rounded-full transition relative shrink-0 cursor-pointer ${
                    thinkingEnabled ? "bg-indigo-600" : "bg-zinc-700"
                  }`}
                >
                  <span
                    className={`block w-4 h-4 rounded-full bg-white transition-transform absolute top-1 ${
                      thinkingEnabled ? "translate-x-6" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>

              {/* Ferramentas Offline */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 px-4 py-3 flex items-center justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  <Wrench className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-semibold text-zinc-100">
                      Ferramentas offline
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      Data/hora local e calculadora exata (100% offline).
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setToolsEnabled((v) => !v)}
                  className={`w-11 h-6 rounded-full transition relative shrink-0 cursor-pointer ${
                    toolsEnabled ? "bg-emerald-600" : "bg-zinc-700"
                  }`}
                >
                  <span
                    className={`block w-4 h-4 rounded-full bg-white transition-transform absolute top-1 ${
                      toolsEnabled ? "translate-x-6" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>

              {/* Pesquisa Web */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 px-4 py-3 flex items-center justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  <Globe className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-semibold text-zinc-100">
                      Pesquisa na Web
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      Permite buscar informações atuais e ler páginas na
                      internet (desligado = 100% offline).
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setWebEnabled((v) => !v)}
                  className={`w-11 h-6 rounded-full transition relative shrink-0 cursor-pointer ${
                    webEnabled ? "bg-sky-600" : "bg-zinc-700"
                  }`}
                >
                  <span
                    className={`block w-4 h-4 rounded-full bg-white transition-transform absolute top-1 ${
                      webEnabled ? "translate-x-6" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>

              {/* Terminal */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 px-4 py-3 flex items-center justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  <Terminal className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-semibold text-zinc-100">
                      Terminal do Windows (PowerShell)
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      Permite propor comandos de projeto ou sistema (sempre pede
                      sua aprovação antes de executar).
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTerminalEnabled((v) => !v)}
                  className={`w-11 h-6 rounded-full transition relative shrink-0 cursor-pointer ${
                    terminalEnabled ? "bg-amber-600" : "bg-zinc-700"
                  }`}
                >
                  <span
                    className={`block w-4 h-4 rounded-full bg-white transition-transform absolute top-1 ${
                      terminalEnabled ? "translate-x-6" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>

              {/* Comportamento personalizado nesta conversa */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 px-4 py-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-zinc-100">
                    Como o assistente deve se comportar nesta conversa (opcional)
                  </label>
                  {customSystemPrompt.trim() && (
                    <button
                      type="button"
                      onClick={() => handleSaveInstructions("")}
                      className="text-[11px] text-zinc-400 hover:text-rose-300 cursor-pointer"
                    >
                      Limpar
                    </button>
                  )}
                </div>
                <textarea
                  rows={3}
                  value={customSystemPrompt}
                  onChange={(e) => handleSaveInstructions(e.target.value)}
                  placeholder={getProfileById(profileId).defaultSystemPrompt}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500 resize-y"
                />
              </div>

              {/* Skills & Plugins */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 px-4 py-3 flex items-center justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  <Plug className="w-4 h-4 text-fuchsia-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-semibold text-zinc-100">
                      Skills &amp; Plugins
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      {activeSkillCount} skill(s) ativa(s) · {activePluginCount}{" "}
                      plugin(s) ativo(s)
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowChatConfigModal(false);
                    onGoToExtensions();
                  }}
                  className="px-3 py-1.5 rounded-lg text-[11px] font-medium bg-indigo-600 hover:bg-indigo-500 text-white shrink-0 transition cursor-pointer"
                >
                  Gerenciar
                </button>
              </div>
            </div>

            {/* Rodapé da Modal */}
            <div className="px-5 py-3 border-t border-zinc-800 bg-zinc-950/60 flex justify-end">
              <button
                type="button"
                onClick={() => setShowChatConfigModal(false)}
                className="px-4 py-1.5 rounded-xl text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition cursor-pointer"
              >
                Concluir
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
