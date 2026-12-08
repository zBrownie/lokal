import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  FileArchive,
  FileAudio,
  FileCode2,
  FileCog,
  FileImage,
  FileJson,
  FilePlus,
  FileSpreadsheet,
  FileTerminal,
  FileText,
  FileVideo,
  Folder,
  FolderCode,
  FolderCog,
  FolderGit2,
  FolderOpen,
  GitBranch,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Palette,
  RefreshCw,
  Save,
  X,
} from "lucide-react";
import {
  tauriApi,
  type WorkspaceFileContent,
  type WorkspaceNode,
} from "../lib/tauri";
import { useI18n } from "../lib/i18n";

interface WorkspaceExplorerProps {
  workspaceDir: string;
  refreshSignal: number;
  onClose: () => void;
  onError: (msg: string) => void;
}

interface OpenEditorTab {
  relativePath: string;
  fileName: string;
  extension: string;
  content: string;
  savedContent: string;
  modifiedMs: number;
}

function flattenFiles(
  nodes: WorkspaceNode[],
  map = new Map<string, number>()
): Map<string, number> {
  for (const n of nodes) {
    if (n.isDir) {
      flattenFiles(n.children, map);
    } else {
      map.set(n.relativePath, n.modifiedMs);
    }
  }
  return map;
}

function parentDirsOf(relPath: string): string[] {
  const parts = relPath.split("/");
  const parents: string[] = [];
  for (let i = 1; i < parts.length; i++) {
    parents.push(parts.slice(0, i).join("/"));
  }
  return parents;
}

function spliceDirChildren(
  nodes: WorkspaceNode[],
  targetRelPath: string,
  children: WorkspaceNode[]
): WorkspaceNode[] {
  return nodes.map((n) => {
    if (!n.isDir) return n;
    if (n.relativePath === targetRelPath) {
      return { ...n, childrenLoaded: true, children };
    }
    if (n.children.length > 0 && targetRelPath.startsWith(`${n.relativePath}/`)) {
      return {
        ...n,
        children: spliceDirChildren(n.children, targetRelPath, children),
      };
    }
    return n;
  });
}

function mergeLoadedDirs(
  nodes: WorkspaceNode[],
  loadedMap: Map<string, WorkspaceNode[]>
): WorkspaceNode[] {
  return nodes.map((n) => {
    if (!n.isDir) return n;
    const cached = loadedMap.get(n.relativePath);
    if (!n.childrenLoaded && cached) {
      return {
        ...n,
        childrenLoaded: true,
        children: mergeLoadedDirs(cached, loadedMap),
      };
    }
    if (n.children.length > 0) {
      return {
        ...n,
        children: mergeLoadedDirs(n.children, loadedMap),
      };
    }
    return n;
  });
}

function FolderTypeIcon({ name, isOpen }: { name: string; isOpen: boolean }) {
  const lower = name.toLowerCase();
  if (lower === ".git") {
    return <FolderGit2 className="w-3.5 h-3.5 text-orange-400 shrink-0" />;
  }
  if (
    lower === ".github" ||
    lower === ".vscode" ||
    lower === ".next" ||
    lower === ".nuxt" ||
    lower === ".turbo" ||
    lower === "config"
  ) {
    return <FolderCog className="w-3.5 h-3.5 text-indigo-400 shrink-0" />;
  }
  if (
    lower === "src" ||
    lower === "src-tauri" ||
    lower === "components" ||
    lower === "lib" ||
    lower === "app"
  ) {
    return (
      <FolderCode
        className={`w-3.5 h-3.5 shrink-0 ${isOpen ? "text-sky-400" : "text-sky-400/80"}`}
      />
    );
  }
  return isOpen ? (
    <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
  ) : (
    <Folder className="w-3.5 h-3.5 text-amber-400/80 shrink-0" />
  );
}

function FileTypeIcon({ name }: { name: string }) {
  const lower = name.toLowerCase();

  if (
    lower === "package-lock.json" ||
    lower === "pnpm-lock.yaml" ||
    lower === "yarn.lock" ||
    lower === "cargo.lock" ||
    lower.endsWith(".lock")
  ) {
    return <Lock className="w-3.5 h-3.5 text-zinc-400 shrink-0" />;
  }
  if (lower === ".env" || lower.startsWith(".env.")) {
    return <KeyRound className="w-3.5 h-3.5 text-yellow-400 shrink-0" />;
  }
  if (
    lower === ".gitignore" ||
    lower === ".gitattributes" ||
    lower === ".gitmodules"
  ) {
    return <GitBranch className="w-3.5 h-3.5 text-orange-400 shrink-0" />;
  }
  if (
    lower === "package.json" ||
    lower === "tsconfig.json" ||
    lower === "cargo.toml" ||
    lower === "pyproject.toml" ||
    /\.config\.(ts|js|mjs|cjs)$/.test(lower) ||
    /^\.[a-z0-9_-]+rc(\.json|\.js|\.cjs|\.yml)?$/.test(lower)
  ) {
    return <FileCog className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
  }
  if (/\.(json|jsonc|json5)$/.test(lower)) {
    return <FileJson className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
  }
  if (/\.(md|mdx)$/.test(lower)) {
    return <BookOpen className="w-3.5 h-3.5 text-sky-300 shrink-0" />;
  }
  if (/\.(ts|tsx)$/.test(lower)) {
    return <FileCode2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
  }
  if (/\.(js|jsx|mjs|cjs)$/.test(lower)) {
    return <FileCode2 className="w-3.5 h-3.5 text-yellow-300 shrink-0" />;
  }
  if (lower.endsWith(".rs")) {
    return <FileCode2 className="w-3.5 h-3.5 text-orange-400 shrink-0" />;
  }
  if (/\.(py|pyw)$/.test(lower)) {
    return <FileCode2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
  }
  if (/\.(css|scss|sass|less)$/.test(lower)) {
    return <Palette className="w-3.5 h-3.5 text-pink-400 shrink-0" />;
  }
  if (/\.(html|htm)$/.test(lower)) {
    return <Globe className="w-3.5 h-3.5 text-orange-400 shrink-0" />;
  }
  if (/\.(sh|bash|zsh|ps1|bat|cmd)$/.test(lower)) {
    return <FileTerminal className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
  }
  if (/\.(sql|db|sqlite|sqlite3)$/.test(lower)) {
    return <Database className="w-3.5 h-3.5 text-cyan-400 shrink-0" />;
  }
  if (/\.(csv|tsv|xlsx|xls)$/.test(lower)) {
    return <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
  }
  if (/\.(png|jpg|jpeg|gif|webp|svg|ico|bmp|avif)$/.test(lower)) {
    return <FileImage className="w-3.5 h-3.5 text-purple-400 shrink-0" />;
  }
  if (/\.(mp3|wav|ogg|flac|m4a)$/.test(lower)) {
    return <FileAudio className="w-3.5 h-3.5 text-violet-400 shrink-0" />;
  }
  if (/\.(mp4|webm|mov|avi|mkv)$/.test(lower)) {
    return <FileVideo className="w-3.5 h-3.5 text-rose-400 shrink-0" />;
  }
  if (/\.(zip|tar|gz|tgz|7z|rar)$/.test(lower)) {
    return <FileArchive className="w-3.5 h-3.5 text-amber-300 shrink-0" />;
  }
  if (/\.(yaml|yml|toml|ini|conf)$/.test(lower)) {
    return <FileCog className="w-3.5 h-3.5 text-indigo-300 shrink-0" />;
  }
  if (
    /\.(go|java|c|cpp|h|hpp|cs|php|rb|vue|svelte|astro|xml)$/.test(lower)
  ) {
    return <FileCode2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
  }
  return <FileText className="w-3.5 h-3.5 text-zinc-400 shrink-0" />;
}

export function WorkspaceExplorer({
  workspaceDir,
  refreshSignal,
  onClose,
  onError,
}: WorkspaceExplorerProps) {
  const { t } = useI18n();
  const [tree, setTree] = useState<WorkspaceNode[]>([]);
  const [loadingTree, setLoadingTree] = useState(true);
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set());
  const [recentMarks, setRecentMarks] = useState<
    Record<string, "new" | "updated">
  >({});

  const prevFilesRef = useRef<Map<string, number> | null>(null);
  const openTabsRef = useRef<OpenEditorTab[]>([]);
  const loadedLazyDirsRef = useRef<Map<string, WorkspaceNode[]>>(new Map());
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(new Set());

  const [openTabs, setOpenTabs] = useState<OpenEditorTab[]>([]);
  const [activeTabPath, setActiveTabPath] = useState<string | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [savingFile, setSavingFile] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [editorExpanded, setEditorExpanded] = useState(false);

  // Larguras redimensionáveis (em px)
  const [explorerOnlyWidth, setExplorerOnlyWidth] = useState<number>(260);
  const [panelWithEditorWidth, setPanelWithEditorWidth] = useState<number>(600);
  const [treeColumnWidth, setTreeColumnWidth] = useState<number>(210);
  const [draggingTarget, setDraggingTarget] = useState<"outer" | "inner" | null>(
    null
  );
  const dragStartRef = useRef<{
    x: number;
    initialWidth: number;
  }>({ x: 0, initialWidth: 0 });

  // Criar novo arquivo inline
  const [creatingFile, setCreatingFile] = useState(false);
  const [newFileName, setNewFileName] = useState("");

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    openTabsRef.current = openTabs;
  }, [openTabs]);

  // Reseta estado quando o usuário troca a pasta vinculada
  useEffect(() => {
    prevFilesRef.current = null;
    loadedLazyDirsRef.current.clear();
    setLoadingDirs(new Set());
    setTree([]);
    setOpenTabs([]);
    setActiveTabPath(null);
    setRecentMarks({});
    setExpandedDirs(new Set());
    setLoadingTree(true);
  }, [workspaceDir]);

  async function refreshTree(silent = false) {
    if (!silent) setLoadingTree(true);
    try {
      const rawTree = await tauriApi.listWorkspaceTree(workspaceDir);
      const nextTree = mergeLoadedDirs(rawTree, loadedLazyDirsRef.current);
      const nextMap = flattenFiles(nextTree);
      const prevMap = prevFilesRef.current;

      if (prevMap) {
        const freshMarks: Record<string, "new" | "updated"> = {};
        const dirsToOpen: string[] = [];

        for (const [rel, mtime] of nextMap.entries()) {
          const prevMtime = prevMap.get(rel);
          if (prevMtime === undefined) {
            freshMarks[rel] = "new";
            dirsToOpen.push(...parentDirsOf(rel));
          } else if (mtime !== prevMtime) {
            freshMarks[rel] = "updated";
            // Auto-recarrega arquivo aberto no editor se não tiver alterações locais pendentes
            const openTab = openTabsRef.current.find(
              (t) => t.relativePath === rel
            );
            if (openTab && openTab.content === openTab.savedContent) {
              tauriApi
                .readWorkspaceTextFile(workspaceDir, rel)
                .then((updatedFile) => {
                  setOpenTabs((tabs) =>
                    tabs.map((t) =>
                      t.relativePath === rel && t.content === t.savedContent
                        ? {
                            ...t,
                            content: updatedFile.content,
                            savedContent: updatedFile.content,
                            modifiedMs: updatedFile.modifiedMs,
                          }
                        : t
                    )
                  );
                })
                .catch(() => {});
            }
          }
        }

        if (Object.keys(freshMarks).length > 0) {
          setRecentMarks((prev) => ({ ...prev, ...freshMarks }));
          if (dirsToOpen.length > 0) {
            setExpandedDirs((prev) => {
              const next = new Set(prev);
              for (const d of dirsToOpen) next.add(d);
              return next;
            });
          }
          // Limpa destaque depois de 14 segundos
          const keys = Object.keys(freshMarks);
          setTimeout(() => {
            setRecentMarks((prev) => {
              const copy = { ...prev };
              for (const k of keys) delete copy[k];
              return copy;
            });
          }, 14000);
        }
      } else {
        // Primeira carga: expande automaticamente pastas de 1º nível se forem poucas
        const initialOpen = new Set<string>();
        const topDirs = nextTree.filter((n) => n.isDir && n.childrenLoaded);
        if (topDirs.length <= 3) {
          for (const d of topDirs) initialOpen.add(d.relativePath);
        }
        setExpandedDirs(initialOpen);
      }

      prevFilesRef.current = nextMap;
      setTree(nextTree);
    } catch (err) {
      if (!silent) onError(String(err));
    } finally {
      if (!silent) setLoadingTree(false);
    }
  }

  useEffect(() => {
    refreshTree(false);
  }, [workspaceDir]);

  useEffect(() => {
    if (refreshSignal > 0) {
      refreshTree(true);
    }
  }, [refreshSignal]);

  // Polling leve (2.5s) para capturar arquivos criados por Terminal ou fora do app
  useEffect(() => {
    const timer = window.setInterval(() => {
      refreshTree(true);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [workspaceDir]);

  // Arraste suave para redimensionar o painel externo ou a coluna da árvore
  useEffect(() => {
    if (!draggingTarget) return;

    const prevSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";

    const onMouseMove = (e: MouseEvent) => {
      const { x, initialWidth } = dragStartRef.current;
      if (draggingTarget === "outer") {
        // Painel fica à direita: mover mouse para a esquerda aumenta a largura
        const delta = x - e.clientX;
        const maxAllowed = Math.max(420, Math.floor(window.innerWidth * 0.78));
        if (openTabsRef.current.length > 0) {
          const next = Math.min(maxAllowed, Math.max(380, initialWidth + delta));
          setPanelWithEditorWidth(next);
          setEditorExpanded(next > window.innerWidth * 0.6);
        } else {
          const next = Math.min(540, Math.max(180, initialWidth + delta));
          setExplorerOnlyWidth(next);
        }
      } else if (draggingTarget === "inner") {
        // Divisória interna: mover mouse para a direita aumenta a árvore
        const delta = e.clientX - x;
        const next = Math.min(440, Math.max(140, initialWidth + delta));
        setTreeColumnWidth(next);
      }
    };

    const onMouseUp = () => {
      setDraggingTarget(null);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      document.body.style.userSelect = prevSelect;
      document.body.style.cursor = prevCursor;
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [draggingTarget]);

  async function handleOpenFile(relativePath: string) {
    const existing = openTabs.find((t) => t.relativePath === relativePath);
    if (existing) {
      setActiveTabPath(relativePath);
      return;
    }

    setLoadingFile(true);
    try {
      const file: WorkspaceFileContent = await tauriApi.readWorkspaceTextFile(
        workspaceDir,
        relativePath
      );
      const tab: OpenEditorTab = {
        relativePath: file.relativePath,
        fileName: file.fileName,
        extension: file.extension,
        content: file.content,
        savedContent: file.content,
        modifiedMs: file.modifiedMs,
      };
      setOpenTabs((prev) => [...prev, tab]);
      setActiveTabPath(file.relativePath);
    } catch (err) {
      onError(String(err));
    } finally {
      setLoadingFile(false);
    }
  }

  function handleCloseTab(relPath: string) {
    setOpenTabs((prev) => {
      const next = prev.filter((t) => t.relativePath !== relPath);
      if (activeTabPath === relPath) {
        setActiveTabPath(next.length > 0 ? next[next.length - 1].relativePath : null);
      }
      return next;
    });
  }

  const activeTab = openTabs.find((t) => t.relativePath === activeTabPath) ?? null;
  const isDirty = activeTab ? activeTab.content !== activeTab.savedContent : false;

  async function handleSaveActiveFile() {
    if (!activeTab || savingFile) return;
    setSavingFile(true);
    try {
      const saved = await tauriApi.writeWorkspaceTextFile(
        workspaceDir,
        activeTab.relativePath,
        activeTab.content
      );
      setOpenTabs((prev) =>
        prev.map((t) =>
          t.relativePath === activeTab.relativePath
            ? {
                ...t,
                savedContent: saved.content,
                modifiedMs: saved.modifiedMs,
              }
            : t
        )
      );
      setSavedFeedback(true);
      setTimeout(() => setSavedFeedback(false), 1500);
      refreshTree(true);
    } catch (err) {
      onError(String(err));
    } finally {
      setSavingFile(false);
    }
  }

  async function handleReloadActiveFile() {
    if (!activeTab) return;
    setLoadingFile(true);
    try {
      const file = await tauriApi.readWorkspaceTextFile(
        workspaceDir,
        activeTab.relativePath
      );
      setOpenTabs((prev) =>
        prev.map((t) =>
          t.relativePath === activeTab.relativePath
            ? {
                ...t,
                content: file.content,
                savedContent: file.content,
                modifiedMs: file.modifiedMs,
              }
            : t
        )
      );
    } catch (err) {
      onError(String(err));
    } finally {
      setLoadingFile(false);
    }
  }

  async function handleCreateNewFile() {
    const clean = newFileName.trim();
    if (!clean) return;
    try {
      await tauriApi.createWorkspaceEntry(workspaceDir, clean, false);
      setNewFileName("");
      setCreatingFile(false);
      await refreshTree(true);
      await handleOpenFile(clean.replace(/\\/g, "/"));
    } catch (err) {
      onError(String(err));
    }
  }

  function handleEditorKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      handleSaveActiveFile();
      return;
    }

    if (e.key === "Tab" && activeTab) {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const updated =
        activeTab.content.slice(0, start) + "  " + activeTab.content.slice(end);

      setOpenTabs((prev) =>
        prev.map((t) =>
          t.relativePath === activeTab.relativePath
            ? { ...t, content: updated }
            : t
        )
      );

      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = start + 2;
          textareaRef.current.selectionEnd = start + 2;
        }
      });
    }
  }

  async function handleCopyActiveCode() {
    if (!activeTab) return;
    try {
      await navigator.clipboard.writeText(activeTab.content);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1500);
    } catch {
      // ignore
    }
  }

  async function toggleDir(node: WorkspaceNode) {
    const relPath = node.relativePath;
    const isCurrentlyOpen = expandedDirs.has(relPath);
    if (!isCurrentlyOpen && !node.childrenLoaded) {
      setLoadingDirs((prev) => new Set(prev).add(relPath));
      try {
        const children = await tauriApi.listWorkspaceDir(workspaceDir, relPath);
        loadedLazyDirsRef.current.set(relPath, children);
        setTree((prev) => spliceDirChildren(prev, relPath, children));
      } catch (err) {
        onError(String(err));
      } finally {
        setLoadingDirs((prev) => {
          const next = new Set(prev);
          next.delete(relPath);
          return next;
        });
      }
    }
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(relPath)) next.delete(relPath);
      else next.add(relPath);
      return next;
    });
  }

  function renderNodes(nodes: WorkspaceNode[], depth = 0) {
    return nodes.map((node) => {
      const isHidden = node.name.startsWith(".");
      if (node.isDir) {
        const isOpen = expandedDirs.has(node.relativePath);
        const isDirLoading = loadingDirs.has(node.relativePath);
        return (
          <div key={node.relativePath}>
            <button
              type="button"
              onClick={() => void toggleDir(node)}
              style={{ paddingLeft: `${8 + depth * 12}px` }}
              className={`w-full pr-2 py-1 flex items-center gap-1.5 text-xs hover:bg-zinc-900 rounded-md transition cursor-pointer ${
                isHidden ? "text-zinc-400" : "text-zinc-300"
              }`}
            >
              {isDirLoading ? (
                <Loader2 className="w-3.5 h-3.5 text-zinc-400 animate-spin shrink-0" />
              ) : isOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
              )}
              <FolderTypeIcon name={node.name} isOpen={isOpen} />
              <span className="truncate font-medium">{node.name}</span>
            </button>
            {isOpen && node.children.length > 0 && (
              <div>{renderNodes(node.children, depth + 1)}</div>
            )}
          </div>
        );
      }

      const isSelected = activeTabPath === node.relativePath;
      const mark = recentMarks[node.relativePath];

      return (
        <button
          key={node.relativePath}
          type="button"
          onClick={() => handleOpenFile(node.relativePath)}
          style={{ paddingLeft: `${22 + depth * 12}px` }}
          title={node.relativePath}
          className={`w-full pr-2 py-1 flex items-center justify-between gap-1.5 text-xs rounded-md transition cursor-pointer ${
            isSelected
              ? "bg-indigo-600/25 text-indigo-200"
              : mark
                ? "bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/15"
                : isHidden
                  ? "text-zinc-400 hover:bg-zinc-900"
                  : "text-zinc-300 hover:bg-zinc-900"
          }`}
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <FileTypeIcon name={node.name} />
            <span className="truncate">{node.name}</span>
          </span>
          {mark && (
            <span className="text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 shrink-0">
              {mark === "new" ? t("explorer.newBadge") : t("explorer.editBadge")}
            </span>
          )}
        </button>
      );
    });
  }

  const lineCount = activeTab
    ? Math.max(1, activeTab.content.split("\n").length)
    : 1;

  const hasOpenEditor = Boolean(activeTab);
  const currentPanelWidth = hasOpenEditor
    ? panelWithEditorWidth
    : explorerOnlyWidth;

  return (
    <div
      style={{ width: `${currentPanelWidth}px` }}
      className={`shrink-0 bg-zinc-950 flex min-h-0 overflow-hidden relative ${
        draggingTarget ? "" : "transition-[width] duration-150"
      }`}
    >
      {/* Alça arrastável esquerda para aumentar/diminuir o painel do Explorer/Editor */}
      <div
        role="separator"
        aria-orientation="vertical"
        title={t("explorer.dragWidth")}
        onMouseDown={(e) => {
          e.preventDefault();
          dragStartRef.current = {
            x: e.clientX,
            initialWidth: currentPanelWidth,
          };
          setDraggingTarget("outer");
        }}
        className={`w-1.5 shrink-0 cursor-col-resize border-l border-zinc-800/90 transition-colors ${
          draggingTarget === "outer"
            ? "bg-indigo-500/70"
            : "hover:bg-indigo-500/45 bg-transparent"
        }`}
      />

      {/* Coluna da Árvore de Arquivos */}
      <div
        style={hasOpenEditor ? { width: `${treeColumnWidth}px` } : undefined}
        className={`flex flex-col min-h-0 overflow-hidden ${
          hasOpenEditor ? "shrink-0" : "flex-1"
        }`}
      >
        {/* Cabeçalho do Explorer (alinhado à linha dos 3 botões de janela) */}
        <div
          data-tauri-drag-region
          className={`h-12 shrink-0 pl-3 border-b border-zinc-800/80 flex items-center justify-between gap-1.5 select-none ${
            hasOpenEditor ? "pr-3" : "pr-[144px]"
          }`}
        >
          <div
            data-tauri-drag-region
            title={workspaceDir}
            className="flex items-center gap-1.5 min-w-0 text-xs font-semibold text-zinc-200"
          >
            <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span data-tauri-drag-region className="truncate">
              {t("explorer.title")}
            </span>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setCreatingFile((v) => !v)}
              title={t("explorer.newFile")}
              className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-white cursor-pointer"
            >
              <FilePlus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => refreshTree(false)}
              title={t("explorer.refreshFiles")}
              className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-white cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loadingTree ? "animate-spin" : ""}`}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              title={t("explorer.close")}
              className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Input inline para novo arquivo */}
        {creatingFile && (
          <div className="shrink-0 p-2 border-b border-zinc-800 bg-zinc-900/60 flex gap-1.5">
            <input
              autoFocus
              type="text"
              value={newFileName}
              onChange={(e) => setNewFileName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleCreateNewFile();
                if (e.key === "Escape") setCreatingFile(false);
              }}
              placeholder={t("explorer.newFilePlaceholder")}
              className="flex-1 min-w-0 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-100 font-mono focus:outline-none focus:border-indigo-500"
            />
            <button
              type="button"
              onClick={handleCreateNewFile}
              className="px-2 py-1 rounded-lg text-[11px] font-medium bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer"
            >
              {t("explorer.create")}
            </button>
          </div>
        )}

        {/* Lista da Árvore */}
        <div className="flex-1 min-h-0 overflow-y-auto p-1.5 space-y-0.5">
          {loadingTree && tree.length === 0 ? (
            <div className="flex items-center gap-2 text-xs text-zinc-500 p-3">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              {t("explorer.readingFolder")}
            </div>
          ) : tree.length === 0 ? (
            <p className="text-[11px] text-zinc-500 p-3 text-center">
              {t("explorer.emptyFolder")}
            </p>
          ) : (
            renderNodes(tree)
          )}
        </div>
      </div>

      {/* Divisória arrastável entre a árvore de arquivos e o editor */}
      {activeTab && (
        <div
          role="separator"
          aria-orientation="vertical"
          title={t("explorer.dragTree")}
          onMouseDown={(e) => {
            e.preventDefault();
            dragStartRef.current = {
              x: e.clientX,
              initialWidth: treeColumnWidth,
            };
            setDraggingTarget("inner");
          }}
          className={`w-1.5 shrink-0 cursor-col-resize border-l border-zinc-800/90 transition-colors ${
            draggingTarget === "inner"
              ? "bg-indigo-500/70"
              : "hover:bg-indigo-500/45 bg-transparent"
          }`}
        />
      )}

      {/* Painel do Editor de Código (aparece ao clicar em um arquivo) */}
      {activeTab && (
        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden atelier-code-surface">
          {/* Barra de Abas abertas */}
          <div
            data-tauri-drag-region
            className="h-12 shrink-0 border-b border-zinc-800/80 bg-zinc-950 flex items-center justify-between gap-1 pl-1.5 pr-[144px]"
          >
            <div className="flex items-center gap-1 overflow-x-auto min-w-0">
              {openTabs.map((tab) => {
                const selected = tab.relativePath === activeTab.relativePath;
                const tabDirty = tab.content !== tab.savedContent;
                return (
                  <div
                    key={tab.relativePath}
                    className={`group inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] shrink-0 transition ${
                      selected
                        ? "bg-zinc-800 text-white"
                        : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveTabPath(tab.relativePath)}
                      className="inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileTypeIcon name={tab.fileName} />
                      <span className="max-w-[120px] truncate">
                        {tab.fileName}
                      </span>
                      {tabDirty && (
                        <span
                          title={t("explorer.unsavedChanges")}
                          className="w-1.5 h-1.5 rounded-full bg-amber-400"
                        />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCloseTab(tab.relativePath)}
                      className="text-zinc-500 hover:text-white cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                if (editorExpanded) {
                  setEditorExpanded(false);
                  setPanelWithEditorWidth(580);
                } else {
                  setEditorExpanded(true);
                  setPanelWithEditorWidth(
                    Math.min(960, Math.floor(window.innerWidth * 0.68))
                  );
                }
              }}
              title={editorExpanded ? t("explorer.shrinkEditor") : t("explorer.expandEditor")}
              className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-white shrink-0 cursor-pointer"
            >
              {editorExpanded ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {/* Barra de ações do arquivo atual */}
          <div className="shrink-0 px-3 py-1.5 border-b border-zinc-800/70 bg-zinc-900/40 flex items-center justify-between gap-2 text-[11px]">
            <span
              title={activeTab.relativePath}
              className="font-mono text-zinc-400 truncate"
            >
              {activeTab.relativePath}
            </span>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleCopyActiveCode}
                title={t("explorer.copyCode")}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 cursor-pointer"
              >
                {copiedCode ? (
                  <Check className="w-3 h-3 text-emerald-400" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
              </button>

              <button
                type="button"
                onClick={handleReloadActiveFile}
                title={t("explorer.reloadFromDisk")}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3 h-3 ${loadingFile ? "animate-spin" : ""}`}
                />
              </button>

              <button
                type="button"
                disabled={!isDirty || savingFile}
                onClick={handleSaveActiveFile}
                title={t("explorer.saveChangesTitle")}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium transition cursor-pointer disabled:opacity-40 ${
                  savedFeedback
                    ? "bg-emerald-600 text-white"
                    : "bg-indigo-600 hover:bg-indigo-500 text-white"
                }`}
              >
                {savingFile ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : savedFeedback ? (
                  <Check className="w-3 h-3" />
                ) : (
                  <Save className="w-3 h-3" />
                )}
                <span>{savedFeedback ? t("explorer.saved") : t("explorer.save")}</span>
              </button>
            </div>
          </div>

          {/* Área de Edição com Numeração de Linhas */}
          <div className="flex-1 min-h-0 flex overflow-hidden relative font-mono text-xs leading-6">
            <div
              ref={gutterRef}
              aria-hidden="true"
              className="select-none overflow-hidden bg-zinc-950/90 border-r border-zinc-800/70 px-2.5 py-3 text-right text-[11px] text-zinc-600 shrink-0 min-w-[42px]"
            >
              {Array.from({ length: lineCount }, (_, idx) => (
                <div key={idx} className="leading-6">
                  {idx + 1}
                </div>
              ))}
            </div>

            <textarea
              ref={textareaRef}
              spellCheck={false}
              value={activeTab.content}
              onKeyDown={handleEditorKeyDown}
              onScroll={(e) => {
                if (gutterRef.current) {
                  gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                }
              }}
              onChange={(e) => {
                const nextVal = e.target.value;
                setOpenTabs((prev) =>
                  prev.map((t) =>
                    t.relativePath === activeTab.relativePath
                      ? { ...t, content: nextVal }
                      : t
                  )
                );
              }}
              className="flex-1 w-full h-full bg-transparent text-zinc-100 p-3 resize-none focus:outline-none overflow-auto whitespace-pre"
            />
          </div>

          {/* Rodapé do Editor */}
          <div className="shrink-0 px-3 py-1 border-t border-zinc-800/80 bg-zinc-950 flex items-center justify-between text-[10px] text-zinc-500">
            <span>
              {activeTab.extension
                ? activeTab.extension.toUpperCase()
                : "TEXTO"}{" "}
              · {lineCount} linhas
            </span>
            <span>Tab indenta · Ctrl+S salva</span>
          </div>
        </div>
      )}
    </div>
  );
}
