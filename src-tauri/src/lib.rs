mod api_proxy;
mod api_settings;
mod attachments;
mod db;
mod engine;
mod extensions;
mod hardware;
mod models;
mod planner;
mod terminal;
mod tools;
mod updater;
mod workspace;

use api_proxy::ApiUsageStats;
use api_settings::ApiSettings;
use attachments::{AttachmentPayload, ImageAttachmentPayload};
use db::{AddMessageRequest, ChatMessage, Conversation, DbState};
use engine::{EngineState, EngineStatus, LocalModelInspection, StartServerRequest};
use extensions::{ExtensionsOverview, PluginItem, RegistrySkillResult, SaveSkillRequest};
use terminal::{TerminalState, TerminalStatus};
use tools::ToolExecutionResult;
use updater::AppUpdateInfo;
use workspace::{SnapshotFile, WorkspaceFileContent, WorkspaceNode};
use hardware::HardwareProfile;
use models::{
    DownloadManager, HfGgufFile, HfRepoSummary, ModelDownloadRequest, ModelsOverview,
};
use planner::EngineRecommendation;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WindowEvent};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SystemOverview {
    hardware: HardwareProfile,
    recommendation: EngineRecommendation,
}

#[tauri::command]
fn get_system_overview() -> SystemOverview {
    let hardware = hardware::detect_hardware();
    let recommendation = planner::recommend_engine(&hardware);
    SystemOverview {
        hardware,
        recommendation,
    }
}

#[tauri::command]
async fn get_engine_status(
    app: AppHandle,
    state: State<'_, EngineState>,
) -> Result<EngineStatus, String> {
    state.status(&app).await
}

#[tauri::command]
async fn install_engine(
    app: AppHandle,
    state: State<'_, EngineState>,
    backend: Option<String>,
) -> Result<EngineStatus, String> {
    let hw = hardware::detect_hardware();
    engine::install_or_update_engine(&app, &state, &hw, backend).await
}

#[tauri::command]
async fn list_compute_devices(app: AppHandle) -> Result<Vec<String>, String> {
    engine::list_engine_devices(&app).await
}

#[tauri::command]
fn inspect_local_model(model_path: String) -> Result<LocalModelInspection, String> {
    let hw = hardware::detect_hardware();
    engine::inspect_local_model(&hw, &model_path)
}

#[tauri::command]
async fn start_llama_server(
    app: AppHandle,
    state: State<'_, EngineState>,
    request: StartServerRequest,
) -> Result<EngineStatus, String> {
    let hw = hardware::detect_hardware();
    engine::start_server(&app, &state, &hw, request).await
}

#[tauri::command]
fn get_api_settings(app: AppHandle) -> Result<ApiSettings, String> {
    api_settings::load(&app)
}

#[tauri::command]
fn update_api_port(app: AppHandle, port: u16) -> Result<ApiSettings, String> {
    api_settings::set_port(&app, port)
}

#[tauri::command]
fn regenerate_api_key(app: AppHandle) -> Result<ApiSettings, String> {
    api_settings::regenerate_key(&app)
}

#[tauri::command]
fn set_api_allow_lan(app: AppHandle, allow: bool) -> Result<ApiSettings, String> {
    api_settings::set_allow_lan(&app, allow)
}

#[tauri::command]
fn set_keep_running_in_tray(app: AppHandle, keep: bool) -> Result<ApiSettings, String> {
    api_settings::set_keep_running_in_tray(&app, keep)
}

#[tauri::command]
fn set_auto_load_last_model(app: AppHandle, enabled: bool) -> Result<ApiSettings, String> {
    api_settings::set_auto_load_last_model(&app, enabled)
}

#[tauri::command]
fn set_app_language(app: AppHandle, language: String) -> Result<ApiSettings, String> {
    let settings = api_settings::set_language(&app, &language)?;
    refresh_tray(&app);
    Ok(settings)
}

#[tauri::command]
fn get_api_usage(state: State<'_, EngineState>) -> ApiUsageStats {
    state.api_usage()
}

#[tauri::command]
fn reset_api_usage(app: AppHandle, state: State<'_, EngineState>) -> ApiUsageStats {
    state.usage_tracker().reset(&app);
    state.api_usage()
}

#[tauri::command]
async fn check_app_update() -> Result<AppUpdateInfo, String> {
    updater::check_for_app_update().await
}

#[tauri::command]
async fn install_app_update(app: AppHandle) -> Result<(), String> {
    updater::download_and_install_app_update(&app).await
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

struct TrayMenuState {
    model_item: tauri::menu::MenuItem<tauri::Wry>,
    context_item: tauri::menu::MenuItem<tauri::Wry>,
    open_item: tauri::menu::MenuItem<tauri::Wry>,
    stop_item: tauri::menu::MenuItem<tauri::Wry>,
    quit_item: tauri::menu::MenuItem<tauri::Wry>,
}

fn format_thousands(n: u64) -> String {
    let s = n.to_string();
    let mut out = String::with_capacity(s.len() + s.len() / 3);
    for (idx, ch) in s.chars().rev().enumerate() {
        if idx > 0 && idx % 3 == 0 {
            out.push('.');
        }
        out.push(ch);
    }
    out.chars().rev().collect()
}

fn truncate_str(s: &str, max_chars: usize) -> String {
    let count = s.chars().count();
    if count <= max_chars {
        s.to_string()
    } else {
        let mut truncated: String = s.chars().take(max_chars.saturating_sub(3)).collect();
        truncated.push_str("...");
        truncated
    }
}

pub fn refresh_tray(app: &AppHandle) {
    let Some(engine_state) = app.try_state::<EngineState>() else {
        return;
    };
    let is_en = api_settings::load(app)
        .map(|s| s.language == "en")
        .unwrap_or(false);
    let summary = engine_state.running_summary();
    let usage = engine_state.api_usage();

    let (tooltip, model_label, context_label, can_stop) = match summary {
        Some((model_name, ctx_limit)) => {
            let used = usage.total_tokens;
            let pct = if ctx_limit > 0 {
                ((used as f64 / ctx_limit as f64) * 100.0).round().min(100.0) as u64
            } else {
                0
            };
            let used_fmt = format_thousands(used);
            let limit_fmt = format_thousands(ctx_limit as u64);
            let active_tag = if usage.active_requests > 0 {
                if is_en { " (processing...)" } else { " (processando...)" }
            } else {
                ""
            };
            let tps_tag = usage
                .tokens_per_sec
                .map(|t| format!(" · {t:.1} tok/s"))
                .unwrap_or_default();
            let ctx_word = if is_en { "Context" } else { "Contexto" };
            let ai_word = if is_en { "AI" } else { "IA" };

            let tip = format!(
                "Lokal — {}\n{}: {} / {} ({}%){}",
                truncate_str(&model_name, 45),
                ctx_word,
                used_fmt,
                limit_fmt,
                pct,
                active_tag
            );
            let m_lbl = format!("{}: {}", ai_word, truncate_str(&model_name, 48));
            let c_lbl = format!(
                "{}: {} / {} ({}%){}{}",
                ctx_word, used_fmt, limit_fmt, pct, tps_tag, active_tag
            );
            (tip, m_lbl, c_lbl, true)
        }
        None => {
            if is_en {
                (
                    "Lokal — No active model".to_string(),
                    "AI: None loaded".to_string(),
                    "Context: —".to_string(),
                    false,
                )
            } else {
                (
                    "Lokal — Nenhum modelo ativo".to_string(),
                    "IA: Nenhuma carregada".to_string(),
                    "Contexto: —".to_string(),
                    false,
                )
            }
        }
    };

    if let Some(tray) = app.tray_by_id("lokal-tray") {
        let _ = tray.set_tooltip(Some(truncate_str(&tooltip, 125)));
    }
    if let Some(menu_state) = app.try_state::<TrayMenuState>() {
        let _ = menu_state.model_item.set_text(model_label);
        let _ = menu_state.context_item.set_text(context_label);
        let _ = menu_state
            .open_item
            .set_text(if is_en { "Open Lokal" } else { "Abrir Lokal" });
        let _ = menu_state.stop_item.set_text(if is_en {
            "Stop loaded model"
        } else {
            "Parar modelo carregado"
        });
        let _ = menu_state
            .quit_item
            .set_text(if is_en { "Quit Lokal" } else { "Sair do Lokal" });
        let _ = menu_state.stop_item.set_enabled(can_stop);
    }
}

fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let model_item = MenuItem::with_id(
        app,
        "tray_model_info",
        "IA: Nenhuma carregada",
        false,
        None::<&str>,
    )?;
    let context_item =
        MenuItem::with_id(app, "tray_context_info", "Contexto: —", false, None::<&str>)?;
    let sep_info = PredefinedMenuItem::separator(app)?;
    let open = MenuItem::with_id(app, "tray_open", "Abrir Lokal", true, None::<&str>)?;
    let stop = MenuItem::with_id(app, "tray_stop", "Parar modelo carregado", false, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "tray_quit", "Sair do Lokal", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &model_item,
            &context_item,
            &sep_info,
            &open,
            &stop,
            &separator,
            &quit,
        ],
    )?;

    app.manage(TrayMenuState {
        model_item,
        context_item,
        open_item: open,
        stop_item: stop,
        quit_item: quit,
    });

    let mut builder = TrayIconBuilder::with_id("lokal-tray")
        .tooltip("Lokal — Nenhum modelo ativo")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray_open" => show_main_window(app),
            "tray_stop" => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    let state = app.state::<EngineState>().inner().clone();
                    let _ = state.stop_server(&app).await;
                    let _ = app.emit("engine-status-changed", ());
                });
            }
            "tray_quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

#[tauri::command]
async fn stop_llama_server(
    app: AppHandle,
    state: State<'_, EngineState>,
) -> Result<EngineStatus, String> {
    state.stop_server(&app).await?;
    state.status(&app).await
}

#[tauri::command]
async fn get_models_overview(
    app: AppHandle,
    downloads: State<'_, DownloadManager>,
) -> Result<ModelsOverview, String> {
    let hw = hardware::detect_hardware();
    models::get_models_overview(&app, &downloads, &hw).await
}

#[tauri::command]
async fn download_model(
    app: AppHandle,
    downloads: State<'_, DownloadManager>,
    request: ModelDownloadRequest,
) -> Result<String, String> {
    models::download_model(&app, &downloads, request).await
}

#[tauri::command]
async fn pause_model_download(
    downloads: State<'_, DownloadManager>,
    model_id: String,
) -> Result<bool, String> {
    Ok(downloads.pause(&model_id).await)
}

#[tauri::command]
async fn cancel_model_download(
    app: AppHandle,
    downloads: State<'_, DownloadManager>,
    model_id: String,
    file_name: String,
) -> Result<(), String> {
    models::cancel_or_cleanup_download(&app, &downloads, &model_id, &file_name).await
}

#[tauri::command]
async fn import_local_model(
    app: AppHandle,
    downloads: State<'_, DownloadManager>,
    model_path: String,
) -> Result<ModelsOverview, String> {
    models::register_imported_model(&app, &model_path)?;
    let hw = hardware::detect_hardware();
    models::get_models_overview(&app, &downloads, &hw).await
}

#[tauri::command]
async fn delete_installed_model(
    app: AppHandle,
    engine_state: State<'_, EngineState>,
    downloads: State<'_, DownloadManager>,
    model_path: String,
) -> Result<ModelsOverview, String> {
    let status = engine_state.status(&app).await?;
    if status
        .loaded_model_path
        .as_deref()
        .map(|p| p.eq_ignore_ascii_case(&model_path))
        .unwrap_or(false)
    {
        engine_state.stop_server(&app).await?;
    }

    models::delete_installed_model(&app, &model_path)?;
    let hw = hardware::detect_hardware();
    models::get_models_overview(&app, &downloads, &hw).await
}

#[tauri::command]
async fn search_huggingface_models(query: String) -> Result<Vec<HfRepoSummary>, String> {
    models::search_huggingface_gguf(&query).await
}

#[tauri::command]
async fn list_hf_repo_files(repo_id: String) -> Result<Vec<HfGgufFile>, String> {
    let hw = hardware::detect_hardware();
    models::list_hf_repo_gguf_files(&repo_id, &hw).await
}

// --- Histórico de Chat (SQLite) ---

#[tauri::command]
fn list_conversations(app: AppHandle, db: State<'_, DbState>) -> Result<Vec<Conversation>, String> {
    db::list_conversations(&app, &db)
}

#[tauri::command]
fn create_conversation(
    app: AppHandle,
    db: State<'_, DbState>,
    title: Option<String>,
    model_name: Option<String>,
    profile_id: Option<String>,
    system_prompt: Option<String>,
    workspace_dir: Option<String>,
    permission_mode: Option<String>,
) -> Result<Conversation, String> {
    db::create_conversation(
        &app,
        &db,
        title,
        model_name,
        profile_id,
        system_prompt,
        workspace_dir,
        permission_mode,
    )
}

#[tauri::command]
fn get_conversation_messages(
    app: AppHandle,
    db: State<'_, DbState>,
    conversation_id: String,
) -> Result<Vec<ChatMessage>, String> {
    db::get_conversation_messages(&app, &db, &conversation_id)
}

#[tauri::command]
fn add_chat_message(
    app: AppHandle,
    db: State<'_, DbState>,
    request: AddMessageRequest,
) -> Result<ChatMessage, String> {
    db::add_message(&app, &db, request)
}

#[tauri::command]
fn rename_conversation(
    app: AppHandle,
    db: State<'_, DbState>,
    conversation_id: String,
    title: String,
) -> Result<(), String> {
    db::rename_conversation(&app, &db, &conversation_id, &title)
}

#[tauri::command]
fn update_conversation_settings(
    app: AppHandle,
    db: State<'_, DbState>,
    conversation_id: String,
    profile_id: String,
    system_prompt: String,
) -> Result<(), String> {
    db::update_conversation_settings(&app, &db, &conversation_id, &profile_id, &system_prompt)
}

#[tauri::command]
fn set_conversation_workspace(
    app: AppHandle,
    db: State<'_, DbState>,
    conversation_id: String,
    workspace_dir: Option<String>,
) -> Result<(), String> {
    db::set_conversation_workspace(&app, &db, &conversation_id, workspace_dir)
}

#[tauri::command]
fn set_conversation_permission_mode(
    app: AppHandle,
    db: State<'_, DbState>,
    conversation_id: String,
    permission_mode: String,
) -> Result<(), String> {
    db::set_conversation_permission_mode(&app, &db, &conversation_id, &permission_mode)
}

#[tauri::command]
fn delete_conversation(
    app: AppHandle,
    db: State<'_, DbState>,
    conversation_id: String,
) -> Result<(), String> {
    db::delete_conversation(&app, &db, &conversation_id)
}

#[tauri::command]
async fn read_attachment_file(
    file_path: String,
    max_chars: Option<usize>,
) -> Result<AttachmentPayload, String> {
    attachments::read_attachment_file(file_path, max_chars).await
}

#[tauri::command]
async fn read_image_file(file_path: String) -> Result<ImageAttachmentPayload, String> {
    attachments::read_image_file(file_path).await
}

#[tauri::command]
async fn execute_tool(
    name: String,
    arguments: String,
    web_enabled: bool,
    terminal_enabled: bool,
    workspace_dir: Option<String>,
    write_approved: bool,
) -> ToolExecutionResult {
    tools::execute_tool(
        &name,
        &arguments,
        web_enabled,
        terminal_enabled,
        workspace_dir.as_deref(),
        write_approved,
    )
    .await
}

// --- Skills & Plugins ---

#[tauri::command]
fn get_extensions_overview(app: AppHandle) -> Result<ExtensionsOverview, String> {
    extensions::get_extensions_overview(&app)
}

#[tauri::command]
fn save_skill(app: AppHandle, request: SaveSkillRequest) -> Result<ExtensionsOverview, String> {
    extensions::save_skill(&app, request)
}

#[tauri::command]
fn toggle_skill(
    app: AppHandle,
    skill_id: String,
    enabled: bool,
    always_active: Option<bool>,
) -> Result<ExtensionsOverview, String> {
    extensions::toggle_skill(&app, &skill_id, enabled, always_active)
}

#[tauri::command]
fn delete_skill(app: AppHandle, skill_id: String) -> Result<ExtensionsOverview, String> {
    extensions::delete_skill(&app, &skill_id)
}

#[tauri::command]
fn import_skill_file(app: AppHandle, file_path: String) -> Result<ExtensionsOverview, String> {
    extensions::import_skill_file(&app, &file_path)
}

#[tauri::command]
fn save_plugin(app: AppHandle, plugin: PluginItem) -> Result<ExtensionsOverview, String> {
    extensions::save_plugin(&app, plugin)
}

#[tauri::command]
fn toggle_plugin(
    app: AppHandle,
    plugin_id: String,
    enabled: bool,
) -> Result<ExtensionsOverview, String> {
    extensions::toggle_plugin(&app, &plugin_id, enabled)
}

#[tauri::command]
fn delete_plugin(app: AppHandle, plugin_id: String) -> Result<ExtensionsOverview, String> {
    extensions::delete_plugin(&app, &plugin_id)
}

#[tauri::command]
fn import_plugin_file(app: AppHandle, file_path: String) -> Result<ExtensionsOverview, String> {
    extensions::import_plugin_file(&app, &file_path)
}

#[tauri::command]
async fn sync_mcp_plugin_tools(
    app: AppHandle,
    plugin_id: String,
) -> Result<ExtensionsOverview, String> {
    extensions::sync_mcp_plugin_tools(&app, &plugin_id).await
}

#[tauri::command]
async fn execute_plugin_tool(
    app: AppHandle,
    plugin_id: String,
    tool_name: String,
    arguments: String,
    approved: bool,
) -> ToolExecutionResult {
    extensions::execute_plugin_tool(&app, &plugin_id, &tool_name, &arguments, approved).await
}

#[tauri::command]
async fn search_skills_registry(query: String) -> Result<Vec<RegistrySkillResult>, String> {
    extensions::search_skills_registry(&query).await
}

#[tauri::command]
async fn install_skill_from_registry(
    app: AppHandle,
    source: String,
    skill_id: String,
) -> Result<ExtensionsOverview, String> {
    let (_, overview) = extensions::install_skill_from_registry(&app, &source, &skill_id).await?;
    Ok(overview)
}

#[tauri::command]
async fn execute_registry_tool(
    app: AppHandle,
    name: String,
    arguments: String,
    approved: bool,
) -> ToolExecutionResult {
    extensions::execute_registry_tool(&app, &name, &arguments, approved).await
}

// --- Explorer e Editor da Pasta Vinculada ---

#[tauri::command]
async fn list_workspace_tree(workspace_dir: String) -> Result<Vec<WorkspaceNode>, String> {
    workspace::list_workspace_tree(workspace_dir).await
}

#[tauri::command]
async fn list_workspace_dir(
    workspace_dir: String,
    relative_path: String,
) -> Result<Vec<WorkspaceNode>, String> {
    workspace::list_workspace_dir(workspace_dir, relative_path).await
}

#[tauri::command]
async fn read_workspace_text_file(
    workspace_dir: String,
    relative_path: String,
) -> Result<WorkspaceFileContent, String> {
    workspace::read_workspace_text_file(workspace_dir, relative_path).await
}

#[tauri::command]
async fn write_workspace_text_file(
    workspace_dir: String,
    relative_path: String,
    content: String,
) -> Result<WorkspaceFileContent, String> {
    workspace::write_workspace_text_file(workspace_dir, relative_path, content).await
}

#[tauri::command]
async fn create_workspace_entry(
    workspace_dir: String,
    relative_path: String,
    is_dir: bool,
) -> Result<(), String> {
    workspace::create_workspace_entry(workspace_dir, relative_path, is_dir).await
}

#[tauri::command]
async fn restore_workspace_snapshot(
    workspace_dir: String,
    files: Vec<SnapshotFile>,
) -> Result<usize, String> {
    workspace::restore_workspace_snapshot(workspace_dir, files).await
}

// --- Terminal Integrado (Ctrl+J) ---

#[tauri::command]
async fn start_terminal(
    app: AppHandle,
    terminal_state: State<'_, TerminalState>,
    cwd: Option<String>,
) -> Result<TerminalStatus, String> {
    terminal::start_terminal(&app, &terminal_state, cwd).await
}

#[tauri::command]
async fn send_terminal_command(
    app: AppHandle,
    terminal_state: State<'_, TerminalState>,
    command: String,
    fallback_cwd: Option<String>,
) -> Result<(), String> {
    terminal::send_terminal_command(&app, &terminal_state, command, fallback_cwd).await
}

#[tauri::command]
async fn restart_terminal(
    app: AppHandle,
    terminal_state: State<'_, TerminalState>,
    cwd: Option<String>,
) -> Result<TerminalStatus, String> {
    terminal::restart_terminal(&app, &terminal_state, cwd).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let engine_state = EngineState::new();
    let download_manager = DownloadManager::new();
    let db_state = DbState::new();
    let terminal_state = TerminalState::new();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(engine_state)
        .manage(download_manager)
        .manage(db_state)
        .manage(terminal_state)
        .setup(|app| {
            if let Err(e) = setup_tray(app.handle()) {
                eprintln!("[Lokal] Não foi possível criar o ícone na bandeja: {e}");
            } else {
                refresh_tray(app.handle());
            }

            if let Ok(settings) = api_settings::load(app.handle()) {
                if settings.auto_load_last_model {
                    if let Some(model_path) = settings.last_model_path {
                        let app_handle = app.handle().clone();
                        tauri::async_runtime::spawn(async move {
                            let bin_exists = engine::engine_dir(&app_handle)
                                .map(|d| engine::server_binary_path(&d).exists())
                                .unwrap_or(false);
                            if !bin_exists || !std::path::Path::new(&model_path).exists() {
                                return;
                            }
                            let state = app_handle.state::<EngineState>().inner().clone();
                            let hw = hardware::detect_hardware();
                            let req = StartServerRequest {
                                model_path,
                                mmproj_path: None,
                                ctx_size: settings.last_ctx_size,
                                gpu_layers: settings.last_gpu_layers,
                                threads: None,
                                flash_attention: None,
                            };
                            if let Err(err) = engine::start_server(&app_handle, &state, &hw, req).await {
                                state
                                    .push_log(
                                        &app_handle,
                                        format!("[Lokal] Não foi possível carregar o último modelo automaticamente: {err}"),
                                    )
                                    .await;
                            }
                            let _ = app_handle.emit("engine-status-changed", ());
                        });
                    }
                }
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let keep = window.label() == "main"
                    && api_settings::load(window.app_handle())
                        .map(|s| s.keep_running_in_tray)
                        .unwrap_or(false);
                if keep {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_system_overview,
            get_engine_status,
            install_engine,
            list_compute_devices,
            inspect_local_model,
            start_llama_server,
            stop_llama_server,
            get_api_settings,
            update_api_port,
            regenerate_api_key,
            set_api_allow_lan,
            set_keep_running_in_tray,
            set_auto_load_last_model,
            set_app_language,
            get_api_usage,
            reset_api_usage,
            check_app_update,
            install_app_update,
            get_models_overview,
            download_model,
            pause_model_download,
            cancel_model_download,
            import_local_model,
            delete_installed_model,
            search_huggingface_models,
            list_hf_repo_files,
            list_conversations,
            create_conversation,
            get_conversation_messages,
            add_chat_message,
            rename_conversation,
            update_conversation_settings,
            set_conversation_workspace,
            set_conversation_permission_mode,
            delete_conversation,
            read_attachment_file,
            read_image_file,
            execute_tool,
            get_extensions_overview,
            save_skill,
            toggle_skill,
            delete_skill,
            import_skill_file,
            save_plugin,
            toggle_plugin,
            delete_plugin,
            import_plugin_file,
            sync_mcp_plugin_tools,
            execute_plugin_tool,
            search_skills_registry,
            install_skill_from_registry,
            execute_registry_tool,
            list_workspace_tree,
            list_workspace_dir,
            read_workspace_text_file,
            write_workspace_text_file,
            create_workspace_entry,
            restore_workspace_snapshot,
            start_terminal,
            send_terminal_command,
            restart_terminal
        ])
        .build(tauri::generate_context!())
        .expect("erro ao construir aplicação Tauri");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<EngineState>() {
                state.stop_server_blocking();
            }
            if let Some(term) = app_handle.try_state::<TerminalState>() {
                term.stop_blocking();
            }
        }
    });
}
