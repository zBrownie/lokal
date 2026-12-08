use crate::api_proxy::{ApiUsageStats, ApiUsageTracker, ProxyHandle};
use crate::hardware::HardwareProfile;
use crate::models;
use crate::planner::{evaluate_model_fit, recommend_engine, ModelFitReport};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fs::{self, File};
use std::io::{self, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::Mutex;

const MAX_LOG_LINES: usize = 100;
const GITHUB_RELEASES_API: &str = "https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=10";

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(windows)]
struct WindowsJob(isize);

#[cfg(windows)]
impl WindowsJob {
    fn attach_pid(pid: u32) -> Result<Self, String> {
        use std::mem::{size_of, zeroed};
        use windows::Win32::Foundation::{CloseHandle, HANDLE};
        use windows::Win32::System::JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        };
        use windows::Win32::System::Threading::{
            OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE,
        };

        unsafe {
            let job = CreateJobObjectW(None, None)
                .map_err(|e| format!("Falha ao criar Job Object: {e}"))?;

            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

            if let Err(e) = SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            ) {
                let _ = CloseHandle(job);
                return Err(format!("Falha ao configurar Job Object: {e}"));
            }

            let proc_handle = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, false, pid)
                .map_err(|e| {
                    let _ = CloseHandle(job);
                    format!("Falha ao abrir processo do servidor: {e}")
                })?;

            let assign_res = AssignProcessToJobObject(job, proc_handle);
            let _ = CloseHandle(proc_handle);

            if let Err(e) = assign_res {
                let _ = CloseHandle(job);
                return Err(format!("Falha ao vincular processo ao Job Object: {e}"));
            }

            let raw = job.0 as isize;
            let _ = HANDLE(raw as *mut _);
            Ok(WindowsJob(raw))
        }
    }
}

#[cfg(windows)]
impl Drop for WindowsJob {
    fn drop(&mut self) {
        use windows::Win32::Foundation::{CloseHandle, HANDLE};
        if self.0 != 0 {
            unsafe {
                let _ = CloseHandle(HANDLE(self.0 as *mut _));
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineMetadata {
    pub version: String,
    pub backend: String,
    pub asset_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    pub installed: bool,
    pub version: Option<String>,
    pub backend: Option<String>,
    pub install_dir: String,
    pub server_running: bool,
    pub server_port: Option<u16>,
    pub server_url: Option<String>,
    pub api_key: Option<String>,
    /// Nome do modelo exposto em /v1/models (usado no campo `model` por clientes externos)
    pub model_alias: Option<String>,
    /// true quando a porta fixa configurada estava ocupada e foi usada outra porta livre
    pub port_fallback: bool,
    /// true quando o servidor atual aceita conexões da rede local
    pub lan_enabled: bool,
    /// URL para outros dispositivos da rede (ex.: http://192.168.0.10:8080)
    pub lan_url: Option<String>,
    pub loaded_model_path: Option<String>,
    pub loaded_model_name: Option<String>,
    pub vision_supported: bool,
    pub active_ctx_size: Option<u32>,
    pub active_gpu_layers: Option<i32>,
    pub recovery_note: Option<String>,
    pub recent_logs: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineDownloadProgress {
    pub stage: String, // "checking" | "downloading" | "extracting" | "done" | "error"
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: f64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartServerRequest {
    pub model_path: String,
    pub mmproj_path: Option<String>,
    pub ctx_size: Option<u32>,
    pub gpu_layers: Option<i32>,
    pub threads: Option<usize>,
    pub flash_attention: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelInspection {
    pub path: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub size_gb: f64,
    pub fit: ModelFitReport,
}

struct RunningServer {
    child: Child,
    port: u16,
    api_key: String,
    model_alias: String,
    port_fallback: bool,
    lan_enabled: bool,
    model_path: String,
    model_name: String,
    vision_supported: bool,
    ctx_size: u32,
    gpu_layers: i32,
    recovery_note: Option<String>,
    proxy: Option<ProxyHandle>,
    #[cfg(windows)]
    _job: Option<WindowsJob>,
}

#[derive(Clone)]
pub struct EngineState {
    inner: Arc<Mutex<EngineInner>>,
    usage: ApiUsageTracker,
    summary: Arc<std::sync::Mutex<Option<(String, u32)>>>,
}

struct EngineInner {
    running: Option<RunningServer>,
    logs: VecDeque<String>,
    installing: bool,
}

impl EngineState {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(EngineInner {
                running: None,
                logs: VecDeque::with_capacity(MAX_LOG_LINES),
                installing: false,
            })),
            usage: ApiUsageTracker::new(),
            summary: Arc::new(std::sync::Mutex::new(None)),
        }
    }

    pub fn running_summary(&self) -> Option<(String, u32)> {
        self.summary.lock().ok().and_then(|g| g.clone())
    }

    fn set_running_summary(&self, val: Option<(String, u32)>) {
        if let Ok(mut g) = self.summary.lock() {
            *g = val;
        }
    }

    pub fn usage_tracker(&self) -> ApiUsageTracker {
        self.usage.clone()
    }

    pub fn api_usage(&self) -> ApiUsageStats {
        self.usage.snapshot()
    }

    pub async fn push_log(&self, app: &AppHandle, line: String) {
        let mut guard = self.inner.lock().await;
        if guard.logs.len() >= MAX_LOG_LINES {
            guard.logs.pop_front();
        }
        guard.logs.push_back(line.clone());
        drop(guard);
        let _ = app.emit("engine-log", line);
    }

    pub async fn status(&self, app: &AppHandle) -> Result<EngineStatus, String> {
        let dir = engine_dir(app)?;
        let binary = server_binary_path(&dir);
        let installed = binary.exists();
        let meta = read_metadata(&dir);

        let mut guard = self.inner.lock().await;

        // Verifica se o processo ainda está vivo
        if let Some(srv) = guard.running.as_mut() {
            if let Ok(Some(_)) = srv.child.try_wait() {
                guard.running = None;
                self.set_running_summary(None);
                crate::refresh_tray(app);
            }
        }

        let (
            server_running,
            server_port,
            server_url,
            api_key,
            loaded_model_path,
            loaded_model_name,
            vision_supported,
            active_ctx_size,
            active_gpu_layers,
            recovery_note,
        ) = if let Some(srv) = &guard.running {
            (
                true,
                Some(srv.port),
                Some(format!("http://127.0.0.1:{}", srv.port)),
                Some(srv.api_key.clone()),
                Some(srv.model_path.clone()),
                Some(srv.model_name.clone()),
                srv.vision_supported,
                Some(srv.ctx_size),
                Some(srv.gpu_layers),
                srv.recovery_note.clone(),
            )
        } else {
            (false, None, None, None, None, None, false, None, None, None)
        };

        let model_alias = guard.running.as_ref().map(|s| s.model_alias.clone());
        let port_fallback = guard.running.as_ref().map(|s| s.port_fallback).unwrap_or(false);
        let lan_enabled = guard.running.as_ref().map(|s| s.lan_enabled).unwrap_or(false);
        let lan_url = if lan_enabled {
            match (crate::api_settings::detect_lan_ip(), server_port) {
                (Some(ip), Some(port)) => Some(format!("http://{ip}:{port}")),
                _ => None,
            }
        } else {
            None
        };

        Ok(EngineStatus {
            installed,
            version: meta.as_ref().map(|m| m.version.clone()),
            backend: meta.as_ref().map(|m| m.backend.clone()),
            install_dir: dir.to_string_lossy().to_string(),
            server_running,
            server_port,
            server_url,
            api_key,
            model_alias,
            port_fallback,
            lan_enabled,
            lan_url,
            loaded_model_path,
            loaded_model_name,
            vision_supported,
            active_ctx_size,
            active_gpu_layers,
            recovery_note,
            recent_logs: guard.logs.iter().cloned().collect(),
        })
    }

    pub async fn stop_server(&self, app: &AppHandle) -> Result<(), String> {
        let mut guard = self.inner.lock().await;
        if let Some(mut srv) = guard.running.take() {
            let _ = srv.child.kill().await;
            let _ = srv.child.wait().await;
            drop(guard);
            self.set_running_summary(None);
            self.usage.reset(app);
            crate::refresh_tray(app);
            self.push_log(app, "[Lokal] Servidor encerrado com sucesso.".to_string())
                .await;
        }
        Ok(())
    }

    pub fn stop_server_blocking(&self) {
        if let Ok(mut guard) = self.inner.try_lock() {
            if let Some(mut srv) = guard.running.take() {
                let _ = srv.child.start_kill();
                self.set_running_summary(None);
            }
        }
    }
}

pub fn engine_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Não foi possível localizar a pasta de dados do app: {e}"))?;
    Ok(base.join("engine"))
}

pub fn server_binary_path(dir: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        dir.join("llama-server.exe")
    }
    #[cfg(not(windows))]
    {
        dir.join("llama-server")
    }
}

fn cli_binary_path(dir: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        dir.join("llama-cli.exe")
    }
    #[cfg(not(windows))]
    {
        dir.join("llama-cli")
    }
}

fn metadata_path(dir: &Path) -> PathBuf {
    dir.join("engine-meta.json")
}

fn read_metadata(dir: &Path) -> Option<EngineMetadata> {
    let content = fs::read_to_string(metadata_path(dir)).ok()?;
    serde_json::from_str(&content).ok()
}

fn emit_progress(app: &AppHandle, progress: EngineDownloadProgress) {
    let _ = app.emit("engine-download-progress", progress);
}

#[derive(Deserialize)]
struct GithubRelease {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    assets: Vec<GithubAsset>,
}

#[derive(Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
    size: u64,
}

fn pick_windows_assets<'a>(
    assets: &'a [GithubAsset],
    backend: &str,
) -> Option<(Vec<&'a GithubAsset>, String)> {
    let zip_assets: Vec<&GithubAsset> = assets
        .iter()
        .filter(|a| a.name.to_lowercase().ends_with(".zip"))
        .collect();

    if backend == "cuda" {
        // Prefere CUDA 12.4 (mais compatível com drivers antigos/novos) ou qualquer CUDA x64
        let main_cuda = zip_assets
            .iter()
            .copied()
            .find(|a| {
                let n = a.name.to_lowercase();
                n.starts_with("llama-") && n.contains("bin-win-cuda-12.4-x64")
            })
            .or_else(|| {
                zip_assets.iter().copied().find(|a| {
                    let n = a.name.to_lowercase();
                    n.starts_with("llama-") && n.contains("bin-win-cuda") && n.contains("x64")
                })
            });

        if let Some(main_cuda) = main_cuda {
            let mut selected = vec![main_cuda];
            // Extrai o sufixo "bin-win-cuda-...-x64.zip" para baixar o cudart da mesma versão
            if let Some(idx) = main_cuda.name.to_lowercase().find("bin-win-cuda") {
                let suffix = &main_cuda.name.to_lowercase()[idx..];
                if let Some(cudart) = zip_assets.iter().copied().find(|a| {
                    let n = a.name.to_lowercase();
                    n.starts_with("cudart-") && n.ends_with(suffix)
                }) {
                    selected.push(cudart);
                }
            }
            return Some((selected, "cuda".to_string()));
        }
    }

    if backend == "vulkan" || backend == "cuda" {
        if let Some(vulkan) = zip_assets.iter().copied().find(|a| {
            let n = a.name.to_lowercase();
            n.starts_with("llama-") && n.contains("bin-win-vulkan-x64")
        }) {
            return Some((vec![vulkan], "vulkan".to_string()));
        }
    }

    if let Some(cpu) = zip_assets.iter().copied().find(|a| {
        let n = a.name.to_lowercase();
        n.starts_with("llama-")
            && (n.contains("bin-win-cpu-x64") || n.contains("bin-win-avx2-x64"))
    }) {
        return Some((vec![cpu], "cpu".to_string()));
    }

    None
}

fn extract_zip_into(zip_path: &Path, dest_dir: &Path) -> Result<(), String> {
    let file = File::open(zip_path).map_err(|e| format!("Erro ao abrir arquivo baixado: {e}"))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Arquivo ZIP inválido: {e}"))?;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Erro lendo item do ZIP: {e}"))?;
        if entry.is_dir() {
            continue;
        }

        // Mantém os binários/DLLs no diretório raiz do motor para evitar problemas de PATH
        let Some(file_name) = Path::new(entry.name()).file_name().map(|n| n.to_os_string()) else {
            continue;
        };
        let out_path = dest_dir.join(&file_name);

        let mut out_file =
            File::create(&out_path).map_err(|e| format!("Erro ao extrair {file_name:?}: {e}"))?;
        io::copy(&mut entry, &mut out_file)
            .map_err(|e| format!("Erro ao gravar {file_name:?}: {e}"))?;
    }

    Ok(())
}

pub async fn install_or_update_engine(
    app: &AppHandle,
    state: &EngineState,
    hw: &HardwareProfile,
    override_backend: Option<String>,
) -> Result<EngineStatus, String> {
    {
        let mut guard = state.inner.lock().await;
        if guard.installing {
            return Err("Já existe uma instalação do motor em andamento.".to_string());
        }
        guard.installing = true;
    }

    let result = async {
        // Garante que o servidor esteja parado antes de substituir binários/DLLs
        state.stop_server(app).await?;

        let recommendation = recommend_engine(hw);
        let desired_backend = override_backend.unwrap_or(recommendation.backend);

        emit_progress(
            app,
            EngineDownloadProgress {
                stage: "checking".to_string(),
                downloaded_bytes: 0,
                total_bytes: 0,
                percent: 0.0,
                message: "Buscando a versão mais recente do motor llama.cpp...".to_string(),
            },
        );

        let client = reqwest::Client::builder()
            .user_agent(concat!("Lokal/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|e| format!("Falha ao inicializar cliente HTTP: {e}"))?;

        let releases: Vec<GithubRelease> = client
            .get(GITHUB_RELEASES_API)
            .send()
            .await
            .map_err(|e| format!("Sem acesso ao GitHub para baixar o motor: {e}"))?
            .error_for_status()
            .map_err(|e| format!("GitHub retornou erro ao buscar releases: {e}"))?
            .json()
            .await
            .map_err(|e| format!("Falha ao ler resposta do GitHub: {e}"))?;

        let (release, selected_assets, effective_backend) = releases
            .iter()
            .filter(|r| !r.draft)
            .find_map(|r| {
                pick_windows_assets(&r.assets, &desired_backend)
                    .map(|(assets, eff)| (r, assets, eff))
            })
            .ok_or_else(|| {
                "Não foi encontrado um pacote compatível do llama.cpp para Windows x64 nos releases recentes."
                    .to_string()
            })?;

        let dest_dir = engine_dir(app)?;
        let temp_dir = dest_dir.join("_download_tmp");
        let _ = fs::remove_dir_all(&temp_dir);
        fs::create_dir_all(&temp_dir)
            .map_err(|e| format!("Falha ao criar pasta temporária: {e}"))?;

        let total_all_bytes: u64 = selected_assets.iter().map(|a| a.size).sum();
        let mut downloaded_so_far: u64 = 0;
        let mut downloaded_zips: Vec<PathBuf> = Vec::new();

        for asset in &selected_assets {
            let zip_path = temp_dir.join(&asset.name);
            let resp = client
                .get(&asset.browser_download_url)
                .send()
                .await
                .map_err(|e| format!("Erro ao baixar {}: {e}", asset.name))?
                .error_for_status()
                .map_err(|e| format!("Falha HTTP ao baixar {}: {e}", asset.name))?;

            let mut file = File::create(&zip_path)
                .map_err(|e| format!("Erro ao criar arquivo temporário: {e}"))?;
            let mut stream = resp.bytes_stream();
            let mut last_emit = std::time::Instant::now();

            while let Some(chunk) = stream.next().await {
                let bytes = chunk.map_err(|e| format!("Conexão interrompida durante download: {e}"))?;
                file.write_all(&bytes)
                    .map_err(|e| format!("Erro ao salvar download no disco: {e}"))?;
                downloaded_so_far += bytes.len() as u64;

                if last_emit.elapsed().as_millis() >= 100 || downloaded_so_far >= total_all_bytes {
                    let percent = if total_all_bytes > 0 {
                        ((downloaded_so_far as f64 / total_all_bytes as f64) * 100.0).min(100.0)
                    } else {
                        0.0
                    };
                    emit_progress(
                        app,
                        EngineDownloadProgress {
                            stage: "downloading".to_string(),
                            downloaded_bytes: downloaded_so_far,
                            total_bytes: total_all_bytes,
                            percent,
                            message: format!(
                                "Baixando motor {} ({})...",
                                release.tag_name,
                                effective_backend.to_uppercase()
                            ),
                        },
                    );
                    last_emit = std::time::Instant::now();
                }
            }

            downloaded_zips.push(zip_path);
        }

        emit_progress(
            app,
            EngineDownloadProgress {
                stage: "extracting".to_string(),
                downloaded_bytes: total_all_bytes,
                total_bytes: total_all_bytes,
                percent: 100.0,
                message: "Extraindo arquivos do motor de IA...".to_string(),
            },
        );

        let dest_clone = dest_dir.clone();
        let zips_clone = downloaded_zips.clone();
        tokio::task::spawn_blocking(move || -> Result<(), String> {
            // Limpa binários antigos antes de extrair a nova versão
            if let Ok(entries) = fs::read_dir(&dest_clone) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.is_file() {
                        let _ = fs::remove_file(path);
                    }
                }
            }
            for zp in zips_clone {
                extract_zip_into(&zp, &dest_clone)?;
            }
            Ok(())
        })
        .await
        .map_err(|e| format!("Erro interno ao extrair motor: {e}"))??;

        let _ = fs::remove_dir_all(&temp_dir);

        if !server_binary_path(&dest_dir).exists() {
            return Err(
                "A extração terminou, mas o arquivo llama-server.exe não foi encontrado.".to_string(),
            );
        }

        let meta = EngineMetadata {
            version: release.tag_name.clone(),
            backend: effective_backend.clone(),
            asset_name: selected_assets[0].name.clone(),
        };
        let meta_json = serde_json::to_string_pretty(&meta)
            .map_err(|e| format!("Falha ao serializar metadados: {e}"))?;
        fs::write(metadata_path(&dest_dir), meta_json)
            .map_err(|e| format!("Falha ao salvar metadados do motor: {e}"))?;

        emit_progress(
            app,
            EngineDownloadProgress {
                stage: "done".to_string(),
                downloaded_bytes: total_all_bytes,
                total_bytes: total_all_bytes,
                percent: 100.0,
                message: format!("Motor {} instalado e pronto para uso!", release.tag_name),
            },
        );

        state
            .push_log(
                app,
                format!(
                    "[Lokal] Motor {} ({}) instalado em {}",
                    release.tag_name,
                    effective_backend,
                    dest_dir.display()
                ),
            )
            .await;

        state.status(app).await
    }
    .await;

    {
        let mut guard = state.inner.lock().await;
        guard.installing = false;
    }

    if let Err(err) = &result {
        emit_progress(
            app,
            EngineDownloadProgress {
                stage: "error".to_string(),
                downloaded_bytes: 0,
                total_bytes: 0,
                percent: 0.0,
                message: err.clone(),
            },
        );
    }

    result
}

pub async fn list_engine_devices(app: &AppHandle) -> Result<Vec<String>, String> {
    let dir = engine_dir(app)?;
    let bin = if cli_binary_path(&dir).exists() {
        cli_binary_path(&dir)
    } else if server_binary_path(&dir).exists() {
        server_binary_path(&dir)
    } else {
        return Err("O motor llama.cpp ainda não está instalado.".to_string());
    };

    let mut cmd = Command::new(&bin);
    cmd.arg("--list-devices")
        .current_dir(&dir)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let output = cmd
        .output()
        .await
        .map_err(|e| format!("Erro ao consultar dispositivos no llama.cpp: {e}"))?;

    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );

    let devices: Vec<String> = combined
        .lines()
        .map(|l| l.trim())
        .filter(|l| {
            !l.is_empty()
                && (l.starts_with("Vulkan")
                    || l.starts_with("CUDA")
                    || l.starts_with("ROCm")
                    || l.starts_with("Metal")
                    || l.starts_with("CPU")
                    || l.contains("MiB"))
        })
        .map(|l| l.to_string())
        .collect();

    Ok(devices)
}

pub fn inspect_local_model(
    hw: &HardwareProfile,
    model_path: &str,
) -> Result<LocalModelInspection, String> {
    let path = Path::new(model_path);
    if !path.exists() {
        return Err("O arquivo selecionado não foi encontrado.".to_string());
    }
    let metadata = fs::metadata(path)
        .map_err(|e| format!("Não foi possível ler os detalhes do arquivo: {e}"))?;
    let size_bytes = metadata.len();
    let size_gb = ((size_bytes as f64 / (1024.0 * 1024.0 * 1024.0)) * 100.0).round() / 100.0;
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "modelo.gguf".to_string());

    let fit = evaluate_model_fit(hw, size_bytes);

    Ok(LocalModelInspection {
        path: model_path.to_string(),
        file_name,
        size_bytes,
        size_gb,
        fit,
    })
}

fn find_free_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Não foi possível reservar uma porta local livre: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Erro ao obter porta local: {e}"))?
        .port();
    Ok(port)
}

fn model_alias_from_name(model_name: &str) -> String {
    let trimmed = model_name.trim();
    let lower = trimmed.to_lowercase();
    if lower.ends_with(".gguf") {
        trimmed[..trimmed.len() - 5].to_string()
    } else {
        trimmed.to_string()
    }
}

fn is_oom_logs(logs: &VecDeque<String>) -> bool {
    let joined = logs.iter().cloned().collect::<Vec<_>>().join("\n").to_lowercase();
    joined.contains("out of memory")
        || joined.contains("failed to allocate")
        || joined.contains("vk_error_out_of_device_memory")
        || joined.contains("cuda out of memory")
        || joined.contains("not enough memory")
        || joined.contains("insufficient memory")
}

fn translate_startup_error(logs: &VecDeque<String>) -> String {
    let joined = logs.iter().cloned().collect::<Vec<_>>().join("\n").to_lowercase();
    if is_oom_logs(logs) {
        return "Faltou memória de vídeo (VRAM) ou RAM para abrir este modelo, mesmo após tentar modos reduzidos. Escolha um modelo menor no Catálogo."
            .to_string();
    }
    if joined.contains("invalid") && joined.contains("gguf") {
        return "O arquivo escolhido não parece ser um modelo GGUF válido ou está corrompido."
            .to_string();
    }
    "O motor não conseguiu iniciar este modelo. Veja os detalhes técnicos nos logs abaixo."
        .to_string()
}

enum LaunchAttemptError {
    Oom(String),
    Fatal(String),
}

async fn try_launch_server_once(
    app: &AppHandle,
    state: &EngineState,
    dir: &Path,
    bin: &Path,
    model_path: &str,
    mmproj_path: Option<&Path>,
    model_name: &str,
    ctx_size: u32,
    gpu_layers: i32,
    threads: usize,
    flash_attn: bool,
    recovery_note: Option<String>,
) -> Result<EngineStatus, LaunchAttemptError> {
    let settings = crate::api_settings::load(app).map_err(LaunchAttemptError::Fatal)?;
    let host = if settings.allow_lan { "0.0.0.0" } else { "127.0.0.1" };
    let internal_port = find_free_port().map_err(LaunchAttemptError::Fatal)?;
    let api_key = settings.api_key.clone();
    let model_alias = model_alias_from_name(model_name);

    let mut cmd = Command::new(bin);
    cmd.current_dir(dir)
        .arg("-m")
        .arg(model_path)
        .arg("--alias")
        .arg(&model_alias)
        .arg("--host")
        .arg("127.0.0.1")
        .arg("--port")
        .arg(internal_port.to_string())
        .arg("--api-key")
        .arg(&api_key)
        .arg("--jinja")
        .arg("-ngl")
        .arg(gpu_layers.to_string())
        .arg("-c")
        .arg(ctx_size.to_string())
        .arg("-t")
        .arg(threads.to_string())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if let Some(mp) = mmproj_path {
        cmd.arg("--mmproj").arg(mp);
    }

    if flash_attn {
        cmd.arg("-fa").arg("on");
        // Para contextos longos (16K+), quantiza KV cache em q8_0 para reduzir ~50% do uso de VRAM
        if ctx_size >= 16384 {
            cmd.arg("-ctk").arg("q8_0").arg("-ctv").arg("q8_0");
        }
    }

    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    {
        let mut guard = state.inner.lock().await;
        guard.logs.clear();
    }

    state
        .push_log(
            app,
            format!(
                "[Lokal] Iniciando {} (GPU layers: {}, contexto: {}, threads: {}{})",
                model_name,
                gpu_layers,
                ctx_size,
                threads,
                if mmproj_path.is_some() { ", visão multimodal ativa" } else { "" }
            ),
        )
        .await;

    let mut child = cmd
        .spawn()
        .map_err(|e| LaunchAttemptError::Fatal(format!("Erro ao iniciar o processo llama-server: {e}")))?;

    #[cfg(windows)]
    let job = child.id().and_then(|pid| WindowsJob::attach_pid(pid).ok());

    if let Some(stdout) = child.stdout.take() {
        let app_clone = app.clone();
        let state_clone = state.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if !line.trim().is_empty() {
                    state_clone.push_log(&app_clone, line).await;
                }
            }
        });
    }

    if let Some(stderr) = child.stderr.take() {
        let app_clone = app.clone();
        let state_clone = state.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if !line.trim().is_empty() {
                    state_clone.push_log(&app_clone, line).await;
                }
            }
        });
    }

    {
        let mut guard = state.inner.lock().await;
        guard.running = Some(RunningServer {
            child,
            port: settings.port,
            api_key: api_key.clone(),
            model_alias: model_alias.clone(),
            port_fallback: false,
            lan_enabled: settings.allow_lan,
            model_path: model_path.to_string(),
            model_name: model_name.to_string(),
            vision_supported: mmproj_path.is_some(),
            ctx_size,
            gpu_layers,
            recovery_note,
            proxy: None,
            #[cfg(windows)]
            _job: job,
        });
    }

    let client = reqwest::Client::new();
    let health_url = format!("http://127.0.0.1:{internal_port}/health");
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(90);

    loop {
        if std::time::Instant::now() > deadline {
            let _ = state.stop_server(app).await;
            return Err(LaunchAttemptError::Fatal(
                "O modelo demorou muito para carregar (tempo limite excedido).".to_string(),
            ));
        }

        {
            let mut guard = state.inner.lock().await;
            if let Some(srv) = guard.running.as_mut() {
                if let Ok(Some(_exit_status)) = srv.child.try_wait() {
                    // Pequena pausa para drenar stderr antes de checar OOM
                    drop(guard);
                    tokio::time::sleep(std::time::Duration::from_millis(120)).await;
                    let mut guard = state.inner.lock().await;
                    let oom = is_oom_logs(&guard.logs);
                    let friendly = translate_startup_error(&guard.logs);
                    guard.running = None;
                    return if oom {
                        Err(LaunchAttemptError::Oom(friendly))
                    } else {
                        Err(LaunchAttemptError::Fatal(friendly))
                    };
                }
            } else {
                return Err(LaunchAttemptError::Fatal(
                    "O servidor foi interrompido antes de ficar pronto.".to_string(),
                ));
            }
        }

        if let Ok(resp) = client
            .get(&health_url)
            .bearer_auth(&api_key)
            .timeout(std::time::Duration::from_secs(2))
            .send()
            .await
        {
            if resp.status().is_success() {
                state.usage.reset(app);

                let (proxy, port_fallback) = match crate::api_proxy::start_proxy(
                    host,
                    settings.port,
                    internal_port,
                    state.usage_tracker(),
                    app.clone(),
                )
                .await
                {
                    Ok(p) => (p, false),
                    Err(_) => {
                        match crate::api_proxy::start_proxy(
                            host,
                            0,
                            internal_port,
                            state.usage_tracker(),
                            app.clone(),
                        )
                        .await
                        {
                            Ok(p) => (p, true),
                            Err(e) => {
                                let _ = state.stop_server(app).await;
                                return Err(LaunchAttemptError::Fatal(e));
                            }
                        }
                    }
                };

                let public_port = proxy.port;
                {
                    let mut guard = state.inner.lock().await;
                    if let Some(srv) = guard.running.as_mut() {
                        srv.port = public_port;
                        srv.port_fallback = port_fallback;
                        srv.proxy = Some(proxy);
                    }
                }

                if settings.allow_lan {
                    state
                        .push_log(
                            app,
                            "[Lokal] Acesso pela rede local ativado: o servidor aceitará conexões de outros dispositivos (protegido pela API key).".to_string(),
                        )
                        .await;
                }

                if port_fallback {
                    state
                        .push_log(
                            app,
                            format!(
                                "[Lokal] A porta configurada {} está ocupada por outro programa; usando a porta {} nesta sessão.",
                                settings.port, public_port
                            ),
                        )
                        .await;
                }

                state.set_running_summary(Some((model_alias.clone(), ctx_size)));
                crate::refresh_tray(app);

                state
                    .push_log(
                        app,
                        format!("[Lokal] Modelo {} pronto na porta {}!", model_name, public_port),
                    )
                    .await;
                return state.status(app).await.map_err(LaunchAttemptError::Fatal);
            }
        }

        tokio::time::sleep(std::time::Duration::from_millis(350)).await;
    }
}

pub async fn start_server(
    app: &AppHandle,
    state: &EngineState,
    hw: &HardwareProfile,
    req: StartServerRequest,
) -> Result<EngineStatus, String> {
    let dir = engine_dir(app)?;
    let bin = server_binary_path(&dir);
    if !bin.exists() {
        return Err("O motor llama.cpp precisa ser instalado primeiro.".to_string());
    }

    let model_path = Path::new(&req.model_path);
    if !model_path.exists() {
        return Err("O arquivo do modelo (.gguf) não foi encontrado.".to_string());
    }

    // Encerra qualquer instância anterior antes de abrir uma nova
    state.stop_server(app).await?;

    let rec = recommend_engine(hw);
    let initial_ctx = req.ctx_size.unwrap_or(rec.default_ctx_size);
    let initial_ngl = req.gpu_layers.unwrap_or(rec.default_gpu_layers);
    let threads = req.threads.unwrap_or(rec.default_threads);
    let initial_fa = req.flash_attention.unwrap_or(rec.flash_attention);

    let resolved_mmproj: Option<PathBuf> = req
        .mmproj_path
        .as_deref()
        .map(PathBuf::from)
        .filter(|p| p.exists() && p.is_file())
        .or_else(|| models::find_paired_mmproj(model_path));

    let model_name = model_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "Modelo local".to_string());

    // Monta plano de tentativas com auto-recuperação progressiva em caso de falta de VRAM/RAM (OOM)
    let mut attempts: Vec<(u32, i32, bool, Option<String>)> = vec![(
        initial_ctx,
        initial_ngl,
        initial_fa,
        None,
    )];

    if initial_ngl > 0 {
        let reduced_ctx = (initial_ctx / 2).max(2048);
        let hybrid_ngl = if initial_ngl > 24 { 20 } else { (initial_ngl / 2).max(8) };
        attempts.push((
            reduced_ctx,
            hybrid_ngl,
            initial_fa,
            Some(format!(
                "Memória de vídeo apertada: ajustamos automaticamente para modo híbrido (GPU + RAM) com memória de conversa de {}K para abrir sem travar.",
                reduced_ctx / 1024
            )),
        ));
        attempts.push((
            2048,
            0,
            false,
            Some(
                "Faltou VRAM na placa de vídeo, então abrimos o modelo automaticamente usando a memória RAM do computador."
                    .to_string(),
            ),
        ));
    } else if initial_ctx > 2048 {
        attempts.push((
            2048,
            0,
            false,
            Some(
                "Memória RAM apertada: reduzimos automaticamente a memória da conversa para 2K para conseguir abrir este modelo."
                    .to_string(),
            ),
        ));
    }

    let mut last_err = "Não foi possível iniciar o servidor.".to_string();

    for (idx, (ctx, ngl, fa, note)) in attempts.into_iter().enumerate() {
        if idx > 0 {
            state
                .push_log(
                    app,
                    format!(
                        "[Lokal] Tentando recuperação automática (tentativa {}): GPU layers={}, contexto={}",
                        idx + 1,
                        ngl,
                        ctx
                    ),
                )
                .await;
        }

        match try_launch_server_once(
            app,
            state,
            &dir,
            &bin,
            &req.model_path,
            resolved_mmproj.as_deref(),
            &model_name,
            ctx,
            ngl,
            threads,
            fa,
            note,
        )
        .await
        {
            Ok(status) => {
                let _ = crate::api_settings::record_last_model(app, &req.model_path, ctx, ngl);
                return Ok(status);
            }
            Err(LaunchAttemptError::Oom(msg)) => {
                last_err = msg;
                continue;
            }
            Err(LaunchAttemptError::Fatal(msg)) => {
                return Err(msg);
            }
        }
    }

    Err(last_err)
}
