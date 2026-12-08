import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface GpuInfo {
  name: string;
  vendor: string;
  vramBytes: number;
  vramGb: number;
  dedicated: boolean;
}

export interface HardwareProfile {
  cpuName: string;
  physicalCores: number;
  logicalCores: number;
  totalRamBytes: number;
  availableRamBytes: number;
  totalRamGb: number;
  availableRamGb: number;
  gpus: GpuInfo[];
  primaryGpu: GpuInfo | null;
  hasVulkan: boolean;
  hasCuda: boolean;
  os: string;
  arch: string;
}

export interface EngineRecommendation {
  backend: string;
  backendLabel: string;
  recommendedTier: string;
  defaultGpuLayers: number;
  defaultCtxSize: number;
  defaultThreads: number;
  flashAttention: boolean;
  summary: string;
}

export interface SystemOverview {
  hardware: HardwareProfile;
  recommendation: EngineRecommendation;
}

export interface EngineStatus {
  installed: boolean;
  version: string | null;
  backend: string | null;
  installDir: string;
  serverRunning: boolean;
  serverPort: number | null;
  serverUrl: string | null;
  apiKey: string | null;
  modelAlias: string | null;
  portFallback: boolean;
  lanEnabled: boolean;
  lanUrl: string | null;
  loadedModelPath: string | null;
  loadedModelName: string | null;
  visionSupported: boolean;
  activeCtxSize: number | null;
  activeGpuLayers: number | null;
  recoveryNote: string | null;
  recentLogs: string[];
}

export interface ApiSettings {
  port: number;
  apiKey: string;
  allowLan: boolean;
  keepRunningInTray: boolean;
  autoLoadLastModel: boolean;
  lastModelPath: string | null;
  lastCtxSize: number | null;
  lastGpuLayers: number | null;
  language: string;
}

export interface ApiUsageStats {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  tokensPerSec: number | null;
  requestCount: number;
  activeRequests: number;
  lastEndpoint: string | null;
  lastUpdatedMs: number | null;
}

export interface EngineDownloadProgress {
  stage: "checking" | "downloading" | "extracting" | "done" | "error";
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  message: string;
}

export interface ModelFitReport {
  status: "fast" | "hybrid" | "heavy";
  label: string;
  detail: string;
  suggestedGpuLayers: number;
  suggestedCtxSize: number;
}

export interface LocalModelInspection {
  path: string;
  fileName: string;
  sizeBytes: number;
  sizeGb: number;
  fit: ModelFitReport;
}

export interface StartServerRequest {
  modelPath: string;
  mmprojPath?: string | null;
  ctxSize?: number;
  gpuLayers?: number;
  threads?: number;
  flashAttention?: boolean;
}

export interface CatalogModelItem {
  id: string;
  name: string;
  subtitle: string;
  description: string;
  category: "diario" | "equilibrado" | "avancado" | "codigo" | "visao" | string;
  categoryLabel: string;
  repoId: string;
  fileName: string;
  downloadUrl: string;
  sizeBytes: number;
  sizeGb: number;
  supportsVision: boolean;
  mmprojFileName: string | null;
  mmprojDownloadUrl: string | null;
  mmprojSizeBytes: number | null;
  mmprojInstalled: boolean;
  recommended: boolean;
  fit: ModelFitReport;
  installed: boolean;
  localPath: string | null;
  partialBytes: number;
  downloading: boolean;
}

export interface InstalledModelItem {
  id: string;
  name: string;
  fileName: string;
  path: string;
  sizeBytes: number;
  sizeGb: number;
  source: "catalog" | "huggingface" | "imported" | string;
  managed: boolean;
  supportsVision: boolean;
  mmprojPath: string | null;
  fit: ModelFitReport;
}

export interface StorageInfo {
  modelsDir: string;
  availableBytes: number;
  availableGb: number;
  totalBytes: number;
  totalGb: number;
  usedByModelsBytes: number;
  usedByModelsGb: number;
}

export interface ModelsOverview {
  catalog: CatalogModelItem[];
  installed: InstalledModelItem[];
  storage: StorageInfo;
}

export interface ModelDownloadRequest {
  modelId: string;
  displayName: string;
  fileName: string;
  downloadUrl: string;
  expectedSizeBytes?: number;
  mmprojFileName?: string | null;
  mmprojDownloadUrl?: string | null;
  mmprojExpectedSizeBytes?: number | null;
  source: "catalog" | "huggingface";
}

export interface ModelDownloadProgress {
  modelId: string;
  stage: "starting" | "downloading" | "paused" | "cancelled" | "done" | "error";
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  message: string;
}

export interface HfRepoSummary {
  repoId: string;
  downloads: number;
  likes: number;
}

export interface HfGgufFile {
  repoId: string;
  fileName: string;
  downloadUrl: string;
  sizeBytes: number;
  sizeGb: number;
  fit: ModelFitReport;
}

export type PermissionMode = "plan" | "edit" | "yolo";

export interface Conversation {
  id: string;
  title: string;
  modelName: string | null;
  profileId: string;
  systemPrompt: string;
  workspaceDir: string | null;
  permissionMode: PermissionMode | string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: "user" | "assistant" | "context_reset";
  content: string;
  reasoning: string | null;
  toolEvents: string | null;
  imagesJson: string | null;
  tokensPerSec: number | null;
  completionTokens: number | null;
  promptTokens: number | null;
  createdAt: number;
}

export interface AddMessageRequest {
  conversationId: string;
  role: "user" | "assistant" | "context_reset";
  content: string;
  reasoning?: string | null;
  toolEvents?: string | null;
  imagesJson?: string | null;
  tokensPerSec?: number | null;
  completionTokens?: number | null;
  promptTokens?: number | null;
  modelName?: string | null;
}

export interface ImageAttachmentPayload {
  fileName: string;
  mimeType: string;
  dataUrl: string;
  sizeBytes: number;
}

export interface SkillItem {
  id: string;
  name: string;
  trigger: string;
  description: string;
  instructions: string;
  enabled: boolean;
  alwaysActive: boolean;
  builtin: boolean;
  filePath: string;
}

export interface SaveSkillRequest {
  id?: string | null;
  name: string;
  trigger: string;
  description: string;
  instructions: string;
  enabled: boolean;
  alwaysActive: boolean;
}

export interface PluginParameter {
  name: string;
  paramType: "string" | "number" | "boolean" | string;
  description: string;
  required: boolean;
}

export interface McpDiscoveredTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface PluginItem {
  id: string;
  name: string;
  description: string;
  kind: "http" | "script" | "mcp_http" | string;
  enabled: boolean;
  builtin: boolean;
  requiresApproval: boolean;
  toolName: string | null;
  parameters: PluginParameter[];
  httpMethod: string | null;
  urlTemplate: string | null;
  headers: Record<string, string>;
  bodyTemplate: string | null;
  command: string | null;
  argsTemplate: string[];
  mcpEndpoint: string | null;
  mcpTools: McpDiscoveredTool[];
}

export interface RegistrySkillResult {
  id: string;
  source: string;
  skillId: string;
  name: string;
  installs: number;
  skillsShUrl: string;
}

export interface ExtensionsOverview {
  skills: SkillItem[];
  plugins: PluginItem[];
  skillsDir: string;
  pluginsDir: string;
}

export interface WorkspaceNode {
  name: string;
  relativePath: string;
  isDir: boolean;
  sizeBytes: number;
  modifiedMs: number;
  childrenLoaded: boolean;
  children: WorkspaceNode[];
}

export interface WorkspaceFileContent {
  relativePath: string;
  fileName: string;
  extension: string;
  content: string;
  sizeBytes: number;
  lineCount: number;
  modifiedMs: number;
}

export interface TerminalOutputEvent {
  stream: "stdout" | "stderr" | "system";
  text: string;
}

export interface TerminalStatus {
  running: boolean;
  cwd: string;
}

export interface ToolExecutionResult {
  ok: boolean;
  toolName: string;
  displayLabel: string;
  summary: string;
  output: string;
}

export interface AttachmentPayload {
  path: string;
  fileName: string;
  extension: string;
  charCount: number;
  estimatedTokens: number;
  truncated: boolean;
  content: string;
}

export interface SnapshotFile {
  relativePath: string;
  existed: boolean;
  previousContent: string;
}

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  releaseNotes: string;
  installerName: string | null;
  installerUrl: string | null;
  installerSize: number | null;
  sha256Url: string | null;
}

export interface AppUpdateProgress {
  stage: "checking" | "downloading" | "verifying" | "installing" | "error";
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  message: string;
}

export const tauriApi = {
  getSystemOverview: () => invoke<SystemOverview>("get_system_overview"),
  getEngineStatus: () => invoke<EngineStatus>("get_engine_status"),
  installEngine: (backend?: string) =>
    invoke<EngineStatus>("install_engine", { backend: backend ?? null }),
  listComputeDevices: () => invoke<string[]>("list_compute_devices"),
  inspectLocalModel: (modelPath: string) =>
    invoke<LocalModelInspection>("inspect_local_model", { modelPath }),
  startLlamaServer: (request: StartServerRequest) =>
    invoke<EngineStatus>("start_llama_server", { request }),
  stopLlamaServer: () => invoke<EngineStatus>("stop_llama_server"),
  getApiSettings: () => invoke<ApiSettings>("get_api_settings"),
  updateApiPort: (port: number) =>
    invoke<ApiSettings>("update_api_port", { port }),
  regenerateApiKey: () => invoke<ApiSettings>("regenerate_api_key"),
  setApiAllowLan: (allow: boolean) =>
    invoke<ApiSettings>("set_api_allow_lan", { allow }),
  setKeepRunningInTray: (keep: boolean) =>
    invoke<ApiSettings>("set_keep_running_in_tray", { keep }),
  setAutoLoadLastModel: (enabled: boolean) =>
    invoke<ApiSettings>("set_auto_load_last_model", { enabled }),
  setAppLanguage: (language: string) =>
    invoke<ApiSettings>("set_app_language", { language }),
  getApiUsage: () => invoke<ApiUsageStats>("get_api_usage"),
  resetApiUsage: () => invoke<ApiUsageStats>("reset_api_usage"),
  onApiUsageUpdated: (
    cb: (stats: ApiUsageStats) => void
  ): Promise<UnlistenFn> =>
    listen<ApiUsageStats>("api-usage-updated", (event) => cb(event.payload)),
  onEngineStatusChanged: (cb: () => void): Promise<UnlistenFn> =>
    listen("engine-status-changed", () => cb()),

  getModelsOverview: () => invoke<ModelsOverview>("get_models_overview"),
  downloadModel: (request: ModelDownloadRequest) =>
    invoke<string>("download_model", { request }),
  pauseModelDownload: (modelId: string) =>
    invoke<boolean>("pause_model_download", { modelId }),
  cancelModelDownload: (modelId: string, fileName: string) =>
    invoke<void>("cancel_model_download", { modelId, fileName }),
  importLocalModel: (modelPath: string) =>
    invoke<ModelsOverview>("import_local_model", { modelPath }),
  deleteInstalledModel: (modelPath: string) =>
    invoke<ModelsOverview>("delete_installed_model", { modelPath }),
  searchHuggingfaceModels: (query: string) =>
    invoke<HfRepoSummary[]>("search_huggingface_models", { query }),
  listHfRepoFiles: (repoId: string) =>
    invoke<HfGgufFile[]>("list_hf_repo_files", { repoId }),

  listConversations: () => invoke<Conversation[]>("list_conversations"),
  createConversation: (params?: {
    title?: string;
    modelName?: string | null;
    profileId?: string;
    systemPrompt?: string;
    workspaceDir?: string | null;
    permissionMode?: PermissionMode;
  }) =>
    invoke<Conversation>("create_conversation", {
      title: params?.title ?? null,
      modelName: params?.modelName ?? null,
      profileId: params?.profileId ?? "balanced",
      systemPrompt: params?.systemPrompt ?? "",
      workspaceDir: params?.workspaceDir ?? null,
      permissionMode: params?.permissionMode ?? "edit",
    }),
  getConversationMessages: (conversationId: string) =>
    invoke<ChatMessage[]>("get_conversation_messages", { conversationId }),
  addChatMessage: (request: AddMessageRequest) =>
    invoke<ChatMessage>("add_chat_message", { request }),
  renameConversation: (conversationId: string, title: string) =>
    invoke<void>("rename_conversation", { conversationId, title }),
  updateConversationSettings: (
    conversationId: string,
    profileId: string,
    systemPrompt: string
  ) =>
    invoke<void>("update_conversation_settings", {
      conversationId,
      profileId,
      systemPrompt,
    }),
  setConversationWorkspace: (
    conversationId: string,
    workspaceDir: string | null
  ) =>
    invoke<void>("set_conversation_workspace", {
      conversationId,
      workspaceDir,
    }),
  setConversationPermissionMode: (
    conversationId: string,
    permissionMode: PermissionMode
  ) =>
    invoke<void>("set_conversation_permission_mode", {
      conversationId,
      permissionMode,
    }),
  deleteConversation: (conversationId: string) =>
    invoke<void>("delete_conversation", { conversationId }),
  readAttachmentFile: (filePath: string, maxChars?: number) =>
    invoke<AttachmentPayload>("read_attachment_file", {
      filePath,
      maxChars: maxChars ?? null,
    }),
  readImageFile: (filePath: string) =>
    invoke<ImageAttachmentPayload>("read_image_file", { filePath }),
  executeTool: (
    name: string,
    argsJson: string,
    webEnabled: boolean,
    terminalEnabled: boolean,
    workspaceDir: string | null,
    writeApproved: boolean
  ) =>
    invoke<ToolExecutionResult>("execute_tool", {
      name,
      arguments: argsJson,
      webEnabled,
      terminalEnabled,
      workspaceDir,
      writeApproved,
    }),

  getExtensionsOverview: () =>
    invoke<ExtensionsOverview>("get_extensions_overview"),
  saveSkill: (request: SaveSkillRequest) =>
    invoke<ExtensionsOverview>("save_skill", { request }),
  toggleSkill: (
    skillId: string,
    enabled: boolean,
    alwaysActive?: boolean | null
  ) =>
    invoke<ExtensionsOverview>("toggle_skill", {
      skillId,
      enabled,
      alwaysActive: alwaysActive ?? null,
    }),
  deleteSkill: (skillId: string) =>
    invoke<ExtensionsOverview>("delete_skill", { skillId }),
  importSkillFile: (filePath: string) =>
    invoke<ExtensionsOverview>("import_skill_file", { filePath }),
  savePlugin: (plugin: PluginItem) =>
    invoke<ExtensionsOverview>("save_plugin", { plugin }),
  togglePlugin: (pluginId: string, enabled: boolean) =>
    invoke<ExtensionsOverview>("toggle_plugin", { pluginId, enabled }),
  deletePlugin: (pluginId: string) =>
    invoke<ExtensionsOverview>("delete_plugin", { pluginId }),
  importPluginFile: (filePath: string) =>
    invoke<ExtensionsOverview>("import_plugin_file", { filePath }),
  syncMcpPluginTools: (pluginId: string) =>
    invoke<ExtensionsOverview>("sync_mcp_plugin_tools", { pluginId }),
  executePluginTool: (
    pluginId: string,
    toolName: string,
    argsJson: string,
    approved: boolean
  ) =>
    invoke<ToolExecutionResult>("execute_plugin_tool", {
      pluginId,
      toolName,
      arguments: argsJson,
      approved,
    }),
  searchSkillsRegistry: (query: string) =>
    invoke<RegistrySkillResult[]>("search_skills_registry", { query }),
  installSkillFromRegistry: (source: string, skillId: string) =>
    invoke<ExtensionsOverview>("install_skill_from_registry", {
      source,
      skillId,
    }),
  executeRegistryTool: (name: string, argsJson: string, approved: boolean) =>
    invoke<ToolExecutionResult>("execute_registry_tool", {
      name,
      arguments: argsJson,
      approved,
    }),

  listWorkspaceTree: (workspaceDir: string) =>
    invoke<WorkspaceNode[]>("list_workspace_tree", { workspaceDir }),
  listWorkspaceDir: (workspaceDir: string, relativePath: string) =>
    invoke<WorkspaceNode[]>("list_workspace_dir", {
      workspaceDir,
      relativePath,
    }),
  readWorkspaceTextFile: (workspaceDir: string, relativePath: string) =>
    invoke<WorkspaceFileContent>("read_workspace_text_file", {
      workspaceDir,
      relativePath,
    }),
  writeWorkspaceTextFile: (
    workspaceDir: string,
    relativePath: string,
    content: string
  ) =>
    invoke<WorkspaceFileContent>("write_workspace_text_file", {
      workspaceDir,
      relativePath,
      content,
    }),
  createWorkspaceEntry: (
    workspaceDir: string,
    relativePath: string,
    isDir: boolean
  ) =>
    invoke<void>("create_workspace_entry", {
      workspaceDir,
      relativePath,
      isDir,
    }),
  restoreWorkspaceSnapshot: (workspaceDir: string, files: SnapshotFile[]) =>
    invoke<number>("restore_workspace_snapshot", { workspaceDir, files }),

  checkAppUpdate: () => invoke<AppUpdateInfo>("check_app_update"),
  installAppUpdate: () => invoke<void>("install_app_update"),
  onAppUpdateProgress: (
    cb: (progress: AppUpdateProgress) => void
  ): Promise<UnlistenFn> =>
    listen<AppUpdateProgress>("app-update-progress", (event) => cb(event.payload)),

  startTerminal: (cwd?: string | null) =>
    invoke<TerminalStatus>("start_terminal", { cwd: cwd ?? null }),
  sendTerminalCommand: (command: string, fallbackCwd?: string | null) =>
    invoke<void>("send_terminal_command", {
      command,
      fallbackCwd: fallbackCwd ?? null,
    }),
  restartTerminal: (cwd?: string | null) =>
    invoke<TerminalStatus>("restart_terminal", { cwd: cwd ?? null }),

  onTerminalOutput: (
    cb: (ev: TerminalOutputEvent) => void
  ): Promise<UnlistenFn> =>
    listen<TerminalOutputEvent>("terminal-output", (e) => cb(e.payload)),

  onDownloadProgress: (
    cb: (progress: EngineDownloadProgress) => void
  ): Promise<UnlistenFn> =>
    listen<EngineDownloadProgress>("engine-download-progress", (e) =>
      cb(e.payload)
    ),

  onModelDownloadProgress: (
    cb: (progress: ModelDownloadProgress) => void
  ): Promise<UnlistenFn> =>
    listen<ModelDownloadProgress>("model-download-progress", (e) =>
      cb(e.payload)
    ),

  onEngineLog: (cb: (line: string) => void): Promise<UnlistenFn> =>
    listen<string>("engine-log", (e) => cb(e.payload)),
};
